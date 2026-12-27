from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

import contextlib
import importlib.util
import io
import json

from utils.gateway.cli_runner import (
    _claude_args,
    _cli_env,
    _codex_args,
    _memo_tool_groups,
    _opencode_args,
    _workspace_slug,
    _write_devin_project_config,
    agent_workspace,
)


def _load_devin_hook():
    path = (
        Path(__file__).resolve().parents[1]
        / "scripts"
        / "devin_permission_hook.py"
    )
    spec = importlib.util.spec_from_file_location(
        "devin_permission_hook", path
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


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
        with mock.patch.dict("os.environ", {}, clear=False):
            env = _cli_env(
                "opencode",
                {"permissionMode": "approve_for_me"},
            )
        self.assertEqual(env["MEMO_MCP_PERMISSION_MODE"], "approve_for_me")

    def test_custom_mcp_servers_reach_cli_configs(self) -> None:
        agent = {
            "mcpServers": [
                {
                    "id": "docs",
                    "name": "Docs",
                    "transport": "stdio",
                    "command": "docs-mcp",
                    "args": ["--readonly"],
                    "env": {"DOCS_TOKEN": "secret"},
                },
                {
                    "id": "remote",
                    "name": "Remote",
                    "transport": "http",
                    "url": "https://example.com/mcp",
                    "headers": {"Authorization": "Bearer token"},
                },
            ]
        }
        claude_args = _claude_args("sonnet", "hello", agent)
        config = json.loads(claude_args[claude_args.index("--mcp-config") + 1])
        self.assertIn("memo", config["mcpServers"])
        self.assertEqual(
            config["mcpServers"]["docs"]["command"], "docs-mcp"
        )
        self.assertEqual(
            config["mcpServers"]["docs"]["env"], {"DOCS_TOKEN": "secret"}
        )
        self.assertEqual(
            config["mcpServers"]["remote"]["url"],
            "https://example.com/mcp",
        )
        self.assertEqual(
            config["mcpServers"]["remote"]["headers"],
            {"Authorization": "Bearer token"},
        )

        codex_args = _codex_args("gpt-5.6-luna", "hello", agent)
        self.assertIn("mcp_servers.docs.command=\"docs-mcp\"", codex_args)
        self.assertIn("mcp_servers.remote.url=\"https://example.com/mcp\"", codex_args)
        self.assertTrue(
            any(
                arg.startswith("mcp_servers.docs.env=")
                and '"DOCS_TOKEN" = "secret"' in arg
                for arg in codex_args
            )
        )

        with mock.patch.dict("os.environ", {}, clear=False):
            env = _cli_env("opencode", agent)
        opencode = json.loads(env["OPENCODE_CONFIG_CONTENT"])
        servers = opencode["mcp"]["servers"]
        self.assertEqual(servers["docs"]["command"], ["docs-mcp", "--readonly"])
        self.assertEqual(servers["docs"]["environment"], {"DOCS_TOKEN": "secret"})
        self.assertEqual(servers["remote"]["type"], "remote")
        self.assertEqual(servers["remote"]["url"], "https://example.com/mcp")

    def test_opencode_runs_with_private_server(self) -> None:
        args = _opencode_args("opencode/model", "hello", {})
        self.assertIn("--standalone", args)
        self.assertIn("--auto", args)

    def test_devin_project_config_exposes_and_allows_memo_tools(self) -> None:
        with TemporaryDirectory() as directory:
            workspace = Path(directory)
            devin_dir = workspace / ".devin"
            devin_dir.mkdir()
            (devin_dir / "mcp_config.json").write_text(
                json.dumps({"mcpServers": {"other": {"command": "other"}}}),
                encoding="utf-8",
            )
            (devin_dir / "config.json").write_text(
                json.dumps({"permissions": {"allow": ["Exec(git)"]}}),
                encoding="utf-8",
            )
            _write_devin_project_config(workspace)
            _write_devin_project_config(workspace)
            mcp_config = json.loads(
                (devin_dir / "mcp_config.json").read_text(encoding="utf-8")
            )
            project_config = json.loads(
                (devin_dir / "config.json").read_text(encoding="utf-8")
            )
            hooks = json.loads(
                (devin_dir / "hooks.v1.json").read_text(encoding="utf-8")
            )

        servers = mcp_config["mcpServers"]
        self.assertIn("other", servers)
        self.assertEqual(servers["memo"]["transport"], "stdio")
        self.assertTrue(servers["memo"]["command"].endswith("python"))
        self.assertTrue(servers["memo"]["args"][0].endswith("mcp_server.py"))
        allow = project_config["permissions"]["allow"]
        self.assertIn("Exec(git)", allow)
        self.assertIn("mcp__memo__*", allow)
        commands = [
            hook["command"]
            for entry in hooks["PermissionRequest"]
            for hook in entry["hooks"]
        ]
        hook_commands = [
            command
            for command in commands
            if "devin_permission_hook.py" in command
        ]
        self.assertEqual(len(hook_commands), 1)
        self.assertEqual(hooks["PermissionRequest"][-1]["hooks"][0]["timeout"], 150)

    def test_devin_permission_hook_routes_command_to_memo(self) -> None:
        module = _load_devin_hook()
        captured = {}

        class FakeResponse:
            allowed = True

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return json.dumps({"allowed": self.allowed}).encode("utf-8")

        def fake_urlopen(request, timeout=0):
            captured["url"] = request.full_url
            captured["body"] = json.loads(request.data.decode("utf-8"))
            captured["auth"] = request.get_header("Authorization")
            return FakeResponse()

        def run_hook(event: dict, allowed: bool) -> str:
            FakeResponse.allowed = allowed
            stdout = io.StringIO()
            with (
                mock.patch.dict(
                    "os.environ",
                    {
                        "MEMO_CLI_REQUEST_ID": "cli_test",
                        "GATEWAY_PORT": "4010",
                        "MEMO_GATEWAY_TOKEN": "token",
                    },
                    clear=False,
                ),
                mock.patch.object(
                    module.urllib.request,
                    "urlopen",
                    side_effect=fake_urlopen,
                ),
                mock.patch.object(
                    module.sys,
                    "stdin",
                    io.StringIO(json.dumps(event)),
                ),
                contextlib.redirect_stdout(stdout),
            ):
                code = module.main()
            self.assertEqual(code, 0)
            return stdout.getvalue()

        event = {
            "tool_name": "exec",
            "tool_input": {"command": "hyprctl clients -j"},
        }
        approved = run_hook(event, True)
        self.assertEqual(captured["url"], "http://127.0.0.1:4010/v1/mcp/permission")
        self.assertEqual(captured["auth"], "Bearer token")
        self.assertEqual(captured["body"]["request_id"], "cli_test")
        self.assertEqual(captured["body"]["tool"], "exec")
        self.assertEqual(captured["body"]["command"], "hyprctl clients -j")
        self.assertEqual(json.loads(approved), {"decision": "approve"})

        denied = run_hook(event, False)
        self.assertEqual(json.loads(denied)["decision"], "block")

        captured.clear()
        skipped = run_hook(
            {"tool_name": "mcp__memo__inspect_computer_screen"}, True
        )
        self.assertEqual(skipped, "")
        self.assertNotIn("url", captured)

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
