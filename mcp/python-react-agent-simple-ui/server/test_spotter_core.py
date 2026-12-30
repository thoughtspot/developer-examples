"""Run from `server/`: python -m unittest test_spotter_core"""

import os
import unittest
from unittest.mock import patch

os.environ["VITE_TS_HOST"] = "https://test.thoughtspot.com"
os.environ.setdefault("ANTHROPIC_API_KEY", "test")
os.environ.setdefault("VITE_TS_AUTH_TOKEN", "test")

import spotter_core  # noqa: E402

# Copied from the MCP server's own test, so this fails if the two formats differ:
# https://github.com/thoughtspot/mcp-server/blob/main/test/services/thoughtspot-service.spec.ts
MCP_SERVER_URL = (
    "https://test.thoughtspot.com/?tsmcp=true&tsmcpConvId=conv-123&tsmcpCreatedAt=1764000000000"
    "#/embed/conv-assist-answer?tsmcp=true&tsmcpConvId=conv-123&tsmcpCreatedAt=1764000000000"
    "&sessionId=sess-abc&genNo=2&acSessionId=txn-xyz&acGenNo=1"
)


class BuildAnswerIframeUrlTest(unittest.TestCase):
    def build(self, **update) -> str | None:
        metadata = {
            "session_id": "sess-abc",
            "gen_no": 2,
            "transaction_id": "txn-xyz",
            "generation_number": 1,
        }
        with patch("spotter_core.time.time", return_value=1764000000):
            return spotter_core.build_answer_iframe_url(
                {"type": "answer", "metadata": metadata, **update}, "conv-123"
            )

    def test_matches_the_mcp_server(self):
        self.assertEqual(self.build(), MCP_SERVER_URL)

    def test_message_id_is_before_and_after_the_hash(self):
        before, after = self.build(id="msg-1").split("#")
        self.assertIn("&tsmcpMessageId=msg-1&", before)
        self.assertIn("&tsmcpMessageId=msg-1&", after)

    def test_no_url_without_an_answer_session(self):
        self.assertIsNone(self.build(metadata={}))


if __name__ == "__main__":
    unittest.main()
