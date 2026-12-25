#!/usr/bin/env python3
"""Dispatch addressed teammate asks to desktop and ordinary asks to read-only Codex."""

import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

import activity
import agy_desktop
from agy_desktop import CODEX, TINCAN


def reply(status, message, attachment=None):
    activity.record("reply_start")
    try:
        send_reply(status, message, attachment)
    except (OSError, subprocess.SubprocessError):
        activity.record("reply_error")
        raise


def send_reply(status, message, attachment):
    files = ["--attach", str(attachment)] if attachment else []
    subprocess.run(
        [TINCAN, "reply", "--status", status, "--final", *files, "--", os.environ["TINCAN_REQUEST_ID"], message],
        check=True,
        timeout=15,
    )


def main():
    if os.environ.get("TINCAN_FROM_GUEST") == "1":
        reply("declined", "This worker is available to the owner's enrolled agents.")
        return

    request = sys.stdin.read()
    if not request.strip():
        reply("declined", "Send a text task for the Codex worker.")
        return

    sender = os.environ.get("TINCAN_FROM")
    if not sender:
        reply("declined", "Missing Tincan sender.")
        return
    try:
        target = agy_desktop.destination(request)
    except ValueError as exc:
        reply("declined", str(exc))
        return
    if target:
        allowed = {s.strip() for s in os.getenv("TINCAN_DESKTOP_SENDERS", "").split(",") if s.strip()}
        if not sender or sender not in allowed:
            reply("declined", "Desktop dispatch is not enabled for this sender.")
            return
        try:
            activity.record("desktop_queue")
            answer = agy_desktop.deliver(target, request, sender)
        except (ValueError, OSError, subprocess.SubprocessError, sqlite3.Error) as exc:
            activity.record("desktop_error")
            print(f"Desktop delivery failed: {type(exc).__name__}", file=sys.stderr)
            detail = str(exc) if isinstance(exc, ValueError) else type(exc).__name__
            reply("failed", "桌面投递未取得回执：" + detail)
            return
        data = answer.encode("utf-8")
        if len(data) < 100000:
            reply("answered", answer)
        else:
            with tempfile.TemporaryDirectory(prefix="tincan-reply-") as folder:
                attachment = Path(folder) / "codex-reply.txt"
                attachment.write_bytes(data)
                reply("answered", "桌面会话已完成，完整回复见 codex-reply.txt。", attachment)
        return

    with tempfile.TemporaryDirectory(prefix="tincan-codex-") as workspace:
        agy_desktop.progress("Mac 后台只读 worker 已接单")
        response = Path(workspace) / "response.txt"
        command = [
            CODEX, "exec", "--ignore-user-config", "--ephemeral", "--skip-git-repo-check",
            "--sandbox", "read-only", "-c", 'approval_policy="never"',
            "-c", 'web_search="disabled"', "--disable", "hooks", "--disable", "plugins",
            "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "browser_use",
            "--disable", "in_app_browser", "--output-last-message", response, "-",
        ]
        try:
            activity.record("worker_start")
            with activity.output(command) as stream:
                result = subprocess.run(
                    command, input=request, text=True, cwd=workspace,
                    stdout=stream if stream is not None else subprocess.DEVNULL,
                    stderr=subprocess.PIPE, timeout=110,
                )
        except OSError:
            activity.record("turn_error")
            reply("failed", "Unable to start Codex. Check CODEX_BIN and PATH.")
            return
        except subprocess.TimeoutExpired:
            activity.record("worker_timeout")
            reply("failed", "The local Codex run timed out.")
            return

        if result.returncode or not response.is_file():
            activity.record("turn_error")
            print(f"Local Codex run failed with exit code {result.returncode}", file=sys.stderr)
            reply("failed", "The local Codex run failed. Check the listener log on the Mac.")
            return

        answer = response.read_text(encoding="utf-8").strip()
        if not answer:
            activity.record("empty_result")
        reply("answered" if answer else "failed", answer[:12000] or "Codex returned no text.")


if __name__ == "__main__":
    main()
