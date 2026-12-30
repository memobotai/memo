"""Minimal MCP stdio server exposing Memo's tools to agent CLIs.

Spawned by ``opencode run`` (or any MCP client) as a local command. Tools are
scoped through environment variables set by the gateway's CLI runner:

- ``MEMO_MCP_TOOLS`` — comma-separated groups: ``browser``, ``computer``,
  ``integrations`` (default: all).
- ``MEMO_MCP_COMPOSIO_USER`` / ``MEMO_MCP_COMPOSIO_TOOLKITS`` /
  ``MEMO_MCP_COMPOSIO_ALLOWED`` — Composio scoping for ``integrations``.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from utils.gateway.composio_tools import ComposioTools
from utils.tools.browser import BrowserUseTool
from utils.tools.computer import ComputerSandboxTool

PROTOCOL_VERSION = "2025-06-18"
SERVER_INFO = {"name": "memo", "version": "1.0.0"}

_browser = BrowserUseTool()
_computer = ComputerSandboxTool(computer_target="host")
_composio = ComposioTools()

_ENABLED = {
    item.strip()
    for item in os.environ.get(
        "MEMO_MCP_TOOLS", "browser,computer,integrations"
    ).split(",")
    if item.strip()
}
_COMPOSIO_USER = os.environ.get("MEMO_MCP_COMPOSIO_USER", "").strip()
_COMPOSIO_TOOLKITS = [
    item.strip()
    for item in os.environ.get("MEMO_MCP_COMPOSIO_TOOLKITS", "").split(",")
    if item.strip()
]
_COMPOSIO_ALLOWED = [
    item.strip()
    for item in os.environ.get("MEMO_MCP_COMPOSIO_ALLOWED", "*").split(",")
    if item.strip()
]
_CHIEF_AGENT_ID = os.environ.get("MEMO_MCP_CHIEF_AGENT_ID", "").strip()
_PERMISSION_MODE = os.environ.get("MEMO_MCP_PERMISSION_MODE", "always_ask")
_ONE_TIME_APPROVAL = os.environ.get("MEMO_MCP_ONE_TIME_APPROVAL") == "1"
_computer_session_granted = False


def _gateway_request(
    path: str, payload: dict | None = None, *, timeout: float = 300
) -> dict:
    from utils.gateway.auth import resolve_gateway_token

    port = os.environ.get("GATEWAY_PORT", "4000")
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        data=json.dumps(payload).encode("utf-8") if payload is not None else None,
        headers={
            "Authorization": f"Bearer {resolve_gateway_token()}",
            "Content-Type": "application/json",
        },
        method="POST" if payload is not None else "GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        raise RuntimeError(f"Gateway returned {exc.code}: {detail}") from exc
    if not isinstance(result, dict):
        raise RuntimeError("Gateway returned an invalid response.")
    return result


def _computer_tools() -> list[dict]:
    tools = []
    for definition in _computer.responses_definitions:
        fn = definition.get("function", definition)
        name = fn.get("name")
        if not name:
            continue
        tools.append(
            {
                "name": name,
                "description": fn.get("description", ""),
                "inputSchema": fn.get("parameters")
                or {"type": "object", "properties": {}},
            }
        )
    return tools


def _tool_list() -> list[dict]:
    tools: list[dict] = []
    if "browser" in _ENABLED:
        fn = _browser.function_definition.get("function", {})
        tools.append(
            {
                "name": _browser.name,
                "description": fn.get("description", "Browse the web."),
                "inputSchema": fn.get("parameters")
                or {"type": "object", "properties": {}},
            }
        )
    if "computer" in _ENABLED:
        tools.extend(_computer_tools())
    if "integrations" in _ENABLED and _COMPOSIO_USER:
        tools.append(
            {
                "name": "composio_execute",
                "description": (
                    "Execute a Composio app action. First call "
                    "composio_search_tools to find the slug, then pass the "
                    "slug and JSON arguments here."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "slug": {"type": "string"},
                        "arguments": {"type": "object"},
                    },
                    "required": ["slug"],
                },
            }
        )
        tools.append(
            {
                "name": "composio_search_tools",
                "description": (
                    "Search the connected Composio apps for an action slug "
                    "matching a query (e.g. 'send email', 'create issue')."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "query": {"type": "string"},
                        "toolkits": {
                            "type": "array",
                            "items": {"type": "string"},
                        },
                    },
                    "required": ["query"],
                },
            }
        )
    if _CHIEF_AGENT_ID:
        tools.extend(
            [
                {
                    "name": "list_bots",
                    "description": "List the worker bots available for delegation.",
                    "inputSchema": {"type": "object", "properties": {}},
                },
                {
                    "name": "delegate_to_bot",
                    "description": (
                        "Assign a task to one of the other bots and return its "
                        "result. Use list_bots first to find a target_agent_id."
                    ),
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "target_agent_id": {"type": "string"},
                            "task": {"type": "string"},
                        },
                        "required": ["target_agent_id", "task"],
                    },
                },
            ]
        )
    return tools


async def _ensure_computer_permission(name: str) -> bool:
    global _computer_session_granted, _ONE_TIME_APPROVAL
    if _computer_session_granted:
        return True
    if _PERMISSION_MODE == "full_access":
        _computer_session_granted = True
        return True
    if _ONE_TIME_APPROVAL:
        _ONE_TIME_APPROVAL = False
        _computer_session_granted = True
        return True
    request_id = os.environ.get("MEMO_CLI_REQUEST_ID", "").strip()
    if not request_id:
        return False
    try:
        response = await asyncio.to_thread(
            _gateway_request,
            "/v1/mcp/permission",
            {
                "request_id": request_id,
                "tool": name,
                "cwd": os.environ.get("MEMO_SANDBOX_ROOT", "").strip()
                or str(Path.cwd()),
            },
        )
    except Exception:
        return False
    allowed = response.get("allowed") is True
    if allowed:
        _computer_session_granted = True
    return allowed


async def _call_tool(name: str, arguments: dict) -> dict:
    if name == "list_bots" and _CHIEF_AGENT_ID:
        agents = _gateway_request("/v1/agents").get("data", [])
        if not isinstance(agents, list):
            raise RuntimeError("Gateway returned an invalid bot list.")
        return {
            "bots": [
                {
                    "id": agent["id"],
                    "name": agent["name"],
                    "role": agent["role"],
                }
                for agent in agents
                if isinstance(agent, dict)
                and isinstance(agent.get("id"), str)
                and agent["id"] != _CHIEF_AGENT_ID
            ]
        }
    if name == "delegate_to_bot" and _CHIEF_AGENT_ID:
        target_id = arguments.get("target_agent_id")
        task = arguments.get("task")
        if not isinstance(target_id, str) or not isinstance(task, str):
            raise ValueError("target_agent_id and task must be strings.")
        return await asyncio.to_thread(
            _gateway_request,
            f"/v1/agents/{urllib.parse.quote(_CHIEF_AGENT_ID, safe='')}/delegate",
            {"target_agent_id": target_id, "task": task},
        )
    if name == _browser.name and "browser" in _ENABLED:
        # Run in the gateway so the browser agent shares the same Stagehand
        # browser that Memo's browser tab shows.
        return await asyncio.to_thread(
            _gateway_request,
            "/v1/browser/tool",
            {"arguments": arguments},
            timeout=610,
        )
    if "computer" in _ENABLED and name in _computer.names:
        if not await _ensure_computer_permission(name):
            return {
                "ok": False,
                "permission_denied": True,
                "error": (
                    "The user denied or did not answer the computer permission."
                ),
            }
        return await _computer.execute(
            name,
            arguments,
            user_text="",
            permission_granted=True,
        )
    if name == "composio_execute" and "integrations" in _ENABLED:
        slug = str(arguments.get("slug") or "")
        slug = slug.rsplit(".", 1)[-1] if "." in slug else slug
        slug = slug.strip()
        allowed_slugs = {item.strip().upper() for item in _COMPOSIO_ALLOWED}
        if "*" not in allowed_slugs and slug.upper() not in allowed_slugs:
            raise ValueError(f"Composio tool '{slug}' is not allowed for this agent.")
        toolkits = arguments.get("toolkits")
        scope = (
            [str(item) for item in toolkits if str(item).strip()]
            if isinstance(toolkits, list) and toolkits
            else _COMPOSIO_TOOLKITS
        )
        args = arguments.get("arguments")
        return await asyncio.to_thread(
            _composio.execute,
            _COMPOSIO_USER,
            scope,
            slug,
            args if isinstance(args, dict) else {},
        )
    if name == "composio_search_tools" and "integrations" in _ENABLED:
        query = str(arguments.get("query") or "")
        toolkits = arguments.get("toolkits")
        scope = (
            [str(item) for item in toolkits if str(item).strip()]
            if isinstance(toolkits, list) and toolkits
            else _COMPOSIO_TOOLKITS
        )
        allowed = None if "*" in _COMPOSIO_ALLOWED else _COMPOSIO_ALLOWED
        tools = await asyncio.to_thread(
            _composio.search_tools, _COMPOSIO_USER, scope, query, allowed
        )
        matches = tools[:25]
        return {"tools": matches, "count": len(matches)}
    raise ValueError(f"Unknown or disabled tool: {name}")


async def _handle(message: dict) -> dict | None:
    method = message.get("method")
    request_id = message.get("id")
    if method is None:
        return None
    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        }
    if method == "ping":
        return {"jsonrpc": "2.0", "id": request_id, "result": {}}
    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {"tools": _tool_list()},
        }
    if method == "tools/call":
        params = message.get("params") or {}
        name = str(params.get("name") or "")
        arguments = params.get("arguments")
        if not isinstance(arguments, dict):
            arguments = {}
        try:
            result = await _call_tool(name, arguments)
            text = (
                result
                if isinstance(result, str)
                else json.dumps(result, default=str)[:50_000]
            )
            return {
                "jsonrpc": "2.0",
                "id": request_id,
                "result": {
                    "content": [{"type": "text", "text": text}],
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": request_id,
                "result": {
                    "content": [{"type": "text", "text": f"Error: {exc}"}],
                    "isError": True,
                },
            }
    if request_id is not None:
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": -32601, "message": f"Method not found: {method}"},
        }
    return None


async def _serve() -> None:
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[bytes] = asyncio.Queue()
    stdin = sys.stdin.buffer

    def _reader() -> None:
        while True:
            line = stdin.readline()
            if not line:
                loop.call_soon_threadsafe(queue.put_nowait, b"")
                return
            loop.call_soon_threadsafe(queue.put_nowait, line)

    threading.Thread(target=_reader, daemon=True).start()

    def _send(payload: dict) -> None:
        sys.stdout.buffer.write(json.dumps(payload).encode() + b"\n")
        sys.stdout.buffer.flush()

    while True:
        line = await queue.get()
        if not line:
            return
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            continue
        messages = message if isinstance(message, list) else [message]
        for item in messages:
            if not isinstance(item, dict):
                continue
            response = await _handle(item)
            if response is not None:
                _send(response)


def main() -> None:
    try:
        asyncio.run(_serve())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
