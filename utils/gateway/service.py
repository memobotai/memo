"""Install and control a per-user gateway auto-start service."""

from __future__ import annotations

import os
import plistlib
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path

SERVICE_NAME = "memo-gateway"
SERVICE_LABEL = "com.memo.gateway"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 4010


class GatewayServiceError(RuntimeError):
    """Raised when the gateway service cannot be changed or queried."""


def _memo_root() -> Path:
    return Path.home() / ".memo"


def _project_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _run(
    command: Sequence[str],
    *,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError as error:
        raise GatewayServiceError(f"Could not run {command[0]}: {error}") from error

    if check and result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise GatewayServiceError(
            detail or f"{command[0]} exited with code {result.returncode}."
        )
    return result


def _systemd_unit(host: str, port: int) -> str:
    def quote(value: str) -> str:
        return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'

    executable = quote(sys.executable)
    project = quote(str(_project_root()))
    quoted_host = quote(host)
    return (
        "[Unit]\n"
        "Description=Memo AI Gateway\n"
        "After=network.target\n\n"
        "[Service]\n"
        "Type=simple\n"
        f"WorkingDirectory={project}\n"
        f"ExecStart={executable} -m utils.cli gateway --host {quoted_host} "
        f"--port {quote(str(port))}\n"
        "Restart=on-failure\n"
        "RestartSec=5\n\n"
        "[Install]\n"
        "WantedBy=default.target\n"
    )


def _launch_agent(host: str, port: int) -> dict[str, object]:
    return {
        "Label": SERVICE_LABEL,
        "ProgramArguments": [
            sys.executable,
            "-m",
            "utils.cli",
            "gateway",
            "--host",
            host,
            "--port",
            str(port),
        ],
        "WorkingDirectory": str(_project_root()),
        "RunAtLoad": True,
        "KeepAlive": {"SuccessfulExit": False},
        "StandardOutPath": str(_memo_root() / "logs" / "gateway.log"),
        "StandardErrorPath": str(_memo_root() / "logs" / "gateway-error.log"),
        "ThrottleInterval": 5,
    }


def _powershell_worker(host: str, port: int) -> str:
    def quote(value: str) -> str:
        return "'" + value.replace("'", "''") + "'"

    return (
        "$ErrorActionPreference = 'Stop'\n"
        f"Set-Location -LiteralPath {quote(str(_project_root()))}\n"
        f"& {quote(sys.executable)} -m utils.cli gateway --host {quote(host)} "
        f"--port {port}\n"
        "exit $LASTEXITCODE\n"
    )


def _enable_linux(host: str, port: int) -> str:
    unit_dir = Path.home() / ".config" / "systemd" / "user"
    unit_dir.mkdir(parents=True, exist_ok=True)
    unit_path = unit_dir / f"{SERVICE_NAME}.service"
    unit_path.write_text(_systemd_unit(host, port), encoding="utf-8")
    _run(["systemctl", "--user", "daemon-reload"])
    _run(["systemctl", "--user", "enable", "--now", unit_path.name])
    return f"Enabled systemd user service ({unit_path})."


def _disable_linux() -> str:
    unit_path = (
        Path.home()
        / ".config"
        / "systemd"
        / "user"
        / f"{SERVICE_NAME}.service"
    )
    if not unit_path.exists():
        return "Gateway service is not installed."
    _run(["systemctl", "--user", "disable", "--now", unit_path.name])
    unit_path.unlink()
    _run(["systemctl", "--user", "daemon-reload"])
    return "Disabled and removed the systemd user service."


def _status_linux() -> str:
    unit_path = (
        Path.home()
        / ".config"
        / "systemd"
        / "user"
        / f"{SERVICE_NAME}.service"
    )
    if not unit_path.exists():
        return "Gateway service is disabled."
    active = _run(
        ["systemctl", "--user", "is-active", unit_path.name],
        check=False,
    )
    enabled = _run(
        ["systemctl", "--user", "is-enabled", unit_path.name],
        check=False,
    )
    active_state = active.stdout.strip() or "inactive"
    enabled_state = enabled.stdout.strip() or "disabled"
    return f"systemd user service: {enabled_state}, {active_state}."


def _launchctl_domain() -> str:
    return f"gui/{os.getuid()}"


def _enable_macos(host: str, port: int) -> str:
    launch_agents = Path.home() / "Library" / "LaunchAgents"
    launch_agents.mkdir(parents=True, exist_ok=True)
    log_dir = _memo_root() / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    plist_path = launch_agents / f"{SERVICE_LABEL}.plist"
    with plist_path.open("wb") as stream:
        plistlib.dump(_launch_agent(host, port), stream)

    domain = _launchctl_domain()
    service_target = f"{domain}/{SERVICE_LABEL}"
    _run(["launchctl", "enable", service_target])
    loaded = _run(["launchctl", "print", service_target], check=False)
    if loaded.returncode == 0:
        _run(["launchctl", "bootout", domain, str(plist_path)])
    _run(["launchctl", "bootstrap", domain, str(plist_path)])
    return f"Enabled macOS LaunchAgent ({plist_path})."


def _disable_macos() -> str:
    plist_path = (
        Path.home()
        / "Library"
        / "LaunchAgents"
        / f"{SERVICE_LABEL}.plist"
    )
    if not plist_path.exists():
        return "Gateway service is not installed."
    domain = _launchctl_domain()
    service_target = f"{domain}/{SERVICE_LABEL}"
    loaded = _run(["launchctl", "print", service_target], check=False)
    if loaded.returncode == 0:
        _run(["launchctl", "bootout", domain, str(plist_path)])
    _run(["launchctl", "disable", service_target])
    plist_path.unlink()
    return "Disabled and removed the macOS LaunchAgent."


def _status_macos() -> str:
    plist_path = (
        Path.home()
        / "Library"
        / "LaunchAgents"
        / f"{SERVICE_LABEL}.plist"
    )
    if not plist_path.exists():
        return "Gateway service is disabled."
    result = _run(
        ["launchctl", "print", f"{_launchctl_domain()}/{SERVICE_LABEL}"],
        check=False,
    )
    return (
        "macOS LaunchAgent is enabled and loaded."
        if result.returncode == 0
        else "macOS LaunchAgent is enabled but not running."
    )


def _windows_task_name() -> str:
    return "MemoGateway"


def _windows_worker_path() -> Path:
    return _memo_root() / "bin" / "memo-gateway.ps1"


def _enable_windows(host: str, port: int) -> str:
    worker = _windows_worker_path()
    worker.parent.mkdir(parents=True, exist_ok=True)
    worker.write_text(_powershell_worker(host, port), encoding="utf-8")
    action = (
        '"powershell.exe" -NoProfile -WindowStyle Hidden '
        f'-ExecutionPolicy Bypass -File "{worker}"'
    )
    _run(
        [
            "schtasks",
            "/Create",
            "/SC",
            "ONLOGON",
            "/TN",
            _windows_task_name(),
            "/TR",
            action,
            "/RL",
            "LIMITED",
            "/F",
        ]
    )
    _run(["schtasks", "/Run", "/TN", _windows_task_name()])
    return "Enabled the Windows logon task and started the gateway."


def _disable_windows() -> str:
    worker = _windows_worker_path()
    task = _run(
        ["schtasks", "/Query", "/TN", _windows_task_name(), "/FO", "LIST"],
        check=False,
    )
    if task.returncode == 0:
        _run(["schtasks", "/Delete", "/TN", _windows_task_name(), "/F"])
    if worker.exists():
        worker.unlink()
    if task.returncode != 0:
        return "Gateway service is not installed."
    return "Disabled and removed the Windows logon task."


def _status_windows() -> str:
    result = _run(
        ["schtasks", "/Query", "/TN", _windows_task_name(), "/FO", "LIST"],
        check=False,
    )
    if result.returncode != 0:
        return "Gateway service is disabled."
    return "Windows logon task is enabled."


def enable_service(
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
) -> str:
    """Install and start the gateway service for the current user."""
    if sys.platform.startswith("linux"):
        return _enable_linux(host, port)
    if sys.platform == "darwin":
        return _enable_macos(host, port)
    if sys.platform == "win32":
        return _enable_windows(host, port)
    raise GatewayServiceError(f"Gateway auto-start is not supported on {sys.platform}.")


def disable_service() -> str:
    """Stop and remove the current user's gateway auto-start service."""
    if sys.platform.startswith("linux"):
        return _disable_linux()
    if sys.platform == "darwin":
        return _disable_macos()
    if sys.platform == "win32":
        return _disable_windows()
    raise GatewayServiceError(f"Gateway auto-start is not supported on {sys.platform}.")


def service_status() -> str:
    """Describe the current user's gateway auto-start service."""
    if sys.platform.startswith("linux"):
        return _status_linux()
    if sys.platform == "darwin":
        return _status_macos()
    if sys.platform == "win32":
        return _status_windows()
    raise GatewayServiceError(f"Gateway auto-start is not supported on {sys.platform}.")
