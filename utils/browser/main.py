"""Run a browser agent through Stagehand and Memo's AI SDK."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import uuid
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from utils.browser.stagehand_browser import (
    get_shared_browser,
    resolve_chrome_executable,
)
from utils.model_sdk import ModelSDK

DEFAULT_BASE_URL = ""
DEFAULT_MODEL = "chatgpt/gpt-5.6-luna"
PROJECT_ROOT = Path(__file__).resolve().parents[2]
MAX_OUTPUT_CHARS = 50_000
DEFAULT_COMMAND_TIMEOUT = 90.0

AGENT_INSTRUCTIONS = """
You are a browser automation agent. You control a real Chrome browser, owned by
Stagehand, only through the browser_command tool.

How to work:
- Start with open and a full URL, for example ["open", "https://example.com"].
- Use ["snapshot", "-i"] after opening or changing pages. It lists interactive
  elements with refs such as @e2. Use these refs in later commands.
- Core commands: open, snapshot, click, dblclick, fill, type, press, keyboard,
  select, check, uncheck, hover, focus, scroll, scrollintoview, get, read, wait,
  back, forward, reload, eval, screenshot.
- Use get with text, html, value, attr, count, box, title, url, or read to get
  page text. read with a URL fetches readable text over HTTP.
- After an action, check the page again with snapshot, get, or read to verify it.
- If a command fails, read the error and try a different approach.
- The user can watch and use the same browser in Memo's browser tab, and the
  browser keeps its saved profile and sign-ins between tasks.
- Finish with a concise answer to the task. Include the facts the user asked
  for and do not describe internal tool steps unless they matter.
""".strip()

TOOL_DEFINITION: dict[str, Any] = {
    "type": "function",
    "name": "browser_command",
    "description": (
        "Run one Stagehand browser command. Pass the subcommand and its "
        "arguments as a string array, for example "
        '["open", "https://example.com"] or ["snapshot", "-i"].'
    ),
    "parameters": {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "args": {
                "type": "array",
                "items": {"type": "string"},
                "description": (
                    "The browser subcommand and arguments, without the "
                    "browser program name."
                ),
            }
        },
        "required": ["args"],
        "strict": True,
    },
    "strict": True,
}

ALLOWED_COMMANDS = {
    "back",
    "check",
    "click",
    "console",
    "cookies",
    "dialog",
    "dblclick",
    "download",
    "drag",
    "errors",
    "eval",
    "fill",
    "find",
    "focus",
    "forward",
    "frame",
    "get",
    "goto",
    "hover",
    "is",
    "key",
    "keyboard",
    "keydown",
    "keyup",
    "navigate",
    "network",
    "open",
    "pdf",
    "press",
    "pushstate",
    "read",
    "reload",
    "screenshot",
    "scroll",
    "scrollintoview",
    "select",
    "snapshot",
    "storage",
    "tab",
    "type",
    "uncheck",
    "upload",
    "wait",
}

BLOCKED_FLAGS = {
    "--action-policy",
    "--annotate",
    "--content-boundaries",
    "--debug",
    "--headed",
    "--json",
    "--max-output",
    "--allow-file-access",
    "--allowed-domains",
    "--args",
    "--auto-connect",
    "--ca-cert",
    "--cdp",
    "--config",
    "--confirm-actions",
    "--confirm-interactive",
    "--device",
    "--engine",
    "--executable-path",
    "--extension",
    "--headers",
    "--init-script",
    "--max-sessions",
    "--model",
    "--namespace",
    "--no-auto-dialog",
    "--plugin",
    "--plugins",
    "--profile",
    "--provider",
    "--proxy",
    "--proxy-bypass",
    "--restore",
    "--restore-save",
    "--session",
    "--session-name",
    "--state",
    "-p",
}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Run browser tasks through Stagehand."
    )
    parser.add_argument("task", help="Browser task for the agent to complete.")
    parser.add_argument(
        "--base-url",
        default=os.environ.get("MEMO_BASE_URL", DEFAULT_BASE_URL),
        help="Deprecated compatibility option; no local gateway is required.",
    )
    parser.add_argument(
        "--model",
        default=os.environ.get("MEMO_MODEL", DEFAULT_MODEL),
        help="Memo model alias.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit a machine-readable result for Memo's browser tool.",
    )
    return parser


def _headless_for_task(task: str) -> bool:
    """Keep the browser headed unless headless mode is explicitly enabled."""

    del task
    configured = os.environ.get("MEMO_BROWSER_HEADLESS")
    if configured is None:
        return False
    return configured.strip().casefold() in {"1", "true", "yes", "on"}


def _shared_session_name() -> str:
    """Return the shared session marker, if the environment sets one."""

    return os.environ.get("MEMO_AGENT_BROWSER_SESSION", "").strip()


def ensure_agent_browser() -> str:
    """Check that Stagehand and a Chrome browser are available for Memo."""

    try:
        import stagehand  # noqa: F401
    except ImportError as exc:
        raise RuntimeError(
            "Stagehand is not installed. Run `uv add stagehand` and restart Memo."
        ) from exc
    chrome = resolve_chrome_executable()
    return chrome or "stagehand"


def _validate_command(raw_args: Any) -> list[str]:
    """Validate model-supplied arguments for one browser command."""

    if not isinstance(raw_args, list) or not raw_args:
        raise ValueError("browser_command requires a non-empty args array.")
    if len(raw_args) > 80:
        raise ValueError("browser_command received too many arguments.")
    args: list[str] = []
    for item in raw_args:
        if not isinstance(item, str):
            raise ValueError("Every browser_command argument must be a string.")
        if len(item) > 10_000:
            raise ValueError("A browser_command argument is too long.")
        args.append(item)
    command = args[0].strip().lower()
    if command not in ALLOWED_COMMANDS:
        raise ValueError(f"Unsupported browser command: {args[0]}")
    literal = False
    for token in args:
        if token == "--":
            literal = True
            continue
        if literal:
            continue
        name = token.split("=", 1)[0]
        if name in BLOCKED_FLAGS:
            raise ValueError(f"Browser option is not allowed: {name}")
    return args


async def run_agent_browser_command(
    args: list[str],
    *,
    session: str,
    headed: bool,
    timeout: float = DEFAULT_COMMAND_TIMEOUT,
) -> dict[str, Any]:
    """Run one browser command in the shared Stagehand browser session."""

    del session, headed
    return await get_shared_browser().run_command(args, timeout=timeout)


async def _close_session(session: str) -> None:
    """The shared Stagehand browser stays open for the user and next task."""

    del session


def _function_calls(response: dict[str, Any]) -> list[dict[str, Any]]:
    output = response.get("output")
    if not isinstance(output, list):
        return []
    return [
        item
        for item in output
        if isinstance(item, dict)
        and item.get("type") == "function_call"
        and item.get("name") == "browser_command"
    ]


async def _run_loop(
    task: str,
    *,
    headed: bool,
    model: str,
    sdk: Any | None = None,
    command_runner: Any | None = None,
    max_steps: int | None = None,
) -> tuple[str, list[str]]:
    """Run the model and browser command loop for one task."""

    steps = max_steps or int(os.environ.get("MEMO_BROWSER_MAX_STEPS", "25"))
    timeout = float(
        os.environ.get("MEMO_BROWSER_COMMAND_TIMEOUT", str(DEFAULT_COMMAND_TIMEOUT))
    )
    if sdk is None:
        configured = model
        if configured.casefold() == "codex":
            configured = os.environ.get("CODEX_MODEL", DEFAULT_MODEL)
        if "/" not in configured:
            configured = f"chatgpt/{configured}"
        sdk = ModelSDK(
            configured,
            api_base=os.environ.get("CHATGPT_API_BASE") or None,
        )
    if command_runner is None:
        await asyncio.to_thread(ensure_agent_browser)
    runner = command_runner or run_agent_browser_command
    shared_session = _shared_session_name()
    session = shared_session or f"memo-{uuid.uuid4().hex[:12]}"
    conversation: list[dict[str, Any]] = [
        {
            "role": "user",
            "content": [{"type": "input_text", "text": task}],
        }
    ]
    urls: list[str] = []

    try:
        for _ in range(steps):
            stream = await sdk.responses(
                {
                    "instructions": AGENT_INSTRUCTIONS,
                    "input": conversation,
                    "tools": [TOOL_DEFINITION],
                    "tool_choice": "auto",
                }
            )
            response = await stream.completed_response()
            calls = _function_calls(response)
            if not calls:
                text = response.get("output_text")
                if not isinstance(text, str):
                    text = ""
                text = text.strip()
                if not text:
                    raise RuntimeError(
                        "The browser agent finished without a text answer."
                    )
                return text, urls

            output = response.get("output")
            if isinstance(output, list):
                conversation.extend(output)
            for call in calls[:3]:
                call_id = call.get("call_id") or call.get("id")
                if not isinstance(call_id, str) or not call_id:
                    call_id = f"call_{uuid.uuid4().hex}"
                try:
                    arguments = json.loads(call.get("arguments") or "{}")
                except (TypeError, json.JSONDecodeError):
                    arguments = {}
                if not isinstance(arguments, dict):
                    arguments = {}
                try:
                    args = _validate_command(arguments.get("args"))
                    result = await runner(
                        args,
                        session=session,
                        headed=headed,
                        timeout=timeout,
                    )
                except Exception as exc:
                    result = {
                        "ok": False,
                        "command": arguments.get("args"),
                        "error": str(exc),
                    }
                if isinstance(result, dict):
                    result_url = result.get("url")
                    if isinstance(result_url, str) and result_url not in urls:
                        urls.append(result_url)
                conversation.append(
                    {
                        "type": "function_call_output",
                        "call_id": call_id,
                        "output": json.dumps(
                            result, ensure_ascii=False, separators=(",", ":")
                        )[:MAX_OUTPUT_CHARS],
                    }
                )
        raise RuntimeError(
            f"The browser agent reached the {steps}-step limit before finishing."
        )
    finally:
        if command_runner is None and not shared_session:
            await _close_session(session)


async def run_agent(
    task: str,
    *,
    base_url: str,
    model: str,
    sdk: Any | None = None,
    command_runner: Any | None = None,
):
    """Run a browser task with the Stagehand browser and Memo's AI client."""

    del base_url
    shared_session = bool(_shared_session_name())
    return await _run_loop(
        task,
        headed=False if shared_session else not _headless_for_task(task),
        model=model,
        sdk=sdk,
        command_runner=command_runner,
    )


async def execute_browser_task(
    task: str,
    *,
    base_url: str = DEFAULT_BASE_URL,
    model: str = DEFAULT_MODEL,
) -> dict[str, object]:
    """Execute one browser task from Memo's main Python environment."""

    result, urls = await run_agent(task, base_url=base_url, model=model)
    return {
        "ok": True,
        "task": task,
        "result": result,
        "urls": urls,
    }


async def _async_main() -> None:
    load_dotenv(PROJECT_ROOT / ".env")
    args = build_parser().parse_args()
    result = await execute_browser_task(
        args.task,
        base_url=args.base_url,
        model=args.model,
    )
    final_result = result.get("result")
    if args.json:
        print(
            "MEMO_BROWSER_RESULT="
            + json.dumps(result, ensure_ascii=False, separators=(",", ":"))
        )
    elif isinstance(final_result, str) and final_result:
        print(final_result)


def main() -> None:
    asyncio.run(_async_main())


if __name__ == "__main__":
    main()
