#!/usr/bin/env python3
"""Claude Code command-hook client for HiveMem instincts.

One script, Python 3 standard library only, started by Claude Code once per hook event:

    python3 -S hivemem_instincts.py <subcommand>

Subcommands handled here: session-start, context, stop, interrupt, session-end.
Every subcommand returns 0 and prints nothing when anything goes wrong. The two synchronous
ones (session-start, context) print one JSON object on success; the others never print.

The script is started before every prompt, so module level imports are limited to what every
subcommand needs. Everything else is imported inside the function that uses it.
"""
from __future__ import annotations

import json
import os
import sys
import time

CONNECT_TIMEOUT = 0.3
TOTAL_TIMEOUT = 2.0
CONNECT_SLACK = 0.05
BREAKER_SECONDS = 300
MAX_RESPONSE_BYTES = 1 << 20
MAX_SESSION_RULES = 12
TAIL_CHARS = 1200
SCRUB_INPUT_CHARS = 200000
SWEEP_HOURS = 48
PROJECT_CACHE_ENTRIES = 200
PROJECT_HIT_SECONDS = 86400
PROJECT_MISS_SECONDS = 300
GIT_TIMEOUT = 1.0
LOCK_WAIT_SECONDS = 0.5
REDACTED = "[redacted]"

SESSION_DEFAULTS = {"prompt_seq": 0, "tail": "", "tail_seq": 0, "tail_ok": False, "rules": []}


# --------------------------------------------------------------------------------------------
# Secrets
# --------------------------------------------------------------------------------------------

_compiled = None


def _patterns():
    """The value-shaped secret patterns, compiled on first use.

    They mirror SecretPatterns.java. Only what precedes a secret value is bounded; the value
    itself is always consumed in full (a trailing class with no upper bound is linear, nothing
    follows it). The JWT and the PEM block have inner structure and are found by linear scans
    (_jwt_spans, _scrub_pem). Credential prefixes are split in the source so that the file itself
    carries no credential-shaped literal.
    """
    global _compiled
    if _compiled is None:
        import re

        token = r"[A-Za-z0-9._~+/=-]"
        flags = re.ASCII
        _compiled = {
            "plain": (
                re.compile(r"\bgh" r"p_[A-Za-z0-9]{36}\b", flags),
                re.compile(r"\bAK" r"IA[0-9A-Z]{16}\b", flags),
                re.compile(r"\bsk-[A-Za-z0-9_-]{40,}", flags),
                re.compile(r"\b[a-z][a-z0-9+.-]{0,31}://[^\s:/@]+:[^\s@/]+@", flags),
                re.compile(r"\bbearer\s{1,16}" + token + r"{20,}", flags | re.IGNORECASE),
            ),
            # Only the part up to the value; _assignments measures the value and checks its digit.
            "assign": re.compile(
                r"(?<![a-z0-9])(?:[a-z0-9]+[_-]){0,8}"
                r"(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|pwd)"
                r"\s{0,16}[=:]\s{0,16}[\"']?",
                flags | re.IGNORECASE),
            "token_run": re.compile(token + "+", flags),
            "pem": re.compile(r"-----BEGIN ([A-Z0-9 ]{1,64})-----", flags),
            "jwt_start": re.compile(r"(?<![A-Za-z0-9_])eyJ[A-Za-z0-9_-]{5,}", flags),
            "jwt_run": re.compile(r"[A-Za-z0-9_-]{5,}", flags),
        }
    return _compiled


def _jwt_spans(text, patterns):
    """(start, end) of every JWT: three dot-separated runs, the first starting with eyJ.

    One forward pass. A start whose first run is not followed by the other two resumes after that
    run, which loses nothing: a later start inside the run would have the same continuation.
    """
    jwt_start, jwt_run = patterns["jwt_start"], patterns["jwt_run"]
    pos = 0
    while True:
        m = jwt_start.search(text, pos)
        if m is None:
            return
        end = m.end()
        for _ in range(2):
            if text[end:end + 1] != ".":
                end = -1
                break
            run = jwt_run.match(text, end + 1)
            if run is None:
                end = -1
                break
            end = run.end()
        if end >= 0:
            yield m.start(), end
            pos = end
        else:
            pos = m.end()


def _assignments(text, patterns):
    """(start, end) of every key=value whose value is 12 or more token characters with a digit.

    Equivalent to the Java pattern with its look-ahead: a candidate without a digit in its value is
    not a match at that start, and the search goes on one character later, so that a key name
    inside the rejected value is tried too. The extent of the value run and its last digit are
    remembered, so that the many candidates inside one long run cost nothing each: linear.
    """
    search, token_run = patterns["assign"].search, patterns["token_run"]
    pos = 0
    run_start = run_end = last_digit = 0
    while True:
        m = search(text, pos)
        if m is None:
            return
        value = m.end()
        if not run_start <= value < run_end:
            run = token_run.match(text, value)
            run_start, run_end = value, (run.end() if run else value)
            last_digit = max(text.rfind(d, value, run_end) for d in "0123456789") if run_end > value else -1
        if run_end - value >= 12 and last_digit >= value:
            yield m.start(), run_end
            pos = run_end
        else:
            pos = m.start() + 1


def _extra_secrets(extra):
    return [s for s in extra if isinstance(s, str) and len(s) >= 4]


def _scrub_pem(text, header):
    """Replaces every PEM block, up to its END line or to the end of the text."""
    out = []
    pos = 0
    while True:
        start = text.find("-----BEGIN ", pos)
        if start < 0:
            break
        m = header.match(text, start)
        if m is None:
            out.append(text[pos:start + 1])
            pos = start + 1
            continue
        end_marker = "-----END " + m.group(1) + "-----"
        end = text.find(end_marker, m.end())
        end = len(text) if end < 0 else end + len(end_marker)
        out.append(text[pos:start])
        out.append(REDACTED)
        pos = end
    out.append(text[pos:])
    return "".join(out)


def _replace_spans(text, spans):
    out, pos = [], 0
    for start, end in sorted(spans):
        if start < pos:
            continue
        out.append(text[pos:start])
        out.append(REDACTED)
        pos = end
    out.append(text[pos:])
    return "".join(out)


def scrub(text, extra=()):
    """Replaces credentials in text with a placeholder; extra values are removed verbatim."""
    if not text:
        return text
    patterns = _patterns()
    out = text
    for secret in _extra_secrets(extra):
        out = out.replace(secret, REDACTED)
    out = _scrub_pem(out, patterns["pem"])
    out = _replace_spans(out, list(_jwt_spans(out, patterns)))
    for pattern in patterns["plain"]:
        out = pattern.sub(REDACTED, out)
    return _replace_spans(out, list(_assignments(out, patterns)))


def contains_secret(text, extra=()):
    if not text:
        return False
    for secret in _extra_secrets(extra):
        if secret in text:
            return True
    patterns = _patterns()
    return (patterns["pem"].search(text) is not None
            or next(_jwt_spans(text, patterns), None) is not None
            or any(p.search(text) for p in patterns["plain"])
            or next(_assignments(text, patterns), None) is not None)


# --------------------------------------------------------------------------------------------
# Files: state directory, atomic writes
# --------------------------------------------------------------------------------------------


def state_dir(env):
    explicit = env.get("HIVEMEM_INSTINCT_STATE_DIR")
    if explicit:
        return explicit
    runtime = env.get("XDG_RUNTIME_DIR")
    if runtime:
        return os.path.join(runtime, "hivemem-instincts")
    return os.path.join(env.get("HOME") or os.path.expanduser("~"), ".cache", "hivemem-instincts")


def _private_dir(path):
    """Creates path (mode 0700) and tightens it when it already exists with wider permissions."""
    os.makedirs(path, mode=0o700, exist_ok=True)
    try:
        if os.stat(path).st_mode & 0o777 != 0o700:
            os.chmod(path, 0o700)
    except OSError:
        pass


def _atomic_write(path, text):
    """Writes through a temporary file in the same directory and renames it over path."""
    tmp = "%s.%d.tmp" % (path, os.getpid())
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


class Breaker:
    """A file that keeps a failing server from being asked again for BREAKER_SECONDS."""

    def __init__(self, directory, name="server", clock=time.time):
        self.path = os.path.join(directory, "breaker-" + name)
        self.clock = clock

    def open(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                until = float(f.read().strip())
        except (OSError, ValueError):
            return False
        now = self.clock()
        # A clock that went backwards must not keep the breaker open for longer than it lasts.
        return now < until <= now + BREAKER_SECONDS

    def trip(self):
        try:
            _private_dir(os.path.dirname(self.path))
            _atomic_write(self.path, repr(self.clock() + BREAKER_SECONDS))
        except OSError:
            pass


def _file_token(session_id):
    """A file name part that is unique per session id: ASCII letters, digits and '-' stay, every
    other character becomes _XXXXXX; an id whose encoding is long is replaced by its hash (_h...)."""
    token = "".join(c if (c.isascii() and c.isalnum()) or c == "-" else "_%06x" % ord(c) for c in session_id)
    if len(token) > 120:
        import hashlib

        token = "_h" + hashlib.sha256(session_id.encode("utf-8", "surrogatepass")).hexdigest()[:40]
    return token


class State:
    """Per-session state files: prompt counter, last assistant message, session rules."""

    def __init__(self, directory):
        self.dir = directory

    def _path(self, session_id, suffix=".json"):
        if not session_id:
            raise ValueError("empty session id")
        return os.path.join(self.dir, "session-" + _file_token(session_id) + suffix)

    def load(self, session_id):
        data = _read_json(self._path(session_id))
        out = dict(SESSION_DEFAULTS, rules=[])
        if not isinstance(data, dict):
            return out
        for key in ("prompt_seq", "tail_seq"):
            if isinstance(data.get(key), int) and not isinstance(data.get(key), bool):
                out[key] = data[key]
        if isinstance(data.get("tail"), str):
            out["tail"] = data["tail"]
        if isinstance(data.get("tail_ok"), bool):
            out["tail_ok"] = data["tail_ok"]
        if isinstance(data.get("rules"), list):
            out["rules"] = [r for r in data["rules"] if _valid_rule(r)][-MAX_SESSION_RULES:]
        return out

    def save(self, session_id, data):
        _private_dir(self.dir)
        _atomic_write(self._path(session_id), json.dumps(data))

    def update(self, session_id, mutate):
        """Read-modify-write under a file lock, so that the hooks of one prompt do not lose updates."""
        _private_dir(self.dir)
        with _locked(self._path(session_id, ".lock")):
            data = self.load(session_id)
            result = mutate(data)
            if result is not False:
                self.save(session_id, data)
            return data

    def merge_rules(self, session_id, rules):
        """Adds the rules of an answer; the 12 most recently received are kept. Empty changes nothing."""
        fresh = [{"id": r["id"], "trigger": r["trigger"], "action": r["action"]}
                 for r in (rules if isinstance(rules, list) else []) if _valid_rule(r)]
        if not fresh:
            return

        def mutate(data):
            ids = {r["id"] for r in fresh}
            data["rules"] = ([r for r in data["rules"] if r["id"] not in ids] + fresh)[-MAX_SESSION_RULES:]

        self.update(session_id, mutate)

    def delete(self, session_id):
        for suffix in (".json", ".lock"):
            try:
                os.unlink(self._path(session_id, suffix))
            except FileNotFoundError:
                pass

    def sweep(self, max_age_hours=SWEEP_HOURS):
        """Removes session files not touched for max_age_hours."""
        limit = time.time() - max_age_hours * 3600
        removed = 0
        try:
            names = os.listdir(self.dir)
        except OSError:
            return 0
        name_set = set(names)
        for name in names:
            if not name.startswith("session-"):
                continue
            if name.endswith(".lock") and name[:-5] + ".json" in name_set:
                continue  # a live session's lock is never judged by its own age
            path = os.path.join(self.dir, name)
            try:
                if os.stat(path).st_mtime < limit:
                    os.unlink(path)
                    removed += 1
                    # The lock goes with its session file; it is never judged by its own age.
                    if name.endswith(".json") and name[:-5] + ".lock" in name_set:
                        os.unlink(os.path.join(self.dir, name[:-5] + ".lock"))
            except OSError:
                pass
        return removed


def _valid_rule(rule):
    return (isinstance(rule, dict) and isinstance(rule.get("id"), str) and rule["id"]
            and isinstance(rule.get("trigger"), str) and isinstance(rule.get("action"), str))


class _locked:
    """An exclusive flock on a file, waited for at most LOCK_WAIT_SECONDS."""

    def __init__(self, path):
        self.path = path
        self.fd = None

    def __enter__(self):
        try:
            import fcntl
        except ImportError:
            return self
        self.fd = os.open(self.path, os.O_RDWR | os.O_CREAT, 0o600)
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while True:
            try:
                fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return self
            except OSError:
                if time.monotonic() >= deadline:
                    os.close(self.fd)
                    self.fd = None
                    raise
                time.sleep(0.005)

    def __exit__(self, *exc):
        if self.fd is not None:
            os.close(self.fd)
        return False


# --------------------------------------------------------------------------------------------
# Project key
# --------------------------------------------------------------------------------------------


def normalize_remote(url):
    """host/owner/repo from any of the usual remote spellings, or None."""
    s = (url or "").strip()
    if not s:
        return None
    if "://" in s:
        authority, _, path = s.split("://", 1)[1].partition("/")
        host = authority.rpartition("@")[2]
        head, sep, port = host.rpartition(":")
        if sep and port.isdigit():
            host = head
    else:
        head, sep, path = s.partition(":")
        if not sep or "/" in head:
            host, path = "", s
        else:
            host = head.rpartition("@")[2]
    path = path.strip("/")
    if path.endswith(".git"):
        path = path[:-4].rstrip("/")
    if not path:
        return None
    return (host.lower() + "/" + path) if host else path


def _git(cwd, *args):
    import subprocess

    done = subprocess.run(("git", "-C", cwd) + args, stdin=subprocess.DEVNULL, capture_output=True,
                          text=True, timeout=GIT_TIMEOUT)
    return done.returncode, done.stdout.strip()


def _digest(text):
    import hashlib

    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def _resolve_project(cwd):
    code, remote = _git(cwd, "remote", "get-url", "origin")
    normalized = normalize_remote(remote) if code == 0 else None
    if normalized:
        return _digest(normalized), normalized.rpartition("/")[2]
    code, common = _git(cwd, "rev-parse", "--git-common-dir")
    if code != 0 or not common:
        return None, None
    # The plain output is relative to cwd in a main worktree; --path-format needs git 2.31.
    common = os.path.realpath(os.path.join(cwd, common))
    top = os.path.dirname(common) if os.path.basename(common) == ".git" else common
    return _digest(top), os.path.basename(top)


def project_key(cwd, cache_dir=None):
    """(key, label) of the repository at cwd, or (None, None). Cached per cwd in cache_dir."""
    if not cwd or not isinstance(cwd, str):
        return None, None
    cache_path = os.path.join(cache_dir, "projects.json") if cache_dir else None
    cache = _read_json(cache_path) if cache_path else None
    if not isinstance(cache, dict):
        cache = {}
    entry = cache.get(cwd)
    now = time.time()
    if isinstance(entry, dict) and isinstance(entry.get("at"), (int, float)):
        ttl = PROJECT_HIT_SECONDS if entry.get("key") else PROJECT_MISS_SECONDS
        if 0 <= now - entry["at"] < ttl:
            return entry.get("key"), entry.get("label")
    try:
        key, label = _resolve_project(cwd)
    except (OSError, ValueError):
        return None, None
    except Exception:  # subprocess.TimeoutExpired and friends: unknown, so not cached
        return None, None
    if cache_path:
        cache[cwd] = {"key": key, "label": label, "at": now}
        if len(cache) > PROJECT_CACHE_ENTRIES:
            for stale in sorted(cache, key=lambda k: cache[k].get("at", 0))[:len(cache) - PROJECT_CACHE_ENTRIES]:
                del cache[stale]
        try:
            _private_dir(cache_dir)
            _atomic_write(cache_path, json.dumps(cache))
        except OSError:
            pass
    return key, label


# --------------------------------------------------------------------------------------------
# Network
# --------------------------------------------------------------------------------------------


def request(path, payload, env, breaker=None):
    """POSTs payload as JSON to HIVEMEM_URL + path. Returns (status, data).

    status 0 means no answer (not configured, breaker open, refused, timed out, malformed);
    data is the decoded JSON object of a 2xx answer, else None. A refused or timed-out connect,
    a read timeout, a missed deadline and any 5xx answer trip the breaker; a 4xx answer does not.

    The exchange runs in a daemon worker thread. This thread waits on hard deadlines measured on
    a monotonic clock: name resolved and connected within CONNECT_TIMEOUT plus a little slack, the
    whole answer within TOTAL_TIMEOUT. Socket timeouts alone cannot give that (they apply per
    operation and do not cover name resolution). A worker that misses a deadline is abandoned;
    it never touches the state files, so it cannot hold a lock.
    """
    import threading

    url, token = env.get("HIVEMEM_URL"), env.get("HIVEMEM_HOOK_TOKEN")
    if not url or not token or "://" not in url:
        return 0, None
    if breaker is not None and breaker.open():
        return 0, None
    scheme, rest = url.split("://", 1)
    scheme = scheme.lower()
    if scheme not in ("http", "https"):
        return 0, None
    host, _, prefix = rest.partition("/")
    target = ("/" + prefix.strip("/") if prefix.strip("/") else "") + path
    body = json.dumps(payload).encode("utf-8")
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
               "Content-Length": str(len(body))}

    started = time.monotonic()
    shared = {"conn": None, "result": (0, None, False)}
    connected, done = threading.Event(), threading.Event()

    def work():
        try:
            shared["result"] = _exchange(scheme, host, target, body, headers, started + TOTAL_TIMEOUT,
                                         shared, connected)
        except BaseException:
            shared["result"] = (0, None, False)
        finally:
            connected.set()
            done.set()

    threading.Thread(target=work, daemon=True).start()
    in_time = (connected.wait(CONNECT_TIMEOUT + CONNECT_SLACK)
               and done.wait(max(0.0, started + TOTAL_TIMEOUT - time.monotonic())))
    if not in_time:
        _abandon(shared)
        if breaker is not None:
            breaker.trip()
        return 0, None
    status, data, trip = shared["result"]
    if trip and breaker is not None:
        breaker.trip()
    return status, data


def _abandon(shared):
    """Wakes a worker that blocks on its socket so that it ends soon."""
    conn = shared["conn"]
    try:
        import socket

        conn.sock.shutdown(socket.SHUT_RDWR)
    except (AttributeError, OSError):
        pass


def _exchange(scheme, host, target, body, headers, deadline, shared, connected):
    """The worker: resolve, connect, send, read. Returns (status, data, trips_breaker)."""
    import http.client

    conn = None
    try:
        if scheme == "https":
            import ssl

            context = ssl.create_default_context()
            conn = shared["conn"] = http.client.HTTPSConnection(host, timeout=CONNECT_TIMEOUT, context=context)
            http.client.HTTPConnection.connect(conn)  # name resolution and TCP only
            connected.set()
            _bound(conn, deadline)
            conn.sock = context.wrap_socket(conn.sock, server_hostname=conn.host)
        else:
            conn = shared["conn"] = http.client.HTTPConnection(host, timeout=CONNECT_TIMEOUT)
            conn.connect()
            connected.set()
        _bound(conn, deadline)
        conn.request("POST", target, body=body, headers=headers)
        _bound(conn, deadline)
        response = conn.getresponse()
        status, raw = response.status, b""
        while len(raw) <= MAX_RESPONSE_BYTES:
            _bound(conn, deadline)
            chunk = response.read(65536)
            if not chunk:
                break
            raw += chunk
    except (OSError, http.client.HTTPException):
        return 0, None, True
    except ValueError:
        return 0, None, False
    finally:
        if conn is not None:
            conn.close()
    if status >= 500:
        return status, None, True
    if not 200 <= status < 300:
        return status, None, False
    try:
        data = json.loads(raw.decode("utf-8"))
    except ValueError:
        return status, None, False
    return status, data if isinstance(data, dict) else None, False


def _bound(conn, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("total timeout")
    if conn.sock is not None:
        conn.sock.settimeout(remaining)


def post(path, payload, env, breaker=None):
    """The decoded answer of a successful POST, or None."""
    return request(path, payload, env, breaker)[1]


# --------------------------------------------------------------------------------------------
# Health snapshot (written by the capture subcommand, read here)
# --------------------------------------------------------------------------------------------

ERROR_CLASSES = ("child_missing", "child_exit", "child_error", "child_timeout", "no_output")
TODAY_KEYS = ("prompts_seen", "classified", "rules", "doubts", "dropped", "failed")


def _count(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else 0


def health_snapshot(directory):
    raw = _read_json(os.path.join(directory, "health.json"))
    raw = raw if isinstance(raw, dict) else {}
    today_raw = raw.get("today") if isinstance(raw.get("today"), dict) else {}
    same_day = today_raw.get("date") == time.strftime("%Y-%m-%d")

    def stamp(key):
        return raw[key] if isinstance(raw.get(key), str) and raw[key] else None

    return {
        "consecutive_failures": _count(raw.get("consecutive_failures")),
        "failing_since": stamp("failing_since"),
        "last_ok_at": stamp("last_ok_at"),
        "last_error": raw.get("last_error") if raw.get("last_error") in ERROR_CLASSES else None,
        "eligible_since_ok": _count(raw.get("eligible_since_ok")),
        "today": {k: (_count(today_raw.get(k)) if same_day else 0) for k in TODAY_KEYS},
    }


# --------------------------------------------------------------------------------------------
# Subcommands
# --------------------------------------------------------------------------------------------


class Context:
    """What a subcommand needs: configuration, the hook input and the state files."""

    def __init__(self, env, hook_input, stdout):
        self.env = env
        self.input = hook_input
        self.stdout = stdout
        self.session_id = hook_input["session_id"]
        self.dir = state_dir(env)
        self.state = State(self.dir)
        self.breaker = Breaker(self.dir)
        self.secrets = [env.get("HIVEMEM_HOOK_TOKEN"), env.get("HIVEMEM_ADMIN_TOKEN")]


def _answer_object(answer):
    """The object to print for a server answer, or None when it says nothing."""
    hso = answer.get("hookSpecificOutput")
    message = answer.get("systemMessage")
    message = message if isinstance(message, str) and message else None
    has_context = isinstance(hso, dict) and bool(hso.get("additionalContext"))
    if not has_context and message is None:
        return None
    out = {}
    if isinstance(hso, dict):
        out["hookSpecificOutput"] = hso
    if message is not None:
        out["systemMessage"] = message
    return out


def _print_answer(ctx, answer):
    out = _answer_object(answer)
    if out is not None:
        ctx.stdout.write(json.dumps(out))
        ctx.stdout.write("\n")
        ctx.stdout.flush()


def _with_project(ctx, payload):
    key, label = project_key(ctx.input.get("cwd"), ctx.dir)
    if key:
        payload["project_key"] = key
        payload["project_label"] = label
    return payload


def cmd_context(ctx):
    if ctx.breaker.open():
        return
    path = "/hooks/context"
    params = (ctx.env.get("HIVEMEM_HOOK_CONTEXT_PARAMS") or "").lstrip("?")
    if params:
        path += "?" + params
    answer = post(path, _with_project(ctx, dict(ctx.input)), ctx.env, ctx.breaker)
    if answer is None:
        return
    _print_answer(ctx, answer)
    ctx.state.merge_rules(ctx.session_id, answer.get("sessionRules"))


def cmd_session_start(ctx):
    try:
        if ctx.breaker.open():
            return
        import socket

        payload = _with_project(ctx, {
            "session_id": ctx.session_id, "cwd": ctx.input.get("cwd"), "source": ctx.input.get("source"),
            "machine": socket.gethostname(), "health": health_snapshot(ctx.dir)})
        answer = post("/hooks/instincts/digest", payload, ctx.env, ctx.breaker)
        if answer is None:
            return
        _print_answer(ctx, answer)
        ctx.state.merge_rules(ctx.session_id, answer.get("sessionRules"))
    finally:
        ctx.state.sweep()


def cmd_stop(ctx):
    message = ctx.input.get("last_assistant_message")
    ok = isinstance(message, str) and bool(message)
    tail = scrub(message[-SCRUB_INPUT_CHARS:], ctx.secrets)[-TAIL_CHARS:] if ok else ""

    def mutate(data):
        data["tail"], data["tail_seq"], data["tail_ok"] = tail, data["prompt_seq"], ok

    ctx.state.update(ctx.session_id, mutate)


def cmd_interrupt(ctx):
    ctx.state.update(ctx.session_id, lambda data: data.update(tail_ok=False))


def cmd_session_end(ctx):
    ctx.state.delete(ctx.session_id)


COMMANDS = {
    "session-start": cmd_session_start,
    "context": cmd_context,
    "stop": cmd_stop,
    "interrupt": cmd_interrupt,
    "session-end": cmd_session_end,
}


def main(argv, stdin, stdout, env):
    """Runs one subcommand; argv is the argument list without the program name. Always returns 0."""
    try:
        handler = COMMANDS.get(argv[0]) if argv else None
        if handler is None or env.get("HIVEMEM_INSTINCT_CHILD") == "1":
            return 0
        if not env.get("HIVEMEM_URL") or not env.get("HIVEMEM_HOOK_TOKEN"):
            return 0
        hook_input = json.loads(stdin.read())
        if not isinstance(hook_input, dict) or hook_input.get("agent_id"):
            return 0
        session_id = hook_input.get("session_id")
        if not isinstance(session_id, str) or not session_id:
            return 0
        handler(Context(env, hook_input, stdout))
    except BaseException:
        pass
    return 0


def _entry():
    """The process entry. Nothing runs outside the guard, nothing can raise or print, and the
    process ends with os._exit(0) so that no shutdown flush of a closed stream can fail."""
    try:
        import io

        stdin = io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8", errors="replace")
        main(sys.argv[1:], stdin, sys.stdout, os.environ)
    except BaseException:
        pass
    try:
        sys.stdout.flush()
    except BaseException:
        pass
    os._exit(0)


if __name__ == "__main__":
    _entry()
