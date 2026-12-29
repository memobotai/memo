"""Mirror Telegram conversations into Memo's desktop chat history."""

from __future__ import annotations

import logging
from typing import Any

from utils.messages.shared import ChatSyncBase, chat_database_path

log = logging.getLogger("memo.telegram")


def _thread_title(message: dict[str, Any]) -> str:
    chat = message.get("chat") if isinstance(message.get("chat"), dict) else {}
    for key in ("title", "username", "first_name", "last_name"):
        value = chat.get(key)
        if isinstance(value, str) and value.strip():
            if key == "username":
                return f"Telegram · @{value.strip()}"
            return f"Telegram · {value.strip()}"
    return "Telegram · Chat"


class TelegramChatSync(ChatSyncBase):
    """Write Telegram messages into the desktop's shared chat-history database."""

    platform = "Telegram"
    remote_prefix = "telegram"

    def conversation_key(self, message: dict[str, Any]) -> str | None:
        chat = message.get("chat") if isinstance(message.get("chat"), dict) else {}
        chat_id = chat.get("id")
        if chat_id is None:
            return None
        text = str(chat_id).strip()
        if not text:
            return None
        thread_id = message.get("message_thread_id")
        if isinstance(thread_id, int) and not isinstance(thread_id, bool):
            return f"{text}:{thread_id}"
        return text

    def thread_title(self, message: dict[str, Any]) -> str:
        return _thread_title(message)

    def thread_custom(
        self, message: dict[str, Any], conversation_key: str
    ) -> dict[str, Any]:
        return {"telegram": True, "telegramChatId": conversation_key}

    def message_id(self, message: dict[str, Any]) -> str:
        chat_key = self.conversation_key(message) or "unknown"
        raw_id = message.get("message_id")
        if isinstance(raw_id, int) and not isinstance(raw_id, bool):
            return f"telegram-{chat_key}-{raw_id}"
        if isinstance(raw_id, str) and raw_id.strip():
            return f"telegram-{chat_key}-{raw_id.strip()}"
        return f"telegram-{chat_key}-{self.generated_message_id()}"


__all__ = ["TelegramChatSync", "chat_database_path"]
