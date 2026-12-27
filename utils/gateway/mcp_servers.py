"""Persistent custom MCP server definitions owned by the Memo gateway.

Each server is either a local stdio command or a remote HTTP/SSE endpoint.
Agents allow servers by id through ``bot.allowedMcpServers``; the CLI runner
receives only the resolved, enabled definitions for the agent.
"""

from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from typing import Any

MCP_TRANSPORTS = {"stdio", "http", "sse"}
RESERVED_MCP_SERVER_IDS = {"memo"}


def mcp_server_slug(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "server"


def _string_map(value: object) -> dict[str, str]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("MCP server env and headers must be objects")
    result: dict[str, str] = {}
    for key, item in value.items():
        if not isinstance(key, str) or not key.strip():
            raise ValueError("MCP server env and header keys must be strings")
        if not isinstance(item, str):
            raise ValueError("MCP server env and header values must be strings")
        result[key.strip()] = item
    return result


class McpServerStore:
    def __init__(self, path: Path | None = None) -> None:
        self._path = path
        self._lock = threading.RLock()
        self._servers = self._load()

    def _load(self) -> list[dict[str, Any]]:
        if self._path is None or not self._path.exists():
            return []
        try:
            payload = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        if not isinstance(payload, list):
            return []
        servers: list[dict[str, Any]] = []
        for value in payload:
            try:
                servers.append(self.validate(value))
            except ValueError:
                continue
        return servers

    def _save(self) -> None:
        if self._path is None:
            return
        self._path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self._path.with_suffix(f"{self._path.suffix}.tmp")
        temporary.write_text(
            json.dumps(self._servers, indent=2), encoding="utf-8"
        )
        temporary.replace(self._path)

    @staticmethod
    def validate(value: object) -> dict[str, Any]:
        if not isinstance(value, dict):
            raise ValueError("MCP server must be an object")
        name = value.get("name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError("MCP server name must be a non-empty string")
        name = name.strip()
        raw_id = value.get("id")
        if raw_id is not None and (
            not isinstance(raw_id, str) or not raw_id.strip()
        ):
            raise ValueError("MCP server id must be a non-empty string")
        server_id = mcp_server_slug(
            raw_id if isinstance(raw_id, str) and raw_id.strip() else name
        )
        if server_id in RESERVED_MCP_SERVER_IDS:
            raise ValueError("MCP server id 'memo' is reserved")
        transport = value.get("transport", "stdio")
        if transport not in MCP_TRANSPORTS:
            raise ValueError("MCP server transport must be stdio, http, or sse")
        enabled = value.get("enabled", True)
        if not isinstance(enabled, bool):
            raise ValueError("MCP server enabled must be a boolean")
        result: dict[str, Any] = {
            "id": server_id,
            "name": name,
            "transport": transport,
            "enabled": enabled,
            "command": "",
            "args": [],
            "env": {},
            "url": "",
            "headers": {},
        }
        if transport == "stdio":
            command = value.get("command")
            if not isinstance(command, str) or not command.strip():
                raise ValueError(
                    "MCP stdio server command must be a non-empty string"
                )
            args = value.get("args", [])
            if not isinstance(args, list) or not all(
                isinstance(item, str) for item in args
            ):
                raise ValueError("MCP server args must be a list of strings")
            result.update(
                command=command.strip(),
                args=list(args),
                env=_string_map(value.get("env")),
            )
        else:
            url = value.get("url")
            if not isinstance(url, str) or not url.strip():
                raise ValueError("MCP server url must be a non-empty string")
            url = url.strip()
            if not url.startswith(("http://", "https://")):
                raise ValueError("MCP server url must start with http:// or https://")
            result.update(
                url=url,
                headers=_string_map(value.get("headers")),
            )
        return result

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(server) for server in self._servers]

    def create(self, value: object) -> dict[str, Any]:
        server = self.validate(value)
        with self._lock:
            existing = next(
                (
                    item
                    for item in self._servers
                    if item["id"] == server["id"]
                ),
                None,
            )
            if existing is not None:
                if existing == server:
                    return dict(existing)
                raise ValueError("An MCP server with this id already exists")
            self._servers.append(server)
            self._save()
        return dict(server)

    def update(self, server_id: str, value: object) -> dict[str, Any]:
        if not isinstance(value, dict):
            raise ValueError("MCP server update must be an object")
        with self._lock:
            existing = next(
                (item for item in self._servers if item["id"] == server_id),
                None,
            )
            if existing is None:
                raise KeyError(server_id)
            updated = self.validate({**existing, **value, "id": server_id})
            self._servers = [
                updated if item["id"] == server_id else item
                for item in self._servers
            ]
            self._save()
            return dict(updated)

    def delete(self, server_id: str) -> bool:
        with self._lock:
            remaining = [
                item for item in self._servers if item["id"] != server_id
            ]
            if len(remaining) == len(self._servers):
                return False
            self._servers = remaining
            self._save()
            return True

    def resolve(self, server_ids: object) -> list[dict[str, Any]]:
        """Return enabled server definitions matching the allowed ids."""
        if not isinstance(server_ids, list):
            return []
        wanted = {
            str(item).strip() for item in server_ids if isinstance(item, str)
        }
        if not wanted:
            return []
        with self._lock:
            return [
                dict(server)
                for server in self._servers
                if server["id"] in wanted and server["enabled"]
            ]
