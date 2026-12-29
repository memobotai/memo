from __future__ import annotations

import os
import tempfile
from pathlib import Path
from unittest import TestCase

from fastapi.testclient import TestClient

from utils.gateway.agents import AgentStore
from utils.gateway.api import create_app
from utils.gateway.composio_tools import ComposioTools
from utils.gateway.settings import GatewaySettings

os.environ.setdefault("MEMO_GATEWAY_TOKEN", "test-token")
AUTH_HEADERS = {"Authorization": "Bearer test-token"}


class AgentStoreTests(TestCase):
    def test_gateway_seeds_chief_of_staff_once_and_respects_deletion(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "agents.json"
            store = AgentStore(path)
            store.ensure_default_agents()

            profiles = store.list()
            self.assertEqual(len(profiles), 1)
            self.assertEqual(profiles[0]["id"], "chief-of-staff")
            self.assertEqual(profiles[0]["role"], "Chief of Staff")
            self.assertTrue(profiles[0]["isChiefOfStaff"])
            self.assertIn("prioritize goals", profiles[0]["instructions"])

            self.assertTrue(store.delete("chief-of-staff"))
            reloaded = AgentStore(path)
            reloaded.ensure_default_agents()
            self.assertEqual(reloaded.list(), [])

    def test_only_one_agent_can_be_designated_chief_of_staff(self) -> None:
        store = AgentStore()
        first = store.create(
            {
                "name": "First",
                "role": "Worker",
                "instructions": "Work.",
                "cli": "codex",
                "model": "gpt-5.6-luna",
                "color": "blue",
            }
        )
        second = store.create(
            {
                "name": "Second",
                "role": "Worker",
                "instructions": "Work.",
                "cli": "codex",
                "model": "gpt-5.6-luna",
                "color": "green",
            }
        )
        store.update(first["id"], {"isChiefOfStaff": True})
        store.update(second["id"], {"isChiefOfStaff": True})
        leadership = {
            agent["id"]: agent["isChiefOfStaff"] for agent in store.list()
        }
        self.assertFalse(leadership[first["id"]])
        self.assertTrue(leadership[second["id"]])

    def test_agents_are_persisted_and_builtin_cannot_be_deleted(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "agents.json"
            store = AgentStore(path)
            created = store.create(
                {
                    "name": "Reviewer",
                    "role": "Code reviewer",
                    "instructions": "Review changes carefully.",
                    "cli": "claude",
                    "model": "sonnet",
                    "color": "blue",
                }
            )

            reloaded = AgentStore(path)
            self.assertEqual(reloaded.list()[0]["id"], created["id"])
            self.assertEqual(reloaded.list()[0]["computerTarget"], "host")
            updated = reloaded.update(created["id"], {"computerTarget": "virtual"})
            self.assertEqual(updated["computerTarget"], "local_vm")
            self.assertEqual(AgentStore(path).list()[0]["computerTarget"], "local_vm")
            updated = reloaded.update(created["id"], {"computerTarget": "vps"})
            self.assertEqual(updated["computerTarget"], "vps")
            for target in ("auto", "host", "browser"):
                updated = reloaded.update(created["id"], {"computerTarget": target})
                self.assertEqual(updated["computerTarget"], target)
            with self.assertRaises(ValueError):
                reloaded.delete("memo")

    def test_empty_store_personality_migration_and_last_agent_deletion(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "agents.json"
            store = AgentStore(path)
            self.assertEqual(store.list(), [])
            legacy = {
                "id": "legacy",
                "name": "Nova",
                "role": "Partner",
                "instructions": "Think clearly.",
                "cli": "codex",
                "model": "test",
                "color": "green",
            }
            agent = store.create(legacy)
            self.assertEqual(agent["style"], "balanced")
            self.assertEqual(agent["soul"], "Think clearly.")
            self.assertEqual(store.create(legacy), agent)
            self.assertEqual(len(store.list()), 1)
            self.assertTrue(AgentStore(path).delete("legacy"))
            self.assertEqual(AgentStore(path).list(), [])
            custom = {
                **legacy,
                "id": "custom",
                "description": "My writing partner",
                "style": "playful",
                "soul": "Be creative and honest.",
            }
            AgentStore(path).create(custom)
            saved = AgentStore(path).list()[0]
            self.assertEqual(saved["description"], custom["description"])
            self.assertEqual(saved["style"], custom["style"])
            self.assertEqual(saved["soul"], custom["soul"])

    def test_agent_crud_api(self) -> None:
        with TestClient(
            create_app(GatewaySettings(), agent_store=AgentStore()),
            headers=AUTH_HEADERS,
        ) as client:
            response = client.post(
                "/v1/agents",
                json={
                    "name": "Local",
                    "role": "Local model",
                    "instructions": "Work locally.",
                    "cli": "ollama",
                    "model": "qwen3",
                    "color": "green",
                },
            )
            self.assertEqual(response.status_code, 201)
            agent_id = response.json()["id"]
            profiles = client.get("/v1/agents").json()["data"]
            self.assertEqual(len(profiles), 2)
            self.assertIn("chief-of-staff", [profile["id"] for profile in profiles])
            updated = client.patch(
                f"/v1/agents/{agent_id}",
                json={"computerTarget": "virtual"},
            )
            self.assertEqual(updated.status_code, 200)
            self.assertEqual(updated.json()["computerTarget"], "local_vm")
            denied = client.post(
                f"/v1/agents/{agent_id}/delegate",
                json={
                    "target_agent_id": "chief-of-staff",
                    "task": "Do work.",
                },
            )
            self.assertEqual(denied.status_code, 403)
            self.assertEqual(client.delete(f"/v1/agents/{agent_id}").status_code, 204)
            self.assertEqual(client.delete("/v1/agents/memo").status_code, 409)

    def test_agent_avatar_url_is_persisted_updated_and_cleared(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "agents.json"
            avatar = "data:image/webp;base64,AAAA"
            store = AgentStore(path)
            created = store.create(
                {
                    "name": "Analyst",
                    "role": "Analyst",
                    "instructions": "Analyze data.",
                    "cli": "codex",
                    "model": "gpt-5.6-luna",
                    "color": "blue",
                    "avatarUrl": avatar,
                }
            )
            self.assertEqual(created["avatarUrl"], avatar)
            self.assertEqual(AgentStore(path).list()[0]["avatarUrl"], avatar)
            updated = store.update(
                created["id"], {"avatarUrl": "https://example.com/avatar.png"}
            )
            self.assertEqual(
                updated["avatarUrl"], "https://example.com/avatar.png"
            )
            cleared = store.update(created["id"], {"avatarUrl": None})
            self.assertNotIn("avatarUrl", cleared)
            self.assertNotIn("avatarUrl", AgentStore(path).list()[0])
            with self.assertRaises(ValueError):
                store.create(
                    {
                        "name": "Unsafe",
                        "role": "Worker",
                        "instructions": "Work.",
                        "cli": "codex",
                        "model": "gpt-5.6-luna",
                        "color": "blue",
                        "avatarUrl": "javascript:alert(1)",
                    }
                )

    def test_agent_avatar_url_is_returned_by_the_agents_api(self) -> None:
        with TestClient(
            create_app(GatewaySettings(), agent_store=AgentStore()),
            headers=AUTH_HEADERS,
        ) as client:
            avatar = "data:image/webp;base64,BBBB"
            created = client.post(
                "/v1/agents",
                json={
                    "name": "Researcher",
                    "role": "Researcher",
                    "instructions": "Research topics.",
                    "cli": "codex",
                    "model": "gpt-5.6-luna",
                    "color": "green",
                    "avatarUrl": avatar,
                },
            )
            self.assertEqual(created.status_code, 201)
            agent_id = created.json()["id"]
            profiles = client.get("/v1/agents").json()["data"]
            profile = next(item for item in profiles if item["id"] == agent_id)
            self.assertEqual(profile["avatarUrl"], avatar)
            cleared = client.patch(
                f"/v1/agents/{agent_id}", json={"avatarUrl": ""}
            )
            self.assertEqual(cleared.status_code, 200)
            self.assertNotIn("avatarUrl", cleared.json())

    def test_composio_session_tools_and_execution_api(self) -> None:
        class Session:
            session_id = "session_1"

            def tools(self):
                return [{"type": "function", "function": {"name": "TEST_TOOL"}}]

            def execute(self, slug, *, arguments):
                return {"slug": slug, "arguments": arguments}

        class Client:
            class Sessions:
                @staticmethod
                def create(**_kwargs):
                    return Session()

            sessions = Sessions()

        app = create_app(
            GatewaySettings(),
            agent_store=AgentStore(),
            composio_tools=ComposioTools(Client()),
        )
        with TestClient(app, headers=AUTH_HEADERS) as client:
            tools = client.post(
                "/v1/composio/session-tools",
                json={"user_id": "user_1", "toolkits": ["GitHub"]},
            )
            self.assertEqual(tools.status_code, 200)
            self.assertEqual(tools.json()["session_id"], "session_1")
            result = client.post(
                "/v1/composio/execute",
                json={
                    "user_id": "user_1",
                    "toolkits": ["github"],
                    "slug": "TEST_TOOL",
                    "arguments": {"value": 1},
                },
            )
            self.assertEqual(result.json()["slug"], "TEST_TOOL")
