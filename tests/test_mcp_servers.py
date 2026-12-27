from __future__ import annotations

import os
import tempfile
from pathlib import Path
from unittest import TestCase

from fastapi.testclient import TestClient

from utils.gateway.agents import AgentStore
from utils.gateway.api import create_app
from utils.gateway.mcp_servers import McpServerStore
from utils.gateway.settings import GatewaySettings

os.environ.setdefault("MEMO_GATEWAY_TOKEN", "test-token")
AUTH_HEADERS = {"Authorization": "Bearer test-token"}


class McpServerStoreTests(TestCase):
    def test_store_persists_valid_servers_and_resolves_allowed_ids(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "mcp-servers.json"
            store = McpServerStore(path)
            local = store.create(
                {
                    "name": "Filesystem",
                    "transport": "stdio",
                    "command": "npx",
                    "args": ["-y", "@modelcontextprotocol/server-filesystem"],
                    "env": {"ROOT": "/tmp"},
                }
            )
            remote = store.create(
                {
                    "name": "Remote",
                    "transport": "http",
                    "url": "https://example.com/mcp",
                    "headers": {"Authorization": "Bearer token"},
                    "enabled": False,
                }
            )
            self.assertEqual(local["id"], "filesystem")
            self.assertEqual(remote["id"], "remote")

            reloaded = McpServerStore(path)
            self.assertEqual(len(reloaded.list()), 2)
            resolved = reloaded.resolve(["filesystem", "remote", "missing"])
            self.assertEqual([server["id"] for server in resolved], ["filesystem"])
            updated = reloaded.update("remote", {"enabled": True})
            self.assertTrue(updated["enabled"])
            self.assertEqual(
                [server["id"] for server in reloaded.resolve(["remote"])],
                ["remote"],
            )
            self.assertTrue(reloaded.delete("filesystem"))
            self.assertEqual(len(McpServerStore(path).list()), 1)

    def test_store_rejects_invalid_and_reserved_servers(self) -> None:
        store = McpServerStore()
        with self.assertRaises(ValueError):
            store.create({"name": "memo", "command": "echo"})
        with self.assertRaises(ValueError):
            store.create({"name": "Local", "transport": "stdio"})
        with self.assertRaises(ValueError):
            store.create(
                {"name": "Bad URL", "transport": "sse", "url": "ftp://example.com"}
            )
        with self.assertRaises(ValueError):
            store.create(
                {
                    "name": "Bad env",
                    "command": "echo",
                    "env": {"ONLY_KEY": 1},
                }
            )

    def test_mcp_server_crud_api(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = McpServerStore(Path(directory) / "mcp-servers.json")
            app = create_app(
                GatewaySettings(),
                agent_store=AgentStore(),
                mcp_server_store=store,
            )
            with TestClient(app, headers=AUTH_HEADERS) as client:
                created = client.post(
                    "/v1/mcp-servers",
                    json={
                        "name": "Docs",
                        "transport": "stdio",
                        "command": "docs-mcp",
                        "args": ["--readonly"],
                    },
                )
                self.assertEqual(created.status_code, 201)
                self.assertEqual(created.json()["id"], "docs")
                listed = client.get("/v1/mcp-servers").json()["data"]
                self.assertEqual([item["id"] for item in listed], ["docs"])
                updated = client.patch(
                    "/v1/mcp-servers/docs",
                    json={"enabled": False},
                )
                self.assertEqual(updated.status_code, 200)
                self.assertFalse(updated.json()["enabled"])
                self.assertEqual(
                    client.delete("/v1/mcp-servers/docs").status_code, 204
                )
                self.assertEqual(
                    client.delete("/v1/mcp-servers/docs").status_code, 404
                )
