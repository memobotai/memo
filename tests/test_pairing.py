import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from utils.gateway.api import create_app
from utils.gateway.settings import GatewaySettings

os.environ.setdefault("MEMO_GATEWAY_TOKEN", "test-token")
AUTH_HEADERS = {"Authorization": "Bearer test-token"}


class PairingTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._pairing_path = Path(self._tmp.name, "pairing-code")
        self._patcher = patch(
            "utils.gateway.auth.pairing_file_path",
            return_value=self._pairing_path,
        )
        self._patcher.start()

    def tearDown(self) -> None:
        self._patcher.stop()
        self._tmp.cleanup()

    def _client(self) -> TestClient:
        return TestClient(create_app(GatewaySettings()), headers=AUTH_HEADERS)

    def test_pair_requires_a_valid_code(self) -> None:
        with self._client() as client:
            response = client.post("/v1/pair", json={"code": "NOPE1234"})
        self.assertEqual(response.status_code, 401)

    def test_pair_redeems_code_once_and_returns_token(self) -> None:
        with self._client() as client:
            issued = client.post("/v1/pairing/codes")
            self.assertEqual(issued.status_code, 201)
            code = issued.json()["code"]

            response = client.post("/v1/pair", json={"code": code})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["token"], "test-token")

            # Single use: the same code is dead now.
            replay = client.post("/v1/pair", json={"code": code})
            self.assertEqual(replay.status_code, 401)

    def test_pair_rejects_expired_code(self) -> None:
        code, _ = __import__(
            "utils.gateway.auth", fromlist=["create_pairing_code"]
        ).create_pairing_code()
        self._pairing_path.write_text(f"{code}\n{time.time() - 1}\n")
        with self._client() as client:
            response = client.post("/v1/pair", json={"code": code})
        self.assertEqual(response.status_code, 401)

    def test_revoke_invalidates_code(self) -> None:
        with self._client() as client:
            code = client.post("/v1/pairing/codes").json()["code"]
            revoked = client.delete("/v1/pairing/codes")
            self.assertEqual(revoked.status_code, 204)
            response = client.post("/v1/pair", json={"code": code})
        self.assertEqual(response.status_code, 401)

    def test_pair_is_rate_limited(self) -> None:
        with self._client() as client:
            codes = [
                client.post("/v1/pair", json={"code": "BADCODE1"}).status_code
                for _ in range(11)
            ]
        self.assertIn(429, codes)

    def test_pairing_endpoints_require_auth(self) -> None:
        unauthenticated = TestClient(create_app(GatewaySettings()))
        with unauthenticated as client:
            self.assertEqual(client.post("/v1/pairing/codes").status_code, 401)
            self.assertEqual(client.delete("/v1/pairing/codes").status_code, 401)
            # /v1/pair stays open so phones can redeem without a token; the
            # 401 here comes from the route, not the auth middleware.
            response = client.post("/v1/pair", json={"code": "X"})
            self.assertEqual(response.status_code, 401)
            self.assertIn("Invalid or expired", response.json()["detail"])


if __name__ == "__main__":
    unittest.main()
