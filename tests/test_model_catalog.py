import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from utils.gateway import model_catalog


class ModelCatalogTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.cache_path = Path(self.tmp.name) / "model-catalog.json"
        self.env = patch.dict(
            os.environ,
            {"MEMO_MODEL_CATALOG_CACHE": str(self.cache_path)},
        )
        self.env.start()
        model_catalog._refresh_thread = None
        model_catalog._refresh_queue = None

    def tearDown(self) -> None:
        model_catalog._refresh_thread = None
        model_catalog._refresh_queue = None
        self.env.stop()
        self.tmp.cleanup()

    def write_cache(self, models: dict[str, list[str]], age: float = 0) -> None:
        self.cache_path.write_text(
            json.dumps({"fetched_at": time.time() - age, "models": models}),
            encoding="utf-8",
        )

    def wait_for_cached_models(self, models: dict[str, list[str]]) -> None:
        deadline = time.time() + 2
        while time.time() < deadline:
            try:
                cached = json.loads(self.cache_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                cached = {}
            if cached.get("models") == models:
                return
            time.sleep(0.01)
        self.fail(f"cache did not refresh to {models!r}")

    def test_fresh_cache_does_not_fetch(self) -> None:
        self.write_cache({"openai": ["openai/gpt-old"]})
        with patch.object(
            model_catalog,
            "_fetch_catalog",
            side_effect=AssertionError("fresh cache should not fetch"),
        ):
            self.assertEqual(
                model_catalog.load_catalog(),
                {"openai": ["openai/gpt-old"]},
            )

    def test_stale_cache_returns_immediately_and_refreshes(self) -> None:
        self.write_cache(
            {"openai": ["openai/gpt-old"]},
            age=model_catalog.CACHE_MAX_AGE_S + 1,
        )

        def fake_fetch() -> dict[str, list[str]]:
            return {"openai": ["openai/gpt-new"]}

        with patch.object(model_catalog, "_fetch_catalog", side_effect=fake_fetch):
            self.assertEqual(
                model_catalog.load_catalog(),
                {"openai": ["openai/gpt-old"]},
            )

        self.wait_for_cached_models({"openai": ["openai/gpt-new"]})

    def test_missing_cache_waits_for_fetch(self) -> None:
        def fake_fetch() -> dict[str, list[str]]:
            return {"openai": ["openai/gpt-new"]}

        with patch.object(model_catalog, "_fetch_catalog", side_effect=fake_fetch):
            self.assertEqual(
                model_catalog.load_catalog(),
                {"openai": ["openai/gpt-new"]},
            )

        self.assertEqual(
            json.loads(self.cache_path.read_text(encoding="utf-8"))["models"],
            {"openai": ["openai/gpt-new"]},
        )

    def test_slow_fetch_returns_empty_but_still_caches(self) -> None:
        def fake_fetch() -> dict[str, list[str]]:
            time.sleep(0.2)
            return {"openai": ["openai/gpt-new"]}

        with (
            patch.object(model_catalog, "CATALOG_WAIT_TIMEOUT_S", 0.05),
            patch.object(model_catalog, "_fetch_catalog", side_effect=fake_fetch),
        ):
            self.assertEqual(model_catalog.load_catalog(), {})

        self.wait_for_cached_models({"openai": ["openai/gpt-new"]})


if __name__ == "__main__":
    unittest.main()
