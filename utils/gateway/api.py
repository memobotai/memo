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

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile, WebSocket
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from starlette.concurrency import iterate_in_threadpool

from utils.codex_auth import CodexAuth
from utils.provider_transport import PROVIDERS, close_http_client
from utils.bots import (
    agent_bot,
    bot_prompt,
    bot_slug as store_bot_slug,
)
from utils.gateway.realtime import proxy_realtime_websocket
from utils.tools.browser import BrowserUseTool
from utils.tools.computer import ComputerSandboxTool
from utils.tools.computer_turn import agent_tool_events
from utils.tools.permissions import PermissionBroker
from utils.tools.openai_speech import OpenAI_STT, OpenAI_TTS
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
from .cli_backends import CLI_BACKENDS, validate_agent_config
from .composio_tools import ComposioTools
from .composio_turn import composio_tool_turn
from .mcp_servers import McpServerStore
from .router import ModelRouter
from .sdk import ModelSDK
from .settings import GatewaySettings

# Model ids already qualified for a direct provider (`openrouter/...`,
# `chatgpt/...`) bypass CLI-backend prefixing.
_MODEL_PROVIDER_PREFIXES = set(PROVIDERS) | {"chatgpt"}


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
    ):
        agent = payload.get("memo_agent", {})
        configured_tools = agent.get("allowedTools")
        allowed_tools = (
            set(configured_tools)
            if isinstance(configured_tools, list)
            else {"browser", "computer", "integrations"}
        )
        allow_browser = allow_browser and "browser" in allowed_tools
        allow_computer = allow_computer and "computer" in allowed_tools
        if agent.get("composioEnabled") and "integrations" in allowed_tools:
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
            )
        computer_enabled = allow_computer and settings.computer_enabled
        if allow_browser or computer_enabled:
            from .sdk import SDKResponseStream

            return SDKResponseStream(
                agent_tool_events(
                    sdk,
                    payload,
                    browser_tool=web_tool if allow_browser else None,
                    computer_tool=computer_for(payload) if computer_enabled else None,
                    permission_broker=(approvals if interactive_permissions else None),
                    permission_mode=agent.get("permissionMode", "always_ask"),
                )
            )
        return await sdk.responses(payload)

    async def start_response(
        payload: dict[str, Any],
        *,
        allow_browser: bool = True,
        allow_computer: bool = False,
        interactive_permissions: bool = False,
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
        try:
            yield
        finally:
            if warmup_task is not None and not warmup_task.done():
                warmup_task.cancel()
            cancel_speech_release()
            await release_owned_speech_models()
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
                    session = await asyncio.to_thread(
                        composio.create_session, user_id, toolkits
                    )
                    tools = await asyncio.to_thread(session.tools)
                except Exception as exc:
                    raise HTTPException(
                        status_code=502,
                        detail=f"Could not search connected apps: {exc}",
                    ) from exc
                if not isinstance(tools, list):
                    raise HTTPException(
                        status_code=502,
                        detail="Composio returned an invalid tool collection.",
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
                ][:10]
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
        pending = approvals.create(
            {
                "kind": "computer_control",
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
            "cli": str(bot.get("cli") or "codex"),
            "model": model or settings.upstream_model,
            "name": str(bot.get("name") or "").strip(),
            "isChiefOfStaff": bot.get("isChiefOfStaff") is True,
            "allowedTools": config.get("allowedTools")
            or ["browser", "computer", "integrations"],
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
