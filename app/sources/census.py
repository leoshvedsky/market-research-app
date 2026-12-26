"""U.S. Census Bureau Data API connectors.

* ACS 5-year Data Profiles: demographics, income, housing, education.
* County Business Patterns (CBP, incl. ZIP Code Business Patterns): establishments,
  employees and payroll by industry. Your competitors with paid staff.
* Nonemployer Statistics (NES): businesses without paid employees (sole props, gig work).

Docs: https://www.census.gov/data/developers/data-sets.html
"""
from __future__ import annotations

from typing import Any

from ..config import settings
from ..geo import Area
from ..http import UpstreamError, get_json

BASE = "https://api.census.gov/data"

# ---------------------------------------------------------------------------
# ACS metric catalog. Every metric the dashboard shows is declared here once.
# kind: "count" (people/households), "money" (dollars), "pct" (percent), "num" (other)
# ---------------------------------------------------------------------------
METRICS: dict[str, dict[str, str]] = {
    "population":       {"var": "DP05_0001E",  "label": "Population", "kind": "count", "group": "People"},
    "median_age":       {"var": "DP05_0018E",  "label": "Median age", "kind": "num", "group": "People"},
    "households":       {"var": "DP02_0001E",  "label": "Households", "kind": "count", "group": "Households"},
    "avg_hh_size":      {"var": "DP02_0016E",  "label": "Average household size", "kind": "num", "group": "Households"},
    "median_hh_income": {"var": "DP03_0062E",  "label": "Median household income", "kind": "money", "group": "Income"},
    "per_capita_income": {"var": "DP03_0088E", "label": "Per capita income", "kind": "money", "group": "Income"},
    "poverty_rate":     {"var": "DP03_0128PE", "label": "People below poverty line", "kind": "pct", "group": "Income"},
    "unemployment_rate": {"var": "DP03_0009PE", "label": "Unemployment rate (ACS)", "kind": "pct", "group": "Work"},
    "work_from_home":   {"var": "DP03_0024PE", "label": "Work from home", "kind": "pct", "group": "Work"},
    "commute_minutes":  {"var": "DP03_0025E",  "label": "Mean commute (minutes)", "kind": "num", "group": "Work"},
    "bachelors_plus":   {"var": "DP02_0068PE", "label": "Bachelor's degree or higher (25+)", "kind": "pct", "group": "Education"},
    "hs_plus":          {"var": "DP02_0067PE", "label": "High school or higher (25+)", "kind": "pct", "group": "Education"},
    "median_home_value": {"var": "DP04_0089E", "label": "Median home value", "kind": "money", "group": "Housing"},
    "median_rent":      {"var": "DP04_0134E",  "label": "Median gross rent", "kind": "money", "group": "Housing"},
    "owner_occupied":   {"var": "DP04_0046PE", "label": "Owner-occupied homes", "kind": "pct", "group": "Housing"},
    "housing_units":    {"var": "DP04_0001E",  "label": "Housing units", "kind": "count", "group": "Housing"},
    "vacancy_rate":     {"var": "DP04_0003PE", "label": "Vacant housing units", "kind": "pct", "group": "Housing"},
    "broadband":        {"var": "DP02_0154PE", "label": "Households with broadband", "kind": "pct", "group": "Households"},
    "non_english":      {"var": "DP02_0114PE", "label": "Speak a language other than English", "kind": "pct", "group": "People"},
    "uninsured":        {"var": "DP03_0099PE", "label": "No health insurance", "kind": "pct", "group": "People"},
    "hispanic":         {"var": "DP05_0090PE", "label": "Hispanic or Latino", "kind": "pct", "group": "People"},
}

AGE_BANDS: list[tuple[str, str]] = [
    ("Under 5", "DP05_0005PE"), ("5-9", "DP05_0006PE"), ("10-14", "DP05_0007PE"),
    ("15-19", "DP05_0008PE"), ("20-24", "DP05_0009PE"), ("25-34", "DP05_0010PE"),
    ("35-44", "DP05_0011PE"), ("45-54", "DP05_0012PE"), ("55-59", "DP05_0013PE"),
    ("60-64", "DP05_0014PE"), ("65-74", "DP05_0015PE"), ("75-84", "DP05_0016PE"),
    ("85+", "DP05_0017PE"),
]

INCOME_BANDS: list[tuple[str, str]] = [
    ("< $10k", "DP03_0052PE"), ("$10-15k", "DP03_0053PE"), ("$15-25k", "DP03_0054PE"),
    ("$25-35k", "DP03_0055PE"), ("$35-50k", "DP03_0056PE"), ("$50-75k", "DP03_0057PE"),
    ("$75-100k", "DP03_0058PE"), ("$100-150k", "DP03_0059PE"), ("$150-200k", "DP03_0060PE"),
    ("$200k+", "DP03_0061PE"),
]

RACE_ETHNICITY: list[tuple[str, str]] = [
    ("Hispanic or Latino", "DP05_0090PE"),
    ("White (non-Hispanic)", "DP05_0096PE"),
    ("Black (non-Hispanic)", "DP05_0097PE"),
    ("Asian (non-Hispanic)", "DP05_0099PE"),
    ("American Indian / Alaska Native", "DP05_0098PE"),
    ("Native Hawaiian / Pacific Islander", "DP05_0100PE"),
    ("Other / Two or more", "DP05_0101PE+DP05_0102PE"),
]

EMP_SIZE_LABELS = {
    "212": "1-4", "220": "5-9", "230": "10-19", "241": "20-49", "242": "50-99",
    "251": "100-249", "252": "250-499", "254": "500-999", "260": "1,000+",
}


def _key() -> dict[str, str]:
    return {"key": settings.census_key}


def to_number(value: Any) -> float | None:
    """Census sends numbers as strings and uses large negative sentinels for 'not available'."""
    if value in (None, "", "null", "N", "(X)", "-"):
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return None if n <= -111111111 else n


def rows_to_dicts(data: list[list[str]]) -> list[dict[str, str]]:
    if not data:
        return []
    header, *rows = data
    return [dict(zip(header, r)) for r in rows]  # noqa: B905


async def census(path: str, get: list[str], geo: dict[str, str],
                 extra: dict[str, str] | None = None) -> list[dict[str, str]]:
    """Run a Census Data API query and return a list of row dicts."""
    params = {"get": ",".join(get), **geo, **(extra or {})}
    data = await get_json("Census", f"{BASE}/{path}", params, secret=_key())
    return rows_to_dicts(data)


def _all_profile_vars() -> list[str]:
    vs = [m["var"] for m in METRICS.values()]
    for _, v in AGE_BANDS + INCOME_BANDS + RACE_ETHNICITY:
        vs.extend(v.split("+"))
    return list(dict.fromkeys(vs))


async def acs_profile_rows(geo: dict[str, str], variables: list[str]) -> list[dict[str, str]]:
    """ACS profile query, split into chunks because the API caps a call at 50 variables."""
    path = f"{settings.acs_year}/acs/acs5/profile"
    chunks = [variables[i:i + 45] for i in range(0, len(variables), 45)]
    merged: dict[str, dict[str, str]] = {}
    for chunk in chunks:
        for row in await census(path, ["NAME", *chunk], geo):
            gid = row.get("NAME", "")
            merged.setdefault(gid, {}).update(row)
    return list(merged.values())


def _shape_profile(row: dict[str, str]) -> dict[str, Any]:
    def val(expr: str) -> float | None:
        parts = [to_number(row.get(v)) for v in expr.split("+")]
        return None if any(p is None for p in parts) else sum(parts)  # type: ignore[arg-type]

    return {
        "name": row.get("NAME"),
        "metrics": {k: to_number(row.get(m["var"])) for k, m in METRICS.items()},
        "age": [{"band": b, "pct": val(v)} for b, v in AGE_BANDS],
        "income": [{"band": b, "pct": val(v)} for b, v in INCOME_BANDS],
        "race": [{"group": b, "pct": val(v)} for b, v in RACE_ETHNICITY],
    }


async def profile(area: Area) -> dict[str, Any]:
    rows = await acs_profile_rows(area.census_params(), _all_profile_vars())
    if not rows:
        raise UpstreamError("Census", "No ACS data for that area (check the ZIP or county).", 404)
    return _shape_profile(rows[0])


async def metric_by_geography(metric: str, level: str, state: str | None) -> list[dict[str, Any]]:
    """One ACS metric for every state, or for every county in a state (for maps and rankings)."""
    m = METRICS[metric]
    geo = {"for": "state:*"} if level == "state" else {"for": "county:*", "in": f"state:{state}"}
    rows = await acs_profile_rows(geo, [m["var"], "DP05_0001E"])
    out = []
    for r in rows:
        fips = r["state"] + (r.get("county") or "")
        out.append({"fips": fips, "name": r["NAME"], "value": to_number(r.get(m["var"])),
                    "population": to_number(r.get("DP05_0001E"))})
    return out


async def counties(state: str) -> list[dict[str, str]]:
    rows = await census(f"{settings.acs_year}/acs/acs5/profile", ["NAME"],
                        {"for": "county:*", "in": f"state:{state}"})
    items = [{"county": r["county"], "name": r["NAME"].split(",")[0]} for r in rows]
    return sorted(items, key=lambda x: x["name"])


# ---------------------------------------------------------------------------
# Business patterns (competition / industry structure)
# ---------------------------------------------------------------------------
async def naics_codes() -> list[dict[str, str]]:
    """NAICS 2017 codes used by CBP, from the API's own metadata (no key needed)."""
    data = await get_json("Census", f"{BASE}/{settings.cbp_year}/cbp/variables/NAICS2017.json")
    items = data.get("values", {}).get("item", {})
    return [{"code": c, "label": label} for c, label in sorted(items.items())
            if c not in ("00", "000000") and len(c.replace("-", "")) <= 6]


def _cbp_geo(area: Area) -> dict[str, str]:
    return area.census_params(zip_geo="zip code")


async def _cbp(area_geo: dict[str, str], naics: str, get: list[str],
               extra: dict[str, str] | None = None) -> list[dict[str, str]]:
    path = f"{settings.cbp_year}/cbp"
    return await census(path, ["NAME", *get], area_geo, {"NAICS2017": naics, **(extra or {})})


def _totals(rows: list[dict[str, str]]) -> dict[str, str] | None:
    """Pick the all-sizes / all-legal-forms row out of a CBP response."""
    for r in rows:
        if r.get("EMPSZES", "001") == "001" and r.get("LFO", "001") == "001":
            return r
    return rows[0] if rows else None


async def business_summary(area: Area, naics: str) -> dict[str, Any]:
    """Establishments, employment and payroll for one industry in one area."""
    rows = await _cbp(_cbp_geo(area), naics, ["ESTAB", "EMP", "PAYANN", "EMPSZES"])
    r = _totals(rows)
    if not r:
        return {"name": None, "estab": 0, "emp": None, "payroll_k": None}
    return {"name": r.get("NAME"), "estab": to_number(r.get("ESTAB")),
            "emp": to_number(r.get("EMP")), "payroll_k": to_number(r.get("PAYANN"))}


async def size_classes(area: Area, naics: str) -> list[dict[str, Any]]:
    rows = await _cbp(_cbp_geo(area), naics, ["ESTAB", "EMPSZES"])
    by_code: dict[str, float] = {}
    for r in rows:
        code = r.get("EMPSZES", "")
        if code in EMP_SIZE_LABELS and r.get("LFO", "001") == "001":
            by_code[code] = to_number(r.get("ESTAB")) or 0
    return [{"size": EMP_SIZE_LABELS[c], "estab": by_code.get(c, 0)} for c in EMP_SIZE_LABELS]


def naics_level(code: str) -> int:
    """NAICS depth: 2 sector, 3 subsector, 4 industry group, 5 industry, 6 national industry."""
    return 2 if "-" in code else len(code)


def naics_prefixes(code: str) -> list[str]:
    """Range sectors such as 31-33 (Manufacturing) cover several 2-digit prefixes."""
    if "-" in code:
        lo, hi = code.split("-")
        return [str(n) for n in range(int(lo), int(hi) + 1)]
    return [code]


def naics_parent(code: str) -> str | None:
    """Parent code, mapping 2-digit prefixes back to their range sector (e.g. 311 -> 31-33)."""
    if naics_level(code) <= 2:
        return None
    if len(code) == 3:
        for sector in ("31-33", "44-45", "48-49"):
            if code[:2] in naics_prefixes(sector):
                return sector
        return code[:2]
    return code[:-1]


def is_child(code: str, parent: str | None) -> bool:
    if code in ("00", "000000") or not code.replace("-", "").isdigit():
        return False
    if parent in (None, "", "00"):
        return naics_level(code) == 2
    return naics_level(code) == naics_level(parent) + 1 and any(code.startswith(p) for p in naics_prefixes(parent))


async def _all_industries(area: Area) -> list[dict[str, Any]]:
    """Every NAICS code with establishments in the area (one cached call per area)."""
    get = ["NAICS2017", "NAICS2017_LABEL", "ESTAB", "EMP", "PAYANN"]
    rows = await _cbp(_cbp_geo(area), "*", get)
    out = []
    for r in rows:
        if r.get("EMPSZES", "001") != "001" or r.get("LFO", "001") != "001":
            continue
        out.append({"code": r.get("NAICS2017", ""), "label": r.get("NAICS2017_LABEL"),
                    "estab": to_number(r.get("ESTAB")), "emp": to_number(r.get("EMP")),
                    "payroll_k": to_number(r.get("PAYANN"))})
    return out


async def industry_breakdown(area: Area, parent: str | None = None) -> list[dict[str, Any]]:
    """Sub-categories of `parent` (or all sectors) present in the area, largest first."""
    rows = [r for r in await _all_industries(area) if is_child(r["code"], parent)]
    return sorted(rows, key=lambda x: x["estab"] or 0, reverse=True)


async def top_sectors(area: Area) -> list[dict[str, Any]]:
    """Two-digit NAICS sectors in the area, largest first."""
    return await industry_breakdown(area, None)


async def industry_by_geography(naics: str, level: str, state: str | None) -> list[dict[str, Any]]:
    geo = {"for": "state:*"} if level == "state" else {"for": "county:*", "in": f"state:{state}"}
    rows = await _cbp(geo, naics, ["ESTAB", "EMP", "PAYANN", "EMPSZES"])
    out = []
    for r in rows:
        if r.get("EMPSZES", "001") != "001" or r.get("LFO", "001") != "001":
            continue
        out.append({"fips": r["state"] + (r.get("county") or ""), "name": r["NAME"],
                    "estab": to_number(r.get("ESTAB")), "emp": to_number(r.get("EMP")),
                    "payroll_k": to_number(r.get("PAYANN"))})
    return out


# NAICS 2022 renumbered these stores. The 2022 classes also take in online sellers of the same goods.
NAICS_2017_TO_2022 = {"448": "458", "4483": "4583", "44832": "45832", "448320": "458320"}


async def nonemployers(area: Area, naics: str) -> dict[str, Any] | None:
    """Nonemployer firms (no payroll). Published for US, state and county only."""
    if area.level == "zip":
        return None
    # NES uses NAICS 2022; most codes are unchanged from 2017 at the 2-4 digit level.
    try:
        rows = await census(f"{settings.nes_year}/nonemp", ["NAME", "NESTAB", "NRCPTOT"],
                            area.census_params(), {"NAICS2022": NAICS_2017_TO_2022.get(naics, naics)})
    except UpstreamError as exc:
        if exc.status == 401:
            raise
        return None
    if not rows:
        return None
    r = rows[0]
    return {"estab": to_number(r.get("NESTAB")), "receipts_k": to_number(r.get("NRCPTOT"))}
