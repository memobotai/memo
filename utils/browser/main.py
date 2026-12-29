"""Run a browser agent through the agent-browser CLI and Memo's AI SDK."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import shutil
import subprocess
import threading
import uuid
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from utils.model_sdk import ModelSDK

DEFAULT_BASE_URL = ""
DEFAULT_MODEL = "chatgpt/gpt-5.6-luna"
PROJECT_ROOT = Path(__file__).resolve().parents[2]
MAX_OUTPUT_CHARS = 50_000
DEFAULT_COMMAND_TIMEOUT = 90.0
_INSTALL_LOCK = threading.Lock()
_CHROME_READY = False

AGENT_INSTRUCTIONS = """
You are a browser automation agent. You control a real Chrome browser only
through the browser_command tool, which runs the agent-browser CLI.

How to work:
- Start with open and a full URL, for example ["open", "https://example.com"].
- Use ["snapshot", "-i"] after opening or changing pages. It lists interactive
  elements with refs such as @e2. Use these refs in later commands.
- Core commands: open, snapshot, click, fill, type, press, keyboard, select,
  check, uncheck, hover, scroll, scrollintoview, get, read, find, wait, back,
  forward, reload, tab, eval.
- Use read to get readable page text from the active tab or from a URL.
- After an action, check the page again with snapshot or read to verify it.
- If a command fails, read the error and try a different approach.
- For DuckDuckGo searches, if the page shows a CAPTCHA, use read with
  https://r.jina.ai/http://html.duckduckgo.com/html/?q=<encoded query> and
  extract the results from that text. Never claim network access is
  unavailable: you are operating a real browser.
- Finish with a concise answer to the task. Include the facts the user asked
  for and do not describe internal tool steps unless they matter.
""".strip()

TOOL_DEFINITION: dict[str, Any] = {
    "type": "function",
    "name": "browser_command",
    "description": (
        "Run one agent-browser CLI command. Pass the subcommand and its "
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
                    "The agent-browser subcommand and arguments, without the "
                    "agent-browser program name."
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
        description="Run browser tasks through the agent-browser CLI."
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
    """Keep Chrome visible unless headless mode is explicitly enabled."""

    del task
    configured = os.environ.get("MEMO_BROWSER_HEADLESS")
    if configured is None:
        return False
    return configured.strip().casefold() in {"1", "true", "yes", "on"}


def _memo_tools_prefix() -> Path:
    return Path.home() / ".memo" / "tools" / "agent-browser"


def _binary_from_prefix(prefix: Path) -> str | None:
    names = ("agent-browser.cmd", "agent-browser.exe", "agent-browser")
    for folder in (prefix / "bin", prefix):
        for name in names:
            candidate = folder / name
            if candidate.is_file() and (
                os.name == "nt" or os.access(candidate, os.X_OK)
            ):
                return str(candidate)
    return None


def _agent_browser_binary() -> str:
    """Find the agent-browser CLI executable."""

    configured = (
        os.environ.get("MEMO_AGENT_BROWSER")
        or os.environ.get("AGENT_BROWSER_BIN")
        or ""
    ).strip()
    if configured:
        path = Path(configured).expanduser()
        if path.is_file() and os.access(path, os.X_OK):
            return str(path)
        found = shutil.which(configured)
        if found:
            return found
        raise RuntimeError(
            f"Agent browser executable not found at {configured}. Install it "
            "with: npm install -g agent-browser && agent-browser install"
        )
    prefix_binary = _binary_from_prefix(_memo_tools_prefix())
    for candidate in (
        prefix_binary,
        shutil.which("agent-browser"),
        str(Path.home() / ".local" / "bin" / "agent-browser"),
        str(Path.home() / ".npm-global" / "bin" / "agent-browser"),
        "/usr/local/bin/agent-browser",
    ):
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return candidate
    raise RuntimeError(
        "agent-browser is not installed. Install it with: "
        "npm install -g agent-browser && agent-browser install"
    )


def _chrome_installed() -> bool:
    if _CHROME_READY:
        return True
    configured = (
        os.environ.get("AGENT_BROWSER_EXECUTABLE_PATH")
        or os.environ.get("MEMO_BROWSER_EXECUTABLE")
        or ""
    ).strip()
    if configured and Path(configured).expanduser().is_file():
        return True
    for name in (
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "chrome",
        "msedge",
    ):
        if shutil.which(name):
            return True
    for candidate in (
        Path.home() / ".agent-browser" / "browsers",
        Path.home() / "Library" / "Caches" / "ms-playwright",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ):
        if candidate.is_dir() and any(candidate.iterdir()):
            return True
        if candidate.is_file():
            return True
    return False


def _run_install_step(argv: list[str], *, timeout: float) -> None:
    log = logging.getLogger("memo.browser")
    log.info("Running browser setup: %s", " ".join(argv))
    try:
        completed = subprocess.run(
            argv,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(f"Browser setup failed: {exc}") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()[-2_000:]
        raise RuntimeError(
            "Browser setup failed" + (f": {detail}" if detail else ".")
        )


def ensure_agent_browser() -> str:
    """Install agent-browser and Chrome into Memo's folder when missing."""

    global _CHROME_READY
    with _INSTALL_LOCK:
        try:
            binary = _agent_browser_binary()
        except RuntimeError:
            npm = shutil.which("npm") or shutil.which("npm.cmd")
            if not npm:
                raise RuntimeError(
                    "Memo could not install agent-browser because npm was not "
                    "found. Install Node.js, then try again."
                ) from None
            prefix = _memo_tools_prefix()
            prefix.mkdir(parents=True, exist_ok=True)
            _run_install_step(
                [
                    npm,
                    "install",
                    "--global",
                    "--prefix",
                    str(prefix),
                    "agent-browser",
                ],
                timeout=float(os.environ.get("MEMO_BROWSER_INSTALL_TIMEOUT", "300")),
            )
            binary = _binary_from_prefix(prefix)
            if binary is None:
                raise RuntimeError(
                    "Memo installed agent-browser but could not find its program."
                )
        if not _chrome_installed():
            _run_install_step(
                [binary, "install"],
                timeout=float(os.environ.get("MEMO_BROWSER_INSTALL_TIMEOUT", "600")),
            )
            _CHROME_READY = True
        return binary


def _validate_command(raw_args: Any) -> list[str]:
    """Validate model-supplied arguments for one agent-browser command."""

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
        raise ValueError(f"Unsupported agent-browser command: {args[0]}")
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
    """Run one agent-browser command in an isolated browser session."""

    binary = _agent_browser_binary()
    argv = [
        binary,
        "--session",
        session,
        "--json",
        *(["--headed"] if headed else []),
        *args,
    ]
    process = await asyncio.create_subprocess_exec(
        *argv,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        limit=32 * 1024 * 1024,
    )
    try:
        stdout_bytes, stderr_bytes = await asyncio.wait_for(
            process.communicate(), timeout=timeout
        )
    except TimeoutError:
        process.kill()
        await process.wait()
        return {
            "ok": False,
            "command": args,
            "error": f"agent-browser command timed out after {int(timeout)}s.",
        }

    stdout = stdout_bytes.decode("utf-8", errors="replace").strip()
    stderr = stderr_bytes.decode("utf-8", errors="replace").strip()
    ok = process.returncode == 0
    error: Any = None
    url: str | None = None
    if stdout:
        try:
            parsed = json.loads(stdout)
        except json.JSONDecodeError:
            parsed = None
        if isinstance(parsed, dict):
            if parsed.get("success") is False:
                ok = False
            if parsed.get("error") is not None:
                error = parsed.get("error")
            data = parsed.get("data")
            if isinstance(data, dict) and isinstance(data.get("url"), str):
                url = data["url"]
    if not ok and error is None:
        error = stderr or stdout or f"agent-browser exited with code {process.returncode}"
    output = stdout or stderr
    if len(output) > MAX_OUTPUT_CHARS:
        output = output[:MAX_OUTPUT_CHARS] + "\n[output truncated]"
    result: dict[str, Any] = {
        "ok": ok,
        "command": args,
        "output": output,
    }
    if error is not None:
        result["error"] = error
    if url:
        result["url"] = url
    if stderr and stdout and ok:
        result["stderr"] = stderr[:4_000]
    return result


async def _close_session(session: str) -> None:
    # close is not in ALLOWED_COMMANDS, so invoke it directly here.
    try:
        binary = _agent_browser_binary()
        process = await asyncio.create_subprocess_exec(
            binary,
            "--session",
            session,
            "close",
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        await asyncio.wait_for(process.wait(), timeout=15.0)
    except Exception:
        pass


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
    """Run the model and agent-browser command loop for one task."""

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
    session = f"memo-{uuid.uuid4().hex[:12]}"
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
        if command_runner is None:
            await _close_session(session)


async def run_agent(
    task: str,
    *,
    base_url: str,
    model: str,
    sdk: Any | None = None,
    command_runner: Any | None = None,
):
    """Run a browser task with agent-browser and Memo's AI client."""

    del base_url
    return await _run_loop(
        task,
        headed=not _headless_for_task(task),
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
