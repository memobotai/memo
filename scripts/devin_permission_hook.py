#!/usr/bin/env python3
"""Ask Memo for approval when Devin requests tool permission."""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

_SKIP_TOOLS = {"ask_user_question"}


def _describe(tool: str, tool_input: dict) -> str:
    if tool in {"exec", "shell", "bash"}:
        command = tool_input.get("command")
        if isinstance(command, str) and command.strip():
            return command.strip()
    if tool in {"edit", "write", "apply_patch", "notebook_edit"}:
        path = tool_input.get("file_path") or tool_input.get("path")
        if isinstance(path, str) and path.strip():
            return f"{tool} {path.strip()}"
    if tool in {"webfetch", "fetch"}:
        url = tool_input.get("url")
        if isinstance(url, str) and url.strip():
            return f"Fetch {url.strip()}"
    return f"Use tool {tool}"


def _gateway_token() -> str:
    token = os.environ.get("MEMO_GATEWAY_TOKEN", "").strip()
    if token:
        return token
    try:
        return (
            Path.home() / ".memo" / "gateway-token"
        ).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def _ask_memo(tool: str, tool_input: dict) -> bool | None:
    request_id = os.environ.get("MEMO_CLI_REQUEST_ID", "").strip()
    if not request_id:
        return None
    port = os.environ.get("GATEWAY_PORT", "4000")
    cwd = (
        tool_input.get("cwd")
        or os.environ.get("DEVIN_PROJECT_DIR")
        or os.getcwd()
    )
    body = json.dumps(
        {
            "request_id": request_id,
            "tool": tool,
            "command": _describe(tool, tool_input)[:500],
            "cwd": str(cwd),
        }
    ).encode("utf-8")
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/v1/mcp/permission",
        data=body,
        headers={
            "Authorization": f"Bearer {_gateway_token()}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=150) as response:
            result = json.loads(response.read().decode("utf-8"))
    except (OSError, ValueError, urllib.error.HTTPError):
        return None
    if not isinstance(result, dict):
        return None
    return result.get("allowed") is True


def main() -> int:
    try:
        event = json.load(sys.stdin)
    except (ValueError, UnicodeDecodeError):
        return 0
    if not isinstance(event, dict):
        return 0
    tool = str(event.get("tool_name") or "").strip()
    if not tool or tool in _SKIP_TOOLS or tool.startswith("mcp__memo__"):
        return 0
    tool_input = event.get("tool_input")
    if not isinstance(tool_input, dict):
        tool_input = {}
    decision = _ask_memo(tool, tool_input)
    if decision is None:
        return 0
    if decision:
        print(json.dumps({"decision": "approve"}))
    else:
        print(
            json.dumps(
                {
                    "decision": "block",
                    "reason": "The user denied this action in Memo.",
                }
            )
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
