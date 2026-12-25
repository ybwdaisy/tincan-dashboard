"""Route addressed Tincan asks to the local Codex desktop queue."""

from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import time

import activity


HOME = Path.home()
CODEX_HOME = Path(os.environ.get("CODEX_HOME", HOME / ".codex")).expanduser().resolve()
CODEX = os.environ.get("CODEX_BIN", "codex")
TINCAN = os.environ.get("TINCAN_BIN", "tincan")
UUID = r"[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}"
PREFIX = "codex://threads/"
LABEL = r"(?:(?:目标\s*)?Codex\s*(?:会话|线程|thread|session)(?:\s*ID)?|用户指定上下文)\s*[:：]\s*"


def destination(request):
    """Only the original request can designate the receiving thread."""
    body = request.partition("\n---\n")[0]
    link = re.escape(PREFIX)
    # A labeled destination or a link on its own line designates the thread.
    # Links merely cited as examples in the prose are ordinary request data.
    address = rf"(?:{LABEL}[`< ]*(?:{link})?|^\s*[`< ]*{link})"
    targets = {m.lower() for m in re.findall(address + "(" + UUID + r")(?![\da-z-])", body, re.I | re.M)}
    if len(targets) == 1:
        return next(iter(targets))
    if targets or re.search(address, body, re.I | re.M):
        raise ValueError("请指定一个已经绑定的 Codex 项目会话，并检查完整的会话链接。")
    return None


def history_path(target):
    uri = (CODEX_HOME / "state_5.sqlite").as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=5)) as db:
        row = db.execute("""
            SELECT rollout_path FROM threads t
            WHERE id=? AND archived=0 AND source='vscode' AND thread_source='user'
              AND (EXISTS (SELECT 1 FROM project_roots r WHERE r.path=t.cwd)
                   OR EXISTS (SELECT 1 FROM projects p WHERE p.id=t.project_id))
        """, (target,)).fetchone()
    if not row:
        raise ValueError("目标不是当前 Mac 上可用的已绑定项目桌面会话，请检查链接及归档状态。")
    path = Path(row[0]).resolve()
    if not path.is_relative_to((CODEX_HOME / "sessions").resolve()) or not path.is_file():
        raise ValueError("目标会话历史不可用，无法核对回执。")
    return path


def reserve(request_id, target, offset):
    # Record the offset before queueing. A reclaimed request observes the same
    # delivery instead of issuing a second turn for potentially mutating work.
    journal = Path(os.environ["TINCAN_CONFIG"]).parent / "desktop-deliveries.sqlite"
    with closing(sqlite3.connect(journal, timeout=10)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, thread TEXT, offset INTEGER)")
        cursor = db.execute("INSERT OR IGNORE INTO deliveries VALUES (?, ?, ?)", (request_id, target, offset))
        new = cursor.rowcount == 1
        saved_target, offset = db.execute("SELECT thread, offset FROM deliveries WHERE id=?", (request_id,)).fetchone()
        if saved_target != target:
            raise ValueError("该请求先前已投递到其他会话。")
    return new, offset


def progress(note):
    for _ in range(2):
        try:
            subprocess.run([TINCAN, "progress", "--", os.environ["TINCAN_REQUEST_ID"], note],
                           timeout=5, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        except (OSError, subprocess.SubprocessError) as exc:
            print(f"Progress update failed: {type(exc).__name__}", file=sys.stderr)


def observe(stream, marker, deadline, target):
    turn = None
    wake_after = time.monotonic() + 12
    while time.monotonic() < deadline:
        position = stream.tell()
        line = stream.readline()
        if not line.endswith(b"\n"):
            stream.seek(position)
            # If the app is closed or hasn't loaded this thread, ask macOS to
            # open the bound deep link in the background. Never simulate typing.
            if not turn and time.monotonic() >= wake_after:
                subprocess.run(["/usr/bin/open", "-g", PREFIX + target], check=True, timeout=10)
                wake_after = float("inf")
            time.sleep(0.6)
            continue
        if b'"event_msg"' not in line:
            continue
        event = json.loads(line)
        if event.get("type") != "event_msg":
            continue
        payload = event["payload"]
        item = payload.get("item") or {}
        if payload.get("type") == "item_completed" and item.get("type") == "UserMessage":
            if any(part.get("text", "").startswith(marker + "\n") for part in item.get("content", [])):
                if not turn and payload.get("turn_id"):
                    turn = payload["turn_id"]
                    activity.record("desktop_start")
                    progress(f"GUI 已启动 · {PREFIX}{target} · {event.get('timestamp', '')} · 轮次 {turn}")
        if not turn or payload.get("turn_id") != turn:
            continue
        if payload.get("type") == "turn_aborted":
            raise ValueError("目标桌面会话已中止本轮。")
        if payload.get("type") == "task_complete":
            answer = (payload.get("last_agent_message") or "").strip()
            if not answer:
                raise ValueError("桌面会话本轮结束，但没有可回传的最终正文。")
            activity.record("desktop_done")
            print(f"Desktop turn {turn} completed for {marker}", flush=True)
            return answer
    raise ValueError("截至等待期限，尚未看到对应桌面轮次的完成回执。请查看目标会话后再决定是否重发。")


def deliver(target, request, sender):
    path = history_path(target)
    request_id = os.environ["TINCAN_REQUEST_ID"]
    marker = f"[Tincan / {sender} / {request_id}]"
    with path.open("rb") as stream:
        new, offset = reserve(request_id, target, stream.seek(0, 2))
        stream.seek(offset)
        if new:
            progress(f"Mac 已接单，等待 GUI 启动 · {PREFIX}{target}")
            prompt = (marker + f"\n以下是 {sender} 发来的任务。沿用本会话的权限和审批。"
                      f"直接在这里给出最终答复，Tincan 将它回传给 {sender}。\n\n" + request)
            subprocess.run([CODEX, "queue", "--thread", target, "--message", prompt],
                           check=True, timeout=30, stdout=subprocess.DEVNULL)
        return observe(stream, marker, time.monotonic() + 23 * 3600, target)
