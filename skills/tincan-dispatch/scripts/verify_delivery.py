"""Read-only receipt check. Never dispatch, read message bodies aloud or follow redirects."""
import argparse
import json
from pathlib import Path
import re
import shlex
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def dashboard(port):
    url = f"http://127.0.0.1:{port}/api/board"
    client = build_opener(ProxyHandler({}), NoRedirect())
    with client.open(Request(url, headers={"X-Tincan-Board": "1"}), timeout=5) as r:
        return json.load(r)["rows"]


def board_match(rows, rid, sender, target):
    return next((r for r in rows if r.get("id") == "r-" + rid and
                 r.get("from") == sender and r.get("to") == target), None)


def is_listener(tool):
    # Confirm the output came from the Tincan listener, not a log search.
    call = tool["toolCall"]
    if call["name"] != "run_command":
        return False
    args = shlex.split(json.loads(call["argumentsJson"])["CommandLine"])
    while args and re.match(r"^[A-Za-z_][A-Za-z_0-9]*=", args[0]):
        args.pop(0)
    if not args or Path(args.pop(0)).name != "tincan":
        return False
    if args[:1] == ["--config"]:
        args = args[2:]
    return args == ["wait", "--json"]


def has_receipt(folder, thread, rid, sender):
    # agy stores the tool's inbox JSON inside a text envelope.
    for path in folder.glob("*.json"):
        if path.is_symlink():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            tool = data["sourceMetadata"]["tool"]
            if tool["conversationId"] != thread or not is_listener(tool):
                continue
            text = data["content"]
            if not isinstance(text, str) or rid not in text:
                continue
            match = re.search(r'\{\s*"requests"\s*:\s*\[', text)
            if not match:
                continue
            envelope, _ = json.JSONDecoder().raw_decode(text, match.start())
            for item in envelope["requests"]:
                if (item.get("id") == rid and item.get("kind") == "ask" and
                        item.get("from") == sender and item.get("to") == "agy" and
                        item.get("claimed") is True):
                    return True
        except (OSError, ValueError, KeyError, AttributeError, TypeError, IndexError):
            continue
    return False


def main():
    parser = argparse.ArgumentParser(description="核对 Tincan 看板与 agy 固定会话的收件证据")
    parser.add_argument("request_id")
    parser.add_argument("--to", required=True)
    parser.add_argument("--sender", default="codex")
    parser.add_argument("--port", type=int, default=17681)
    parser.add_argument("--thread")
    a = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", a.request_id):
        parser.error("请求 ID 无效")
    if a.to == "agy" and not re.fullmatch(
            r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}", a.thread or ""):
        parser.error("核验 agy 需要指定 --thread UUID")
    try:
        row = board_match(dashboard(a.port), a.request_id, a.sender, a.to)
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        print("看板不可用或格式不符，保留原单，禁止重发")
        return 2
    if not row:
        print("看板未匹配请求 ID 和双方身份，保留原单，禁止重发")
        return 2
    print("看板已核实", a.request_id, a.sender, "→", a.to, row.get("status"))
    if a.to == "agy":
        messages = (Path.home() / ".gemini" / "antigravity" / "brain" / a.thread /
                    ".system_generated" / "messages")
        if not has_receipt(messages, a.thread, a.request_id, a.sender):
            print("目标会话未核实，保留原单，禁止重发")
            return 2
        print("指定 agy 会话有该请求的接单记录")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
