"""Glossary: what each category in the app covers, in the agencies' own words.

* BLS and Census terms: excerpts copied word for word into app/data/glossary.json.
* Industries: the 2017 NAICS Manual, in app/data/naics.json (rebuild: scripts/update_naics.py).
* FRED series: the notes FRED publishes with each series, fetched live with the user's key.

`note` fields are this app's own remarks, never agency text.
"""
from __future__ import annotations

import asyncio
import json
from functools import lru_cache
from typing import Any

from ..config import ROOT, settings
from ..geo import Area
from ..http import UpstreamError
from . import fred
from .census import is_child, naics_level, naics_parent

DATA = ROOT / "app" / "data"
MAX_HITS = 40

# Series on the Trends tab that are not in its FRED menu.
MOOD = [
    {"id": "MICH", "label": "Expected inflation, next 12 months"},
    {"id": "PSAVERT", "label": "Personal saving rate"},
]

# FRED's notes on store types say little about what the stores sell, so the page adds the industry they follow.
RETAIL_NAICS = {
    "MRTSSM4541USS": "4541", "RSCCAS": "448", "RSHPCS": "446", "RSSGHBMS": "451", "RSFHFS": "442", "RSEAS": "443",
    "RSBMGESD": "444", "RSGMS": "452", "RSMVPD": "441", "RSGCS": "4451", "RSFSDP": "722",
}


@lru_cache(maxsize=1)
def terms() -> dict[str, Any]:
    return json.loads((DATA / "glossary.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _industries() -> dict[str, dict[str, Any]]:
    return json.loads((DATA / "naics.json").read_text(encoding="utf-8"))["entries"]


def _brief(code: str) -> dict[str, str]:
    return {"code": code, "title": _industries()[code]["title"]}


def industry(code: str) -> dict[str, Any]:
    """Official description of one industry, with its place in the hierarchy."""
    entries = _industries()
    if code not in entries:
        raise UpstreamError("Glossary", f"The 2017 NAICS Manual has no industry {code}.", 404)
    entry = entries[code]
    # Some levels only say "see industry X" because they cover exactly the same businesses.
    source = entries[entry["see"]] if "see" in entry else entry
    path, up = [], naics_parent(code)
    while up:
        path.insert(0, _brief(up))
        up = naics_parent(up)
    return {**_brief(code), "level": naics_level(code), "page": source["page"], "text": source["text"],
            "examples": source.get("examples", []), "elsewhere": source.get("elsewhere", []),
            "same_as": _brief(entry["see"]) if "see" in entry else None, "path": path,
            "children": [_brief(c) for c in entries if is_child(c, code)]}


def search_industries(query: str) -> dict[str, Any]:
    """Industries whose code, title, examples or description contain every word, best match first."""
    words = query.lower().split()
    hits = []
    for code, e in _industries().items():
        title, examples = e["title"].lower(), " ".join(e.get("examples", [])).lower()
        rank = None
        if words and code.startswith(words[0]) and len(words) == 1:
            rank = 0
        elif words and all(w in title for w in words):
            rank = 1
        elif words and all(w in examples for w in words):
            rank = 2
        elif words and all(w in f"{title} {examples} {' '.join(e['text']).lower()}" for w in words):
            rank = 3
        if rank is not None and not (rank and "see" in e):  # skip levels that repeat another entry
            hits.append((rank, len(code), code))
    hits.sort()
    return {"total": len(hits), "rows": [_brief(code) for _, _, code in hits[:MAX_HITS]]}


def sectors() -> list[dict[str, str]]:
    return [_brief(c) for c in _industries() if is_child(c, None)]


def _fred_list(area: Area) -> list[dict[str, str]]:
    rows: dict[str, dict[str, str]] = {}
    for p in fred.preset_series(area):
        rows[p["id"]] = {"id": p["id"], "label": p["label"], "group": "United States" if p["scope"] == "US" else "Selected area"}
    for p in MOOD:
        rows[p["id"]] = {**p, "group": "United States"}
    for sid, label in fred.RETAIL.items():
        rows.setdefault(sid, {"id": sid, "label": label, "group": "Retail sales by type of store"})
    order = ["United States", "Selected area", "Retail sales by type of store"]
    return sorted(rows.values(), key=lambda r: order.index(r["group"]))


async def fred_series(series_id: str) -> dict[str, Any]:
    info = await fred.describe(series_id)
    code = RETAIL_NAICS.get(info["id"])
    return {**info, "industry": _brief(code) if code else None}


async def fred_terms(area: Area) -> dict[str, Any]:
    """FRED's own notes for every series the app offers for this area."""
    if not settings.fred_key:
        raise UpstreamError("FRED", "FRED needs a free API key. Add FRED_API_KEY to .env.", 401)
    listed = _fred_list(area)
    limit = asyncio.Semaphore(6)

    async def one(row: dict[str, str]) -> dict[str, Any]:
        async with limit:
            try:
                return {**row, **await fred_series(row["id"])}
            except UpstreamError as exc:
                return {**row, "error": exc.message}

    rows = await asyncio.gather(*(one(r) for r in listed))
    return {"rows": rows}
