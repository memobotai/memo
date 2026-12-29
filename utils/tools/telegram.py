"""Telegram messaging tools for Memo agents."""

from __future__ import annotations

import asyncio
from typing import Any

from utils.messages.telegram import MAX_MESSAGE_LENGTH, TelegramClient


class TelegramTool:
    """Send and read Telegram messages from an agent turn."""

    names = frozenset({"telegram_send_message", "telegram_get_updates"})

    def __init__(self, client: TelegramClient | None = None) -> None:
        self.client = client or TelegramClient()

    @property
    def configured(self) -> bool:
        return self.client.configured

    @property
    def responses_definitions(self) -> list[dict[str, Any]]:
        return [
            {
                "type": "function",
                "name": "telegram_send_message",
                "description": (
                    "Send a text message through Telegram. Pass the chat ID "
                    "from a received Telegram update."
                ),
                "parameters": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "chat_id": {
                            "type": "string",
                            "description": "Telegram chat ID.",
                        },
                        "text": {
                            "type": "string",
                            "description": (
                                "Message text to send (up to "
                                f"{MAX_MESSAGE_LENGTH} characters)."
                            ),
                        },
                        "parse_mode": {
                            "type": "string",
                            "enum": ["Markdown", "MarkdownV2", "HTML"],
                            "description": "Optional text format.",
                        },
                        "reply_to_message_id": {
                            "type": "integer",
                            "description": "Optional message ID to reply to.",
                        },
                    },
                    "required": ["chat_id", "text"],
                },
            },
            {
                "type": "function",
                "name": "telegram_get_updates",
                "description": (
                    "Read recent Telegram updates for the configured bot, "
                    "oldest first."
                ),
                "parameters": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "offset": {
                            "type": "integer",
                            "description": "Optional update ID offset.",
                        },
                        "limit": {
                            "type": "integer",
                            "description": "Number of updates to return (1-100).",
                        },
                    },
                    "required": [],
                },
            },
        ]

    def _string(self, arguments: dict[str, Any], name: str, *, required: bool) -> str | None:
        value = arguments.get(name)
        if value is None or (isinstance(value, str) and not value.strip()):
            if required:
                raise ValueError(f"{name} is required.")
            return None
        if not isinstance(value, str):
            raise ValueError(f"{name} must be a string.")
        return value.strip()

    async def execute(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        if name == "telegram_send_message":
            chat_id = self._string(arguments, "chat_id", required=True) or ""
            parse_mode = self._string(arguments, "parse_mode", required=False)
            reply_to = arguments.get("reply_to_message_id")
            if isinstance(reply_to, bool) or not isinstance(reply_to, int):
                reply_to = None
            result = await asyncio.to_thread(
                self.client.send_message,
                chat_id=chat_id,
                text=self._string(arguments, "text", required=True) or "",
                parse_mode=parse_mode,
                reply_to_message_id=reply_to,
            )
            return {"ok": True, "message": result}
        if name == "telegram_get_updates":
            offset = arguments.get("offset")
            if isinstance(offset, bool) or not isinstance(offset, int):
                offset = None
            limit = arguments.get("limit")
            if isinstance(limit, bool) or not isinstance(limit, int):
                limit = None
            updates = await asyncio.to_thread(
                self.client.get_updates,
                offset=offset,
                limit=limit,
            )
            return {"ok": True, "updates": updates}
        raise ValueError(f"Unknown Telegram tool: {name}")
