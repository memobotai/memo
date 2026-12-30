"""Stagehand-backed shared browser with a live CDP view for Memo.

Stagehand's local server launches and owns a real Chrome instance. We connect
to that browser over CDP to stream frames into Memo's browser tab, forward
user input, and run the browser tool's commands in the same session.
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote

from websockets.asyncio.client import connect as ws_connect

logger = logging.getLogger("memo.browser")

_START_HTML = """<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Memo browser</title>
<style>
  :root { color-scheme: light dark; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid;
    place-items: center;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    background: Canvas;
    color: CanvasText;
  }
  main { max-width: 28rem; padding: 2rem; text-align: center; }
  h1 { margin: 0 0 0.5rem; font-size: 1.25rem; font-weight: 600; }
  p { margin: 0; font-size: 0.875rem; opacity: 0.65; }
</style>
</head>
<body>
  <main>
    <h1>Memo browser</h1>
    <p>This browser is powered by Stagehand. Enter a web address or search above, or ask Memo to browse and watch it work here.</p>
  </main>
</body>
</html>"""

START_PAGE = "data:text/html;charset=utf-8," + quote(_START_HTML)

_VIEWPORT_WIDTH = 1280
_VIEWPORT_HEIGHT = 800
_COMMAND_OUTPUT_LIMIT = 50_000


class CDPError(RuntimeError):
    """Raised when a Chrome DevTools Protocol call fails."""


class CDPConnection:
    """Small asynchronous CDP client over a WebSocket."""

    def __init__(self, ws_url: str, on_event: Any) -> None:
        self._ws_url = ws_url
        self._on_event = on_event
        self._ws: Any = None
        self._reader: asyncio.Task[None] | None = None
        self._pending: dict[int, asyncio.Future[dict[str, Any]]] = {}
        self._event_tasks: set[asyncio.Task[None]] = set()
        self._next_id = 0
        self.closed = False

    async def connect(self) -> None:
        self._ws = await ws_connect(
            self._ws_url,
            max_size=64 * 1024 * 1024,
            ping_interval=None,
            open_timeout=20,
        )
        self._reader = asyncio.create_task(self._read_loop())

    async def _read_loop(self) -> None:
        try:
            async for raw in self._ws:
                try:
                    message = json.loads(raw)
                except (TypeError, json.JSONDecodeError):
                    continue
                message_id = message.get("id")
                if message_id is not None:
                    future = self._pending.pop(message_id, None)
                    if future is None or future.done():
                        continue
                    error = message.get("error")
                    if isinstance(error, dict):
                        future.set_exception(
                            CDPError(str(error.get("message") or error))
                        )
                    else:
                        future.set_result(message.get("result") or {})
                    continue
                task = asyncio.create_task(self._dispatch_event(message))
                self._event_tasks.add(task)
                task.add_done_callback(self._event_tasks.discard)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            if not self.closed:
                logger.debug("Stagehand browser CDP connection ended: %s", exc)
        finally:
            self.closed = True
            for future in self._pending.values():
                if not future.done():
                    future.set_exception(CDPError("The browser connection closed."))
            self._pending.clear()

    async def _dispatch_event(self, message: dict[str, Any]) -> None:
        try:
            result = self._on_event(message)
            if asyncio.iscoroutine(result):
                await result
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.debug("Stagehand browser event failed.", exc_info=True)

    async def send(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        session_id: str | None = None,
        timeout: float = 30.0,
    ) -> dict[str, Any]:
        if self._ws is None or self.closed:
            raise CDPError("The browser is not connected.")
        self._next_id += 1
        message_id = self._next_id
        payload: dict[str, Any] = {
            "id": message_id,
            "method": method,
            "params": params or {},
        }
        if session_id:
            payload["sessionId"] = session_id
        future: asyncio.Future[dict[str, Any]] = (
            asyncio.get_running_loop().create_future()
        )
        self._pending[message_id] = future
        try:
            await self._ws.send(json.dumps(payload))
            return await asyncio.wait_for(future, timeout)
        except TimeoutError:
            self._pending.pop(message_id, None)
            raise CDPError(f"Browser command timed out: {method}") from None
        except Exception:
            self._pending.pop(message_id, None)
            raise

    async def close(self) -> None:
        if self.closed and self._ws is None:
            return
        self.closed = True
        for task in list(self._event_tasks):
            task.cancel()
        if self._reader is not None:
            self._reader.cancel()
            try:
                await self._reader
            except BaseException:
                pass
        if self._ws is not None:
            with contextlib.suppress(Exception):
                await self._ws.close()
        self._ws = None
        for future in self._pending.values():
            if not future.done():
                future.set_exception(CDPError("The browser connection closed."))
        self._pending.clear()


def resolve_chrome_executable() -> str | None:
    """Find a real installed Chrome/Chromium for Stagehand to launch."""

    configured = (
        os.environ.get("MEMO_BROWSER_EXECUTABLE")
        or os.environ.get("STAGEHAND_CHROME_PATH")
        or os.environ.get("AGENT_BROWSER_EXECUTABLE_PATH")
        or ""
    ).strip()
    if configured:
        path = Path(configured).expanduser()
        if path.is_file():
            return str(path)
        found = shutil.which(configured)
        if found:
            return found

    candidates: list[Path] = []
    if sys.platform == "darwin":
        candidates.extend(
            [
                Path(
                    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
                ),
                Path(
                    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
                ),
                Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
            ]
        )
    elif os.name == "nt":
        for base in (
            os.environ.get("PROGRAMFILES"),
            os.environ.get("PROGRAMFILES(X86)"),
            os.environ.get("LOCALAPPDATA"),
        ):
            if not base:
                continue
            candidates.append(Path(base) / r"Google\Chrome\Application\chrome.exe")
            candidates.append(Path(base) / r"Microsoft\Edge\Application\msedge.exe")
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)

    for name in (
        "google-chrome-stable",
        "google-chrome",
        "chromium",
        "chromium-browser",
        "chrome",
        "msedge",
    ):
        found = shutil.which(name)
        if found:
            return found
    return None


def browser_headless() -> bool:
    """Run headless by default. Set MEMO_BROWSER_HEADLESS=0 for a window."""

    configured = os.environ.get("MEMO_BROWSER_HEADLESS")
    if configured is not None:
        return configured.strip().casefold() not in {"0", "false", "no", "off"}
    return True


def _chrome_major_version(chrome: str | None) -> str:
    if not chrome:
        return "159"
    try:
        completed = subprocess.run(
            [chrome, "--version"],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
        match = re.search(r"(\d+)\.", completed.stdout or "")
        if match:
            return match.group(1)
    except Exception:
        pass
    return "159"


def _headless_user_agent(chrome: str | None) -> str:
    major = _chrome_major_version(chrome)
    if sys.platform == "darwin":
        platform = "Macintosh; Intel Mac OS X 10_15_7"
    elif os.name == "nt":
        platform = "Windows NT 10.0; Win64; x64"
    else:
        platform = "X11; Linux x86_64"
    return (
        f"Mozilla/5.0 ({platform}) AppleWebKit/537.36 "
        f"(KHTML, like Gecko) Chrome/{major}.0.0.0 Safari/537.36"
    )


def browser_profile_dir() -> Path:
    configured = os.environ.get("MEMO_BROWSER_PROFILE", "").strip()
    if configured:
        return Path(configured).expanduser()
    return Path.home() / ".memo" / "browser-profile"


def _stagehand_model_name() -> str:
    return os.environ.get("STAGEHAND_MODEL", "openai/gpt-4o-mini").strip() or (
        "openai/gpt-4o-mini"
    )


def _stagehand_model_key() -> str:
    return (
        os.environ.get("STAGEHAND_MODEL_API_KEY")
        or os.environ.get("MODEL_API_KEY")
        or ""
    ).strip()


def _selector_css(selector: str) -> str:
    value = selector.strip()
    if value.startswith("@e"):
        ref = value[1:]
        return f'[data-memo-ref="{ref}"]'
    if value.startswith("@") and value[1:].isdigit():
        return f'[data-memo-ref="e{value[1:]}"]'
    return value


def _element_js(selector: str) -> str:
    return f"document.querySelector({json.dumps(_selector_css(selector))})"


def _split_literal(args: list[str]) -> tuple[list[str], list[str]]:
    if "--" in args:
        index = args.index("--")
        return args[:index], args[index + 1 :]
    return args, []


def _display_url(url: str) -> str:
    return "" if url.startswith("data:") else url


def _normalize_url(value: str) -> str:
    url = value.strip()
    if not url:
        raise ValueError("A web address is required.")
    if url.startswith("data:") or url.startswith("about:"):
        return url
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", url):
        url = f"https://{url}"
    scheme = url.split(":", 1)[0].lower()
    if scheme not in {"http", "https"}:
        raise ValueError("Only web addresses are supported.")
    return url


_KEY_DEFINITIONS: dict[str, tuple[str, str, int]] = {
    "Enter": ("Enter", "Enter", 13),
    "Tab": ("Tab", "Tab", 9),
    "Escape": ("Escape", "Escape", 27),
    "Backspace": ("Backspace", "Backspace", 8),
    "Delete": ("Delete", "Delete", 46),
    "ArrowUp": ("ArrowUp", "ArrowUp", 38),
    "ArrowDown": ("ArrowDown", "ArrowDown", 40),
    "ArrowLeft": ("ArrowLeft", "ArrowLeft", 37),
    "ArrowRight": ("ArrowRight", "ArrowRight", 39),
    "Home": ("Home", "Home", 36),
    "End": ("End", "End", 35),
    "PageUp": ("PageUp", "PageUp", 33),
    "PageDown": ("PageDown", "PageDown", 34),
    " ": (" ", "Space", 32),
    "Space": (" ", "Space", 32),
}

_MODIFIER_BITS = {
    "Alt": 1,
    "Control": 2,
    "Ctrl": 2,
    "Meta": 4,
    "Cmd": 4,
    "Command": 4,
    "Shift": 8,
}


def _modifier_mask(names: list[str]) -> int:
    mask = 0
    for name in names:
        mask |= _MODIFIER_BITS.get(name, 0)
    return mask


def _key_definition(key: str) -> tuple[str, str, int]:
    if key in _KEY_DEFINITIONS:
        return _KEY_DEFINITIONS[key]
    if len(key) == 1:
        upper = key.upper()
        if upper.isalpha():
            return key, f"Key{upper}", ord(upper)
        if key.isdigit():
            return key, f"Digit{key}", ord(key)
        return key, "", 0
    return key, key, 0


class StagehandBrowser:
    """Owns one shared Stagehand browser session and its live view."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._client: Any = None
        self._session_id: str | None = None
        self._cdp: CDPConnection | None = None
        self._page_session: str | None = None
        self._target_id: str | None = None
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._state: dict[str, Any] = {
            "url": "",
            "title": "",
            "canGoBack": False,
            "canGoForward": False,
        }
        self._last_frame: tuple[str, dict[str, Any]] | None = None
        self._poll_task: asyncio.Task[None] | None = None
        self._background_tasks: set[asyncio.Task[Any]] = set()
        self._first_page_opened = False

    @property
    def started(self) -> bool:
        return bool(
            self._cdp is not None
            and not self._cdp.closed
            and self._page_session
            and self._session_id
        )

    def current_state(self) -> dict[str, Any]:
        return {
            "url": str(self._state.get("url") or ""),
            "title": str(self._state.get("title") or ""),
            "canGoBack": bool(self._state.get("canGoBack")),
            "canGoForward": bool(self._state.get("canGoForward")),
        }

    async def ensure_started(self) -> None:
        if self.started:
            return
        async with self._lock:
            if self.started:
                return
            await self._start_locked()

    async def _start_locked(self) -> None:
        from stagehand import AsyncStagehand

        await self._close_locked()
        headless = browser_headless()
        chrome = resolve_chrome_executable()
        profile = browser_profile_dir()
        profile.mkdir(parents=True, exist_ok=True)
        args = [
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-blink-features=AutomationControlled",
            "--disable-features=Translate",
            "--disable-session-crashed-bubble",
            "--hide-crash-restore-bubble",
            "--password-store=basic",
        ]
        if headless:
            args.append(f"--user-agent={_headless_user_agent(chrome)}")
        else:
            args.extend(
                [
                    f"--window-size={_VIEWPORT_WIDTH},{_VIEWPORT_HEIGHT}",
                    "--window-position=-2400,-2400",
                ]
            )
        launch_options: dict[str, Any] = {
            "headless": headless,
            "userDataDir": str(profile),
            "ignoreDefaultArgs": ["--enable-automation"],
            "args": args,
            "acceptDownloads": True,
            "viewport": {
                "width": _VIEWPORT_WIDTH,
                "height": _VIEWPORT_HEIGHT,
            },
        }
        if chrome:
            launch_options["executablePath"] = chrome

        client = AsyncStagehand(
            server="local",
            local_chrome_path=chrome,
            local_headless=headless,
            local_ready_timeout_s=20,
            model_api_key=_stagehand_model_key(),
        )
        self._client = client
        try:
            session = await client.sessions.start(
                model_name=_stagehand_model_name(),
                browser={"type": "local", "launchOptions": launch_options},
            )
            data = getattr(session, "data", session)
            session_id = (
                getattr(data, "session_id", None)
                or getattr(data, "sessionId", None)
                or getattr(session, "id", None)
            )
            cdp_url = getattr(data, "cdp_url", None) or getattr(
                data, "cdpUrl", None
            )
            if not session_id or not cdp_url:
                raise RuntimeError(
                    "Stagehand did not return a browser session. "
                    f"Session: {session!r}"
                )
            self._session_id = str(session_id)
            cdp = CDPConnection(str(cdp_url), self._handle_cdp_event)
            await cdp.connect()
            self._cdp = cdp
            await self._attach_page(cdp)
            await cdp.send("Page.enable", session_id=self._page_session)
            await cdp.send("Runtime.enable", session_id=self._page_session)
            await self._configure_webauthn(cdp)
            with contextlib.suppress(Exception):
                await cdp.send("Target.setDiscoverTargets", {"discover": True})
            await cdp.send(
                "Page.startScreencast",
                {
                    "format": "jpeg",
                    "quality": 75,
                    "maxWidth": _VIEWPORT_WIDTH,
                    "maxHeight": _VIEWPORT_HEIGHT,
                    "everyNthFrame": 1,
                },
                session_id=self._page_session,
            )
            self._poll_task = asyncio.create_task(self._poll_state())
            if not self._first_page_opened:
                self._first_page_opened = True
                await self._navigate_locked(START_PAGE)
            await self._refresh_state(force=True)
        except Exception:
            await self._close_locked()
            raise

    async def _configure_webauthn(self, cdp: CDPConnection) -> None:
        """Stop passkey prompts from freezing the embedded headless browser.

        Chrome's passkey prompt is native UI. It does not appear in the
        screencast, but it still locks page input until the page reloads.
        Headless Chrome cannot complete a real passkey prompt, so disable the
        prompt and use a virtual authenticator that answers immediately.
        """
        if not self._page_session:
            return
        with contextlib.suppress(Exception):
            await cdp.send(
                "WebAuthn.enable",
                {"enableUI": False},
                session_id=self._page_session,
            )
            await cdp.send(
                "WebAuthn.addVirtualAuthenticator",
                {
                    "options": {
                        "protocol": "ctap2",
                        "transport": "internal",
                        "hasResidentKey": True,
                        "hasUserVerification": True,
                        "isUserVerified": True,
                        "automaticPresenceSimulation": True,
                    }
                },
                session_id=self._page_session,
            )

    async def _attach_page(self, cdp: CDPConnection) -> None:
        targets = await cdp.send("Target.getTargets")
        pages = [
            target
            for target in targets.get("targetInfos") or []
            if target.get("type") == "page"
            and not str(target.get("url") or "").startswith("devtools://")
        ]
        if pages:
            target_id = pages[0].get("targetId")
        else:
            created = await cdp.send(
                "Target.createTarget", {"url": "about:blank"}
            )
            target_id = created.get("targetId")
        if not target_id:
            raise RuntimeError("Stagehand browser has no page to attach.")
        attached = await cdp.send(
            "Target.attachToTarget",
            {"targetId": target_id, "flatten": True},
        )
        page_session = attached.get("sessionId")
        if not page_session:
            raise RuntimeError("Could not attach to the Stagehand browser page.")
        self._target_id = str(target_id)
        self._page_session = str(page_session)

    async def _close_locked(self) -> None:
        if self._poll_task is not None:
            self._poll_task.cancel()
            try:
                await self._poll_task
            except BaseException:
                pass
            self._poll_task = None
        for task in list(self._background_tasks):
            task.cancel()
        self._background_tasks.clear()
        cdp = self._cdp
        self._cdp = None
        self._page_session = None
        self._target_id = None
        if cdp is not None:
            await cdp.close()
        client = self._client
        session_id = self._session_id
        self._client = None
        self._session_id = None
        if client is not None:
            if session_id:
                with contextlib.suppress(Exception):
                    await asyncio.wait_for(
                        client.sessions.end(session_id), timeout=10
                    )
            with contextlib.suppress(Exception):
                await client.close()

    async def close(self) -> None:
        async with self._lock:
            await self._close_locked()

    # ------------------------------------------------------------------
    # Live view
    # ------------------------------------------------------------------

    def _spawn(self, coroutine: Any) -> None:
        task = asyncio.create_task(coroutine)
        self._background_tasks.add(task)
        task.add_done_callback(self._background_tasks.discard)

    async def _handle_cdp_event(self, message: dict[str, Any]) -> None:
        method = message.get("method")
        params = message.get("params") or {}
        if message.get("sessionId") != self._page_session:
            if method == "Target.targetInfoChanged":
                info = params.get("targetInfo") or {}
                if info.get("targetId") == self._target_id:
                    url = _display_url(str(info.get("url") or ""))
                    title = str(info.get("title") or "")
                    changed = False
                    if url != self._state.get("url") and url:
                        self._state["url"] = url
                        changed = True
                    if title and title != self._state.get("title"):
                        self._state["title"] = title
                        changed = True
                    if changed:
                        await self._broadcast_url_and_tabs()
            return

        if method == "Page.screencastFrame":
            data = params.get("data")
            metadata = params.get("metadata") or {}
            frame_id = params.get("sessionId")
            # Chrome sends the screencast id as a number. Ack every frame or
            # Chrome stops streaming after the first few paints.
            if frame_id is not None and self._cdp is not None:
                with contextlib.suppress(Exception):
                    await self._cdp.send(
                        "Page.screencastFrameAck",
                        {"sessionId": frame_id},
                        session_id=self._page_session,
                    )
            if isinstance(data, str):
                self._last_frame = (data, metadata)
                await self._broadcast(
                    {"type": "frame", "data": data, "metadata": metadata}
                )
            return

        if method == "Page.frameNavigated":
            frame = params.get("frame") or {}
            if frame.get("parentId"):
                return
            url = _display_url(str(frame.get("url") or ""))
            if url != self._state.get("url"):
                self._state["url"] = url
                await self._broadcast({"type": "url", "url": url})
            self._spawn(self._refresh_state(force=True))
            return

        if method == "Page.navigatedWithinDocument":
            url = _display_url(str(params.get("url") or ""))
            if url != self._state.get("url"):
                self._state["url"] = url
                await self._broadcast({"type": "url", "url": url})
            self._spawn(self._refresh_state())
            return

    async def _broadcast(self, message: dict[str, Any]) -> None:
        for queue in list(self._subscribers):
            if queue.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(message)

    async def _broadcast_url_and_tabs(self) -> None:
        await self._broadcast({"type": "url", "url": self._state["url"]})
        await self._broadcast(
            {
                "type": "tabs",
                "tabs": [
                    {
                        "url": self._state["url"],
                        "title": self._state["title"],
                        "active": True,
                    }
                ],
            }
        )

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=120)
        self._subscribers.add(queue)
        queue.put_nowait({"type": "status", "connected": True})
        if self._last_frame is not None:
            data, metadata = self._last_frame
            queue.put_nowait(
                {"type": "frame", "data": data, "metadata": metadata}
            )
        queue.put_nowait({"type": "url", "url": self._state["url"]})
        queue.put_nowait(
            {
                "type": "tabs",
                "tabs": [
                    {
                        "url": self._state["url"],
                        "title": self._state["title"],
                        "active": True,
                    }
                ],
            }
        )
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(queue)

    async def _stream_sender(
        self, websocket: Any, queue: asyncio.Queue[dict[str, Any]]
    ) -> None:
        while True:
            message = await queue.get()
            await websocket.send_json(message)

    async def _stream_receiver(self, websocket: Any) -> None:
        while True:
            raw = await websocket.receive_text()
            try:
                message = json.loads(raw)
            except (TypeError, json.JSONDecodeError):
                continue
            if not isinstance(message, dict):
                continue
            try:
                await self.handle_input(message)
            except Exception:
                logger.debug("Browser input failed.", exc_info=True)

    async def stream_websocket(self, websocket: Any) -> None:
        """Serve one live browser stream client."""

        await self.ensure_started()
        queue = self.subscribe()
        sender = asyncio.create_task(self._stream_sender(websocket, queue))
        receiver = asyncio.create_task(self._stream_receiver(websocket))
        try:
            done, pending = await asyncio.wait(
                {sender, receiver}, return_when=asyncio.FIRST_COMPLETED
            )
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
            for task in done:
                with contextlib.suppress(Exception):
                    task.result()
        finally:
            self.unsubscribe(queue)

    # ------------------------------------------------------------------
    # Input
    # ------------------------------------------------------------------

    async def _dispatch_mouse(
        self,
        event_type: str,
        x: float,
        y: float,
        *,
        button: str = "left",
        click_count: int = 1,
        delta_x: float = 0,
        delta_y: float = 0,
        modifiers: int = 0,
    ) -> None:
        cdp = self._cdp
        if cdp is None or not self._page_session:
            return
        params: dict[str, Any] = {
            "type": event_type,
            "x": x,
            "y": y,
            "modifiers": modifiers,
        }
        if event_type == "mouseWheel":
            params["deltaX"] = delta_x
            params["deltaY"] = delta_y
        if event_type in {"mousePressed", "mouseReleased"}:
            params["button"] = button
            params["clickCount"] = max(1, int(click_count))
            if button == "left":
                params["buttons"] = 1
            elif button == "right":
                params["buttons"] = 2
            elif button == "middle":
                params["buttons"] = 4
        elif event_type == "mouseMoved":
            if button == "left":
                params["button"] = "left"
                params["buttons"] = 1
            else:
                params["button"] = "none"
        await cdp.send("Input.dispatchMouseEvent", params, session_id=self._page_session)

    async def _dispatch_key(
        self,
        event_type: str,
        *,
        key: str,
        code: str = "",
        text: str | None = None,
        key_code: int = 0,
        modifiers: int = 0,
    ) -> None:
        cdp = self._cdp
        if cdp is None or not self._page_session:
            return
        if event_type == "keyDown":
            cdp_type = "keyDown" if text else "rawKeyDown"
        else:
            cdp_type = "keyUp"
        params: dict[str, Any] = {
            "type": cdp_type,
            "key": key,
            "modifiers": modifiers,
        }
        if code:
            params["code"] = code
        if text and cdp_type == "keyDown":
            params["text"] = text
        if key_code:
            params["windowsVirtualKeyCode"] = key_code
            params["nativeVirtualKeyCode"] = key_code
        await cdp.send("Input.dispatchKeyEvent", params, session_id=self._page_session)

    async def handle_input(self, message: dict[str, Any]) -> None:
        kind = message.get("type")
        if kind == "input_mouse":
            event_type = message.get("eventType")
            if event_type not in {
                "mousePressed",
                "mouseReleased",
                "mouseMoved",
                "mouseWheel",
            }:
                return
            x = message.get("x")
            y = message.get("y")
            if not isinstance(x, (int, float)) or not isinstance(y, (int, float)):
                return
            await self._dispatch_mouse(
                event_type,
                float(x),
                float(y),
                button=str(message.get("button") or "left"),
                click_count=int(message.get("clickCount") or 1),
                delta_x=float(message.get("deltaX") or 0),
                delta_y=float(message.get("deltaY") or 0),
                modifiers=int(message.get("modifiers") or 0),
            )
            return
        if kind == "input_keyboard":
            event_type = message.get("eventType")
            key = message.get("key")
            if event_type not in {"keyDown", "keyUp"} or not isinstance(key, str) or not key:
                return
            await self._dispatch_key(
                event_type,
                key=key,
                code=str(message.get("code") or ""),
                text=message.get("text") if isinstance(message.get("text"), str) else None,
                key_code=int(message.get("windowsVirtualKeyCode") or 0),
                modifiers=int(message.get("modifiers") or 0),
            )

    # ------------------------------------------------------------------
    # Navigation and state
    # ------------------------------------------------------------------

    async def _navigate_locked(self, url: str) -> None:
        target = _normalize_url(url)
        cdp = self._cdp
        if cdp is None or not self._page_session:
            raise CDPError("The browser is not started.")
        result = await cdp.send(
            "Page.navigate", {"url": target}, session_id=self._page_session, timeout=30
        )
        error_text = result.get("errorText")
        if error_text:
            raise CDPError(str(error_text))
        if target.startswith(("http://", "https://")):
            self._state["url"] = target
        else:
            self._state["url"] = ""

    async def _refresh_state(self, force: bool = False) -> None:
        cdp = self._cdp
        if cdp is None or not self._page_session:
            return
        try:
            evaluated = await cdp.send(
                "Runtime.evaluate",
                {
                    "expression": (
                        "JSON.stringify({url: location.href, title: document.title})"
                    ),
                    "returnByValue": True,
                },
                session_id=self._page_session,
                timeout=5,
            )
            raw = ((evaluated.get("result") or {}).get("value")) or "{}"
            info = json.loads(raw) if isinstance(raw, str) else {}
            url = _display_url(str(info.get("url") or ""))
            title = str(info.get("title") or "")
            history = await cdp.send(
                "Page.getNavigationHistory",
                session_id=self._page_session,
                timeout=5,
            )
            entries = history.get("entries") or []
            index = int(history.get("currentIndex") or 0)
            can_back = index > 0
            can_forward = index < len(entries) - 1
            url_changed = url != self._state.get("url")
            title_changed = title != self._state.get("title")
            history_changed = (
                can_back != self._state.get("canGoBack")
                or can_forward != self._state.get("canGoForward")
            )
            self._state["url"] = url
            self._state["title"] = title
            self._state["canGoBack"] = can_back
            self._state["canGoForward"] = can_forward
            if url_changed:
                await self._broadcast({"type": "url", "url": self._state["url"]})
            if force or url_changed or title_changed or history_changed:
                await self._broadcast_url_and_tabs()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.debug("Could not refresh browser state.", exc_info=True)

    async def _poll_state(self) -> None:
        try:
            while True:
                await asyncio.sleep(0.8)
                if not self.started:
                    return
                await self._refresh_state()
        except asyncio.CancelledError:
            raise

    async def panel_start(self) -> dict[str, Any]:
        await self.ensure_started()
        await self._refresh_state(force=True)
        state = self.current_state()
        return {
            **state,
            "connected": True,
            "connecting": False,
            "error": "",
        }

    async def panel_command(self, command: str, value: Any = None) -> dict[str, Any]:
        await self.ensure_started()
        cdp = self._cdp
        if cdp is None or not self._page_session:
            raise CDPError("The browser is not started.")
        if command == "navigate":
            if not isinstance(value, str):
                raise ValueError("A web address is required.")
            await self._navigate_locked(value)
        elif command == "home":
            await self._navigate_locked(START_PAGE)
        elif command in {"back", "forward"}:
            history = await cdp.send(
                "Page.getNavigationHistory", session_id=self._page_session
            )
            entries = history.get("entries") or []
            index = int(history.get("currentIndex") or 0)
            target_index = index - 1 if command == "back" else index + 1
            if 0 <= target_index < len(entries):
                entry_id = entries[target_index].get("id")
                if entry_id is not None:
                    await cdp.send(
                        "Page.navigateToHistoryEntry",
                        {"entryId": entry_id},
                        session_id=self._page_session,
                    )
        elif command == "reload":
            await cdp.send("Page.reload", session_id=self._page_session)
        else:
            raise ValueError(f"Unknown browser command: {command}")
        await asyncio.sleep(0.15)
        await self._refresh_state(force=True)
        return self.current_state()

    # ------------------------------------------------------------------
    # Page evaluation helpers
    # ------------------------------------------------------------------

    async def evaluate(self, expression: str, *, await_promise: bool = True) -> Any:
        await self.ensure_started()
        cdp = self._cdp
        if cdp is None or not self._page_session:
            raise CDPError("The browser is not started.")
        result = await cdp.send(
            "Runtime.evaluate",
            {
                "expression": expression,
                "returnByValue": True,
                "awaitPromise": await_promise,
                "userGesture": True,
            },
            session_id=self._page_session,
            timeout=30,
        )
        if result.get("exceptionDetails"):
            details = result["exceptionDetails"]
            exception = details.get("exception") or {}
            message = (
                exception.get("description")
                or details.get("text")
                or "JavaScript error"
            )
            raise RuntimeError(str(message))
        return (result.get("result") or {}).get("value")

    async def _element_center(self, selector: str) -> dict[str, float] | None:
        element = _element_js(selector)
        value = await self.evaluate(
            f"""(() => {{
  const el = {element};
  if (!el) return null;
  el.scrollIntoView({{ block: 'center', inline: 'center' }});
  const rect = el.getBoundingClientRect();
  return {{ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height }};
}})()"""
        )
        if not isinstance(value, dict):
            return None
        return {
            "x": float(value.get("x") or 0),
            "y": float(value.get("y") or 0),
            "width": float(value.get("width") or 0),
            "height": float(value.get("height") or 0),
        }

    async def _click_element(self, selector: str, *, double: bool = False) -> None:
        center = await self._element_center(selector)
        if center is None:
            raise RuntimeError(f"Element not found: {selector}")
        if center["width"] <= 0 or center["height"] <= 0:
            element = _element_js(selector)
            clicked = await self.evaluate(
                f"(() => {{ const el = {element}; if (!el) return false; el.click(); return true; }})()"
            )
            if not clicked:
                raise RuntimeError(f"Element not clickable: {selector}")
            return
        await self._dispatch_mouse("mouseMoved", center["x"], center["y"], button="none")
        await self._dispatch_mouse(
            "mousePressed", center["x"], center["y"], button="left", click_count=1
        )
        await self._dispatch_mouse(
            "mouseReleased", center["x"], center["y"], button="left", click_count=1
        )
        if double:
            await self._dispatch_mouse(
                "mousePressed", center["x"], center["y"], button="left", click_count=2
            )
            await self._dispatch_mouse(
                "mouseReleased", center["x"], center["y"], button="left", click_count=2
            )

    async def _press_key(self, combo: str) -> None:
        parts = [part.strip() for part in combo.split("+") if part.strip()]
        if not parts:
            return
        modifiers = _modifier_mask(parts[:-1])
        key_name = parts[-1]
        key, code, key_code = _key_definition(key_name)
        has_command_modifier = bool(modifiers & 0b111)
        if len(key_name) == 1 and not has_command_modifier:
            await self._dispatch_key(
                "keyDown",
                key=key_name,
                code=code,
                text=key_name,
                key_code=key_code,
                modifiers=modifiers,
            )
            await self._dispatch_key("keyUp", key=key_name, code=code, key_code=key_code)
            return
        text = "\r" if key_name == "Enter" else None
        await self._dispatch_key(
            "keyDown",
            key=key,
            code=code,
            text=text,
            key_code=key_code,
            modifiers=modifiers,
        )
        await self._dispatch_key(
            "keyUp", key=key, code=code, key_code=key_code, modifiers=modifiers
        )

    async def _fill_element(self, selector: str, text: str) -> None:
        element = _element_js(selector)
        result = await self.evaluate(
            f"""(() => {{
  const el = {element};
  if (!el) return {{ ok: false, error: 'Element not found' }};
  el.focus();
  if (el.isContentEditable) {{
    el.textContent = {json.dumps(text)};
    el.dispatchEvent(new InputEvent('input', {{ bubbles: true, inputType: 'insertText', data: {json.dumps(text)} }}));
    return {{ ok: true }};
  }}
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, {json.dumps(text)});
  else el.value = {json.dumps(text)};
  el.dispatchEvent(new Event('input', {{ bubbles: true }}));
  el.dispatchEvent(new Event('change', {{ bubbles: true }}));
  return {{ ok: true }};
}})()"""
        )
        if isinstance(result, dict) and not result.get("ok"):
            raise RuntimeError(f"Element not found: {selector}")

    async def _snapshot(self) -> str:
        return str(
            await self.evaluate(
                r"""(() => {
  const selector = 'a[href],button,input,select,textarea,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=combobox],[role=textbox],[role=menuitem],[role=option],summary,[contenteditable=""],[contenteditable="true"]';
  const candidates = Array.from(document.querySelectorAll(selector)).filter((el) => {
    if (el.disabled) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
  }).slice(0, 200);
  for (const old of document.querySelectorAll('[data-memo-ref]')) old.removeAttribute('data-memo-ref');
  const lines = [];
  let index = 0;
  for (const el of candidates) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'hidden') continue;
    const ref = 'e' + (++index);
    el.setAttribute('data-memo-ref', ref);
    let label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || '').trim().replace(/\s+/g, ' ').slice(0, 140);
    if (!label && typeof el.value === 'string' && el.value) label = el.value.slice(0, 140);
    const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag === 'input' ? (type === 'checkbox' || type === 'radio' ? type : 'textbox') : tag === 'textarea' ? 'textbox' : tag);
    let state = '';
    if (type === 'checkbox' || type === 'radio') state = el.checked ? ' checked' : '';
    if (type === 'text' || type === 'email' || type === 'password' || type === 'search' || tag === 'textarea') {
      if (el.value) state = ` value=${JSON.stringify(String(el.value).slice(0, 100))}`;
    }
    lines.push(`@${ref} [${role}${state}] ${label}`);
  }
  return lines.length ? lines.join('\n') : '(no interactive elements)';
})()"""
            )
        )

    # ------------------------------------------------------------------
    # Browser tool command runner
    # ------------------------------------------------------------------

    async def _read_url(self, url: str) -> str:
        target = _normalize_url(url)
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36"
            )
        }
        async with httpx.AsyncClient(
            follow_redirects=True, timeout=30, headers=headers
        ) as client:
            response = await client.get(target)
            response.raise_for_status()
            text = response.text
        text = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", text)
        text = re.sub(r"(?s)<[^>]+>", " ", text)
        text = re.sub(r"\s+", " ", text)
        return text.strip()

    async def _run_command(self, args: list[str]) -> dict[str, Any]:
        command = args[0].strip().lower()
        before, after = _split_literal(args[1:])
        result: dict[str, Any] = {"ok": True, "command": args}

        def finish(output: Any = None, *, ok: bool = True, error: str | None = None) -> dict[str, Any]:
            result["ok"] = ok
            if error is not None:
                result["error"] = error
            if isinstance(output, str):
                text = output
            elif output is None:
                text = ""
            else:
                text = json.dumps(output, ensure_ascii=False, separators=(",", ":"))
            if len(text) > _COMMAND_OUTPUT_LIMIT:
                text = text[:_COMMAND_OUTPUT_LIMIT] + "\n[output truncated]"
            result["output"] = text
            url = str(self._state.get("url") or "")
            if url:
                result["url"] = url
            return result

        if command in {"open", "goto", "navigate"}:
            if not before:
                return finish(ok=False, error="open requires a URL.")
            await self._navigate_locked(before[0])
            await asyncio.sleep(0.4)
            await self._refresh_state(force=True)
            return finish(f"Opened {self._state.get('url') or before[0]}")

        if command == "snapshot":
            return finish(await self._snapshot())

        if command in {"click", "dblclick", "hover", "focus", "scrollintoview", "check", "uncheck"}:
            if not before:
                return finish(ok=False, error=f"{command} requires an element selector or @ref.")
            selector = before[0]
            if command == "click":
                await self._click_element(selector)
                return finish(f"Clicked {selector}.")
            if command == "dblclick":
                await self._click_element(selector, double=True)
                return finish(f"Double-clicked {selector}.")
            if command == "hover":
                center = await self._element_center(selector)
                if center is None:
                    return finish(ok=False, error=f"Element not found: {selector}")
                await self._dispatch_mouse(
                    "mouseMoved", center["x"], center["y"], button="none"
                )
                return finish(f"Hovered {selector}.")
            if command == "focus":
                await self.evaluate(
                    f"(() => {{ const el = {_element_js(selector)}; if (!el) return false; el.focus(); return true; }})()"
                )
                return finish(f"Focused {selector}.")
            if command == "scrollintoview":
                await self.evaluate(
                    f"(() => {{ const el = {_element_js(selector)}; if (!el) return false; el.scrollIntoView({{ block: 'center' }}); return true; }})()"
                )
                return finish(f"Scrolled {selector} into view.")
            want_checked = command == "check"
            state = await self.evaluate(
                f"(() => {{ const el = {_element_js(selector)}; if (!el) return null; return !!el.checked; }})()"
            )
            if state is None:
                return finish(ok=False, error=f"Element not found: {selector}")
            if bool(state) != want_checked:
                await self._click_element(selector)
            return finish(f"{'Checked' if want_checked else 'Unchecked'} {selector}.")

        if command == "fill":
            if not before:
                return finish(ok=False, error="fill requires an element selector and text.")
            selector = before[0]
            text = " ".join(after) if after else " ".join(before[1:])
            await self._fill_element(selector, text)
            return finish(f"Filled {selector}.")

        if command == "type":
            if not before:
                return finish(ok=False, error="type requires an element selector and text.")
            selector = before[0]
            text = " ".join(after) if after else " ".join(before[1:])
            await self.evaluate(
                f"(() => {{ const el = {_element_js(selector)}; if (!el) return false; el.focus(); return true; }})()"
            )
            if text:
                await self._cdp.send(
                    "Input.insertText",
                    {"text": text},
                    session_id=self._page_session,
                )
            return finish(f"Typed into {selector}.")

        if command == "keyboard":
            if not before:
                return finish(ok=False, error="keyboard requires type or inserttext and text.")
            text = " ".join(after) if after else " ".join(before[1:])
            if text:
                await self._cdp.send(
                    "Input.insertText",
                    {"text": text},
                    session_id=self._page_session,
                )
            return finish(f"Inserted text.")

        if command == "press":
            combo = " ".join(before or after)
            if not combo:
                return finish(ok=False, error="press requires a key name.")
            await self._press_key(combo)
            return finish(f"Pressed {combo}.")

        if command in {"key", "keydown", "keyup"}:
            combo = before[0] if before else (after[0] if after else "")
            if not combo:
                return finish(ok=False, error=f"{command} requires a key name.")
            key_name = combo.split("+")[-1]
            key, code, key_code = _key_definition(key_name)
            event_type = "keyUp" if command == "keyup" else "keyDown"
            modifiers = _modifier_mask(combo.split("+")[:-1])
            await self._dispatch_key(
                event_type,
                key=key,
                code=code,
                text=None if event_type == "keyUp" else ("\r" if key_name == "Enter" else None),
                key_code=key_code,
                modifiers=modifiers,
            )
            return finish(f"{command} {combo}.")

        if command == "select":
            if len(before) < 2:
                return finish(ok=False, error="select requires a selector and value.")
            selector = before[0]
            values = before[1:]
            script = f"""(() => {{
  const el = {_element_js(selector)};
  if (!el) return {{ ok: false, error: 'Element not found' }};
  const desired = {json.dumps(values)};
  const match = Array.from(el.options || []).find((option) => desired.includes(option.value) || desired.includes(option.label));
  if (!match) return {{ ok: false, error: 'Option not found' }};
  el.value = match.value;
  el.dispatchEvent(new Event('input', {{ bubbles: true }}));
  el.dispatchEvent(new Event('change', {{ bubbles: true }}));
  return {{ ok: true }};
}})()"""
            outcome = await self.evaluate(script)
            if isinstance(outcome, dict) and not outcome.get("ok"):
                return finish(ok=False, error=str(outcome.get("error")))
            return finish(f"Selected {', '.join(values)}.")

        if command == "scroll":
            direction = (before[0] if before else "down").lower()
            amount = 0.0
            if len(before) > 1:
                with contextlib.suppress(ValueError):
                    amount = float(before[1])
            if amount <= 0:
                amount = 600.0
            dx = amount if direction in {"right", "left"} else 0.0
            dy = amount if direction in {"down", "up"} else 0.0
            if direction in {"up", "left"}:
                dx = -dx
                dy = -dy
            await self.evaluate(
                f"window.scrollBy({dx}, {dy});"
            )
            return finish(f"Scrolled {direction}.")

        if command == "wait":
            if not before:
                await asyncio.sleep(0.5)
                return finish("Waited.")
            target = before[0]
            if re.fullmatch(r"\d+(?:\.\d+)?", target):
                await asyncio.sleep(min(float(target) / 1000.0, 60.0))
                return finish(f"Waited {target}ms.")
            deadline = time.monotonic() + 20.0
            while time.monotonic() < deadline:
                found = await self.evaluate(
                    f"!!{_element_js(target)}"
                )
                if found:
                    return finish(f"Element appeared: {target}")
                await asyncio.sleep(0.2)
            return finish(ok=False, error=f"Timed out waiting for {target}.")

        if command == "get":
            what = (before[0] if before else "title").lower()
            if what == "title":
                await self._refresh_state()
                return finish(self._state.get("title") or "")
            if what == "url":
                await self._refresh_state()
                return finish(self._state.get("url") or "")
            selector = before[1] if len(before) > 1 else ""
            if what == "count":
                if not selector:
                    return finish("0")
                count = await self.evaluate(
                    f"document.querySelectorAll({json.dumps(_selector_css(selector))}).length"
                )
                return finish(str(count or 0))
            if not selector:
                return finish(ok=False, error=f"get {what} requires a selector.")
            if what == "text":
                value = await self.evaluate(
                    f"(() => {{ const el = {_element_js(selector)}; return el ? (el.innerText || el.textContent || '') : null; }})()"
                )
                return finish(ok=value is not None, error=None if value is not None else f"Element not found: {selector}", output=value if value is not None else "")
            if what == "html":
                value = await self.evaluate(
                    f"(() => {{ const el = {_element_js(selector)}; return el ? el.outerHTML : null; }})()"
                )
                return finish(ok=value is not None, error=None if value is not None else f"Element not found: {selector}", output=value if value is not None else "")
            if what == "value":
                value = await self.evaluate(
                    f"(() => {{ const el = {_element_js(selector)}; return el ? el.value : null; }})()"
                )
                return finish(ok=value is not None, error=None if value is not None else f"Element not found: {selector}", output=value if value is not None else "")
            if what == "attr":
                if len(before) < 3:
                    return finish(ok=False, error="get attr requires a name and a selector.")
                name = before[1]
                selector = before[2]
                value = await self.evaluate(
                    f"(() => {{ const el = {_element_js(selector)}; return el ? el.getAttribute({json.dumps(name)}) : null; }})()"
                )
                return finish(output="" if value is None else str(value))
            if what == "box":
                center = await self._element_center(selector)
                if center is None:
                    return finish(ok=False, error=f"Element not found: {selector}")
                return finish(center)
            return finish(ok=False, error=f"Unsupported get target: {what}")

        if command == "read":
            target = before[0] if before else ""
            if target:
                return finish(await self._read_url(target))
            text = await self.evaluate(
                "document.body ? document.body.innerText : ''"
            )
            return finish(str(text or ""))

        if command == "eval":
            expression = " ".join(before or after)
            if not expression:
                return finish(ok=False, error="eval requires JavaScript.")
            value = await self.evaluate(expression)
            return finish(value)

        if command == "screenshot":
            path_value = before[0] if before else str(
                Path.home() / ".memo" / "browser-screenshot.png"
            )
            shot = await self._cdp.send(
                "Page.captureScreenshot",
                {"format": "png"},
                session_id=self._page_session,
                timeout=30,
            )
            data = shot.get("data")
            if not isinstance(data, str):
                return finish(ok=False, error="Screenshot failed.")
            target_path = Path(path_value).expanduser()
            target_path.parent.mkdir(parents=True, exist_ok=True)
            target_path.write_bytes(base64.b64decode(data))
            return finish(f"Saved screenshot to {target_path}")

        if command == "back":
            await self.panel_command("back")
            return finish("Went back.")

        if command == "forward":
            await self.panel_command("forward")
            return finish("Went forward.")

        if command == "reload":
            await self.panel_command("reload")
            await asyncio.sleep(0.5)
            await self._refresh_state(force=True)
            return finish("Reloaded.")

        return finish(
            ok=False,
            error=f"Unsupported browser command: {command}",
        )

    async def run_command(
        self, args: list[str], *, timeout: float = 90.0
    ) -> dict[str, Any]:
        """Run one browser tool command against the shared Stagehand browser."""

        try:
            await asyncio.wait_for(self.ensure_started(), timeout=timeout)
            return await asyncio.wait_for(
                self._run_command(args), timeout=timeout
            )
        except TimeoutError:
            return {
                "ok": False,
                "command": args,
                "error": f"Browser command timed out after {int(timeout)}s.",
            }
        except Exception as exc:
            return {"ok": False, "command": args, "error": str(exc)}


_shared_browser: StagehandBrowser | None = None


def get_shared_browser() -> StagehandBrowser:
    global _shared_browser
    if _shared_browser is None:
        _shared_browser = StagehandBrowser()
    return _shared_browser


async def close_shared_browser() -> None:
    global _shared_browser
    browser = _shared_browser
    _shared_browser = None
    if browser is not None:
        await browser.close()
