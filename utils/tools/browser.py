"""Direct browser tool for Memo's agent."""

from __future__ import annotations

import asyncio
import copy
import os

from utils.browser.main import _validate_command, run_agent_browser_command

_BROWSER_LITELLM_DEFINITION = {
    "type": "function",
    "function": {
        "name": "browse_web",
        "description": (
            "Use the real browser shown in Memo's browser tab, step by step. "
            "Send one command per call in `args`, for example "
            '["open", "https://calendar.google.com"], ["snapshot", "-i"], '
            '["click", "@e2"], ["fill", "@e3", "text"], ["press", "Enter"], '
            '["read"], or ["get", "text", "#id"]. After opening or changing pages, '
            "call snapshot -i to list elements with refs like @e2. Commands: "
            "open, goto, navigate, snapshot, click, dblclick, hover, focus, "
            "fill, type, keyboard, press, key, keydown, keyup, select, scroll, "
            "scrollintoview, check, uncheck, wait, get, read, eval, screenshot, "
            "back, forward, reload."
        ),
        "parameters": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "args": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": (
                        "The browser command and its arguments, without the "
                        'browser program name. For example ["open", '
                        '"https://example.com"] or ["snapshot", "-i"].'
                    ),
                }
            },
            "required": ["args"],
        },
        "strict": True,
    },
}


class BrowserUseTool:
    """Run one browser command at a time in the shared Stagehand browser."""

    name = "browse_web"

    def __init__(self, timeout_seconds: float | None = None) -> None:
        self.timeout_seconds = timeout_seconds or float(
            os.environ.get("MEMO_BROWSER_COMMAND_TIMEOUT", "90")
        )
        self._lock = asyncio.Lock()

    @property
    def function_definition(self) -> dict:
        return copy.deepcopy(_BROWSER_LITELLM_DEFINITION)

    async def execute(self, arguments: dict) -> dict[str, object]:
        command = _validate_command(arguments.get("args"))
        async with self._lock:
            try:
                return await asyncio.wait_for(
                    run_agent_browser_command(
                        command,
                        session="",
                        headed=True,
                        timeout=self.timeout_seconds,
                    ),
                    timeout=self.timeout_seconds + 5,
                )
            except TimeoutError:
                raise RuntimeError("Browser command timed out.") from None
