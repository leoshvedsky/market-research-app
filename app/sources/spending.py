"""Household spending estimates for any area.

BLS publishes the Consumer Expenditure Survey (CE) for the nation and four regions,
not for counties or ZIP codes. The Census Bureau publishes how many households
fall in each income range everywhere. Multiplying the two gives a descriptive
estimate of what an area's households spend, by category:

    sum over income ranges of (households in range x national average spend in range)

It reflects local income only. Local prices, ages and tastes are not in it.
"""
from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from ..config import ROOT, settings
from ..geo import Area
from ..http import UpstreamError
from .census import census, to_number

SNAPSHOT = ROOT / "app" / "data" / "cex.json"

# CE income ranges and the ACS table B19001 lines that fill them, with weights.
# Only $60,000-74,999 straddles a CE boundary ($70,000). Two thirds of its width is
# below $70,000, so that share goes to the lower range.
BRACKETS: list[dict[str, Any]] = [
    {"key": "lt15", "label": "< $15k", "cex": "LB0218", "acs": {"002": 1, "003": 1}},
    {"key": "15_30", "label": "$15-30k", "cex": "LB0219", "acs": {"004": 1, "005": 1, "006": 1}},
    {"key": "30_40", "label": "$30-40k", "cex": "LB0207", "acs": {"007": 1, "008": 1}},
    {"key": "40_50", "label": "$40-50k", "cex": "LB0208", "acs": {"009": 1, "010": 1}},
    {"key": "50_70", "label": "$50-70k", "cex": "LB0209", "acs": {"011": 1, "012": 2 / 3}},
    {"key": "70_100", "label": "$70-100k", "cex": "LB0220", "acs": {"012": 1 / 3, "013": 1}},
    {"key": "100_150", "label": "$100-150k", "cex": "LB0221", "acs": {"014": 1, "015": 1}},
    {"key": "150_200", "label": "$150-200k", "cex": "LB0222", "acs": {"016": 1}},
    {"key": "200_up", "label": "$200k+", "cex": "LB0223", "acs": {"017": 1}},
]

REGIONS = {"Northeast": "LB1102", "Midwest": "LB1103", "South": "LB1104", "West": "LB1105"}

_REGION_STATES = {
    "Northeast": "09 23 25 33 34 36 42 44 50",
    "Midwest": "17 18 19 20 26 27 29 31 38 39 46 55",
    "South": "01 05 10 11 12 13 21 22 24 28 37 40 45 47 48 51 54",
    "West": "02 04 06 08 15 16 30 32 35 41 49 53 56",
}
STATE_REGION = {fips: region for region, states in _REGION_STATES.items() for fips in states.split()}

# `part_of` marks a line already counted inside a broader one, so lists never double count.
CATEGORIES: list[dict[str, Any]] = [
    {"code": "TOTALEXP", "label": "All spending", "part_of": None},
    {"code": "FOODHOME", "label": "Food at home (groceries)", "part_of": "TOTALEXP"},
    {"code": "FOODAWAY", "label": "Food away from home (restaurants)", "part_of": "TOTALEXP"},
    {"code": "ALCBEVG", "label": "Alcoholic beverages", "part_of": "TOTALEXP"},
    {"code": "HOUSING", "label": "Housing", "part_of": "TOTALEXP"},
    {"code": "SHELTER", "label": "Shelter", "part_of": "HOUSING"},
    {"code": "UTILS", "label": "Utilities and fuels", "part_of": "HOUSING"},
    {"code": "HHOPER", "label": "Household services", "part_of": "HOUSING"},
    {"code": "HKPGSUPP", "label": "Housekeeping supplies", "part_of": "HOUSING"},
    {"code": "HHFURNSH", "label": "Furnishings and equipment", "part_of": "HOUSING"},
    {"code": "APPAREL", "label": "Apparel and services", "part_of": "TOTALEXP"},
    {"code": "FOOTWEAR", "label": "Footwear", "part_of": "APPAREL"},
    {"code": "TRANS", "label": "Transportation", "part_of": "TOTALEXP"},
    {"code": "VEHPURCH", "label": "Vehicle purchases", "part_of": "TRANS"},
    {"code": "HEALTH", "label": "Healthcare", "part_of": "TOTALEXP"},
    {"code": "ENTRTAIN", "label": "Entertainment", "part_of": "TOTALEXP"},
    {"code": "PETS", "label": "Pets", "part_of": "ENTRTAIN"},
    {"code": "PERSCARE", "label": "Personal care", "part_of": "TOTALEXP"},
    {"code": "READING", "label": "Reading", "part_of": "TOTALEXP"},
    {"code": "EDUCATN", "label": "Education", "part_of": "TOTALEXP"},
    {"code": "TOBACCO", "label": "Tobacco", "part_of": "TOTALEXP"},
    {"code": "MISC", "label": "Miscellaneous", "part_of": "TOTALEXP"},
    {"code": "CASHCONT", "label": "Cash contributions", "part_of": "TOTALEXP"},
    {"code": "INSPENSN", "label": "Insurance and pensions", "part_of": "TOTALEXP"},
]


@lru_cache(maxsize=1)
def snapshot() -> dict[str, Any]:
    return json.loads(SNAPSHOT.read_text())


async def households_by_bracket(area: Area) -> dict[str, Any]:
    """Households in each CE income range, from ACS table B19001."""
    lines = [f"B19001_{n:03d}E" for n in range(1, 18)]
    rows = await census(f"{settings.acs_year}/acs/acs5", ["NAME", *lines], area.census_params())
    if not rows:
        raise UpstreamError("Census", "No household income data for that area (check the ZIP or county).", 404)
    row = rows[0]
    counts = {}
    for b in BRACKETS:
        parts = [(to_number(row.get(f"B19001_{line}E")), weight) for line, weight in b["acs"].items()]
        counts[b["key"]] = None if any(v is None for v, _ in parts) else sum(v * w for v, w in parts)
    if any(v is None for v in counts.values()) or not sum(counts.values()):
        raise UpstreamError("Census", "Household income is not published for that area.", 404)
    return {"name": row.get("NAME"), "households": sum(counts.values()), "counts": counts}


def average_spend(code: str, counts: dict[str, float]) -> float | None:
    """Average spend per household, weighting CE brackets by the area's household counts."""
    by_bracket = snapshot()["values"][code]
    total = weighted = 0.0
    for key, n in counts.items():
        value = by_bracket.get(key)
        if value is None:
            if n:
                return None
            continue
        total += n
        weighted += n * value
    return weighted / total if total else None


def spending(area: Area, us: dict[str, Any], hh: dict[str, Any]) -> dict[str, Any]:
    """Category table for `area`; `us` and `hh` come from households_by_bracket()."""
    snap = snapshot()
    region = STATE_REGION.get(area.state or "")
    rows = []
    for c in CATEGORIES:
        values = snap["values"][c["code"]]
        history = snap["history"][c["code"]]
        avg, us_avg = average_spend(c["code"], hh["counts"]), average_spend(c["code"], us["counts"])
        prev = history.get(str(snap["year"] - 1))
        rows.append({
            **c,
            "avg": avg,
            "total": avg * hh["households"] if avg is not None else None,
            # Both sides use the same method, so the index isolates the income mix.
            "index": 100 * avg / us_avg if avg is not None and us_avg else None,
            "us_published": values["all"],
            "region_published": values.get(region) if region else None,
            "us_change_pct": 100 * (values["all"] / prev - 1) if values["all"] and prev else None,
            "by_bracket": [values.get(b["key"]) for b in BRACKETS],
        })
    return {
        "name": hh["name"], "households": hh["households"], "year": snap["year"], "region": region,
        "brackets": [{"key": b["key"], "label": b["label"], "households": hh["counts"][b["key"]],
                      "us_households": us["counts"][b["key"]]} for b in BRACKETS],
        "rows": rows,
    }
