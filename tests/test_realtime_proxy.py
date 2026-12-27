import asyncio
import json
from unittest import TestCase, mock

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from utils.gateway.api import create_app
from utils.gateway.realtime import _live_model, normalize_client_message
from utils.gateway.settings import GatewaySettings

import os

os.environ.setdefault("MEMO_GATEWAY_TOKEN", "test-token")
AUTH_HEADERS = {"Authorization": "Bearer test-token"}


class FakeGeminiServer:
    def __init__(self) -> None:
        self.sent: list[str] = []
        self.url = ""
        self.message_received = asyncio.Event()
        self.closed = False

    async def send(self, message: str) -> None:
        self.sent.append(message)
        self.message_received.set()

    async def close(self) -> None:
        self.closed = True

    def __aiter__(self):
        return self

    async def __anext__(self):
        await self.message_received.wait()
        await asyncio.sleep(0.05)
        raise StopAsyncIteration


class FakeConnect:
    def __init__(self, server: FakeGeminiServer) -> None:
        self.server = server
        self.url = ""

    async def __aenter__(self):
        return self.server

    async def __aexit__(self, *_args):
        return False


class RealtimeProxyTests(TestCase):
    def test_setup_model_is_pinned_to_live_model(self) -> None:
        payload = json.dumps(
            {"setup": {"model": "models/old-model", "responseModalities": ["AUDIO"]}}
        )
        normalized = json.loads(normalize_client_message(payload))
        self.assertEqual(normalized["setup"]["model"], "models/gemini-3.8-live")

        with mock.patch.dict("os.environ", {"GEMINI_LIVE_MODEL": "gemini-live-1"}):
            self.assertEqual(_live_model(), "models/gemini-live-1")
            self.assertEqual(_live_model("gemini-3.8-live"), "models/gemini-live-1")
        with mock.patch.dict(
            "os.environ",
            {
                "GEMINI_LIVE_MODEL": "projects/p/locations/l/publishers/google/models/x"
            },
        ):
            self.assertEqual(
                _live_model(),
                "projects/p/locations/l/publishers/google/models/x",
            )

    def test_realtime_requires_google_api_key(self) -> None:
        with mock.patch.dict("os.environ", {}, clear=False):
            os.environ.pop("GOOGLE_API_KEY", None)
            os.environ.pop("GEMINI_API_KEY", None)
            client = TestClient(create_app(GatewaySettings()), headers=AUTH_HEADERS)
            with client.websocket_connect("/v1/realtime?token=test-token") as websocket:
                with self.assertRaises(WebSocketDisconnect) as caught:
                    websocket.receive_text()
                self.assertEqual(caught.exception.code, 4001)

    def test_realtime_relays_setup_and_audio_to_gemini_live(self) -> None:
        server = FakeGeminiServer()

        def connect(url: str, **_kwargs) -> FakeConnect:
            fake = FakeConnect(server)
            fake.url = url
            server.url = url
            return fake

        with mock.patch.dict(
            "os.environ",
            {"GOOGLE_API_KEY": "test-google-key"},
            clear=False,
        ), mock.patch("websockets.connect", side_effect=connect):
            client = TestClient(create_app(GatewaySettings()), headers=AUTH_HEADERS)
            with client.websocket_connect("/v1/realtime?token=test-token") as websocket:
                websocket.send_text(
                    json.dumps(
                        {
                            "setup": {
                                "model": "models/gemini-3.8-live",
                                "generationConfig": {"responseModalities": ["AUDIO"]},
                            }
                        }
                    )
                )
                websocket.send_text(
                    json.dumps(
                        {
                            "realtimeInput": {
                                "audio": {
                                    "mimeType": "audio/pcm;rate=16000",
                                    "data": "AAAA",
                                }
                            }
                        }
                    )
                )

        self.assertEqual(len(server.sent), 2)
        setup = json.loads(server.sent[0])
        self.assertEqual(setup["setup"]["model"], "models/gemini-3.8-live")
        self.assertEqual(
            setup["setup"]["generationConfig"]["responseModalities"], ["AUDIO"]
        )
        audio = json.loads(server.sent[1])
        self.assertEqual(
            audio["realtimeInput"]["audio"]["mimeType"], "audio/pcm;rate=16000"
        )
        self.assertIn("key=test-google-key", server.url)
