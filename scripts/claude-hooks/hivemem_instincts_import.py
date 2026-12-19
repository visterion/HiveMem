"""The two imports of the instinct client, run by hand: import-memories (the feedback files of Claude Code's
auto-memory) and import-sessions (the rules stated in old chats, from Claude Code's transcripts).

hivemem_instincts.py loads this file, which must lie beside it, for these two subcommands only: that
script starts before every prompt and would otherwise compile all of this each time.
"""
from __future__ import annotations

import json
import os
import time

import hivemem_instincts as hi  # the running script itself, see its _load_imports

# --------------------------------------------------------------------------------------------
# Import of auto-memory feedback files (run by hand: import-memories [--dry-run] [--force] [--root DIR])
# --------------------------------------------------------------------------------------------

IMPORT_FS_ROOT = "/"  # the filesystem an encoded project directory name is resolved against
IMPORT_MAX_BYTES = 256 * 1024
IMPORT_MAX_CHECKS = 2000
IMPORT_RECORD = "imported.json"
# An import is run by hand: it can wait for a slow server, and one lost answer must not end it.
IMPORT_TIMEOUT, IMPORT_CONNECT_TIMEOUT, IMPORT_RETRY_WAIT = 30.0, 10.0, 2.0
NOT_FOUND = "project not found on this machine"


class _ImportStop(Exception):
    """Ends the import: the model or the server is not available, or the server refuses the token."""


class _ModelStop(_ImportStop):
    """The same, because the model gave no usable answer."""


class _ImportContext(hi.Context):
    """Sends the admin token, waits longer than a hook, and leaves the breakers of the hooks alone."""

    def __init__(self, env, stdout):
        super().__init__(dict(env, HIVEMEM_HOOK_TOKEN=env.get("HIVEMEM_ADMIN_TOKEN") or ""), {}, stdout)
        # Both configured tokens stay secrets, taken from the unchanged environment.
        self.secrets = [env.get("HIVEMEM_HOOK_TOKEN"), env.get("HIVEMEM_ADMIN_TOKEN")]
        self.capture_breaker = self.breaker = _NoBreaker()
        self.rejected = None
        self.trip_child_breaker = False
        self.stopping = False  # set on an interrupt: no further model call starts

    def send(self, path, payload):
        """One request, tried again once when no answer or a 5xx came. A second observe of the same source
        changes nothing on the server."""
        for attempt in range(2):
            if attempt:
                time.sleep(IMPORT_RETRY_WAIT)
            status, data = hi.request(path, payload, self.env, timeout=IMPORT_TIMEOUT, connect=IMPORT_CONNECT_TIMEOUT)
            if 0 < status < 500:
                break
        return status, data


class _Uncounted:
    """Stands in for Health: the import does not touch the counters of the capture path."""

    def bump(self, name):
        pass

    def child_failed(self, error):
        pass


class _NoBreaker:
    """The import is run by hand: it neither waits for a breaker nor trips one."""

    def open(self):
        return False

    def trip(self):
        pass


def memory_files(root):
    """(project dir name, path) of every *.md in <root>/<project dir>/memory/ except MEMORY.md,
    sorted. Unreadable directories are passed over."""
    found = []
    try:
        projects = sorted(os.listdir(root))
    except OSError:
        return found
    for project in projects:
        directory = os.path.join(root, project, "memory")
        try:
            names = sorted(os.listdir(directory))
        except OSError:
            continue
        found.extend((project, os.path.join(directory, n)) for n in names if n.endswith(".md") and n != "MEMORY.md")
    return found


def parse_front_matter(text):
    """(metadata, body) of a Markdown file with front matter, or None without a terminated block.

    Parsed by hand: `key: value` lines between the first two `---` lines; the lines under
    `metadata:` at the indentation of its first line form one nested level. Deeper lines, and a
    key at that level without a value (a nested map), are ignored. Values lose surrounding
    quotes. Line ends are expected as \\n (the caller normalises \\r\\n)."""
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return None
    try:
        end = next(i for i in range(1, len(lines)) if lines[i].strip() == "---")
    except StopIteration:
        return None
    meta, current, level = {}, None, None
    for line in lines[1:end]:
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" \t"))
        key, sep, value = line.strip().partition(":")
        if not sep:
            continue
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if indent:
            if current is None:
                continue
            if level is None:
                level = indent  # the first line under metadata: sets the level that counts
            if indent == level and value:
                current[key] = value
            continue
        level = None
        if key == "metadata" and not value:
            current = meta["metadata"] = {}
        else:
            current = None
            meta[key] = value
    return meta, "\n".join(lines[end + 1:])


def is_feedback(meta):
    nested = meta.get("metadata")
    return meta.get("type") == "feedback" or (isinstance(nested, dict) and nested.get("type") == "feedback")


def _encode_name(name):
    """A path component as Claude Code writes it in a project directory name: every character
    that is not an ASCII letter or digit becomes `-`."""
    return "".join(c if c.isascii() and c.isalnum() else "-" for c in name)


def resolve_project_dir(encoded, fs_root=None, max_entries=IMPORT_MAX_CHECKS):
    """The directory whose path Claude Code encoded as `encoded`, or None.

    Lists each directory from fs_root down and follows the entries whose encoded name matches the
    next part of `encoded` (followed by `-` or the end), in sorted order, depth first; the first
    complete match that is a directory wins. `.` and `..` are never followed, entries that are not
    directories are skipped, and a symbolic link is followed only when its real path stays under
    fs_root. At most max_entries listed entries in all; then it gives up."""
    root = IMPORT_FS_ROOT if fs_root is None else fs_root
    if not encoded or encoded[0] != "-":
        return None
    real_root = os.path.realpath(root)
    budget = [max_entries]

    def usable(path):
        if not os.path.isdir(path):
            return False
        if os.path.islink(path):
            real = os.path.realpath(path)
            return _is_below(real, real_root)
        return True

    # An explicit stack instead of recursion (a long name must not reach the recursion limit).
    # Items: (path, rest); rest "" means path is a complete match. Depth first in sorted order.
    stack = [(root, encoded[1:])]
    while stack:
        directory, rest = stack.pop()
        if not usable(directory):
            continue
        if not rest:
            return directory
        try:
            names = sorted(os.listdir(directory))
        except OSError:
            continue
        budget[0] -= len(names)
        if budget[0] < 0:
            return None
        found = []
        for name in names:
            coded = _encode_name(name)
            if name in (".", "..") or not (rest == coded or rest.startswith(coded + "-")):
                continue
            found.append((os.path.join(directory, name), rest[len(coded) + 1:]))
        # Pushed in reverse so that the first entry in sorted order is tried first.
        stack.extend(reversed(found))
    return None


class ImportRecord:
    """imported.json in the durable directory of the outbox: path -> size and mtime of every file
    the server accepted."""

    def __init__(self, directory):
        self.dir = directory
        self.path = os.path.join(directory, IMPORT_RECORD)

    def _files(self):
        data = hi._read_json(self.path)
        files = data.get("files") if isinstance(data, dict) else None
        return files if isinstance(files, dict) else {}

    def unchanged(self, path, stat):
        entry = self._files().get(path)
        return (isinstance(entry, dict) and entry.get("size") == stat.st_size
                and entry.get("mtime_ns") == stat.st_mtime_ns)

    def add(self, path, stat):
        hi._private_dir(self.dir)
        with hi._locked(self.path + ".lock", hi.OUTBOX_LOCK_WAIT):
            files = self._files()
            files[path] = {"size": stat.st_size, "mtime_ns": stat.st_mtime_ns}
            hi._atomic_write(self.path, json.dumps({"files": files}))


def _is_below(real, real_root):
    """Whether the real path is real_root or lies in it."""
    return os.path.commonpath([real_root, real]) == real_root


def _read_memory_file(root, path):
    """(stat, metadata, body) of a memory file, or (None, None, reason) when it cannot be used."""
    import stat as stat_module

    real = os.path.realpath(path)
    if not _is_below(real, os.path.realpath(root)):
        return None, None, "links outside the root"
    try:
        info = os.stat(real)
    except OSError:
        return None, None, "unreadable"
    if not stat_module.S_ISREG(info.st_mode):
        return None, None, "not a regular file"
    if info.st_size > IMPORT_MAX_BYTES:
        return None, None, "too large (over %d bytes)" % IMPORT_MAX_BYTES
    try:
        with open(path, "rb") as f:
            raw = f.read(IMPORT_MAX_BYTES + 1)
    except OSError:
        return None, None, "unreadable"
    if len(raw) > IMPORT_MAX_BYTES:
        return None, None, "too large (over %d bytes)" % IMPORT_MAX_BYTES
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return None, None, "not UTF-8"
    parsed = parse_front_matter(text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n"))
    if parsed is None:
        return None, None, "no terminated front matter"
    return info, parsed[0], parsed[1].strip()


def _local_iso(timestamp):
    import datetime

    return datetime.datetime.fromtimestamp(timestamp).astimezone().isoformat(timespec="seconds")


def import_observation(ctx, project, path, body, info):
    """The observation to send for one memory file: (body for observe, None) or (None, reason).

    The formulation prompt shapes the body into a rule, with the checks of any rule; the quote
    must be found in the body and falls back to its start when it is too short. The rule always
    belongs to the project the memory file belongs to, whatever scope the model chose; a file
    whose project directory is not a repository on this machine is skipped. It is sent without
    the marker, so that it never lifts a retirement the user made by hand. The project is
    resolved before the model call: the body of a file whose project is not on this machine is
    never sent. Raises _ImportStop when the model call fails."""
    if (hi.contains_secret(body, ctx.secrets) or hi.contains_secret(os.path.basename(path), ctx.secrets)
            or hi.contains_secret(project, ctx.secrets)):
        return None, "secret"
    directory = resolve_project_dir(project)
    key, label = hi.project_key(directory, ctx.dir) if directory else (None, None)
    if not key:
        return None, NOT_FOUND
    tally = {"ok": False, "error": None}
    rule = hi._ask(hi.FORMULATE_SYSTEM, hi.FORMULATE_SCHEMA, hi.formulation_input(body, ctx.secrets), ctx, tally)
    if rule is None:
        raise _ImportStop("the model call failed (%s)" % (tally["error"] or "no_output"))
    dropped = []
    found = hi.check_result(dict(rule, kind="rule", rule_id="", content_from="user"), body, [], dropped.append,
                         ctx.secrets, short_quote_fallback=True)
    if found is None:
        return None, "rejected by the checks (%s)" % ", ".join(r[len("dropped_"):] for r in dropped)
    return _import_entry(found["rule"], found["quote"], "%s/%s" % (project, os.path.basename(path)), key, label,
                         _local_iso(info.st_mtime), scope="project", source_ref=os.path.basename(path)), None


def _import_entry(rule, quote, origin, key, label, observed_at, **fields):
    """The body for observe of one imported rule. origin names its source on this machine; fields
    override or add."""
    import socket

    machine = socket.gethostname()
    return hi._without_none(dict(rule, kind="support", marker=False, quote=quote, source="import",
                              session_id="import:%s:%s" % (machine, origin), machine=machine, project_key=key,
                              project_label=label, observed_at=observed_at, **fields))


def _stop_on_status(status, endpoint):
    """Ends the import on an answer that every later file would get too."""
    if status in (401, 403):
        raise _ImportStop("token rejected (%d) by %s; use an admin token in HIVEMEM_ADMIN_TOKEN" % (status, endpoint))
    if status in (404, 405):
        raise _ImportStop("the server has no instinct endpoints (%s answered %d)" % (endpoint, status))


def _import_judged(ctx, observation, place_named, without=()):
    """(refusal, relation, instinct_id) from nearby and the judge for one observation (place_named as for
    _judged, without: ids of rules the judge is not to see); refusal says why nearby did not take it, else
    None. A failed judge is asked once more. Raises _ImportStop when the server is not available,
    _ModelStop when the judge is not."""
    rule = {k: observation[k] for k in ("trigger", "action")}
    for _ in range(2):
        ctx.nearby_status, tally = None, {"ok": False, "error": None}
        outcome, relation, instinct_id = hi._judged(ctx, rule, place_named, observation.get("project_key"),
                                                    _Uncounted(), tally, without)
        _stop_on_status(ctx.nearby_status, "nearby")
        if tally["error"] is None:
            break
    else:
        raise _ModelStop("the judge's model call failed (%s)" % tally["error"])
    if outcome == hi.KEEP:
        raise _ImportStop("the server was not available (nearby, status %s)" % ctx.nearby_status)
    if outcome == hi.DROPPED:
        return "nearby refused (status %s)" % ctx.nearby_status, None, None
    return None, relation, instinct_id


def _import_observe(ctx, observation, relation, instinct_id):
    """The observe answer for one judged observation. Raises _ImportStop when the server did not take it."""
    body = hi._without_none(dict(observation, relation=relation, instinct_id=instinct_id))
    status, data = ctx.send("/hooks/instincts/observe", body)
    _stop_on_status(status, "observe")
    if status == 0 or status >= 500 or status in hi.KEEP_STATUSES or status in (404, 405):
        raise _ImportStop("the server did not take the observation (status %d)" % status)
    if not 200 <= status < 300 or not isinstance(data, dict):
        return {"accepted": False, "reason": "status %d" % status}
    return data


def _import_send(ctx, observation, place_named):
    """nearby, the judge and observe for one observation: the observe answer, or
    {"accepted": False, "contradicts": <id>} without an observe call when the judge calls the rule
    the opposite of a stored one. Raises _ImportStop when the server or the model is not available."""
    refusal, relation, instinct_id = _import_judged(ctx, observation, place_named)
    if refusal is not None:
        return {"accepted": False, "reason": refusal}
    if relation == "opposite":
        # An import is a note written earlier: it must not set up a contradicting pair nobody linked.
        return {"accepted": False, "contradicts": instinct_id}
    return _import_observe(ctx, observation, relation, instinct_id)


def _import_args(argv, options, parsers, usage):
    """(options, error) from the arguments after the subcommand name. options holds the defaults: one
    that is False is a switch, any other takes a value, which its parser reads."""
    names = {"--" + name.replace("_", "-"): name for name in options}
    rest = list(argv)
    while rest:
        arg = rest.pop(0)
        name = names.get(arg)
        if name is None or (name in parsers and not rest):
            return None, "unknown argument %r; usage: %s" % (arg, usage)
        if name not in parsers:
            options[name] = True
            continue
        try:
            options[name] = parsers[name](rest.pop(0))
        except (OSError, ValueError, OverflowError):
            return None, "unusable value for %s; usage: %s" % (arg, usage)
    return options, None


def _directory_arg(text):
    return os.path.abspath(os.path.expanduser(text))


def _printer(stream):
    def put(text):
        stream.write(text + "\n")
        stream.flush()

    return put


def _import_env(env):
    """env with the admin token as a file with line ends of any kind gives it."""
    return dict(env, HIVEMEM_ADMIN_TOKEN=(env.get("HIVEMEM_ADMIN_TOKEN") or "").strip())


def _import_allowed(options, env, warn):
    if options["dry_run"]:
        return True
    if env.get("HIVEMEM_URL") and env.get("HIVEMEM_ADMIN_TOKEN"):
        if all("!" <= c <= "~" for c in env["HIVEMEM_ADMIN_TOKEN"]):
            return True
        warn("HIVEMEM_ADMIN_TOKEN holds characters that no token has (a control character, a space or a letter "
             "outside ASCII); nothing was sent")
        return False
    warn("the import needs HIVEMEM_URL and an admin token in HIVEMEM_ADMIN_TOKEN (the server takes imports "
         "from no other role); nothing was sent. --dry-run works without both")
    return False


def _import_context(env, stdout, warn):
    """The context of an import, or None while the model is known to fail."""
    ctx = _ImportContext(env, stdout)
    if hi.Breaker(ctx.dir, hi.CHILD_BREAKER).open():
        warn("the model failed recently (timeout or no claude on PATH); try again in a few minutes")
        return None
    return ctx


def cmd_import_memories(argv, env, stdout, stderr):
    """Imports the feedback files of Claude Code's auto-memory as instincts. Returns the exit code:
    0 when every file was handled (imported or reported and skipped), 1 when the import did not
    start or stopped, 2 for a usage error. Only HIVEMEM_ADMIN_TOKEN is used: the server takes
    imports from an admin alone. A dry run sends nothing to it and needs neither token nor URL."""
    say, warn, env = _printer(stdout), _printer(stderr), _import_env(env)
    home = env.get("HOME") or os.path.expanduser("~")
    options, error = _import_args(
        argv, {"dry_run": False, "force": False, "root": os.path.join(home, ".claude", "projects")},
        {"root": _directory_arg}, "import-memories [--dry-run] [--force] [--root DIR]")
    if error:
        warn(error)
        return 2
    if not _import_allowed(options, env, warn):
        return 1
    root = options["root"]
    if not os.path.isdir(root):
        say("no auto-memory directory at %s: nothing to import" % root)
        return 0
    ctx = _import_context(env, stdout, warn)
    if ctx is None:
        return 1
    # Durable, next to the outbox: the runtime directory of the state files is gone after a reboot.
    record = ImportRecord(hi.outbox_dir(env))
    counts = {"imported": 0, "already imported": 0, "not feedback": 0, "secret": 0, "skipped": 0}

    def skip(name, reason, counter="skipped"):
        counts[counter] += 1
        if options["dry_run"]:
            say(json.dumps({"file": name, "skipped": reason}))
        else:
            warn("skipped %s: %s" % (name, reason))

    for project, path in memory_files(root):
        # As reported: a credential in a file or directory name is never printed.
        name = hi.scrub(project + "/" + os.path.basename(path), ctx.secrets)
        try:
            info, meta, body = _read_memory_file(root, path)
            if info is None:
                skip(name, body)
                continue
            if not is_feedback(meta):
                counts["not feedback"] += 1
                continue
            if not options["force"] and record.unchanged(os.path.abspath(path), info):
                counts["already imported"] += 1
                if options["dry_run"]:
                    say(json.dumps({"file": name, "skipped": "already imported"}))
                else:
                    say("%s: already imported" % name)
                continue
            if not body.strip():
                skip(name, "empty body")
                continue
            observation, reason = import_observation(ctx, project, path, body, info)
            if observation is None:
                skip(name, reason, "secret" if reason == "secret" else "skipped")
                continue
            if options["dry_run"]:
                say(json.dumps({"file": name, "observe": observation}))
                continue
            answer = _import_send(ctx, observation, hi.names_place(body, observation.get("project_label")))
            if answer.get("accepted") is True:
                counts["imported"] += 1
                kind = "new instinct" if answer.get("created") else "support"
                try:
                    record.add(os.path.abspath(path), info)
                except OSError as e:
                    warn("%s: imported but not recorded (%s); a later run sends it again" % (name, e.strerror or e))
                    continue
                say("%s: imported (%s)" % (name, kind))
            elif answer.get("contradicts"):
                skip(name, "contradicts an existing rule (%s), not imported" % answer["contradicts"])
            else:
                skip(name, "refused by the server (%s)" % answer.get("reason"))
        except _ImportStop as stop:
            warn("stopped at %s: %s; files already imported stay recorded" % (name, stop))
            return 1
        except Exception as e:  # one file must not end the run
            skip(name, "failed (%s)" % type(e).__name__)
    say("done: " + ", ".join("%s: %d" % item for item in counts.items()))
    return 0


# --------------------------------------------------------------------------------------------
# Import of old chats (run by hand: import-sessions). The only place that reads transcripts; their
# format is Claude Code's own and may change, so an entry counts only when it has a known shape.
# --------------------------------------------------------------------------------------------

NOT_TYPED_FLAGS = ("textNotTyped", "mayNotBeTyped", "hostSaysNotTyped", "fromConnector")
NOT_CHAT_FLAGS = ("isMeta", "isCompactSummary", "isSidechain", "toolUseResult")
PROMPT_SOURCES = ("typed", "queued", "sdk", "suggestion_accepted")
QUEUED_COMMAND = "queued_command"
MAX_ID_CHARS = 100
CHAT_FIRST_TIME = 1577836800  # 2020-01-01, before there were any such chats


def _temp_roots(env):
    return [os.path.realpath(path) for path in ("/tmp", env.get("TMPDIR")) if path]


def _storable(text):
    """Whether the server and the disk can take text: no half of a surrogate pair, which JSON can carry, and
    no NUL."""
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return "\0" not in text


def _block_text(content):
    """The text of a message: a string as it is, of a block list the text blocks; None when it has no
    usable shape or holds a tool result."""
    if isinstance(content, str):
        return content
    if not isinstance(content, list) or any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
        return None
    return "\n".join(b["text"] for b in content
                     if isinstance(b, dict) and b.get("type") == "text" and isinstance(b.get("text"), str))


def _human_prompt(entry, counts):
    """{"shape", "text", "typed"} of an entry that holds a human prompt, else None.

    Two shapes exist: a user entry, and an attachment for a prompt sent while Claude was working.
    typed is False for text that a person sent without typing it, and for `claude -p`, whose
    entries say "human" too but name no client platform."""
    shape = entry.get("type")
    held = entry.get("attachment") if shape == "attachment" else entry
    if shape not in ("user", "attachment") or not isinstance(held, dict):
        return None
    if any(e.get(flag) for flag in NOT_CHAT_FLAGS for e in (entry, held)):
        return None
    origin = held.get("origin") or entry.get("origin")
    if shape == "user":
        message = entry.get("message")
        text = _block_text(message.get("content")) if isinstance(message, dict) else None
        if text is not None and origin is None:
            counts["without origin"] += 1
    else:
        text = _block_text(held.get("prompt"))
        if (held.get("type"), held.get("commandMode"), held.get("humanTurn")) != (QUEUED_COMMAND, "prompt", True):
            return None
    if text is None or not isinstance(origin, dict) or origin.get("kind") != "human":
        return None
    source = entry.get("promptSource")
    if shape == "user" and source not in PROMPT_SOURCES:
        return None
    typed = (shape == "attachment" or source in ("typed", "queued")
             or source == "sdk" and bool(entry.get("clientPlatform")))
    return {"shape": QUEUED_COMMAND if shape == "attachment" else shape, "text": text,
            "typed": typed and not any(e.get(flag) for flag in NOT_TYPED_FLAGS for e in (entry, held))}


def _chat_time(value):
    """The seconds since the epoch of an ISO-8601 time; a time without offset is local. ValueError when
    it is none."""
    import datetime

    if not isinstance(value, str):
        raise ValueError("no time")
    # Python before 3.11 does not read the Z.
    return datetime.datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value).timestamp()


def _credible_time(value):
    """_chat_time, or None for no time, one before CHAT_FIRST_TIME or one in the future."""
    try:
        at = _chat_time(value)
    except (ValueError, OverflowError, OSError):
        return None
    return at if CHAT_FIRST_TIME <= at <= time.time() + 86400 else None


def _read_transcript(path, secrets, temp_roots, counts):
    """The human prompts of one transcript in their order, each with the assistant's last text before it.
    Read line by line; nothing else of a line is kept. A session started below one of temp_roots has none.
    An entry with characters that cannot be stored, or without an id or a credible time, is counted and
    passed over."""
    found, said, started = [], "", False
    with open(path, "rb") as f:
        for line in f:
            try:
                entry = json.loads(line)
            except (ValueError, RecursionError):
                continue
            if not isinstance(entry, dict):
                continue
            cwd = entry.get("cwd") if isinstance(entry.get("cwd"), str) else None
            if cwd and not started and _storable(cwd):
                started = True
                real = os.path.realpath(os.path.join("/", cwd))
                if any(_is_below(real, temp_root) for temp_root in temp_roots):
                    return []
            if entry.get("type") == "assistant":
                message = entry.get("message")
                if isinstance(message, dict) and not entry.get("isSidechain") and not entry.get("isApiErrorMessage"):
                    said = _block_text(message.get("content")) or said
                continue
            prompt = _human_prompt(entry, counts)
            if prompt is None:
                continue
            counts["human"] += 1
            ids = entry.get("uuid"), entry.get("sessionId")
            at = _credible_time(entry.get("timestamp"))
            if (at is None or not _storable(prompt["text"]) or not _storable(cwd or "")
                    or not all(isinstance(i, str) and 0 < len(i) <= MAX_ID_CHARS and i.isprintable() for i in ids)):
                counts["unusable"] += 1
                continue
            found.append(dict(prompt, uuid=ids[0], session=ids[1], at=at, cwd=cwd, tail=hi._tail_of(said, secrets)))
    return found


def _transcript_files(root):
    """<root>/<project>/*.jsonl, sorted: regular files that do not lead out of root. Subagent transcripts
    lie deeper and are not listed."""
    import stat

    real_root, found = os.path.realpath(root), []
    for project in sorted(os.listdir(root)):
        directory = os.path.join(root, project)
        try:
            names = sorted(os.listdir(directory))
        except OSError:
            continue
        for name in names:
            real = os.path.realpath(os.path.join(directory, name))
            try:
                if name.endswith(".jsonl") and _is_below(real, real_root) and stat.S_ISREG(os.stat(real).st_mode):
                    found.append(real)
            except OSError:
                continue
    return found


def chat_prompts(root, env, secrets):
    """(prompts, counts): every prompt below root that live capture would have looked at, newest first.

    A prompt that stands in several files (a resumed session copies them) counts once, by uuid; one
    sent while Claude was working counts once when it stands there as a user entry too. The order,
    by time over all files, does not depend on the files' names."""
    counts = {"human": 0, "without origin": 0, "unusable": 0, "unreadable files": 0}
    files, temp_roots = [], _temp_roots(env)
    for path in _transcript_files(root):
        try:
            files.append(_read_transcript(path, secrets, temp_roots, counts))
        except OSError:
            counts["unreadable files"] += 1
    entered = {(p["session"], p["text"].strip()) for found in files for p in found if p["shape"] == "user"}
    prompts = {}
    for found in files:
        seq = 0
        for prompt in found:
            if prompt["shape"] == QUEUED_COMMAND and (prompt["session"], prompt["text"].strip()) in entered:
                continue
            seq += 1
            ok, marker = hi.eligible(prompt["text"], {"prompt_seq": seq})
            if ok and prompt["typed"]:
                prompts.setdefault(prompt["uuid"], dict(prompt, marker=marker))
    return sorted(prompts.values(), key=lambda p: (p["at"], p["uuid"]), reverse=True), counts


CHAT_RECORD = "imported-chats.json"
CHAT_WORKERS = 4
CHAT_PROGRESS = 25
CHAT_LIST_LIMIT = 200  # the most rules the instincts tool returns
# The server moves an observed_at of more than 14 days ago forward to that limit, which would turn the
# order of old statements around. They are sent as this old, one second apart.
CHAT_OLD_AGE = 13 * 86400
CHAT_CLOCK_SECONDS = 20 * 3600  # how long a resumed import counts from the first run's start
CHAT_RETRIED = ("project not found", "refused")  # not finished: a later run tries again, from the cached verdict
CHAT_USAGE = ("import-sessions [--dry-run | --unreviewed] [--days N] [--until ISO-TIME] [--limit N] "
              "[--exclude FILE] [--force] [--root DIR]")


class ChatRecord:
    """imported-chats.json in the durable directory of the outbox.

    "verdicts", shared by all servers: prompt uuid -> what the model calls gave, until the prompt is
    finished. It holds the checked rule and quote, never the prompt. "servers", by a hash of the
    address: "done" (uuid -> outcome of every finished prompt), "supports" (chat session -> ids of
    the rules it supports), "rules" (rule id -> time of its newest statement seen here), "reports" (uuid
    -> what was printed about it, until a run comes to its end) and "clock" (the start of the import, see
    clock()). A verdict no dry run has printed yet is marked "unseen". One run at a time uses it: its
    whole run holds a lock."""

    def __init__(self, directory, url, key):
        self.dir = directory
        self.path = os.path.join(directory, CHAT_RECORD)
        self.key = key  # of the model and its prompts: a verdict of any other is void
        data = hi._read_json(self.path)
        self.data = data if isinstance(data, dict) else {}
        for name in ("verdicts", "servers"):
            if not isinstance(self.data.get(name), dict):
                self.data[name] = {}
        self.server_key = hi._digest(_server_address(url)) if url else None
        stored = self.data["servers"].get(self.server_key)
        self.server = stored if isinstance(stored, dict) else {}
        for name in ("done", "supports", "rules", "reports"):
            if not isinstance(self.server.get(name), dict):
                self.server[name] = {}

    def save(self):
        hi._private_dir(self.dir)
        hi._atomic_write(self.path, json.dumps(self.data))

    def verdict(self, uuid):
        verdict = self.data["verdicts"].get(uuid)
        return verdict if isinstance(verdict, dict) and verdict.get("key") == self.key else None

    def put_verdict(self, uuid, verdict):
        self.data["verdicts"][uuid] = dict(verdict, key=self.key, unseen=True)
        self.save()

    def reviewed(self, uuid):
        verdict = self.verdict(uuid)
        return verdict is not None and not verdict.get("unseen")

    def finish(self, uuid, outcome, report=None):
        self.data["servers"][self.server_key] = self.server
        self.server["done"][uuid] = outcome
        self.data["verdicts"].pop(uuid, None)
        if report:
            self.server["reports"][uuid] = report

    def supports(self, session, instinct_id):
        return instinct_id in self.server["supports"].get(session, ())

    def stated(self, session, instinct_id, at):
        """Remembers that the chat said the rule at that time and supports it."""
        if not self.supports(session, instinct_id):
            self.server["supports"].setdefault(session, []).append(instinct_id)
        self.heard(instinct_id, at)

    def heard(self, instinct_id, at):
        self.server["rules"][instinct_id] = max(at, self.server["rules"].get(instinct_id, at))

    def clock(self):
        """The time from which the age of old statements counts: the start of the import, also for a run
        that resumes it within CHAT_CLOCK_SECONDS, so that their order holds over both."""
        now, stored = time.time(), self.server.get("clock")
        if not isinstance(stored, (int, float)) or not 0 <= now - stored < CHAT_CLOCK_SECONDS:
            self.server["clock"] = now
        return self.server["clock"]


def _server_address(url):
    """host[:port][/prefix] of a server URL, without credentials."""
    authority, _, path = url.split("://", 1)[-1].partition("/")
    return (authority.rpartition("@")[2].lower() + "/" + path.strip("/")).rstrip("/")


def _chat_project(cwd, env, cache_dir):
    """The project of a prompt's working directory. One that is gone (a removed worktree) belongs to the
    repository its nearest remaining parent is in, unless that is the home directory or the root."""
    if not cwd or not os.path.isabs(cwd):
        return None, None
    if not os.path.isdir(cwd):
        barred = {os.path.realpath(env.get("HOME") or os.path.expanduser("~")), os.path.realpath(os.sep)}
        while not os.path.isdir(cwd):
            cwd = os.path.dirname(cwd)
        try:
            code, top = hi._git(cwd, "rev-parse", "--show-toplevel")
        except Exception:  # no git, or subprocess.TimeoutExpired
            return None, None
        if code != 0 or not top or os.path.realpath(top) in barred:
            return None, None
    return hi.project_key(cwd, cache_dir)


class _Reasons(_Uncounted):
    """Collects why a check dropped an answer."""

    def __init__(self):
        self.names = []

    def bump(self, name):
        self.names.append(name[len("dropped_"):])


def _at_prompt(stop, prompt):
    """stop with the prompt it happened at, and what to do when the prompt is the cause."""
    hint = "; when only this prompt fails, leave it out with --exclude" if isinstance(stop, _ModelStop) else ""
    return type(stop)("%s at prompt %s%s" % (stop, prompt["uuid"], hint))


def _chat_verdict(ctx, prompt, label):
    """What the model calls make of one prompt: {"verdict": "none"}, {"verdict": "dropped", "reason"},
    {"verdict": "doubt", "quote"} or {"verdict": "rule", "rule", "quote", "place_named"}. A failed
    call is tried once more; then raises _ImportStop."""
    state = {"rules": [], "tail": prompt["tail"], "tail_ok": bool(prompt["tail"]), "tail_seq": 1, "prompt_seq": 2}
    for _ in range(2):
        if ctx.stopping:
            raise _ImportStop("interrupted")
        reasons, tally = _Reasons(), {"ok": False, "error": None}
        found = hi._distil(ctx, prompt["text"], state, prompt["marker"], reasons, tally, from_chat=True)
        if tally["error"] is None:
            break
    else:
        raise _at_prompt(_ModelStop("the model call failed (%s)" % tally["error"]), prompt)
    if reasons.names:
        return {"verdict": "dropped", "reason": reasons.names[0]}
    if found is None:
        return {"verdict": "none"}
    if not all(_storable(text) for text in [found["quote"], *(found["rule"] or {}).values()]):
        return {"verdict": "dropped", "reason": "characters"}
    if found["rule"] is None:
        return {"verdict": "doubt", "quote": found["quote"]}
    return {"verdict": "rule", "rule": found["rule"], "quote": found["quote"],
            "place_named": hi.names_place(prompt["text"], label)}


def _end_calls(ctx, pool, running):
    """Ends the model calls that run, so that an interrupt does not wait for them."""
    import signal

    ctx.stopping = True
    pool.shutdown(wait=False, cancel_futures=True)
    # More than once: a call may have been about to start its child.
    while not all(future.done() for future in running):
        for proc in list(hi._children):
            if proc.returncode is None:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except OSError:
                    pass
        time.sleep(0.02)
    return [f for f in running if not f.cancelled() and f.exception() is None]


def _read_chats(ctx, batch, project_of, record, warn):
    """Gives every prompt of batch its verdict, at most CHAT_WORKERS at a time, and stores each when it is
    there. Raises the first _ImportStop after the calls already running have ended; on an interrupt or any
    other error these calls are ended and what the finished ones gave is stored."""
    from concurrent import futures

    unread = [p for p in batch if record.verdict(p["uuid"]) is None]
    todo, read, running, stop = iter(unread), len(batch) - len(unread), {}, None

    def store(future):
        prompt, key, label = running.pop(future)
        record.put_verdict(prompt["uuid"], dict(future.result(), at=prompt["at"], project_key=key,
                                                project_label=label))

    pool = futures.ThreadPoolExecutor(CHAT_WORKERS)
    try:
        while True:
            while stop is None and len(running) < CHAT_WORKERS:
                prompt = next(todo, None)
                if prompt is None:
                    break
                key, label = project_of(prompt)  # git runs in this thread only
                running[pool.submit(_chat_verdict, ctx, prompt, label)] = (prompt, key, label)
            if not running:
                break
            for future in futures.wait(running, return_when=futures.FIRST_COMPLETED).done:
                try:
                    store(future)
                except _ImportStop as e:
                    stop = stop or e
                    continue
                read += 1
                if read % CHAT_PROGRESS == 0:
                    warn("read %d of %d prompts" % (read, len(batch)))
    except BaseException:
        warn("stopping: the model calls that still run are ended")
        for future in _end_calls(ctx, pool, running):
            store(future)
        raise
    pool.shutdown()
    if stop is not None:
        raise stop


def _inactive_rules(ctx, warn):
    """The ids of the rules that are switched off, replaced or retired, from the MCP tool instincts. Raises
    _ImportStop when the server cannot tell."""
    inactive = set()
    for wanted in ("off", "retired"):
        status, data = ctx.send("/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
            "name": "instincts", "arguments": {"status": wanted, "limit": CHAT_LIST_LIMIT}}})
        _stop_on_status(status, "/mcp")
        if not 200 <= status < 300:
            raise _ImportStop("the server was not available (/mcp, status %d)" % status)
        try:
            if data["result"].get("isError"):
                raise ValueError
            rules = json.loads(data["result"]["content"][0]["text"])
            inactive.update(rule["id"] for rule in rules)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            raise _ImportStop("the server has no working `instincts` tool: it needs HiveMem 9.46.0 or newer with "
                              "hivemem.instincts.enabled=true") from None
        if len(rules) >= CHAT_LIST_LIMIT:
            warn("the server lists only %d rules that are %s; any other counts as on" % (CHAT_LIST_LIMIT, wanted))
    return inactive


def _check_server(ctx, warn):
    """Asks what the import will need, with a fixed text: the tool list refuses a hook token and nearby any
    other but an admin's, so a wrong token or server shows before the first model call."""
    _inactive_rules(ctx, warn)
    status, _ = ctx.send("/hooks/instincts/nearby", {"text": "When checking the connection"})
    _stop_on_status(status, "nearby")
    if not 200 <= status < 300:
        raise _ImportStop("the server was not available (nearby, status %d)" % status)


def _rule_text(rule):
    return " ".join(("%s -> %s" % (rule["trigger"], rule["action"])).split())


def _send_chat_rule(ctx, observation, place_named, prompt, inactive, record):
    """(counter, message) for one rule: nearby, the judge and, unless that forbids it, observe.

    The rules go out newest first and an import never replaces a rule, so the latest statement stays. An
    opposite is held back where the stored rule is on and applies, or was stated again later than this
    prompt while it is switched off. Any other opposite, or the same rule in another project, says nothing
    about the remaining candidates, so the judge is asked again without it; the first "same" stands
    when no opposite to hold back turns up."""
    switched_off = "not active", "matches a switched-off or retired rule, not active"
    without, same_elsewhere = set(), None
    while True:
        refusal, relation, instinct_id = _import_judged(ctx, observation, place_named, without)
        if refusal is not None:
            return "refused", refusal
        if relation == "new":
            break
        stored, known = ctx.judged, record.server["rules"].get(instinct_id)
        elsewhere = (stored.get("scope_kind") == "project" and bool(stored.get("project_label"))
                     and stored["project_label"] != observation.get("project_label"))
        if relation == "same":
            if not elsewhere or instinct_id in inactive:
                break
            same_elsewhere = same_elsewhere or instinct_id
            without.add(instinct_id)
            continue
        reason = None
        if elsewhere:
            pass
        elif instinct_id not in inactive:
            reason = ("NEWER statement not applied, change by hand" if known is not None and prompt["at"] > known
                      else "contradicts an existing rule, not imported")
        elif known is not None and prompt["at"] < known:
            reason = "older than a statement of a switched-off or retired rule that it contradicts, not imported"
        if reason:
            return "contradicts", "%s | stored rule %s: %s" % (reason, instinct_id, _rule_text(stored))
        without.add(instinct_id)
    if same_elsewhere:
        relation, instinct_id = "same", same_elsewhere
    if relation == "same":
        if instinct_id in inactive:
            record.heard(instinct_id, prompt["at"])
            return switched_off
        if record.supports(prompt["session"], instinct_id):
            record.heard(instinct_id, prompt["at"])
            return "already supported by the same chat", None
    answer = _import_observe(ctx, observation, relation, instinct_id)
    if answer.get("accepted") is not True:
        return "refused", "refused by the server (%s)" % answer.get("reason")
    if isinstance(answer.get("instinct_id"), str):
        record.stated(prompt["session"], answer["instinct_id"], prompt["at"])
        if answer.get("on") is False:
            inactive.add(answer["instinct_id"])
    if answer.get("on") is False:
        return switched_off
    return "imported", "imported (%s)" % ("new instinct" if answer.get("created") else "support")


def _exclude_arg(path):
    """The uuids in a file: one per line, blank lines and lines starting with # aside."""
    with open(os.path.expanduser(path), encoding="utf-8") as f:
        return {line.strip() for line in f if line.strip() and not line.lstrip().startswith("#")}


def _positive_arg(text):
    if int(text) <= 0:
        raise ValueError("not positive")
    return int(text)


def cmd_import_sessions(argv, env, stdout, stderr):
    """Imports the rules a user stated in the Claude Code chats whose transcripts are still on this machine.
    Returns the exit code, as import-memories does; 1 also when no transcript has a known format. Two
    steps: in a dry run the model reads every prompt (4 at a time, verdicts are cached) and the rules are
    printed; the real run sends these rules, newest first, and no others. --unreviewed does both at once."""
    for stream in (stdout, stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")  # a narrow terminal encoding ends no run
    say, warn, env = _printer(stdout), _printer(stderr), _import_env(env)
    config = env.get("CLAUDE_CONFIG_DIR") or os.path.join(env.get("HOME") or os.path.expanduser("~"), ".claude")
    options, error = _import_args(
        argv, {"dry_run": False, "unreviewed": False, "force": False, "days": None, "until": None, "limit": None,
               "exclude": set(), "root": os.path.join(config, "projects")},
        {"days": _positive_arg, "until": _chat_time, "limit": _positive_arg, "exclude": _exclude_arg,
         "root": _directory_arg}, CHAT_USAGE)
    if error:
        warn(error)
        return 2
    if not _import_allowed(options, env, warn):
        return 1
    if not os.path.isdir(options["root"]):
        say("no transcripts at %s: nothing to import" % options["root"])
        return 0
    ctx = _import_context(env, stdout, warn)
    if ctx is None:
        return 1
    key = hi._digest("\0".join((env.get("HIVEMEM_INSTINCT_MODEL") or "haiku", hi.CLASSIFY_SYSTEM, hi.CLASSIFY_SCHEMA,
                             hi.FORMULATE_SYSTEM, hi.FORMULATE_SCHEMA)))
    try:
        prompts, found = chat_prompts(options["root"], env, ctx.secrets)
        if found["human"] == found["unusable"]:
            warn("no entry below %s has the expected format of a typed prompt: there are no chats, or this version of "
                 "Claude Code writes its transcripts in another format (entries without an origin: %d, "
                 "unusable: %d)" % (options["root"], found["without origin"], found["unusable"]))
            return 1
        unknown = options["exclude"] - {p["uuid"] for p in prompts}
        if unknown:
            warn("no prompt has the id %s of the --exclude file; nothing was done"
                 % ", ".join(hi.scrub(u[:MAX_ID_CHARS], ctx.secrets) for u in sorted(unknown)))
            return 2
        directory = hi.outbox_dir(env)
        hi._private_dir(directory)
        with hi._locked(os.path.join(directory, CHAT_RECORD + ".lock"), 0):
            record = ChatRecord(directory, env.get("HIVEMEM_URL"), key)
            return _import_chats(ctx, options, prompts, found, record, say, warn)
    except _ImportStop as stop:
        warn("stopped: %s; what is done stays recorded, run the command again to go on" % stop)
    except BlockingIOError:
        warn("another import-sessions is running; nothing was done")
    except KeyboardInterrupt:
        warn("stopped; what is done stays recorded")
    except Exception as e:  # never silent: main() would turn it into success
        warn("stopped: failed (%s); what is done stays recorded" % type(e).__name__)
    return 1


def _chat_batch(options, wanted, record):
    """(prompts to handle, counts, number left for later) of the wanted prompts, newest first.

    A run that may read takes the unread ones up to --limit; nothing older than the first unread one
    beyond it goes along, since that one could say the opposite. Any other run takes only what a dry run
    has shown."""
    reads = options["dry_run"] or options["unreviewed"]
    batch, unread, left = [], 0, 0
    counts = {"not reviewed": 0, "excluded": 0, "already finished": 0}
    for prompt in wanted:
        uuid = prompt["uuid"]
        if uuid in options["exclude"]:
            counts["excluded"] += 1
            if not options["dry_run"]:
                record.finish(uuid, "excluded")
        elif uuid in record.server["done"] and not options["force"]:
            counts["already finished"] += 1
        elif not reads:
            if record.reviewed(uuid):
                batch.append(prompt)
            else:
                counts["not reviewed"] += 1
        else:
            unread += record.verdict(uuid) is None
            if options["limit"] is not None and unread > options["limit"]:
                left += 1
            else:
                batch.append(prompt)
    return batch, counts, left


def _import_chats(ctx, options, prompts, found, record, say, warn):
    """Both steps of cmd_import_sessions for the prompts (newest first) not finished yet."""
    dry_run, projects = options["dry_run"], {}

    def project_of(prompt):
        cwd = prompt["cwd"]
        if cwd not in projects:
            projects[cwd] = _chat_project(cwd, ctx.env, ctx.dir)
        return projects[cwd]

    since = time.time() - options["days"] * 86400 if options["days"] else None
    wanted = [p for p in prompts if (since is None or p["at"] >= since)
              and (options["until"] is None or p["at"] < options["until"])]
    batch, passed, left = _chat_batch(options, wanted, record)
    if passed["excluded"] and not dry_run:
        record.save()  # before anything can stop the run: the next one may come without --exclude
    counts = dict.fromkeys(("rules", "imported", "already supported by the same chat", "not active", "contradicts",
                            "refused", "project not found", "doubt without a rule", "dropped", "no rule"), 0)
    counts.update(passed)
    if dry_run and not ctx.env.get("HIVEMEM_URL"):
        warn("HIVEMEM_URL is not set: which prompts are already imported is not known, so they are listed again")
    if not dry_run and record.server["reports"]:
        say("reported by an earlier run that stopped:")
        for report in record.server["reports"].values():
            say(hi.scrub(report, ctx.secrets))
        say("end of the earlier reports")
    if batch and not dry_run:
        say("importing into %s" % hi.scrub(_server_address(ctx.env["HIVEMEM_URL"]), ctx.secrets))
        _check_server(ctx, warn)
    _read_chats(ctx, batch, project_of, record, warn)

    oldest = record.clock() - CHAT_OLD_AGE
    old_rank = {p["uuid"]: n for n, p in enumerate(p for p in prompts if p["at"] < oldest)}
    inactive = None
    try:
        for n, prompt in enumerate(batch, start=1):
            verdict, uuid = record.verdict(prompt["uuid"]), prompt["uuid"]
            kind, rule, quote = verdict["verdict"], verdict.get("rule"), verdict.get("quote")
            key, label, place_named = (verdict.get(k) for k in ("project_key", "project_label", "place_named"))
            if not key:
                key, label = project_of(prompt)
                if key and kind == "rule":
                    place_named = hi.names_place(prompt["text"], label)  # its name was not known before
            shown = {"uuid": uuid, "date": _local_iso(prompt["at"])[:10],
                     "project": hi.scrub(label or os.path.basename((prompt["cwd"] or "").rstrip("/")), ctx.secrets)}
            reason, report = verdict.get("reason"), None
            # A dry run may not have known the tokens that the real run has.
            texts = [quote] + ([rule["trigger"], rule["action"], rule["why"]] if rule else [])
            if any(hi.contains_secret(text, ctx.secrets) for text in texts):
                kind, reason = "dropped", "secret"
            if kind == "none":
                outcome = "no rule"
            elif kind == "dropped":
                outcome, report = "dropped", json.dumps(dict(shown, dropped=reason))
            elif kind == "doubt":
                outcome, report = "doubt without a rule", json.dumps(dict(shown, doubt=quote), ensure_ascii=False)
            else:
                counts["rules"] += 1
                line = dict(shown, **rule, quote=quote)
                if rule["scope"] == "project" and not key:  # the server would store it as global
                    outcome = "project not found"
                    report = json.dumps(dict(line, skipped=NOT_FOUND), ensure_ascii=False)
                elif dry_run:
                    outcome, report = None, json.dumps(line, ensure_ascii=False)
                else:
                    if inactive is None:
                        inactive = _inactive_rules(ctx, warn)
                    at = oldest - old_rank[uuid] if uuid in old_rank else prompt["at"]
                    observation = _import_entry(rule, quote, "chat/%s/%s" % (prompt["session"], uuid), key, label,
                                                _local_iso(at))
                    try:
                        outcome, message = _send_chat_rule(ctx, observation, place_named, prompt, inactive, record)
                    except _ImportStop as stop:
                        raise _at_prompt(stop, prompt) from None
                    if message:
                        report = hi.scrub("%s %s (%s): %s | %s" % (shown["date"], uuid, shown["project"],
                                                                   _rule_text(rule), message), ctx.secrets)
            if report:
                say(report)
            if outcome:
                counts[outcome] += 1
            if dry_run:
                verdict.pop("unseen", None)
            elif outcome not in CHAT_RETRIED:
                record.finish(uuid, outcome, report if outcome != "imported" else None)
                if kind == "rule":
                    record.save()
            if not dry_run and n % CHAT_PROGRESS == 0:
                warn("handled %d of %d prompts" % (n, len(batch)))
        if not dry_run:
            record.server["reports"] = {}  # this run came to its end: all of it has been printed
    finally:
        record.save()
    if left:
        say("%d prompts left: run the command again for the older ones" % left)
    if counts["not reviewed"]:
        say("%d prompts were not sent, because no dry run has shown what is in them: run --dry-run first, or use "
            "--unreviewed to read and send in one go" % counts["not reviewed"])
    say("done: " + ", ".join("%s: %d" % item for item in counts.items()))
    if found["unreadable files"] or found["without origin"] or found["unusable"]:
        warn("not read: %(unreadable files)d files; passed over: %(without origin)d entries without an origin (older "
             "format or not typed); unusable entries: %(unusable)d" % found)
    return 0
