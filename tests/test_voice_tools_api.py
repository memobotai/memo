import os
from unittest import TestCase

from fastapi.testclient import TestClient

from utils.gateway.api import create_app
from utils.gateway.settings import GatewaySettings

os.environ.setdefault("MEMO_GATEWAY_TOKEN", "test-token")
AUTH_HEADERS = {"Authorization": "Bearer test-token"}


class FakeBrowserTool:
    name = "browse_web"

    def __init__(self) -> None:
        self.calls: list[dict] = []

    async def execute(self, arguments: dict) -> dict:
        self.calls.append(arguments)
        return {"output": f"opened {arguments.get('task', '')}"}


class FakeSession:
    def tools(self) -> list[dict]:
        return [
            {"function": {"name": "GMAIL_SEND_EMAIL", "description": "Send email"}},
            {"function": {"name": "SLACK_POST_MESSAGE", "description": "Post message"}},
        ]


class FakeComposio:
    def __init__(self) -> None:
        self.executed: list[tuple] = []

    def create_session(self, user_id: str, toolkits: list[str]) -> FakeSession:
        return FakeSession()

    def execute(
        self,
        user_id: str,
        toolkits: tuple[str, ...],
        slug: str,
        arguments: dict,
    ) -> dict:
        self.executed.append((user_id, toolkits, slug, arguments))
        return {"ok": True, "slug": slug}


def agent_payload(**overrides) -> dict:
    return {
        "id": "memo",
        "cli": "codex",
        "model": "gpt-5.6-luna",
        "allowedTools": ["browser", "computer", "integrations"],
        "composioEnabled": True,
        "composioUserId": "memo_user",
        "composioToolkits": ["gmail", "slack"],
        "allowedComposioTools": ["*"],
        **overrides,
    }


class VoiceToolsApiTests(TestCase):
    def setUp(self) -> None:
        self.browser = FakeBrowserTool()
        self.composio = FakeComposio()
        self.client = TestClient(
            create_app(
                GatewaySettings(computer_enabled=True),
                browser_tool=self.browser,
                composio_tools=self.composio,
            ),
            headers=AUTH_HEADERS,
        )

    def test_browse_web_runs_for_allowed_agent(self) -> None:
        response = self.client.post(
            "/v1/voice/tools/call",
            json={
                "tool": "browse_web",
                "arguments": {"task": "open example.com"},
                "agent": agent_payload(),
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json()["result"], {"output": "opened open example.com"}
        )
        self.assertEqual(self.browser.calls[0]["task"], "open example.com")

    def test_browse_web_is_denied_when_agent_disallows_browser(self) -> None:
        response = self.client.post(
            "/v1/voice/tools/call",
            json={
                "tool": "browse_web",
                "arguments": {"task": "open example.com"},
                "agent": agent_payload(allowedTools=["computer"]),
            },
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.browser.calls, [])

    def test_composio_search_and_execute_respect_agent_scope(self) -> None:
        search = self.client.post(
            "/v1/voice/tools/call",
            json={
                "tool": "composio_search_tools",
                "arguments": {"query": "email"},
                "agent": agent_payload(allowedComposioTools=["GMAIL_SEND_EMAIL"]),
            },
        )
        self.assertEqual(search.status_code, 200)
        result = search.json()["result"]
        self.assertEqual(result["count"], 1)
        self.assertEqual(
            result["tools"][0]["function"]["name"], "GMAIL_SEND_EMAIL"
        )

        denied = self.client.post(
            "/v1/voice/tools/call",
            json={
                "tool": "composio_execute",
                "arguments": {"slug": "SLACK_POST_MESSAGE", "arguments": {}},
                "agent": agent_payload(
                    allowedComposioTools=["GMAIL_SEND_EMAIL"]
                ),
            },
        )
        self.assertEqual(denied.status_code, 403)

        executed = self.client.post(
            "/v1/voice/tools/call",
            json={
                "tool": "composio_execute",
                "arguments": {
                    "slug": "GMAIL_SEND_EMAIL",
                    "arguments": {"to": "a@example.com"},
                },
                "agent": agent_payload(
                    allowedComposioTools=["GMAIL_SEND_EMAIL"]
                ),
            },
        )
        self.assertEqual(executed.status_code, 200)
        self.assertEqual(
            executed.json()["result"], {"ok": True, "slug": "GMAIL_SEND_EMAIL"}
        )
        self.assertEqual(self.composio.executed[0][2], "GMAIL_SEND_EMAIL")
        self.assertEqual(self.composio.executed[0][3], {"to": "a@example.com"})

    def test_composio_tools_require_integrations_enabled(self) -> None:
        response = self.client.post(
            "/v1/voice/tools/call",
            json={
                "tool": "composio_search_tools",
                "arguments": {"query": "email"},
                "agent": agent_payload(composioEnabled=False),
            },
        )
        self.assertEqual(response.status_code, 403)

    def test_unknown_or_invalid_voice_tool_requests(self) -> None:
        unknown = self.client.post(
            "/v1/voice/tools/call",
            json={
                "tool": "run_command",
                "arguments": {},
                "agent": agent_payload(),
            },
        )
        self.assertEqual(unknown.status_code, 404)

        invalid = self.client.post(
            "/v1/voice/tools/call",
            json={"tool": "browse_web", "arguments": {"task": "x"}},
        )
        self.assertEqual(invalid.status_code, 422)
