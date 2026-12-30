"""Mirror Photon conversations into Memo's desktop chat history."""

from __future__ import annotations

import json
import logging
import os
import sqlite3
from pathlib import Path
from typing import Any

from utils.messages.shared import (
    ChatSyncBase,
    ConversationThreadStore,
    chat_database_path,
)

log = logging.getLogger("memo.photon")

_PLATFORM_LABELS = {
    "imessage": "iMessage",
    "sms": "SMS",
    "whatsapp": "WhatsApp",
    "telegram": "Telegram",
    "email": "Email",
}


def _thread_title(message: dict[str, Any]) -> str:
    platform = str(message.get("platform") or "").strip().lower()
    platform_label = _PLATFORM_LABELS.get(platform, platform.title() or "Photon")
    sent_by = message.get("sentBy") if isinstance(message.get("sentBy"), dict) else {}
    for key in ("displayName", "name", "handle", "username", "address"):
        value = sent_by.get(key)
        if isinstance(value, str) and value.strip():
            return f"{platform_label} · {value.strip()}"
    return f"Photon · {platform_label}"


def load_agent_groups() -> list[dict[str, Any]]:
    """Read desktop agent groups from the shared chat-history database."""

    path = chat_database_path()
    if not path.exists():
        return []
    connection: sqlite3.Connection | None = None
    try:
        connection = sqlite3.connect(path, timeout=5.0)
        connection.execute("PRAGMA busy_timeout = 5000")
        row = connection.execute(
            "SELECT value FROM chat_storage WHERE key = ?",
            ("memo.agent-groups.v1",),
        ).fetchone()
    except sqlite3.Error:
        return []
    finally:
        if connection is not None:
            connection.close()
    if not row or not isinstance(row[0], str):
        return []
    try:
        parsed = json.loads(row[0])
    except (TypeError, ValueError):
        return []
    if not isinstance(parsed, list):
        return []
    groups: list[dict[str, Any]] = []
    for item in parsed:
        if not isinstance(item, dict):
            continue
        group_id = item.get("id")
        name = item.get("name")
        members = item.get("memberIds")
        if not isinstance(group_id, str) or not group_id.strip():
            continue
        if not isinstance(name, str) or not name.strip():
            name = "Agent group"
        if not isinstance(members, list):
            members = []
        member_ids = [
            member for member in members if isinstance(member, str) and member
        ]
        if not member_ids:
            continue
        groups.append(
            {
                "id": group_id.strip(),
                "name": name.strip(),
                "memberIds": member_ids,
            }
        )
    return groups


def photon_threads_path() -> Path:
    override = os.environ.get("MEMO_PHOTON_THREADS_FILE", "").strip()
    if override:
        return Path(override).expanduser()
    return Path.home() / ".memo" / "photon-threads.json"


def photon_base_conversation_key(message: dict[str, Any]) -> str | None:
    space = message.get("space") if isinstance(message.get("space"), dict) else {}
    space_id = space.get("id")
    if not isinstance(space_id, str) or not space_id.strip():
        return None
    return space_id.strip()


def reset_photon_thread(message: dict[str, Any]) -> str:
    base_key = photon_base_conversation_key(message)
    if base_key is None:
        return ""
    return ConversationThreadStore(photon_threads_path()).reset(base_key)


class PhotonChatSync(ChatSyncBase):
    """Write Photon messages into the desktop's shared chat-history database."""

    platform = "Photon"
    remote_prefix = "photon"

    def conversation_key(self, message: dict[str, Any]) -> str | None:
        base_key = photon_base_conversation_key(message)
        if base_key is None:
            return None
        suffix = ConversationThreadStore(photon_threads_path()).suffix(base_key)
        return base_key + suffix

    def thread_title(self, message: dict[str, Any]) -> str:
        return _thread_title(message)

    def thread_custom(
        self, message: dict[str, Any], conversation_key: str
    ) -> dict[str, Any]:
        platform = str(message.get("platform") or "photon")
        return {
            "photon": True,
            "photonSpaceId": conversation_key,
            "platform": platform,
        }


__all__ = [
    "PhotonChatSync",
    "chat_database_path",
    "load_agent_groups",
    "reset_photon_thread",
]
