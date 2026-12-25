"""Validated coding-CLI registry for Memo agents."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from dataclasses import asdict, dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from utils.codex_auth import CodexAuth


@lru_cache(maxsize=1)
def _login_shell_path() -> str:
    """Read the macOS login-shell PATH that GUI applications do not inherit."""
    if sys.platform != "darwin":
        return ""
    shell = os.environ.get("SHELL", "/bin/zsh")
    if not Path(shell).is_file():
        return ""
    marker = "__MEMO_LOGIN_PATH__="
    try:
        completed = subprocess.run(
            [shell, "-lic", f"printf '\n{marker}%s\n' \"$PATH\""],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    for line in reversed(completed.stdout.splitlines()):
        if line.startswith(marker):
            return line.removeprefix(marker).strip()
    return ""


def _is_cursor_bundled(path: str) -> bool:
    parts = {part.lower() for part in Path(path).parts}
    return "cursor" in parts and "resources" in parts


def executable_search_path() -> str:
    """Return PATH plus user/package-manager locations used by desktop apps."""
    home = Path.home()
    paths = [item for item in os.environ.get("PATH", "").split(os.pathsep) if item]
    login_path = _login_shell_path()
    if login_path:
        paths.extend(item for item in login_path.split(os.pathsep) if item)
    # Antigravity CLI installs to %LOCALAPPDATA%\agy\bin on Windows.
    local_appdata = os.environ.get("LOCALAPPDATA", "").strip()
    agy_bin = (
        Path(local_appdata) / "agy" / "bin"
        if local_appdata
        else home / "AppData" / "Local" / "agy" / "bin"
    )
    paths.extend(
        str(path)
        for path in (
            home / ".local" / "bin",
            agy_bin,
            home / ".npm-global" / "bin",
            home / "Library" / "pnpm",
            home / ".bun" / "bin",
            home / ".cargo" / "bin",
            Path("/opt/homebrew/bin"),
            Path("/usr/local/bin"),
            Path("/usr/bin"),
        )
    )
    return os.pathsep.join(dict.fromkeys(paths))


@dataclass(frozen=True, slots=True)
class CLIBackend:
    id: str
    label: str
    executable: str
    model_flag: str | None
    native_tools_policy: str
    install_url: str
    install_command: str

    def install_command_for_platform(self) -> str:
        if os.name == "nt":
            return _WINDOWS_INSTALL_COMMANDS.get(self.id, self.install_command)
        return self.install_command

    @property
    def resolved_executable(self) -> str | None:
        if self.id == "cursor":
            # Cursor's agent CLI installs as `agent` (older builds shipped
            # `cursor-agent`); accept either name.
            for name in ("agent", "cursor-agent"):
                found = shutil.which(name, path=executable_search_path())
                if found:
                    return found
            return None
        if self.id == "qoder":
            # Qoder CLI installs as `qodercli`; newer builds also ship as
            # `qoder`.
            for name in ("qodercli", "qoder"):
                found = shutil.which(name, path=executable_search_path())
                if found:
                    return found
            return None
        if self.id == "grok-build":
            # xAI's Grok CLI installs as `grok`; `grok-build` is the older
            # name. Cursor's editor also ships a `grok-build` binary (its
            # agent is Grok Build), so a hit inside a Cursor install is not
            # xAI Grok.
            for name in ("grok", "grok-build"):
                found = shutil.which(name, path=executable_search_path())
                if found and not _is_cursor_bundled(found):
                    return found
            return None
        return shutil.which(self.executable, path=executable_search_path())

    @property
    def installed(self) -> bool:
        return self.resolved_executable is not None

    def public_dict(self) -> dict[str, Any]:
        resolved = self.resolved_executable
        result: dict[str, Any] = {
            **asdict(self),
            "installed": resolved is not None,
            "install_command": self.install_command_for_platform(),
            "resolved_executable": resolved,
            "auth_status": "unknown",
            "auth_message": "",
            "models": self.available_models(resolved),
        }
        # Backends with a direct SDK/provider path stay usable without the CLI
        # binary: codex rides the ChatGPT OAuth file, claude the Anthropic API
        # key, and ollama/lmstudio their local HTTP servers.
        sdk_ready = False
        if self.id == "codex":
            auth = CodexAuth().status()
            result.update(auth_status=auth["status"], auth_message=auth["message"])
            sdk_ready = auth["status"] == "ready"
        elif self.id == "claude":
            if os.environ.get("ANTHROPIC_API_KEY"):
                result.update(
                    auth_status="ready",
                    auth_message="Anthropic API key is configured.",
                )
                sdk_ready = True
            elif resolved is not None and _claude_signed_in(resolved):
                result.update(
                    auth_status="ready",
                    auth_message="Claude Code sign-in is active.",
                )
            else:
                result.update(
                    auth_status="missing",
                    auth_message=(
                        "Sign in with Claude Code or set ANTHROPIC_API_KEY."
                    ),
                )
        elif self.id == "antigravity":
            # The Google provider path (google/<model>) serves Gemini models
            # when GOOGLE_API_KEY is set; the agy CLI's own sign-in is the
            # fallback.
            sdk_ready = bool(os.environ.get("GOOGLE_API_KEY"))
            if resolved is None:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Antigravity CLI to sign in.",
                )
            elif _antigravity_signed_in(resolved):
                result.update(
                    auth_status="ready",
                    auth_message="Antigravity sign-in is active.",
                )
            else:
                result.update(
                    auth_status="missing",
                    auth_message=(
                        "Sign in with Antigravity to use this runtime."
                    ),
                )
        elif self.id == "opencode":
            if resolved is not None:
                signed_in = _opencode_signed_in(resolved)
                if signed_in is True:
                    result.update(
                        auth_status="ready",
                        auth_message="OpenCode credentials are stored.",
                    )
                else:
                    # OpenCode works without an account through its built-in
                    # models. A provider login is optional.
                    result.update(
                        auth_status="ready",
                        auth_message=(
                            "OpenCode is ready with built-in models. "
                            "Add a provider login only if you need one."
                        ),
                    )
        elif self.id == "hermes":
            if resolved is not None:
                signed_in = _hermes_signed_in(resolved)
                if signed_in is True:
                    result.update(
                        auth_status="ready",
                        auth_message="Hermes provider credentials are configured.",
                    )
                elif signed_in is False:
                    result.update(
                        auth_status="missing",
                        auth_message=(
                            "Add provider credentials with `hermes auth add` "
                            "or sign in to Nous Portal."
                        ),
                    )
        elif self.id == "cursor":
            if os.environ.get("CURSOR_API_KEY"):
                result.update(
                    auth_status="ready",
                    auth_message="CURSOR_API_KEY is configured.",
                )
            elif resolved is not None:
                signed_in = _cursor_signed_in(resolved)
                if signed_in is True:
                    result.update(
                        auth_status="ready",
                        auth_message="Grok Build sign-in is active.",
                    )
                elif signed_in is False:
                    result.update(
                        auth_status="missing",
                        auth_message="Sign in with Grok Build to use this runtime.",
                    )
        elif self.id == "grok-build":
            # xAI's Grok CLI authenticates via `grok login` (cached in
            # ~/.grok/auth.json) or the XAI_API_KEY env var; the gateway's
            # xai/ provider prefix serves the same models directly.
            sdk_ready = bool(os.environ.get("XAI_API_KEY"))
            if os.environ.get("XAI_API_KEY") or _grok_auth_file_exists():
                result.update(
                    auth_status="ready",
                    auth_message="Grok sign-in is active.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Sign in with Grok to use this runtime.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Grok or set XAI_API_KEY.",
                )
        elif self.id == "devin":
            signed_in = _devin_signed_in(resolved) if resolved is not None else None
            if signed_in is True:
                result.update(
                    auth_status="ready",
                    auth_message="Devin sign-in is active.",
                )
            elif signed_in is False:
                result.update(
                    auth_status="missing",
                    auth_message="Sign in with Devin to use this runtime.",
                )
        elif self.id == "copilot":
            if (
                os.environ.get("COPILOT_GITHUB_TOKEN")
                or os.environ.get("GH_TOKEN")
                or os.environ.get("GITHUB_TOKEN")
            ):
                result.update(
                    auth_status="ready",
                    auth_message="GitHub token is configured for Copilot.",
                )
            elif _copilot_signed_in():
                result.update(
                    auth_status="ready",
                    auth_message="GitHub Copilot sign-in is active.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="unknown",
                    auth_message="Run `copilot` and use /login to sign in.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install GitHub Copilot CLI, then sign in.",
                )
        elif self.id == "cline":
            if os.environ.get("CLINE_API_KEY"):
                result.update(
                    auth_status="ready",
                    auth_message="Cline API key is configured.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="unknown",
                    auth_message="Run `cline auth` to set up a model provider.",
                )
        elif self.id == "qwen":
            if (
                os.environ.get("OPENAI_API_KEY")
                or os.environ.get("QWEN_API_KEY")
                or os.environ.get("DASHSCOPE_API_KEY")
                or _file_has_text(Path.home() / ".qwen" / "oauth_creds.json")
            ):
                result.update(
                    auth_status="ready",
                    auth_message="Qwen Code credentials are configured.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="unknown",
                    auth_message="Run `qwen` and use /auth to sign in.",
                )
        elif self.id == "kimi":
            if _kimi_signed_in():
                result.update(
                    auth_status="ready",
                    auth_message="Kimi Code sign-in is active.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Run `kimi login` to sign in.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Kimi Code and sign in.",
                )
        elif self.id == "droid":
            if os.environ.get("FACTORY_API_KEY") or _any_auth_file(
                Path.home() / ".factory",
                ("auth.v2.json", "auth.v2.keychain", "auth.json"),
            ):
                result.update(
                    auth_status="ready",
                    auth_message="Factory Droid sign-in is active.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Run `droid` to sign in, or set FACTORY_API_KEY.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Droid and sign in.",
                )
        elif self.id == "command-code":
            if (
                os.environ.get("COMMAND_CODE_API_KEY")
                or _any_auth_file(
                    Path.home() / ".commandcode",
                    ("auth.json", "credentials.json"),
                )
                or _any_auth_file(
                    Path.home() / ".command-code",
                    ("auth.json", "credentials.json"),
                )
                or (
                    resolved is not None
                    and _cli_status_ready(resolved, ("status", "--json"))
                )
            ):
                result.update(
                    auth_status="ready",
                    auth_message="Command Code sign-in is active.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Run `command-code login` to sign in, or set COMMAND_CODE_API_KEY.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Command Code and sign in.",
                )
        elif self.id == "kiro":
            if os.environ.get("KIRO_API_KEY"):
                result.update(
                    auth_status="ready",
                    auth_message="Kiro API key is configured.",
                )
            elif resolved is not None and _kiro_signed_in(resolved):
                result.update(
                    auth_status="ready",
                    auth_message="Kiro sign-in is active.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Run `kiro-cli login` to sign in, or set KIRO_API_KEY.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Kiro CLI and sign in.",
                )
        elif self.id == "qoder":
            if (
                os.environ.get("QODER_PERSONAL_ACCESS_TOKEN")
                or _any_auth_file(Path.home() / ".qoder", (".auth/user",))
                or _any_auth_file(Path.home() / ".qoder-cli", (".auth/user",))
                or (
                    resolved is not None
                    and _cli_status_ready(resolved, ("status", "-o", "json"))
                )
            ):
                result.update(
                    auth_status="ready",
                    auth_message="Qoder sign-in is active.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Run `qodercli login` to sign in, or set QODER_PERSONAL_ACCESS_TOKEN.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Qoder and sign in.",
                )
        elif self.id == "omp":
            if _omp_signed_in():
                result.update(
                    auth_status="ready",
                    auth_message="OMP provider credentials are configured.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="unknown",
                    auth_message="Run `omp login` or set a provider API key.",
                )
        elif self.id == "minimax-code":
            if os.environ.get("MINIMAX_API_KEY") or _minimax_code_signed_in():
                result.update(
                    auth_status="ready",
                    auth_message="MiniMax Code sign-in is active.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Run `mcode login` to sign in.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install MiniMax Code and sign in.",
                )
        elif self.id == "mistral-vibe":
            if os.environ.get("MISTRAL_API_KEY") or _file_has_text(
                Path.home() / ".vibe" / "whoami_cache.json"
            ):
                result.update(
                    auth_status="ready",
                    auth_message="Mistral Vibe credentials are configured.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Run `vibe --setup` to sign in, or set MISTRAL_API_KEY.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Mistral Vibe and sign in.",
                )
        elif self.id == "gemini":
            if (
                os.environ.get("GEMINI_API_KEY")
                or os.environ.get("GOOGLE_API_KEY")
                or os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
                or _file_has_text(Path.home() / ".gemini" / "oauth_creds.json")
            ):
                result.update(
                    auth_status="ready",
                    auth_message="Gemini CLI credentials are configured.",
                )
            elif resolved is not None:
                result.update(
                    auth_status="missing",
                    auth_message="Sign in with Gemini CLI or set GEMINI_API_KEY.",
                )
            else:
                result.update(
                    auth_status="unknown",
                    auth_message="Install Gemini CLI and sign in.",
                )
        elif self.id == "deepseek":
            if os.environ.get("DEEPSEEK_API_KEY"):
                result.update(
                    auth_status="ready",
                    auth_message="DeepSeek API key is configured.",
                )
            else:
                result.update(
                    auth_status="missing",
                    auth_message="Set DEEPSEEK_API_KEY to use DeepSeek Harness.",
                )
        elif self.id == "ollama":
            sdk_ready = _local_server_up("http://127.0.0.1:11434/api/tags")
        elif self.id == "lmstudio":
            sdk_ready = _local_server_up("http://127.0.0.1:1234/v1/models")
        result["usage"] = _usage_for(
            self.id, resolved, result.get("auth_status")
        )
        result["sdk_ready"] = sdk_ready
        result["usable"] = resolved is not None or sdk_ready
        result["detection"] = "full"
        return result

    def summary_dict(self) -> dict[str, Any]:
        """Cheap install/runtime status for instant picker paint.

        This skips every CLI subprocess, auth probe, model listing, and quota
        read; the full ``public_dict`` refresh fills those in afterwards.
        """
        resolved = self.resolved_executable
        installed = resolved is not None
        return {
            **asdict(self),
            "install_command": self.install_command_for_platform(),
            "installed": installed,
            "resolved_executable": resolved,
            "sdk_ready": False,
            "usable": installed,
            "auth_status": "unknown",
            "auth_message": "",
            "models": [],
            "usage": None,
            "detection": "summary",
        }

    def available_models(self, resolved: str | None = None) -> list[str]:
        """Return models the CLI itself reports, when it exposes a listing."""

        executable = resolved if resolved is not None else self.resolved_executable
        if self.id == "lmstudio":
            # LM Studio's list comes from its HTTP server, not the `lms` binary.
            return _lmstudio_models()
        if self.id == "ollama":
            models = _ollama_models(executable) if executable else []
            return models or _ollama_server_models()
        if not executable:
            return []
        if self.id == "opencode":
            return _opencode_models(executable)
        if self.id == "hermes":
            return _hermes_models()
        if self.id == "devin":
            return _cached_models(
                f"devin:{executable}", lambda: _devin_models(executable)
            )
        if self.id == "codex":
            return _cached_models(
                f"codex:{executable}", lambda: _codex_models(executable)
            )
        if self.id == "antigravity":
            return _cached_models(
                f"agy:{executable}", lambda: _agy_models(executable)
            )
        discovery = _MODEL_DISCOVERY.get(self.id)
        if discovery:
            return _cached_models(
                f"{self.id}:{executable}",
                lambda: _discover_models(executable, discovery),
            )
        return []


def _run_cli(executable: str, *args: str, timeout: int = 5) -> str:
    try:
        completed = subprocess.run(
            [executable, *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    return (completed.stdout or "") if completed.returncode == 0 else ""


# CLI probes (model lists, quota reads) spawn real processes, so results are
# cached briefly to keep the backends endpoint cheap on repeated picker opens.
_MODEL_CACHE: dict[str, tuple[float, list[str]]] = {}
_MODEL_CACHE_TTL = 300.0
_USAGE_CACHE: dict[str, tuple[float, dict[str, Any] | None]] = {}
_USAGE_CACHE_TTL = 90.0


def _cached_models(key: str, produce: Any) -> list[str]:
    hit = _MODEL_CACHE.get(key)
    if hit and time.monotonic() - hit[0] < _MODEL_CACHE_TTL:
        return hit[1]
    value = produce()
    _MODEL_CACHE[key] = (time.monotonic(), value)
    return value


def _cached_usage(key: str, produce: Any) -> dict[str, Any] | None:
    hit = _USAGE_CACHE.get(key)
    if hit and time.monotonic() - hit[0] < _USAGE_CACHE_TTL:
        return hit[1]
    value = produce()
    _USAGE_CACHE[key] = (time.monotonic(), value)
    return value


def _usage_for(
    backend_id: str, resolved: str | None, auth_status: Any
) -> dict[str, Any] | None:
    """Quota snapshot for backends whose CLI exposes one, else None."""
    if resolved is None or auth_status != "ready":
        return None
    if backend_id == "codex":
        return _cached_usage(
            f"codex:{resolved}", lambda: _codex_usage(resolved)
        )
    if backend_id == "antigravity":
        return _cached_usage(
            f"agy:{resolved}", lambda: _agy_usage(resolved)
        )
    return None


def _codex_models(executable: str) -> list[str]:
    """`codex debug models` renders the CLI's model catalog as JSON."""
    import json

    output = _run_cli(executable, "debug", "models", timeout=20)
    if not output:
        return []
    try:
        payload = json.loads(output)
    except ValueError:
        return []
    models = payload.get("models") if isinstance(payload, dict) else None
    if not isinstance(models, list):
        return []
    listed = [
        model["slug"]
        for model in models
        if isinstance(model, dict)
        and model.get("visibility") == "list"
        and isinstance(model.get("slug"), str)
    ]
    if listed:
        return list(dict.fromkeys(listed))
    return list(
        dict.fromkeys(
            model["slug"]
            for model in models
            if isinstance(model, dict) and isinstance(model.get("slug"), str)
        )
    )


def _agy_models(executable: str) -> list[str]:
    """`agy models` prints tab-separated `<id>\\t<display name>` rows."""
    output = _run_cli(executable, "models")
    ids: list[str] = []
    for line in output.splitlines():
        line = line.strip()
        if "\t" not in line:
            continue
        model_id = line.split("\t", 1)[0].strip()
        if model_id and " " not in model_id:
            ids.append(model_id)
    return list(dict.fromkeys(ids))


def _window_label(minutes: Any) -> str:
    if not isinstance(minutes, (int, float)) or minutes <= 0:
        return "Quota"
    minutes = int(minutes)
    if minutes % 10080 == 0:
        return "This week"
    if minutes % 1440 == 0:
        days = minutes // 1440
        return "24 hours" if days == 1 else f"{days} days"
    hours = minutes / 60
    if hours == int(hours):
        return "1 hour" if hours == 1 else f"{int(hours)} hours"
    return f"{minutes} minutes"


def _parse_reset_epoch(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return int(value)
    text = str(value or "").strip()
    if not text:
        return None
    from datetime import datetime

    try:
        return int(datetime.fromisoformat(text).timestamp())
    except ValueError:
        return None


def _codex_usage(executable: str) -> dict[str, Any] | None:
    """Read ChatGPT plan rate limits from `codex app-server`.

    The app-server speaks JSON-RPC over stdio: `initialize`, an
    `initialized` notification, then `account/rateLimits/read` returns the
    per-limit windows (used percent, window length, reset time), plan and
    credits snapshot.
    """
    import json
    import queue
    import threading

    try:
        proc = subprocess.Popen(
            [executable, "app-server"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    lines: queue.Queue[str] = queue.Queue()

    def _reader() -> None:
        try:
            for line in proc.stdout:
                lines.put(line)
        except (OSError, ValueError):
            pass

    threading.Thread(target=_reader, daemon=True).start()
    payload: dict[str, Any] | None = None
    deadline = time.monotonic() + 15
    try:
        if proc.stdin is None:
            return None

        def _send(message: dict[str, Any]) -> None:
            proc.stdin.write(json.dumps(message) + "\n")
            proc.stdin.flush()

        _send(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"clientInfo": {"name": "memo", "version": "1.0"}},
            }
        )
        _send({"jsonrpc": "2.0", "method": "initialized", "params": {}})
        _send(
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "account/rateLimits/read",
                "params": {},
            }
        )
        while time.monotonic() < deadline:
            try:
                line = lines.get(timeout=max(0.1, deadline - time.monotonic()))
            except queue.Empty:
                break
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if isinstance(message, dict) and message.get("id") == 2:
                result = message.get("result")
                payload = result if isinstance(result, dict) else None
                break
    except (OSError, ValueError):
        payload = None
    finally:
        try:
            if proc.stdin is not None:
                proc.stdin.close()
        except (OSError, ValueError):
            pass
        try:
            proc.wait(timeout=3)
        except subprocess.SubprocessError:
            proc.kill()
    if payload is None:
        return None
    return _normalize_codex_usage(payload)


def _normalize_codex_usage(payload: dict[str, Any]) -> dict[str, Any] | None:
    snapshots = payload.get("rateLimitsByLimitId")
    if not isinstance(snapshots, dict) or not snapshots:
        single = payload.get("rateLimits")
        snapshots = {"codex": single} if isinstance(single, dict) else {}
    limits: list[dict[str, Any]] = []
    plan: str | None = None
    credits: dict[str, Any] | None = None
    for limit_id, snapshot in snapshots.items():
        if not isinstance(snapshot, dict):
            continue
        if plan is None and isinstance(snapshot.get("planType"), str):
            plan = snapshot["planType"]
        if credits is None and isinstance(snapshot.get("credits"), dict):
            credits = snapshot["credits"]
        group = snapshot.get("limitName") or str(limit_id)
        for key in ("primary", "secondary"):
            window = snapshot.get(key)
            if not isinstance(window, dict):
                continue
            used = window.get("usedPercent")
            minutes = window.get("windowDurationMins")
            resets = window.get("resetsAt")
            limits.append(
                {
                    "id": f"{limit_id}:{key}",
                    "group": str(group),
                    "label": _window_label(minutes),
                    "used_percent": (
                        float(used)
                        if isinstance(used, (int, float)) and not isinstance(used, bool)
                        else None
                    ),
                    "window_minutes": (
                        int(minutes)
                        if isinstance(minutes, (int, float))
                        and not isinstance(minutes, bool)
                        else None
                    ),
                    "resets_at": (
                        int(resets)
                        if isinstance(resets, (int, float))
                        and not isinstance(resets, bool)
                        else None
                    ),
                }
            )
    if not limits and plan is None and credits is None:
        return None
    return {
        "plan": plan,
        "limits": limits,
        "credits": _normalize_credits(credits),
    }


def _normalize_credits(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    balance = raw.get("balance")
    return {
        "has_credits": bool(raw.get("hasCredits")),
        "unlimited": bool(raw.get("unlimited")),
        "balance": balance if isinstance(balance, str) else None,
    }


def _agy_group_label(name: Any) -> str:
    text = str(name or "").strip()
    lowered = text.lower()
    if lowered == "claude and gpt models":
        return "Claude/GPT"
    if lowered == "gemini models":
        return "Gemini"
    if lowered.endswith(" models"):
        return text[: -len(" models")].strip() or "Quota"
    return text or "Quota"


def _agy_window(window: Any, fallback: Any) -> tuple[str, int | None]:
    """Map an agy bucket window (`5h`, `weekly`, ...) to a label and minutes."""
    text = str(window or "").strip().lower()
    if text == "5h":
        return "5 hours", 300
    if text in {"weekly", "7d", "week"}:
        return "This week", 10080
    if text in {"daily", "24h", "1d"}:
        return "24 hours", 1440
    if text in {"monthly", "month"}:
        return "This month", 43200
    if text.endswith("h"):
        try:
            hours = int(text[:-1])
        except ValueError:
            hours = 0
        if hours > 0:
            return ("1 hour" if hours == 1 else f"{hours} hours"), hours * 60
    if text.endswith("d"):
        try:
            days = int(text[:-1])
        except ValueError:
            days = 0
        if days > 0:
            return ("1 day" if days == 1 else f"{days} days"), days * 1440
    fallback_text = str(fallback or "").strip()
    return (fallback_text or text or "Quota"), None


def _last_json_object(output: str) -> str | None:
    """`agy usage --json` can be preceded by log lines; take the JSON line."""
    text = output.strip()
    if not text:
        return None
    if text.startswith("{") and text.endswith("}"):
        return text
    for line in reversed(text.splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            return line
    return None


def _agy_usage(executable: str) -> dict[str, Any] | None:
    """Read Antigravity quotas from `agy usage --json` (needs `agy` 1.5.22+)."""
    import json

    output = _run_cli(executable, "usage", "--json", timeout=25)
    raw = _last_json_object(output)
    if raw is None:
        return None
    try:
        payload = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(payload, dict):
        return None
    status = payload.get("status")
    if status and str(status).upper() != "SUCCESS":
        return None
    command = payload.get("command")
    data = command.get("data") if isinstance(command, dict) else None
    groups = data.get("groups") if isinstance(data, dict) else None
    if not isinstance(groups, list):
        return {"plan": None, "limits": [], "credits": None}
    limits: list[dict[str, Any]] = []
    for group in groups:
        if not isinstance(group, dict):
            continue
        group_label = _agy_group_label(group.get("name"))
        buckets = group.get("buckets")
        rows: list[dict[str, Any]] = []
        bucket_list = buckets if isinstance(buckets, list) else []
        for bucket in bucket_list:
            if not isinstance(bucket, dict):
                continue
            label, minutes = _agy_window(
                bucket.get("window"), bucket.get("name")
            )
            fraction = bucket.get("remaining_fraction")
            used = None
            if isinstance(fraction, (int, float)) and not isinstance(
                fraction, bool
            ):
                used = round(
                    min(100.0, max(0.0, (1.0 - float(fraction)) * 100.0)), 1
                )
            bucket_id = bucket.get("id") or bucket.get("window") or label
            rows.append(
                {
                    "id": f"{group_label}:{bucket_id}",
                    "group": group_label,
                    "label": label,
                    "used_percent": used,
                    "window_minutes": minutes,
                    "resets_at": _parse_reset_epoch(bucket.get("reset_time")),
                }
            )
        rows.sort(key=lambda row: row["window_minutes"] or 10**9)
        limits.extend(rows)
    return {"plan": None, "limits": limits, "credits": None}


def _claude_signed_in(executable: str) -> bool:
    """`claude auth status` exits 0 when the CLI has usable credentials."""
    try:
        completed = subprocess.run(
            [executable, "auth", "status"],
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return completed.returncode == 0


def _antigravity_signed_in(executable: str) -> bool:
    """`agy login --status` exits 0 when the CLI has usable credentials."""
    try:
        completed = subprocess.run(
            [executable, "login", "--status"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return completed.returncode == 0


def _opencode_signed_in(executable: str) -> bool | None:
    """`opencode auth list` prints one line per credential; `stored` marks a saved login."""
    try:
        completed = subprocess.run(
            [executable, "auth", "list"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if completed.returncode != 0:
        return None
    return "stored" in (completed.stdout or "").lower()


def _hermes_signed_in(executable: str) -> bool | None:
    """`hermes auth list` prints pooled credentials as `#<n>` lines per provider."""
    import re

    try:
        completed = subprocess.run(
            [executable, "auth", "list"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if completed.returncode != 0:
        return None
    return any(
        re.match(r"\s*#\d+", line)
        for line in (completed.stdout or "").splitlines()
    )


def _cursor_signed_in(executable: str) -> bool | None:
    """`cursor-agent status --format json` reports `isAuthenticated`."""
    import json

    try:
        completed = subprocess.run(
            [executable, "status", "--format", "json"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if completed.returncode != 0:
        return None
    try:
        payload = json.loads(completed.stdout or "")
    except ValueError:
        return None
    if not isinstance(payload, dict):
        return None
    value = payload.get("isAuthenticated")
    return value if isinstance(value, bool) else None


def _devin_signed_in(executable: str) -> bool | None:
    """`devin auth status` exits 0 and prints "Logged in" when signed in."""
    try:
        completed = subprocess.run(
            [executable, "auth", "status"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if completed.returncode != 0:
        return None
    return "logged in" in (completed.stdout or "").lower()


def _devin_acp_models_from_result(result: Any) -> list[str]:
    """Pick the model choices from an ACP `session/new` result."""
    if not isinstance(result, dict):
        return []
    config_options = result.get("configOptions")
    if not isinstance(config_options, list):
        return []
    for option in config_options:
        if not isinstance(option, dict):
            continue
        if option.get("id") != "model" and option.get("category") != "model":
            continue
        choices = option.get("options")
        if not isinstance(choices, list):
            continue
        ids = [
            choice["value"]
            for choice in choices
            if isinstance(choice, dict)
            and isinstance(choice.get("value"), str)
            and choice["value"]
        ]
        if ids:
            return list(dict.fromkeys(ids))
    return []


def _devin_acp_models(executable: str, timeout: float = 20.0) -> list[str]:
    """Read the models the signed-in Devin plan allows over ACP.

    `devin models` lists every model in the registry, including models gated
    behind a higher plan tier. The CLI's ACP `session/new` config options are
    filtered by the account plan, so Memo asks the CLI over stdio instead.
    """
    import queue
    import tempfile
    import threading

    workspace = tempfile.mkdtemp(prefix="memo-devin-models-")
    try:
        process = subprocess.Popen(
            [executable, "acp"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            cwd=workspace,
        )
    except (OSError, subprocess.SubprocessError):
        shutil.rmtree(workspace, ignore_errors=True)
        return []

    lines: queue.Queue[str | None] = queue.Queue()

    def pump() -> None:
        if process.stdout is None:
            lines.put(None)
            return
        for line in process.stdout:
            lines.put(line)
        lines.put(None)

    threading.Thread(target=pump, daemon=True).start()
    deadline = time.monotonic() + timeout

    def send(payload: dict[str, Any]) -> bool:
        if process.stdin is None:
            return False
        try:
            process.stdin.write(json.dumps(payload) + "\n")
            process.stdin.flush()
            return True
        except (OSError, ValueError):
            return False

    def response(wanted_id: int) -> dict[str, Any] | None:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            try:
                line = lines.get(timeout=remaining)
            except queue.Empty:
                return None
            if line is None:
                return None
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if isinstance(message, dict) and message.get("id") == wanted_id:
                return message

    try:
        if not send(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": 1,
                    "clientCapabilities": {},
                    "clientInfo": {"name": "memo", "version": "1.0"},
                },
            }
        ):
            return []
        if response(1) is None:
            return []
        if not send(
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "session/new",
                "params": {"cwd": workspace, "mcpServers": []},
            }
        ):
            return []
        reply = response(2)
        result = reply.get("result") if isinstance(reply, dict) else None
        models = _devin_acp_models_from_result(result)
        session_id = result.get("sessionId") if isinstance(result, dict) else None
        if isinstance(session_id, str) and session_id:
            send(
                {
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "session/delete",
                    "params": {"sessionId": session_id},
                }
            )
        return models
    finally:
        if process.stdin is not None:
            try:
                process.stdin.close()
            except OSError:
                pass
        try:
            process.terminate()
            process.wait(timeout=3)
        except (OSError, subprocess.SubprocessError):
            try:
                process.kill()
            except OSError:
                pass
        shutil.rmtree(workspace, ignore_errors=True)


def _devin_models(executable: str) -> list[str]:
    """Models the signed-in Devin plan allows; text listing as a fallback."""
    models = _devin_acp_models(executable)
    if models:
        return models
    # Older CLIs without ACP model config: `devin models` prints indented
    # `<id>  <name>  [pricing]` rows per family.
    output = _run_cli(executable, "models", timeout=20)
    ids: list[str] = []
    for line in output.splitlines():
        if not line.startswith((" ", "\t")):
            continue
        parts = line.split()
        if not parts:
            continue
        model_id = parts[0]
        if model_id.endswith(":"):
            continue
        ids.append(model_id)
    return list(dict.fromkeys(ids))


# Headless CLI calls that list the models the CLI can use, in order of
# preference. JSON output is parsed first; text output falls back to rows.
_MODEL_DISCOVERY: dict[str, tuple[tuple[str, ...], ...]] = {
    "qwen": (("--list-models",),),
    "kimi": (("provider", "catalog", "list", "--json"),),
    "command-code": (("--list-models",),),
    "kiro": (
        ("chat", "--list-models", "--format", "json"),
        ("chat", "--list-models"),
    ),
    "qoder": (("--list-models",), ("--list-models", "-o", "json")),
    "omp": (("models", "--json"), ("models",)),
    "gemini": (("models", "--output-format", "json"), ("--list-models",)),
}

_MODEL_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$")
_MODEL_HEADER_WORDS = {
    "name",
    "model",
    "models",
    "id",
    "available",
    "listed",
    "description",
    "provider",
    "context",
    "input",
    "output",
    "price",
    "size",
    "modified",
    "default",
    "none",
}


def _read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _file_has_text(path: Path) -> bool:
    return len(_read_text(path).strip()) > 2


def _any_auth_file(directory: Path, names: tuple[str, ...]) -> bool:
    return any(_file_has_text(directory / name) for name in names)


def _copilot_signed_in() -> bool:
    """Copilot stores signed-in GitHub users in ~/.copilot/config.json."""
    text = _read_text(Path.home() / ".copilot" / "config.json")
    return bool(re.search(r'"loggedInUsers"\s*:\s*\[\s*[^\]\s]', text))


def _kimi_signed_in() -> bool:
    """Kimi Code keeps active tokens in <data>/credentials/kimi-code*.json."""
    root = Path(os.environ.get("KIMI_CODE_HOME") or (Path.home() / ".kimi-code"))
    credentials = root / "credentials"
    try:
        entries = list(credentials.iterdir())
    except OSError:
        return False
    for path in entries:
        if not re.match(r"^kimi-code(?:-env-[0-9a-f]+)?\.json$", path.name):
            continue
        text = _read_text(path)
        if not text.strip():
            continue
        try:
            token = json.loads(text)
        except ValueError:
            continue
        if not isinstance(token, dict):
            continue
        if token.get("access_token") == "" and token.get("refresh_token") == "":
            continue
        return True
    return False


def _kiro_signed_in(executable: str) -> bool:
    try:
        completed = subprocess.run(
            [executable, "whoami", "--format", "json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    if completed.returncode != 0:
        return False
    output = (completed.stdout or "").strip().lower()
    return bool(output) and "not logged in" not in output


def _cli_status_ready(executable: str, args: tuple[str, ...]) -> bool | None:
    """Read a CLI's own JSON status output, when it offers one."""
    try:
        completed = subprocess.run(
            [executable, *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if completed.returncode != 0:
        return False
    text = (completed.stdout or "").strip()
    if not text:
        return None
    try:
        data = json.loads(text)
    except ValueError:
        return text.lower() not in {"not logged in", "false", "null"}
    keys = (
        "authenticated",
        "loggedIn",
        "logged_in",
        "signedIn",
        "signed_in",
        "isAuthenticated",
    )

    def read_flags(value: object) -> bool | None:
        if isinstance(value, bool):
            return value
        if isinstance(value, dict):
            for key in keys:
                flag = value.get(key)
                if isinstance(flag, bool):
                    return flag
            for nested in value.values():
                if isinstance(nested, dict):
                    found = read_flags(nested)
                    if found is not None:
                        return found
        return None

    flag = read_flags(data)
    if flag is not None:
        return flag
    return None


def _omp_signed_in() -> bool:
    """OMP uses saved provider credentials or the usual provider API keys."""
    if any(
        os.environ.get(name)
        for name in (
            "ANTHROPIC_API_KEY",
            "OPENAI_API_KEY",
            "GEMINI_API_KEY",
            "GROQ_API_KEY",
            "OPENROUTER_API_KEY",
            "XAI_API_KEY",
            "MISTRAL_API_KEY",
            "DEEPSEEK_API_KEY",
        )
    ):
        return True
    root = Path.home() / ".omp"
    for path in (
        root / "agent" / "models.yml",
        root / "agent" / "config.yml",
        root / "agent" / "auth.json",
        root / "config.yml",
        root / "config.json",
    ):
        if _file_has_text(path):
            return True
    return False


def _minimax_code_signed_in() -> bool:
    """MiniMax Code saves login files under <data dir>/auth or a config key."""
    data_dir = Path(
        os.environ.get("MINIMAX_DATA_DIR") or (Path.home() / ".minimax")
    )
    auth_dir = data_dir / "auth"
    login_files = {"auth.json", "auth-state.json", "credentials.enc"}
    try:
        pending = [(auth_dir, 4)]
        while pending:
            folder, depth = pending.pop()
            try:
                entries = list(folder.iterdir())
            except OSError:
                continue
            for entry in entries:
                if entry.is_file() and entry.name in login_files:
                    return True
                if entry.is_dir() and depth > 0:
                    pending.append((entry, depth - 1))
    except OSError:
        pass
    config = _read_text(data_dir / "config.yaml")
    return bool(
        re.search(r"^minimaxModelSource:[ \t]*[\"']?minimax_api_key\b", config, re.M)
        and re.search(
            r"^minimax_api:[ \t]*\r?\n(?:[ \t]+.*\r?\n)*?[ \t]+apiKey:[ \t]*[\"']?[^\s\"'#]",
            config,
            re.M,
        )
    )


def _clean_model_id(value: str) -> str:
    value = value.strip().strip("`\"'*,;")
    if value.startswith("models/"):
        value = value.removeprefix("models/")
    if not value or value.lower() in _MODEL_HEADER_WORDS:
        return ""
    if not _MODEL_ID_RE.match(value):
        return ""
    if len(value) < 2:
        return ""
    return value


def _json_model_ids(payload: object) -> list[str]:
    ids: list[str] = []
    if isinstance(payload, str):
        cleaned = _clean_model_id(payload)
        return [cleaned] if cleaned and " " not in payload else []
    if isinstance(payload, list):
        for item in payload:
            ids.extend(_json_model_ids(item))
        return list(dict.fromkeys(ids))
    if isinstance(payload, dict):
        for key in ("id", "modelId", "model_id", "model", "alias", "slug", "name"):
            value = payload.get(key)
            if isinstance(value, str):
                cleaned = _clean_model_id(value)
                if cleaned:
                    ids.append(cleaned)
                    return ids
        for key, value in payload.items():
            if key in ("models", "data", "items", "catalog", "providers", "available", "options") or isinstance(value, (list, dict)):
                ids.extend(_json_model_ids(value))
        if not ids and all(not isinstance(value, (dict, list)) for value in payload.values()):
            for key in payload:
                cleaned = _clean_model_id(key)
                if cleaned:
                    ids.append(cleaned)
    return list(dict.fromkeys(ids))


def _line_model_ids(output: str) -> list[str]:
    ids: list[str] = []
    for line in output.splitlines():
        text = line.strip().lstrip("-*•> ").strip()
        if not text or text.startswith(("#", "available", "no ")):
            continue
        candidates = re.findall(r"[A-Za-z0-9][A-Za-z0-9._:/@+()-]*", text)
        chosen = ""
        if len(candidates) == 1:
            chosen = _clean_model_id(candidates[0].rstrip("()"))
        else:
            for candidate in candidates:
                cleaned = _clean_model_id(candidate.rstrip("()"))
                if cleaned and ("/" in cleaned or any(ch.isdigit() for ch in cleaned) or cleaned.lower() == "auto"):
                    chosen = cleaned
                    break
        if chosen and chosen not in ids:
            ids.append(chosen)
    return ids


def _discover_models(
    executable: str, commands: tuple[tuple[str, ...], ...]
) -> list[str]:
    decoder = json.JSONDecoder()
    for command in commands:
        output = _run_cli(executable, *command, timeout=20)
        text = output.strip()
        if not text:
            continue
        for opener in ("[", "{"):
            start = text.find(opener)
            if start < 0:
                continue
            try:
                payload, _ = decoder.raw_decode(text[start:])
            except ValueError:
                continue
            ids = _json_model_ids(payload)
            if ids:
                return ids
        ids = _line_model_ids(text)
        if ids:
            return ids
    return []


def _grok_auth_file_exists() -> bool:
    """Grok caches OAuth credentials in ~/.grok/auth.json."""
    return (Path.home() / ".grok" / "auth.json").is_file()


def _local_server_up(url: str, timeout: float = 0.6) -> bool:
    """Cheap reachability probe for local model servers."""
    import urllib.request

    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            return response.status < 500
    except (OSError, ValueError):
        return False


def _ollama_server_models() -> list[str]:
    """`GET /api/tags` lists pulled models without needing the `ollama` CLI."""
    import json
    import urllib.request

    try:
        with urllib.request.urlopen(
            "http://127.0.0.1:11434/api/tags", timeout=1.5
        ) as response:
            payload = json.loads(response.read(1024 * 1024))
    except (OSError, ValueError):
        return []
    models = payload.get("models") if isinstance(payload, dict) else None
    if not isinstance(models, list):
        return []
    return list(
        dict.fromkeys(
            item["name"]
            for item in models
            if isinstance(item, dict) and isinstance(item.get("name"), str)
        )
    )


def _ollama_models(executable: str) -> list[str]:
    output = _run_cli(executable, "list")
    if not output:
        return []
    lines = output.splitlines()
    return list(
        dict.fromkeys(
            line.split()[0] for line in lines[1:] if line.strip() and line.split()
        )
    )


def _lmstudio_models() -> list[str]:
    """LM Studio serves an OpenAI-compatible model list on its local server."""
    import json
    import urllib.request

    try:
        with urllib.request.urlopen(
            "http://127.0.0.1:1234/v1/models", timeout=3
        ) as response:
            payload = json.loads(response.read(1024 * 1024))
    except Exception:
        return []
    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, list):
        return []
    return list(
        dict.fromkeys(
            item["id"]
            for item in data
            if isinstance(item, dict) and isinstance(item.get("id"), str)
        )
    )


def _opencode_models(executable: str) -> list[str]:
    """`opencode models` prints one provider/model id per line."""
    output = _run_cli(executable, "models")
    return list(
        dict.fromkeys(
            line.strip()
            for line in output.splitlines()
            if "/" in line.strip() and not line.strip().startswith(("-", "#"))
        )
    )


HERMES_CATALOG_URL = "https://hermes-agent.nousresearch.com/docs/api/model-catalog.json"


def _hermes_home() -> Path:
    """Mirror Hermes' own data-home resolution (hermes_constants.py)."""
    override = os.environ.get("HERMES_HOME", "").strip()
    if override:
        return Path(os.path.expandvars(os.path.expanduser(override)))
    suffix = os.environ.get("HERMES_DATA_DIR_SUFFIX", "")
    if sys.platform == "win32":
        local_appdata = os.environ.get("LOCALAPPDATA", "").strip()
        base = Path(local_appdata) if local_appdata else Path.home() / "AppData" / "Local"
        return base / f"hermes{suffix}"
    return Path.home() / f".hermes{suffix}"


def _hermes_catalog_ids(payload: Any) -> list[str]:
    """Model ids from a Hermes model-catalog manifest, as `<provider>:<model>`.

    That qualified form is what Hermes' own `/model` command and `--model` flag
    accept, so a selected id routes back into the CLI unchanged.
    """
    providers = payload.get("providers") if isinstance(payload, dict) else None
    if not isinstance(providers, dict):
        return []
    entries: list[str] = []
    for provider_id, provider in providers.items():
        if not isinstance(provider, dict):
            continue
        models = provider.get("models")
        if not isinstance(models, list):
            continue
        prefix = str(provider_id).strip().lower()
        if not prefix:
            continue
        for model in models:
            if not isinstance(model, dict):
                continue
            model_id = model.get("id")
            if not isinstance(model_id, str) or not model_id.strip():
                continue
            entries.append(f"{prefix}:{model_id.strip()}")
    return list(dict.fromkeys(entries))


def _hermes_provider_models() -> list[str]:
    """Model ids the Hermes CLI last fetched live for each configured provider.

    ``hermes model`` populates ``<hermes home>/provider_models_cache.json`` with
    each provider's real ``/v1/models`` list; entries flagged ``fallback`` are
    degraded curated rows and are skipped.
    """
    import json

    cache_path = _hermes_home() / "provider_models_cache.json"
    try:
        payload = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(payload, dict):
        return []
    entries: list[str] = []
    for slug, entry in payload.items():
        if not isinstance(slug, str) or not isinstance(entry, dict):
            continue
        if entry.get("fallback"):
            continue
        models = entry.get("models")
        if not isinstance(models, list):
            continue
        prefix = slug.strip().lower()
        if not prefix:
            continue
        for model in models:
            if isinstance(model, str) and model.strip():
                entries.append(f"{prefix}:{model.strip()}")
    return list(dict.fromkeys(entries))


def _hermes_models() -> list[str]:
    """Hermes' model list: the CLI's live provider cache, else its curated catalog.

    The curated catalog never breaks the picker, so a missing or stale source is
    safe to ignore here too.
    """
    cli_models = _hermes_provider_models()
    if cli_models:
        return cli_models

    import json
    import urllib.request

    catalog_path = _hermes_home() / "cache" / "model_catalog.json"
    try:
        payload = json.loads(catalog_path.read_text(encoding="utf-8"))
        ids = _hermes_catalog_ids(payload)
        if ids:
            return ids
    except (OSError, ValueError):
        pass

    try:
        with urllib.request.urlopen(HERMES_CATALOG_URL, timeout=5) as response:
            payload = json.loads(response.read(1024 * 1024))
    except Exception:
        return []
    return _hermes_catalog_ids(payload)


# PowerShell equivalents for backends whose Unix install is a curl|sh pipe.
_WINDOWS_INSTALL_COMMANDS = {
    "cursor": "irm 'https://cursor.com/install?win32=true' | iex",
    "grok-build": "irm https://x.ai/cli/unified/install.ps1 | iex",
    "devin": "irm https://static.devin.ai/cli/setup.ps1 | iex",
    "kimi": "irm https://code.kimi.com/kimi-code/install.ps1 | iex",
    "droid": "irm https://app.factory.ai/cli/windows | iex",
    "kiro": "irm 'https://cli.kiro.dev/install.ps1' | iex",
    "mistral-vibe": (
        "powershell -ExecutionPolicy ByPass -c "
        "'irm https://astral.sh/uv/install.ps1 | iex; uv tool install mistral-vibe'"
    ),
}


CLI_BACKENDS: tuple[CLIBackend, ...] = (
    CLIBackend(
        "codex",
        "Codex CLI",
        "codex",
        "--model",
        "isolated",
        "https://developers.openai.com/codex/cli",
        "npm install -g @openai/codex@latest",
    ),
    CLIBackend(
        "claude",
        "Claude Code",
        "claude",
        "--model",
        "disabled",
        "https://docs.anthropic.com/en/docs/claude-code/setup",
        "npm install -g @anthropic-ai/claude-code",
    ),
    CLIBackend(
        "antigravity",
        "Antigravity CLI",
        "agy",
        "--model",
        "isolated",
        "https://antigravity.google/download",
        "Install Antigravity, then enable its command-line tool.",
    ),
    CLIBackend(
        "opencode",
        "OpenCode",
        "opencode",
        "--model",
        "isolated",
        "https://opencode.ai/docs/",
        "npm install -g opencode-ai",
    ),
    CLIBackend(
        "ollama",
        "Ollama",
        "ollama",
        None,
        "not-applicable",
        "https://ollama.com/download",
        "brew install ollama",
    ),
    CLIBackend(
        "lmstudio",
        "LM Studio",
        "lms",
        None,
        "not-applicable",
        "https://lmstudio.ai/download",
        "Install LM Studio, then run: lms bootstrap",
    ),
    CLIBackend(
        "grok-build",
        "Grok",
        "grok-build",
        "--model",
        "isolated",
        "https://docs.x.ai/docs/grok-build",
        "curl -fsSL https://x.ai/cli/unified/install.sh | bash",
    ),
    CLIBackend(
        "cursor",
        "Grok Build",
        "agent",
        "--model",
        "isolated",
        "https://cursor.com/docs/cli/installation",
        "curl https://cursor.com/install -fsS | bash",
    ),
    CLIBackend(
        "hermes",
        "Hermes Agent",
        "hermes",
        "--model",
        "disabled",
        "https://github.com/NousResearch/hermes-agent",
        "Follow the Hermes Agent installation guide.",
    ),
    CLIBackend(
        "pi",
        "Pi",
        "pi",
        "--model",
        "disabled",
        "https://github.com/badlogic/pi-mono",
        "npm install -g @mariozechner/pi-coding-agent",
    ),
    CLIBackend(
        "devin",
        "Devin CLI",
        "devin",
        "--model",
        "isolated",
        "https://docs.devin.ai/cli",
        "curl -fsSL https://cli.devin.ai/install.sh | bash",
    ),
    CLIBackend(
        "copilot",
        "GitHub Copilot",
        "copilot",
        "--model",
        "isolated",
        "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli",
        "npm install -g @github/copilot",
    ),
    CLIBackend(
        "cline",
        "Cline",
        "cline",
        "--model",
        "isolated",
        "https://docs.cline.bot/cli/cli-reference",
        "npm install -g cline",
    ),
    CLIBackend(
        "qwen",
        "Qwen Code",
        "qwen",
        "--model",
        "isolated",
        "https://qwenlm.github.io/qwen-code-docs/en/users/features/headless/",
        "npm install -g @qwen-code/qwen-code@latest",
    ),
    CLIBackend(
        "kimi",
        "Kimi Code",
        "kimi",
        "--model",
        "isolated",
        "https://moonshotai.github.io/kimi-code/en/guides/getting-started.html",
        "curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash",
    ),
    CLIBackend(
        "droid",
        "Droid",
        "droid",
        "--model",
        "isolated",
        "https://docs.factory.ai/droid-cli/quickstart",
        "curl -fsSL https://app.factory.ai/cli | sh",
    ),
    CLIBackend(
        "command-code",
        "Command Code",
        "command-code",
        "--model",
        "isolated",
        "https://commandcode.ai/docs/reference/cli",
        "npm install -g command-code",
    ),
    CLIBackend(
        "kiro",
        "Kiro",
        "kiro-cli",
        "--model",
        "isolated",
        "https://kiro.dev/docs/cli/",
        "curl -fsSL https://cli.kiro.dev/install | bash",
    ),
    CLIBackend(
        "qoder",
        "Qoder",
        "qodercli",
        "--model",
        "isolated",
        "https://www.npmjs.com/package/@qoder-ai/qodercli",
        "npm install -g @qoder-ai/qodercli",
    ),
    CLIBackend(
        "omp",
        "OMP",
        "omp",
        "--model",
        "isolated",
        "https://omp.sh/docs/cli",
        "npm install -g @oh-my-pi/pi-coding-agent",
    ),
    CLIBackend(
        "minimax-code",
        "MiniMax Code",
        "mcode",
        "--model",
        "isolated",
        "https://www.npmjs.com/package/@minimax-ai/code",
        "npm install -g @minimax-ai/code",
    ),
    CLIBackend(
        "mistral-vibe",
        "Mistral Vibe",
        "vibe",
        "--model",
        "isolated",
        "https://docs.mistral.ai/vibe/code/cli/install-setup",
        "curl -LsSf https://mistral.ai/vibe/install.sh | bash",
    ),
    CLIBackend(
        "gemini",
        "Gemini CLI",
        "gemini",
        "--model",
        "isolated",
        "https://geminicli.com/docs/cli/headless",
        "npm install -g @google/gemini-cli",
    ),
    CLIBackend(
        "deepseek",
        "DeepSeek Harness",
        "dsh",
        None,
        "isolated",
        "https://github.com/deepseek-ai/deepseek-harness",
        "npm install -g @deepseek-ai/dsh",
    ),
)

_BACKENDS_BY_ID = {backend.id: backend for backend in CLI_BACKENDS}


def get_cli_backend(backend_id: str) -> CLIBackend:
    try:
        return _BACKENDS_BY_ID[backend_id]
    except KeyError as exc:
        raise ValueError(f"Unknown CLI backend: {backend_id}") from exc


def validate_agent_config(value: object) -> tuple[CLIBackend, str]:
    if not isinstance(value, dict):
        raise ValueError("memo_agent must be an object")
    backend_id = value.get("cli")
    model = value.get("model")
    if not isinstance(backend_id, str) or not backend_id:
        raise ValueError("memo_agent.cli must be a non-empty string")
    if not isinstance(model, str) or not model.strip():
        raise ValueError("memo_agent.model must be a non-empty string")
    allowed_tools = value.get("allowedTools")
    if allowed_tools is not None and (
        not isinstance(allowed_tools, list)
        or not all(
            isinstance(tool, str) and tool in {"browser", "computer", "integrations"}
            for tool in allowed_tools
        )
    ):
        raise ValueError("memo_agent.allowedTools contains an unknown tool group")
    permission_mode = value.get("permissionMode", "always_ask")
    if permission_mode not in {"full_access", "approve_for_me", "always_ask"}:
        raise ValueError("memo_agent.permissionMode is invalid")
    thinking_mode = value.get("thinkingMode")
    if thinking_mode is not None and thinking_mode not in {
        "off",
        "low",
        "medium",
        "high",
    }:
        raise ValueError("memo_agent.thinkingMode is invalid")
    for field in ("allowedComposioTools", "allowedMcpServers"):
        items = value.get(field, [])
        if not isinstance(items, list) or not all(
            isinstance(item, str) and item.strip() for item in items
        ):
            raise ValueError(f"memo_agent.{field} must be a list of names")
    return get_cli_backend(backend_id), model.strip()
