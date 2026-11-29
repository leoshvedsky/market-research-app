"""Bureau of Economic Analysis: Regional economic accounts.

Personal income, population and per capita income for states and counties
(tables SAINC1 / CAINC1), plus county and state GDP (CAGDP1 / SAGDP1).
A free key ("UserID") is required. Docs: https://apps.bea.gov/api/
"""
from __future__ import annotations

from typing import Any

from ..config import settings
from ..geo import Area
from ..http import UpstreamError, get_json

BASE = "https://apps.bea.gov/api/data"

# (key, label, state table, county table, line code)
SERIES = [
    ("personal_income", "Personal income ($ thousands)", "SAINC1", "CAINC1", "1"),
    ("population", "Population (BEA midyear estimate)", "SAINC1", "CAINC1", "2"),
    ("per_capita_income", "Per capita personal income ($)", "SAINC1", "CAINC1", "3"),
    ("real_gdp", "Real GDP ($ thousands, chained 2017)", "SAGDP1", "CAGDP1", "1"),
]


def _num(v: str | None) -> float | None:
    if not v or v.startswith("("):
        return None
    try:
        return float(v.replace(",", ""))
    except ValueError:
        return None


async def _regional(table: str, line: str, geo: str, year: str = "ALL") -> list[dict[str, Any]]:
    if not settings.bea_key:
        raise UpstreamError("BEA", "BEA needs a free API key. Add BEA_API_KEY to .env.", 401)
    params = {"method": "GetData", "datasetname": "Regional", "TableName": table,
              "LineCode": line, "GeoFips": geo, "Year": year, "ResultFormat": "json"}
    data = await get_json("BEA", BASE, params, secret={"UserID": settings.bea_key})
    results = data.get("BEAAPI", {}).get("Results", {})
    if isinstance(results, list):
        results = results[0] if results else {}
    if "Error" in results or "Error" in data.get("BEAAPI", {}):
        err = results.get("Error") or data["BEAAPI"]["Error"]
        msg = err.get("APIErrorDescription") if isinstance(err, dict) else str(err)
        raise UpstreamError("BEA", f"BEA: {msg}")
    return results.get("Data", [])


async def income_history(area: Area) -> dict[str, Any]:
    if area.level not in ("state", "county", "us"):
        raise UpstreamError("BEA", "BEA regional data is published for the US, states and counties.", 404)
    geo = {"us": "00000", "state": f"{area.state}000", "county": area.fips}[area.level]
    out = {}
    for key, label, st_table, cty_table, line in SERIES:
        table = cty_table if area.level == "county" else st_table
        try:
            rows = await _regional(table, line, geo)
        except UpstreamError as exc:
            if exc.status == 401:
                raise
            out[key] = {"label": label, "points": [], "error": exc.message}
            continue
        pts = [{"date": f"{r['TimePeriod']}-01-01", "value": _num(r.get("DataValue"))} for r in rows]
        out[key] = {"label": label, "points": sorted([p for p in pts if p["value"] is not None],
                                                       key=lambda p: p["date"])}
    return out


async def per_capita_income_counties(state: str) -> list[dict[str, Any]]:
    """Latest per capita income for every county in a state (for the map)."""
    rows = await _regional("CAINC1", "3", "COUNTY", "LAST5")
    latest: dict[str, dict[str, Any]] = {}
    for r in rows:
        fips = r.get("GeoFips", "")
        if not fips.startswith(state) or fips.endswith("000"):
            continue
        if fips not in latest or r["TimePeriod"] > latest[fips]["year"]:
            latest[fips] = {"fips": fips, "name": r.get("GeoName"), "year": r["TimePeriod"],
                            "value": _num(r.get("DataValue"))}
    return list(latest.values())
