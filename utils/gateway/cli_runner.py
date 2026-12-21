"""Headless CLI runners for agent backends the gateway does not proxy directly.

When an agent's ``cli`` is a backend with a runner (currently ``opencode``),
requests are executed by spawning the CLI instead of the provider transport —
the same model ids the CLI itself reports are passed through verbatim.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import sys
import tempfile
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from utils.gateway.cli_backends import CLI_BACKENDS, executable_search_path
from utils.gateway.sdk import SDKResponseStream
from utils.model_sdk import _responses_input_to_messages

RUNNER_BACKENDS = {"opencode", "hermes"}

# Backends that also have a headless CLI runner used only when the preferred
# SDK/provider path fails (e.g. no API key for the provider prefix).
CLI_FALLBACK_BACKENDS = RUNNER_BACKENDS | {"claude", "codex"}

# CLI backends whose model ids are bare names served by a direct provider
# endpoint; the gateway prefixes them so ProviderTransport can route.
CLI_PROVIDER_PREFIXES = {"ollama": "ollama", "lmstudio": "lmstudio"}

# CLI backends with an official provider SDK path in the gateway; the bare
# model id is prefixed so ProviderTransport picks the right provider.
CLI_SDK_PREFIXES = {"claude": "anthropic"}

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


def _memo_tool_groups(agent: dict[str, Any] | None) -> list[str]:
    agent = agent if isinstance(agent, dict) else {}
    allowed = agent.get("allowedTools")
    if isinstance(allowed, list) and allowed:
        return [str(item) for item in allowed]
    return ["browser", "computer", "integrations"]


def _memo_env(agent: dict[str, Any] | None) -> dict[str, str]:
    """Environment scoping Memo's MCP tool server for any CLI backend."""
    env = dict(os.environ)
    groups = _memo_tool_groups(agent)
    env["MEMO_MCP_TOOLS"] = ",".join(groups)

    agent = agent if isinstance(agent, dict) else {}
    user_id = agent.get("composioUserId")
    if isinstance(user_id, str) and user_id.strip():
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
    return env


def _memo_mcp_server() -> dict[str, Any]:
    command = _mcp_server_command()
    return {
        "command": command[0],
        "args": command[1:],
    }


def _opencode_args(model: str | None, prompt: str, agent: dict[str, Any] | None) -> list[str]:
    args = ["run", "--auto", "--format", "json"]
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
        json.dumps({"mcpServers": {"memo": _memo_mcp_server()}}),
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
    args.append(prompt)
    return args


_COMMANDS = {
    "opencode": _opencode_args,
    "hermes": _hermes_args,
    "claude": _claude_args,
    "codex": _codex_args,
}

# Backends that receive Memo's tools through the local MCP server.
_MCP_BACKENDS = {"opencode", "claude", "codex"}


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
    if backend_id != "opencode":
        return env

    config = {
        "mcp": {
            "servers": {
                "memo": {
                    "type": "local",
                    "command": _mcp_server_command(),
                    "enabled": True,
                }
            }
        }
    }
    env["OPENCODE_CONFIG_CONTENT"] = json.dumps(config)
    return env


# Prepended to CLI prompts so the agent reaches for Memo's tools first.
MEMO_TOOLS_NOTE = (
    "Memo tools are available through the connected 'memo' MCP server "
    "(browse_web for web browsing, computer/desktop tools for screen and "
    "input control, composio_execute/composio_search_tools for connected "
    "apps). Prefer these Memo tools over the CLI's built-in tools whenever "
    "both can do the job.\n\n"
)


class CLISDK:
    """Drop-in replacement for ModelSDK that runs the agent's CLI."""

    def __init__(
        self,
        backend_id: str,
        model: str | None = None,
        agent: dict[str, Any] | None = None,
    ):
        self.backend_id = backend_id
        self.model = model
        self.agent = agent

    async def responses(self, payload: dict[str, Any]) -> SDKResponseStream:
        backend = _backend(self.backend_id)
        if backend is None:
            raise RuntimeError(f"Unknown CLI backend: {self.backend_id}")
        executable = backend.resolved_executable
        if executable is None:
            raise RuntimeError(
                f"{backend.label} is not installed. {backend.install_command}"
            )
        build = _COMMANDS.get(self.backend_id)
        if build is None:
            raise RuntimeError(f"No headless runner for {backend.label}.")

        prompt = _prompt_text(payload)
        if not prompt.strip():
            raise RuntimeError("Empty prompt for CLI backend.")
        if self.backend_id in _MCP_BACKENDS:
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
        timeout = float(os.environ.get("MEMO_CLI_TIMEOUT_S", DEFAULT_TIMEOUT_S))
        try:
            proc = await asyncio.create_subprocess_exec(
                *argv,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=env,
            )
        except OSError as exc:
            raise RuntimeError(f"Could not launch {backend.label}: {exc}") from exc

        stderr_task = asyncio.create_task(_read_stderr(proc))
        return SDKResponseStream(
            self._events(proc, stderr_task, timeout, last_message_path)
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
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(event, dict):
                    continue
                saw_json = True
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

        text = "".join(text_parts)
        if not text.strip() and isinstance(result_event, dict):
            # stream-json `text`/`result` envelopes carry the whole reply when
            # deltas were not emitted (e.g. replay_gap).
            for key in ("text", "result"):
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
