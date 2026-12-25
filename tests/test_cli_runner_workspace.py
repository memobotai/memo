from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

from utils.gateway.cli_runner import (
    _cli_env,
    _codex_args,
    _memo_tool_groups,
    _workspace_slug,
    agent_workspace,
)


class AgentWorkspaceTests(TestCase):
    def test_explicitly_empty_tool_access_stays_empty(self) -> None:
        self.assertEqual(_memo_tool_groups({"allowedTools": []}), [])
        self.assertEqual(_memo_tool_groups({"allowedTools": ["browser"]}), ["browser"])

    def test_thinking_mode_reaches_codex_and_claude(self) -> None:
        args = _codex_args(
            "gpt-5.6-luna",
            "hello",
            {"permissionMode": "always_ask", "thinkingMode": "high"},
        )
        self.assertIn("--effort", args)
        self.assertEqual(args[args.index("--effort") + 1], "high")
        self.assertNotIn(
            "--effort",
            _codex_args("gpt-5.6-luna", "hello", {"thinkingMode": "off"}),
        )
        with mock.patch.dict("os.environ", {}, clear=False):
            env = _cli_env("claude", {"thinkingMode": "medium"})
        self.assertEqual(env["MAX_THINKING_TOKENS"], "8192")

    def test_slug_normalizes_agent_names(self) -> None:
        self.assertEqual(_workspace_slug("Memo Bot!"), "memo-bot")
        self.assertEqual(_workspace_slug("  Research__Lead  "), "research-lead")
        self.assertEqual(_workspace_slug("!!!"), "agent")
        self.assertEqual(_workspace_slug(""), "agent")

    def test_workspace_uses_name_then_id_then_cli(self) -> None:
        with TemporaryDirectory() as directory:
            with mock.patch.object(Path, "home", return_value=Path(directory)):
                by_name = agent_workspace({"name": "Memo Bot", "cli": "devin"})
                by_id = agent_workspace({"id": "Agent One", "cli": "devin"})
                by_cli = agent_workspace({"cli": "devin"})
                none = agent_workspace({})

                self.assertIsNotNone(by_name)
                self.assertEqual(by_name.name, "memo-bot")  # type: ignore[union-attr]
                self.assertIsNotNone(by_id)
                self.assertEqual(by_id.name, "agent-one")  # type: ignore[union-attr]
                self.assertIsNotNone(by_cli)
                self.assertEqual(by_cli.name, "devin")  # type: ignore[union-attr]
                self.assertIsNone(none)
                # Directories are created under ~/.memo/workspaces/<slug>.
                self.assertTrue(
                    (
                        Path(directory)
                        / ".memo"
                        / "workspaces"
                        / "memo-bot"
                    ).is_dir()
                )

    def test_workspace_skips_non_string_names(self) -> None:
        with TemporaryDirectory() as directory:
            with mock.patch.object(Path, "home", return_value=Path(directory)):
                workspace = agent_workspace({"name": 42, "cli": "devin"})
                self.assertIsNone(agent_workspace({}))
        self.assertIsNotNone(workspace)
        self.assertEqual(workspace.name, "devin")
