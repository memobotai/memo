"""Run an agent's Composio tools and continue the model with their results."""

from __future__ import annotations

import asyncio
from typing import Any

from .composio_tools import ComposioTools, as_object
from .sdk import ModelSDK, SDKResponseStream


def tool_name(tool: dict[str, Any]) -> str:
    return tool.get("function", tool).get("name", "")


class ComposioToolAdapter:
    """Expose the allowed Composio session tools inside the Memo tool loop."""

    def __init__(
        self,
        session: Any,
        composio: ComposioTools,
        user_id: str,
        toolkits: list[str],
        tools: list[dict[str, Any]],
    ) -> None:
        self._session = session
        self._composio = composio
        self._user_id = user_id
        self._toolkits = toolkits
        self.names = {tool_name(tool) for tool in tools} - {""}
        self.responses_definitions = tools

    async def execute(
        self, name: str, arguments: dict[str, Any]
    ) -> dict[str, Any]:
        try:
            result = as_object(
                await asyncio.to_thread(
                    self._session.execute, name, arguments=arguments
                )
            )
        except Exception as exc:
            result = {
                "error": "Integration request failed. Check the app connection and try again."
            }
            message = str(exc).casefold()
            if len(self._toolkits) == 1 and any(
                marker in message
                for marker in (
                    "auth",
                    "connect",
                    "sign in",
                    "account",
                    "unauthorized",
                )
            ):
                try:
                    authorization = await asyncio.to_thread(
                        self._composio.authorize,
                        self._user_id,
                        self._toolkits[0],
                    )
                    result.update(
                        memo_sign_in_url=authorization["redirect_url"],
                        toolkit=self._toolkits[0],
                        error=f"Sign in to {self._toolkits[0]} to continue.",
                    )
                except Exception:
                    pass
            return result
        if isinstance(result, dict):
            return result
        return {"result": result}


async def create_composio_tool(
    composio: ComposioTools,
    user_id: str,
    toolkits: list[str],
    *,
    allowed_tools: list[str] | None = None,
) -> ComposioToolAdapter:
    session = await asyncio.to_thread(composio.create_session, user_id, toolkits)
    tools = await asyncio.to_thread(session.tools)
    if not isinstance(tools, list) or not all(isinstance(tool, dict) for tool in tools):
        raise RuntimeError("Composio returned an invalid tool collection.")
    available = {tool_name(tool) for tool in tools} - {""}
    configured = set(["*"] if allowed_tools is None else allowed_tools)
    allowed = available if "*" in configured else available & configured
    selected = [tool for tool in tools if tool_name(tool) in allowed]
    return ComposioToolAdapter(session, composio, user_id, toolkits, selected)


async def composio_tool_turn(
    sdk: ModelSDK,
    payload: dict[str, Any],
    composio: ComposioTools,
    user_id: str,
    toolkits: list[str],
    *,
    allowed_tools: list[str] | None = None,
    browser_tool: Any | None = None,
    computer_tool: Any | None = None,
    photon_tool: Any | None = None,
    telegram_tool: Any | None = None,
    permission_broker: Any | None = None,
    permission_mode: str = "always_ask",
) -> SDKResponseStream:
    from utils.tools.computer_turn import agent_tool_events

    toolset = await create_composio_tool(
        composio, user_id, toolkits, allowed_tools=allowed_tools
    )
    return SDKResponseStream(
        agent_tool_events(
            sdk,
            payload,
            browser_tool=browser_tool,
            computer_tool=computer_tool,
            photon_tool=photon_tool,
            telegram_tool=telegram_tool,
            composio_tool=toolset,
            permission_broker=permission_broker,
            permission_mode=permission_mode,
        )
    )
