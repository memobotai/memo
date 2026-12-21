from __future__ import annotations

import plistlib
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from utils.cli import build_parser
from utils.gateway import service


class GatewayServiceTests(TestCase):
    def test_gateway_service_cli_defaults_to_desktop_port(self) -> None:
        args = build_parser().parse_args(["gateway", "service", "enable"])

        self.assertEqual(args.command, "gateway")
        self.assertEqual(args.gateway_action, "service")
        self.assertEqual(args.action, "enable")
        self.assertEqual(args.host, "127.0.0.1")
        self.assertEqual(args.port, 4010)

    def test_linux_enable_writes_and_starts_user_unit(self) -> None:
        with TemporaryDirectory() as directory:
            home = Path(directory)
            with (
                patch("utils.gateway.service.sys.platform", "linux"),
                patch("utils.gateway.service.Path.home", return_value=home),
                patch("utils.gateway.service._project_root", return_value=home / "app"),
                patch("utils.gateway.service.sys.executable", "/venv/bin/python"),
                patch(
                    "utils.gateway.service.subprocess.run",
                    return_value=subprocess.CompletedProcess([], 0, "", ""),
                ) as run,
            ):
                message = service.enable_service(port=4012)

            unit = home / ".config/systemd/user/memo-gateway.service"
            contents = unit.read_text(encoding="utf-8")

        self.assertIn("systemd user service", message)
        self.assertIn('WorkingDirectory="', contents)
        self.assertIn("--port \"4012\"", contents)
        self.assertEqual(run.call_count, 2)
        self.assertEqual(
            run.call_args_list[1].args[0],
            ["systemctl", "--user", "enable", "--now", "memo-gateway.service"],
        )

    def test_macos_enable_writes_a_run_at_load_launch_agent(self) -> None:
        with TemporaryDirectory() as directory:
            home = Path(directory)
            with (
                patch("utils.gateway.service.sys.platform", "darwin"),
                patch("utils.gateway.service.Path.home", return_value=home),
                patch("utils.gateway.service._project_root", return_value=home / "app"),
                patch("utils.gateway.service.sys.executable", "/venv/bin/python"),
                patch(
                    "utils.gateway.service.os.getuid",
                    return_value=501,
                    create=True,
                ),
                patch(
                    "utils.gateway.service.subprocess.run",
                    return_value=subprocess.CompletedProcess([], 0, "", ""),
                ),
            ):
                service.enable_service()

            plist_path = (
                home / "Library/LaunchAgents/com.memo.gateway.plist"
            )
            with plist_path.open("rb") as stream:
                plist = plistlib.load(stream)

        self.assertTrue(plist["RunAtLoad"])
        self.assertEqual(plist["Label"], "com.memo.gateway")
        self.assertEqual(plist["ProgramArguments"][:3], [
            "/venv/bin/python",
            "-m",
            "utils.cli",
        ])

    def test_linux_disable_stops_and_removes_user_unit(self) -> None:
        with TemporaryDirectory() as directory:
            home = Path(directory)
            unit = home / ".config/systemd/user/memo-gateway.service"
            unit.parent.mkdir(parents=True)
            unit.write_text("unit", encoding="utf-8")
            with (
                patch("utils.gateway.service.sys.platform", "linux"),
                patch("utils.gateway.service.Path.home", return_value=home),
                patch(
                    "utils.gateway.service.subprocess.run",
                    return_value=subprocess.CompletedProcess([], 0, "", ""),
                ) as run,
            ):
                message = service.disable_service()

        self.assertIn("Disabled and removed", message)
        self.assertFalse(unit.exists())
        self.assertEqual(
            run.call_args_list[0].args[0],
            ["systemctl", "--user", "disable", "--now", "memo-gateway.service"],
        )

    def test_windows_enable_registers_a_logon_task(self) -> None:
        with TemporaryDirectory() as directory:
            home = Path(directory)
            with (
                patch("utils.gateway.service.sys.platform", "win32"),
                patch("utils.gateway.service.Path.home", return_value=home),
                patch("utils.gateway.service._project_root", return_value=home / "app"),
                patch("utils.gateway.service.sys.executable", r"C:\Memo\python.exe"),
                patch(
                    "utils.gateway.service.subprocess.run",
                    return_value=subprocess.CompletedProcess([], 0, "", ""),
                ) as run,
            ):
                message = service.enable_service()
                worker = home / ".memo/bin/memo-gateway.ps1"
                contents = worker.read_text(encoding="utf-8")

        self.assertIn("Windows logon task", message)
        self.assertIn("Set-Location -LiteralPath", contents)
        self.assertIn("utils.cli gateway", contents)
        self.assertEqual(run.call_count, 2)
        self.assertEqual(run.call_args_list[0].args[0][0:4], [
            "schtasks",
            "/Create",
            "/SC",
            "ONLOGON",
        ])

    def test_windows_disable_deletes_the_logon_task_and_worker(self) -> None:
        with TemporaryDirectory() as directory:
            home = Path(directory)
            worker = home / ".memo/bin/memo-gateway.ps1"
            worker.parent.mkdir(parents=True)
            worker.write_text("script", encoding="utf-8")
            with (
                patch("utils.gateway.service.sys.platform", "win32"),
                patch("utils.gateway.service.Path.home", return_value=home),
                patch(
                    "utils.gateway.service.subprocess.run",
                    return_value=subprocess.CompletedProcess([], 0, "", ""),
                ) as run,
            ):
                message = service.disable_service()

        self.assertIn("Disabled and removed", message)
        self.assertFalse(worker.exists())
        self.assertEqual(
            run.call_args_list[1].args[0],
            ["schtasks", "/Delete", "/TN", "MemoGateway", "/F"],
        )

    def test_unsupported_platform_returns_clear_error(self) -> None:
        with (
            patch("utils.gateway.service.sys.platform", "freebsd"),
            self.assertRaisesRegex(
                service.GatewayServiceError,
                "not supported",
            ),
        ):
            service.enable_service()
