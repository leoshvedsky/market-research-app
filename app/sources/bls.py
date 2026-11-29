"""Bureau of Labor Statistics: Local Area Unemployment Statistics (LAUS).

Monthly unemployment rate, labor force and employment for states and counties.
Works without a key (v1 API, small daily quota); a free key raises the quota and
the span of years. Docs: https://www.bls.gov/developers/
"""
from __future__ import annotations

import datetime as dt
from typing import Any

from ..config import settings
from ..geo import Area
from ..http import UpstreamError, get_json

V1 = "https://api.bls.gov/publicAPI/v1/timeseries/data/"
V2 = "https://api.bls.gov/publicAPI/v2/timeseries/data/"

MEASURES = {"03": "unemployment_rate", "06": "labor_force", "05": "employment"}


def laus_series(area: Area, measure: str) -> str:
    if area.level == "state":
        return f"LAUST{area.state}00000000000{measure}"
    if area.level == "county":
        return f"LAUCN{area.state}{area.county}00000000{measure}"
    if area.level == "us":
        # National CPS series: unemployment rate, labor force, employment (seasonally adjusted).
        return {"03": "LNS14000000", "06": "LNS11000000", "05": "LNS12000000"}[measure]
    raise UpstreamError("BLS", "BLS LAUS is published for states and counties, not ZIP codes.", 404)


async def unemployment(area: Area, years: int = 10) -> dict[str, Any]:
    end = dt.date.today().year
    start = end - (years - 1 if settings.bls_key else min(years, 10) - 1)
    ids = {laus_series(area, m): name for m, name in MEASURES.items()}
    body = {"seriesid": list(ids), "startyear": str(start), "endyear": str(end)}
    if settings.bls_key:
        data = await get_json("BLS", V2, method="POST", body=body,
                              secret={"registrationkey": settings.bls_key})
    else:
        data = await get_json("BLS", V1, method="POST", body=body)
    if data.get("status") != "REQUEST_SUCCEEDED":
        raise UpstreamError("BLS", "; ".join(data.get("message") or ["BLS request failed"]))

    out: dict[str, list[dict[str, Any]]] = {}
    for s in data["Results"]["series"]:
        name = ids.get(s["seriesID"], s["seriesID"])
        points = []
        for p in s.get("data", []):
            if not p["period"].startswith("M") or p["period"] == "M13":
                continue
            try:
                value = float(p["value"])
            except ValueError:
                continue
            if area.level == "us" and name != "unemployment_rate":
                value *= 1000  # national CPS levels are published in thousands
            points.append({"date": f"{p['year']}-{p['period'][1:]}-01", "value": value})
        out[name] = sorted(points, key=lambda x: x["date"])
    return {"series": out, "ids": list(ids), "notes": data.get("message", [])}
