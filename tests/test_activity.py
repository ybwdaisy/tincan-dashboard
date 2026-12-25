from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

WORKERS = Path(__file__).resolve().parents[1] / "workers" / "codex"
sys.path.insert(0, str(WORKERS))
import activity


class Activity(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)
        env = patch.dict(os.environ, {"BOARD_STATE": str(self.dir), "TINCAN_REQUEST_ID": "example",
                                      "TINCAN_BOARD_ACTIVITY": "1"})
        env.start()
        self.addCleanup(env.stop)

    def test_opt_out_and_unsupported_kinds(self):
        activity.record("unknown")
        with patch.dict(os.environ, {"TINCAN_BOARD_ACTIVITY": "0"}):
            command = ["codex", "exec", "-"]
            with activity.output(command) as out:
                self.assertIsNone(out)
                self.assertNotIn("--json", command)
            activity.record("worker_start")
        self.assertFalse((self.dir / "activity.db").exists())

    def test_options_do_not_dominate_execution(self):
        with patch.dict(os.environ, {"BOARD_STATE": __file__}):
            activity.record("worker_start")
        with patch.object(activity.os, "pipe", side_effect=OSError):
            with activity.output(["codex", "exec", "-"]) as out:
                self.assertIsNone(out)

    def test_codex_json_pipe(self):
        command = ["codex", "exec", "-"]
        with activity.output(command) as out:
            self.assertIn("--json", command)
            os.write(out, b"not json\n" + b"x" * (1024 * 1024 + 42) + b"\n")
            for data in [{"type":"thread.started","thread_id":"private"},
                         {"type":"turn.started"},
                         {"type":"item.completed","item":{"type":"reasoning","text":"private"}},
                         {"type":"item.completed","item":{"type":"agent_message","text":"private"}},
                         {"type":"item.completed","item":{"type":"command_execution","command":"private"}},
                         {"type":"turn.completed","usage":{"tokens":1}}]:
                os.write(out, (json.dumps(data)+"\n").encode())
        file = self.dir / "activity.db"
        with closing(sqlite3.connect(file)) as db:
            codes = [row[0] for row in db.execute("SELECT kind FROM worker_events ORDER BY seq")]
        self.assertEqual(codes, ["thread_start","turn_start","message_ready","tool_end","turn_done"])
        self.assertNotIn(b"private", file.read_bytes())
        self.assertEqual(file.stat().st_mode & 0o777, 0o600)

    def test_real_pipe_and_reply_with_fake_binaries(self):
        cli = self.dir / "worker-cli"
        cli.write_text("""#!/usr/bin/env python3
import sys, pathlib
args=sys.argv
if args[1]=='exec':
    assert '--json' in args and '--ephemeral' in args and 'read-only' in args
    assert sys.stdin.read()=='sample'
    print('{"type":"turn.started"}',flush=True)
    pathlib.Path(args[args.index('--output-last-message')+1]).write_text('done')
    print('{"type":"turn.completed"}')
elif args[1]=='reply':
    assert args[-1]=='done'
""")
        cli.chmod(0o700)
        env = dict(os.environ, CODEX_BIN=str(cli), TINCAN_BIN=str(cli), TINCAN_FROM="other")
        subprocess.run([sys.executable, "-B", str(WORKERS/"codex-worker.py")], env=env, input="sample",
                       text=True, timeout=15, check=True)
        with closing(sqlite3.connect(self.dir/"activity.db")) as db:
            codes = [r[0] for r in db.execute("SELECT kind FROM worker_events ORDER BY seq")]
        self.assertEqual(codes,["worker_start","turn_start","turn_done","reply_start"])
