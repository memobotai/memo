"""Shared chat-history storage on the computer.

The desktop app stores assistant-ui thread data as JSON values in
``~/.memo/chat-history.sqlite`` (table ``chat_storage``). The phone reaches
the same rows through the gateway so both clients read and write one history.
"""

from __future__ import annotations

import os
import re
import shutil
import sqlite3
from pathlib import Path
from typing import Any

MAX_KEY_LENGTH = 512
MAX_VALUE_LENGTH = 50 * 1024 * 1024


def _find_project_root() -> Path | None:
    candidate = Path.cwd().resolve()
    while True:
        project_file = candidate / "pyproject.toml"
        try:
            content = project_file.read_text(encoding="utf-8")
        except OSError:
            content = ""
        if content and re.search(r'\bname\s*=\s*["\']memo["\']', content):
            return candidate
        parent = candidate.parent
        if parent == candidate:
            return None
        candidate = parent


def chat_database_path() -> Path:
    configured = os.environ.get("MEMO_CHAT_DATABASE", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()

    shared = Path.home() / ".memo" / "chat-history.sqlite"
    if not shared.exists():
        project_root = _find_project_root()
        legacy = project_root / "data.sqlite" if project_root else None
        if legacy and legacy.is_file():
            try:
                shared.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(legacy, shared)
            except OSError:
                pass
    return shared


def _connect() -> sqlite3.Connection:
    path = chat_database_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    database = sqlite3.connect(path, timeout=5)
    database.execute("PRAGMA busy_timeout = 5000")
    database.execute("PRAGMA journal_mode = DELETE")
    database.execute("PRAGMA synchronous = FULL")
    database.execute(
        """
        CREATE TABLE IF NOT EXISTS chat_storage (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    return database


def _validate_key(key: object) -> str:
    if (
        not isinstance(key, str)
        or not key
        or len(key) > MAX_KEY_LENGTH
    ):
        raise ValueError("Invalid chat-history key.")
    return key


def _validate_value(value: object) -> str:
    if not isinstance(value, str) or len(value) > MAX_VALUE_LENGTH:
        raise ValueError("Invalid chat-history value.")
    return value


def get_value(key: str) -> str | None:
    validate_key = _validate_key(key)
    database = _connect()
    try:
        row = database.execute(
            "SELECT value FROM chat_storage WHERE key = ?", (validate_key,)
        ).fetchone()
        return row[0] if row and isinstance(row[0], str) else None
    finally:
        database.close()


def set_value(key: str, value: str) -> dict[str, Any]:
    valid_key = _validate_key(key)
    valid_value = _validate_value(value)
    database = _connect()
    try:
        database.execute(
            """
            INSERT INTO chat_storage (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
              value = excluded.value,
              updated_at = CURRENT_TIMESTAMP
            """,
            (valid_key, valid_value),
        )
        database.commit()
        row = database.execute(
            "SELECT updated_at FROM chat_storage WHERE key = ?",
            (valid_key,),
        ).fetchone()
        return {
            "key": valid_key,
            "updated_at": row[0] if row else None,
        }
    finally:
        database.close()


def delete_value(key: str) -> None:
    valid_key = _validate_key(key)
    database = _connect()
    try:
        database.execute(
            "DELETE FROM chat_storage WHERE key = ?", (valid_key,)
        )
        database.commit()
    finally:
        database.close()


def list_values(prefix: str = "") -> list[dict[str, Any]]:
    if not isinstance(prefix, str) or len(prefix) > MAX_KEY_LENGTH:
        raise ValueError("Invalid chat-history prefix.")
    database = _connect()
    try:
        rows = database.execute(
            """
            SELECT key, updated_at, length(value)
            FROM chat_storage
            WHERE ? = '' OR substr(key, 1, length(?)) = ?
            ORDER BY updated_at DESC, key ASC
            """,
            (prefix, prefix, prefix),
        ).fetchall()
        return [
            {
                "key": key,
                "updated_at": updated_at,
                "size": size,
            }
            for key, updated_at, size in rows
        ]
    finally:
        database.close()


def delete_prefix(prefix: str) -> int:
    if not isinstance(prefix, str) or not prefix or len(prefix) > MAX_KEY_LENGTH:
        raise ValueError("Invalid chat-history prefix.")
    database = _connect()
    try:
        cursor = database.execute(
            "DELETE FROM chat_storage WHERE substr(key, 1, length(?)) = ?",
            (prefix, prefix),
        )
        database.commit()
        return cursor.rowcount if cursor.rowcount is not None else 0
    finally:
        database.close()
