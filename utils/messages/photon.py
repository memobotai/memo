"""Photon (beta) messaging API client.

Photon gives agents one API for iMessage, SMS, WhatsApp, Telegram, email and
voice. This module uses the project-scoped REST API with the
``PHOTON_PROJECT_ID`` and ``PHOTON_API_KEY`` values from the Photon beta
dashboard, and receives ``message.received`` events over Photon's Socket.IO
event stream.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import httpx

from utils.messages.shared import CursorStore, MessagingError, split_allowlist

try:
    from websockets.asyncio.client import connect as ws_connect
except ImportError:  # pragma: no cover - older websockets releases
    from websockets import connect as ws_connect

DEFAULT_API_BASE = "https://api.photon.codes"
PHOTON_API_VERSION = "2026-07-01"
MAX_PAGE_SIZE = 200

log = logging.getLogger("memo.photon")


class PhotonError(MessagingError):
    """Raised when Photon rejects or fails a request."""


class PhotonClient:
    """Synchronous client for the Photon beta REST API."""

    def __init__(
        self,
        project_id: str | None = None,
        api_key: str | None = None,
        api_base: str | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._project_id = project_id
        self._api_key = api_key
        self._api_base = api_base
        self.timeout = timeout

    @property
    def project_id(self) -> str:
        return (self._project_id or os.environ.get("PHOTON_PROJECT_ID", "")).strip()

    @property
    def api_key(self) -> str:
        return (self._api_key or os.environ.get("PHOTON_API_KEY", "")).strip()

    @property
    def api_base(self) -> str:
        base = (
            self._api_base
            or os.environ.get("PHOTON_API_BASE", "").strip()
            or DEFAULT_API_BASE
        )
        return base.rstrip("/")

    @property
    def configured(self) -> bool:
        return bool(self.project_id and self.api_key)

    def _require_configured(self) -> None:
        if not self.configured:
            raise PhotonError(
                "Set PHOTON_PROJECT_ID and PHOTON_API_KEY to use Photon."
            )

    def _headers(self, idempotency_key: str | None = None) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Photon-Version": PHOTON_API_VERSION,
        }
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        return headers

    def request(
        self,
        method: str,
        path: str,
        *,
        json: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
        timeout: float | None = None,
    ) -> dict[str, Any]:
        self._require_configured()
        url = f"{self.api_base}/v1/projects/{self.project_id}{path}"
        try:
            with httpx.Client(timeout=timeout or self.timeout) as client:
                response = client.request(
                    method,
                    url,
                    headers=self._headers(idempotency_key),
                    json=json,
                    params=params,
                )
        except httpx.HTTPError as exc:
            raise PhotonError(f"Photon request failed: {exc}") from exc
        if response.is_error:
            code: str | None = None
            detail: str | None = None
            try:
                problem = response.json()
            except ValueError:
                problem = None
            if isinstance(problem, dict):
                raw_code = problem.get("code")
                code = raw_code if isinstance(raw_code, str) else None
                for key in ("detail", "title", "message"):
                    value = problem.get(key)
                    if isinstance(value, str) and value.strip():
                        detail = value.strip()
                        break
            message = detail or f"Photon request failed (HTTP {response.status_code})."
            if code:
                message = f"{message} [{code}]"
            raise PhotonError(message, status=response.status_code, code=code)
        if response.status_code == 204 or not response.content:
            return {}
        result = response.json()
        if not isinstance(result, dict):
            raise PhotonError("Photon returned an invalid response.")
        return result

    def get_project(self) -> dict[str, Any]:
        return self.request("GET", "")

    def list_messages(
        self,
        *,
        direction: str | None = None,
        page_size: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if direction:
            params["direction"] = direction
        if page_size:
            params["pageSize"] = max(1, min(page_size, MAX_PAGE_SIZE))
        return self.request("GET", "/messages", params=params or None)

    def get_message(self, message_id: str) -> dict[str, Any]:
        if not message_id.strip():
            raise PhotonError("message_id is required.")
        return self.request("GET", f"/messages/{message_id.strip()}")

    def send_message(
        self,
        *,
        space_id: str,
        sender_id: str,
        text: str,
        format: str = "plain",
        idempotency_key: str | None = None,
        parent_message_id: str | None = None,
    ) -> dict[str, Any]:
        if not space_id.strip():
            raise PhotonError("space_id is required.")
        if not sender_id.strip():
            raise PhotonError("sender_id is required.")
        if not text.strip():
            raise PhotonError("text is required.")
        body: dict[str, Any] = {
            "spaceId": space_id.strip(),
            "senderId": sender_id.strip(),
            "content": {
                "type": "text",
                "format": format or "plain",
                "text": text,
            },
        }
        if parent_message_id:
            body["parentMessageId"] = parent_message_id.strip()
        return self.request(
            "POST",
            "/messages",
            json=body,
            idempotency_key=idempotency_key,
        )

    def reply_to_message(
        self,
        message: dict[str, Any],
        text: str,
        *,
        format: str = "plain",
        idempotency_key: str | None = None,
        parent_message_id: str | None = None,
    ) -> dict[str, Any]:
        """Reply to a received Message as the agent that received it."""

        if not isinstance(message, dict):
            raise PhotonError("message must be an object.")
        message_id = message.get("id")
        space = message.get("space") if isinstance(message.get("space"), dict) else {}
        received_by = (
            message.get("receivedBy")
            if isinstance(message.get("receivedBy"), dict)
            else {}
        )
        space_id = space.get("id")
        sender_id = received_by.get("id")
        if not isinstance(space_id, str) or not space_id.strip():
            raise PhotonError("The message has no space ID to reply to.")
        if not isinstance(sender_id, str) or not sender_id.strip():
            raise PhotonError("The message has no receiving agent to reply as.")
        if received_by.get("kind") != "agent":
            raise PhotonError("The message was not received by an agent.")
        if not isinstance(message_id, str) or not message_id.strip():
            raise PhotonError("The message has no ID.")
        key = idempotency_key or f"reply-{message_id.strip()}"
        parent = parent_message_id
        if parent is None and message.get("platform") == "email":
            parent = message_id
        return self.send_message(
            space_id=space_id,
            sender_id=sender_id,
            text=text,
            format=format,
            idempotency_key=key,
            parent_message_id=parent,
        )

    def list_spaces(self, *, page_size: int | None = None) -> dict[str, Any]:
        params = (
            {"pageSize": max(1, min(page_size, MAX_PAGE_SIZE))}
            if page_size
            else None
        )
        return self.request("GET", "/spaces", params=params)

    def create_or_get_user(
        self,
        *,
        handle: str,
        platform: str,
    ) -> dict[str, Any]:
        if not handle.strip():
            raise PhotonError("handle is required.")
        if not platform.strip():
            raise PhotonError("platform is required.")
        return self.request(
            "POST",
            "/users",
            json={"handle": handle.strip(), "platform": platform.strip()},
        )

    def create_or_get_space(
        self,
        *,
        platform: str,
        participant_ids: list[str],
        name: str | None = None,
        actor_id: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        if not platform.strip():
            raise PhotonError("platform is required.")
        participants = [item.strip() for item in participant_ids if item.strip()]
        if not participants:
            raise PhotonError("participant_ids is required.")
        body: dict[str, Any] = {
            "platform": platform.strip(),
            "participantIds": participants,
        }
        if name:
            body["name"] = name
        params = {"actorId": actor_id.strip()} if actor_id and actor_id.strip() else None
        return self.request(
            "POST",
            "/spaces",
            json=body,
            params=params,
            idempotency_key=idempotency_key,
        )


def incoming_text(message: Any) -> str | None:
    """Return the human text of an incoming direct Message, if it has one."""

    if not isinstance(message, dict):
        return None
    sent_by = message.get("sentBy") if isinstance(message.get("sentBy"), dict) else {}
    received_by = (
        message.get("receivedBy")
        if isinstance(message.get("receivedBy"), dict)
        else {}
    )
    content = (
        message.get("content") if isinstance(message.get("content"), dict) else {}
    )
    if sent_by.get("kind") != "human" or received_by.get("kind") != "agent":
        return None
    if content.get("type") != "text":
        return None
    text = content.get("text")
    if not isinstance(text, str) or not text.strip():
        return None
    return text


_SENDER_FIELDS = {
    "handle",
    "address",
    "email",
    "mail",
    "phone",
    "phoneNumber",
    "phone_number",
    "number",
    "username",
    "contact",
    "value",
}


def _digits(value: str) -> str:
    return "".join(character for character in value if character.isdigit())


def normalize_allowlist(value: Any) -> list[str]:
    """Normalize allowed emails and phone numbers into one clean list."""

    raw = split_allowlist(value)
    entries: list[str] = []
    seen: set[str] = set()
    for item in raw:
        entry = item.strip()
        if not entry:
            continue
        if "@" in entry:
            entry = entry.lower()
        else:
            entry = _digits(entry)
            if not entry:
                continue
        if entry not in seen:
            seen.add(entry)
            entries.append(entry)
    return entries


def _sender_values(message: dict[str, Any]) -> list[str]:
    values: list[str] = []
    sent_by = message.get("sentBy") if isinstance(message.get("sentBy"), dict) else {}
    for key, value in sent_by.items():
        if key in _SENDER_FIELDS and isinstance(value, str) and value.strip():
            values.append(value.strip())
    for key in _SENDER_FIELDS:
        value = message.get(key)
        if isinstance(value, str) and value.strip():
            values.append(value.strip())
    return values


def sender_is_allowed(message: Any, entries: Any) -> bool:
    """Return whether a message sender matches the allowed emails/numbers."""

    allowed = normalize_allowlist(entries)
    if not allowed:
        return True
    if not isinstance(message, dict):
        return False
    values = _sender_values(message)
    lowered = {value.lower() for value in values}
    numbers = [digits for digits in (_digits(value) for value in values) if digits]
    for entry in allowed:
        if "@" in entry:
            if entry in lowered:
                return True
            continue
        for number in numbers:
            if number == entry:
                return True
            shorter, longer = sorted((number, entry), key=len)
            if len(shorter) >= 7 and longer.endswith(shorter):
                return True
    return False


EventHandler = Callable[[dict[str, Any]], Awaitable[None]]


class PhotonEventStream:
    """Receive Photon project events over Socket.IO and keep a saved cursor."""

    def __init__(
        self,
        client: PhotonClient,
        on_event: EventHandler,
        *,
        cursor_path: Path | None = None,
        api_version: str = PHOTON_API_VERSION,
    ) -> None:
        self.client = client
        self.on_event = on_event
        self._cursor_path = cursor_path
        self.api_version = api_version

    @property
    def cursor_path(self) -> Path:
        if self._cursor_path is not None:
            return self._cursor_path
        override = os.environ.get("MEMO_PHOTON_CURSOR_FILE", "").strip()
        if override:
            return Path(override)
        return Path.home() / ".memo" / f"photon-cursor-{self.client.project_id}.txt"

    def read_cursor(self) -> int:
        return CursorStore(self.cursor_path, logger=log).read()

    def save_cursor(self, seq: int) -> None:
        CursorStore(self.cursor_path, logger=log).save(seq)

    def ws_url(self) -> str:
        origin = self.client.api_base
        if origin.startswith("https://"):
            origin = "wss://" + origin[len("https://") :]
        elif origin.startswith("http://"):
            origin = "ws://" + origin[len("http://") :]
        return (
            f"{origin}/v1/projects/{self.client.project_id}/events/ws/"
            "?EIO=4&transport=websocket"
        )

    async def run(self) -> None:
        """Keep the connection open and process events in order."""

        backoff = 1.0
        while True:
            try:
                await self._run_session()
                backoff = 1.0
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - keep the channel alive.
                log.warning("Photon event stream disconnected: %s", exc)
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 30.0)

    async def _run_session(self) -> None:
        self.client._require_configured()
        cursor = self.read_cursor()
        subscribe_id = "1"
        async with ws_connect(
            self.ws_url(),
            additional_headers={"Authorization": f"Bearer {self.client.api_key}"},
            max_size=4 * 1024 * 1024,
            open_timeout=20,
        ) as socket:
            async for raw in socket:
                if isinstance(raw, bytes):
                    raw = raw.decode("utf-8", "replace")
                for packet in raw.split("\x1e"):
                    if not packet:
                        continue
                    if packet == "2":
                        await socket.send("3")
                    elif packet.startswith("0"):
                        # Engine.IO open: connect to the default namespace.
                        await socket.send("40")
                    elif packet.startswith("40"):
                        payload = json.dumps(
                            {
                                "startSeq": cursor,
                                "apiVersion": self.api_version,
                            }
                        )
                        await socket.send(f"42{subscribe_id}[\"subscribe\",{payload}]")
                    elif packet.startswith("43") and packet[2 : 2 + len(subscribe_id)] == subscribe_id:
                        body = json.loads(packet[2 + len(subscribe_id) :])
                        result = body[0] if isinstance(body, list) and body else {}
                        if not isinstance(result, dict) or not result.get("ok"):
                            raise PhotonError(
                                f"Photon subscribe failed: {result}"
                            )
                        start_seq = result.get("startSeq")
                        if cursor == 0 and isinstance(start_seq, int) and start_seq > 0:
                            cursor = start_seq
                            self.save_cursor(cursor)
                        log.info("Photon event stream connected for project.")
                    elif packet.startswith("42"):
                        args = json.loads(packet[2:])
                        if not isinstance(args, list) or not args:
                            continue
                        name = args[0]
                        if name == "delivery" and len(args) >= 3:
                            event, metadata = args[1], args[2]
                            seq = (
                                int(metadata.get("seq", 0))
                                if isinstance(metadata, dict)
                                else 0
                            )
                            if seq <= cursor:
                                continue
                            await self.on_event(event)
                            if seq > cursor:
                                cursor = seq
                                self.save_cursor(cursor)
                        elif name == "delivery_error":
                            log.warning(
                                "Photon delivery error: %s",
                                args[1] if len(args) > 1 else "",
                            )
                    elif packet.startswith("41") or packet == "1":
                        raise PhotonError("Photon closed the event stream.")
                    elif packet.startswith("44"):
                        raise PhotonError(f"Photon connection error: {packet[2:]}")
