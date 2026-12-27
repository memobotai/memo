"""Shared-secret authentication for the local Memo gateway.

The gateway only listens on loopback, but any local process could still call
it. A random bearer token closes that hole: the desktop app generates or reads
``~/.memo/gateway-token`` and passes it to the gateway it spawns
(``MEMO_GATEWAY_TOKEN``); gateways started by the auto-start service read the
same file. ``MEMO_GATEWAY_TOKEN`` always wins when set.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import time
from pathlib import Path
from typing import Any

TOKEN_ENV = "MEMO_GATEWAY_TOKEN"
TOKEN_FILENAME = "gateway-token"
PAIRING_FILENAME = "pairing-code"
DEVICES_FILENAME = "paired-devices.json"
DEVICE_NAME_MAX_LENGTH = 80
DEVICE_PLATFORMS = {"ios", "android", "web", "macos", "windows", "linux"}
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


def paired_devices_file_path() -> Path:
    return Path.home() / ".memo" / DEVICES_FILENAME


def _device_token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _clean_device_platform(value: object) -> str:
    if not isinstance(value, str):
        return "unknown"
    platform = value.strip().lower()
    if not platform:
        return "unknown"
    if platform in DEVICE_PLATFORMS:
        return platform
    return re.sub(r"[^a-z0-9_-]", "", platform)[:24] or "unknown"


def _clean_device_name(value: object, platform: str) -> str:
    if isinstance(value, str):
        cleaned = "".join(
            char for char in value if char.isprintable()
        ).strip()
        if cleaned:
            return cleaned[:DEVICE_NAME_MAX_LENGTH]
    defaults = {
        "ios": "iPhone",
        "android": "Android phone",
        "web": "Phone",
    }
    return defaults.get(platform, "Phone")


def _load_paired_devices() -> list[dict[str, Any]]:
    path = paired_devices_file_path()
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError:
        return []
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return []
    items = (
        payload.get("devices")
        if isinstance(payload, dict)
        else payload if isinstance(payload, list) else None
    )
    if not isinstance(items, list):
        return []
    devices: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        device_id = item.get("id")
        token_hash = item.get("token_hash")
        if not isinstance(device_id, str) or not device_id:
            continue
        if not isinstance(token_hash, str) or not token_hash:
            continue
        platform = _clean_device_platform(item.get("platform"))
        created_at = item.get("created_at")
        devices.append(
            {
                "id": device_id,
                "name": _clean_device_name(item.get("name"), platform),
                "platform": platform,
                "token_hash": token_hash,
                "created_at": float(created_at)
                if isinstance(created_at, (int, float))
                else 0.0,
            }
        )
    return devices


def _save_paired_devices(devices: list[dict[str, Any]]) -> None:
    path = paired_devices_file_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps({"devices": devices}, indent=2) + "\n",
        encoding="utf-8",
    )
    os.chmod(path, 0o600)


def _public_device(device: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": device["id"],
        "name": device["name"],
        "platform": device["platform"],
        "created_at": device["created_at"],
    }


def create_device_token(
    name: object = "", platform: object = ""
) -> tuple[str, dict[str, Any]]:
    """Create a paired device record and return its one-time token."""
    token = secrets.token_hex(32)
    platform_value = _clean_device_platform(platform)
    device = {
        "id": secrets.token_hex(8),
        "name": _clean_device_name(name, platform_value),
        "platform": platform_value,
        "token_hash": _device_token_hash(token),
        "created_at": time.time(),
    }
    devices = _load_paired_devices()
    devices.append(device)
    _save_paired_devices(devices)
    return token, _public_device(device)


def list_paired_devices() -> list[dict[str, Any]]:
    """Return paired devices without token hashes, newest first."""
    devices = _load_paired_devices()
    devices.sort(key=lambda item: item["created_at"], reverse=True)
    return [_public_device(device) for device in devices]


def revoke_paired_device(device_id: str) -> bool:
    """Remove one paired device. Return True when it existed."""
    devices = _load_paired_devices()
    remaining = [device for device in devices if device["id"] != device_id]
    if len(remaining) == len(devices):
        return False
    _save_paired_devices(remaining)
    return True


def is_paired_device_token(token: str) -> bool:
    """Return True when the bearer token belongs to an active device."""
    if not token:
        return False
    candidate_hash = _device_token_hash(token)
    matched = False
    for device in _load_paired_devices():
        if hmac.compare_digest(candidate_hash, device["token_hash"]):
            matched = True
    return matched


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
    candidate = re.sub(r"[^A-Z0-9]", "", code.strip().upper())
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
        candidates: list[str] = []
        if auth.startswith(b"Bearer "):
            try:
                candidates.append(auth[len("Bearer "):].decode("utf-8"))
            except UnicodeDecodeError:
                pass
        for pair in scope.get("query_string", b"").decode("latin-1").split("&"):
            if pair.startswith("token="):
                value = pair[len("token="):]
                if hmac.compare_digest(value, self.token):
                    return True
                candidates.append(value)
        return any(is_paired_device_token(candidate) for candidate in candidates)
