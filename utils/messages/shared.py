"""Shared building blocks for Memo messaging providers.

Use this module when adding a provider such as Discord, Slack, or Signal:

1. Subclass ``MessagingError`` for provider errors.
2. Subclass ``ChatSyncBase`` and implement its small hooks
   (``platform``, ``remote_prefix``, ``conversation_key``, ``thread_title``,
   ``thread_custom``, and optionally ``message_id`` / ``message_timestamp``).
3. Use ``CursorStore`` to keep a restart-safe update cursor or offset.
4. Use ``split_allowlist`` when parsing the provider's allowlist setting.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

log = logging.getLogger("memo.messaging")

_MESSAGE_TIME_KEYS = (
    "createdAt",
    "created_at",
    "timestamp",
    "sentAt",
    "receivedAt",
    "date",
)


class MessagingError(RuntimeError):
    """Raised when a messaging provider rejects or fails a request."""

    def __init__(
        self,
        message: str,
        *,
        status: int | None = None,
        code: Any = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code


def chat_database_path() -> Path:
    configured = os.environ.get("MEMO_CHAT_DATABASE", "").strip()
    if configured:
        return Path(configured).expanduser()
    return Path.home() / ".memo" / "chat-history.sqlite"


def iso_now() -> str:
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def iso_from(value: Any) -> str:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        seconds = value / 1000 if value > 1e11 else value
        try:
            return (
                datetime.fromtimestamp(seconds, tz=timezone.utc)
                .isoformat(timespec="milliseconds")
                .replace("+00:00", "Z")
            )
        except (OverflowError, OSError, ValueError):
            return iso_now()
    if isinstance(value, str) and value.strip():
        return value.strip()
    return iso_now()


def json_safe(value: Any) -> Any:
    try:
        return json.loads(json.dumps(value, default=str))
    except (TypeError, ValueError):
        return str(value)


def split_allowlist(value: Any) -> list[str]:
    """Split an allowlist value from text, JSON, or a collection into entries."""

    if isinstance(value, str):
        text = value.strip()
        if text.startswith("["):
            try:
                decoded = json.loads(text)
            except ValueError:
                decoded = None
            if isinstance(decoded, list):
                value = decoded
        if isinstance(value, str):
            raw = [
                part
                for line in value.splitlines()
                for part in line.replace(";", ",").split(",")
            ]
        else:
            raw = [str(item) for item in value]
    elif isinstance(value, (list, tuple, set)):
        raw = [str(item) for item in value]
    else:
        raw = []
    return [item.strip() for item in raw if item.strip()]


class CursorStore:
    """Read and write a provider update cursor or offset on disk."""

    def __init__(self, path: Path, *, logger: logging.Logger | None = None) -> None:
        self.path = path
        self.logger = logger or log

    def read(self) -> int:
        try:
            return int(self.path.read_text(encoding="utf-8").strip())
        except (OSError, ValueError):
            return 0

    def save(self, value: int) -> None:
        path = self.path
        temporary = path.with_suffix(f"{path.suffix}.tmp")
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            temporary.write_text(str(value), encoding="utf-8")
            temporary.replace(path)
        except OSError as exc:
            self.logger.warning("Could not save messaging cursor: %s", exc)


def _user_message(message_id: str, text: str, created_at: str) -> dict[str, Any]:
    return {
        "id": message_id,
        "role": "user",
        "content": [{"type": "text", "text": text}],
        "attachments": [],
        "createdAt": created_at,
        "metadata": {"custom": {}},
    }


def _assistant_metadata() -> dict[str, Any]:
    return {
        "unstable_state": None,
        "unstable_annotations": [],
        "unstable_data": [],
        "steps": [],
        "custom": {},
    }


def _assistant_message(
    message_id: str,
    text: str,
    created_at: str,
) -> dict[str, Any]:
    return {
        "id": message_id,
        "role": "assistant",
        "content": [{"type": "text", "text": text}],
        "status": {"type": "complete", "reason": "stop"},
        "createdAt": created_at,
        "metadata": _assistant_metadata(),
    }


def _assistant_turn_message(
    message_id: str,
    parts: list[dict[str, Any]],
    created_at: str,
    *,
    running: bool,
) -> dict[str, Any]:
    return {
        "id": message_id,
        "role": "assistant",
        "content": parts,
        "status": (
            {"type": "running"}
            if running
            else {"type": "complete", "reason": "stop"}
        ),
        "createdAt": created_at,
        "metadata": _assistant_metadata(),
    }


class ConversationThreadStore:
    """Keep a per-conversation thread ID so a chat can start new threads."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def _read(self) -> dict[str, str]:
        try:
            parsed = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        if not isinstance(parsed, dict):
            return {}
        return {
            key: value
            for key, value in parsed.items()
            if isinstance(key, str) and isinstance(value, str) and value
        }

    def suffix(self, base_key: str) -> str:
        thread_id = self._read().get(base_key)
        return f":thread-{thread_id}" if thread_id else ""

    def reset(self, base_key: str) -> str:
        thread_id = uuid.uuid4().hex[:12]
        values = self._read()
        values[base_key] = thread_id
        temporary = self.path.with_suffix(f"{self.path.suffix}.tmp")
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temporary.write_text(json.dumps(values), encoding="utf-8")
            temporary.replace(self.path)
        except OSError as exc:
            log.warning("Could not save conversation thread: %s", exc)
            return ""
        return thread_id


class ChatSyncBase:
    """Mirror provider conversations into Memo's desktop chat history."""

    platform: str = ""
    remote_prefix: str = ""

    def __init__(self, database_path: Path | None = None) -> None:
        self._database_path = database_path

    @property
    def database_path(self) -> Path:
        return self._database_path or chat_database_path()

    def conversation_key(self, message: dict[str, Any]) -> str | None:
        """Return the stable provider conversation ID for a message."""

        raise NotImplementedError

    def thread_title(self, message: dict[str, Any]) -> str:
        return f"{self.platform or self.remote_prefix.title()} · Chat"

    def thread_custom(
        self, message: dict[str, Any], conversation_key: str
    ) -> dict[str, Any]:
        return {self.remote_prefix.lower(): True}

    def generated_message_id(self) -> str:
        return f"{self.remote_prefix or 'message'}-{uuid.uuid4().hex}"

    def message_id(self, message: dict[str, Any]) -> str:
        raw_id = message.get("id")
        if isinstance(raw_id, str) and raw_id.strip():
            return f"{self.remote_prefix or 'message'}-{raw_id.strip()}"
        return self.generated_message_id()

    def message_timestamp(self, message: dict[str, Any]) -> str:
        for key in _MESSAGE_TIME_KEYS:
            value = message.get(key)
            if value is not None:
                return iso_from(value)
        return iso_now()

    def _connect(self) -> sqlite3.Connection:
        path = self.database_path
        path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(path, timeout=5.0)
        connection.execute("PRAGMA busy_timeout = 5000")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS chat_storage (
              key TEXT PRIMARY KEY,
              value TEXT NOT NULL,
              updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        return connection

    def _save_value(
        self, connection: sqlite3.Connection, key: str, value: str
    ) -> None:
        connection.execute(
            """
            INSERT INTO chat_storage (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
              value = excluded.value,
              updated_at = CURRENT_TIMESTAMP
            """,
            (key, value),
        )

    def _ensure_thread(
        self,
        connection: sqlite3.Connection,
        threads_key: str,
        remote_id: str,
        message: dict[str, Any],
        conversation_key: str,
    ) -> None:
        row = connection.execute(
            "SELECT value FROM chat_storage WHERE key = ?", (threads_key,)
        ).fetchone()
        try:
            threads = json.loads(row[0]) if row and row[0] else []
        except (TypeError, ValueError):
            threads = []
        if not isinstance(threads, list):
            threads = []
        threads = [item for item in threads if isinstance(item, dict)]
        thread = next(
            (item for item in threads if item.get("remoteId") == remote_id),
            None,
        )
        if thread is None:
            threads.insert(
                0,
                {
                    "remoteId": remote_id,
                    "status": "regular",
                    "title": self.thread_title(message),
                    "custom": self.thread_custom(message, conversation_key),
                },
            )
            self._save_value(connection, threads_key, json.dumps(threads))
        elif not thread.get("title"):
            thread["title"] = self.thread_title(message)
            self._save_value(connection, threads_key, json.dumps(threads))

    def _load_repo(
        self, connection: sqlite3.Connection, messages_key: str
    ) -> dict[str, Any]:
        row = connection.execute(
            "SELECT value FROM chat_storage WHERE key = ?", (messages_key,)
        ).fetchone()
        try:
            repo = json.loads(row[0]) if row and row[0] else {}
        except (TypeError, ValueError):
            repo = {}
        if not isinstance(repo, dict):
            repo = {}
        items = repo.get("messages")
        items = (
            [item for item in items if isinstance(item, dict)]
            if isinstance(items, list)
            else []
        )
        head_id = repo.get("headId")
        if not isinstance(head_id, str):
            head_id = None
        if head_id is None and items:
            last = items[-1].get("message")
            if isinstance(last, dict) and isinstance(last.get("id"), str):
                head_id = last["id"]
        return {"messages": items, "headId": head_id}

    def _space_keys(
        self, agent_id: str, message: dict[str, Any]
    ) -> tuple[str, str, str, str] | None:
        agent = agent_id.strip()
        if not agent:
            return None
        conversation_key = self.conversation_key(message)
        if conversation_key is None:
            return None
        remote_id = f"{self.remote_prefix}-{conversation_key}"
        if agent.startswith("agent.") or agent.startswith("group."):
            prefix = f"memo.{agent}"
        else:
            prefix = f"memo.agent.{agent}"
        return (
            remote_id,
            conversation_key,
            f"{prefix}threads",
            f"{prefix}messages:{remote_id}",
        )

    def _write_thread_and_message(
        self,
        *,
        agent_id: str,
        message: dict[str, Any],
        role: str,
        text: str,
        message_id: str,
        created_at: str,
    ) -> None:
        if not text.strip():
            return
        keys = self._space_keys(agent_id, message)
        if keys is None:
            return
        remote_id, conversation_key, threads_key, messages_key = keys
        connection = self._connect()
        try:
            connection.execute("BEGIN IMMEDIATE")
            self._ensure_thread(
                connection, threads_key, remote_id, message, conversation_key
            )
            repo = self._load_repo(connection, messages_key)
            items = repo["messages"]
            if any(
                isinstance(item.get("message"), dict)
                and item["message"].get("id") == message_id
                for item in items
            ):
                connection.execute("COMMIT")
                return
            entry = (
                _assistant_message(message_id, text, created_at)
                if role == "assistant"
                else _user_message(message_id, text, created_at)
            )
            items.append({"message": entry, "parentId": repo["headId"]})
            self._save_value(
                connection,
                messages_key,
                json.dumps({"messages": items, "headId": message_id}),
            )
            connection.execute("COMMIT")
        except (sqlite3.Error, TypeError, ValueError) as exc:
            try:
                connection.execute("ROLLBACK")
            except sqlite3.Error:
                pass
            log.warning("Could not sync chat to desktop history: %s", exc)
        finally:
            connection.close()

    def sync_incoming(
        self, agent_id: str, message: dict[str, Any], text: str
    ) -> None:
        """Record a message a person sent to the agent."""

        self._write_thread_and_message(
            agent_id=agent_id,
            message=message,
            role="user",
            text=text,
            message_id=self.message_id(message),
            created_at=self.message_timestamp(message),
        )

    def sync_outgoing(
        self,
        agent_id: str,
        message: dict[str, Any],
        text: str,
        provider_message: dict[str, Any] | None = None,
    ) -> None:
        """Record a message the agent sent back."""

        sent = provider_message if isinstance(provider_message, dict) else {}
        target = {**message, **sent} if sent else {}
        self._write_thread_and_message(
            agent_id=agent_id,
            message=message,
            role="assistant",
            text=text,
            message_id=(
                self.message_id(target) if target else self.generated_message_id()
            ),
            created_at=self.message_timestamp(sent) if sent else iso_now(),
        )

    def sync_assistant_turn(
        self,
        *,
        agent_id: str,
        message: dict[str, Any],
        turn_id: str,
        parts: list[dict[str, Any]],
        running: bool = True,
    ) -> None:
        """Create or update one structured assistant message for a turn."""

        keys = self._space_keys(agent_id, message)
        if keys is None:
            return
        remote_id, conversation_key, threads_key, messages_key = keys
        safe_parts = json_safe(parts)
        if not isinstance(safe_parts, list):
            safe_parts = []
        connection = self._connect()
        try:
            connection.execute("BEGIN IMMEDIATE")
            self._ensure_thread(
                connection, threads_key, remote_id, message, conversation_key
            )
            repo = self._load_repo(connection, messages_key)
            items = repo["messages"]
            existing = next(
                (
                    item
                    for item in items
                    if isinstance(item.get("message"), dict)
                    and item["message"].get("id") == turn_id
                ),
                None,
            )
            created_at = self.message_timestamp(message)
            if existing is not None:
                previous = existing["message"]
                if isinstance(previous.get("createdAt"), str):
                    created_at = previous["createdAt"]
                existing["message"] = _assistant_turn_message(
                    turn_id, safe_parts, created_at, running=running
                )
                head_id = turn_id if repo["headId"] == turn_id else repo["headId"]
            else:
                items.append(
                    {
                        "message": _assistant_turn_message(
                            turn_id, safe_parts, created_at, running=running
                        ),
                        "parentId": repo["headId"],
                    }
                )
                head_id = turn_id
            self._save_value(
                connection,
                messages_key,
                json.dumps({"messages": items, "headId": head_id}),
            )
            connection.execute("COMMIT")
        except (sqlite3.Error, TypeError, ValueError) as exc:
            try:
                connection.execute("ROLLBACK")
            except sqlite3.Error:
                pass
            log.warning("Could not sync chat turn to desktop history: %s", exc)
        finally:
            connection.close()
