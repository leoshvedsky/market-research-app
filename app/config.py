"""Runtime configuration, read from environment variables (and a local .env file).

Nothing secret lives in the repo: copy `.env.example` to `.env` and fill in keys.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    census_key: str = field(default_factory=lambda: os.getenv("CENSUS_API_KEY", "").strip())
    bls_key: str = field(default_factory=lambda: os.getenv("BLS_API_KEY", "").strip())
    fred_key: str = field(default_factory=lambda: os.getenv("FRED_API_KEY", "").strip())
    bea_key: str = field(default_factory=lambda: os.getenv("BEA_API_KEY", "").strip())

    # Data vintages. Bump these when the agencies publish a newer release.
    acs_year: int = field(default_factory=lambda: _int("ACS_YEAR", 2024))
    cbp_year: int = field(default_factory=lambda: _int("CBP_YEAR", 2023))
    nes_year: int = field(default_factory=lambda: _int("NES_YEAR", 2023))

    cache_dir: Path = field(default_factory=lambda: Path(os.getenv("CACHE_DIR", ROOT / ".cache")))
    cache_ttl_days: int = field(default_factory=lambda: _int("CACHE_TTL_DAYS", 30))
    host: str = field(default_factory=lambda: os.getenv("HOST", "127.0.0.1"))
    port: int = field(default_factory=lambda: _int("PORT", 8765))

    def key_status(self) -> dict[str, bool]:
        return {
            "census": bool(self.census_key),
            "bls": bool(self.bls_key),
            "fred": bool(self.fred_key),
            "bea": bool(self.bea_key),
        }


settings = Settings()
