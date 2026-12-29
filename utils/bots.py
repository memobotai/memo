"""Shared bot settings and terminal bot selection.

Agents and bots are one concept: every agent record carries a ``bot``
configuration block, so a bot is simply an agent that can be invoked by
name or ``/<command>``.
"""

from __future__ import annotations

import json
import re
import shlex
from pathlib import Path
from typing import Any

BOT_TOOL_IDS = {"browser", "computer", "integrations"}
PERMISSION_MODES = {"full_access", "approve_for_me", "always_ask"}

DEFAULT_BOT_INSTRUCTIONS = (
    "Act as a persistent task bot. Track the current objective, report "
    "progress briefly, and finish with the next useful action."
)


def bot_store_path() -> Path:
    return Path.home() / ".memo" / "bots.json"


def bot_slug(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "bot"


def parse_bot_command(value: str) -> str | None:
    try:
        parts = shlex.split(value, posix=True)
    except ValueError:
        return None
    if len(parts) != 2 or parts[0].casefold() != "/bot":
        return None
    return parts[1].strip() or None


def default_bot_config(agent_name: str = "memo") -> dict[str, Any]:
    return {
        "command": bot_slug(agent_name),
        "instructions": DEFAULT_BOT_INSTRUCTIONS,
        "allowedTools": sorted(BOT_TOOL_IDS),
        "permissionMode": "always_ask",
        "allowedComposioTools": ["*"],
        "allowedComposioApps": ["*"],
        "allowedMcpServers": [],
        "model": "",
        "exposeApi": False,
        "photon": False,
    }


def normalize_bot_config(
    value: object, agent_name: str = "memo"
) -> dict[str, Any]:
    defaults = default_bot_config(agent_name)
    if not isinstance(value, dict):
        return defaults
    config = dict(defaults)
    command = value.get("command")
    if isinstance(command, str) and command.strip():
        config["command"] = bot_slug(command)
    instructions = value.get("instructions")
    if isinstance(instructions, str) and instructions.strip():
        config["instructions"] = instructions.strip()
    tools = value.get("allowedTools")
    if isinstance(tools, list):
        config["allowedTools"] = [
            tool for tool in tools if tool in BOT_TOOL_IDS
        ]
    mode = value.get("permissionMode")
    if mode in PERMISSION_MODES:
        config["permissionMode"] = mode
    for field in (
        "allowedComposioTools",
        "allowedComposioApps",
        "allowedMcpServers",
    ):
        items = value.get(field)
        if isinstance(items, list):
            config[field] = [
                item.strip() for item in items if isinstance(item, str) and item.strip()
            ]
    model = value.get("model")
    if isinstance(model, str):
        config["model"] = model.strip()
    expose = value.get("exposeApi")
    if isinstance(expose, bool):
        config["exposeApi"] = expose
    photon = value.get("photon")
    if isinstance(photon, bool):
        config["photon"] = photon
    return config


def agent_bot(agent: dict[str, Any]) -> dict[str, Any]:
    return normalize_bot_config(agent.get("bot"), str(agent.get("name") or "memo"))


def bot_matches(agent: dict[str, Any], name: str) -> bool:
    expected = name.strip().casefold()
    if not expected:
        return False
    if str(agent.get("name", "")).strip().casefold() == expected:
        return True
    return bot_slug(str(agent_bot(agent).get("command") or "")) == bot_slug(expected)


def find_bot_agent(name: str, agents: list[dict[str, Any]]) -> dict[str, Any] | None:
    return next((agent for agent in agents if bot_matches(agent, name)), None)


def bot_prompt(agent: dict[str, Any]) -> str:
    bot = agent_bot(agent)
    name = str(agent.get("name", "")).strip() or "bot"
    command = str(bot.get("command") or "bot").strip() or "bot"
    return "\n".join(
        part
        for part in (
            "Memo bot mode is enabled.",
            f"Your bot name is {name}.",
            f"Your command name is /{command}.",
            (
                "You are the Chief of Staff and lead the other bots. Use "
                "list_bots to see available workers and delegate_to_bot to "
                "assign tasks, then review and report their results."
                if agent.get("isChiefOfStaff") is True
                and agent.get("cli") in {"codex", "claude", "opencode"}
                else ""
            ),
            "Allowed tool groups: "
            + ", ".join(bot.get("allowedTools") or sorted(BOT_TOOL_IDS)),
            f"Permission mode: {bot.get('permissionMode', 'always_ask')}.",
            "Allowed Composio tools: "
            + ", ".join(bot.get("allowedComposioTools") or ["*"]),
            "Allowed Composio apps: "
            + ", ".join(bot.get("allowedComposioApps") or ["*"]),
            "Allowed MCP servers: "
            + ", ".join(bot.get("allowedMcpServers") or []),
            str(bot.get("instructions") or "").strip(),
        )
        if part
    )


def load_legacy_bots(path: Path | None = None) -> list[dict[str, Any]]:
    """Read the pre-merge ~/.memo/bots.json store (migration only)."""
    try:
        value = json.loads((path or bot_store_path()).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(value, list):
        return []
    return [
        {
            **bot,
            "allowedTools": [
                tool
                for tool in bot.get("allowedTools", sorted(BOT_TOOL_IDS))
                if isinstance(tool, str) and tool in BOT_TOOL_IDS
            ],
            "permissionMode": bot.get("permissionMode", "always_ask"),
            "allowedComposioTools": bot.get("allowedComposioTools", ["*"]),
            "allowedComposioApps": bot.get("allowedComposioApps", ["*"]),
            "allowedMcpServers": bot.get("allowedMcpServers", []),
        }
        for bot in value
        if isinstance(bot, dict)
        and isinstance(bot.get("name"), str)
        and bot["name"].strip()
        and isinstance(bot.get("instructions"), str)
        and isinstance(bot.get("enabled"), bool)
    ]
