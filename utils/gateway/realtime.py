"""Google Gemini Live WebSocket proxy for real-time voice mode."""

from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Any

import websockets
from fastapi import WebSocket

logger = logging.getLogger("memo.realtime")

GEMINI_WS_URL = (
    "wss://generativelanguage.googleapis.com/ws/"
    "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
)
DEFAULT_LIVE_MODEL = "gemini-3.8-live"


def _api_key() -> str:
    return (
        os.environ.get("GOOGLE_API_KEY")
        or os.environ.get("GEMINI_API_KEY")
        or ""
    ).strip()


def _live_model(_value: Any = None) -> str:
    """Pin Gemini Live to the gateway model, independent of client input."""
    model = (
        os.environ.get("GEMINI_LIVE_MODEL", DEFAULT_LIVE_MODEL).strip()
        or DEFAULT_LIVE_MODEL
    )
    if model.startswith("projects/"):
        return model
    if not model.startswith("models/"):
        model = f"models/{model}"
    return model


def normalize_client_message(message: str) -> str:
    """Apply the gateway live model to the initial Gemini setup message."""
    try:
        data = json.loads(message)
    except json.JSONDecodeError:
        return message
    if not isinstance(data, dict):
        return message
    setup = data.get("setup")
    if isinstance(setup, dict):
        setup["model"] = _live_model(setup.get("model"))
        return json.dumps(data)
    return message


async def _safe_close(client_ws: WebSocket, code: int, reason: str) -> None:
    try:
        await client_ws.close(code=code, reason=reason[:120])
    except Exception:
        pass


async def proxy_realtime_websocket(client_ws: WebSocket) -> None:
    """Proxy a FastAPI WebSocket connection to Google Gemini Live."""
    api_key = _api_key()
    if not api_key:
        await _safe_close(client_ws, 4001, "GOOGLE_API_KEY is required")
        return

    realtime_url = f"{GEMINI_WS_URL}?key={api_key}"
    try:
        async with websockets.connect(
            realtime_url,
            max_size=16 * 1024 * 1024,
            ping_interval=20,
            ping_timeout=20,
        ) as server_ws:
            client_task = asyncio.create_task(
                _client_to_server(client_ws, server_ws)
            )
            server_task = asyncio.create_task(
                _server_to_client(server_ws, client_ws)
            )
            done, pending = await asyncio.wait(
                {client_task, server_task},
                return_when=asyncio.FIRST_COMPLETED,
            )
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
            for task in done:
                exc = task.exception()
                if exc is not None and not isinstance(
                    exc, websockets.exceptions.ConnectionClosed
                ):
                    raise exc
    except websockets.exceptions.WebSocketException as exc:
        logger.warning("Gemini Live connection failed: %s", exc)
        await _safe_close(client_ws, 4002, f"Gemini Live error: {exc}")
    except Exception as exc:
        logger.exception("Gemini Live proxy failed")
        await _safe_close(client_ws, 4003, f"Gemini Live proxy error: {exc}")


async def _client_to_server(client_ws: WebSocket, server_ws: Any) -> None:
    """Forward browser frames to Gemini Live and pin the live model."""
    try:
        while True:
            frame = await client_ws.receive()
            if frame["type"] == "websocket.disconnect":
                break
            text = frame.get("text")
            if text is not None:
                await server_ws.send(normalize_client_message(text))
                continue
            data = frame.get("bytes")
            if data is not None:
                await server_ws.send(data)
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        try:
            await server_ws.close()
        except Exception:
            pass


async def _server_to_client(server_ws: Any, client_ws: WebSocket) -> None:
    """Forward Gemini Live frames to the browser."""
    try:
        async for message in server_ws:
            if isinstance(message, (bytes, bytearray)):
                raw = bytes(message)
                try:
                    await client_ws.send_text(raw.decode("utf-8"))
                except UnicodeDecodeError:
                    await client_ws.send_bytes(raw)
            else:
                await client_ws.send_text(str(message))
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        await _safe_close(client_ws, 1000, "Gemini Live session ended")
