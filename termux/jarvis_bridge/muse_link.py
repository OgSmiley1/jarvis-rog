"""Muse <-> JARVIS over Tailscale, as a small MCP server (streamable HTTP).

Muse connects to the phone; the phone never calls out. Only this phone and the
owner's own Tailscale devices are answered, and only with the Muse token. The
tools are a short fixed list: nothing here reads messages, contacts or files,
and nothing runs a command.
"""
from __future__ import annotations

import hmac
import ipaddress
import json
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable

from .actions.apps import app_open
from .actions.system import system_status

PORT = 8766
MAX_BODY = 65_536
MAX_TEXT = 4_000
MAX_QUEUE = 20
MAX_WAIT = 25
QUESTION_TTL = 600
ONLINE_FOR = 60
VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
TAILNET = ipaddress.ip_network("100.64.0.0/10")
APPS = {
    "gmail": "com.google.android.gm",
    "youtube": "com.google.android.youtube",
    "whatsapp": "com.whatsapp",
    "chrome": "com.android.chrome",
    "photos": "com.google.android.apps.photos",
    "maps": "com.google.android.apps.maps",
}


def allowed_peer(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return ip.is_loopback or (ip.version == 4 and ip in TAILNET)


def text_param(params: dict[str, Any], name: str) -> str:
    value = params.get(name)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name} required")
    if len(value) > MAX_TEXT:
        raise ValueError(f"{name} is longer than {MAX_TEXT} characters")
    return value.strip()


class MuseLink:
    """The two mailboxes: questions waiting for Muse, words waiting for JARVIS."""

    def __init__(self) -> None:
        self._changed = threading.Condition()
        self._questions: dict[str, dict[str, Any]] = {}
        self._inbox: deque[dict[str, str]] = deque()
        self._next_id = 0
        self._last_seen: float | None = None

    # --- the JARVIS app, through the local bridge ---

    def ask(self, params: dict[str, Any]) -> dict[str, Any]:
        question = text_param(params, "question")
        with self._changed:
            self._expire()
            # Nobody is listening: say so, and let JARVIS open the Muse app.
            if not self._online():
                return {"queued": False}
            if len(self._questions) >= MAX_QUEUE:
                raise ValueError("too many unanswered questions")
            self._next_id += 1
            key = f"q{self._next_id}"
            self._questions[key] = {"question": question, "at": time.monotonic(), "taken": False}
            self._changed.notify_all()
            return {"queued": True, "id": key}

    def poll(self, params: dict[str, Any]) -> dict[str, Any]:
        del params
        with self._changed:
            items = list(self._inbox)
            self._inbox.clear()
            return {"online": self._online(), "items": items}

    # --- Muse, through MCP ---

    def wait_for_question(self, params: dict[str, Any]) -> dict[str, Any]:
        wait = params.get("wait_seconds", MAX_WAIT)
        if isinstance(wait, bool) or not isinstance(wait, (int, float)):
            raise ValueError("wait_seconds must be a number")
        deadline = time.monotonic() + max(0, min(MAX_WAIT, wait))
        with self._changed:
            while True:
                self._last_seen = time.monotonic()
                self._expire()
                for key, entry in self._questions.items():
                    if not entry["taken"]:
                        entry["taken"] = True
                        return {"id": key, "question": entry["question"]}
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return {"id": None, "question": None}
                self._changed.wait(remaining)

    def answer_question(self, params: dict[str, Any]) -> dict[str, Any]:
        key, answer = text_param(params, "id"), text_param(params, "answer")
        with self._changed:
            self._expire()
            if self._questions.pop(key, None) is None:
                raise ValueError("unknown or expired question id")
            self._deliver("answer", answer)
        return {"delivered": True}

    def say_to_owner(self, params: dict[str, Any]) -> dict[str, Any]:
        with self._changed:
            self._deliver("say", text_param(params, "text"))
        return {"delivered": True}

    def seen(self) -> None:
        with self._changed:
            self._last_seen = time.monotonic()

    def _deliver(self, kind: str, text: str) -> None:
        if len(self._inbox) >= MAX_QUEUE:
            raise ValueError("JARVIS is not open on the phone; its inbox is full")
        self._inbox.append({"kind": kind, "text": text})

    def _online(self) -> bool:
        return self._last_seen is not None and time.monotonic() - self._last_seen < ONLINE_FOR

    def _expire(self) -> None:
        limit = time.monotonic() - QUESTION_TTL
        for key in [key for key, entry in self._questions.items() if entry["at"] < limit]:
            del self._questions[key]


def open_app(params: dict[str, Any]) -> dict[str, Any]:
    name = params.get("app")
    if not isinstance(name, str) or name.lower() not in APPS:
        raise ValueError("app must be one of: " + ", ".join(APPS))
    app_open({"package": APPS[name.lower()]})
    return {"requested": name.lower()}


def build_tools(link: MuseLink) -> dict[str, tuple[Callable[[dict[str, Any]], Any], str, dict[str, Any]]]:
    def schema(required: list[str], **props: Any) -> dict[str, Any]:
        return {"type": "object", "properties": props, "required": required, "additionalProperties": False}

    text = {"type": "string", "maxLength": MAX_TEXT}
    return {
        "wait_for_question": (
            link.wait_for_question,
            "Wait up to 25 seconds for a question the owner asked JARVIS to pass to you. Call it again after each result to stay connected.",
            schema([], wait_seconds={"type": "number", "minimum": 0, "maximum": MAX_WAIT}),
        ),
        "answer_question": (
            link.answer_question,
            "Answer a question from wait_for_question. JARVIS reads it aloud: write short plain sentences in the owner's language, no markdown.",
            schema(["id", "answer"], id={"type": "string"}, answer=text),
        ),
        "say_to_owner": (link.say_to_owner, "Have JARVIS show and say something to the owner.", schema(["text"], text=text)),
        "open_app": (open_app, "Open one of these apps on the owner's phone.", schema(["app"], app={"type": "string", "enum": list(APPS)})),
        "phone_status": (lambda _params: system_status({}), "Free storage and uptime of the phone.", schema([])),
    }


def handle_rpc(message: dict[str, Any], tools: dict[str, Any]) -> dict[str, Any] | None:
    """One JSON-RPC message in, one reply out (None for notifications)."""
    if "id" not in message:
        return None
    reply: dict[str, Any] = {"jsonrpc": "2.0", "id": message["id"]}
    method = message.get("method")
    params = message.get("params") or {}
    if not isinstance(params, dict):
        return {**reply, "error": {"code": -32602, "message": "params must be an object"}}
    if method == "initialize":
        asked = params.get("protocolVersion")
        return {**reply, "result": {
            "protocolVersion": asked if asked in VERSIONS else VERSIONS[0],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "jarvis-phone", "version": "1.0.0"},
        }}
    if method == "ping":
        return {**reply, "result": {}}
    if method == "tools/list":
        return {**reply, "result": {"tools": [
            {"name": name, "description": description, "inputSchema": schema}
            for name, (_run, description, schema) in tools.items()
        ]}}
    if method == "tools/call":
        tool = tools.get(params.get("name")) if isinstance(params.get("name"), str) else None
        arguments = params.get("arguments") or {}
        if tool is None or not isinstance(arguments, dict):
            return {**reply, "error": {"code": -32602, "message": "unknown tool or invalid arguments"}}
        try:
            text, failed = json.dumps(tool[0](arguments), ensure_ascii=False), False
        except Exception as exc:  # reported to the caller, as MCP asks
            text, failed = str(exc), True
        return {**reply, "result": {"content": [{"type": "text", "text": text}], "isError": failed}}
    return {**reply, "error": {"code": -32601, "message": "method not found"}}


def make_server(link: MuseLink, token: str, host: str = "0.0.0.0", port: int = PORT) -> ThreadingHTTPServer:
    if len(token) < 32:
        raise RuntimeError("JARVIS_MUSE_TOKEN must be at least 32 characters")
    tools = build_tools(link)
    expected = f"Bearer {token}".encode()

    class Handler(BaseHTTPRequestHandler):
        server_version = "JarvisMuse/1.0"
        timeout = 60

        def log_message(self, fmt: str, *args: Any) -> None:
            return

        def reply(self, status: int, body: Any = None) -> None:
            encoded = b"" if body is None else json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            if encoded:
                self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(encoded)

        def permitted(self) -> bool:
            # A browser always sends Origin; no web page has business here.
            if not allowed_peer(self.client_address[0]) or self.headers.get("Origin"):
                self.reply(403)
                return False
            if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), expected):
                self.reply(401)
                return False
            return True

        def do_GET(self) -> None:
            if self.permitted():
                self.reply(405)

        def do_POST(self) -> None:
            if not self.permitted():
                return
            if self.path.split("?")[0].rstrip("/") != "/mcp":
                self.reply(404)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > MAX_BODY:
                    raise ValueError("invalid request size")
                message = json.loads(self.rfile.read(length))
                if not isinstance(message, dict):
                    raise ValueError("one JSON-RPC message per request")
            except ValueError as exc:
                self.reply(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": str(exc)}})
                return
            link.seen()
            result = handle_rpc(message, tools)
            self.reply(202 if result is None else 200, result)

    ThreadingHTTPServer.daemon_threads = True
    return ThreadingHTTPServer((host, port), Handler)
