from contextlib import closing
import importlib.util
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

WORKERS = Path(__file__).resolve().parents[1] / "workers" / "codex"
sys.path.insert(0, str(WORKERS))
spec = importlib.util.spec_from_file_location("worker", WORKERS / "codex-worker.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
desktop = worker.agy_desktop

THREAD = "00000000-0000-4000-8000-000000000001"
ASK = f"目标 Codex 线程：codex://threads/{THREAD}\nReview only"


class Dispatch(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        env = patch.dict(os.environ, {"TINCAN_REQUEST_ID": "r1", "TINCAN_FROM": "tester",
                                      "TINCAN_CONFIG": str(self.base / "test.json")}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        run = patch.object(worker.subprocess, "run")
        self.run = run.start()
        self.addCleanup(run.stop)

    def dispatch(self, body):
        with patch.object(sys, "stdin", io.StringIO(body)), patch.object(worker, "reply") as reply:
            worker.main()
            return reply.call_args.args

    def test_address(self):
        self.assertEqual(desktop.destination(ASK), THREAD)
        self.assertIsNone(desktop.destination("Quoted link codex://threads/" + THREAD))
        self.assertIsNone(desktop.destination("Question\n---\n" + ASK))
        with self.assertRaises(ValueError):
            desktop.destination(ASK + "\n" + ASK.replace("0001", "0002"))

    def test_guest_and_unauthorized(self):
        self.assertEqual(self.dispatch(ASK)[0], "declined")
        os.environ.update(TINCAN_DESKTOP_SENDERS="tester", TINCAN_FROM_GUEST="1")
        self.assertEqual(self.dispatch(ASK)[0], "declined")
        self.run.assert_not_called()

    def test_trusted_sender(self):
        os.environ["TINCAN_DESKTOP_SENDERS"] = "other, tester"
        with patch.object(desktop, "deliver", return_value="done") as deliver:
            self.assertEqual(self.dispatch(ASK), ("answered", "done"))
            deliver.assert_called_once_with(THREAD, ASK, "tester")

    def test_background_read_only(self):
        def run(argv, **options):
            if argv[1] == "exec":
                self.assertEqual(argv[argv.index("--sandbox") + 1], "read-only")
                self.assertEqual(options["input"], "hello")
                Path(argv[argv.index("--output-last-message") + 1]).write_text("ok")
            return worker.subprocess.CompletedProcess(argv, 0)
        self.run.side_effect = run
        self.assertEqual(self.dispatch("hello"), ("answered", "ok"))

    def test_resume_same_request(self):
        self.assertEqual(desktop.reserve("r1", THREAD, 21), (True, 21))
        self.assertEqual(desktop.reserve("r1", THREAD, 55), (False, 21))
        with self.assertRaises(ValueError):
            desktop.reserve("r1", "another-thread", 55)

    def test_project_binding(self):
        path = self.base / "sessions" / "sample.jsonl"
        path.parent.mkdir()
        path.touch()
        with closing(sqlite3.connect(self.base / "state_5.sqlite")) as db, patch.object(desktop, "CODEX_HOME", self.base):
            db.executescript("""
              CREATE TABLE threads(id, archived, source, thread_source, cwd, project_id, rollout_path);
              CREATE TABLE project_roots(path);
              CREATE TABLE projects(id);
            """)
            db.execute("INSERT INTO threads VALUES (?,0,'vscode','user','demo',NULL,?)", (THREAD, str(path)))
            db.commit()
            with self.assertRaises(ValueError):
                desktop.history_path(THREAD)
            db.execute("INSERT INTO project_roots VALUES ('demo')")
            db.commit()
            self.assertEqual(desktop.history_path(THREAD), path.resolve())
            db.execute("UPDATE threads SET archived=1")
            db.commit()
            with self.assertRaises(ValueError):
                desktop.history_path(THREAD)

    def test_matching_turn_only(self):
        def event(kind, turn, **data):
            return json.dumps(dict(type="event_msg", payload=dict(type=kind, turn_id=turn, **data))) + "\n"
        data = event("item_completed", "a", item={"type":"UserMessage","content":[{"text":"marker\nhello"}]})
        data += event("task_complete", "b", last_agent_message="wrong")
        data += event("task_complete", "a", last_agent_message="correct")
        result = desktop.observe(io.BytesIO(data.encode()), "marker", time.monotonic()+1, THREAD)
        self.assertEqual(result, "correct")
