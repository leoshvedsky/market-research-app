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


def preset_series(area: Area) -> list[dict[str, str]]:
    """Curated series that describe the local consumer economy."""
    national = [
        {"id": "UMCSENT", "label": "Consumer sentiment (U. Michigan)", "scope": "US"},
        {"id": "RSAFS", "label": "Retail & food services sales, $ millions (US)", "scope": "US"},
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
            {"id": f"{st}POP", "label": f"Resident population (thousands), {st}", "scope": st},
        ]
        local = []
        if area.level == "county":
            local = [{"id": f"PCPI{area.fips}", "label": "Per capita personal income, county",
                      "scope": "county"}]
        return local + state + national
    return national


async def series(series_id: str, start: str = "2010-01-01") -> dict[str, Any]:
    if not settings.fred_key:
        raise UpstreamError("FRED", "FRED needs a free API key. Add FRED_API_KEY to .env.", 401)
    sid = series_id.strip().upper()
    if not sid.replace("_", "").isalnum() or len(sid) > 40:
        raise UpstreamError("FRED", "That does not look like a FRED series ID.", 400)
    meta = await get_json("FRED", f"{BASE}/series", {"series_id": sid, "file_type": "json"},
                          secret={"api_key": settings.fred_key})
    obs = await get_json("FRED", f"{BASE}/series/observations",
                         {"series_id": sid, "file_type": "json", "observation_start": start},
                         secret={"api_key": settings.fred_key})
    info = (meta.get("seriess") or [{}])[0]
    points = []
    for o in obs.get("observations", []):
        try:
            points.append({"date": o["date"], "value": float(o["value"])})
        except ValueError:
            continue  # FRED uses "." for missing observations
    return {"id": sid, "title": info.get("title", sid), "units": info.get("units", ""),
            "frequency": info.get("frequency", ""), "points": points}
