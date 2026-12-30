from __future__ import annotations

import json
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import ANY, AsyncMock, patch

from utils.browser.main import (
    _headless_for_task,
    _run_loop,
    _validate_command,
    ensure_agent_browser,
)
from utils.gateway.browser import detect_browser_task, run_browser_tool_turn
from utils.tools.browser import BrowserUseTool


class FakeStream:
    def __init__(self, response: dict):
        self.response = response

    async def completed_response(self) -> dict:
        return self.response


class SequenceSDK:
    def __init__(self, replies: list[dict]):
        self.replies = list(replies)
        self.payloads: list[dict] = []

    async def responses(self, payload: dict) -> FakeStream:
        self.payloads.append(json.loads(json.dumps(payload)))
        return FakeStream(self.replies.pop(0))


class BrowserIntentTests(TestCase):
    def test_detects_explicit_browser_requests(self) -> None:
        self.assertEqual(
            detect_browser_task("Use the browser to open example.com"),
            "Use the browser to open example.com",
        )
        self.assertEqual(
            detect_browser_task(
                "open the browser and find some wikipedia page about turtles"
            ),
            "open the browser and find some wikipedia page about turtles",
        )
        self.assertEqual(
            detect_browser_task(
                [
                    {"role": "user", "content": "Hello"},
                    {"role": "assistant", "content": "Hi"},
                    {"role": "user", "content": "Visit python.org"},
                ]
            ),
            "Visit python.org",
        )
        self.assertEqual(
            detect_browser_task("Hey search on duck duck go for hello"),
            "Hey search on duck duck go for hello",
        )
        self.assertEqual(
            detect_browser_task("Search using Google for Python"),
            "Search using Google for Python",
        )

    def test_ignores_normal_chat(self) -> None:
        self.assertIsNone(detect_browser_task("Explain how DNS works"))
        self.assertIsNone(detect_browser_task("Open source software is useful"))

    def test_all_browser_tasks_are_visible_unless_headless_is_enabled(self) -> None:
        with patch.dict("os.environ", {}, clear=True):
            self.assertFalse(_headless_for_task("Search DuckDuckGo for hello"))
            self.assertFalse(_headless_for_task("Visit example.com"))
        with patch.dict("os.environ", {"MEMO_BROWSER_HEADLESS": "1"}, clear=True):
            self.assertTrue(_headless_for_task("Search DuckDuckGo for hello"))
            self.assertTrue(_headless_for_task("Visit example.com"))
        with patch.dict("os.environ", {"MEMO_BROWSER_HEADLESS": "false"}, clear=True):
            self.assertFalse(_headless_for_task("Visit example.com"))


class BrowserCommandValidationTests(TestCase):
    def test_accepts_core_agent_browser_commands(self) -> None:
        self.assertEqual(
            _validate_command(["open", "https://example.com"]),
            ["open", "https://example.com"],
        )
        self.assertEqual(_validate_command(["snapshot", "-i"]), ["snapshot", "-i"])
        self.assertEqual(
            _validate_command(["fill", "@e2", "--", "--json"]),
            ["fill", "@e2", "--", "--json"],
        )

    def test_rejects_unsupported_commands_and_global_overrides(self) -> None:
        for args in (
            [],
            ["close"],
            ["plugin", "list"],
            ["chat", "do something"],
            ["open", "--session", "other", "https://example.com"],
            ["open", "--config=/tmp/config.json", "https://example.com"],
            ["open", "--headed", "https://example.com"],
        ):
            with self.subTest(args=args):
                with self.assertRaises(ValueError):
                    _validate_command(args)


class StagehandBrowserSetupTests(TestCase):
    def test_returns_resolved_chrome_for_stagehand(self) -> None:
        with patch(
            "utils.browser.main.resolve_chrome_executable",
            return_value="/usr/bin/google-chrome-stable",
        ):
            result = ensure_agent_browser()

        self.assertEqual(result, "/usr/bin/google-chrome-stable")

    def test_falls_back_to_stagehand_bundled_browser(self) -> None:
        with patch("utils.browser.main.resolve_chrome_executable", return_value=None):
            result = ensure_agent_browser()

        self.assertEqual(result, "stagehand")


class BrowserToolSchemaTests(TestCase):
    def test_exposes_openai_function_schema(self) -> None:
        definition = BrowserUseTool().function_definition
        self.assertEqual(definition["type"], "function")
        self.assertEqual(definition["function"]["name"], "browse_web")
        properties = definition["function"]["parameters"]["properties"]
        self.assertIn("args", properties)
        self.assertEqual(properties["args"]["type"], "array")


class BrowserAgentLoopTests(IsolatedAsyncioTestCase):
    async def test_runs_agent_browser_command_and_returns_final_answer(self) -> None:
        sdk = SequenceSDK(
            [
                {
                    "output": [
                        {
                            "type": "function_call",
                            "call_id": "call_1",
                            "name": "browser_command",
                            "arguments": json.dumps(
                                {"args": ["open", "https://example.com"]}
                            ),
                        }
                    ]
                },
                {"output_text": "The page title is Example Domain."},
            ]
        )
        runner = AsyncMock(
            return_value={
                "ok": True,
                "command": ["open", "https://example.com"],
                "output": '{"success":true}',
                "url": "https://example.com/",
            }
        )

        result, urls = await _run_loop(
            "Open example.com",
            headed=False,
            model="chatgpt/gpt-5.6-luna",
            sdk=sdk,
            command_runner=runner,
            max_steps=3,
        )

        self.assertEqual(result, "The page title is Example Domain.")
        self.assertEqual(urls, ["https://example.com/"])
        runner.assert_awaited_once()
        self.assertEqual(runner.await_args.args[0], ["open", "https://example.com"])
        second_payload = sdk.payloads[1]
        self.assertEqual(
            second_payload["tools"][0]["name"],
            "browser_command",
        )
        tool_output = second_payload["input"][-1]
        self.assertEqual(tool_output["type"], "function_call_output")
        self.assertIn('"ok":true', tool_output["output"])

    async def test_uses_shared_desktop_session_without_closing_it(self) -> None:
        sdk = SequenceSDK([{"output_text": "Done."}])
        with (
            patch.dict(
                "os.environ", {"MEMO_AGENT_BROWSER_SESSION": "memo"}, clear=True
            ),
            patch(
                "utils.browser.main.ensure_agent_browser",
                return_value="/bin/agent-browser",
            ),
            patch(
                "utils.browser.main.run_agent_browser_command",
                new=AsyncMock(
                    return_value={"ok": True, "command": [], "output": "{}"}
                ),
            ) as runner,
            patch(
                "utils.browser.main._close_session", new=AsyncMock()
            ) as close_session,
        ):
            result, _ = await _run_loop(
                "Open example.com",
                headed=False,
                model="chatgpt/gpt-5.6-luna",
                sdk=sdk,
                max_steps=2,
            )

        self.assertEqual(result, "Done.")
        close_session.assert_not_awaited()
        runner.assert_not_awaited()

        sdk_calls = SequenceSDK(
            [
                {
                    "output": [
                        {
                            "type": "function_call",
                            "call_id": "call_1",
                            "name": "browser_command",
                            "arguments": json.dumps(
                                {"args": ["open", "https://example.com"]}
                            ),
                        }
                    ]
                },
                {"output_text": "Done."},
            ]
        )
        with (
            patch.dict(
                "os.environ", {"MEMO_AGENT_BROWSER_SESSION": "memo"}, clear=True
            ),
            patch(
                "utils.browser.main.ensure_agent_browser",
                return_value="/bin/agent-browser",
            ),
            patch(
                "utils.browser.main.run_agent_browser_command",
                new=AsyncMock(
                    return_value={"ok": True, "command": [], "output": "{}"}
                ),
            ) as shared_runner,
            patch(
                "utils.browser.main._close_session", new=AsyncMock()
            ) as shared_close,
        ):
            await _run_loop(
                "Open example.com",
                headed=False,
                model="chatgpt/gpt-5.6-luna",
                sdk=sdk_calls,
                max_steps=2,
            )

        self.assertEqual(shared_runner.await_args.kwargs["session"], "memo")
        shared_close.assert_not_awaited()

    async def test_step_limit_raises(self) -> None:
        sdk = SequenceSDK(
            [
                {
                    "output": [
                        {
                            "type": "function_call",
                            "call_id": "call_1",
                            "name": "browser_command",
                            "arguments": json.dumps({"args": ["snapshot", "-i"]}),
                        }
                    ]
                }
            ]
        )
        runner = AsyncMock(
            return_value={"ok": True, "command": ["snapshot", "-i"], "output": "{}"}
        )
        with self.assertRaisesRegex(RuntimeError, "step limit"):
            await _run_loop(
                "Open example.com",
                headed=False,
                model="chatgpt/gpt-5.6-luna",
                sdk=sdk,
                command_runner=runner,
                max_steps=1,
            )


class BrowserToolExecutionTests(IsolatedAsyncioTestCase):
    async def test_runs_one_browser_command_directly(self) -> None:
        result = {
            "ok": True,
            "command": ["open", "https://example.com"],
            "output": "Opened https://example.com/",
            "url": "https://example.com/",
        }
        with patch(
            "utils.tools.browser.run_agent_browser_command",
            new=AsyncMock(return_value=result),
        ) as run:
            actual = await BrowserUseTool().execute(
                {"args": ["open", "https://example.com"]}
            )

        self.assertEqual(actual, result)
        run.assert_awaited_once()
        self.assertEqual(
            run.await_args.args[0], ["open", "https://example.com"]
        )

    async def test_rejects_unsupported_browser_command(self) -> None:
        with self.assertRaises(ValueError):
            await BrowserUseTool().execute({"args": ["close"]})


class BrowserAIToolTests(IsolatedAsyncioTestCase):
    async def test_executes_exact_authorized_task_and_returns_followup(self) -> None:
        authorized_task = "Use the browser to visit example.com"
        sdk = AsyncMock()
        sdk.completion_payloads = []
        sdk.stream_payloads = []
        tool = AsyncMock()
        tool.name = "browse_web"
        tool.function_definition = {
            "type": "function",
            "function": {"name": "browse_web", "parameters": {}},
        }
        tool.execute.return_value = {
            "ok": True,
            "result": "Example Domain",
            "urls": ["https://example.com"],
        }

        stream = await run_browser_tool_turn(
            sdk,
            {"input": authorized_task},
            authorized_task,
            tool,
        )

        self.assertEqual(
            await stream.completed_response(),
            {
                "id": ANY,
                "object": "response",
                "status": "completed",
                "output": [ANY],
                "usage": {
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "total_tokens": 0,
                },
                "output_text": "Example Domain",
            },
        )
        tool.execute.assert_awaited_once_with({"task": authorized_task})
        self.assertEqual(sdk.completion_payloads, [])
        self.assertEqual(sdk.stream_payloads, [])


class McpBrowserRoutingTests(IsolatedAsyncioTestCase):
    async def test_browse_web_routes_through_gateway(self) -> None:
        from utils import mcp_server

        with (
            patch.object(mcp_server, "_ENABLED", {"browser"}),
            patch.object(
                mcp_server,
                "_gateway_request",
                return_value={"ok": True, "result": "Done."},
            ) as gateway,
        ):
            result = await mcp_server._call_tool(
                "browse_web", {"args": ["click", "@e2"]}
            )

        self.assertEqual(result["result"], "Done.")
        gateway.assert_called_once_with(
            "/v1/browser/tool",
            {"arguments": {"args": ["click", "@e2"]}},
            timeout=610,
        )
