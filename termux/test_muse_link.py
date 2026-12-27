"""Real HTTP round trips against the Muse link. Run: python3 termux/test_muse_link.py"""
from __future__ import annotations

import json
import sys
import threading
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parent))
from jarvis_bridge import muse_link  # noqa: E402
from jarvis_bridge.muse_link import MuseLink, allowed_peer, make_server  # noqa: E402

TOKEN = "t" * 64


class MuseLinkTest(unittest.TestCase):
    def setUp(self) -> None:
        self.link = MuseLink()
        self.server = make_server(self.link, TOKEN, "127.0.0.1", 0)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/mcp"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def post(self, body: dict, token: str = TOKEN, **headers: str):
        request = Request(self.url, json.dumps(body).encode(), {"Authorization": f"Bearer {token}", "Content-Type": "application/json", **headers})
        with urlopen(request, timeout=5) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None

    def tool(self, name: str, **arguments):
        result = self.post({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})[1]["result"]
        text = result["content"][0]["text"]
        return text if result["isError"] else json.loads(text)

    def status_of(self, *args, **kwargs) -> int:
        try:
            return self.post(*args, **kwargs)[0]
        except HTTPError as error:
            return error.code

    def test_only_this_phone_and_tailscale(self) -> None:
        for good in ("127.0.0.1", "100.64.0.1", "100.127.255.254"):
            self.assertTrue(allowed_peer(good), good)
        for bad in ("192.168.1.5", "10.0.0.2", "100.128.0.1", "8.8.8.8", "nonsense"):
            self.assertFalse(allowed_peer(bad), bad)

    def test_refuses_wrong_token_and_browsers(self) -> None:
        ping = {"jsonrpc": "2.0", "id": 1, "method": "ping"}
        self.assertEqual(self.status_of(ping), 200)
        self.assertEqual(self.status_of(ping, token="wrong"), 401)
        self.assertEqual(self.status_of(ping, Origin="https://evil.example"), 403)
        self.assertFalse(MuseLink().poll({})["online"])

    def test_handshake(self) -> None:
        _, hello = self.post({"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}})
        self.assertEqual(hello["result"]["protocolVersion"], "2025-03-26")
        self.assertEqual(self.post({"jsonrpc": "2.0", "method": "notifications/initialized"}), (202, None))
        _, listed = self.post({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        self.assertEqual({tool["name"] for tool in listed["result"]["tools"]},
                         {"wait_for_question", "answer_question", "say_to_owner", "open_app", "phone_status"})

    def test_question_reaches_a_waiting_muse_and_the_answer_comes_back(self) -> None:
        got: dict = {}
        waiting = threading.Thread(target=lambda: got.update(self.tool("wait_for_question", wait_seconds=5)))
        waiting.start()
        for _ in range(100):
            if self.link.poll({})["online"]:
                break
            time.sleep(0.02)
        self.assertTrue(self.link.ask({"question": "كيف الجو؟"})["queued"])
        waiting.join(3)
        self.assertEqual(got["question"], "كيف الجو؟")
        self.tool("answer_question", id=got["id"], answer="مشمس.")
        self.assertEqual(self.link.poll({})["items"], [{"kind": "answer", "text": "مشمس."}])
        self.assertEqual(self.link.poll({})["items"], [])
        self.assertIn("unknown or expired", self.tool("answer_question", id=got["id"], answer="again"))

    def test_question_is_refused_when_muse_is_away(self) -> None:
        self.assertFalse(self.link.ask({"question": "hi"})["queued"])

    def test_apps_are_a_fixed_list_and_the_inbox_is_bounded(self) -> None:
        self.assertIn("must be one of", self.tool("open_app", app="com.bank.app"))
        for _ in range(muse_link.MAX_QUEUE):
            self.tool("say_to_owner", text="hello")
        self.assertIn("inbox is full", self.tool("say_to_owner", text="hello"))


if __name__ == "__main__":
    unittest.main()
