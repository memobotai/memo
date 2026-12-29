"""Persistent agent profiles owned by the Memo gateway."""

from __future__ import annotations

import json
import threading
import uuid
from pathlib import Path
from typing import Any

from utils.bots import (
    bot_slug,
    bot_store_path,
    default_bot_config,
    load_legacy_bots,
    normalize_bot_config,
)

from .cli_backends import validate_agent_config

DEFAULT_AGENT: dict[str, Any] = {
    "id": "memo",
    "name": "Memo",
    "role": "General assistant",
    "instructions": (
        "You are Memo, a capable general assistant. Be concise, practical, "
        "and transparent."
    ),
    "cli": "codex",
    "model": "gpt-5.6-luna",
    "color": "var(--primary)",
    "composioEnabled": False,
    "composioUserId": "",
    "composioToolkits": [],
    "computerTarget": "host",
    "builtIn": True,
    "bot": default_bot_config("Memo"),
}

CHIEF_OF_STAFF_AGENT: dict[str, Any] = {
    "id": "chief-of-staff",
    "name": "Chief of Staff",
    "role": "Chief of Staff",
    "description": "Coordinates priorities, organizes plans, and keeps projects moving.",
    "instructions": (
        "Act as the user's Chief of Staff. Help prioritize goals, turn decisions "
        "into actionable plans, coordinate work using only available tools, and "
        "keep owners, deadlines, and blockers clear. Ask for missing details when "
        "they materially affect priorities. Never claim that work was completed "
        "or someone was contacted unless available tools confirm it."
    ),
    "style": "balanced",
    "soul": "Organized, discreet, proactive, and clear about uncertainty.",
    "cli": "codex",
    "model": "gpt-5.6-luna",
    "color": "var(--primary)",
    "isChiefOfStaff": True,
}


class AgentStore:
    def __init__(self, path: Path | None = None) -> None:
        self._path = path
        self._lock = threading.RLock()
        self._agents = self._load()
        self._migrate_legacy_bots()

    def _load(self) -> list[dict[str, Any]]:
        if self._path is None or not self._path.exists():
            return []
        try:
            payload = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        if not isinstance(payload, list):
            return []
        agents: list[dict[str, Any]] = []
        for value in payload:
            try:
                agents.append(self.validate(value, require_id=True))
            except ValueError:
                continue
        return agents

    def _save(self) -> None:
        if self._path is None:
            return
        self._path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self._path.with_suffix(f"{self._path.suffix}.tmp")
        temporary.write_text(json.dumps(self._agents, indent=2), encoding="utf-8")
        temporary.replace(self._path)

    def ensure_default_agents(self) -> None:
        """Seed gateway-provided profiles once without resurrecting deleted ones."""
        with self._lock:
            marker = (
                self._path.with_suffix(f"{self._path.suffix}.defaults-v1")
                if self._path is not None
                else None
            )
            if marker is None or not marker.exists():
                already_present = any(
                    agent["id"] == CHIEF_OF_STAFF_AGENT["id"]
                    or agent["name"].casefold()
                    == CHIEF_OF_STAFF_AGENT["name"].casefold()
                    for agent in self._agents
                )
                if not already_present:
                    self._agents.append(
                        self.validate(CHIEF_OF_STAFF_AGENT, require_id=True)
                    )
                    self._save()

            leadership_marker = (
                self._path.with_suffix(f"{self._path.suffix}.leadership-v1")
                if self._path is not None
                else None
            )
            if leadership_marker is None or not leadership_marker.exists():
                if not any(agent["isChiefOfStaff"] for agent in self._agents):
                    seeded_chief = next(
                        (
                            agent
                            for agent in self._agents
                            if agent["id"] == CHIEF_OF_STAFF_AGENT["id"]
                        ),
                        None,
                    )
                    if seeded_chief is not None:
                        seeded_chief["isChiefOfStaff"] = True
                        self._save()
                if leadership_marker is not None:
                    leadership_marker.parent.mkdir(parents=True, exist_ok=True)
                    temporary = leadership_marker.with_suffix(
                        f"{leadership_marker.suffix}.tmp"
                    )
                    temporary.write_text("1", encoding="utf-8")
                    temporary.replace(leadership_marker)

            if marker is not None and not marker.exists():
                marker.parent.mkdir(parents=True, exist_ok=True)
                temporary = marker.with_suffix(f"{marker.suffix}.tmp")
                temporary.write_text("1", encoding="utf-8")
                temporary.replace(marker)

    def _migrate_legacy_bots(self) -> None:
        """Fold ~/.memo/bots.json into agent records (one-time migration)."""
        if self._path is None:
            return
        legacy_path = bot_store_path()
        bots = load_legacy_bots(legacy_path)
        if not bots:
            return
        changed = False
        for entry in bots:
            name = str(entry.get("name") or "").strip()
            if not name:
                continue
            bot_config = normalize_bot_config(entry, name)
            bot_config["exposeApi"] = entry.get("enabled") is True
            if entry.get("model"):
                bot_config["model"] = str(entry["model"]).strip()
            agent_id = entry.get("agentId")
            agent = next(
                (
                    item
                    for item in self._agents
                    if (isinstance(agent_id, str) and item["id"] == agent_id)
                    or bot_slug(str(item.get("name") or ""))
                    == bot_slug(name)
                ),
                None,
            )
            if agent is None:
                model = bot_config["model"] or DEFAULT_AGENT["model"]
                try:
                    agent = self.validate(
                        {
                            "id": (
                                agent_id
                                if isinstance(agent_id, str) and agent_id.strip()
                                else str(uuid.uuid4())
                            ),
                            "name": name,
                            "role": name,
                            "instructions": str(entry.get("instructions") or ""),
                            "cli": "codex",
                            "model": model,
                            "color": "var(--primary)",
                            "bot": bot_config,
                        }
                    )
                except ValueError:
                    continue
                self._agents.append(agent)
            else:
                agent["bot"] = {**agent.get("bot", {}), **bot_config}
            changed = True
        if changed:
            self._save()
        try:
            legacy_path.replace(legacy_path.with_suffix(".json.migrated"))
        except OSError:
            pass

    @staticmethod
    def validate(value: object, *, require_id: bool = False) -> dict[str, Any]:
        if not isinstance(value, dict):
            raise ValueError("Agent must be an object")
        required = ("name", "role", "instructions", "color")
        result: dict[str, Any] = {}
        for field in required:
            item = value.get(field)
            if not isinstance(item, str) or not item.strip():
                raise ValueError(f"Agent {field} must be a non-empty string")
            result[field] = item.strip()
        backend, model = validate_agent_config(value)
        result.update(cli=backend.id, model=model)
        for field, default in (
            ("description", result["role"]),
            ("style", "balanced"),
            ("soul", result["instructions"]),
        ):
            item = value.get(field, default)
            if not isinstance(item, str) or not item.strip():
                raise ValueError(f"Agent {field} must be a non-empty string")
            result[field] = item.strip()
        composio_enabled = value.get("composioEnabled", False)
        if not isinstance(composio_enabled, bool):
            raise ValueError("Agent composioEnabled must be a boolean")
        composio_user_id = value.get("composioUserId", "")
        if not isinstance(composio_user_id, str):
            raise ValueError("Agent composioUserId must be a string")
        raw_toolkits = value.get("composioToolkits", [])
        if not isinstance(raw_toolkits, list) or not all(
            isinstance(item, str) and item.strip() for item in raw_toolkits
        ):
            raise ValueError("Agent composioToolkits must be a list of names")
        result.update(
            composioEnabled=composio_enabled,
            composioUserId=composio_user_id.strip(),
            composioToolkits=[item.strip().lower() for item in raw_toolkits],
        )
        computer_target = value.get("computerTarget", "host")
        if computer_target == "virtual":
            computer_target = "local_vm"
        if computer_target not in {
            "auto",
            "host",
            "local_vm",
            "vps",
            "browser",
        }:
            raise ValueError(
                "Agent computerTarget must be auto, host, local_vm, vps, or browser"
            )
        result["computerTarget"] = computer_target
        raw_avatar_url = value.get("avatarUrl")
        if raw_avatar_url is not None:
            if not isinstance(raw_avatar_url, str):
                raise ValueError("Agent avatarUrl must be a string")
            avatar_url = raw_avatar_url.strip()
            if avatar_url:
                if len(avatar_url) > 2_000_000:
                    raise ValueError("Agent avatarUrl is too large")
                if not avatar_url.startswith(
                    ("data:image/", "http://", "https://", "/")
                ):
                    raise ValueError(
                        "Agent avatarUrl must be an image data URL, URL, or path"
                    )
                result["avatarUrl"] = avatar_url
        built_in = value.get("builtIn", False)
        if not isinstance(built_in, bool):
            raise ValueError("Agent builtIn must be a boolean")
        result["builtIn"] = built_in
        is_chief_of_staff = value.get("isChiefOfStaff", False)
        if not isinstance(is_chief_of_staff, bool):
            raise ValueError("Agent isChiefOfStaff must be a boolean")
        result["isChiefOfStaff"] = is_chief_of_staff
        result["bot"] = normalize_bot_config(value.get("bot"), result["name"])
        agent_id = value.get("id")
        if agent_id is not None and (
            not isinstance(agent_id, str) or not agent_id.strip()
        ):
            raise ValueError("Agent id must be a non-empty string")
        if require_id and (not isinstance(agent_id, str) or not agent_id.strip()):
            raise ValueError("Agent id must be a non-empty string")
        result["id"] = (
            agent_id.strip() if isinstance(agent_id, str) else str(uuid.uuid4())
        )
        return result

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(agent) for agent in self._agents]

    def create(self, value: object) -> dict[str, Any]:
        agent = self.validate(value)
        with self._lock:
            if agent["id"] == DEFAULT_AGENT["id"]:
                raise ValueError("The reserved Memo profile cannot be created")
            existing = next(
                (item for item in self._agents if item["id"] == agent["id"]), None
            )
            if existing is not None:
                if existing == agent:
                    return dict(existing)
                raise ValueError("An agent with this id already exists")
            if agent["isChiefOfStaff"]:
                self._agents = [
                    {**item, "isChiefOfStaff": False}
                    for item in self._agents
                ]
            if agent["bot"].get("photon") is True:
                self._agents = [
                    {
                        **item,
                        "bot": {**item.get("bot", {}), "photon": False},
                    }
                    for item in self._agents
                ]
            self._agents.append(agent)
            self._save()
        return dict(agent)

    def delete(self, agent_id: str) -> bool:
        if agent_id == DEFAULT_AGENT["id"]:
            raise ValueError("The built-in Memo agent cannot be deleted")
        with self._lock:
            remaining = [agent for agent in self._agents if agent["id"] != agent_id]
            if len(remaining) == len(self._agents):
                return False
            self._agents = remaining
            self._save()
            return True

    def update(self, agent_id: str, value: object) -> dict[str, Any]:
        if not isinstance(value, dict):
            raise ValueError("Agent update must be an object")
        with self._lock:
            existing = next(
                (item for item in self._agents if item["id"] == agent_id), None
            )
            seeded = False
            if existing is None:
                if agent_id == DEFAULT_AGENT["id"]:
                    existing = dict(DEFAULT_AGENT)
                    seeded = True
                else:
                    raise KeyError(agent_id)
            updated = self.validate(
                {**existing, **value, "id": agent_id}, require_id=True
            )
            if updated["isChiefOfStaff"]:
                self._agents = [
                    {**item, "isChiefOfStaff": False}
                    if item["id"] != agent_id
                    else item
                    for item in self._agents
                ]
            if updated["bot"].get("photon") is True:
                self._agents = [
                    {
                        **item,
                        "bot": {**item.get("bot", {}), "photon": False},
                    }
                    if item["id"] != agent_id
                    else item
                    for item in self._agents
                ]
            if seeded:
                self._agents.append(updated)
            else:
                self._agents = [
                    updated if item["id"] == agent_id else item
                    for item in self._agents
                ]
            self._save()
            return dict(updated)
