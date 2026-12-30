"""Telegram Bot API client and update stream.

This module uses the Telegram Bot API with a bot token from
``TELEGRAM_BOT_TOKEN``. It receives new messages by long polling through
``getUpdates`` and keeps a saved update offset.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import httpx

from utils.messages.shared import CursorStore, MessagingError, split_allowlist

DEFAULT_API_BASE = "https://api.telegram.org"
MAX_MESSAGE_LENGTH = 4096
TELEGRAM_COMMANDS: list[dict[str, str]] = [
    {"command": "help", "description": "Show the list of commands"},
    {"command": "status", "description": "Show the Telegram bot and settings"},
    {"command": "bot", "description": "List bots and pick one"},
    {"command": "group", "description": "List groups and pick one"},
    {"command": "model", "description": "List models and pick one"},
    {"command": "computer", "description": "Pick the computer to use"},
    {"command": "permission", "description": "Pick the permission mode"},
    {"command": "new", "description": "Start a new thread"},
    {"command": "approve", "description": "Approve the waiting tool"},
    {"command": "decline", "description": "Decline the waiting tool"},
    {"command": "stop", "description": "Stop the current task"},
]

log = logging.getLogger("memo.telegram")


class TelegramError(MessagingError):
    """Raised when Telegram rejects or fails a request."""


class TelegramClient:
    """Synchronous client for the Telegram Bot API."""

    def __init__(
        self,
        token: str | None = None,
        api_base: str | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._token = token
        self._api_base = api_base
        self.timeout = timeout

    @property
    def token(self) -> str:
        return (self._token or os.environ.get("TELEGRAM_BOT_TOKEN", "")).strip()

    @property
    def api_base(self) -> str:
        base = (
            self._api_base
            or os.environ.get("TELEGRAM_API_BASE", "").strip()
            or DEFAULT_API_BASE
        )
        return base.rstrip("/")

    @property
    def configured(self) -> bool:
        return bool(self.token)

    def _require_configured(self) -> None:
        if not self.configured:
            raise TelegramError(
                "Set TELEGRAM_BOT_TOKEN to use Telegram."
            )

    def request(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        timeout: float | None = None,
    ) -> Any:
        self._require_configured()
        url = f"{self.api_base}/bot{self.token}/{method}"
        try:
            with httpx.Client(timeout=timeout or self.timeout) as client:
                response = client.post(url, json=params or {})
        except httpx.HTTPError as exc:
            raise TelegramError(f"Telegram request failed: {exc}") from exc
        try:
            payload = response.json()
        except ValueError:
            payload = None
        if response.is_error or not isinstance(payload, dict) or not payload.get("ok"):
            description: str | None = None
            code: int | None = None
            if isinstance(payload, dict):
                raw_description = payload.get("description")
                if isinstance(raw_description, str) and raw_description.strip():
                    description = raw_description.strip()
                raw_code = payload.get("error_code")
                if isinstance(raw_code, int) and not isinstance(raw_code, bool):
                    code = raw_code
            message = description or (
                f"Telegram request failed (HTTP {response.status_code})."
            )
            raise TelegramError(message, status=response.status_code, code=code)
        return payload.get("result")

    def get_me(self) -> dict[str, Any]:
        result = self.request("getMe")
        return result if isinstance(result, dict) else {}

    def set_my_commands(
        self,
        commands: list[dict[str, str]] | None = None,
    ) -> bool:
        """Register the bot's slash commands with Telegram."""

        result = self.request(
            "setMyCommands",
            {"commands": commands or TELEGRAM_COMMANDS},
        )
        return result is True or result is None

    def get_updates(
        self,
        *,
        offset: int | None = None,
        timeout: int = 0,
        limit: int | None = None,
        allowed_updates: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"timeout": max(0, int(timeout))}
        if offset is not None:
            params["offset"] = int(offset)
        if limit is not None:
            params["limit"] = max(1, min(int(limit), 100))
        if allowed_updates:
            params["allowed_updates"] = allowed_updates
        updates = self.request(
            "getUpdates",
            params,
            timeout=self.timeout + max(0, int(timeout)),
        )
        if not isinstance(updates, list):
            return []
        return [item for item in updates if isinstance(item, dict)]

    def reply_to_message(
        self,
        message: dict[str, Any],
        text: str,
        *,
        parse_mode: str | None = None,
    ) -> dict[str, Any]:
        """Reply to a received Telegram message in the same chat."""

        if not isinstance(message, dict):
            raise TelegramError("message must be an object.")
        chat = message.get("chat") if isinstance(message.get("chat"), dict) else {}
        chat_id = chat.get("id")
        if chat_id is None:
            raise TelegramError("The message has no chat ID to reply to.")
        raw_id = message.get("message_id")
        reply_to = (
            raw_id
            if isinstance(raw_id, int) and not isinstance(raw_id, bool)
            else None
        )
        return self.send_message(
            chat_id=chat_id,
            text=text,
            parse_mode=parse_mode,
            reply_to_message_id=reply_to,
        )

    def send_message(
        self,
        *,
        chat_id: int | str,
        text: str,
        parse_mode: str | None = None,
        reply_to_message_id: int | None = None,
        disable_web_page_preview: bool | None = None,
        reply_markup: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if not str(chat_id).strip():
            raise TelegramError("chat_id is required.")
        if not text.strip():
            raise TelegramError("text is required.")
        if len(text) > MAX_MESSAGE_LENGTH:
            raise TelegramError(
                f"Telegram messages cannot be longer than {MAX_MESSAGE_LENGTH} characters."
            )
        params: dict[str, Any] = {"chat_id": chat_id, "text": text}
        if parse_mode:
            params["parse_mode"] = parse_mode
        if reply_to_message_id is not None:
            params["reply_to_message_id"] = reply_to_message_id
            params["allow_sending_without_reply"] = True
        if disable_web_page_preview is not None:
            params["disable_web_page_preview"] = disable_web_page_preview
        if reply_markup is not None:
            params["reply_markup"] = reply_markup
        message = self.request("sendMessage", params)
        if isinstance(message, dict):
            return message
        return {}

    def edit_message_text(
        self,
        *,
        chat_id: int | str,
        message_id: int | str,
        text: str,
        reply_markup: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "chat_id": chat_id,
            "message_id": message_id,
            "text": text,
        }
        if reply_markup is not None:
            params["reply_markup"] = reply_markup
        result = self.request("editMessageText", params)
        return result if isinstance(result, dict) else {}

    def answer_callback_query(
        self,
        callback_query_id: str,
        text: str | None = None,
    ) -> bool:
        params: dict[str, Any] = {"callback_query_id": callback_query_id}
        if text:
            params["text"] = text
        self.request("answerCallbackQuery", params)
        return True


def split_text(text: str, limit: int = MAX_MESSAGE_LENGTH) -> list[str]:
    """Split text into Telegram-sized chunks without dropping content."""

    size = max(1, limit)
    if len(text) <= size:
        return [text]
    chunks: list[str] = []
    remaining = text
    while len(remaining) > size:
        cut = remaining.rfind("\n", 0, size + 1)
        if cut <= 0:
            cut = remaining.rfind(" ", 0, size + 1)
        if cut <= 0:
            cut = size
        chunks.append(remaining[:cut].rstrip())
        remaining = remaining[cut:].lstrip()
    if remaining or not chunks:
        chunks.append(remaining)
    return chunks


def incoming_text(update: Any) -> str | None:
    """Return the human text of a Telegram message update, if it has one."""

    if not isinstance(update, dict):
        return None
    message = update.get("message")
    if not isinstance(message, dict):
        return None
    sender = message.get("from") if isinstance(message.get("from"), dict) else {}
    if sender.get("is_bot") is True:
        return None
    text = message.get("text")
    if not isinstance(text, str) or not text.strip():
        return None
    return text


def _digits(value: str) -> str:
    return "".join(character for character in value if character.isdigit())


def normalize_allowlist(value: Any) -> list[str]:
    """Normalize allowed Telegram user IDs and usernames into one clean list."""

    raw = split_allowlist(value)
    entries: list[str] = []
    seen: set[str] = set()
    for item in raw:
        entry = item.strip()
        if not entry:
            continue
        if entry.startswith("@"):
            entry = "@" + entry[1:].strip().lower()
            if entry == "@":
                continue
        elif "@" in entry:
            entry = entry.lower()
        elif entry.isdigit() or _digits(entry) == entry.lstrip("-"):
            digits = _digits(entry)
            if not digits:
                continue
            entry = digits
        else:
            entry = "@" + entry.casefold()
        if entry not in seen:
            seen.add(entry)
            entries.append(entry)
    return entries


def _sender_values(update: dict[str, Any]) -> list[str]:
    values: list[str] = []
    callback = update.get("callback_query")
    if isinstance(callback, dict):
        sender = callback.get("from")
        if isinstance(sender, dict):
            user_id = sender.get("id")
            if isinstance(user_id, int) and not isinstance(user_id, bool):
                values.append(str(user_id))
            username = sender.get("username")
            if isinstance(username, str) and username.strip():
                values.append("@" + username.strip().lower())
        message = callback.get("message")
    else:
        message = update.get("message")
    if not isinstance(message, dict):
        return values
    if not isinstance(callback, dict):
        sender = message.get("from")
        if isinstance(sender, dict):
            user_id = sender.get("id")
            if isinstance(user_id, int) and not isinstance(user_id, bool):
                values.append(str(user_id))
            username = sender.get("username")
            if isinstance(username, str) and username.strip():
                values.append("@" + username.strip().lower())
    chat = message.get("chat")
    if isinstance(chat, dict):
        chat_id = chat.get("id")
        if isinstance(chat_id, int) and not isinstance(chat_id, bool):
            values.append(str(chat_id))
    return values


def sender_is_allowed(update: Any, entries: Any) -> bool:
    """Return whether a Telegram update sender matches the allowed list."""

    allowed = normalize_allowlist(entries)
    if not allowed:
        return True
    if not isinstance(update, dict):
        return False
    values = _sender_values(update)
    lowered = {value.lower() for value in values}
    numbers = {_digits(value) for value in values if _digits(value)}
    for entry in allowed:
        if entry.startswith("@"):
            if entry.lower() in lowered:
                return True
            continue
        if entry in numbers:
            return True
    return False


EventHandler = Callable[[dict[str, Any]], Awaitable[None]]


class TelegramEventStream:
    """Receive Telegram updates by long polling and keep a saved offset."""

    def __init__(
        self,
        client: TelegramClient,
        on_event: EventHandler,
        *,
        cursor_path: Path | None = None,
        poll_timeout: int = 30,
    ) -> None:
        self.client = client
        self.on_event = on_event
        self._cursor_path = cursor_path
        self.poll_timeout = max(0, int(poll_timeout))

    @property
    def cursor_path(self) -> Path:
        if self._cursor_path is not None:
            return self._cursor_path
        override = os.environ.get("MEMO_TELEGRAM_CURSOR_FILE", "").strip()
        if override:
            return Path(override)
        token_hash = hashlib.sha256(self.client.token.encode("utf-8")).hexdigest()[:12]
        return Path.home() / ".memo" / f"telegram-cursor-{token_hash}.txt"

    def read_cursor(self) -> int:
        return CursorStore(self.cursor_path, logger=log).read()

    def save_cursor(self, offset: int) -> None:
        CursorStore(self.cursor_path, logger=log).save(offset)

    async def run(self) -> None:
        """Poll Telegram forever and process updates in order."""

        backoff = 1.0
        registered = False
        while True:
            try:
                if not registered:
                    await asyncio.to_thread(
                        self.client.set_my_commands, TELEGRAM_COMMANDS
                    )
                    registered = True
                await self._poll_once()
                backoff = 1.0
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - keep the channel alive.
                log.warning("Telegram update stream disconnected: %s", exc)
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 30.0)

    async def _poll_once(self) -> None:
        self.client._require_configured()
        offset = self.read_cursor()
        updates = await asyncio.to_thread(
            self.client.get_updates,
            offset=offset or None,
            timeout=self.poll_timeout,
            allowed_updates=["message", "callback_query"],
        )
        for update in updates:
            update_id = update.get("update_id")
            if not isinstance(update_id, int) or isinstance(update_id, bool):
                continue
            if offset and update_id < offset:
                continue
            await self.on_event(update)
            offset = update_id + 1
            self.save_cursor(offset)
        if not updates and self.poll_timeout == 0:
            await asyncio.sleep(1.0)
