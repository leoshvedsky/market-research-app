"""A tiny SQLite-backed HTTP cache.

Public statistics change at most monthly (most yearly), so caching every
upstream response for weeks keeps the app fast and well inside the free
API quotas. Keys are request URLs with API keys stripped out.
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any


class Cache:
    def __init__(self, path: Path, ttl_seconds: int):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.ttl = ttl_seconds
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.execute(
            "CREATE TABLE IF NOT EXISTS http_cache (key TEXT PRIMARY KEY, stored REAL, body TEXT)"
        )
        self._db.commit()

    def get(self, key: str) -> Any | None:
        with self._lock:
            row = self._db.execute(
                "SELECT stored, body FROM http_cache WHERE key = ?", (key,)
            ).fetchone()
        if not row:
            return None
        stored, body = row
        if time.time() - stored > self.ttl:
            return None
        return json.loads(body)

    def set(self, key: str, value: Any) -> None:
        with self._lock:
            self._db.execute(
                "INSERT OR REPLACE INTO http_cache (key, stored, body) VALUES (?, ?, ?)",
                (key, time.time(), json.dumps(value)),
            )
            self._db.commit()

    def clear(self) -> int:
        with self._lock:
            n = self._db.execute("DELETE FROM http_cache").rowcount
            self._db.commit()
        return n

    def stats(self) -> dict[str, int]:
        with self._lock:
            (n,) = self._db.execute("SELECT COUNT(*) FROM http_cache").fetchone()
        return {"entries": n}
