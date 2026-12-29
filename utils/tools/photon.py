"""Photon (beta) messaging tools for Memo agents."""

from __future__ import annotations

import asyncio
from typing import Any

from utils.messages.photon import MAX_PAGE_SIZE, PhotonClient


class PhotonTool:
    """Send and read Photon messages from an agent turn."""

    names = frozenset({"photon_send_message", "photon_list_messages"})

    def __init__(self, client: PhotonClient | None = None) -> None:
        self.client = client or PhotonClient()

    @property
    def configured(self) -> bool:
        return self.client.configured

    @property
    def responses_definitions(self) -> list[dict[str, Any]]:
        return [
            {
                "type": "function",
                "name": "photon_send_message",
                "description": (
                    "Send a text message through Photon (iMessage, SMS, WhatsApp, "
                    "Telegram, or email). Pass the conversation spaceId and the "
                    "agent senderId from a received `photon_list_messages` result."
                ),
                "parameters": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "space_id": {
                            "type": "string",
                            "description": "Photon space ID of the conversation.",
                        },
                        "sender_id": {
                            "type": "string",
                            "description": "Photon agent user ID that sends the message.",
                        },
                        "text": {
                            "type": "string",
                            "description": "Message text to send.",
                        },
                        "format": {
                            "type": "string",
                            "enum": ["plain", "markdown", "xml"],
                            "description": "Text format. Defaults to plain.",
                        },
                        "parent_message_id": {
                            "type": "string",
                            "description": "Optional message ID to reply to.",
                        },
                    },
                    "required": ["space_id", "sender_id", "text"],
                },
            },
            {
                "type": "function",
                "name": "photon_list_messages",
                "description": (
                    "List recent Photon messages for the configured project, "
                    "newest first."
                ),
                "parameters": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "direction": {
                            "type": "string",
                            "enum": ["received", "sent"],
                            "description": "Optional direction filter.",
                        },
                        "page_size": {
                            "type": "integer",
                            "description": "Number of messages to return (1-200).",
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
        if name == "photon_send_message":
            format_value = arguments.get("format", "plain")
            if not isinstance(format_value, str):
                format_value = "plain"
            result = await asyncio.to_thread(
                self.client.send_message,
                space_id=self._string(arguments, "space_id", required=True) or "",
                sender_id=self._string(arguments, "sender_id", required=True) or "",
                text=self._string(arguments, "text", required=True) or "",
                format=format_value.strip() or "plain",
                parent_message_id=self._string(
                    arguments, "parent_message_id", required=False
                ),
            )
            return {"ok": True, "message": result}
        if name == "photon_list_messages":
            page_size = arguments.get("page_size")
            if isinstance(page_size, bool) or not isinstance(page_size, int):
                page_size = None
            result = await asyncio.to_thread(
                self.client.list_messages,
                direction=self._string(arguments, "direction", required=False),
                page_size=max(1, min(page_size, MAX_PAGE_SIZE)) if page_size else None,
            )
            return {"ok": True, "messages": result}
        raise ValueError(f"Unknown Photon tool: {name}")
