import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] /
                       "skills/tincan-dispatch/scripts"))
import verify_delivery as verifier

THREAD = "00000000-0000-4000-8000-000000000001"


class Delivery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        home = patch.object(Path, "home", return_value=root)
        home.start()
        self.addCleanup(home.stop)
        self.path = root / ".gemini/antigravity/brain" / THREAD / ".system_generated/messages"
        self.path.mkdir(parents=True)
        self.row = {"id": "r-one", "from": "codex", "to": "agy", "status": "answered"}

    def receipt(self, thread=THREAD, command='ENV=1 /bin/tincan --config "some file" wait --json', **kw):
        item = {"id": "one", "kind": "ask", "from": "codex", "to": "agy", "claimed": True}
        (self.path / "received.json").write_text(json.dumps({
            "sourceMetadata": {"tool": {
                "conversationId": thread,
                "toolCall": {"name": "run_command", "argumentsJson": json.dumps({"CommandLine": command})}
            }},
            "content": "output\n" + json.dumps({"requests": [item | kw]}) + "\nend"
        }))

    def verify(self):
        with patch.object(verifier, "dashboard", return_value=[self.row]), \
             patch.object(sys, "argv", ["check", "one", "--to", "agy", "--thread", THREAD]):
            return verifier.main()

    def test_exact_receipt(self):
        self.receipt()
        self.assertEqual(self.verify(), 0)

    def test_answered_alone_and_free_text_are_not_delivery(self):
        (self.path / "message.json").write_text(json.dumps({"content": "one"}))
        self.assertEqual(self.verify(), 2)

    def test_mismatch(self):
        for args in [{"thread": "another"}, {"command": "cat saved.json"}, {"claimed": False}, {"kind": "notify"},
                     {"from": "muse"}, {"id": "another"}, {"to": "other"}]:
            with self.subTest(args=args):
                self.receipt(**args)
                self.assertEqual(self.verify(), 2)

    def test_board_requires_correct_sender(self):
        self.receipt()
        self.row["from"] = "muse"
        self.assertEqual(self.verify(), 2)

    def test_muse_does_not_need_agy_session(self):
        self.assertTrue(verifier.board_match([self.row | {"to": "muse"}],
                                             "one", "codex", "muse"))

    def test_no_board(self):
        with patch.object(verifier, "dashboard", side_effect=OSError), \
             patch.object(sys, "argv", ["check", "one", "--to", "muse"]):
            self.assertEqual(verifier.main(), 2)
