"""Live model catalog backed by models.dev (same source OpenCode/OpenMausBot use).

Fetches https://models.dev/api.json, keeps only providers Memo can route to and
only tool-calling text models, caches the result on disk for 24h, and falls back
to the last good cache when the network is unavailable.
"""

from __future__ import annotations

import http.client
import json
import os
import queue
import ssl
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any

from utils.provider_transport import PROVIDERS

MODELS_DEV_URL = "https://models.dev/api.json"
CACHE_MAX_AGE_S = 24 * 60 * 60
FETCH_TIMEOUT_S = 10
FETCH_DEADLINE_S = 20
CATALOG_WAIT_TIMEOUT_S = 4
READ_CHUNK_SIZE = 64 * 1024
MAX_BYTES = 20 * 1024 * 1024

# models.dev provider ids that map onto Memo provider prefixes.
PROVIDER_ALIASES = {
    "google": "google",
    "google-vertex": "google",
    "openai": "openai",
    "azure-openai": "openai",
    "anthropic": "anthropic",
    "groq": "groq",
    "openrouter": "openrouter",
    "xai": "xai",
    "minimax": "minimax",
    "vercel": "vercel",
    "ollama": "ollama",
    "lmstudio": "lmstudio",
    "opencode": "opencode",
    "opencode-go": "opencode-go",
}

_refresh_guard = threading.Lock()
_refresh_thread: threading.Thread | None = None
_refresh_queue: queue.Queue[dict[str, list[str]] | None] | None = None


def _cache_path() -> Path:
    override = os.environ.get("MEMO_MODEL_CATALOG_CACHE")
    if override:
        return Path(override)
    return Path.home() / ".memo" / "model-catalog.json"


def _usable(model: dict[str, Any]) -> bool:
    if "{" in model.get("id", "") or "}" in model.get("id", ""):
        return False
    if model.get("tool_call") is False:
        return False
    modalities = model.get("modalities") or {}
    inputs = modalities.get("input") or []
    outputs = modalities.get("output") or []
    if inputs and "text" not in inputs:
        return False
    return not (outputs and "text" not in outputs)


def _trim(raw: dict[str, Any]) -> dict[str, list[str]]:
    catalog: dict[str, list[str]] = {}
    for source_id, provider in raw.items():
        prefix = PROVIDER_ALIASES.get(source_id)
        if prefix is None or prefix not in PROVIDERS:
            continue
        models = provider.get("models") if isinstance(provider, dict) else None
        if not isinstance(models, dict):
            continue
        names = sorted(
            model_id
            for model_id, model in models.items()
            if isinstance(model, dict) and _usable(model)
        )
        if not names:
            continue
        bucket = catalog.setdefault(prefix, [])
        for name in names:
            entry = f"{prefix}/{name}"
            if entry not in bucket:
                bucket.append(entry)
    return catalog


def _read_cache(path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("models"), dict):
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return None


def _write_cache(path: Path, catalog: dict[str, list[str]]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(
            json.dumps(
                {"fetched_at": time.time(), "models": catalog},
                separators=(",", ":"),
            ),
            encoding="utf-8",
        )
        tmp.replace(path)
    except OSError:
        pass


def _fetch_catalog_payload() -> dict[str, Any]:
    parsed = urllib.parse.urlsplit(MODELS_DEV_URL)
    connection = http.client.HTTPSConnection(
        parsed.hostname or "models.dev",
        parsed.port or 443,
        timeout=FETCH_TIMEOUT_S,
        context=ssl.create_default_context(),
    )
    try:
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"
        connection.request(
            "GET",
            path,
            headers={"accept": "application/json", "user-agent": "memo/1.0"},
        )
        response = connection.getresponse()
        if response.status != 200:
            raise RuntimeError(f"models.dev returned HTTP {response.status}")

        deadline = time.monotonic() + FETCH_DEADLINE_S
        chunks: list[bytes] = []
        size = 0
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("models.dev fetch timed out")
            if connection.sock is not None:
                connection.sock.settimeout(remaining)
            chunk = response.read1(min(READ_CHUNK_SIZE, MAX_BYTES + 1 - size))
            if not chunk:
                break
            chunks.append(chunk)
            size += len(chunk)
            if size > MAX_BYTES:
                raise RuntimeError("models.dev payload too large")
        payload = json.loads(b"".join(chunks))
    finally:
        connection.close()

    if not isinstance(payload, dict):
        raise TypeError("models.dev payload is not an object")
    return payload


def _fetch_catalog() -> dict[str, list[str]]:
    return _trim(_fetch_catalog_payload())


def _catalog_worker(
    path: Path,
    result_queue: queue.Queue[dict[str, list[str]] | None],
) -> None:
    global _refresh_queue, _refresh_thread

    try:
        catalog = _fetch_catalog()
        if catalog:
            _write_cache(path, catalog)
            result_queue.put(catalog)
        else:
            result_queue.put(None)
    except Exception:  # noqa: BLE001 - catalog refresh must fail closed.
        result_queue.put(None)
    finally:
        with _refresh_guard:
            if _refresh_thread is threading.current_thread():
                _refresh_thread = None
                _refresh_queue = None


def _refresh_in_background(path: Path) -> queue.Queue[dict[str, list[str]] | None]:
    global _refresh_queue, _refresh_thread

    with _refresh_guard:
        if (
            _refresh_thread is not None
            and _refresh_thread.is_alive()
            and _refresh_queue is not None
        ):
            return _refresh_queue
        result_queue: queue.Queue[dict[str, list[str]] | None] = queue.Queue(maxsize=1)
        thread = threading.Thread(
            target=_catalog_worker,
            args=(path, result_queue),
            name="memo-model-catalog",
            daemon=True,
        )
        _refresh_queue = result_queue
        _refresh_thread = thread
        thread.start()
        return result_queue


def load_catalog(force_refresh: bool = False) -> dict[str, list[str]]:
    """Return {provider: [provider/model, ...]} using cache or a fresh fetch."""
    path = _cache_path()
    cached = _read_cache(path)
    fetched_at = cached.get("fetched_at", 0) if cached is not None else 0
    try:
        fresh = (
            cached is not None
            and time.time() - float(fetched_at) < CACHE_MAX_AGE_S
        )
    except (TypeError, ValueError):
        fresh = False
    if fresh and not force_refresh:
        return cached["models"]

    if os.environ.get("MEMO_DISABLE_MODEL_CATALOG_FETCH"):
        return (cached or {}).get("models", {})

    if cached is not None and not force_refresh:
        _refresh_in_background(path)
        return cached["models"]

    result_queue = _refresh_in_background(path)
    catalog = None
    try:
        catalog = result_queue.get(timeout=CATALOG_WAIT_TIMEOUT_S)
    except queue.Empty:
        pass
    if catalog:
        return catalog
    return (cached or {}).get("models", {})


def catalog_model_ids() -> list[str]:
    catalog = load_catalog()
    return [entry for entries in catalog.values() for entry in entries]
