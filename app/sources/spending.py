"""Consumer Expenditure Survey (CE): what US households spend, by category and income.

BLS publishes this for the nation and four regions, not for states, counties or ZIP
codes. The app reports the published averages and does not estimate local spending.
"""
from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from ..config import ROOT
from ..geo import Area

SNAPSHOT = ROOT / "app" / "data" / "cex.json"

# CE income ranges and the ACS table B19001 lines that match them, with weights, so
# local household counts can be lined up with these ranges.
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

TREND_YEARS = 20

REGIONS = {"Northeast": "LB1102", "Midwest": "LB1103", "South": "LB1104", "West": "LB1105"}

_REGION_STATES = {
    "Northeast": "09 23 25 33 34 36 42 44 50",
    "Midwest": "17 18 19 20 26 27 29 31 38 39 46 55",
    "South": "01 05 10 11 12 13 21 22 24 28 37 40 45 47 48 51 54",
    "West": "02 04 06 08 15 16 30 32 35 41 49 53 56",
}
STATE_REGION = {fips: region for region, states in _REGION_STATES.items() for fips in states.split()}

# `food` lines stay in tables and menus but are left out of charts, which focus on goods.
# `avg_years` averages several years where few households buy in any one year, so one year is noisy.
# `part_of` marks a line already counted inside a broader one, so lists never double count.
CATEGORIES: list[dict[str, Any]] = [
    {"code": "TOTALEXP", "label": "All spending", "part_of": None},
    {"code": "FOODHOME", "label": "Food at home (groceries)", "part_of": "TOTALEXP", "food": True},
    {"code": "FOODAWAY", "label": "Food away from home (restaurants)", "part_of": "TOTALEXP", "food": True},
    {"code": "ALCBEVG", "label": "Alcoholic beverages", "part_of": "TOTALEXP"},
    {"code": "HOUSING", "label": "Housing", "part_of": "TOTALEXP"},
    {"code": "SHELTER", "label": "Shelter", "part_of": "HOUSING"},
    {"code": "UTILS", "label": "Utilities and fuels", "part_of": "HOUSING"},
    {"code": "HHOPER", "label": "Household services", "part_of": "HOUSING"},
    {"code": "HKPGSUPP", "label": "Housekeeping supplies", "part_of": "HOUSING"},
    {"code": "HHFURNSH", "label": "Furnishings and equipment", "part_of": "HOUSING"},
    {"code": "430130", "label": "Luggage (3-year average)", "part_of": "HHFURNSH", "avg_years": 3},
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


def spending(area: Area) -> dict[str, Any]:
    """Published averages by category: US, the region `area` is in (if known) and each income range."""
    snap = snapshot()
    region = STATE_REGION.get(area.state or "")
    rows = []
    for c in CATEGORIES:
        values = snap["values"][c["code"]]
        prev = snap["history"][c["code"]].get(str(snap["year"] - 1))
        us, top = values["all"], values[BRACKETS[-1]["key"]]
        rows.append({
            **c, "us": us, "region": values.get(region) if region else None, "top_income": top,
            "top_ratio": top / us if us and top is not None else None,
            "us_change_pct": 100 * (us / prev - 1) if us and prev and not c.get("avg_years") else None,
            "by_bracket": [values.get(b["key"]) for b in BRACKETS],
        })
    return {"year": snap["year"], "region": region, "brackets": [b["label"] for b in BRACKETS], "rows": rows}


def cagr(first: float, last: float, years: int) -> float | None:
    """Compound annual growth rate in percent: the steady yearly rate that turns `first` into `last`."""
    if years <= 0 or first <= 0 or last <= 0:
        return None
    return 100 * ((last / first) ** (1 / years) - 1)


def trend(years: int = TREND_YEARS) -> dict[str, Any]:
    """US average per household by category for each year, with total growth and CAGR.

    `value` is dollars as spent; `real` is the same amount in the latest year's dollars (CPI-U).
    Categories with `avg_years` use that many years' average at every point.
    """
    snap = snapshot()
    end, cpi = snap["year"], snap["cpi"]
    start = end - years
    rows = []
    for c in CATEGORIES:
        history, n = snap["history"][c["code"]], c.get("avg_years", 1)
        points: list[dict[str, Any]] = []
        for y in range(start, end + 1):
            span = [str(y - i) for i in range(n)]
            if any(s not in history for s in span):
                continue
            value = sum(history[s] for s in span) / n
            real = sum(history[s] * cpi[str(end)] / cpi[s] for s in span) / n
            before = points[-1] if points and points[-1]["year"] == y - 1 else None
            points.append({"year": y, "value": round(value, 1), "real": round(real, 1),
                           "change_pct": 100 * (value / before["value"] - 1) if before else None,
                           "real_change_pct": 100 * (real / before["real"] - 1) if before else None})
        row = {**c, "points": points}
        if len(points) > 1:
            a, b = points[0], points[-1]
            gap = b["year"] - a["year"]
            row.update({"from_year": a["year"], "to_year": b["year"],
                        "growth_pct": 100 * (b["value"] / a["value"] - 1), "cagr_pct": cagr(a["value"], b["value"], gap),
                        "real_growth_pct": 100 * (b["real"] / a["real"] - 1),
                        "real_cagr_pct": cagr(a["real"], b["real"], gap)})
        rows.append(row)
    return {"start": start, "end": end, "years": years, "rows": rows}
