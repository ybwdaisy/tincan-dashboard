"""Optional metadata for the local board. Never persist model JSON or prompts."""
from contextlib import closing, contextmanager
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time

EVENTS = {"thread.started": "thread_start", "turn.started": "turn_start",
          "turn.completed": "turn_done", "turn.failed": "turn_error"}
TOOLS = {"command_execution", "mcp_tool_call", "web_search", "file_change"}
CODES = set(EVENTS.values()) | {
    "plan_updated", "tool_start", "tool_end", "tool_error", "message_ready",
    "worker_start", "worker_timeout", "empty_result", "reply_start", "reply_error",
    "desktop_queue", "desktop_start", "desktop_done", "desktop_error",
}


def enabled():
    override = os.getenv("TINCAN_BOARD_ACTIVITY")
    if override is not None:
        return override == "1"
    # Explicit opt-in on the host, read by the next per-request process.
    return Path(__file__).with_name("activity.enabled").is_file()


def record(kind):
    rid = os.getenv("TINCAN_REQUEST_ID", "")
    if kind not in CODES or not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", rid):
        return
    if not enabled():
        return
    try:
        state = Path(os.environ.get("BOARD_STATE") or Path.home() / ".local/state/tincan-dashboard")
        state.mkdir(parents=True, exist_ok=True, mode=0o700)
        file = state / "activity.db"
        file.touch(mode=0o600, exist_ok=True)
        with closing(sqlite3.connect(file, timeout=0.15)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS worker_events (
                seq INTEGER PRIMARY KEY,request_id TEXT NOT NULL,at INTEGER NOT NULL,kind TEXT NOT NULL)""")
            db.execute("CREATE INDEX IF NOT EXISTS activity_request ON worker_events(request_id,seq)")
            if kind in ("worker_start", "desktop_queue"):
                db.execute("DELETE FROM worker_events WHERE at < ?", (int(time.time() - 30 * 86400) * 1000,))
            db.execute("INSERT INTO worker_events(request_id,at,kind) VALUES(?,?,?)",
                       (rid, time.time_ns() // 1_000_000, kind))
    except (OSError, sqlite3.Error, RuntimeError):
        # Observability must not affect the actual return path.
        pass


def public_event(data):
    if not isinstance(data, dict) or not isinstance(data.get("type"), str):
        return
    event = data["type"]
    if event in EVENTS:
        return EVENTS[event]
    item = data.get("item")
    if not isinstance(item, dict) or not isinstance(item.get("type"), str):
        return
    kind = item["type"]
    if kind in TOOLS:
        if event == "item.started":
            return "tool_start"
        if event == "item.completed":
            return "tool_error" if item.get("status") == "failed" else "tool_end"
    if event == "item.completed" and kind == "agent_message":
        return "message_ready"
    if kind == "todo_list" and event in ("item.started", "item.updated", "item.completed"):
        return "plan_updated"


def drain(source):
    # Bound line memory even for a single very large tool result.
    with source:
        while True:
            line = source.readline(1024 * 1024)
            if not line:
                return
            if not line.endswith(b"\n"):
                while line and not line.endswith(b"\n"):
                    line = source.readline(1024 * 1024)
                continue
            try:
                code = public_event(json.loads(line))
                if code:
                    record(code)
            except (ValueError, RecursionError, UnicodeError):
                continue


@contextmanager
def output(command):
    if not enabled():
        yield None
        return
    try:
        read, write = os.pipe()
    except OSError:
        yield None
        return
    source = os.fdopen(read, "rb")
    reader = threading.Thread(target=drain, args=(source,), daemon=True)
    try:
        reader.start()
    except RuntimeError:
        source.close()
        os.close(write)
        yield None
        return
    command.insert(2, "--json")
    try:
        yield write
    finally:
        os.close(write)
        reader.join(timeout=1)
