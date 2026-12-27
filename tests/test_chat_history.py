from __future__ import annotations

import os
import sqlite3
import tempfile
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from utils.gateway.api import create_app
from utils.gateway.settings import GatewaySettings

os.environ.setdefault("MEMO_GATEWAY_TOKEN", "test-token")
AUTH_HEADERS = {"Authorization": "Bearer test-token"}


class ChatHistoryTests(TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._database = Path(self._tmp.name) / "chat-history.sqlite"
        self._env = patch.dict(
            os.environ, {"MEMO_CHAT_DATABASE": str(self._database)}
        )
        self._env.start()

    def tearDown(self) -> None:
        self._env.stop()
        self._tmp.cleanup()

    def _client(self) -> TestClient:
        return TestClient(create_app(GatewaySettings()), headers=AUTH_HEADERS)

    def test_key_value_round_trip_list_and_delete(self) -> None:
        key = "memo.agent.memo.threads"
        with self._client() as client:
            missing = client.get(f"/v1/chat-history/{key}")
            self.assertEqual(missing.status_code, 404)
            saved = client.put(
                f"/v1/chat-history/{key}",
                json={"value": '[{"remoteId":"t1","status":"regular"}]'},
            )
            self.assertEqual(saved.status_code, 200)
            fetched = client.get(f"/v1/chat-history/{key}")
            self.assertEqual(fetched.status_code, 200)
            self.assertEqual(
                fetched.json()["value"],
                '[{"remoteId":"t1","status":"regular"}]',
            )
            listed = client.get("/v1/chat-history", params={"prefix": "memo.agent."})
            self.assertEqual(listed.status_code, 200)
            self.assertEqual([row["key"] for row in listed.json()["data"]], [key])
            cleared = client.delete(
                "/v1/chat-history", params={"prefix": "memo.agent."}
            )
            self.assertEqual(cleared.status_code, 204)
            self.assertEqual(client.get(f"/v1/chat-history/{key}").status_code, 404)

    def test_phone_reads_rows_written_by_the_desktop_schema(self) -> None:
        database = sqlite3.connect(self._database)
        database.execute(
            """
            CREATE TABLE chat_storage (
              key TEXT PRIMARY KEY,
              value TEXT NOT NULL,
              updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        database.execute(
            "INSERT INTO chat_storage (key, value) VALUES (?, ?)",
            ("memo.agent.memomessages:t1", '{"messages":[]}'),
        )
        database.commit()
        database.close()

        with self._client() as client:
            response = client.get(
                "/v1/chat-history/memo.agent.memomessages%3At1"
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["value"], '{"messages":[]}')

    def test_rejects_invalid_key_value_and_empty_clear(self) -> None:
        with self._client() as client:
            self.assertEqual(client.put("/v1/chat-history/x", json={}).status_code, 422)
            self.assertEqual(
                client.put("/v1/chat-history/x", json={"value": 1}).status_code, 422
            )
            long_key = "k" * 513
            self.assertEqual(
                client.get(f"/v1/chat-history/{long_key}").status_code, 422
            )
            self.assertEqual(client.delete("/v1/chat-history").status_code, 422)

    def test_chat_history_requires_auth(self) -> None:
        unauthenticated = TestClient(create_app(GatewaySettings()))
        with unauthenticated as client:
            self.assertEqual(client.get("/v1/chat-history/x").status_code, 401)
            self.assertEqual(
                client.put("/v1/chat-history/x", json={"value": "v"}).status_code,
                401,
            )
            self.assertEqual(client.delete("/v1/chat-history/x").status_code, 401)
