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


class BrowserInstallTests(TestCase):
    def test_installs_agent_browser_and_chrome_when_missing(self) -> None:
        binary = "/tmp/memo-tools/bin/agent-browser"
        with (
            patch(
                "utils.browser.main._agent_browser_binary",
                side_effect=[RuntimeError("missing"), binary],
            ),
            patch("utils.browser.main._binary_from_prefix", return_value=binary),
            patch("utils.browser.main._chrome_installed", return_value=False),
            patch("utils.browser.main._CHROME_READY", False),
            patch("utils.browser.main.shutil.which", return_value="/usr/bin/npm"),
            patch("utils.browser.main._run_install_step") as run_step,
            patch("utils.browser.main._memo_tools_prefix") as prefix,
        ):
            prefix.return_value.mkdir.return_value = None
            result = ensure_agent_browser()

        self.assertEqual(result, binary)
        self.assertEqual(run_step.call_count, 2)
        install_argv = run_step.call_args_list[0].args[0]
        self.assertIn("npm", install_argv[0])
        self.assertIn("agent-browser", install_argv)
        self.assertEqual(
            run_step.call_args_list[1].args[0],
            [binary, "install"],
        )

    def test_skips_install_when_binary_and_chrome_exist(self) -> None:
        with (
            patch(
                "utils.browser.main._agent_browser_binary",
                return_value="/usr/local/bin/agent-browser",
            ),
            patch("utils.browser.main._chrome_installed", return_value=True),
            patch("utils.browser.main._run_install_step") as run_step,
        ):
            result = ensure_agent_browser()

        self.assertEqual(result, "/usr/local/bin/agent-browser")
        run_step.assert_not_called()


class BrowserToolSchemaTests(TestCase):
    def test_exposes_openai_function_schema(self) -> None:
        definition = BrowserUseTool().function_definition
        self.assertEqual(definition["type"], "function")
        self.assertEqual(definition["function"]["name"], "browse_web")
        self.assertIn("task", definition["function"]["parameters"]["properties"])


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
    async def test_executes_in_main_environment_without_uv_subprocess(self) -> None:
        result = {
            "ok": True,
            "task": "Visit example.com",
            "result": "Example Domain",
            "urls": ["https://example.com"],
        }
        with patch(
            "utils.tools.browser.execute_browser_task",
            new=AsyncMock(return_value=result),
        ) as execute:
            actual = await BrowserUseTool().execute({"task": "Visit example.com"})

        self.assertEqual(actual, result)
        execute.assert_awaited_once()
        self.assertEqual(execute.await_args.args[0], "Visit example.com")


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
