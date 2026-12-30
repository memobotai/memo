"""Headless CLI runners for agent backends the gateway does not proxy directly.

When an agent's ``cli`` is a backend with a runner (currently ``opencode``),
requests are executed by spawning the CLI instead of the provider transport —
the same model ids the CLI itself reports are passed through verbatim.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import tempfile
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from utils.gateway.cli_backends import CLI_BACKENDS
from utils.gateway.sdk import SDKResponseStream
from utils.model_sdk import _responses_input_to_messages

RUNNER_BACKENDS = {
    "opencode",
    "hermes",
    "cursor",
    "devin",
    "copilot",
    "cline",
    "qwen",
    "kimi",
    "droid",
    "command-code",
    "kiro",
    "qoder",
    "omp",
    "minimax-code",
    "mistral-vibe",
    "gemini",
    "deepseek",
}

# Backends that also have a headless CLI runner used only when the preferred
# SDK/provider path fails (e.g. no API key for the provider prefix).
CLI_FALLBACK_BACKENDS = RUNNER_BACKENDS | {"claude", "codex", "antigravity", "grok-build"}

# CLI backends whose model ids are bare names served by a direct provider
# endpoint; the gateway prefixes them so ProviderTransport can route.
CLI_PROVIDER_PREFIXES = {"ollama": "ollama", "lmstudio": "lmstudio"}

# CLI backends with an official provider SDK path in the gateway; the bare
# model id is prefixed so ProviderTransport picks the right provider.
CLI_SDK_PREFIXES = {
    "claude": "anthropic",
    "antigravity": "google",
    "grok-build": "xai",
}

# Claude Code accepts aliases the Anthropic API does not; translate them for
# the SDK path. Anything else passes through untouched.
_CLAUDE_SDK_ALIASES = {
    "sonnet": "claude-sonnet-4-5",
    "opus": "claude-opus-4-1",
    "haiku": "claude-haiku-4-5",
}


def sdk_model_for_backend(backend_id: str, model: str) -> str:
    """Map a CLI backend's model id onto its provider-prefixed SDK id."""

    if backend_id == "claude":
        return _CLAUDE_SDK_ALIASES.get(model.strip().lower(), model)
    return model


DEFAULT_TIMEOUT_S = 300


def _workspace_slug(value: str) -> str:
    slug = "".join(
        char.lower() if char.isalnum() else "-" for char in value.strip()
    )
    while "--" in slug:
        slug = slug.replace("--", "-")
    return slug.strip("-") or "agent"


def agent_workspace(agent: dict[str, Any] | None) -> Path | None:
    """Per-agent scratch directory ``~/.memo/workspaces/<name>``.

    CLI backends run with this as their working directory so each agent's
    file work stays in its own folder. Returns None when no usable name is
    present or the directory cannot be created.
    """
    agent = agent if isinstance(agent, dict) else {}
    name = next(
        (
            value.strip()
            for value in (agent.get("name"), agent.get("id"), agent.get("cli"))
            if isinstance(value, str) and value.strip()
        ),
        "",
    )
    if not name:
        return None
    path = (
        Path.home()
        / ".memo"
        / "workspaces"
        / _workspace_slug(name)
    )
    try:
        path.mkdir(parents=True, exist_ok=True)
    except OSError:
        return None
    return path


def _backend(backend_id: str):
    for backend in CLI_BACKENDS:
        if backend.id == backend_id:
            return backend
    return None


def _prompt_text(payload: dict[str, Any]) -> str:
    messages = _responses_input_to_messages(
        payload.get("input"), payload.get("instructions")
    )
    parts: list[str] = []
    for message in messages:
        role = str(message.get("role") or "user")
        content = message.get("content")
        if isinstance(content, list):
            text = "\n".join(
                str(part.get("text", ""))
                for part in content
                if isinstance(part, dict)
            )
        else:
            text = str(content or "")
        if text.strip():
            parts.append(f"{role}: {text}")
    return "\n\n".join(parts)


def _thinking_mode(agent: dict[str, Any] | None) -> str | None:
    agent = agent if isinstance(agent, dict) else {}
    mode = agent.get("thinkingMode")
    return mode if mode in {"off", "low", "medium", "high"} else None


def _memo_tool_groups(agent: dict[str, Any] | None) -> list[str]:
    agent = agent if isinstance(agent, dict) else {}
    allowed = agent.get("allowedTools")
    if isinstance(allowed, list):
        groups = [str(item) for item in allowed]
    else:
        groups = ["browser", "computer", "integrations"]
    if agent.get("composioEnabled") is not True:
        groups = [item for item in groups if item != "integrations"]
    return groups


def _memo_env(agent: dict[str, Any] | None) -> dict[str, str]:
    """Environment scoping Memo's MCP tool server for any CLI backend."""
    env = dict(os.environ)
    groups = _memo_tool_groups(agent)
    env["MEMO_MCP_TOOLS"] = ",".join(groups)

    agent = agent if isinstance(agent, dict) else {}
    enabled = agent.get("composioEnabled") is True and "integrations" in groups
    user_id = agent.get("composioUserId")
    if not isinstance(user_id, str) or not user_id.strip():
        user_id = os.environ.get("MEMO_COMPOSIO_USER_ID", "")
    if enabled and isinstance(user_id, str) and user_id.strip():
        env["MEMO_MCP_COMPOSIO_USER"] = user_id.strip()
        toolkits = agent.get("composioToolkits")
        if isinstance(toolkits, list):
            env["MEMO_MCP_COMPOSIO_TOOLKITS"] = ",".join(
                str(item).strip().lower()
                for item in toolkits
                if str(item).strip()
            )
        allowed_tools = agent.get("allowedComposioTools")
        if isinstance(allowed_tools, list):
            env["MEMO_MCP_COMPOSIO_ALLOWED"] = ",".join(
                str(item).strip() for item in allowed_tools if str(item).strip()
            )
    else:
        env.pop("MEMO_MCP_COMPOSIO_USER", None)
        env.pop("MEMO_MCP_COMPOSIO_TOOLKITS", None)
        env.pop("MEMO_MCP_COMPOSIO_ALLOWED", None)
    if agent.get("isChiefOfStaff") is True:
        agent_id = agent.get("id")
        if isinstance(agent_id, str) and agent_id.strip():
            env["MEMO_MCP_CHIEF_AGENT_ID"] = agent_id.strip()
    env["MEMO_MCP_PERMISSION_MODE"] = str(
        agent.get("permissionMode") or "always_ask"
    )
    return env


def _memo_mcp_server() -> dict[str, Any]:
    command = _mcp_server_command()
    return {
        "command": command[0],
        "args": command[1:],
    }


def _read_json_object(path: Path) -> dict[str, Any]:
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _devin_permission_hook_command() -> str:
    script = (
        Path(__file__).resolve().parents[2]
        / "scripts"
        / "devin_permission_hook.py"
    )
    return f'"{sys.executable}" "{script}"'


def _write_devin_project_config(workspace: Path) -> None:
    """Expose Memo's MCP tools and approval hook to Devin."""
    devin_dir = workspace / ".devin"
    mcp_path = devin_dir / "mcp_config.json"
    mcp_config = _read_json_object(mcp_path)
    servers = mcp_config.get("mcpServers")
    if not isinstance(servers, dict):
        servers = {}
    server = _memo_mcp_server()
    servers["memo"] = {
        "command": server["command"],
        "args": server["args"],
        "transport": "stdio",
    }
    mcp_config["mcpServers"] = servers

    config_path = devin_dir / "config.json"
    project_config = _read_json_object(config_path)
    permissions = project_config.get("permissions")
    if not isinstance(permissions, dict):
        permissions = {}
    allow = permissions.get("allow")
    if not isinstance(allow, list):
        allow = []
    if "mcp__memo__*" not in allow:
        allow.append("mcp__memo__*")
    permissions["allow"] = allow
    project_config["permissions"] = permissions

    hooks_path = devin_dir / "hooks.v1.json"
    hooks = _read_json_object(hooks_path)
    entries = hooks.get("PermissionRequest")
    if not isinstance(entries, list):
        entries = []
    kept: list[dict[str, Any]] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        raw_hooks = entry.get("hooks")
        if isinstance(raw_hooks, list):
            remaining = [
                hook
                for hook in raw_hooks
                if not (
                    isinstance(hook, dict)
                    and "devin_permission_hook.py"
                    in str(hook.get("command", ""))
                )
            ]
            if not remaining:
                continue
            entry = {**entry, "hooks": remaining}
        kept.append(entry)
    kept.append(
        {
            "matcher": "",
            "hooks": [
                {
                    "type": "command",
                    "command": _devin_permission_hook_command(),
                    "timeout": 150,
                }
            ],
        }
    )
    hooks["PermissionRequest"] = kept

    try:
        devin_dir.mkdir(parents=True, exist_ok=True)
        mcp_path.write_text(
            json.dumps(mcp_config, indent=2) + "\n", encoding="utf-8"
        )
        config_path.write_text(
            json.dumps(project_config, indent=2) + "\n", encoding="utf-8"
        )
        hooks_path.write_text(
            json.dumps(hooks, indent=2) + "\n", encoding="utf-8"
        )
    except OSError:
        logging.getLogger("memo.cli").warning(
            "Could not write Devin MCP project config for %s.", workspace,
            exc_info=True,
        )


def _mcp_config_id(value: object, fallback: str) -> str:
    slug = "".join(
        char.lower() if char.isalnum() else "-" for char in str(value or "")
    )
    while "--" in slug:
        slug = slug.replace("--", "-")
    slug = slug.strip("-") or fallback
    return slug


def _custom_mcp_servers(agent: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Normalize resolved custom MCP server definitions from the gateway."""
    agent = agent if isinstance(agent, dict) else {}
    servers = agent.get("mcpServers")
    if not isinstance(servers, list):
        return []
    normalized: list[dict[str, Any]] = []
    for index, item in enumerate(servers):
        if not isinstance(item, dict):
            continue
        server_id = _mcp_config_id(item.get("id") or item.get("name"), f"server-{index}")
        if server_id == "memo":
            continue
        transport = item.get("transport")
        if transport not in {"stdio", "http", "sse"}:
            continue
        if transport == "stdio":
            command = item.get("command")
            if not isinstance(command, str) or not command.strip():
                continue
            raw_args = item.get("args")
            args = (
                [arg for arg in raw_args if isinstance(arg, str)]
                if isinstance(raw_args, list)
                else []
            )
            raw_env = item.get("env")
            env = (
                {
                    str(key): value
                    for key, value in raw_env.items()
                    if isinstance(key, str) and isinstance(value, str)
                }
                if isinstance(raw_env, dict)
                else {}
            )
            normalized.append(
                {
                    "id": server_id,
                    "transport": "stdio",
                    "command": command.strip(),
                    "args": args,
                    "env": env,
                }
            )
        else:
            url = item.get("url")
            if not isinstance(url, str) or not url.strip():
                continue
            raw_headers = item.get("headers")
            headers = (
                {
                    str(key): value
                    for key, value in raw_headers.items()
                    if isinstance(key, str) and isinstance(value, str)
                }
                if isinstance(raw_headers, dict)
                else {}
            )
            normalized.append(
                {
                    "id": server_id,
                    "transport": transport,
                    "url": url.strip(),
                    "headers": headers,
                }
            )
    return normalized


def _claude_mcp_config(agent: dict[str, Any] | None) -> dict[str, Any]:
    servers: dict[str, Any] = {"memo": _memo_mcp_server()}
    for server in _custom_mcp_servers(agent):
        if server["transport"] == "stdio":
            servers[server["id"]] = {
                "type": "stdio",
                "command": server["command"],
                "args": server["args"],
                "env": server["env"],
            }
        else:
            servers[server["id"]] = {
                "type": server["transport"],
                "url": server["url"],
                "headers": server["headers"],
            }
    return {"mcpServers": servers}


def _toml_inline_table(values: dict[str, str]) -> str:
    pairs = ", ".join(
        f"{json.dumps(key)} = {json.dumps(value)}"
        for key, value in values.items()
    )
    return f"{{ {pairs} }}" if pairs else "{}"


def _opencode_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    # `--standalone` starts a private server so this run sees the MCP config
    # and request environment instead of reusing the user's background server.
    args = ["run", "--standalone", "--auto", "--format", "json"]
    if model:
        args += ["--model", model]
    args.append(prompt)
    return args


def _hermes_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    # `chat --format stream-json` emits JSONL: text deltas, tool events, and a
    # terminal `result` envelope. "default" means the CLI's configured model.
    args = ["chat", "-q", prompt, "--oneshot", "--format", "stream-json"]
    if model and model != "default":
        args += ["--model", model]
    return args


_CLAUDE_PERMISSION_MODES = {
    "full_access": "bypassPermissions",
    "approve_for_me": "acceptEdits",
    "always_ask": "default",
}


def _claude_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    # `claude -p --output-format stream-json` emits JSONL: stream_event text
    # deltas (with --include-partial-messages), assistant messages, and a
    # terminal `result` envelope.
    args = [
        "-p",
        prompt,
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
    ]
    if model and model != "default":
        args += ["--model", model]
    agent = agent if isinstance(agent, dict) else {}
    mode = _CLAUDE_PERMISSION_MODES.get(
        str(agent.get("permissionMode") or "always_ask"), "default"
    )
    if mode != "default":
        args += ["--permission-mode", mode]
    args += [
        "--mcp-config",
        json.dumps(_claude_mcp_config(agent)),
    ]
    return args


def _codex_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    # `codex exec --json` emits JSONL item/turn events; agent_message items
    # carry the reply text and turn.completed carries token usage.
    args = ["exec", "--json", "--skip-git-repo-check", "--ephemeral"]
    if model and model != "default":
        args += ["--model", model]
    agent = agent if isinstance(agent, dict) else {}
    permission = str(agent.get("permissionMode") or "always_ask")
    if permission == "full_access":
        args.append("--dangerously-bypass-approvals-and-sandbox")
    elif permission == "approve_for_me":
        args.append("--approve-for-me")
    else:
        args += ["--sandbox", "read-only"]
    server = _memo_mcp_server()
    # `-c` overrides accept TOML values; JSON strings/arrays are valid TOML.
    args += [
        "-c",
        f"mcp_servers.memo.command={json.dumps(server['command'])}",
        "-c",
        f"mcp_servers.memo.args={json.dumps(server['args'])}",
    ]
    for custom in _custom_mcp_servers(agent):
        prefix = f"mcp_servers.{custom['id']}"
        if custom["transport"] == "stdio":
            args += [
                "-c",
                f"{prefix}.command={json.dumps(custom['command'])}",
                "-c",
                f"{prefix}.args={json.dumps(custom['args'])}",
            ]
            if custom["env"]:
                args += [
                    "-c",
                    f"{prefix}.env={_toml_inline_table(custom['env'])}",
                ]
        else:
            args += [
                "-c",
                f"{prefix}.url={json.dumps(custom['url'])}",
            ]
            if custom["headers"]:
                args += [
                    "-c",
                    f"{prefix}.http_headers={_toml_inline_table(custom['headers'])}",
                ]
    thinking = _thinking_mode(agent)
    if thinking in {"low", "medium", "high"}:
        args += ["--effort", thinking]
    args.append(prompt)
    return args


_AGY_PERMISSION_ARGS = {
    "full_access": ["--dangerously-skip-permissions"],
    # `auto` mode approves workspace edits and safe commands; risky actions
    # are still soft-denied in headless mode.
    "approve_for_me": ["--mode", "auto"],
    "always_ask": [],
}


def _agy_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    # `agy -p --output-format stream-json` emits NDJSON: an init event,
    # step_update events (agent_response steps carry text_delta), and a
    # terminal result envelope with status/response/usage.
    args = ["-p", prompt, "--output-format", "stream-json"]
    if model and model != "default":
        args += ["--model", model]
    agent = agent if isinstance(agent, dict) else {}
    args += _AGY_PERMISSION_ARGS.get(
        str(agent.get("permissionMode") or "always_ask"), []
    )
    return args


_CURSOR_PERMISSION_ARGS = {
    "full_access": ["--force"],
    "approve_for_me": ["--force"],
    "always_ask": [],
}


def _cursor_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    # `cursor-agent -p` prints the reply to stdout; --force lets it apply
    # file changes without prompting (there is no interactive prompt headless).
    args = ["-p", prompt]
    if model and model not in {"default", "auto"}:
        args += ["--model", model]
    agent = agent if isinstance(agent, dict) else {}
    args += _CURSOR_PERMISSION_ARGS.get(
        str(agent.get("permissionMode") or "always_ask"), []
    )
    return args


_GROK_PERMISSION_ARGS = {
    "full_access": ["--always-approve"],
    "approve_for_me": [],
    "always_ask": [],
}


def _grok_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    # `grok -p` prints the reply to stdout; --no-auto-update keeps CI-style
    # runs from phoning home for update checks.
    args = ["-p", prompt, "--no-auto-update"]
    if model and model != "default":
        args += ["--model", model]
    agent = agent if isinstance(agent, dict) else {}
    args += _GROK_PERMISSION_ARGS.get(
        str(agent.get("permissionMode") or "always_ask"), []
    )
    return args


_DEVIN_PERMISSION_ARGS = {
    "full_access": ["--permission-mode", "dangerous"],
    "approve_for_me": ["--permission-mode", "accept-edits"],
    "always_ask": ["--permission-mode", "normal"],
}


def _devin_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    # `devin -p` prints the reply to stdout and exits; --permission-mode
    # picks how much the agent may do without asking. Print mode cannot show
    # the workspace trust prompt, so skip the trust check for Memo's
    # per-agent scratch workspaces.
    args = ["-p", prompt, "--respect-workspace-trust", "false"]
    if model and model != "default":
        args += ["--model", model]
    agent = agent if isinstance(agent, dict) else {}
    args += _DEVIN_PERMISSION_ARGS.get(
        str(agent.get("permissionMode") or "always_ask"), []
    )
    return args


def _permission_mode(agent: dict[str, Any] | None) -> str:
    agent = agent if isinstance(agent, dict) else {}
    return str(agent.get("permissionMode") or "always_ask")


def _with_model(args: list[str], model: str | None, flag: str) -> list[str]:
    if model and model not in {"default", "agent-default"}:
        args += [flag, model]
    return args


def _copilot_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    # `copilot -p` prints the reply and exits. `--output-format text` keeps
    # the response plain; `--no-color` strips ANSI decorations.
    args = ["-p", prompt, "--output-format", "text", "--no-color"]
    _with_model(args, model, "--model")
    mode = _permission_mode(agent)
    if mode == "full_access":
        args.append("--allow-all")
    elif mode == "approve_for_me":
        args.append("--allow-all-tools")
    return args


def _cline_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    # Cline's one-turn print mode approves tools for the turn on its own.
    args: list[str] = []
    _with_model(args, model, "-m")
    args.append(prompt)
    return args


def _qwen_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    args = ["-p", prompt, "--output-format", "text"]
    _with_model(args, model, "--model")
    mode = _permission_mode(agent)
    if mode == "full_access":
        args.append("--yolo")
    elif mode == "approve_for_me":
        args += ["--approval-mode", "auto-edit"]
    return args


def _kimi_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    # `kimi -p` prints the reply and auto-approves its own tools.
    args = ["-p", prompt, "--output-format", "text"]
    _with_model(args, model, "-m")
    return args


_DROID_PERMISSION_ARGS = {
    "full_access": ["--skip-permissions-unsafe"],
    "approve_for_me": ["--auto", "high"],
}


def _droid_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    args = ["exec", prompt, "--output-format", "text"]
    _with_model(args, model, "-m")
    args += _DROID_PERMISSION_ARGS.get(_permission_mode(agent), [])
    return args


def _command_code_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    args = ["-p", prompt, "--output-format", "text"]
    _with_model(args, model, "-m")
    if _permission_mode(agent) == "full_access":
        args.append("--yolo")
    return args


def _kiro_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    # Kiro's non-interactive chat prints plain text; --v3 picks the current
    # agent engine.
    args = ["chat", "--no-interactive", prompt, "--v3"]
    _with_model(args, model, "--model")
    if _permission_mode(agent) == "full_access":
        args.append("--trust-all-tools")
    return args


def _qoder_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    args = ["-p", prompt, "--output-format", "text"]
    _with_model(args, model, "-m")
    if _permission_mode(agent) == "full_access":
        args.append("--yolo")
    return args


def _omp_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    # OMP print mode defaults to yolo and prints the reply.
    args = ["-p", prompt]
    _with_model(args, model, "--model")
    return args


_MINIMAX_PERMISSION_ARGS = {
    "full_access": ["--permission", "full"],
    "approve_for_me": ["--permission", "smart"],
    "always_ask": ["--permission", "off"],
}


def _minimax_code_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    args = ["exec", prompt, "--output-format", "text"]
    _with_model(args, model, "--model")
    args += _MINIMAX_PERMISSION_ARGS.get(_permission_mode(agent), [])
    return args


def _mistral_vibe_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    args = ["-p", prompt, "--output", "text"]
    _with_model(args, model, "--model")
    if _permission_mode(agent) in {"full_access", "approve_for_me"}:
        args.append("--auto-approve")
    return args


def _gemini_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    args = ["-p", prompt, "--output-format", "text"]
    _with_model(args, model, "-m")
    mode = _permission_mode(agent)
    if mode == "full_access":
        args.append("--yolo")
    elif mode == "approve_for_me":
        args += ["--approval-mode", "auto_edit"]
    return args


def _deepseek_args(
    model: str | None, prompt: str, agent: dict[str, Any] | None
) -> list[str]:
    # DeepSeek Harness's headless profile picks its model from the provider
    # credentials; it has no --model flag in headless mode.
    args = ["--profile", "headless", prompt]
    if _permission_mode(agent) == "full_access":
        args += ["--approval-policy", "never"]
    return args


_COMMANDS = {
    "opencode": _opencode_args,
    "hermes": _hermes_args,
    "claude": _claude_args,
    "codex": _codex_args,
    "antigravity": _agy_args,
    "cursor": _cursor_args,
    "grok-build": _grok_args,
    "devin": _devin_args,
    "copilot": _copilot_args,
    "cline": _cline_args,
    "qwen": _qwen_args,
    "kimi": _kimi_args,
    "droid": _droid_args,
    "command-code": _command_code_args,
    "kiro": _kiro_args,
    "qoder": _qoder_args,
    "omp": _omp_args,
    "minimax-code": _minimax_code_args,
    "mistral-vibe": _mistral_vibe_args,
    "gemini": _gemini_args,
    "deepseek": _deepseek_args,
}

# Backends whose headless mode prints plain text rather than JSONL events.
_PLAIN_BACKENDS = {
    "cursor",
    "grok-build",
    "devin",
    "copilot",
    "cline",
    "qwen",
    "kimi",
    "droid",
    "command-code",
    "kiro",
    "qoder",
    "omp",
    "minimax-code",
    "mistral-vibe",
    "gemini",
    "deepseek",
}

# Backends that receive Memo's tools through the local MCP server.
_MCP_BACKENDS = {"opencode", "claude", "codex", "devin"}

# Active chat streams that can show a computer-control approval prompt.
# Keyed by the request id passed to the CLI and its MCP tool server.
_PERMISSION_CHANNELS: dict[str, asyncio.Queue[dict[str, Any]]] = {}
# Chat streams whose approval prompt was allowed for the rest of the turn.
_PERMISSION_GRANTS: set[str] = set()


def register_permission_channel(
    request_id: str,
) -> asyncio.Queue[dict[str, Any]]:
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    _PERMISSION_CHANNELS[request_id] = queue
    _PERMISSION_GRANTS.discard(request_id)
    return queue


def has_permission_channel(request_id: str) -> bool:
    return request_id in _PERMISSION_CHANNELS


def has_permission_grant(request_id: str) -> bool:
    return request_id in _PERMISSION_GRANTS


def grant_permission(request_id: str) -> None:
    if request_id in _PERMISSION_CHANNELS:
        _PERMISSION_GRANTS.add(request_id)


def clear_permission_channel(request_id: str) -> None:
    _PERMISSION_CHANNELS.pop(request_id, None)
    _PERMISSION_GRANTS.discard(request_id)


def publish_permission_event(request_id: str, event: dict[str, Any]) -> bool:
    queue = _PERMISSION_CHANNELS.get(request_id)
    if queue is None:
        return False
    queue.put_nowait(event)
    return True


async def _read_stderr(proc: asyncio.subprocess.Process) -> str:
    if proc.stderr is None:
        return ""
    data = await proc.stderr.read()
    return data.decode("utf-8", "replace")


def _mcp_server_command() -> list[str]:
    script = Path(__file__).resolve().parent.parent / "mcp_server.py"
    return [sys.executable, str(script)]


def _cli_env(backend_id: str, agent: dict[str, Any] | None) -> dict[str, str]:
    """Environment for a CLI backend, including Memo's MCP tool scoping."""
    env = _memo_env(agent)
    if backend_id == "claude":
        budget = {"low": "2048", "medium": "8192", "high": "16384"}.get(
            _thinking_mode(agent) or ""
        )
        if budget:
            env["MAX_THINKING_TOKENS"] = budget
    if backend_id != "opencode":
        return env

    servers: dict[str, Any] = {
        "memo": {
            "type": "local",
            "command": _mcp_server_command(),
            "enabled": True,
        }
    }
    for server in _custom_mcp_servers(agent):
        if server["transport"] == "stdio":
            servers[server["id"]] = {
                "type": "local",
                "command": [server["command"], *server["args"]],
                "environment": server["env"],
                "enabled": True,
            }
        else:
            servers[server["id"]] = {
                "type": "remote",
                "url": server["url"],
                "headers": server["headers"],
                "enabled": True,
            }
    config = {"mcp": {"servers": servers}}
    env["OPENCODE_CONFIG_CONTENT"] = json.dumps(config)
    return env


# Prepended to CLI prompts so the agent reaches for Memo's tools first.
MEMO_TOOLS_NOTE = (
    "Memo tools are available through the connected 'memo' MCP server "
    "(browse_web controls the browser shown in Memo's browser tab, one "
    'command per call: pass args like ["open", "https://example.com"], then '
    '["snapshot", "-i"] to list refs, then ["click", "@e2"] or '
    '["fill", "@e3", "text"]; ["read"] returns page text; plan the steps yourself; '
    "inspect_computer_screen and "
    "control_computer for screen and input control, "
    "composio_execute/composio_search_tools for connected apps; list_bots "
    "and delegate_to_bot for the Chief of Staff). For any request to look at "
    "or control the computer, call Memo's inspect_computer_screen and "
    "control_computer tools: they show the Memo approval prompt "
    "automatically. Do not use shell commands or other computer-control "
    "tools for desktop control. Prefer these Memo tools over the CLI's "
    "built-in tools whenever both can do the job.\n\n"
)


class CLISDK:
    """Drop-in replacement for ModelSDK that runs the agent's CLI."""

    def __init__(
        self,
        backend_id: str,
        model: str | None = None,
        agent: dict[str, Any] | None = None,
        *,
        interactive_permissions: bool = False,
    ):
        self.backend_id = backend_id
        self.model = model
        self.agent = agent
        self.interactive_permissions = interactive_permissions

    async def _permission_stream(
        self,
        events: AsyncIterator[dict[str, Any]],
        channel_id: str | None,
        queue: asyncio.Queue[dict[str, Any]] | None,
    ) -> AsyncIterator[dict[str, Any]]:
        """Yield CLI output and pending computer approval events together."""
        iterator = events.__aiter__()
        next_event: asyncio.Task[dict[str, Any]] | None = None
        next_permission: asyncio.Task[dict[str, Any]] | None = None
        try:
            next_event = asyncio.create_task(iterator.__anext__())
            if queue is not None:
                next_permission = asyncio.create_task(queue.get())
            while True:
                waiting = {
                    task
                    for task in (next_event, next_permission)
                    if task is not None
                }
                done, _ = await asyncio.wait(
                    waiting, return_when=asyncio.FIRST_COMPLETED
                )
                if next_permission is not None and next_permission in done:
                    yield next_permission.result()
                    next_permission = asyncio.create_task(queue.get())  # type: ignore[union-attr]
                if next_event is not None and next_event in done:
                    try:
                        event = next_event.result()
                    except StopAsyncIteration:
                        return
                    yield event
                    next_event = asyncio.create_task(iterator.__anext__())
        finally:
            pending_tasks = [
                task
                for task in (next_event, next_permission)
                if task is not None
            ]
            for task in pending_tasks:
                task.cancel()
            if pending_tasks:
                await asyncio.gather(*pending_tasks, return_exceptions=True)
            close = getattr(iterator, "aclose", None)
            if close is not None:
                await close()
            if channel_id is not None:
                clear_permission_channel(channel_id)

    async def responses(self, payload: dict[str, Any]) -> SDKResponseStream:
        backend = _backend(self.backend_id)
        if backend is None:
            raise RuntimeError(f"Unknown CLI backend: {self.backend_id}")
        executable = backend.resolved_executable
        if executable is None:
            raise RuntimeError(
                f"{backend.label} is not installed. "
                f"{backend.install_command_for_platform()}"
            )
        build = _COMMANDS.get(self.backend_id)
        if build is None:
            raise RuntimeError(f"No headless runner for {backend.label}.")

        prompt = _prompt_text(payload)
        if not prompt.strip():
            raise RuntimeError("Empty prompt for CLI backend.")
        if self.backend_id in _MCP_BACKENDS and (
            _memo_tool_groups(self.agent)
            or bool(self.agent and self.agent.get("isChiefOfStaff") is True)
        ):
            prompt = MEMO_TOOLS_NOTE + prompt

        last_message_path: str | None = None
        if self.backend_id == "codex":
            # `-o` writes the agent's final message even if JSONL parsing
            # misses the text events on a future CLI version.
            handle, last_message_path = tempfile.mkstemp(
                prefix="memo-codex-", suffix=".txt"
            )
            os.close(handle)
            prompt_args = build(self.model, prompt, self.agent)
            prompt_args.insert(-1, "-o")
            prompt_args.insert(-1, last_message_path)
        else:
            prompt_args = build(self.model, prompt, self.agent)

        argv = [executable, *prompt_args]
        env = _cli_env(self.backend_id, self.agent)
        workspace = agent_workspace(self.agent)
        if workspace is not None:
            env["MEMO_WORKSPACE"] = str(workspace)
            if self.backend_id == "devin":
                _write_devin_project_config(workspace)
        channel_id: str | None = None
        permission_queue: asyncio.Queue[dict[str, Any]] | None = None
        if self.interactive_permissions:
            channel_id = f"cli_{uuid.uuid4().hex}"
            permission_queue = register_permission_channel(channel_id)
            env["MEMO_CLI_REQUEST_ID"] = channel_id
            from utils.tools.computer_turn import has_one_time_computer_approval

            if has_one_time_computer_approval(payload.get("input")):
                env["MEMO_MCP_ONE_TIME_APPROVAL"] = "1"
        timeout = float(os.environ.get("MEMO_CLI_TIMEOUT_S", DEFAULT_TIMEOUT_S))
        try:
            proc = await asyncio.create_subprocess_exec(
                *argv,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=env,
                cwd=str(workspace) if workspace is not None else None,
                limit=32 * 1024 * 1024,
            )
        except OSError as exc:
            if channel_id is not None:
                clear_permission_channel(channel_id)
            raise RuntimeError(f"Could not launch {backend.label}: {exc}") from exc

        stderr_task = asyncio.create_task(_read_stderr(proc))
        return SDKResponseStream(
            self._permission_stream(
                self._events(proc, stderr_task, timeout, last_message_path),
                channel_id,
                permission_queue,
            )
        )

    def _text_delta(self, event: dict[str, Any]) -> str | None:
        if self.backend_id == "hermes":
            if event.get("type") != "text":
                return None
            delta = event.get("text")
        elif self.backend_id == "claude":
            # stream_event → content_block_delta → text_delta (requires
            # --include-partial-messages).
            if event.get("type") != "stream_event":
                return None
            inner = event.get("event")
            if not isinstance(inner, dict) or inner.get("type") != "content_block_delta":
                return None
            delta_obj = inner.get("delta")
            delta = (
                delta_obj.get("text")
                if isinstance(delta_obj, dict)
                and delta_obj.get("type") == "text_delta"
                else None
            )
        elif self.backend_id == "codex":
            # item.completed with an agent_message item carries the reply.
            if event.get("type") != "item.completed":
                return None
            item = event.get("item")
            delta = (
                item.get("text")
                if isinstance(item, dict) and item.get("type") == "agent_message"
                else None
            )
        else:
            if event.get("type") != "text":
                return None
            part = event.get("part")
            delta = part.get("text") if isinstance(part, dict) else None
        return delta if isinstance(delta, str) and delta else None

    async def _events(
        self,
        proc: asyncio.subprocess.Process,
        stderr_task: asyncio.Task[str],
        timeout: float,
        last_message_path: str | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        response_id = f"resp_{uuid.uuid4().hex}"
        text_parts: list[str] = []
        saw_json = False
        result_event: dict[str, Any] | None = None
        error_detail = ""
        usage: dict[str, int] | None = None
        agy_streamed: set[int] = set()

        async def drain() -> AsyncIterator[dict[str, Any]]:
            nonlocal saw_json, result_event, error_detail, usage
            assert proc.stdout is not None
            while True:
                raw = await proc.stdout.readline()
                if not raw:
                    return
                line = raw.decode("utf-8", "replace").strip()
                if not line:
                    continue
                if self.backend_id in _PLAIN_BACKENDS:
                    # These CLIs print the reply as plain text on stdout.
                    delta = line + "\n"
                    text_parts.append(delta)
                    yield {
                        "type": "response.output_text.delta",
                        "delta": delta,
                    }
                    continue
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(event, dict):
                    continue
                saw_json = True
                if self.backend_id == "antigravity":
                    # agy stream-json events carry an `event` kind field:
                    # init, step_update, and a terminal result envelope.
                    kind = event.get("event")
                    if kind == "result":
                        inner = event.get("result")
                        if isinstance(inner, dict):
                            result_event = inner
                    elif kind == "step_update":
                        step = event.get("step_update")
                        if (
                            isinstance(step, dict)
                            and step.get("step_type") == "agent_response"
                        ):
                            index = step.get("step_index")
                            delta = step.get("text_delta")
                            state = step.get("state")
                            # ACTIVE events carry partial fragments; DONE
                            # repeats the step's full text, so it is only
                            # used when nothing streamed for that step.
                            emit = (
                                state == "ACTIVE"
                                or (
                                    state == "DONE"
                                    and index not in agy_streamed
                                )
                            )
                            if emit and isinstance(delta, str) and delta:
                                if isinstance(index, int):
                                    agy_streamed.add(index)
                                text_parts.append(delta)
                                yield {
                                    "type": "response.output_text.delta",
                                    "delta": delta,
                                }
                    continue
                event_type = event.get("type")
                if event_type == "result" and (
                    self.backend_id == "claude"
                    or (
                        self.backend_id == "hermes"
                        and isinstance(event.get("exit_code"), int)
                    )
                ):
                    result_event = event
                elif self.backend_id == "codex":
                    if event_type == "turn.completed":
                        turn_usage = event.get("usage")
                        if isinstance(turn_usage, dict):
                            usage = {
                                "input_tokens": int(
                                    turn_usage.get("input_tokens") or 0
                                ),
                                "output_tokens": int(
                                    turn_usage.get("output_tokens") or 0
                                ),
                                "total_tokens": int(
                                    (turn_usage.get("input_tokens") or 0)
                                    + (turn_usage.get("output_tokens") or 0)
                                ),
                            }
                    elif event_type == "turn.failed":
                        failure = event.get("error")
                        error_detail = (
                            str(failure.get("message") or failure)
                            if isinstance(failure, (dict, str))
                            else ""
                        )
                    elif event_type == "error":
                        error_detail = str(event.get("message") or error_detail)
                delta = self._text_delta(event)
                if delta is not None:
                    text_parts.append(delta)
                    yield {
                        "type": "response.output_text.delta",
                        "delta": delta,
                    }

        try:
            async with asyncio.timeout(timeout):
                async for event in drain():
                    yield event
                await proc.wait()
        except TimeoutError:
            proc.kill()
            await proc.wait()
            raise RuntimeError(
                f"{self.backend_id} timed out after {int(timeout)}s."
            ) from None
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()

        stderr = await stderr_task
        last_message_text = ""
        if last_message_path is not None:
            try:
                last_message_text = Path(last_message_path).read_text(
                    encoding="utf-8", errors="replace"
                )
            except OSError:
                pass
            try:
                os.unlink(last_message_path)
            except OSError:
                pass
        if proc.returncode != 0:
            detail = (
                error_detail
                or stderr.strip()[-500:]
                or f"exit code {proc.returncode}"
            )
            raise RuntimeError(f"{self.backend_id} failed: {detail}")
        if (
            self.backend_id == "claude"
            and isinstance(result_event, dict)
            and (
                result_event.get("is_error")
                or str(result_event.get("subtype") or "").startswith("error")
            )
        ):
            detail = (
                result_event.get("result")
                or result_event.get("subtype")
                or stderr.strip()[-300:]
                or "claude reported an error."
            )
            raise RuntimeError(f"{self.backend_id} failed: {detail}")
        if (
            result_event is not None
            and result_event.get("exit_code") not in (0, None)
        ):
            detail = (
                result_event.get("error")
                or result_event.get("text")
                or stderr.strip()[-300:]
                or f"exit code {result_event['exit_code']}"
            )
            raise RuntimeError(f"{self.backend_id} failed: {detail}")
        if (
            self.backend_id == "antigravity"
            and isinstance(result_event, dict)
            and str(result_event.get("status") or "").upper() not in ("", "SUCCESS")
        ):
            detail = (
                result_event.get("error")
                or result_event.get("response")
                or stderr.strip()[-300:]
                or f"agy reported {result_event.get('status')}."
            )
            raise RuntimeError(f"{self.backend_id} failed: {detail}")

        text = "".join(text_parts)
        if not text.strip() and isinstance(result_event, dict):
            # stream-json `text`/`result`/`response` envelopes carry the whole
            # reply when deltas were not emitted (e.g. replay_gap).
            for key in ("text", "result", "response"):
                fallback = result_event.get(key)
                if isinstance(fallback, str) and fallback.strip():
                    text = fallback
                    break
        if not text.strip() and self.backend_id == "codex" and last_message_text.strip():
            # `-o` captured the final agent message directly.
            text = last_message_text
        if not text.strip() and not saw_json:
            raise RuntimeError(
                f"{self.backend_id} produced no output. {stderr.strip()[-300:]}"
            )

        if usage is None:
            usage = {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}
            if isinstance(result_event, dict):
                if isinstance(result_event.get("tokens"), dict):
                    tokens = result_event["tokens"]
                    usage = {
                        "input_tokens": tokens.get("input", 0) or 0,
                        "output_tokens": tokens.get("output", 0) or 0,
                        "total_tokens": tokens.get("total", 0) or 0,
                    }
                elif isinstance(result_event.get("usage"), dict):
                    # Claude's result envelope reports input/output tokens.
                    event_usage = result_event["usage"]
                    usage = {
                        "input_tokens": event_usage.get("input_tokens", 0) or 0,
                        "output_tokens": event_usage.get("output_tokens", 0)
                        or 0,
                        "total_tokens": (
                            event_usage.get("input_tokens", 0) or 0
                        )
                        + (event_usage.get("output_tokens", 0) or 0),
                    }

        response = {
            "id": response_id,
            "object": "response",
            "status": "completed",
            "output": [
                {
                    "id": f"msg_{uuid.uuid4().hex}",
                    "type": "message",
                    "status": "completed",
                    "role": "assistant",
                    "content": [
                        {
                            "type": "output_text",
                            "text": text,
                            "annotations": [],
                        }
                    ],
                }
            ],
            "output_text": text,
            "usage": usage,
        }
        yield {"type": "response.completed", "response": response}

    async def completion(self, payload: dict[str, Any]) -> dict[str, Any]:
        stream = await self.responses(payload)
        return await stream.completed_response()
