"""FRED (Federal Reserve Bank of St. Louis) time series.

FRED republishes thousands of regional and national series. A free key is required.
Docs: https://fred.stlouisfed.org/docs/api/fred/
"""
from __future__ import annotations

from typing import Any

from ..config import settings
from ..geo import FIPS_TO_POSTAL, Area
from ..http import UpstreamError, get_json

BASE = "https://api.stlouisfed.org/fred"

# Census advance monthly retail sales, US only, seasonally adjusted, $ millions.
RETAIL = {
    "MRTSSM4541USS": "Online and mail-order sellers",
    "RSCCAS": "Clothing and accessory stores (includes luggage stores)",
    "RSAFS": "All retail sales",
    "RSHPCS": "Health and personal care stores",
    "RSSGHBMS": "Sporting goods, hobby and book stores",
    "RSFHFS": "Furniture and home furnishings stores",
    "RSEAS": "Electronics and appliance stores",
    "RSBMGESD": "Building materials and garden stores",
    "RSGMS": "General merchandise stores",
    "RSMVPD": "Motor vehicle and parts dealers",
    "RSGCS": "Grocery stores",
    "RSFSDP": "Restaurants and bars",
}

# BEA annual consumer spending on luggage and similar personal items, $ billions, all sellers.
LUGGAGE = {"id": "DLUGRC1A027NBEA", "label": "Consumer spending on luggage and similar items, $ billions (US)", "scope": "US"}


def preset_series(area: Area) -> list[dict[str, str]]:
    """Curated series that describe the local consumer economy."""
    national = [
        {"id": "UMCSENT", "label": "Consumer sentiment (U. Michigan)", "scope": "US"},
        {"id": "RSAFS", "label": "All retail sales, $ millions (US)", "scope": "US"},
        {"id": "CPIAUCSL", "label": "Consumer Price Index, all items (US)", "scope": "US"},
    ]
    if area.level in ("state", "county"):
        st = FIPS_TO_POSTAL[area.state or ""]
        state = [
            {"id": f"{st}UR", "label": f"Unemployment rate, {st}", "scope": st},
            {"id": f"{st}PCPI", "label": f"Per capita personal income, {st}", "scope": st},
            {"id": f"{st}STHPI", "label": f"House price index, {st}", "scope": st},
            {"id": f"{st}BPPRIVSA", "label": f"New private housing permits, {st}", "scope": st},
            {"id": f"MEHOINUS{st}A646N", "label": f"Median household income, {st}", "scope": st},
            {"id": f"BABATOTALSA{st}", "label": f"New business applications, {st}", "scope": st},
            {"id": f"{st}POP", "label": f"Resident population (thousands), {st}", "scope": st},
        ]
        local = []
        if area.level == "county":
            local = [{"id": f"PCPI{area.fips}", "label": "Per capita personal income, county",
                      "scope": "county"}]
        return [LUGGAGE] + local + state + national
    return [LUGGAGE] + national


def year_over_year(points: list[dict[str, Any]]) -> dict[str, Any]:
    """Latest value and its change from the same month a year earlier (not from 12 rows back)."""
    last = points[-1]
    year, rest = last["date"][:4], last["date"][4:]
    before = {p["date"]: p["value"] for p in points}.get(f"{int(year) - 1}{rest}")
    return {"date": last["date"], "latest": last["value"],
            "yoy_pct": 100 * (last["value"] / before - 1) if before else None}


async def _meta(series_id: str) -> tuple[str, dict[str, Any]]:
    """The checked series ID and FRED's record for it (title, units, frequency, notes)."""
    if not settings.fred_key:
        raise UpstreamError("FRED", "FRED needs a free API key. Add FRED_API_KEY to .env.", 401)
    sid = series_id.strip().upper()
    if not sid.replace("_", "").isalnum() or len(sid) > 40:
        raise UpstreamError("FRED", "That does not look like a FRED series ID.", 400)
    meta = await get_json("FRED", f"{BASE}/series", {"series_id": sid, "file_type": "json"},
                          secret={"api_key": settings.fred_key})
    return sid, (meta.get("seriess") or [{}])[0]


async def describe(series_id: str) -> dict[str, Any]:
    """What a series measures, from the notes FRED publishes with it."""
    sid, info = await _meta(series_id)
    return {"id": sid, "title": info.get("title", sid), "units": info.get("units", ""),
            "frequency": info.get("frequency", ""), "seasonal": info.get("seasonal_adjustment", ""),
            "notes": [p.strip() for p in (info.get("notes") or "").replace("\r", "").split("\n") if p.strip()]}


async def series(series_id: str, start: str = "2010-01-01") -> dict[str, Any]:
    sid, info = await _meta(series_id)
    obs = await get_json("FRED", f"{BASE}/series/observations",
                         {"series_id": sid, "file_type": "json", "observation_start": start},
                         secret={"api_key": settings.fred_key})
    points = []
    for o in obs.get("observations", []):
        try:
            points.append({"date": o["date"], "value": float(o["value"])})
        except ValueError:
            continue  # FRED uses "." for missing observations
    return {"id": sid, "title": info.get("title", sid), "units": info.get("units", ""),
            "frequency": info.get("frequency", ""), "points": points}
