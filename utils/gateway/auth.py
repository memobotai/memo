"""Shared-secret authentication for the local Memo gateway.

The gateway only listens on loopback, but any local process could still call
it. A random bearer token closes that hole: the desktop app generates or reads
``~/.memo/gateway-token`` and passes it to the gateway it spawns
(``MEMO_GATEWAY_TOKEN``); gateways started by the auto-start service read the
same file. ``MEMO_GATEWAY_TOKEN`` always wins when set.
"""

from __future__ import annotations

import hmac
import os
import secrets
import time
from pathlib import Path
from typing import Any

TOKEN_ENV = "MEMO_GATEWAY_TOKEN"
TOKEN_FILENAME = "gateway-token"
PAIRING_FILENAME = "pairing-code"
PAIRING_TTL_SECONDS = 300
PAIRING_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
OPEN_PATHS = {"/health/liveliness", "/v1/pair"}


def token_file_path() -> Path:
    return Path.home() / ".memo" / TOKEN_FILENAME


def resolve_gateway_token() -> str:
    """Return the gateway token, creating the token file on first use."""
    env = os.environ.get(TOKEN_ENV, "").strip()
    if env:
        return env
    path = token_file_path()
    try:
        existing = path.read_text(encoding="utf-8").strip()
        if existing:
            return existing
    except OSError:
        pass
    token = secrets.token_hex(32)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"{token}\n", encoding="utf-8")
        os.chmod(path, 0o600)
    except OSError:
        pass
    return token


def pairing_file_path() -> Path:
    return Path.home() / ".memo" / PAIRING_FILENAME


def create_pairing_code() -> tuple[str, float]:
    """Mint a single-use pairing code valid for PAIRING_TTL_SECONDS."""
    code = "".join(secrets.choice(PAIRING_ALPHABET) for _ in range(8))
    expires_at = time.time() + PAIRING_TTL_SECONDS
    path = pairing_file_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"{code}\n{expires_at}\n", encoding="utf-8")
        os.chmod(path, 0o600)
    except OSError:
        pass
    return code, expires_at


def redeem_pairing_code(code: str) -> bool:
    """Consume the active pairing code; True when it was valid."""
    path = pairing_file_path()
    try:
        lines = path.read_text(encoding="utf-8").split()
    except OSError:
        return False
    if len(lines) != 2:
        return False
    stored_code, stored_expiry = lines
    try:
        expires_at = float(stored_expiry)
    except ValueError:
        expires_at = 0.0
    candidate = code.strip()
    if any(char not in PAIRING_ALPHABET for char in candidate):
        return False
    valid = time.time() < expires_at and hmac.compare_digest(
        candidate, stored_code
    )
    if valid:
        try:
            path.unlink()
        except OSError:
            pass
    return valid


def revoke_pairing_code() -> None:
    try:
        pairing_file_path().unlink()
    except OSError:
        pass


class GatewayAuthMiddleware:
    """Pure ASGI middleware requiring ``Authorization: Bearer <token>``.

    ``/health/liveliness`` stays open so probes can identify the process.
    Every other HTTP route requires the bearer header; the realtime
    WebSocket accepts ``?token=`` because browsers cannot set headers on
    WebSocket connections.
    """

    def __init__(self, app: Any, token: str) -> None:
        self.app = app
        self.token = token

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return
        if scope.get("path") in OPEN_PATHS or self._authorized(scope):
            await self.app(scope, receive, send)
            return
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 4401})
            return
        await send(
            {
                "type": "http.response.start",
                "status": 401,
                "headers": [(b"content-type", b"application/json")],
            }
        )
        await send({"type": "http.response.body", "body": b'{"detail":"Unauthorized"}'})

    def _authorized(self, scope: dict[str, Any]) -> bool:
        headers = dict(scope.get("headers") or [])
        auth = headers.get(b"authorization", b"")
        if hmac.compare_digest(auth, f"Bearer {self.token}".encode()):
            return True
        for pair in scope.get("query_string", b"").decode("latin-1").split("&"):
            if pair.startswith("token="):
                return hmac.compare_digest(pair[len("token="):], self.token)
        return False
