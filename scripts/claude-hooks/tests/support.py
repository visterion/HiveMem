"""Shared helpers: the module under test, a local fake instance and a runner for main()."""
import io
import json
import os
import sys
import tempfile
import socket
import subprocess
import threading
import time
import unittest
from unittest import mock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import hivemem_instincts as hi  # noqa: E402

TOKEN = "hook-token"


class FakeInstance:
    """A local HTTP server on an ephemeral port that records every request it gets."""

    def __init__(self):
        self.requests = []
        self.routes = {}
        self.default = (200, {})
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length)
                try:
                    body = json.loads(raw)
                except ValueError:
                    body = None
                outer.requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
                route = outer.routes.get(self.path.split("?")[0], outer.default)
                status, payload = route[0], route[1]
                delay = route[2] if len(route) > 2 else 0
                if delay:
                    threading.Event().wait(delay)
                data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                except OSError:
                    pass

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02})
        self.thread.start()
        self.url = "http://127.0.0.1:%d" % self.server.server_address[1]

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()


class HookTestCase(unittest.TestCase):
    """A temporary state directory per test and a way to run one subcommand."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        # git, in the tests and in the script under test, must not read the developer's configuration.
        patcher = mock.patch.dict(os.environ, {"HOME": self._tmp.name, "GIT_CONFIG_GLOBAL": os.devnull,
                                               "GIT_CONFIG_NOSYSTEM": "1"})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.state_dir = os.path.join(self._tmp.name, "state")
        self.outbox_dir = os.path.join(self._tmp.name, "outbox")
        self.instance = None

    def start_instance(self):
        self.instance = FakeInstance()
        self.addCleanup(self.instance.close)
        return self.instance

    def env(self, **extra):
        env = {"HIVEMEM_URL": self.instance.url if self.instance else "http://127.0.0.1:9",
               "HIVEMEM_HOOK_TOKEN": TOKEN, "HIVEMEM_INSTINCT_STATE_DIR": self.state_dir,
               "HIVEMEM_INSTINCT_OUTBOX_DIR": self.outbox_dir,
               "HOME": self._tmp.name}
        env.update(extra)
        return env

    def run_hook(self, command, hook_input, env=None, raw_stdin=None):
        stdin = io.StringIO(raw_stdin if raw_stdin is not None else json.dumps(hook_input))
        stdout = io.StringIO()
        code = hi.main([command], stdin, stdout, env if env is not None else self.env())
        return code, stdout.getvalue()

    def make_repo(self, name, remote=None):
        path = os.path.join(self._tmp.name, name)
        os.makedirs(path)
        subprocess.run(["git", "init", "-q", path], check=True)
        if remote:
            subprocess.run(["git", "-C", path, "remote", "add", "origin", remote], check=True)
        return path


class RawServer:
    """A server that misbehaves on purpose. Modes: drip_headers, drip_body, silent."""

    def __init__(self, mode):
        self.mode = mode
        self.stop = threading.Event()
        self.listener = socket.socket()
        self.listener.bind(("127.0.0.1", 0))
        self.listener.listen(8)
        self.url = "http://127.0.0.1:%d" % self.listener.getsockname()[1]
        self.thread = threading.Thread(target=self.serve, daemon=True)
        self.thread.start()

    def serve(self):
        while not self.stop.is_set():
            try:
                conn, _ = self.listener.accept()
            except OSError:
                return
            threading.Thread(target=self.handle, args=(conn,), daemon=True).start()

    def handle(self, conn):
        with conn:
            try:
                buf = b""
                while b"\r\n\r\n" not in buf:
                    chunk = conn.recv(4096)
                    if not chunk:
                        return
                    buf += chunk
                head, _, rest = buf.partition(b"\r\n\r\n")
                length = int([l.split(b":")[1] for l in head.split(b"\r\n") if l.lower().startswith(b"content-length")][0])
                while len(rest) < length:
                    rest += conn.recv(4096)
                body = b'{"hookSpecificOutput": {"additionalContext": "' + b"x" * 150 + b'"}}'
                head = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n" % len(body)
                if self.mode == "silent":
                    self.stop.wait(15)
                    return
                if self.mode == "drip_body":
                    conn.sendall(head)
                    payload = body
                else:
                    payload = head + body
                for i in range(len(payload)):
                    if self.stop.is_set():
                        return
                    conn.sendall(payload[i:i + 1])
                    time.sleep(0.1)
            except OSError:
                return

    def close(self):
        self.stop.set()
        self.listener.close()
