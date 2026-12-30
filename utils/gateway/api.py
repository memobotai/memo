"""FastAPI surface for the direct provider SDK gateway."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import tempfile
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from starlette.concurrency import iterate_in_threadpool

from utils.codex_auth import CodexAuth
from utils.messages.photon import (
    PhotonError,
    PhotonEventStream,
    incoming_text,
    normalize_allowlist,
    sender_is_allowed,
)
from utils.messages.photon_sync import (
    PhotonChatSync,
    load_agent_groups,
    reset_photon_thread,
)
from utils.messages.telegram import (
    TelegramError,
    TelegramEventStream,
    incoming_text as telegram_incoming_text,
    normalize_allowlist as normalize_telegram_allowlist,
    sender_is_allowed as telegram_sender_is_allowed,
    split_text as split_telegram_text,
)
from utils.messages.telegram_sync import (
    TelegramChatSync,
    reset_telegram_thread,
)
from utils.provider_transport import PROVIDERS, close_http_client
from utils.bots import (
    agent_bot,
    bot_prompt,
    bot_slug as store_bot_slug,
)
from utils.browser.main import ensure_agent_browser
from utils.browser.stagehand_browser import close_shared_browser, get_shared_browser
from utils.gateway.realtime import proxy_realtime_websocket
from utils.tools.browser import BrowserUseTool
from utils.tools.computer import ComputerSandboxTool
from utils.tools.computer_turn import agent_tool_events
from utils.tools.permissions import PermissionBroker
from utils.tools.openai_speech import OpenAI_STT, OpenAI_TTS
from utils.tools.photon import PhotonTool
from utils.tools.telegram import TelegramTool
from utils.tools.stt import STT as LocalWhisperSTT
from utils.tools.tts import TTS as LocalPocketTTS

from .access_log import QuietPathAccessLogFilter
from .agents import AgentStore
from .auth import (
    GatewayAuthMiddleware,
    create_device_token,
    create_pairing_code,
    list_paired_devices,
    redeem_pairing_code,
    resolve_gateway_token,
    revoke_paired_device,
    revoke_pairing_code,
)
from . import chat_history
from .chat import (
    chat_chunk,
    chat_to_responses,
    chat_usage,
    to_chat_completion,
)
from .cli_backends import CLI_BACKENDS, get_cli_backend, validate_agent_config
from .composio_tools import ComposioTools
from .composio_turn import composio_tool_turn
from .mcp_servers import McpServerStore
from .router import ModelRouter
from .sdk import ModelSDK
from .settings import GatewaySettings

# Model ids already qualified for a direct provider (`openrouter/...`,
# `chatgpt/...`) bypass CLI-backend prefixing.
_MODEL_PROVIDER_PREFIXES = set(PROVIDERS) | {"chatgpt"}

# Known model choices per runtime, mirrored from the desktop model picker.
_BOT_MODEL_DEFAULTS: dict[str, tuple[str, ...]] = {
    "codex": ("gpt-6-luna", "gpt-5.6-luna"),
    "claude": ("sonnet", "opus", "haiku"),
    "antigravity": ("gemini-2.5-pro", "gemini-2.5-flash"),
    "opencode": ("default",),
    "lmstudio": ("local-model",),
    "grok-build": ("grok-4.6",),
    "cursor": ("auto",),
    "hermes": (
        "default",
        "anthropic/claude-sonnet-4",
        "openai/gpt-5.5",
        "openrouter:anthropic/claude-sonnet-4",
    ),
    "pi": ("default",),
    "copilot": ("auto", "claude-sonnet-4.5", "claude-haiku-4.5", "gpt-5.6-luna"),
    "cline": ("default",),
    "qwen": ("default",),
    "kimi": (
        "default",
        "kimi-code/k3",
        "kimi-code/k3-256k",
        "kimi-code/kimi-for-coding",
        "kimi-code/kimi-for-coding-highspeed",
    ),
    "droid": (
        "auto",
        "claude-opus-5",
        "claude-sonnet-5",
        "claude-haiku-4-5-20251001",
        "gpt-5.6-sol",
        "gpt-5.6-terra",
        "gemini-3.1-pro-preview",
        "glm-5.2",
        "kimi-k3",
        "grok-4.6",
    ),
    "command-code": ("default",),
    "kiro": ("default",),
    "qoder": ("default",),
    "omp": ("default",),
    "minimax-code": ("default",),
    "mistral-vibe": (
        "mistral-medium-3.5",
        "mistral-medium",
        "mistral-large",
        "codestral",
        "zai-glm-5-3",
        "zai-glm-5-3-flash",
    ),
    "gemini": ("default",),
    "deepseek": ("default",),
}

COMPUTER_TARGET_CHOICES: tuple[tuple[str, str], ...] = (
    ("auto", "Auto"),
    ("host", "This computer"),
    ("local_vm", "Local VM"),
    ("vps", "VPS"),
    ("browser", "Browser"),
)

PERMISSION_MODE_CHOICES: tuple[tuple[str, str], ...] = (
    ("always_ask", "Always ask"),
    ("approve_for_me", "Approve for me"),
    ("full_access", "Full access"),
)

_PERMISSION_MODE_ALIASES: dict[str, str] = {
    "always ask": "always_ask",
    "always_ask": "always_ask",
    "ask": "always_ask",
    "default": "always_ask",
    "approve for me": "approve_for_me",
    "approve_for_me": "approve_for_me",
    "approve": "approve_for_me",
    "auto": "approve_for_me",
    "full access": "full_access",
    "full_access": "full_access",
    "full": "full_access",
    "never ask": "full_access",
}

PICKER_PAGE_SIZE = 8


def picker_state(
    prompt: str,
    ids: list[str],
    labels: list[str] | None = None,
    *,
    note: str = "",
) -> dict[str, Any]:
    return {
        "prompt": prompt,
        "ids": list(ids),
        "labels": list(labels) if labels is not None else [str(item) for item in ids],
        "page": 0,
        "note": note,
    }


def render_picker_page(state: dict[str, Any]) -> tuple[list[str], str]:
    ids = state["ids"]
    labels = state["labels"]
    total = max(1, (len(ids) + PICKER_PAGE_SIZE - 1) // PICKER_PAGE_SIZE)
    page = max(0, min(int(state.get("page") or 0), total - 1))
    state["page"] = page
    start = page * PICKER_PAGE_SIZE
    end = start + PICKER_PAGE_SIZE
    page_ids = ids[start:end]
    page_labels = labels[start:end]
    lines = [str(state.get("prompt") or "")]
    for index, label in enumerate(page_labels, 1):
        lines.append(f"{index}. {label}")
    if total > 1:
        lines.append(f"Page {page + 1} of {total}.")
        nav: list[str] = []
        if page > 0:
            nav.append("Send prev for the previous page.")
        if page < total - 1:
            nav.append("Send next for the next page.")
        if nav:
            lines.append(" ".join(nav))
    note = str(state.get("note") or "").strip()
    if note:
        lines.append(note)
    lines.append(f"Reply with a number from 1 to {len(page_ids)}.")
    return page_ids, "\n".join(lines)


def picker_page_command(state: dict[str, Any], text: str) -> bool:
    lowered = text.strip().lower()
    page = int(state.get("page") or 0)
    if lowered in {"next", "more", "n"}:
        state["page"] = page + 1
        return True
    if lowered in {"prev", "previous", "back", "p"}:
        state["page"] = max(0, page - 1)
        return True
    if lowered.startswith("page "):
        raw = lowered.split(maxsplit=1)[1].strip()
        if raw.isdigit():
            state["page"] = max(0, int(raw) - 1)
            return True
    return False


def picker_choice(state: dict[str, Any], text: str) -> str | None:
    raw = text.strip()
    if not raw.isdigit():
        return None
    page_ids, _ = render_picker_page(state)
    index = int(raw)
    if 1 <= index <= len(page_ids):
        return page_ids[index - 1]
    return None


def picker_page_entries(
    state: dict[str, Any],
) -> tuple[list[tuple[str, str]], int, int]:
    ids = state["ids"]
    labels = state["labels"]
    total = max(1, (len(ids) + PICKER_PAGE_SIZE - 1) // PICKER_PAGE_SIZE)
    page = max(0, min(int(state.get("page") or 0), total - 1))
    state["page"] = page
    start = page * PICKER_PAGE_SIZE
    end = start + PICKER_PAGE_SIZE
    return list(zip(ids[start:end], labels[start:end])), page, total


_COMPUTER_TARGET_ALIASES: dict[str, str] = {
    "auto": "auto",
    "automatic": "auto",
    "host": "host",
    "this computer": "host",
    "computer": "host",
    "this": "host",
    "local": "host",
    "local vm": "local_vm",
    "local_vm": "local_vm",
    "vm": "local_vm",
    "vps": "vps",
    "server": "vps",
    "browser": "browser",
}


def _next_speech_chunk(iterator: Any) -> tuple[bool, bytes]:
    try:
        return True, next(iterator)
    except StopIteration:
        return False, b""


def _synthesize_speech(tool: Any, text: str) -> bytes:
    synthesize_bytes = getattr(tool, "synthesize_bytes", None)
    if callable(synthesize_bytes):
        data = synthesize_bytes(text)
        if isinstance(data, (bytes, bytearray)):
            return bytes(data)
    result = tool.synthesize(text)
    if isinstance(result, (bytes, bytearray)):
        return bytes(result)
    if isinstance(result, (str, Path)):
        path = Path(result)
        try:
            return path.read_bytes()
        finally:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
    raise RuntimeError("Speech synthesis returned no audio.")


def _composio_scope(payload: object) -> tuple[str, list[str]]:
    if not isinstance(payload, dict):
        raise ValueError("JSON body must be an object")
    user_id = payload.get("user_id") or os.environ.get("MEMO_COMPOSIO_USER_ID")
    toolkits = payload.get("toolkits", [])
    if not isinstance(user_id, str) or not user_id.strip():
        raise ValueError("user_id must be a non-empty string")
    if not isinstance(toolkits, list) or not all(
        isinstance(item, str) and item.strip() for item in toolkits
    ):
        raise ValueError("toolkits must be a list of names")
    return user_id.strip(), [item.strip().lower() for item in toolkits]


def create_app(
    settings: GatewaySettings,
    browser_tool: BrowserUseTool | None = None,
    computer_tool: ComputerSandboxTool | None = None,
    permission_broker: PermissionBroker | None = None,
    stt_tool: OpenAI_STT | None = None,
    tts_tool: OpenAI_TTS | None = None,
    agent_store: AgentStore | None = None,
    composio_tools: ComposioTools | None = None,
    mcp_server_store: McpServerStore | None = None,
) -> FastAPI:
    web_tool = browser_tool or BrowserUseTool()
    approvals = permission_broker or PermissionBroker()
    router = ModelRouter(
        light_model=settings.light_model,
        heavy_model=settings.heavy_model,
        vision_model=settings.vision_model,
    )
    owns_stt = stt_tool is None
    owns_tts = tts_tool is None
    speech_to_text = stt_tool
    text_to_speech = tts_tool
    speech_idle_task: asyncio.Task[None] | None = None
    speech_idle_seconds = max(
        0.0,
        float(os.environ.get("MEMO_SPEECH_IDLE_TIMEOUT_SECONDS", "30")),
    )
    access_logger = logging.getLogger("uvicorn.access")
    quiet_health_logs = QuietPathAccessLogFilter()
    agents = agent_store or AgentStore(
        Path(os.environ["MEMO_AGENT_STORE"])
        if os.environ.get("MEMO_AGENT_STORE")
        else Path.home() / ".memo" / "agents.json"
    )
    agents.ensure_default_agents()
    mcp_servers = mcp_server_store or McpServerStore(
        Path(os.environ["MEMO_MCP_SERVER_STORE"])
        if os.environ.get("MEMO_MCP_SERVER_STORE")
        else Path.home() / ".memo" / "mcp-servers.json"
    )
    composio = composio_tools or ComposioTools()
    photon_tool = PhotonTool()
    photon_chat = PhotonChatSync()
    photon_stream_task: asyncio.Task[None] | None = None
    photon_tasks: set[asyncio.Task[None]] = set()
    photon_space_tasks: dict[str, asyncio.Task[None]] = {}
    photon_pending_approvals: dict[str, dict[str, Any]] = {}
    photon_pending_bot_picks: dict[str, dict[str, Any]] = {}
    photon_pending_group_picks: dict[str, dict[str, Any]] = {}
    photon_pending_model_picks: dict[str, dict[str, Any]] = {}
    photon_pending_computer_picks: dict[str, dict[str, Any]] = {}
    photon_pending_permission_picks: dict[str, dict[str, Any]] = {}
    photon_pending_permissions: dict[str, dict[str, Any]] = {}
    photon_reply_counters: dict[str, int] = {}
    telegram_tool = TelegramTool()
    telegram_chat = TelegramChatSync()
    telegram_stream_task: asyncio.Task[None] | None = None
    telegram_tasks: set[asyncio.Task[None]] = set()
    telegram_chat_tasks: dict[str, asyncio.Task[None]] = {}
    telegram_pending_approvals: dict[str, dict[str, Any]] = {}
    telegram_pending_bot_picks: dict[str, dict[str, Any]] = {}
    telegram_pending_group_picks: dict[str, dict[str, Any]] = {}
    telegram_pending_model_picks: dict[str, dict[str, Any]] = {}
    telegram_pending_computer_picks: dict[str, dict[str, Any]] = {}
    telegram_pending_permission_picks: dict[str, dict[str, Any]] = {}
    telegram_pending_permissions: dict[str, dict[str, Any]] = {}
    telegram_reply_counters: dict[str, int] = {}
    computer_tools: dict[str, ComputerSandboxTool] = {}

    def computer_for(payload: dict[str, Any]) -> ComputerSandboxTool:
        if computer_tool is not None:
            return computer_tool
        agent = payload.get("memo_agent", {})
        target = (
            agent.get("computerTarget", "host") if isinstance(agent, dict) else "host"
        )
        if not isinstance(target, str) or not target.strip():
            target = "host"
        target = target.strip()
        if target == "auto" or target == "browser":
            target = "host"
        if target not in computer_tools:
            computer_tools[target] = ComputerSandboxTool(computer_target=target)
        return computer_tools[target]

    def cancel_speech_release() -> None:
        nonlocal speech_idle_task
        task = speech_idle_task
        speech_idle_task = None
        if task is not None and not task.done():
            task.cancel()

    async def release_owned_speech_models() -> None:
        nonlocal speech_to_text, text_to_speech
        stt = speech_to_text if owns_stt else None
        tts = text_to_speech if owns_tts else None
        if owns_stt:
            speech_to_text = None
        if owns_tts:
            text_to_speech = None
        shutdowns = []
        for engine in (stt, tts):
            shutdown = getattr(engine, "shutdown", None)
            if callable(shutdown):
                shutdowns.append(asyncio.to_thread(shutdown))
        if shutdowns:
            await asyncio.gather(*shutdowns, return_exceptions=True)

    def schedule_speech_release() -> None:
        nonlocal speech_idle_task
        if speech_idle_seconds <= 0 or (not owns_stt and not owns_tts):
            return
        cancel_speech_release()

        async def release_when_idle() -> None:
            try:
                await asyncio.sleep(speech_idle_seconds)
                await release_owned_speech_models()
            except asyncio.CancelledError:
                return

        speech_idle_task = asyncio.create_task(release_when_idle())

    async def dispatch_response(
        sdk: ModelSDK,
        payload: dict[str, Any],
        *,
        allow_browser: bool,
        allow_computer: bool,
        interactive_permissions: bool,
        allow_tools: bool = True,
    ):
        if not allow_tools:
            return await sdk.responses(payload)
        agent = payload.get("memo_agent", {})
        configured_tools = agent.get("allowedTools")
        allowed_tools = (
            set(configured_tools)
            if isinstance(configured_tools, list)
            else {"browser", "computer", "integrations"}
        )
        allow_browser = allow_browser and "browser" in allowed_tools
        allow_computer = allow_computer and "computer" in allowed_tools
        is_cli_runner = getattr(sdk, "backend_id", None) is not None
        composio_enabled = (
            agent.get("composioEnabled")
            and "integrations" in allowed_tools
            and not is_cli_runner
        )
        computer_target = (
            agent.get("computerTarget", "host")
            if isinstance(agent, dict)
            else "host"
        )
        computer_enabled = (
            allow_computer
            and settings.computer_enabled
            and computer_target != "browser"
        )
        photon_enabled = (
            photon_tool.configured
            and isinstance(agent, dict)
            and agent_has_photon(agent)
        )
        telegram_enabled = (
            telegram_tool.configured
            and isinstance(agent, dict)
            and agent_has_telegram(agent)
        )
        permission_mode = agent.get("permissionMode", "always_ask") or "always_ask"
        browser_tool = web_tool if allow_browser else None
        active_computer = (
            computer_for(payload) if computer_enabled else None
        )
        active_photon = photon_tool if photon_enabled else None
        active_telegram = telegram_tool if telegram_enabled else None
        broker = approvals if interactive_permissions else None
        if composio_enabled:
            user_id, toolkits = _composio_scope(
                {
                    "user_id": agent.get("composioUserId"),
                    "toolkits": agent.get("composioToolkits", []),
                }
            )
            return await composio_tool_turn(
                sdk,
                payload,
                composio,
                user_id,
                toolkits,
                allowed_tools=agent.get("allowedComposioTools", ["*"]),
                browser_tool=browser_tool,
                computer_tool=active_computer,
                photon_tool=active_photon,
                telegram_tool=active_telegram,
                permission_broker=broker,
                permission_mode=permission_mode,
            )
        if (
            allow_browser
            or computer_enabled
            or photon_enabled
            or telegram_enabled
        ):
            from .sdk import SDKResponseStream

            return SDKResponseStream(
                agent_tool_events(
                    sdk,
                    payload,
                    browser_tool=browser_tool,
                    computer_tool=active_computer,
                    photon_tool=active_photon,
                    telegram_tool=active_telegram,
                    permission_broker=broker,
                    permission_mode=permission_mode,
                )
            )
        return await sdk.responses(payload)

    async def start_response(
        payload: dict[str, Any],
        *,
        allow_browser: bool = True,
        allow_computer: bool = False,
        interactive_permissions: bool = False,
        allow_tools: bool = True,
    ):
        route = router.route(payload)
        agent = payload.get("memo_agent")
        if isinstance(agent, dict) and isinstance(
            agent.get("allowedMcpServers"), list
        ):
            resolved_mcp = mcp_servers.resolve(agent.get("allowedMcpServers"))
            if resolved_mcp:
                agent = {**agent, "mcpServers": resolved_mcp}

        routed_payload = dict(payload)
        if isinstance(agent, dict):
            thinking_mode = agent.get("thinkingMode")
            if thinking_mode in {"low", "medium", "high"} and "reasoning" not in routed_payload:
                routed_payload["reasoning"] = {"effort": thinking_mode}
        if route.reasoning_effort and "reasoning" not in routed_payload:
            routed_payload["reasoning"] = {"effort": route.reasoning_effort}

        from .cli_runner import (
            CLI_FALLBACK_BACKENDS,
            CLI_PROVIDER_PREFIXES,
            CLI_SDK_PREFIXES,
            RUNNER_BACKENDS,
            sdk_model_for_backend,
        )

        primary_model = route.model
        cli_backend: str | None = None
        cli_model: str | None = None
        if isinstance(agent, dict):
            requested = agent.get("model")
            cli_backend = agent.get("cli") if isinstance(agent.get("cli"), str) else None
            if isinstance(requested, str) and requested.strip():
                requested = requested.strip()
                cli_model = requested
                prefix = re.split(r"[/:]", requested, maxsplit=1)[0].lower()
                if cli_backend in RUNNER_BACKENDS:
                    # Runner CLIs take their own model ids verbatim.
                    primary_model = requested
                elif prefix in _MODEL_PROVIDER_PREFIXES:
                    primary_model = requested
                elif cli_backend == "codex":
                    primary_model = f"chatgpt/{requested}"
                elif cli_backend in CLI_SDK_PREFIXES:
                    primary_model = (
                        f"{CLI_SDK_PREFIXES[cli_backend]}/"
                        f"{sdk_model_for_backend(cli_backend, requested)}"
                    )
                elif cli_backend in CLI_PROVIDER_PREFIXES:
                    primary_model = (
                        f"{CLI_PROVIDER_PREFIXES[cli_backend]}/{requested}"
                    )
                else:
                    primary_model = requested

        assert route.model is not None
        try:
            from .cli_runner import CLISDK

            if cli_backend in RUNNER_BACKENDS:
                sdk = CLISDK(
                    cli_backend,
                    primary_model,
                    agent=agent,
                    interactive_permissions=interactive_permissions,
                )
            else:
                sdk = ModelSDK(primary_model, api_base=settings.upstream_api_base)
            return await dispatch_response(
                sdk,
                routed_payload,
                allow_browser=allow_browser,
                allow_computer=allow_computer,
                interactive_permissions=interactive_permissions,
                allow_tools=allow_tools,
            )
        except Exception:
            # SDK/provider path failed (e.g. missing API key). Backends with a
            # headless CLI runner retry through the CLI itself, which uses the
            # CLI's own sign-in, before falling back to the routed model.
            if (
                cli_backend in CLI_FALLBACK_BACKENDS
                and cli_backend not in RUNNER_BACKENDS
                and cli_model
            ):
                from .cli_runner import CLISDK

                logging.getLogger("memo.cli").warning(
                    "Provider path failed for %s; falling back to the %s CLI.",
                    cli_backend,
                    cli_backend,
                )
                try:
                    return await dispatch_response(
                        CLISDK(
                            cli_backend,
                            cli_model,
                            agent=agent,
                            interactive_permissions=interactive_permissions,
                        ),
                        routed_payload,
                        allow_browser=allow_browser,
                        allow_computer=allow_computer,
                        interactive_permissions=interactive_permissions,
                        allow_tools=allow_tools,
                    )
                except Exception:
                    logging.getLogger("memo.cli").warning(
                        "CLI fallback for %s failed; trying route fallback.",
                        cli_backend,
                        exc_info=True,
                    )
            if not route.fallback_model or route.fallback_model == route.model:
                raise
            logging.getLogger("memo.router").warning(
                "Model route %s failed for %s; falling back to %s",
                route.kind,
                route.model,
                route.fallback_model,
            )
            return await dispatch_response(
                ModelSDK(
                    route.fallback_model,
                    api_base=settings.upstream_api_base,
                ),
                routed_payload,
                allow_browser=allow_browser,
                allow_computer=allow_computer,
                interactive_permissions=interactive_permissions,
                allow_tools=allow_tools,
            )

    def photon_agent_file() -> Path:
        override = os.environ.get("MEMO_PHOTON_AGENT_FILE", "").strip()
        if override:
            return Path(override).expanduser()
        return Path.home() / ".memo" / "photon-agent-id.txt"

    def read_photon_agent_file() -> str:
        try:
            return photon_agent_file().read_text(encoding="utf-8").strip()
        except OSError:
            return ""

    def write_photon_agent_file(agent_id: str) -> None:
        path = photon_agent_file()
        try:
            if not agent_id.strip():
                path.unlink(missing_ok=True)
                return
            path.parent.mkdir(parents=True, exist_ok=True)
            temporary = path.with_suffix(f"{path.suffix}.tmp")
            temporary.write_text(agent_id.strip(), encoding="utf-8")
            temporary.replace(path)
        except OSError as exc:
            logging.getLogger("memo.photon").warning(
                "Could not save Photon bot selection: %s", exc
            )

    def photon_bots() -> list[dict[str, Any]]:
        return agents.list()

    def photon_selection_raw() -> str:
        return (
            read_photon_agent_file()
            or os.environ.get("MEMO_PHOTON_AGENT_ID", "").strip()
        )

    def photon_selected_group() -> dict[str, Any] | None:
        selection = photon_selection_raw()
        if not selection.startswith("group:"):
            return None
        group_id = selection[len("group:") :].strip()
        if not group_id:
            return None
        return next(
            (
                group
                for group in load_agent_groups()
                if group.get("id") == group_id
            ),
            None,
        )

    def photon_group_members(group: dict[str, Any]) -> list[dict[str, Any]]:
        bots = photon_bots()
        by_id = {str(bot.get("id") or ""): bot for bot in bots}
        members = group.get("memberIds") if isinstance(group.get("memberIds"), list) else []
        return [
            by_id[member_id]
            for member_id in members
            if isinstance(member_id, str) and member_id in by_id
        ]

    def photon_active_scope() -> str:
        group = photon_selected_group()
        if group is not None:
            return f"group.{group.get('id')}"
        selection = photon_selection_raw()
        if selection and not selection.startswith("group:"):
            return selection
        return str(photon_agent().get("id") or "")

    def photon_agent() -> dict[str, Any]:
        members = photon_bots()
        group = photon_selected_group()
        if group is not None:
            group_members = photon_group_members(group)
            if group_members:
                return group_members[0]
            return {}
        selected_id = photon_selection_raw()
        if selected_id:
            selected = next(
                (agent for agent in members if agent.get("id") == selected_id),
                None,
            )
            if selected is not None:
                return selected
        return next(
            (
                agent
                for agent in members
                if agent_bot(agent).get("photon") is True
            ),
            {},
        )

    def find_photon_bot(query: str) -> dict[str, Any] | None:
        wanted = query.strip()
        if not wanted:
            return None
        lowered = wanted.lower()
        slug = store_bot_slug(wanted)
        bots = photon_bots()
        for bot in bots:
            if str(bot.get("id") or "").strip().lower() == lowered:
                return bot
            if store_bot_slug(str(bot.get("name") or "")) == slug:
                return bot
            if store_bot_slug(str(agent_bot(bot).get("command") or "")) == slug:
                return bot
        for bot in bots:
            name = str(bot.get("name") or "").lower()
            bot_id = str(bot.get("id") or "").lower()
            if lowered in name or lowered in bot_id:
                return bot
        return None

    def find_photon_group(query: str) -> dict[str, Any] | None:
        wanted = query.strip()
        if not wanted:
            return None
        lowered = wanted.lower()
        slug = store_bot_slug(wanted)
        groups = load_agent_groups()
        for group in groups:
            if str(group.get("id") or "").lower() == lowered:
                return group
            if store_bot_slug(str(group.get("name") or "")) == slug:
                return group
        for group in groups:
            name = str(group.get("name") or "").lower()
            if lowered in name or lowered in str(group.get("id") or "").lower():
                return group
        return None

    def agent_has_photon(agent: dict[str, Any]) -> bool:
        group = photon_selected_group()
        if group is not None:
            agent_id = agent.get("id")
            if isinstance(agent_id, str) and agent_id.strip():
                members = group.get("memberIds")
                if isinstance(members, list):
                    return agent_id.strip() in members
            name = agent.get("name")
            if isinstance(name, str) and name.strip():
                slug = store_bot_slug(name)
                return any(
                    store_bot_slug(str(member.get("name") or "")) == slug
                    for member in photon_group_members(group)
                )
            return False
        selected = photon_agent()
        if not selected:
            return False
        agent_id = agent.get("id")
        if isinstance(agent_id, str) and agent_id.strip():
            return agent_id.strip() == selected.get("id")
        name = agent.get("name")
        if isinstance(name, str) and name.strip():
            return store_bot_slug(name) == store_bot_slug(
                str(selected.get("name") or "")
            )
        return False

    def photon_space_id(message: dict[str, Any]) -> str:
        space = message.get("space") if isinstance(message.get("space"), dict) else {}
        value = space.get("id")
        return value.strip() if isinstance(value, str) else ""

    async def send_photon_message(
        message: dict[str, Any],
        text: str,
        *,
        status: str,
        agent_id: str | None = None,
        sync_desktop: bool = True,
        idempotency_key: str | None = None,
    ) -> dict[str, Any] | None:
        message_id = str(message.get("id") or "")
        key = idempotency_key
        if key is None:
            counter = photon_reply_counters.get(message_id, 0) + 1
            photon_reply_counters[message_id] = counter
            key = f"reply-{message_id}-{status}-{counter}"
        try:
            sent = await asyncio.to_thread(
                photon_tool.client.reply_to_message,
                message,
                text,
                idempotency_key=key,
            )
        except PhotonError as exc:
            logging.getLogger("memo.photon").warning(
                "Could not send Photon %s message for %s: %s",
                status,
                message.get("id"),
                exc,
            )
            return None
        if sync_desktop:
            target_agent = agent_id or photon_active_scope()
            await asyncio.to_thread(
                photon_chat.sync_outgoing,
                target_agent,
                message,
                text,
                sent if isinstance(sent, dict) else None,
            )
        return sent if isinstance(sent, dict) else {}

    def photon_reply_text(
        response: dict[str, Any], deltas: list[str]
    ) -> str:
        output = response.get("output")
        parts: list[str] = []
        if isinstance(output, list):
            for item in output:
                if not isinstance(item, dict) or item.get("type") != "message":
                    continue
                content = item.get("content")
                if isinstance(content, str):
                    parts.append(content)
                elif isinstance(content, list):
                    for part in content:
                        if not isinstance(part, dict) or part.get("type") not in {
                            "output_text",
                            "text",
                        }:
                            continue
                        value = part.get("text")
                        if isinstance(value, str):
                            parts.append(value)
        text = "".join(parts).strip()
        if text:
            return text
        return "".join(deltas).strip()

    async def run_photon_turn(
        bot: dict[str, Any],
        message: dict[str, Any],
        text: str,
        group: dict[str, Any] | None = None,
    ) -> None:
        log = logging.getLogger("memo.photon")
        space_id = photon_space_id(message)
        message_id = str(message.get("id") or "")
        platform = str(message.get("platform") or "message")
        if group is not None:
            group_id = str(group.get("id") or "").strip()
            bot_id = (
                f"group.{group_id}" if group_id else str(bot.get("id") or "")
            )
            members = photon_group_members(group)
        else:
            bot_id = str(bot.get("id") or "")
            members = [bot] if bot else []
        turn_id = f"photon-turn-{uuid.uuid4().hex}"
        turn_parts: list[dict[str, Any]] = [
            {"type": "reasoning", "text": "Thinking"}
        ]

        async def sync_turn(*, running: bool = True) -> None:
            await asyncio.to_thread(
                photon_chat.sync_assistant_turn,
                agent_id=bot_id,
                message=message,
                turn_id=turn_id,
                parts=[dict(part) for part in turn_parts],
                running=running,
            )

        await sync_turn()
        await send_photon_message(
            message,
            "📚: Thinking",
            status="thinking",
            agent_id=bot_id,
            sync_desktop=False,
        )
        tool_names: dict[str, str] = {}
        reply = ""
        turn_permissions: set[str] = set()
        try:
            if not members:
                error_text = "⚠️: No bots from this group are available."
                turn_parts.append({"type": "text", "text": error_text})
                await sync_turn(running=False)
                await send_photon_message(
                    message,
                    error_text,
                    status="error",
                    agent_id=bot_id,
                    sync_desktop=False,
                )
                return
            combined_replies: list[str] = []
            transcript = ""
            group_name = (
                str(group.get("name") or "Agent group")
                if group is not None
                else ""
            )
            for member in members:
                member_name = str(
                    member.get("name") or member.get("id") or "Agent"
                )
                instructions = bot_prompt(member)
                if group is not None:
                    context_lines = [
                        (
                            f'You are collaborating in the agent group "{group_name}". '
                            f"Respond as {member_name}, from your own role and "
                            "expertise. Address useful points from the other "
                            "agents and do not impersonate them."
                        ),
                        (
                            f"Earlier agent replies in this turn:\n{transcript}"
                            if transcript
                            else "You are the first agent to respond this turn."
                        ),
                    ]
                    instructions += "\n\n" + "\n\n".join(context_lines)
                instructions += (
                    "\n\nYou may use emojis in your replies when they fit."
                )
                payload = {
                    "model": settings.model_alias,
                    "instructions": instructions,
                    "input": [
                        {
                            "role": "user",
                            "content": (
                                f"A person sent this {platform} message to your "
                                "Photon agent. Write only the reply text to send "
                                "back.\n\n" + text
                            ),
                        }
                    ],
                    "memo_agent": {
                        **_bot_agent(member),
                        "computerTarget": str(
                            member.get("computerTarget") or "host"
                        ),
                    },
                }
                member_deltas: list[str] = []
                member_reply = ""
                stream = await start_response(
                    payload,
                    allow_browser=True,
                    allow_computer=True,
                    interactive_permissions=True,
                    allow_tools=True,
                )
                events = (
                    stream.events() if hasattr(stream, "events") else stream
                )
                async for event in events:
                    if not isinstance(event, dict):
                        continue
                    event_type = event.get("type")
                    if event_type == "response.output_text.delta":
                        delta = event.get("delta")
                        if isinstance(delta, str):
                            member_deltas.append(delta)
                    elif event_type == "memo.tool_call.started":
                        call = event.get("tool_call")
                        if isinstance(call, dict):
                            call_id = call.get("id")
                            name = call.get("name")
                            if isinstance(call_id, str) and isinstance(name, str):
                                tool_names[call_id] = name
                                arguments = call.get("arguments")
                                if not isinstance(arguments, dict):
                                    arguments = {}
                                turn_parts.append(
                                    {
                                        "type": "tool-call",
                                        "toolCallId": call_id,
                                        "toolName": name,
                                        "args": arguments,
                                        "argsText": json.dumps(arguments),
                                    }
                                )
                                await sync_turn()
                    elif event_type == "memo.tool_call.completed":
                        call = event.get("tool_call")
                        if isinstance(call, dict):
                            call_id = str(call.get("id") or "")
                            name = call.get("name")
                            if not isinstance(name, str) or not name:
                                name = tool_names.get(call_id, "tool")
                            raw_result = call.get("result")
                            if isinstance(raw_result, dict):
                                desktop_result = {
                                    key: value
                                    for key, value in raw_result.items()
                                    if key
                                    not in {
                                        "image_url",
                                        "image_width",
                                        "image_height",
                                    }
                                }
                            else:
                                desktop_result = raw_result
                            is_error = call.get("is_error")
                            part = next(
                                (
                                    item
                                    for item in turn_parts
                                    if item.get("type") == "tool-call"
                                    and item.get("toolCallId") == call_id
                                ),
                                None,
                            )
                            if part is not None:
                                part["result"] = desktop_result
                                part["isError"] = bool(is_error)
                                await sync_turn()
                            pending_approval = (
                                photon_pending_approvals.get(space_id)
                                if space_id
                                else None
                            )
                            if pending_approval and pending_approval.get(
                                "permission_id"
                            ) not in approvals.pending_ids:
                                photon_pending_approvals.pop(space_id, None)
                                photon_pending_permissions.pop(
                                    str(
                                        pending_approval.get("permission_id")
                                        or ""
                                    ),
                                    None,
                                )
                            await send_photon_message(
                                message,
                                f"🔧: Tool used {name}",
                                status="tool",
                                agent_id=bot_id,
                                sync_desktop=False,
                            )
                    elif event_type == "memo.permission.requested":
                        permission = event.get("permission")
                        if isinstance(permission, dict):
                            permission_id = permission.get("id")
                            call_id = str(permission.get("tool_call_id") or "")
                            tool_name = str(
                                permission.get("tool")
                                or tool_names.get(call_id)
                                or "tool"
                            )
                            if isinstance(permission_id, str) and permission_id:
                                turn_permissions.add(permission_id)
                                photon_pending_permissions[permission_id] = {
                                    **permission,
                                    "id": permission_id,
                                    "tool": tool_name,
                                }
                                prompt = (
                                    "🔐 Say approve to approve tool: "
                                    f"{tool_name} or decline to disapprove the tool."
                                )
                                if space_id:
                                    photon_pending_approvals[space_id] = {
                                        "permission_id": permission_id,
                                        "tool": tool_name,
                                        "prompt": prompt,
                                        "bot_id": bot_id,
                                    }
                                await send_photon_message(
                                    message,
                                    prompt,
                                    status="approval",
                                    agent_id=bot_id,
                                    sync_desktop=False,
                                )
                    elif event_type == "response.completed":
                        response = event.get("response")
                        if isinstance(response, dict):
                            member_reply = photon_reply_text(
                                response, member_deltas
                            )
                member_reply = member_reply.strip()
                if not member_reply:
                    continue
                if group is not None:
                    combined_replies.append(
                        f"// {member_name}\n{member_reply}"
                    )
                    transcript += f"{member_name}: {member_reply}\n\n"
                else:
                    combined_replies.append(member_reply)
            reply = "\n\n".join(combined_replies).strip()
        except asyncio.CancelledError:
            turn_parts.append({"type": "text", "text": "🛑: Stopped."})
            try:
                await sync_turn(running=False)
            except Exception:
                pass
            raise
        except Exception as exc:
            log.exception("Photon turn failed for %s", message.get("id"))
            detail = str(exc).strip() or type(exc).__name__
            if len(detail) > 400:
                detail = detail[:400].rstrip() + "…"
            error_text = (
                "⚠️: Something went wrong while working on your message.\n"
                f"Reason: {type(exc).__name__}: {detail}"
            )
            turn_parts.append({"type": "text", "text": error_text})
            await sync_turn(running=False)
            await send_photon_message(
                message,
                error_text,
                status="error",
                agent_id=bot_id,
                sync_desktop=False,
            )
            return
        finally:
            if space_id:
                pending = photon_pending_approvals.get(space_id)
                if pending and pending.get("permission_id") in turn_permissions:
                    photon_pending_approvals.pop(space_id, None)
                if photon_space_tasks.get(space_id) is asyncio.current_task():
                    photon_space_tasks.pop(space_id, None)
            for permission_id in turn_permissions:
                photon_pending_permissions.pop(permission_id, None)
            photon_reply_counters.pop(message_id, None)
        if reply:
            turn_parts.append({"type": "text", "text": reply})
        await sync_turn(running=False)
        if not reply:
            log.warning(
                "Photon agent returned no text for %s.", message.get("id")
            )
            return
        try:
            sent = await asyncio.to_thread(
                photon_tool.client.reply_to_message, message, reply
            )
        except PhotonError as exc:
            if exc.code == "INVALID_CONTENT":
                log.warning(
                    "Photon refused the reply for %s: %s", message.get("id"), exc
                )
                return
            log.exception("Photon could not send the reply for %s", message.get("id"))
            return
        log.info("Sent Photon reply %s to %s.", sent.get("id"), message.get("id"))

    async def handle_photon_event(event: dict[str, Any]) -> None:
        if not isinstance(event, dict) or event.get("type") != "message.received":
            return
        data = event.get("data") if isinstance(event.get("data"), dict) else {}
        message = data.get("object")
        text = incoming_text(message)
        if text is None or not isinstance(message, dict):
            return
        log = logging.getLogger("memo.photon")
        allowed_entries = photon_allowed_entries()
        if allowed_entries and not sender_is_allowed(message, allowed_entries):
            log.info(
                "Photon message skipped: sender is not in the allowed list."
            )
            return
        space_id = photon_space_id(message)
        pending = photon_pending_approvals.get(space_id) if space_id else None
        command_text = text.strip()
        command = ""
        if command_text.startswith("/"):
            command = command_text.split(maxsplit=1)[0].lower()
        active_bot_id = str(
            (pending or {}).get("bot_id") or photon_active_scope() or ""
        )

        async def reply_command(reply: str) -> None:
            if active_bot_id:
                await asyncio.to_thread(
                    photon_chat.sync_incoming, active_bot_id, message, text
                )
            await send_photon_message(
                message,
                reply,
                status="command",
                agent_id=active_bot_id,
                sync_desktop=bool(active_bot_id),
            )

        def clear_pending_picks() -> None:
            if not space_id:
                return
            photon_pending_bot_picks.pop(space_id, None)
            photon_pending_group_picks.pop(space_id, None)
            photon_pending_model_picks.pop(space_id, None)
            photon_pending_computer_picks.pop(space_id, None)
            photon_pending_permission_picks.pop(space_id, None)
            pending_for_space = photon_pending_approvals.pop(space_id, None)
            if pending_for_space:
                permission_id = str(
                    pending_for_space.get("permission_id") or ""
                )
                approvals.resolve(permission_id, False)
                photon_pending_permissions.pop(permission_id, None)

        async def switch_bot(target: dict[str, Any]) -> None:
            nonlocal active_bot_id
            target_id = str(target.get("id") or "").strip()
            os.environ["MEMO_PHOTON_AGENT_ID"] = target_id
            await asyncio.to_thread(write_photon_agent_file, target_id)
            active_bot_id = target_id
            clear_pending_picks()

        async def switch_group(target: dict[str, Any]) -> None:
            nonlocal active_bot_id
            group_id = str(target.get("id") or "").strip()
            selection = f"group:{group_id}"
            os.environ["MEMO_PHOTON_AGENT_ID"] = selection
            await asyncio.to_thread(write_photon_agent_file, selection)
            active_bot_id = f"group.{group_id}"
            clear_pending_picks()

        if command in {"/help", "/commands"}:
            await reply_command(
                "✨ Photon commands:\n"
                "/help — show this list\n"
                "/status — show the Photon bot and settings\n"
                "/bot — list bots and pick one by number\n"
                "/group — list groups and pick one by number\n"
                "/model — list models and pick one, or /model <name>\n"
                "/computer — pick the computer to use\n"
                "/permission — pick the permission mode\n"
                "/new — start a new thread\n"
                "/approve — approve the waiting tool\n"
                "/decline — decline the waiting tool\n"
                "/stop — stop the current task\n"
                "Lists with pages: send next or prev."
            )
            return
        if command == "/bot":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            if not query:
                current_bot = photon_agent()
                current_id = (
                    ""
                    if photon_selected_group() is not None
                    else str(current_bot.get("id") or "")
                )
                bots = photon_bots()
                pick_ids: list[str] = []
                pick_labels: list[str] = []
                for item in bots:
                    item_id = str(item.get("id") or "").strip()
                    if not item_id:
                        continue
                    item_name = str(item.get("name") or item_id)
                    command_name = str(agent_bot(item).get("command") or "")
                    suffix = f" (/{command_name})" if command_name else ""
                    marker = " — current" if item_id == current_id else ""
                    pick_ids.append(item_id)
                    pick_labels.append(f"{item_name}{suffix}{marker}")
                if not pick_ids:
                    await reply_command("🤷: No bots are available.")
                    return
                clear_pending_picks()
                state = picker_state(
                    "🤖 Pick a Photon bot:", pick_ids, pick_labels
                )
                if space_id:
                    photon_pending_bot_picks[space_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(page_text)
                return
            target = find_photon_bot(query)
            if target is None:
                await reply_command(
                    f"❓ No bot matches \"{query}\". Send /bot to see the list."
                )
                return
            await switch_bot(target)
            await reply_command(
                f"✅: Photon now uses {target.get('name') or target.get('id')}."
            )
            return
        if command == "/group":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            if not query:
                groups = load_agent_groups()
                if not groups:
                    await reply_command("🤷: No groups available.")
                    return
                current_group = photon_selected_group()
                current_group_id = (
                    str(current_group.get("id") or "")
                    if current_group is not None
                    else ""
                )
                group_pick_ids: list[str] = []
                group_pick_labels: list[str] = []
                for group in groups:
                    group_id = str(group.get("id") or "").strip()
                    if not group_id:
                        continue
                    group_name = str(group.get("name") or group_id)
                    member_count = len(photon_group_members(group))
                    marker = (
                        " — current"
                        if group_id == current_group_id
                        else ""
                    )
                    group_pick_ids.append(group_id)
                    group_pick_labels.append(
                        f"{group_name} ({member_count} bots){marker}"
                    )
                if not group_pick_ids:
                    await reply_command("🤷: No groups available.")
                    return
                clear_pending_picks()
                state = picker_state(
                    "👥 Pick a Photon group:",
                    group_pick_ids,
                    group_pick_labels,
                )
                if space_id:
                    photon_pending_group_picks[space_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(page_text)
                return
            target_group = find_photon_group(query)
            if target_group is None:
                await reply_command(
                    f"❓ No group matches \"{query}\". Send /group to see the list."
                )
                return
            await switch_group(target_group)
            await reply_command(
                f"✅: Photon now uses the group {target_group.get('name') or target_group.get('id')}."
            )
            return
        if command == "/model":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            current_bot = photon_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            current_model = effective_bot_model(current_bot)
            choices = await asyncio.to_thread(bot_model_choices, current_bot)
            if not query:
                pick_labels = [
                    f"{item}{' — current' if item == current_model else ''}"
                    for item in choices
                ]
                clear_pending_picks()
                state = picker_state(
                    "🧠 Pick a Photon model:",
                    choices,
                    pick_labels,
                    note="Or send /model <name>. Lists with pages: send next or prev.",
                )
                if space_id:
                    photon_pending_model_picks[space_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(page_text)
                return
            lowered = query.lower()
            match = next(
                (item for item in choices if item.lower() == lowered), None
            )
            if match is None:
                partial = [item for item in choices if lowered in item.lower()]
                if len(partial) == 1:
                    match = partial[0]
            chosen = match or (query if " " not in query else None)
            if not chosen:
                await reply_command(
                    f"❓ No model matches \"{query}\". Send /model to see the list."
                )
                return
            try:
                await asyncio.to_thread(apply_bot_model, current_bot, chosen)
            except (ValueError, KeyError) as exc:
                await reply_command(f"⚠️: Could not change the model: {exc}")
                return
            clear_pending_picks()
            await reply_command(f"✅: Photon now uses the model {chosen}.")
            return
        if command == "/computer":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            current_bot = photon_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            current_target = str(current_bot.get("computerTarget") or "host")
            if not query:
                pick_ids = [value for value, _ in COMPUTER_TARGET_CHOICES]
                pick_labels = [
                    f"{label}{' — current' if value == current_target else ''}"
                    for value, label in COMPUTER_TARGET_CHOICES
                ]
                clear_pending_picks()
                state = picker_state(
                    "💻 Pick a Photon computer:", pick_ids, pick_labels
                )
                if space_id:
                    photon_pending_computer_picks[space_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(page_text)
                return
            target = resolve_computer_target(query)
            if target is None:
                await reply_command(
                    f"❓ No computer matches \"{query}\". Send /computer to see the list."
                )
                return
            try:
                await asyncio.to_thread(apply_bot_computer, current_bot, target)
            except (ValueError, KeyError) as exc:
                await reply_command(f"⚠️: Could not change the computer: {exc}")
                return
            clear_pending_picks()
            await reply_command(
                f"✅: Photon now uses the computer {computer_target_label(target)}."
            )
            return
        if command == "/permission":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            current_bot = photon_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            current_mode = str(
                _bot_agent(current_bot).get("permissionMode") or "always_ask"
            )
            if not query:
                pick_ids = [value for value, _ in PERMISSION_MODE_CHOICES]
                pick_labels = [
                    f"{label}{' — current' if value == current_mode else ''}"
                    for value, label in PERMISSION_MODE_CHOICES
                ]
                clear_pending_picks()
                state = picker_state(
                    "🔐 Pick a Photon permission mode:", pick_ids, pick_labels
                )
                if space_id:
                    photon_pending_permission_picks[space_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(page_text)
                return
            target = resolve_permission_mode(query)
            if target is None:
                await reply_command(
                    f"❓ No permission mode matches \"{query}\". Send /permission to see the list."
                )
                return
            try:
                await asyncio.to_thread(
                    apply_bot_permission, current_bot, target
                )
            except (ValueError, KeyError) as exc:
                await reply_command(
                    f"⚠️: Could not change the permission mode: {exc}"
                )
                return
            clear_pending_picks()
            await reply_command(
                "✅: Photon now uses the permission mode "
                f"{permission_mode_label(target)}."
            )
            return
        if command == "/new":
            clear_pending_picks()
            thread_id = (
                await asyncio.to_thread(reset_photon_thread, message)
                if space_id
                else ""
            )
            if thread_id:
                await reply_command("🆕: Started a new thread.")
            else:
                await reply_command("🤷: Could not start a new thread.")
            return
        if command == "/status":
            group = photon_selected_group()
            bot = photon_agent()
            allowed = photon_allowed_entries()
            listening = (
                photon_stream_task is not None
                and not photon_stream_task.done()
            )
            bot_name = str(bot.get("name") or "").strip()
            if group is not None:
                target_line = (
                    f"Group: {group.get('name') or group.get('id')}"
                )
            else:
                target_line = f"Bot: {bot_name or 'none selected'}"
            model_line = effective_bot_model(bot) if bot else "none"
            computer_line = computer_target_label(
                str(bot.get("computerTarget") or "host") if bot else "host"
            )
            permission_line = (
                permission_mode_label(
                    str(_bot_agent(bot).get("permissionMode") or "always_ask")
                )
                if bot
                else "none"
            )
            await reply_command(
                "📡 Photon status\n"
                f"{target_line}\n"
                f"Model: {model_line}\n"
                f"Computer: {computer_line}\n"
                f"Permission mode: {permission_line}\n"
                f"Allowed senders: {len(allowed) if allowed else 'everyone'}\n"
                f"Listening: {'yes' if listening else 'no'}\n"
                "Change it in Memo Settings → API keys, or with /bot, /group, /model, /computer, or /permission."
            )
            return
        if command == "/stop":
            running = photon_space_tasks.get(space_id) if space_id else None
            if running is not None and not running.done():
                running.cancel()
                await reply_command("🛑: Stopped the current task.")
            else:
                await reply_command("🤷: Nothing is running right now.")
            return
        if command in {"/approve", "/decline"} and pending is None:
            await reply_command("🤷: No approval is waiting right now.")
            return
        if command and pending is None:
            await reply_command(
                f"❓ Unknown command: {command}\nSend /help to see the commands."
            )
            return
        bot_state = (
            photon_pending_bot_picks.get(space_id)
            if space_id and not command
            else None
        )
        if bot_state is not None:
            if picker_page_command(bot_state, text):
                _, page_text = render_picker_page(bot_state)
                await reply_command(page_text)
                return
            chosen_id = picker_choice(bot_state, text)
            target = (
                next(
                    (
                        item
                        for item in photon_bots()
                        if item.get("id") == chosen_id
                    ),
                    None,
                )
                if chosen_id
                else None
            )
            if target is None:
                _, page_text = render_picker_page(bot_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            await switch_bot(target)
            await reply_command(
                f"✅: Photon now uses {target.get('name') or target.get('id')}."
            )
            return
        group_state = (
            photon_pending_group_picks.get(space_id)
            if space_id and not command
            else None
        )
        if group_state is not None:
            if picker_page_command(group_state, text):
                _, page_text = render_picker_page(group_state)
                await reply_command(page_text)
                return
            chosen_group_id = picker_choice(group_state, text)
            target_group = (
                next(
                    (
                        group
                        for group in load_agent_groups()
                        if group.get("id") == chosen_group_id
                    ),
                    None,
                )
                if chosen_group_id
                else None
            )
            if target_group is None:
                _, page_text = render_picker_page(group_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            await switch_group(target_group)
            await reply_command(
                f"✅: Photon now uses the group {target_group.get('name') or target_group.get('id')}."
            )
            return
        model_state = (
            photon_pending_model_picks.get(space_id)
            if space_id and not command
            else None
        )
        if model_state is not None:
            if picker_page_command(model_state, text):
                _, page_text = render_picker_page(model_state)
                await reply_command(page_text)
                return
            chosen_model = picker_choice(model_state, text)
            if chosen_model is None:
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{render_picker_page(model_state)[1]}"
                )
                return
            current_bot = photon_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            try:
                await asyncio.to_thread(apply_bot_model, current_bot, chosen_model)
            except (ValueError, KeyError) as exc:
                await reply_command(f"⚠️: Could not change the model: {exc}")
                return
            clear_pending_picks()
            await reply_command(
                f"✅: Photon now uses the model {chosen_model}."
            )
            return
        computer_state = (
            photon_pending_computer_picks.get(space_id)
            if space_id and not command
            else None
        )
        if computer_state is not None:
            if picker_page_command(computer_state, text):
                _, page_text = render_picker_page(computer_state)
                await reply_command(page_text)
                return
            chosen_target = picker_choice(computer_state, text)
            if chosen_target is None:
                _, page_text = render_picker_page(computer_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            current_bot = photon_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            try:
                await asyncio.to_thread(
                    apply_bot_computer, current_bot, chosen_target
                )
            except (ValueError, KeyError) as exc:
                await reply_command(
                    f"⚠️: Could not change the computer: {exc}"
                )
                return
            clear_pending_picks()
            await reply_command(
                "✅: Photon now uses the computer "
                f"{computer_target_label(chosen_target)}."
            )
            return
        permission_state = (
            photon_pending_permission_picks.get(space_id)
            if space_id and not command
            else None
        )
        if permission_state is not None:
            if picker_page_command(permission_state, text):
                _, page_text = render_picker_page(permission_state)
                await reply_command(page_text)
                return
            chosen_mode = picker_choice(permission_state, text)
            if chosen_mode is None:
                _, page_text = render_picker_page(permission_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            current_bot = photon_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            try:
                await asyncio.to_thread(
                    apply_bot_permission, current_bot, chosen_mode
                )
            except (ValueError, KeyError) as exc:
                await reply_command(
                    f"⚠️: Could not change the permission mode: {exc}"
                )
                return
            clear_pending_picks()
            await reply_command(
                "✅: Photon now uses the permission mode "
                f"{permission_mode_label(chosen_mode)}."
            )
            return
        if pending is not None:
            bot_id = active_bot_id
            await asyncio.to_thread(
                photon_chat.sync_incoming, bot_id, message, text
            )
            answer = text.strip().lower().lstrip("/")
            if answer in {"approve", "decline"}:
                permission_id = str(pending.get("permission_id") or "")
                allowed = answer == "approve"
                photon_pending_approvals.pop(space_id, None)
                photon_pending_permissions.pop(permission_id, None)
                if approvals.resolve(permission_id, allowed):
                    tool_name = str(pending.get("tool") or "tool")
                    if allowed:
                        await send_photon_message(
                            message,
                            f"✅: Approved tool: {tool_name}",
                            status="approval-result",
                            agent_id=bot_id,
                            sync_desktop=False,
                        )
                    else:
                        await send_photon_message(
                            message,
                            f"🚫: Declined tool: {tool_name}",
                            status="approval-result",
                            agent_id=bot_id,
                            sync_desktop=False,
                        )
                else:
                    await send_photon_message(
                        message,
                        "⚠️: That approval is no longer active. Send your request again.",
                        status="approval-expired",
                        agent_id=bot_id,
                        sync_desktop=False,
                    )
            else:
                prompt = str(
                    pending.get("prompt")
                    or "Say approve to approve the tool or decline to disapprove the tool."
                )
                await send_photon_message(
                    message,
                    f"⚠️ Please reply with exactly approve or decline.\n{prompt}",
                    status="approval-retry",
                    agent_id=bot_id,
                    sync_desktop=False,
                )
            return
        group = photon_selected_group()
        bot = photon_agent()
        if group is None and not bot:
            log.info("Photon message skipped: no bot is selected for Photon.")
            return
        bot_id = photon_active_scope()
        await asyncio.to_thread(photon_chat.sync_incoming, bot_id, message, text)
        task = asyncio.create_task(
            run_photon_turn(bot, message, text, group=group),
            name="memo-photon-turn",
        )
        photon_tasks.add(task)
        task.add_done_callback(photon_tasks.discard)
        if space_id:
            photon_space_tasks[space_id] = task

    async def stop_photon_stream() -> None:
        nonlocal photon_stream_task
        task = photon_stream_task
        photon_stream_task = None
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass

    def ensure_photon_stream() -> None:
        nonlocal photon_stream_task
        if (
            not photon_tool.configured
            or os.environ.get("MEMO_PHOTON_ENABLED", "1") == "0"
        ):
            return
        if photon_stream_task is None or photon_stream_task.done():
            photon_stream_task = asyncio.create_task(
                PhotonEventStream(photon_tool.client, handle_photon_event).run(),
                name="memo-photon-events",
            )

    def telegram_agent_file() -> Path:
        override = os.environ.get("MEMO_TELEGRAM_AGENT_FILE", "").strip()
        if override:
            return Path(override).expanduser()
        return Path.home() / ".memo" / "telegram-agent-id.txt"

    def read_telegram_agent_file() -> str:
        try:
            return telegram_agent_file().read_text(encoding="utf-8").strip()
        except OSError:
            return ""

    def write_telegram_agent_file(agent_id: str) -> None:
        path = telegram_agent_file()
        try:
            if not agent_id.strip():
                path.unlink(missing_ok=True)
                return
            path.parent.mkdir(parents=True, exist_ok=True)
            temporary = path.with_suffix(f"{path.suffix}.tmp")
            temporary.write_text(agent_id.strip(), encoding="utf-8")
            temporary.replace(path)
        except OSError as exc:
            logging.getLogger("memo.telegram").warning(
                "Could not save Telegram bot selection: %s", exc
            )

    def telegram_bots() -> list[dict[str, Any]]:
        return agents.list()

    def telegram_selection_raw() -> str:
        return (
            read_telegram_agent_file()
            or os.environ.get("MEMO_TELEGRAM_AGENT_ID", "").strip()
        )

    def telegram_selected_group() -> dict[str, Any] | None:
        selection = telegram_selection_raw()
        if not selection.startswith("group:"):
            return None
        group_id = selection[len("group:") :].strip()
        if not group_id:
            return None
        return next(
            (
                group
                for group in load_agent_groups()
                if group.get("id") == group_id
            ),
            None,
        )

    def telegram_group_members(group: dict[str, Any]) -> list[dict[str, Any]]:
        bots = telegram_bots()
        by_id = {str(bot.get("id") or ""): bot for bot in bots}
        members = group.get("memberIds") if isinstance(group.get("memberIds"), list) else []
        return [
            by_id[member_id]
            for member_id in members
            if isinstance(member_id, str) and member_id in by_id
        ]

    def telegram_active_scope() -> str:
        group = telegram_selected_group()
        if group is not None:
            return f"group.{group.get('id')}"
        selection = telegram_selection_raw()
        if selection and not selection.startswith("group:"):
            return selection
        return str(telegram_agent().get("id") or "")

    def telegram_agent() -> dict[str, Any]:
        members = telegram_bots()
        group = telegram_selected_group()
        if group is not None:
            group_members = telegram_group_members(group)
            if group_members:
                return group_members[0]
            return {}
        selected_id = telegram_selection_raw()
        if selected_id:
            selected = next(
                (agent for agent in members if agent.get("id") == selected_id),
                None,
            )
            if selected is not None:
                return selected
        return {}

    def find_telegram_bot(query: str) -> dict[str, Any] | None:
        wanted = query.strip()
        if not wanted:
            return None
        lowered = wanted.lower()
        slug = store_bot_slug(wanted)
        bots = telegram_bots()
        for bot in bots:
            if str(bot.get("id") or "").strip().lower() == lowered:
                return bot
            if store_bot_slug(str(bot.get("name") or "")) == slug:
                return bot
            if store_bot_slug(str(agent_bot(bot).get("command") or "")) == slug:
                return bot
        for bot in bots:
            name = str(bot.get("name") or "").lower()
            bot_id = str(bot.get("id") or "").lower()
            if lowered in name or lowered in bot_id:
                return bot
        return None

    def find_telegram_group(query: str) -> dict[str, Any] | None:
        wanted = query.strip()
        if not wanted:
            return None
        lowered = wanted.lower()
        slug = store_bot_slug(wanted)
        groups = load_agent_groups()
        for group in groups:
            if str(group.get("id") or "").lower() == lowered:
                return group
            if store_bot_slug(str(group.get("name") or "")) == slug:
                return group
        for group in groups:
            name = str(group.get("name") or "").lower()
            if lowered in name or lowered in str(group.get("id") or "").lower():
                return group
        return None

    def agent_has_telegram(agent: dict[str, Any]) -> bool:
        group = telegram_selected_group()
        if group is not None:
            agent_id = agent.get("id")
            if isinstance(agent_id, str) and agent_id.strip():
                members = group.get("memberIds")
                if isinstance(members, list):
                    return agent_id.strip() in members
            name = agent.get("name")
            if isinstance(name, str) and name.strip():
                slug = store_bot_slug(name)
                return any(
                    store_bot_slug(str(member.get("name") or "")) == slug
                    for member in telegram_group_members(group)
                )
            return False
        selected = telegram_agent()
        if not selected:
            return False
        agent_id = agent.get("id")
        if isinstance(agent_id, str) and agent_id.strip():
            return agent_id.strip() == selected.get("id")
        name = agent.get("name")
        if isinstance(name, str) and name.strip():
            return store_bot_slug(name) == store_bot_slug(
                str(selected.get("name") or "")
            )
        return False

    def effective_bot_model(bot: dict[str, Any]) -> str:
        return str(_bot_agent(bot).get("model") or "").strip()

    def bot_model_choices(bot: dict[str, Any]) -> list[str]:
        current = effective_bot_model(bot)
        backend_id = str(bot.get("cli") or "codex")
        models: list[str] = [current] if current else []
        discovered: list[str] = []
        try:
            discovered = get_cli_backend(backend_id).available_models()
        except Exception:
            discovered = []
        for item in (*discovered, *_BOT_MODEL_DEFAULTS.get(backend_id, ())):
            if isinstance(item, str) and item.strip() and item not in models:
                models.append(item)
        if not models:
            models = [str(settings.upstream_model)]
        return models

    def apply_bot_model(bot: dict[str, Any], model: str) -> dict[str, Any]:
        agent_id = str(bot.get("id") or "").strip()
        value = str(model).strip()
        if not agent_id:
            raise ValueError("The bot has no agent id.")
        if not value:
            raise ValueError("Model must not be empty.")
        current = next(
            (item for item in agents.list() if item.get("id") == agent_id),
            None,
        )
        patch: dict[str, Any] = {"model": value}
        if current is not None:
            patch["bot"] = {**agent_bot(current), "model": value}
        return agents.update(agent_id, patch)

    def resolve_computer_target(query: str) -> str | None:
        lowered = " ".join(query.strip().lower().replace("_", " ").split())
        if not lowered:
            return None
        target = _COMPUTER_TARGET_ALIASES.get(lowered)
        if target is not None:
            return target
        for value, label in COMPUTER_TARGET_CHOICES:
            if lowered == label.lower() or lowered == value:
                return value
        return None

    def apply_bot_computer(bot: dict[str, Any], target: str) -> dict[str, Any]:
        agent_id = str(bot.get("id") or "").strip()
        if not agent_id:
            raise ValueError("The bot has no agent id.")
        if target not in {value for value, _ in COMPUTER_TARGET_CHOICES}:
            raise ValueError(f"Unknown computer target: {target}")
        return agents.update(agent_id, {"computerTarget": target})

    def computer_target_label(target: str) -> str:
        return dict(COMPUTER_TARGET_CHOICES).get(target, target)

    def resolve_permission_mode(query: str) -> str | None:
        lowered = " ".join(query.strip().lower().replace("-", " ").split())
        if not lowered:
            return None
        target = _PERMISSION_MODE_ALIASES.get(lowered)
        if target is not None:
            return target
        for value, label in PERMISSION_MODE_CHOICES:
            if lowered == label.lower() or lowered == value:
                return value
        return None

    def apply_bot_permission(bot: dict[str, Any], mode: str) -> dict[str, Any]:
        agent_id = str(bot.get("id") or "").strip()
        if not agent_id:
            raise ValueError("The bot has no agent id.")
        if mode not in {value for value, _ in PERMISSION_MODE_CHOICES}:
            raise ValueError(f"Unknown permission mode: {mode}")
        current = next(
            (item for item in agents.list() if item.get("id") == agent_id),
            None,
        )
        patch: dict[str, Any] = {"permissionMode": mode}
        if current is not None:
            patch["bot"] = {**agent_bot(current), "permissionMode": mode}
        return agents.update(agent_id, patch)

    def permission_mode_label(mode: str) -> str:
        return dict(PERMISSION_MODE_CHOICES).get(mode, mode)

    def telegram_chat_id(message: dict[str, Any]) -> str:
        chat = message.get("chat") if isinstance(message.get("chat"), dict) else {}
        value = chat.get("id")
        return str(value).strip() if value is not None else ""

    TELEGRAM_BUTTON_TEXT_LIMIT = 28

    def telegram_picker_stores() -> dict[str, dict[str, dict[str, Any]]]:
        return {
            "bot": telegram_pending_bot_picks,
            "group": telegram_pending_group_picks,
            "model": telegram_pending_model_picks,
            "computer": telegram_pending_computer_picks,
            "permission": telegram_pending_permission_picks,
        }

    def telegram_approval_keyboard() -> dict[str, Any]:
        return {
            "inline_keyboard": [
                [
                    {"text": "✅ Approve", "callback_data": "approve"},
                    {"text": "🚫 Decline", "callback_data": "decline"},
                ]
            ]
        }

    def telegram_picker_keyboard(
        kind: str, state: dict[str, Any]
    ) -> dict[str, Any] | None:
        entries, page, total = picker_page_entries(state)
        rows: list[list[dict[str, str]]] = []
        for index, (_, label) in enumerate(entries, 1):
            text = str(label).replace(" — current", " ✓")
            if len(text) > TELEGRAM_BUTTON_TEXT_LIMIT:
                text = text[: TELEGRAM_BUTTON_TEXT_LIMIT - 1].rstrip() + "…"
            rows.append(
                [
                    {
                        "text": f"{index}. {text}",
                        "callback_data": f"pick:{kind}:{index}",
                    }
                ]
            )
        nav: list[dict[str, str]] = []
        if page > 0:
            nav.append({"text": "◀ Prev", "callback_data": f"page:{kind}:prev"})
        if page < total - 1:
            nav.append({"text": "Next ▶", "callback_data": f"page:{kind}:next"})
        if nav:
            rows.append(nav)
        return {"inline_keyboard": rows} if rows else None

    def clear_telegram_picks(chat_id: str) -> None:
        if not chat_id:
            return
        for store in telegram_picker_stores().values():
            store.pop(chat_id, None)
        pending_for_chat = telegram_pending_approvals.pop(chat_id, None)
        if pending_for_chat:
            permission_id = str(pending_for_chat.get("permission_id") or "")
            approvals.resolve(permission_id, False)
            telegram_pending_permissions.pop(permission_id, None)

    async def select_telegram_bot(target: dict[str, Any]) -> str:
        target_id = str(target.get("id") or "").strip()
        os.environ["MEMO_TELEGRAM_AGENT_ID"] = target_id
        await asyncio.to_thread(write_telegram_agent_file, target_id)
        return target_id

    async def select_telegram_group(target: dict[str, Any]) -> str:
        group_id = str(target.get("id") or "").strip()
        selection = f"group:{group_id}"
        os.environ["MEMO_TELEGRAM_AGENT_ID"] = selection
        await asyncio.to_thread(write_telegram_agent_file, selection)
        return f"group.{group_id}"

    async def send_telegram_message(
        message: dict[str, Any],
        text: str,
        *,
        status: str,
        agent_id: str | None = None,
        sync_desktop: bool = True,
        reply_markup: dict[str, Any] | None = None,
    ) -> dict[str, Any] | None:
        chat_id = telegram_chat_id(message)
        if not chat_id:
            return None
        log = logging.getLogger("memo.telegram")
        sent: dict[str, Any] = {}
        try:
            chunks = split_telegram_text(text)
            message_id = message.get("message_id")
            reply_to = (
                message_id
                if isinstance(message_id, int) and not isinstance(message_id, bool)
                else None
            )
            for index, chunk in enumerate(chunks):
                sent = await asyncio.to_thread(
                    telegram_tool.client.send_message,
                    chat_id=chat_id,
                    text=chunk,
                    reply_to_message_id=reply_to if index == 0 else None,
                    reply_markup=reply_markup if index == 0 else None,
                )
        except TelegramError as exc:
            log.warning(
                "Could not send Telegram %s message for %s: %s",
                status,
                message.get("message_id"),
                exc,
            )
            return None
        if sync_desktop:
            target_agent = agent_id or telegram_active_scope()
            await asyncio.to_thread(
                telegram_chat.sync_outgoing,
                target_agent,
                message,
                text,
                sent if isinstance(sent, dict) else None,
            )
        return sent if isinstance(sent, dict) else {}

    async def run_telegram_turn(
        bot: dict[str, Any],
        message: dict[str, Any],
        text: str,
        group: dict[str, Any] | None = None,
    ) -> None:
        log = logging.getLogger("memo.telegram")
        chat_id = telegram_chat_id(message)
        message_id = str(message.get("message_id") or "")
        if group is not None:
            group_id = str(group.get("id") or "").strip()
            bot_id = (
                f"group.{group_id}" if group_id else str(bot.get("id") or "")
            )
            members = telegram_group_members(group)
        else:
            bot_id = str(bot.get("id") or "")
            members = [bot] if bot else []
        turn_id = f"telegram-turn-{uuid.uuid4().hex}"
        turn_parts: list[dict[str, Any]] = [
            {"type": "reasoning", "text": "Thinking"}
        ]

        async def sync_turn(*, running: bool = True) -> None:
            await asyncio.to_thread(
                telegram_chat.sync_assistant_turn,
                agent_id=bot_id,
                message=message,
                turn_id=turn_id,
                parts=[dict(part) for part in turn_parts],
                running=running,
            )

        await sync_turn()
        await send_telegram_message(
            message,
            "📚: Thinking",
            status="thinking",
            agent_id=bot_id,
            sync_desktop=False,
        )
        tool_names: dict[str, str] = {}
        reply = ""
        turn_permissions: set[str] = set()
        try:
            if not members:
                error_text = "⚠️: No bots from this group are available."
                turn_parts.append({"type": "text", "text": error_text})
                await sync_turn(running=False)
                await send_telegram_message(
                    message,
                    error_text,
                    status="error",
                    agent_id=bot_id,
                    sync_desktop=False,
                )
                return
            combined_replies: list[str] = []
            transcript = ""
            group_name = (
                str(group.get("name") or "Agent group")
                if group is not None
                else ""
            )
            for member in members:
                member_name = str(
                    member.get("name") or member.get("id") or "Agent"
                )
                instructions = bot_prompt(member)
                if group is not None:
                    context_lines = [
                        (
                            f'You are collaborating in the agent group "{group_name}". '
                            f"Respond as {member_name}, from your own role and "
                            "expertise. Address useful points from the other "
                            "agents and do not impersonate them."
                        ),
                        (
                            f"Earlier agent replies in this turn:\n{transcript}"
                            if transcript
                            else "You are the first agent to respond this turn."
                        ),
                    ]
                    instructions += "\n\n" + "\n\n".join(context_lines)
                instructions += (
                    "\n\nYou may use emojis in your replies when they fit."
                )
                payload = {
                    "model": settings.model_alias,
                    "instructions": instructions,
                    "input": [
                        {
                            "role": "user",
                            "content": (
                                "A person sent this Telegram message to your "
                                "Telegram agent. Write only the reply text to send "
                                "back.\n\n" + text
                            ),
                        }
                    ],
                    "memo_agent": {
                        **_bot_agent(member),
                        "computerTarget": str(
                            member.get("computerTarget") or "host"
                        ),
                    },
                }
                member_deltas: list[str] = []
                member_reply = ""
                stream = await start_response(
                    payload,
                    allow_browser=True,
                    allow_computer=True,
                    interactive_permissions=True,
                    allow_tools=True,
                )
                events = (
                    stream.events() if hasattr(stream, "events") else stream
                )
                async for event in events:
                    if not isinstance(event, dict):
                        continue
                    event_type = event.get("type")
                    if event_type == "response.output_text.delta":
                        delta = event.get("delta")
                        if isinstance(delta, str):
                            member_deltas.append(delta)
                    elif event_type == "memo.tool_call.started":
                        call = event.get("tool_call")
                        if isinstance(call, dict):
                            call_id = call.get("id")
                            name = call.get("name")
                            if isinstance(call_id, str) and isinstance(name, str):
                                tool_names[call_id] = name
                                arguments = call.get("arguments")
                                if not isinstance(arguments, dict):
                                    arguments = {}
                                turn_parts.append(
                                    {
                                        "type": "tool-call",
                                        "toolCallId": call_id,
                                        "toolName": name,
                                        "args": arguments,
                                        "argsText": json.dumps(arguments),
                                    }
                                )
                                await sync_turn()
                    elif event_type == "memo.tool_call.completed":
                        call = event.get("tool_call")
                        if isinstance(call, dict):
                            call_id = str(call.get("id") or "")
                            name = call.get("name")
                            if not isinstance(name, str) or not name:
                                name = tool_names.get(call_id, "tool")
                            raw_result = call.get("result")
                            if isinstance(raw_result, dict):
                                desktop_result = {
                                    key: value
                                    for key, value in raw_result.items()
                                    if key
                                    not in {
                                        "image_url",
                                        "image_width",
                                        "image_height",
                                    }
                                }
                            else:
                                desktop_result = raw_result
                            is_error = call.get("is_error")
                            part = next(
                                (
                                    item
                                    for item in turn_parts
                                    if item.get("type") == "tool-call"
                                    and item.get("toolCallId") == call_id
                                ),
                                None,
                            )
                            if part is not None:
                                part["result"] = desktop_result
                                part["isError"] = bool(is_error)
                                await sync_turn()
                            pending_approval = (
                                telegram_pending_approvals.get(chat_id)
                                if chat_id
                                else None
                            )
                            if pending_approval and pending_approval.get(
                                "permission_id"
                            ) not in approvals.pending_ids:
                                telegram_pending_approvals.pop(chat_id, None)
                                telegram_pending_permissions.pop(
                                    str(
                                        pending_approval.get("permission_id")
                                        or ""
                                    ),
                                    None,
                                )
                            await send_telegram_message(
                                message,
                                f"🔧: Tool used {name}",
                                status="tool",
                                agent_id=bot_id,
                                sync_desktop=False,
                            )
                    elif event_type == "memo.permission.requested":
                        permission = event.get("permission")
                        if isinstance(permission, dict):
                            permission_id = permission.get("id")
                            call_id = str(permission.get("tool_call_id") or "")
                            tool_name = str(
                                permission.get("tool")
                                or tool_names.get(call_id)
                                or "tool"
                            )
                            if isinstance(permission_id, str) and permission_id:
                                turn_permissions.add(permission_id)
                                telegram_pending_permissions[permission_id] = {
                                    **permission,
                                    "id": permission_id,
                                    "tool": tool_name,
                                }
                                prompt = (
                                    "🔐 Say approve to approve tool: "
                                    f"{tool_name} or decline to disapprove the tool."
                                )
                                if chat_id:
                                    telegram_pending_approvals[chat_id] = {
                                        "permission_id": permission_id,
                                        "tool": tool_name,
                                        "prompt": prompt,
                                        "bot_id": bot_id,
                                    }
                                await send_telegram_message(
                                    message,
                                    prompt,
                                    status="approval",
                                    agent_id=bot_id,
                                    sync_desktop=False,
                                    reply_markup=telegram_approval_keyboard(),
                                )
                    elif event_type == "response.completed":
                        response = event.get("response")
                        if isinstance(response, dict):
                            member_reply = photon_reply_text(
                                response, member_deltas
                            )
                member_reply = member_reply.strip()
                if not member_reply:
                    continue
                if group is not None:
                    combined_replies.append(
                        f"// {member_name}\n{member_reply}"
                    )
                    transcript += f"{member_name}: {member_reply}\n\n"
                else:
                    combined_replies.append(member_reply)
            reply = "\n\n".join(combined_replies).strip()
        except asyncio.CancelledError:
            turn_parts.append({"type": "text", "text": "🛑: Stopped."})
            try:
                await sync_turn(running=False)
            except Exception:
                pass
            raise
        except Exception as exc:
            log.exception("Telegram turn failed for %s", message.get("message_id"))
            detail = str(exc).strip() or type(exc).__name__
            if len(detail) > 400:
                detail = detail[:400].rstrip() + "…"
            error_text = (
                "⚠️: Something went wrong while working on your message.\n"
                f"Reason: {type(exc).__name__}: {detail}"
            )
            turn_parts.append({"type": "text", "text": error_text})
            await sync_turn(running=False)
            await send_telegram_message(
                message,
                error_text,
                status="error",
                agent_id=bot_id,
                sync_desktop=False,
            )
            return
        finally:
            if chat_id:
                pending = telegram_pending_approvals.get(chat_id)
                if pending and pending.get("permission_id") in turn_permissions:
                    telegram_pending_approvals.pop(chat_id, None)
                if telegram_chat_tasks.get(chat_id) is asyncio.current_task():
                    telegram_chat_tasks.pop(chat_id, None)
            for permission_id in turn_permissions:
                telegram_pending_permissions.pop(permission_id, None)
            telegram_reply_counters.pop(message_id, None)
        if reply:
            turn_parts.append({"type": "text", "text": reply})
        await sync_turn(running=False)
        if not reply:
            log.warning(
                "Telegram agent returned no text for %s.", message.get("message_id")
            )
            return
        sent = await send_telegram_message(
            message,
            reply,
            status="reply",
            agent_id=bot_id,
            sync_desktop=False,
        )
        if sent:
            log.info(
                "Sent Telegram reply %s to %s.",
                sent.get("message_id"),
                message.get("message_id"),
            )

    async def handle_telegram_callback(
        callback: dict[str, Any]
    ) -> None:
        log = logging.getLogger("memo.telegram")
        client = telegram_tool.client
        callback_message = (
            callback.get("message")
            if isinstance(callback.get("message"), dict)
            else {}
        )
        chat_id = telegram_chat_id(callback_message) if callback_message else ""
        message_id = callback_message.get("message_id")
        callback_id = callback.get("id")
        data = callback.get("data") if isinstance(callback.get("data"), str) else ""

        async def answer(text: str = "") -> None:
            if isinstance(callback_id, str) and callback_id:
                try:
                    await asyncio.to_thread(
                        client.answer_callback_query, callback_id, text or None
                    )
                except Exception as exc:
                    log.warning("Could not answer Telegram callback: %s", exc)

        if not chat_id or not isinstance(message_id, int):
            await answer("This button is no longer active.")
            return

        async def edit(
            text: str, markup: dict[str, Any] | None = None
        ) -> None:
            try:
                await asyncio.to_thread(
                    client.edit_message_text,
                    chat_id=chat_id,
                    message_id=message_id,
                    text=text,
                    reply_markup=markup,
                )
            except Exception as exc:
                log.warning("Could not edit Telegram message: %s", exc)
                try:
                    await asyncio.to_thread(
                        client.send_message,
                        chat_id=chat_id,
                        text=text,
                        reply_markup=markup,
                    )
                except Exception:
                    pass

        if data in {"approve", "decline"}:
            pending = telegram_pending_approvals.get(chat_id)
            if pending is None:
                await answer("That approval is no longer active.")
                await edit(
                    "⚠️: That approval is no longer active. Send your request again.",
                    {"inline_keyboard": []},
                )
                return
            allowed = data == "approve"
            permission_id = str(pending.get("permission_id") or "")
            tool_name = str(pending.get("tool") or "tool")
            telegram_pending_approvals.pop(chat_id, None)
            telegram_pending_permissions.pop(permission_id, None)
            if approvals.resolve(permission_id, allowed):
                if allowed:
                    reply_text = f"✅: Approved tool: {tool_name}"
                    await answer("Approved")
                else:
                    reply_text = f"🚫: Declined tool: {tool_name}"
                    await answer("Declined")
            else:
                reply_text = (
                    "⚠️: That approval is no longer active. Send your request again."
                )
                await answer("That approval is no longer active.")
            await edit(reply_text, {"inline_keyboard": []})
            return

        if data.startswith("page:") or data.startswith("pick:"):
            parts = data.split(":")
            kind = parts[1] if len(parts) > 1 else ""
            state = telegram_picker_stores().get(kind, {}).get(chat_id)
            if state is None:
                await answer("This list is no longer active.")
                await edit(
                    "⚠️: This list is no longer active. Send the command again.",
                    {"inline_keyboard": []},
                )
                return
            if data.startswith("page:"):
                direction = parts[2] if len(parts) > 2 else ""
                if direction not in {"next", "prev"}:
                    await answer()
                    return
                picker_page_command(state, direction)
                _, page_text = render_picker_page(state)
                await answer()
                await edit(page_text, telegram_picker_keyboard(kind, state))
                return
            raw_index = parts[2] if len(parts) > 2 else ""
            chosen_id = picker_choice(state, raw_index)
            if chosen_id is None:
                await answer("Please pick a valid item.")
                return
            try:
                if kind == "bot":
                    target = next(
                        (
                            item
                            for item in telegram_bots()
                            if item.get("id") == chosen_id
                        ),
                        None,
                    )
                    if target is None:
                        raise ValueError("That bot is no longer available.")
                    await select_telegram_bot(target)
                    clear_telegram_picks(chat_id)
                    reply_text = (
                        "✅: Telegram now uses "
                        f"{target.get('name') or target.get('id')}."
                    )
                elif kind == "group":
                    target_group = next(
                        (
                            group
                            for group in load_agent_groups()
                            if group.get("id") == chosen_id
                        ),
                        None,
                    )
                    if target_group is None:
                        raise ValueError("That group is no longer available.")
                    await select_telegram_group(target_group)
                    clear_telegram_picks(chat_id)
                    reply_text = (
                        "✅: Telegram now uses the group "
                        f"{target_group.get('name') or target_group.get('id')}."
                    )
                elif kind == "model":
                    current_bot = telegram_agent()
                    if not current_bot:
                        raise ValueError("No bot is selected.")
                    await asyncio.to_thread(
                        apply_bot_model, current_bot, chosen_id
                    )
                    clear_telegram_picks(chat_id)
                    reply_text = (
                        f"✅: Telegram now uses the model {chosen_id}."
                    )
                elif kind == "computer":
                    current_bot = telegram_agent()
                    if not current_bot:
                        raise ValueError("No bot is selected.")
                    await asyncio.to_thread(
                        apply_bot_computer, current_bot, chosen_id
                    )
                    clear_telegram_picks(chat_id)
                    reply_text = (
                        "✅: Telegram now uses the computer "
                        f"{computer_target_label(chosen_id)}."
                    )
                elif kind == "permission":
                    current_bot = telegram_agent()
                    if not current_bot:
                        raise ValueError("No bot is selected.")
                    await asyncio.to_thread(
                        apply_bot_permission, current_bot, chosen_id
                    )
                    clear_telegram_picks(chat_id)
                    reply_text = (
                        "✅: Telegram now uses the permission mode "
                        f"{permission_mode_label(chosen_id)}."
                    )
                else:
                    raise ValueError("Unknown picker.")
            except (ValueError, KeyError) as exc:
                await answer("Could not change the setting.")
                await edit(
                    f"⚠️: {exc}", telegram_picker_keyboard(kind, state)
                )
                return
            await answer("Saved")
            await edit(reply_text, {"inline_keyboard": []})
            return

        await answer("Unknown button.")

    async def handle_telegram_event(update: dict[str, Any]) -> None:
        if not isinstance(update, dict):
            return
        callback = update.get("callback_query")
        if isinstance(callback, dict):
            log = logging.getLogger("memo.telegram")
            allowed_entries = telegram_allowed_entries()
            if allowed_entries and not telegram_sender_is_allowed(
                update, allowed_entries
            ):
                log.info(
                    "Telegram button skipped: sender is not in the allowed list."
                )
                return
            await handle_telegram_callback(callback)
            return
        message = update.get("message")
        if not isinstance(message, dict):
            return
        text = telegram_incoming_text(update)
        if text is None:
            return
        log = logging.getLogger("memo.telegram")
        allowed_entries = telegram_allowed_entries()
        if allowed_entries and not telegram_sender_is_allowed(update, allowed_entries):
            log.info(
                "Telegram message skipped: sender is not in the allowed list."
            )
            return
        chat_id = telegram_chat_id(message)
        pending = telegram_pending_approvals.get(chat_id) if chat_id else None
        command_text = text.strip()
        command = ""
        if command_text.startswith("/"):
            command = command_text.split(maxsplit=1)[0].lower()
            if "@" in command:
                command = command.split("@", 1)[0]
        active_bot_id = str(
            (pending or {}).get("bot_id") or telegram_active_scope() or ""
        )

        async def reply_command(
            reply: str, *, reply_markup: dict[str, Any] | None = None
        ) -> None:
            if active_bot_id:
                await asyncio.to_thread(
                    telegram_chat.sync_incoming, active_bot_id, message, text
                )
            await send_telegram_message(
                message,
                reply,
                status="command",
                agent_id=active_bot_id,
                sync_desktop=bool(active_bot_id),
                reply_markup=reply_markup,
            )

        def clear_pending_picks() -> None:
            if not chat_id:
                return
            telegram_pending_bot_picks.pop(chat_id, None)
            telegram_pending_group_picks.pop(chat_id, None)
            telegram_pending_model_picks.pop(chat_id, None)
            telegram_pending_computer_picks.pop(chat_id, None)
            telegram_pending_permission_picks.pop(chat_id, None)
            pending_for_chat = telegram_pending_approvals.pop(chat_id, None)
            if pending_for_chat:
                permission_id = str(
                    pending_for_chat.get("permission_id") or ""
                )
                approvals.resolve(permission_id, False)
                telegram_pending_permissions.pop(permission_id, None)

        async def switch_bot(target: dict[str, Any]) -> None:
            nonlocal active_bot_id
            target_id = str(target.get("id") or "").strip()
            os.environ["MEMO_TELEGRAM_AGENT_ID"] = target_id
            await asyncio.to_thread(write_telegram_agent_file, target_id)
            active_bot_id = target_id
            clear_pending_picks()

        async def switch_group(target: dict[str, Any]) -> None:
            nonlocal active_bot_id
            group_id = str(target.get("id") or "").strip()
            selection = f"group:{group_id}"
            os.environ["MEMO_TELEGRAM_AGENT_ID"] = selection
            await asyncio.to_thread(write_telegram_agent_file, selection)
            active_bot_id = f"group.{group_id}"
            clear_pending_picks()

        if command in {"/help", "/commands"}:
            await reply_command(
                "✨ Telegram commands:\n"
                "/help — show this list\n"
                "/status — show the Telegram bot and settings\n"
                "/bot — list bots and pick one by number\n"
                "/group — list groups and pick one by number\n"
                "/model — list models and pick one, or /model <name>\n"
                "/computer — pick the computer to use\n"
                "/permission — pick the permission mode\n"
                "/new — start a new thread\n"
                "/approve — approve the waiting tool\n"
                "/decline — decline the waiting tool\n"
                "/stop — stop the current task\n"
                "Lists with pages: send next or prev."
            )
            return
        if command == "/bot":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            if not query:
                current_bot = telegram_agent()
                current_id = (
                    ""
                    if telegram_selected_group() is not None
                    else str(current_bot.get("id") or "")
                )
                bots = telegram_bots()
                pick_ids: list[str] = []
                pick_labels: list[str] = []
                for item in bots:
                    item_id = str(item.get("id") or "").strip()
                    if not item_id:
                        continue
                    item_name = str(item.get("name") or item_id)
                    command_name = str(agent_bot(item).get("command") or "")
                    suffix = f" (/{command_name})" if command_name else ""
                    marker = " — current" if item_id == current_id else ""
                    pick_ids.append(item_id)
                    pick_labels.append(f"{item_name}{suffix}{marker}")
                if not pick_ids:
                    await reply_command("🤷: No bots are available.")
                    return
                clear_pending_picks()
                state = picker_state(
                    "🤖 Pick a Telegram bot:", pick_ids, pick_labels
                )
                if chat_id:
                    telegram_pending_bot_picks[chat_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard("bot", state),
                )
                return
            target = find_telegram_bot(query)
            if target is None:
                await reply_command(
                    f"❓ No bot matches \"{query}\". Send /bot to see the list."
                )
                return
            await switch_bot(target)
            await reply_command(
                f"✅: Telegram now uses {target.get('name') or target.get('id')}."
            )
            return
        if command == "/group":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            if not query:
                groups = load_agent_groups()
                if not groups:
                    await reply_command("🤷: No groups available.")
                    return
                current_group = telegram_selected_group()
                current_group_id = (
                    str(current_group.get("id") or "")
                    if current_group is not None
                    else ""
                )
                group_pick_ids: list[str] = []
                group_pick_labels: list[str] = []
                for group in groups:
                    group_id = str(group.get("id") or "").strip()
                    if not group_id:
                        continue
                    group_name = str(group.get("name") or group_id)
                    member_count = len(telegram_group_members(group))
                    marker = (
                        " — current"
                        if group_id == current_group_id
                        else ""
                    )
                    group_pick_ids.append(group_id)
                    group_pick_labels.append(
                        f"{group_name} ({member_count} bots){marker}"
                    )
                if not group_pick_ids:
                    await reply_command("🤷: No groups available.")
                    return
                clear_pending_picks()
                state = picker_state(
                    "👥 Pick a Telegram group:",
                    group_pick_ids,
                    group_pick_labels,
                )
                if chat_id:
                    telegram_pending_group_picks[chat_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard("group", state),
                )
                return
            target_group = find_telegram_group(query)
            if target_group is None:
                await reply_command(
                    f"❓ No group matches \"{query}\". Send /group to see the list."
                )
                return
            await switch_group(target_group)
            await reply_command(
                "✅: Telegram now uses the group "
                f"{target_group.get('name') or target_group.get('id')}."
            )
            return
        if command == "/model":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            current_bot = telegram_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            current_model = effective_bot_model(current_bot)
            choices = await asyncio.to_thread(bot_model_choices, current_bot)
            if not query:
                pick_labels = [
                    f"{item}{' — current' if item == current_model else ''}"
                    for item in choices
                ]
                clear_pending_picks()
                state = picker_state(
                    "🧠 Pick a Telegram model:",
                    choices,
                    pick_labels,
                    note="Or send /model <name>. Lists with pages: send next or prev.",
                )
                if chat_id:
                    telegram_pending_model_picks[chat_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard("model", state),
                )
                return
            lowered = query.lower()
            match = next(
                (item for item in choices if item.lower() == lowered), None
            )
            if match is None:
                partial = [item for item in choices if lowered in item.lower()]
                if len(partial) == 1:
                    match = partial[0]
            chosen = match or (query if " " not in query else None)
            if not chosen:
                await reply_command(
                    f"❓ No model matches \"{query}\". Send /model to see the list."
                )
                return
            try:
                await asyncio.to_thread(apply_bot_model, current_bot, chosen)
            except (ValueError, KeyError) as exc:
                await reply_command(f"⚠️: Could not change the model: {exc}")
                return
            clear_pending_picks()
            await reply_command(f"✅: Telegram now uses the model {chosen}.")
            return
        if command == "/computer":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            current_bot = telegram_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            current_target = str(current_bot.get("computerTarget") or "host")
            if not query:
                pick_ids = [value for value, _ in COMPUTER_TARGET_CHOICES]
                pick_labels = [
                    f"{label}{' — current' if value == current_target else ''}"
                    for value, label in COMPUTER_TARGET_CHOICES
                ]
                clear_pending_picks()
                state = picker_state(
                    "💻 Pick a Telegram computer:", pick_ids, pick_labels
                )
                if chat_id:
                    telegram_pending_computer_picks[chat_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard("computer", state),
                )
                return
            target = resolve_computer_target(query)
            if target is None:
                await reply_command(
                    f"❓ No computer matches \"{query}\". Send /computer to see the list."
                )
                return
            try:
                await asyncio.to_thread(apply_bot_computer, current_bot, target)
            except (ValueError, KeyError) as exc:
                await reply_command(f"⚠️: Could not change the computer: {exc}")
                return
            clear_pending_picks()
            await reply_command(
                "✅: Telegram now uses the computer "
                f"{computer_target_label(target)}."
            )
            return
        if command == "/permission":
            query = command_text.split(maxsplit=1)[1].strip() if " " in command_text else ""
            current_bot = telegram_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            current_mode = str(
                _bot_agent(current_bot).get("permissionMode") or "always_ask"
            )
            if not query:
                pick_ids = [value for value, _ in PERMISSION_MODE_CHOICES]
                pick_labels = [
                    f"{label}{' — current' if value == current_mode else ''}"
                    for value, label in PERMISSION_MODE_CHOICES
                ]
                clear_pending_picks()
                state = picker_state(
                    "🔐 Pick a Telegram permission mode:",
                    pick_ids,
                    pick_labels,
                )
                if chat_id:
                    telegram_pending_permission_picks[chat_id] = state
                _, page_text = render_picker_page(state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard(
                        "permission", state
                    ),
                )
                return
            target = resolve_permission_mode(query)
            if target is None:
                await reply_command(
                    f"❓ No permission mode matches \"{query}\". Send /permission to see the list."
                )
                return
            try:
                await asyncio.to_thread(
                    apply_bot_permission, current_bot, target
                )
            except (ValueError, KeyError) as exc:
                await reply_command(
                    f"⚠️: Could not change the permission mode: {exc}"
                )
                return
            clear_pending_picks()
            await reply_command(
                "✅: Telegram now uses the permission mode "
                f"{permission_mode_label(target)}."
            )
            return
        if command == "/new":
            clear_pending_picks()
            thread_id = (
                await asyncio.to_thread(reset_telegram_thread, message)
                if chat_id
                else ""
            )
            if thread_id:
                await reply_command("🆕: Started a new thread.")
            else:
                await reply_command("🤷: Could not start a new thread.")
            return
        if command == "/status":
            group = telegram_selected_group()
            bot = telegram_agent()
            allowed = telegram_allowed_entries()
            listening = (
                telegram_stream_task is not None
                and not telegram_stream_task.done()
            )
            bot_name = str(bot.get("name") or "").strip()
            if group is not None:
                target_line = (
                    f"Group: {group.get('name') or group.get('id')}"
                )
            else:
                target_line = f"Bot: {bot_name or 'none selected'}"
            model_line = effective_bot_model(bot) if bot else "none"
            computer_line = computer_target_label(
                str(bot.get("computerTarget") or "host") if bot else "host"
            )
            permission_line = (
                permission_mode_label(
                    str(_bot_agent(bot).get("permissionMode") or "always_ask")
                )
                if bot
                else "none"
            )
            await reply_command(
                "📡 Telegram status\n"
                f"{target_line}\n"
                f"Model: {model_line}\n"
                f"Computer: {computer_line}\n"
                f"Permission mode: {permission_line}\n"
                f"Allowed senders: {len(allowed) if allowed else 'everyone'}\n"
                f"Listening: {'yes' if listening else 'no'}\n"
                "Change it in Memo Settings → API keys, or with /bot, /group, /model, /computer, or /permission."
            )
            return
        if command == "/stop":
            running = telegram_chat_tasks.get(chat_id) if chat_id else None
            if running is not None and not running.done():
                running.cancel()
                await reply_command("🛑: Stopped the current task.")
            else:
                await reply_command("🤷: Nothing is running right now.")
            return
        if command in {"/approve", "/decline"} and pending is None:
            await reply_command("🤷: No approval is waiting right now.")
            return
        if command and pending is None:
            await reply_command(
                f"❓ Unknown command: {command}\nSend /help to see the commands."
            )
            return
        bot_state = (
            telegram_pending_bot_picks.get(chat_id)
            if chat_id and not command
            else None
        )
        if bot_state is not None:
            if picker_page_command(bot_state, text):
                _, page_text = render_picker_page(bot_state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard("bot", bot_state),
                )
                return
            chosen_id = picker_choice(bot_state, text)
            target = (
                next(
                    (
                        item
                        for item in telegram_bots()
                        if item.get("id") == chosen_id
                    ),
                    None,
                )
                if chosen_id
                else None
            )
            if target is None:
                _, page_text = render_picker_page(bot_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            await switch_bot(target)
            await reply_command(
                f"✅: Telegram now uses {target.get('name') or target.get('id')}."
            )
            return
        group_state = (
            telegram_pending_group_picks.get(chat_id)
            if chat_id and not command
            else None
        )
        if group_state is not None:
            if picker_page_command(group_state, text):
                _, page_text = render_picker_page(group_state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard("group", group_state),
                )
                return
            chosen_group_id = picker_choice(group_state, text)
            target_group = (
                next(
                    (
                        group
                        for group in load_agent_groups()
                        if group.get("id") == chosen_group_id
                    ),
                    None,
                )
                if chosen_group_id
                else None
            )
            if target_group is None:
                _, page_text = render_picker_page(group_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            await switch_group(target_group)
            await reply_command(
                "✅: Telegram now uses the group "
                f"{target_group.get('name') or target_group.get('id')}."
            )
            return
        model_state = (
            telegram_pending_model_picks.get(chat_id)
            if chat_id and not command
            else None
        )
        if model_state is not None:
            if picker_page_command(model_state, text):
                _, page_text = render_picker_page(model_state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard("model", model_state),
                )
                return
            chosen_model = picker_choice(model_state, text)
            if chosen_model is None:
                _, page_text = render_picker_page(model_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            current_bot = telegram_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            try:
                await asyncio.to_thread(apply_bot_model, current_bot, chosen_model)
            except (ValueError, KeyError) as exc:
                await reply_command(f"⚠️: Could not change the model: {exc}")
                return
            clear_pending_picks()
            await reply_command(
                f"✅: Telegram now uses the model {chosen_model}."
            )
            return
        computer_state = (
            telegram_pending_computer_picks.get(chat_id)
            if chat_id and not command
            else None
        )
        if computer_state is not None:
            if picker_page_command(computer_state, text):
                _, page_text = render_picker_page(computer_state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard(
                        "computer", computer_state
                    ),
                )
                return
            chosen_target = picker_choice(computer_state, text)
            if chosen_target is None:
                _, page_text = render_picker_page(computer_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            current_bot = telegram_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            try:
                await asyncio.to_thread(
                    apply_bot_computer, current_bot, chosen_target
                )
            except (ValueError, KeyError) as exc:
                await reply_command(
                    f"⚠️: Could not change the computer: {exc}"
                )
                return
            clear_pending_picks()
            await reply_command(
                "✅: Telegram now uses the computer "
                f"{computer_target_label(chosen_target)}."
            )
            return
        permission_state = (
            telegram_pending_permission_picks.get(chat_id)
            if chat_id and not command
            else None
        )
        if permission_state is not None:
            if picker_page_command(permission_state, text):
                _, page_text = render_picker_page(permission_state)
                await reply_command(
                    page_text,
                    reply_markup=telegram_picker_keyboard(
                        "permission", permission_state
                    ),
                )
                return
            chosen_mode = picker_choice(permission_state, text)
            if chosen_mode is None:
                _, page_text = render_picker_page(permission_state)
                await reply_command(
                    f"⚠️ Please reply with a number or next/prev.\n{page_text}"
                )
                return
            current_bot = telegram_agent()
            if not current_bot:
                await reply_command("🤷: No bot is selected.")
                return
            try:
                await asyncio.to_thread(
                    apply_bot_permission, current_bot, chosen_mode
                )
            except (ValueError, KeyError) as exc:
                await reply_command(
                    f"⚠️: Could not change the permission mode: {exc}"
                )
                return
            clear_pending_picks()
            await reply_command(
                "✅: Telegram now uses the permission mode "
                f"{permission_mode_label(chosen_mode)}."
            )
            return
        if pending is not None:
            bot_id = active_bot_id
            await asyncio.to_thread(
                telegram_chat.sync_incoming, bot_id, message, text
            )
            answer = text.strip().lower().lstrip("/")
            if answer in {"approve", "decline"}:
                permission_id = str(pending.get("permission_id") or "")
                allowed = answer == "approve"
                telegram_pending_approvals.pop(chat_id, None)
                telegram_pending_permissions.pop(permission_id, None)
                if approvals.resolve(permission_id, allowed):
                    tool_name = str(pending.get("tool") or "tool")
                    if allowed:
                        await send_telegram_message(
                            message,
                            f"✅: Approved tool: {tool_name}",
                            status="approval-result",
                            agent_id=bot_id,
                            sync_desktop=False,
                        )
                    else:
                        await send_telegram_message(
                            message,
                            f"🚫: Declined tool: {tool_name}",
                            status="approval-result",
                            agent_id=bot_id,
                            sync_desktop=False,
                        )
                else:
                    await send_telegram_message(
                        message,
                        "⚠️: That approval is no longer active. Send your request again.",
                        status="approval-expired",
                        agent_id=bot_id,
                        sync_desktop=False,
                    )
            else:
                prompt = str(
                    pending.get("prompt")
                    or "Say approve to approve the tool or decline to disapprove the tool."
                )
                await send_telegram_message(
                    message,
                    f"⚠️ Please reply with exactly approve or decline.\n{prompt}",
                    status="approval-retry",
                    agent_id=bot_id,
                    sync_desktop=False,
                    reply_markup=telegram_approval_keyboard(),
                )
            return
        group = telegram_selected_group()
        bot = telegram_agent()
        if group is None and not bot:
            log.info("Telegram message skipped: no bot is selected for Telegram.")
            return
        bot_id = telegram_active_scope()
        await asyncio.to_thread(telegram_chat.sync_incoming, bot_id, message, text)
        task = asyncio.create_task(
            run_telegram_turn(bot, message, text, group=group),
            name="memo-telegram-turn",
        )
        telegram_tasks.add(task)
        task.add_done_callback(telegram_tasks.discard)
        if chat_id:
            telegram_chat_tasks[chat_id] = task

    async def stop_telegram_stream() -> None:
        nonlocal telegram_stream_task
        task = telegram_stream_task
        telegram_stream_task = None
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass

    def ensure_telegram_stream() -> None:
        nonlocal telegram_stream_task
        if (
            not telegram_tool.configured
            or os.environ.get("MEMO_TELEGRAM_ENABLED", "1") == "0"
        ):
            return
        if telegram_stream_task is None or telegram_stream_task.done():
            telegram_stream_task = asyncio.create_task(
                TelegramEventStream(
                    telegram_tool.client, handle_telegram_event
                ).run(),
                name="memo-telegram-events",
            )

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        nonlocal speech_to_text, text_to_speech
        access_logger.addFilter(quiet_health_logs)
        warmup_task: asyncio.Task[None] | None = None

        async def warm_speech_models() -> None:
            nonlocal speech_to_text, text_to_speech
            try:
                if speech_to_text is None:
                    speech_to_text = OpenAI_STT()
                if text_to_speech is None:
                    text_to_speech = OpenAI_TTS(muted=True)
                for engine in (speech_to_text, text_to_speech):
                    prepare = getattr(engine, "prepare", None)
                    if callable(prepare):
                        # Sequential loading avoids a large temporary RAM and
                        # paging-file spike while both models deserialize.
                        await asyncio.to_thread(prepare)
            except Exception:
                logging.getLogger("memo.speech").warning(
                    "Background speech model warmup failed.",
                    exc_info=True,
                )

        if (
            os.environ.get(
                "MEMO_SPEECH_PRELOAD",
                os.environ.get("MEMO_STT_PRELOAD", "0"),
            )
            == "1"
        ):
            warmup_task = asyncio.create_task(warm_speech_models())
        browser_setup_task: asyncio.Task[None] | None = None

        async def prepare_browser_tool() -> None:
            try:
                await asyncio.to_thread(ensure_agent_browser)
            except Exception:
                logging.getLogger("memo.browser").warning(
                    "Background browser setup failed.", exc_info=True
                )

        if (
            os.environ.get("MEMO_BROWSER_AUTO_INSTALL", "0") == "1"
            and os.environ.get("MEMO_BROWSER_ENABLED", "1") != "0"
        ):
            browser_setup_task = asyncio.create_task(prepare_browser_tool())
        ensure_photon_stream()
        ensure_telegram_stream()
        try:
            yield
        finally:
            if browser_setup_task is not None and not browser_setup_task.done():
                browser_setup_task.cancel()
            if warmup_task is not None and not warmup_task.done():
                warmup_task.cancel()
            await stop_photon_stream()
            await stop_telegram_stream()
            for task in list(photon_tasks):
                task.cancel()
            for task in list(telegram_tasks):
                task.cancel()
            if photon_tasks:
                await asyncio.gather(*photon_tasks, return_exceptions=True)
            if telegram_tasks:
                await asyncio.gather(*telegram_tasks, return_exceptions=True)
            photon_pending_approvals.clear()
            photon_pending_bot_picks.clear()
            photon_pending_group_picks.clear()
            photon_pending_permissions.clear()
            photon_space_tasks.clear()
            telegram_pending_approvals.clear()
            telegram_pending_bot_picks.clear()
            telegram_pending_group_picks.clear()
            telegram_pending_permissions.clear()
            telegram_chat_tasks.clear()
            cancel_speech_release()
            await release_owned_speech_models()
            try:
                await close_shared_browser()
            except Exception:
                logging.getLogger("memo.browser").debug(
                    "Browser shutdown failed.", exc_info=True
                )
            await close_http_client()
            approvals.cancel_all()
            access_logger.removeFilter(quiet_health_logs)

    app = FastAPI(title="Memo Gateway", version="0.1.0", lifespan=lifespan)
    # Auth runs inside CORS so browser preflights are answered normally.
    app.add_middleware(GatewayAuthMiddleware, token=resolve_gateway_token())
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:8081",
            "http://127.0.0.1:8081",
        ],
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Accept",
            "Authorization",
            "Content-Type",
            "X-Memo-Computer-Tools",
            "X-Memo-Desktop",
        ],
    )

    @app.get("/health/liveliness")
    async def liveliness() -> dict[str, Any]:
        return {
            "status": "ok",
            "memo_api_version": 2,
            "desktop_control": settings.computer_enabled,
        }

    _pair_attempts: dict[str, list[float]] = {}

    @app.post("/v1/pair")
    async def pair_device(request: Request) -> dict[str, Any]:
        """Redeem a pairing code for a device token (rate limited)."""
        try:
            payload = await request.json()
        except ValueError:
            payload = {}
        code = payload.get("code") if isinstance(payload, dict) else None
        host = request.client.host if request.client else "unknown"
        now = time.time()
        attempts = [t for t in _pair_attempts.get(host, []) if now - t < 60]
        _pair_attempts[host] = attempts
        if len(attempts) >= 10:
            raise HTTPException(status_code=429, detail="Too many attempts.")
        attempts.append(now)
        if not isinstance(code, str) or not redeem_pairing_code(code):
            raise HTTPException(
                status_code=401, detail="Invalid or expired pairing code."
            )
        name = payload.get("name") if isinstance(payload, dict) else ""
        platform = payload.get("platform") if isinstance(payload, dict) else ""
        token, _device = create_device_token(name=name, platform=platform)
        return {"token": token}

    @app.post("/v1/pairing/codes", status_code=201)
    async def issue_pairing_code() -> dict[str, Any]:
        code, expires_at = create_pairing_code()
        return {"code": code, "expires_at": expires_at}

    @app.delete("/v1/pairing/codes", status_code=204)
    async def cancel_pairing_code() -> Response:
        revoke_pairing_code()
        return Response(status_code=204)

    @app.get("/v1/pairing/devices")
    async def paired_devices() -> dict[str, Any]:
        return {"devices": await run_in_threadpool(list_paired_devices)}

    @app.delete("/v1/pairing/devices/{device_id}", status_code=204)
    async def revoke_paired_device_access(device_id: str) -> Response:
        revoked = await run_in_threadpool(revoke_paired_device, device_id)
        if not revoked:
            raise HTTPException(
                status_code=404, detail="Paired device not found."
            )
        return Response(status_code=204)

    @app.get("/health/readiness")
    async def readiness() -> dict[str, Any]:
        provider = CodexAuth().status()
        ready = provider["status"] == "ready"
        return {
            "status": "ok" if ready else "degraded",
            "gateway": {"status": "ok", "api_version": 2},
            "provider": provider,
        }

    @app.get("/v1/models")
    async def models() -> dict[str, Any]:
        from utils.gateway.model_catalog import catalog_model_ids

        model_ids = await run_in_threadpool(catalog_model_ids)
        data = [
            {
                "id": settings.model_alias,
                "object": "model",
                "created": int(time.time()),
                "owned_by": "memo",
            }
        ]
        data.extend(
            {
                "id": model_id,
                "object": "model",
                "created": int(time.time()),
                "owned_by": model_id.split("/", 1)[0],
            }
            for model_id in model_ids
        )
        return {"object": "list", "data": data}

    cli_backends_state: dict[str, Any] = {
        "payload": None,
        "at": 0.0,
        "task": None,
    }
    cli_backends_ttl = 60.0

    async def detect_cli_backends() -> None:
        backends = await asyncio.gather(
            *(run_in_threadpool(backend.public_dict) for backend in CLI_BACKENDS)
        )
        cli_backends_state["payload"] = {"object": "list", "data": backends}
        cli_backends_state["at"] = time.monotonic()

    def schedule_cli_backends_refresh() -> asyncio.Task[None]:
        task = cli_backends_state["task"]
        if task is not None and not task.done():
            return task
        task = asyncio.create_task(detect_cli_backends())
        cli_backends_state["task"] = task
        return task

    @app.get("/v1/cli-backends")
    async def cli_backends(refresh: bool = False, fast: bool = False) -> dict[str, Any]:
        payload = cli_backends_state["payload"]
        fresh = (
            payload is not None
            and time.monotonic() - float(cli_backends_state["at"])
            < cli_backends_ttl
        )
        if (
            payload is not None
            and not refresh
            and (fresh or not fast)
        ):
            if not fresh:
                schedule_cli_backends_refresh()
            return payload
        if fast:
            schedule_cli_backends_refresh()
            return {
                "object": "list",
                "data": [backend.summary_dict() for backend in CLI_BACKENDS],
            }
        task = schedule_cli_backends_refresh()
        try:
            await task
        except Exception:
            return payload or {"object": "list", "data": []}
        return cli_backends_state["payload"] or {"object": "list", "data": []}

    @app.get("/v1/agents")
    async def list_agents() -> dict[str, Any]:
        return {"object": "list", "data": agents.list()}

    @app.post("/v1/agents", status_code=201)
    async def create_agent(request: Request) -> dict[str, Any]:
        try:
            return agents.create(await request.json())
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.delete("/v1/agents/{agent_id}", status_code=204)
    async def delete_agent(agent_id: str) -> Response:
        try:
            deleted = agents.delete(agent_id)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        if not deleted:
            raise HTTPException(status_code=404, detail="Agent not found")
        return Response(status_code=204)

    @app.patch("/v1/agents/{agent_id}")
    async def update_agent(agent_id: str, request: Request) -> dict[str, Any]:
        try:
            return agents.update(agent_id, await request.json())
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="Agent not found") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.get("/v1/mcp-servers")
    async def list_mcp_servers() -> dict[str, Any]:
        return {"object": "list", "data": mcp_servers.list()}

    @app.post("/v1/mcp-servers", status_code=201)
    async def create_mcp_server(request: Request) -> dict[str, Any]:
        try:
            return mcp_servers.create(await request.json())
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.patch("/v1/mcp-servers/{server_id}")
    async def update_mcp_server(server_id: str, request: Request) -> dict[str, Any]:
        try:
            return mcp_servers.update(server_id, await request.json())
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="MCP server not found") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.delete("/v1/mcp-servers/{server_id}", status_code=204)
    async def delete_mcp_server(server_id: str) -> Response:
        if not mcp_servers.delete(server_id):
            raise HTTPException(status_code=404, detail="MCP server not found")
        return Response(status_code=204)

    @app.get("/v1/chat-history")
    async def list_chat_history(prefix: str = "") -> dict[str, Any]:
        try:
            rows = await run_in_threadpool(chat_history.list_values, prefix)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return {"object": "list", "data": rows}

    @app.delete("/v1/chat-history", status_code=204)
    async def clear_chat_history(prefix: str = "") -> Response:
        try:
            await run_in_threadpool(chat_history.delete_prefix, prefix)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return Response(status_code=204)

    @app.get("/v1/chat-history/{key:path}")
    async def get_chat_history(key: str) -> dict[str, Any]:
        try:
            value = await run_in_threadpool(chat_history.get_value, key)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if value is None:
            raise HTTPException(status_code=404, detail="Chat history not found")
        return {"object": "chat.history", "key": key, "value": value}

    @app.put("/v1/chat-history/{key:path}")
    async def put_chat_history(key: str, request: Request) -> dict[str, Any]:
        try:
            payload = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        if not isinstance(payload, dict) or not isinstance(payload.get("value"), str):
            raise HTTPException(
                status_code=422, detail="value must be a string."
            )
        try:
            result = await run_in_threadpool(
                chat_history.set_value, key, payload["value"]
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return {"object": "chat.history", **result}

    @app.delete("/v1/chat-history/{key:path}", status_code=204)
    async def delete_chat_history(key: str) -> Response:
        try:
            await run_in_threadpool(chat_history.delete_value, key)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return Response(status_code=204)

    @app.post("/v1/agents/{chief_id}/delegate")
    async def delegate_agent_task(chief_id: str, request: Request) -> dict[str, Any]:
        chief = next(
            (agent for agent in agents.list() if agent["id"] == chief_id), None
        )
        if chief is None:
            raise HTTPException(status_code=404, detail="Chief of Staff not found.")
        if not chief.get("isChiefOfStaff"):
            raise HTTPException(
                status_code=403, detail="This bot is not the Chief of Staff."
            )
        try:
            body = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="JSON body must be an object.")
        target_id = body.get("target_agent_id")
        task = body.get("task")
        if not isinstance(target_id, str) or not target_id.strip():
            raise HTTPException(status_code=422, detail="target_agent_id is required.")
        target_id = target_id.strip()
        if not isinstance(task, str) or not task.strip() or len(task) > 20_000:
            raise HTTPException(
                status_code=422,
                detail="task must contain 1 to 20000 characters.",
            )
        target = next(
            (agent for agent in agents.list() if agent["id"] == target_id), None
        )
        if target is None:
            raise HTTPException(status_code=404, detail="Worker bot not found.")
        if target["id"] == chief_id or target.get("isChiefOfStaff"):
            raise HTTPException(
                status_code=422, detail="Choose a different worker bot."
            )

        model = str(target.get("model") or settings.upstream_model)
        worker_payload = {
            "model": settings.model_alias,
            "input": [
                {
                    "role": "system",
                    "content": (
                        f"You are {target['name']}, a worker bot assigned by "
                        f"{chief['name']}. Complete the delegated task and return "
                        "a concise, factual result. Do not claim actions you did "
                        "not complete. You do not have access to external Memo "
                        "tools during this delegated run."
                        f"\n\n{target['instructions']}\n\n"
                        f"{agent_bot(target).get('instructions', '')}"
                    ),
                },
                {"role": "user", "content": task.strip()},
            ],
            "memo_agent": {
                "id": target["id"],
                "name": target["name"],
                "cli": target["cli"],
                "model": model,
                "allowedTools": [],
                "composioEnabled": False,
                "permissionMode": "always_ask",
                "allowedComposioTools": [],
                "allowedMcpServers": [],
                "isChiefOfStaff": False,
            },
        }
        try:
            stream = await start_response(
                worker_payload,
                allow_browser=False,
                allow_computer=False,
                interactive_permissions=False,
            )
            result = await stream.completed_response()
        except Exception as exc:
            raise HTTPException(
                status_code=502, detail=f"Delegated run failed: {exc}"
            ) from exc
        output = str(result.get("output_text") or "").strip()
        if not output:
            raise HTTPException(
                status_code=502, detail="The delegated bot returned no text."
            )
        return {
            "agent_id": target["id"],
            "agent_name": target["name"],
            "output": output,
        }

    @app.get("/v1/composio/status")
    async def composio_status() -> dict[str, bool]:
        return {"configured": composio.configured}

    def photon_allowed_entries() -> list[str]:
        return normalize_allowlist(os.environ.get("MEMO_PHOTON_ALLOWED", ""))

    @app.get("/v1/photon/status")
    async def photon_status() -> dict[str, Any]:
        selected = photon_agent()
        return {
            "configured": photon_tool.configured,
            "agent_id": selected.get("id"),
            "allowed": photon_allowed_entries(),
            "listening": photon_stream_task is not None
            and not photon_stream_task.done(),
        }

    @app.get("/v1/photon/permissions")
    async def photon_permissions() -> dict[str, Any]:
        return {
            "data": [
                dict(permission)
                for permission in photon_pending_permissions.values()
            ]
        }

    @app.post("/v1/photon/config")
    async def photon_config(request: Request) -> dict[str, Any]:
        payload = await _read_payload(request)
        for field, env_name in (
            ("project_id", "PHOTON_PROJECT_ID"),
            ("api_key", "PHOTON_API_KEY"),
            ("agent_id", "MEMO_PHOTON_AGENT_ID"),
        ):
            value = payload.get(field)
            if isinstance(value, str):
                os.environ[env_name] = value.strip()
        if "agent_id" in payload and isinstance(payload.get("agent_id"), str):
            write_photon_agent_file(payload["agent_id"].strip())
        if "allowed" in payload:
            os.environ["MEMO_PHOTON_ALLOWED"] = json.dumps(
                normalize_allowlist(payload.get("allowed"))
            )
        await stop_photon_stream()
        ensure_photon_stream()
        selected = photon_agent()
        return {
            "configured": photon_tool.configured,
            "agent_id": selected.get("id"),
            "allowed": photon_allowed_entries(),
            "listening": photon_stream_task is not None
            and not photon_stream_task.done(),
        }

    @app.get("/v1/photon/messages")
    async def photon_messages(
        direction: str | None = None,
        page_size: int | None = None,
    ) -> dict[str, Any]:
        if not photon_tool.configured:
            raise HTTPException(
                status_code=503, detail="Photon is not configured."
            )
        try:
            return await asyncio.to_thread(
                photon_tool.client.list_messages,
                direction=direction,
                page_size=max(1, min(page_size, 200)) if page_size else None,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    @app.post("/v1/photon/messages", status_code=202)
    async def photon_send_message(request: Request) -> dict[str, Any]:
        payload = await _read_payload(request)
        if not photon_tool.configured:
            raise HTTPException(
                status_code=503, detail="Photon is not configured."
            )
        space_id = payload.get("space_id")
        sender_id = payload.get("sender_id")
        text = payload.get("text")
        if not isinstance(space_id, str) or not space_id.strip():
            raise HTTPException(status_code=422, detail="space_id is required.")
        if not isinstance(sender_id, str) or not sender_id.strip():
            raise HTTPException(status_code=422, detail="sender_id is required.")
        if not isinstance(text, str) or not text.strip():
            raise HTTPException(status_code=422, detail="text is required.")
        format_value = payload.get("format", "plain")
        if not isinstance(format_value, str) or not format_value.strip():
            format_value = "plain"
        parent_message_id = payload.get("parent_message_id")
        try:
            return await asyncio.to_thread(
                photon_tool.client.send_message,
                space_id=space_id,
                sender_id=sender_id,
                text=text,
                format=format_value.strip(),
                idempotency_key=payload.get("idempotency_key")
                if isinstance(payload.get("idempotency_key"), str)
                else None,
                parent_message_id=parent_message_id
                if isinstance(parent_message_id, str)
                else None,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    def telegram_allowed_entries() -> list[str]:
        return normalize_telegram_allowlist(
            os.environ.get("MEMO_TELEGRAM_ALLOWED", "")
        )

    def telegram_status_payload() -> dict[str, Any]:
        selected = telegram_agent()
        return {
            "configured": telegram_tool.configured,
            "agent_id": selected.get("id"),
            "allowed": telegram_allowed_entries(),
            "listening": telegram_stream_task is not None
            and not telegram_stream_task.done(),
        }

    @app.get("/v1/telegram/status")
    async def telegram_status() -> dict[str, Any]:
        return telegram_status_payload()

    @app.get("/v1/telegram/permissions")
    async def telegram_permissions() -> dict[str, Any]:
        return {
            "data": [
                dict(permission)
                for permission in telegram_pending_permissions.values()
            ]
        }

    @app.post("/v1/telegram/config")
    async def telegram_config(request: Request) -> dict[str, Any]:
        payload = await _read_payload(request)
        for field, env_name in (
            ("token", "TELEGRAM_BOT_TOKEN"),
            ("agent_id", "MEMO_TELEGRAM_AGENT_ID"),
        ):
            value = payload.get(field)
            if isinstance(value, str):
                os.environ[env_name] = value.strip()
        if "agent_id" in payload and isinstance(payload.get("agent_id"), str):
            write_telegram_agent_file(payload["agent_id"].strip())
        if "allowed" in payload:
            os.environ["MEMO_TELEGRAM_ALLOWED"] = json.dumps(
                normalize_telegram_allowlist(payload.get("allowed"))
            )
        await stop_telegram_stream()
        ensure_telegram_stream()
        return telegram_status_payload()

    @app.post("/v1/telegram/messages", status_code=202)
    async def telegram_send_message_route(request: Request) -> dict[str, Any]:
        payload = await _read_payload(request)
        if not telegram_tool.configured:
            raise HTTPException(
                status_code=503, detail="Telegram is not configured."
            )
        chat_id = payload.get("chat_id")
        text = payload.get("text")
        if not isinstance(chat_id, (str, int)) or isinstance(chat_id, bool) or not str(chat_id).strip():
            raise HTTPException(status_code=422, detail="chat_id is required.")
        if not isinstance(text, str) or not text.strip():
            raise HTTPException(status_code=422, detail="text is required.")
        try:
            sent = await asyncio.to_thread(
                telegram_tool.client.send_message,
                chat_id=chat_id,
                text=text,
            )
            return sent
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    @app.get("/v1/desktop/preview")
    async def desktop_preview(
        request: Request, target: str = "local_vm"
    ) -> dict[str, Any]:
        if request.headers.get("x-memo-desktop") != "1":
            raise HTTPException(status_code=403, detail="Desktop preview denied.")
        try:
            if target not in {"local_vm", "vps"}:
                raise ValueError("Unknown virtual desktop target")
            capture = await ComputerSandboxTool(
                computer_target=target
            ).desktop.capture()
            return {"image": capture["image_url"]}
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail="Could not capture the shared virtual desktop.",
            ) from exc

    @app.get("/v1/composio/connections")
    async def composio_connections() -> dict[str, Any]:
        user_id = os.environ.get("MEMO_COMPOSIO_USER_ID")
        if not user_id:
            raise HTTPException(
                status_code=503, detail="Composio identity is unavailable"
            )
        try:
            return {"data": await asyncio.to_thread(composio.connections, user_id)}
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail="Could not load app connections. Try again shortly.",
            ) from exc

    @app.get("/v1/composio/toolkits")
    async def composio_toolkits(search: str = "") -> dict[str, Any]:
        try:
            return await asyncio.to_thread(composio.toolkits, search)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail="Could not search app integrations. Try again shortly.",
            ) from exc

    @app.delete("/v1/composio/connections/{connection_id}", status_code=204)
    async def composio_disconnect(connection_id: str) -> Response:
        user_id = os.environ.get("MEMO_COMPOSIO_USER_ID")
        if not user_id:
            raise HTTPException(
                status_code=503, detail="Composio identity is unavailable"
            )
        try:
            await asyncio.to_thread(composio.disconnect, user_id, connection_id)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=502, detail="Could not disconnect the app. Try again."
            ) from exc
        return Response(status_code=204)

    @app.post("/v1/composio/session-tools")
    async def composio_session_tools(request: Request) -> dict[str, Any]:
        payload = await request.json()
        try:
            user_id, toolkits = _composio_scope(payload)
            return await asyncio.to_thread(composio.session_tools, user_id, toolkits)
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    def _voice_allowed_tools(agent: dict[str, Any]) -> set[str]:
        configured = agent.get("allowedTools")
        if isinstance(configured, list):
            return {str(item) for item in configured}
        return {"browser", "computer", "integrations"}

    @app.post("/v1/voice/tools/call")
    async def voice_tool_call(request: Request) -> dict[str, Any]:
        """Run a Memo tool for Gemini Live voice mode."""
        payload = await _read_payload(request)
        agent = payload.get("agent")
        tool = payload.get("tool")
        arguments = payload.get("arguments", {})
        if not isinstance(agent, dict):
            raise HTTPException(status_code=422, detail="agent must be an object.")
        if not isinstance(tool, str) or not tool.strip():
            raise HTTPException(status_code=422, detail="tool must be a non-empty string.")
        if not isinstance(arguments, dict):
            raise HTTPException(status_code=422, detail="arguments must be an object.")
        tool = tool.strip()
        allowed = _voice_allowed_tools(agent)

        if tool == "browse_web":
            if "browser" not in allowed:
                raise HTTPException(
                    status_code=403,
                    detail="Browser tool is not allowed for this agent.",
                )
            try:
                result = await web_tool.execute(arguments)
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            except Exception as exc:
                raise HTTPException(
                    status_code=502, detail=f"Browser tool failed: {exc}"
                ) from exc
            return {"result": result}

        if tool in getattr(photon_tool, "names", set()):
            if not photon_tool.configured:
                raise HTTPException(
                    status_code=503, detail="Photon is not configured."
                )
            if not agent_has_photon(agent):
                raise HTTPException(
                    status_code=403,
                    detail="Photon is not enabled for this bot.",
                )
            try:
                result = await photon_tool.execute(tool, arguments)
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            except Exception as exc:
                raise HTTPException(
                    status_code=502, detail=f"Photon tool failed: {exc}"
                ) from exc
            return {"result": result}

        if tool in getattr(telegram_tool, "names", set()):
            if not telegram_tool.configured:
                raise HTTPException(
                    status_code=503, detail="Telegram is not configured."
                )
            if not agent_has_telegram(agent):
                raise HTTPException(
                    status_code=403,
                    detail="Telegram is not enabled for this bot.",
                )
            try:
                result = await telegram_tool.execute(tool, arguments)
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            except Exception as exc:
                raise HTTPException(
                    status_code=502, detail=f"Telegram tool failed: {exc}"
                ) from exc
            return {"result": result}

        if tool in {"composio_search_tools", "composio_execute"}:
            if "integrations" not in allowed or not agent.get("composioEnabled"):
                raise HTTPException(
                    status_code=403,
                    detail="Connected app tools are not enabled for this agent.",
                )
            try:
                user_id, toolkits = _composio_scope(
                    {
                        "user_id": agent.get("composioUserId"),
                        "toolkits": agent.get("composioToolkits", []),
                    }
                )
            except (ValueError, RuntimeError) as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            configured_tools = agent.get("allowedComposioTools", ["*"])
            allowed_composio = (
                {str(item) for item in configured_tools}
                if isinstance(configured_tools, list) and configured_tools
                else {"*"}
            )
            if tool == "composio_search_tools":
                query = str(arguments.get("query") or "").strip()
                if not query:
                    raise HTTPException(
                        status_code=422, detail="query is required."
                    )
                try:
                    search_tools = getattr(composio, "search_tools", None)
                    if callable(search_tools):
                        matches = await asyncio.to_thread(
                            search_tools,
                            user_id,
                            toolkits,
                            query,
                            None
                            if "*" in allowed_composio
                            else sorted(allowed_composio),
                        )
                    else:
                        session = await asyncio.to_thread(
                            composio.create_session, user_id, toolkits
                        )
                        tools = await asyncio.to_thread(session.tools)
                        if not isinstance(tools, list):
                            raise RuntimeError(
                                "Composio returned an invalid tool collection."
                            )

                        def _composio_name(item: object) -> str:
                            if not isinstance(item, dict):
                                return ""
                            function = item.get("function", item)
                            if not isinstance(function, dict):
                                return ""
                            name = function.get("name")
                            return name if isinstance(name, str) else ""

                        if "*" not in allowed_composio:
                            tools = [
                                item
                                for item in tools
                                if _composio_name(item) in allowed_composio
                            ]
                        query_lower = query.lower()
                        matches = [
                            item
                            for item in tools
                            if query_lower in json.dumps(item).lower()
                        ]
                except Exception as exc:
                    raise HTTPException(
                        status_code=502,
                        detail=f"Could not search connected apps: {exc}",
                    ) from exc
                matches = matches[:10]
                return {"result": {"tools": matches, "count": len(matches)}}

            slug = arguments.get("slug")
            if isinstance(slug, str) and "." in slug:
                slug = slug.rsplit(".", 1)[-1]
            if not isinstance(slug, str) or not slug.strip():
                raise HTTPException(
                    status_code=422, detail="slug is required."
                )
            slug = slug.strip()
            if "*" not in allowed_composio and slug not in allowed_composio:
                raise HTTPException(
                    status_code=403,
                    detail=f"Composio tool '{slug}' is not allowed for this agent.",
                )
            execute_arguments = arguments.get("arguments", {})
            if not isinstance(execute_arguments, dict):
                raise HTTPException(
                    status_code=422, detail="arguments must be an object."
                )
            toolkits_override = arguments.get("toolkits")
            if isinstance(toolkits_override, list) and toolkits_override:
                try:
                    user_id, toolkits = _composio_scope(
                        {
                            "user_id": agent.get("composioUserId"),
                            "toolkits": toolkits_override,
                        }
                    )
                except (ValueError, RuntimeError) as exc:
                    raise HTTPException(status_code=422, detail=str(exc)) from exc
            try:
                result = await asyncio.to_thread(
                    composio.execute,
                    user_id,
                    toolkits,
                    slug,
                    execute_arguments,
                )
            except (ValueError, RuntimeError) as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            except Exception as exc:
                raise HTTPException(
                    status_code=502, detail=f"Connected app tool failed: {exc}"
                ) from exc
            return {"result": result}

        raise HTTPException(
            status_code=404, detail=f"Unknown voice tool: {tool}"
        )

    @app.post("/v1/composio/execute")
    async def composio_execute(request: Request) -> Any:
        payload = await request.json()
        try:
            user_id, toolkits = _composio_scope(payload)
            slug = payload.get("slug")
            arguments = payload.get("arguments", {})
            if not isinstance(slug, str) or not slug:
                raise ValueError("slug must be a non-empty string")
            if not isinstance(arguments, dict):
                raise ValueError("arguments must be an object")
            return await asyncio.to_thread(
                composio.execute, user_id, toolkits, slug, arguments
            )
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.post("/v1/composio/authorize/{toolkit}")
    async def composio_authorize(toolkit: str) -> dict[str, str]:
        user_id = os.environ.get("MEMO_COMPOSIO_USER_ID")
        if not user_id:
            raise HTTPException(
                status_code=503, detail="Composio identity is unavailable"
            )
        try:
            return await asyncio.to_thread(composio.authorize, user_id, toolkit)
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            logging.getLogger("memo.composio").exception(
                "Composio authorization failed"
            )
            raise HTTPException(
                status_code=502,
                detail="App authorization failed. Try again shortly.",
            ) from exc

    @app.post("/v1/mcp/permission")
    async def mcp_computer_permission(request: Request) -> dict[str, bool]:
        """Ask the active chat stream to approve a tool or command call."""
        from .cli_runner import (
            grant_permission,
            has_permission_channel,
            has_permission_grant,
            publish_permission_event,
        )

        payload = await _read_payload(request)
        request_id = payload.get("request_id")
        if not isinstance(request_id, str) or not request_id.strip():
            raise HTTPException(status_code=400, detail="request_id is required.")
        request_id = request_id.strip()
        if not has_permission_channel(request_id):
            raise HTTPException(
                status_code=409,
                detail="No active approval stream for this request.",
            )
        if has_permission_grant(request_id):
            return {"allowed": True}
        command = payload.get("command")
        if not isinstance(command, str) or not command.strip():
            command = "View and control the desktop for this task"
        tool_name = payload.get("tool")
        if not isinstance(tool_name, str) or not tool_name.strip():
            tool_name = "tool"
        pending = approvals.create(
            {
                "kind": "computer_control",
                "tool": tool_name.strip(),
                "tool_call_id": str(
                    payload.get("tool_call_id") or f"mcp_{uuid.uuid4().hex}"
                ),
                "command": command.strip()[:500],
                "cwd": str(payload.get("cwd") or ""),
                "os_isolated": False,
            }
        )
        event = {
            "type": "memo.permission.requested",
            "permission": {"id": pending.id, **pending.details},
        }
        if not publish_permission_event(request_id, event):
            approvals.resolve(pending.id, False)
        allowed = await approvals.wait(pending.id)
        if allowed:
            grant_permission(request_id)
        return {"allowed": allowed}

    @app.post("/v1/permissions/{permission_id}")
    async def resolve_permission(
        permission_id: str,
        request: Request,
    ) -> dict[str, bool]:
        if (
            request.headers.get("x-memo-desktop") != "1"
            or request.headers.get("x-memo-computer-tools") != "1"
        ):
            raise HTTPException(status_code=403, detail="Permission resolution denied.")
        try:
            payload = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        if not isinstance(payload, dict) or not isinstance(
            payload.get("allowed"), bool
        ):
            raise HTTPException(
                status_code=400,
                detail="The allowed field must be a boolean.",
            )
        if not approvals.resolve(permission_id, payload["allowed"]):
            raise HTTPException(
                status_code=404,
                detail="Permission request is no longer pending.",
            )
        return {"resolved": True, "allowed": payload["allowed"]}

    @app.post("/v1/images/generations")
    async def image_generations() -> None:
        raise HTTPException(
            status_code=501,
            detail=(
                "Image generation is not configured. Image attachments for "
                "vision requests remain supported."
            ),
        )

    @app.post("/v1/audio/transcriptions")
    async def audio_transcriptions(
        file: UploadFile = File(...),
        model: str = Form("whisper-1"),
    ) -> dict[str, Any]:
        nonlocal speech_to_text
        cancel_speech_release()
        
        # Map legacy model names to OpenAI Whisper
        model_mapping = {
            "ink-whisper": "whisper-1",
            "faster-whisper": "whisper-1",
            "small.en": "whisper-1",
            "whisper-small": "whisper-1",
            "small": "whisper-1",
        }
        model = model_mapping.get(model, model)
        
        if model not in {
            "whisper-1",
        }:
            raise HTTPException(status_code=400, detail="Unsupported STT model.")

        suffix = Path(file.filename or "recording.webm").suffix or ".webm"
        handle, temporary_name = tempfile.mkstemp(prefix="memo-stt-", suffix=suffix)
        path = Path(temporary_name)
        try:
            total = 0
            with os.fdopen(handle, "wb") as output:
                while chunk := await file.read(1024 * 1024):
                    total += len(chunk)
                    if total > 25 * 1024 * 1024:
                        raise HTTPException(
                            status_code=413,
                            detail="Audio file exceeds the 25 MB limit.",
                        )
                    output.write(chunk)
            if total == 0:
                raise HTTPException(status_code=400, detail="Audio file is empty.")

            if speech_to_text is None:
                speech_to_text = (
                    OpenAI_STT(model=model)
                    if os.environ.get("VERCEL_GATEWAY_API_KEY")
                    else LocalWhisperSTT()
                )
            result = await run_in_threadpool(speech_to_text.transcribe, path)
            return {
                "text": result["transcript"],
                "language": result.get("language_code"),
            }
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Speech transcription failed: {exc}",
            ) from exc
        finally:
            await file.close()
            path.unlink(missing_ok=True)
            schedule_speech_release()

    @app.post("/v1/audio/transcriptions/prepare")
    async def prepare_audio_transcriptions() -> dict[str, Any]:
        nonlocal speech_to_text
        cancel_speech_release()
        if speech_to_text is None:
            speech_to_text = (
                OpenAI_STT(model="whisper-1")
                if os.environ.get("VERCEL_GATEWAY_API_KEY")
                else LocalWhisperSTT()
            )
        prepare = getattr(speech_to_text, "prepare", None)
        if not callable(prepare):
            return {"ready": True}
        try:
            result = await run_in_threadpool(prepare)
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Speech model preparation failed: {exc}",
            ) from exc
        return result if isinstance(result, dict) else {"ready": True}

    @app.post("/v1/audio/speech")
    async def audio_speech(request: Request) -> Response:
        nonlocal text_to_speech
        cancel_speech_release()
        try:
            payload = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        if not isinstance(payload, dict):
            raise HTTPException(status_code=400, detail="JSON body must be an object.")

        text = payload.get("input")
        if not isinstance(text, str) or not text.strip():
            raise HTTPException(
                status_code=400,
                detail="The input field must contain text.",
            )
        voice = payload.get("voice", "alloy")
        model = payload.get("model", "tts-1")
        if not isinstance(voice, str) or not voice.strip():
            voice = "alloy"
        if not isinstance(model, str) or not model.strip():
            model = "tts-1"
        voice = voice.strip()
        model = model.strip()

        try:
            if text_to_speech is None:
                use_openai = (
                    bool(os.environ.get("VERCEL_GATEWAY_API_KEY"))
                    and model != "pocket-tts"
                    and voice in OpenAI_TTS.SUPPORTED_VOICES
                )
                text_to_speech = (
                    OpenAI_TTS(voice=voice, model=model)
                    if use_openai
                    else LocalPocketTTS(voice="alba")
                )
            elif isinstance(text_to_speech, OpenAI_TTS) and (
                text_to_speech.voice != voice or text_to_speech.model != model
            ):
                text_to_speech = OpenAI_TTS(voice=voice, model=model)
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Speech synthesis failed: {exc}",
            ) from exc

        stream_speech = getattr(text_to_speech, "stream", None)
        if callable(stream_speech):
            stream = stream_speech(text)
            try:
                has_chunk, first_chunk = await run_in_threadpool(
                    _next_speech_chunk, stream
                )
            except Exception as exc:
                await run_in_threadpool(stream.close)
                schedule_speech_release()
                raise HTTPException(
                    status_code=502,
                    detail=f"Speech synthesis failed: {exc}",
                ) from exc
            if not has_chunk:
                await run_in_threadpool(stream.close)
                schedule_speech_release()
                raise HTTPException(
                    status_code=502,
                    detail="Speech synthesis returned no audio.",
                )

            async def stream_audio() -> AsyncIterator[bytes]:
                try:
                    yield first_chunk
                    async for chunk in iterate_in_threadpool(stream):
                        yield chunk
                finally:
                    try:
                        await run_in_threadpool(stream.close)
                    except Exception:
                        pass
                    schedule_speech_release()

            return StreamingResponse(
                stream_audio(),
                media_type="audio/wav",
                headers={
                    "Cache-Control": "no-store",
                    "X-Accel-Buffering": "no",
                },
            )

        try:
            audio_data = await run_in_threadpool(
                _synthesize_speech, text_to_speech, text
            )
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Speech synthesis failed: {exc}",
            ) from exc
        finally:
            schedule_speech_release()

        media_type = (
            "audio/wav" if audio_data[:4] == b"RIFF" else "audio/mpeg"
        )
        return Response(
            content=audio_data,
            media_type=media_type,
            headers={
                "Cache-Control": "no-store",
                "X-Accel-Buffering": "no",
            },
        )

    async def _read_payload(request: Request) -> dict[str, Any]:
        try:
            payload = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON body.") from exc
        if not isinstance(payload, dict):
            raise HTTPException(status_code=400, detail="JSON body must be an object.")
        return payload

    def _check_payload(payload: dict[str, Any]) -> None:
        if payload.get("model", settings.model_alias) != settings.model_alias:
            raise HTTPException(status_code=404, detail="Unknown model.")
        if "memo_agent" in payload:
            try:
                validate_agent_config(payload["memo_agent"])
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.post("/v1/responses")
    async def responses(request: Request):
        payload = await _read_payload(request)
        _check_payload(payload)
        return await _responses_reply(payload, request)

    async def _responses_reply(
        payload: dict[str, Any], request: Request
    ) -> Response:
        wants_stream = payload.get("stream") is True
        try:
            sdk_stream = await start_response(
                payload,
                allow_browser=request.headers.get("x-memo-internal-browser") != "1",
                allow_computer=request.headers.get("x-memo-computer-tools") == "1",
                interactive_permissions=wants_stream,
            )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=502, detail=f"Upstream model request failed: {exc}"
            ) from exc

        if not wants_stream:
            try:
                return JSONResponse(await sdk_stream.completed_response())
            except Exception as exc:
                raise HTTPException(
                    status_code=502, detail=f"Upstream stream failed: {exc}"
                ) from exc

        async def event_stream() -> AsyncIterator[str]:
            try:
                async for event in sdk_stream.events():
                    data = json.dumps(event, separators=(",", ":"))
                    yield f"data: {data}\n\n"
            except Exception as exc:
                error = {
                    "type": "error",
                    "error": {"message": f"Upstream stream failed: {exc}"},
                }
                yield f"data: {json.dumps(error, separators=(',', ':'))}\n\n"

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @app.post("/v1/chat/completions")
    async def chat_completions(request: Request):
        payload = await _read_payload(request)
        _check_payload(payload)
        return await _chat_reply(payload, request)

    async def _chat_reply(
        payload: dict[str, Any], request: Request
    ) -> Response:
        wants_stream = payload.get("stream") is True
        responses_payload = chat_to_responses(payload)
        try:
            sdk_stream = await start_response(
                responses_payload,
                allow_browser=request.headers.get("x-memo-internal-browser") != "1",
                allow_computer=request.headers.get("x-memo-computer-tools") == "1",
                interactive_permissions=wants_stream,
            )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=502, detail=f"Upstream model request failed: {exc}"
            ) from exc

        request_id = f"chatcmpl_{uuid.uuid4().hex}"
        if not wants_stream:
            try:
                completed = await sdk_stream.completed_response()
                return JSONResponse(
                    to_chat_completion(completed, settings.model_alias, request_id)
                )
            except Exception as exc:
                raise HTTPException(
                    status_code=502, detail=f"Upstream stream failed: {exc}"
                ) from exc

        include_usage = bool(payload.get("stream_options", {}).get("include_usage"))
        show_tool_events = request.headers.get("x-memo-desktop") == "1"

        async def chat_event_stream() -> AsyncIterator[str]:
            role_chunk = chat_chunk(
                request_id,
                settings.model_alias,
                delta={"role": "assistant", "content": ""},
            )
            yield f"data: {json.dumps(role_chunk, separators=(',', ':'))}\n\n"
            try:
                async for event in sdk_stream.events():
                    event_type = event.get("type")
                    if show_tool_events and event_type in {
                        "memo.tool_call.started",
                        "memo.tool_call.completed",
                    }:
                        tool_event = {
                            "object": "memo.tool_call",
                            "tool_call": event.get("tool_call", {}),
                        }
                        yield f"data: {json.dumps(tool_event, separators=(',', ':'))}\n\n"
                    elif show_tool_events and event_type == "memo.permission.requested":
                        permission_event = {
                            "object": "memo.permission_request",
                            "permission": event.get("permission", {}),
                        }
                        yield f"data: {json.dumps(permission_event, separators=(',', ':'))}\n\n"
                    elif show_tool_events and event_type == "memo.image.generated":
                        image_event = {
                            "object": "memo.image",
                            "image": event.get("image", {}),
                        }
                        yield f"data: {json.dumps(image_event, separators=(',', ':'))}\n\n"
                    elif event_type == "response.output_text.delta":
                        delta = event.get("delta", "")
                        chunk = chat_chunk(
                            request_id,
                            settings.model_alias,
                            delta={"content": delta},
                        )
                        yield f"data: {json.dumps(chunk, separators=(',', ':'))}\n\n"
                    elif event_type == "response.completed":
                        final_chunk = chat_chunk(
                            request_id,
                            settings.model_alias,
                            delta={},
                            finish_reason="stop",
                        )
                        yield f"data: {json.dumps(final_chunk, separators=(',', ':'))}\n\n"
                        if include_usage:
                            response = event.get("response", {})
                            usage_chunk = chat_chunk(
                                request_id, settings.model_alias, delta={}
                            )
                            usage_chunk["choices"] = []
                            usage_chunk["usage"] = chat_usage(response)
                            yield f"data: {json.dumps(usage_chunk, separators=(',', ':'))}\n\n"
                        break
                yield "data: [DONE]\n\n"
            except Exception as exc:
                error = {
                    "error": {
                        "message": f"Upstream stream failed: {exc}",
                        "type": "server_error",
                        "param": None,
                        "code": None,
                    }
                }
                yield f"data: {json.dumps(error, separators=(',', ':'))}\n\n"
                yield "data: [DONE]\n\n"

        return StreamingResponse(
            chat_event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    def _api_bot(command: str) -> dict[str, Any] | None:
        slug = store_bot_slug(command)
        for agent in agents.list():
            bot = agent_bot(agent)
            if bot.get("exposeApi") is not True:
                continue
            candidates = {
                store_bot_slug(str(agent.get("name") or "")),
                store_bot_slug(str(bot.get("command") or "")),
            }
            if slug in candidates:
                return agent
        return None

    def _require_api_bot(command: str) -> dict[str, Any]:
        bot = _api_bot(command)
        if bot is None:
            raise HTTPException(status_code=404, detail="Unknown bot.")
        return bot

    def _bot_agent(bot: dict[str, Any]) -> dict[str, Any]:
        config = agent_bot(bot)
        model = str(config.get("model") or "").strip() or str(
            bot.get("model") or ""
        ).strip()
        return {
            "id": bot.get("id"),
            "cli": str(bot.get("cli") or "codex"),
            "model": model or settings.upstream_model,
            "name": str(bot.get("name") or "").strip(),
            "isChiefOfStaff": bot.get("isChiefOfStaff") is True,
            "allowedTools": config.get("allowedTools")
            or ["browser", "computer", "integrations"],
            "composioEnabled": "integrations"
            in (
                config.get("allowedTools")
                or ["browser", "computer", "integrations"]
            ),
            "permissionMode": config.get("permissionMode") or "always_ask",
            "allowedComposioTools": config.get("allowedComposioTools") or ["*"],
            "allowedMcpServers": config.get("allowedMcpServers") or [],
        }

    @app.get("/bot/{command}/v1/models")
    async def bot_models(command: str):
        bot = _require_api_bot(command)
        config = agent_bot(bot)
        model = (
            str(config.get("model") or "").strip()
            or str(bot.get("model") or "").strip()
            or settings.upstream_model
        )
        return {
            "object": "list",
            "data": [
                {
                    "id": model,
                    "object": "model",
                    "created": int(time.time()),
                    "owned_by": "memo",
                    "bot": str(bot.get("name", "")).strip(),
                }
            ],
        }

    @app.post("/bot/{command}/v1/responses")
    async def bot_responses(command: str, request: Request):
        bot = _require_api_bot(command)
        payload = await _read_payload(request)
        payload["model"] = settings.model_alias
        payload["instructions"] = bot_prompt(bot)
        payload["memo_agent"] = _bot_agent(bot)
        _check_payload(payload)
        return await _responses_reply(payload, request)

    @app.post("/bot/{command}/v1/chat/completions")
    async def bot_chat_completions(command: str, request: Request):
        bot = _require_api_bot(command)
        payload = await _read_payload(request)
        payload["model"] = settings.model_alias
        payload["memo_agent"] = _bot_agent(bot)
        messages = payload.get("messages")
        if isinstance(messages, list):
            payload["messages"] = [
                {"role": "system", "content": bot_prompt(bot)},
                *messages,
            ]
        _check_payload(payload)
        return await _chat_reply(payload, request)

    @app.post("/v1/browser/tool")
    async def browser_tool_call(request: Request):
        """Run browse_web against the shared Stagehand browser from any client."""

        payload = await _read_payload(request)
        arguments = payload.get("arguments")
        if arguments is None:
            arguments = {"task": payload.get("task")}
        if not isinstance(arguments, dict):
            raise HTTPException(
                status_code=422, detail="arguments must be an object."
            )
        try:
            return await web_tool.execute(arguments)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    @app.post("/v1/browser/panel/start")
    async def browser_panel_start():
        try:
            state = await get_shared_browser().panel_start()
        except Exception as exc:
            logging.getLogger("memo.browser").warning(
                "Browser start failed.", exc_info=True
            )
            raise HTTPException(
                status_code=503,
                detail=str(exc) or "Could not start the browser.",
            ) from exc
        return {"ok": True, **state}

    @app.post("/v1/browser/panel/command")
    async def browser_panel_command(request: Request):
        payload = await _read_payload(request)
        command = payload.get("command")
        value = payload.get("value")
        if not isinstance(command, str) or command not in {
            "navigate",
            "back",
            "forward",
            "reload",
            "home",
        }:
            raise HTTPException(status_code=400, detail="Unknown browser command.")
        try:
            state = await get_shared_browser().panel_command(command, value)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            logging.getLogger("memo.browser").warning(
                "Browser command failed: %s", command, exc_info=True
            )
            raise HTTPException(
                status_code=503,
                detail=str(exc) or "The browser action failed.",
            ) from exc
        return {"ok": True, **state}

    @app.websocket("/v1/browser/panel/stream")
    async def browser_panel_stream(websocket: WebSocket) -> None:
        await websocket.accept()
        try:
            await get_shared_browser().stream_websocket(websocket)
        except WebSocketDisconnect:
            pass
        except Exception as exc:
            logging.getLogger("memo.browser").debug(
                "Browser stream ended: %s", exc
            )
            try:
                await websocket.close(1011)
            except Exception:
                pass

    @app.websocket("/v1/realtime")
    async def realtime_websocket(websocket: WebSocket) -> None:
        """OpenAI Realtime API (GPT Live) WebSocket proxy via Vercel AI Gateway."""
        await websocket.accept()
        try:
            await proxy_realtime_websocket(websocket)
        except WebSocketDisconnect:
            pass
        except Exception as exc:
            logging.getLogger("memo.realtime").error(f"Realtime WebSocket error: {exc}")
            await websocket.close(4000, f"Server error: {exc}")

    return app
