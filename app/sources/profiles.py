"""Addressable market by place: how many households match a customer profile.

An open alternative to commercial segmentation such as PRIZM, from three free layers:

* ACS table B19037 counts households by age of householder AND income together, so a
  profile such as "45-64, $150k+" is a published count, not two shares multiplied.
* The Consumer Expenditure snapshot (see spending.py) shows which goods such households
  buy more of than average. National only; no county spending is estimated.
* The US Geodemographic Classification sorts block groups into 7 groups and 39 types.
"""
from __future__ import annotations

import asyncio
import csv
import io
from functools import lru_cache
from math import log, sqrt
from typing import Any

from ..config import settings
from ..geo import Area
from ..http import UpstreamError, client
from .census import census, to_number
from .spending import BRACKETS, CATEGORIES, snapshot

# (key, label, B19037 line holding that age band's total). The 16 income lines that
# follow each total are in the same order as lines 002-017 of table B19001.
AGES = [("u25", "Under 25", 2), ("25_44", "25-44", 19), ("45_64", "45-64", 36), ("65_up", "65+", 53)]
AGE_KEYS = [k for k, _, _ in AGES]
INCOME_KEYS = [b["key"] for b in BRACKETS]

# Starting points only: these cut-offs are this app's choice, not an official definition.
SEGMENTS: list[dict[str, Any]] = [
    {"key": "premium", "label": "Premium households ($150k+)", "ages": AGE_KEYS, "incomes": ["150_200", "200_up"],
     "about": "Any age, income of $150,000 or more. A broad starting point for higher-priced goods and services."},
    {"key": "young_pro", "label": "Younger professionals (25-44, $100k+)", "ages": ["25_44"],
     "incomes": ["100_150", "150_200", "200_up"],
     "about": "Householder aged 25 to 44, income of $100,000 or more. Set by age and income only; job type is not checked."},
    {"key": "established", "label": "Established affluent (45-64, $150k+)", "ages": ["45_64"],
     "incomes": ["150_200", "200_up"],
     "about": "Householder aged 45 to 64, income of $150,000 or more. Mostly peak earning years."},
    {"key": "retirees", "label": "Comfortable older households (65+, $70k+)", "ages": ["65_up"],
     "incomes": ["70_100", "100_150", "150_200", "200_up"],
     "about": "Householder aged 65 or older, income of $70,000 or more. Some still work. Savings and home equity are not counted."},
    {"key": "middle", "label": "Middle income ($50-100k)", "ages": AGE_KEYS, "incomes": ["50_70", "70_100"],
     "about": "Any age, income of $50,000 to $100,000. Close to the middle of the US income range."},
    {"key": "value", "label": "Value seekers (under $50k)", "ages": AGE_KEYS,
     "incomes": ["lt15", "15_30", "30_40", "40_50"],
     "about": "Any age, income under $50,000. The name describes budget size, not a proven taste for bargains."},
]

LOOKUP_URL = "https://cdn.jsdelivr.net/gh/alexsingleton/US_Geodemographic@master/data/outputs/lookup.csv"
GROUPS = {
    "A": "Commuting Families", "B": "Young Professionals", "C": "Aging Agricultural Settlers",
    "D": "Prosperous Professionals", "E": "Culturally Rich Achievers", "F": "Economic Adversity",
    "G": "Urban Melting Pot",
}

# Our short summaries of the authors' longer descriptions. `us` is the share of US households
# living in the group and `premium` the share of the group's households earning $150k or more,
# both from block group table B19037, ACS 2020-2024 (50 states and DC).
GROUP_NOTES: dict[str, dict[str, Any]] = {
    "A": {"us": 12.5, "premium": 21.0, "about": "Lower-middle to upper-middle incomes in older, mostly owner-occupied "
          "houses. Early starts and jobs in transport, warehousing, utilities and support services are common."},
    "B": {"us": 7.7, "premium": 24.3, "about": "Young, highly educated renters in apartment buildings, often living alone. "
          "Many walk, cycle or use transit. Incomes range from student-level to high."},
    "C": {"us": 19.8, "premium": 15.4, "about": "Older residents in rural and small-town areas. Mostly owned houses and "
          "mobile homes, lower to middle incomes, and more farming, forestry and fishing jobs than elsewhere."},
    "D": {"us": 17.6, "premium": 46.3, "about": "The highest-income group. Mostly married couples and families in large "
          "owned houses, with degrees and professional or management jobs. More work from home."},
    "E": {"us": 19.1, "premium": 27.7, "about": "Older than average and well educated, with above-average incomes. "
          "A mix of owned houses and apartment buildings, and many professional, education and health jobs."},
    "F": {"us": 11.2, "premium": 7.2, "about": "The lowest-income group. Fairly young, with more renting, older housing "
          "and vacant homes. Many households rely on a smartphone for internet access."},
    "G": {"us": 12.1, "premium": 9.6, "about": "Younger city renters in apartments and attached houses, mostly on lower "
          "incomes. Many languages spoken, more transit use, and many service and warehouse jobs."},
}


# --------------------------------------------------------------------------- goods
def spending_elasticity(code: str) -> float | None:
    """Slope of log(category spending) on log(total spending) across income ranges.

    Above 1, a category takes a growing share of the budget as households spend more.
    """
    values, totals = snapshot()["values"][code], snapshot()["values"]["TOTALEXP"]
    pairs = [(log(totals[k]), log(values[k])) for k in INCOME_KEYS if values.get(k) and totals.get(k)]
    if len(pairs) < 5:
        return None
    mx, my = (sum(p[i] for p in pairs) / len(pairs) for i in (0, 1))
    return sum((x - mx) * (y - my) for x, y in pairs) / sum((x - mx) ** 2 for x, _ in pairs)


# Not goods or services a shop sells: payroll taxes, retirement saving, and gifts of money.
NOT_GOODS = {"TOTALEXP", "INSPENSN", "CASHCONT"}


def lean(elasticity: float | None) -> str | None:
    if elasticity is None:
        return None
    return "premium" if elasticity > 1.1 else "everyday" if elasticity < 0.9 else "neutral"


def catalog() -> dict[str, Any]:
    cats = []
    for c in CATEGORIES:
        e = spending_elasticity(c["code"])
        cats.append({**c, "elasticity": e, "lean": None if c["code"] in NOT_GOODS else lean(e)})
    return {"ages": [{"key": k, "label": label} for k, label, _ in AGES],
            "incomes": [{"key": b["key"], "label": b["label"]} for b in BRACKETS],
            "segments": SEGMENTS,
            "groups": [{"code": k, "name": name, **GROUP_NOTES[k]} for k, name in GROUPS.items()],
            "categories": cats, "cex_year": snapshot()["year"]}


# --------------------------------------------------------------------------- households
def parse_keys(raw: str, allowed: list[str], name: str) -> list[str]:
    keys = [k for k in dict.fromkeys(raw.split(",")) if k]
    if not keys or any(k not in allowed for k in keys):
        raise ValueError(f"{name} must be one or more of: {', '.join(allowed)}")
    return keys


def profile_lines(ages: list[str], incomes: list[str]) -> dict[str, dict[int, float]]:
    """B19037 line numbers and weights that make up a profile, by income range."""
    out: dict[str, dict[int, float]] = {}
    for b in BRACKETS:
        if b["key"] in incomes:
            out[b["key"]] = {first + int(line) - 1: w for key, _, first in AGES if key in ages
                             for line, w in b["acs"].items()}
    return out


ZCTA = "zip code tabulation area"
ALL_LINES = [n for _, _, first in AGES for n in range(first + 1, first + 17)]


async def _b19037(geo: dict[str, str], moe: bool = False) -> list[dict[str, str]]:
    """Table B19037 rows for a geography, split because the API caps a call at 50 variables."""
    names = [f"B19037_{n:03d}{s}" for n in [1, *ALL_LINES] for s in ("EM" if moe else "E")]
    merged: dict[tuple[str, ...], dict[str, str]] = {}
    for i in range(0, len(names), 45):
        for row in await census(f"{settings.acs_year}/acs/acs5", ["NAME", *names[i:i + 45]], geo):
            gid = tuple(row.get(k, "") for k in ("us", ZCTA, "state", "county", "tract", "block group"))
            merged.setdefault(gid, {}).update(row)
    return list(merged.values())


def match(row: dict[str, str], lines: dict[str, dict[int, float]]) -> dict[str, float] | None:
    """Matching households by income range, or None where the table is not published."""
    out = {}
    for bracket, parts in lines.items():
        vals = [(to_number(row.get(f"B19037_{n:03d}E")), w) for n, w in parts.items()]
        if any(v is None for v, _ in vals):
            return None
        out[bracket] = sum(v * w for v, w in vals)  # type: ignore[operator]
    return out


def margin(row: dict[str, str], lines: dict[str, dict[int, float]]) -> float | None:
    """90% margin of error of the matched count, by the Census rule for sums of estimates:
    root of summed squares, counting only the largest margin among zero estimates."""
    weights: dict[int, float] = {}
    for parts in lines.values():
        for n, w in parts.items():
            weights[n] = weights.get(n, 0) + w
    squares, zero = 0.0, 0.0
    for n, w in weights.items():
        est, moe = to_number(row.get(f"B19037_{n:03d}E")), to_number(row.get(f"B19037_{n:03d}M"))
        if est is None or moe is None:
            return None
        if est == 0:
            zero = max(zero, w * moe)
        else:
            squares += (w * moe) ** 2
    return sqrt(squares + zero ** 2)


def goods_multiples(us_counts: dict[str, float]) -> dict[str, float | None]:
    """What households in the profile's income ranges spend on each category, relative to the
    average US household. National only: it describes the profile, not any county."""
    total = sum(us_counts.values())
    out: dict[str, float | None] = {}
    for c in CATEGORIES:
        values = snapshot()["values"][c["code"]]
        complete = total and values.get("all") and all(values.get(k) is not None for k in us_counts)
        out[c["code"]] = (sum(n * values[k] for k, n in us_counts.items()) / total / values["all"]
                          if complete else None)
    return out


def geo_key(row: dict[str, str]) -> str:
    """The app's short key for a place: "us", "06" (state), "06037" (county) or "z90210" (ZIP)."""
    if ZCTA in row:
        return "z" + row[ZCTA]
    return row["state"] + (row.get("county") or "") if "state" in row else "us"


async def overlay(level: str, geos: list[dict[str, str]], ages: list[str], incomes: list[str]) -> dict[str, Any]:
    """Addressable households in every place that `geos` asks the Census API for, with the US benchmark."""
    lines = profile_lines(ages, incomes)
    limit = asyncio.Semaphore(4)

    async def fetch(geo: dict[str, str]) -> list[dict[str, str]]:
        async with limit:
            return await _b19037(geo, moe=True)

    us_rows, *parts = await asyncio.gather(_b19037({"for": "us:1"}), *(fetch(g) for g in geos))
    area_rows = [r for part in parts for r in part]
    us_total, us_found = (to_number(us_rows[0].get("B19037_001E")), match(us_rows[0], lines)) if us_rows else (None, None)
    if not us_total or us_found is None:
        raise UpstreamError("Census", "The US benchmark for this table is not available.", 404)
    us_share = 100 * sum(us_found.values()) / us_total
    rows = []
    for r in area_rows:
        total, found = to_number(r.get("B19037_001E")), match(r, lines)
        if not total or found is None:
            continue
        matched, moe = sum(found.values()), margin(r, lines)
        rows.append({
            "fips": geo_key(r), "name": r["NAME"], "households": total,
            "matched": matched, "moe": moe, "share": 100 * matched / total,
            "index": 100 * (100 * matched / total) / us_share if us_share else None,
            # Census guidance: a coefficient of variation over 30% means low reliability.
            "reliable": bool(matched and moe is not None and moe / 1.645 / matched <= 0.30),
        })
    market = sum(r["matched"] for r in rows)
    for r in rows:
        r["market_share"] = 100 * r["matched"] / market if market else None
    return {"level": level, "us_share": us_share, "market": market, "rows": rows,
            "goods": goods_multiples(us_found)}


# --------------------------------------------------------------------------- neighborhoods
def block_group_key(geoid: str) -> str:
    """Connecticut swapped counties for planning regions after 2020; its tract and block
    group numbers are unique statewide, so drop the county part there."""
    return geoid[:2] + geoid[5:] if geoid.startswith("09") else geoid


@lru_cache(maxsize=1)
def _read_lookup(path: str) -> dict[str, tuple[str, str]]:
    with open(path, newline="") as f:
        return {block_group_key(r["GEOID"]): (r["group"], r["type"]) for r in csv.DictReader(f)}


async def neighborhood_lookup() -> dict[str, tuple[str, str]]:
    """Block group -> (group, type). Downloaded once from the authors, never bundled here."""
    path = settings.cache_dir / "assets" / "us_geodemographic.csv"
    if not path.exists():
        try:
            resp = await client().get(LOOKUP_URL, follow_redirects=True)
            resp.raise_for_status()
        except Exception as exc:  # noqa: BLE001 - surface any network problem as an upstream error
            raise UpstreamError("Neighborhood types", f"could not download the classification: {exc}") from exc
        if next(csv.reader(io.StringIO(resp.text)), None) != ["GEOID", "type", "group"]:
            raise UpstreamError("Neighborhood types", "the classification file has an unexpected format")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(resp.text)
    return _read_lookup(str(path))


async def neighborhoods(area: Area, ages: list[str], incomes: list[str]) -> dict[str, Any]:
    """Where in a county the matching households live, by neighborhood group."""
    if area.level != "county":
        raise ValueError("neighborhood groups need a county")
    lookup, lines = await neighborhood_lookup(), profile_lines(ages, incomes)
    rows = await _b19037({"for": "block group:*", "in": f"state:{area.state} county:{area.county}"})
    groups: dict[str, dict[str, Any]] = {}
    total = matched = 0.0
    for r in rows:
        hh, found = to_number(r.get("B19037_001E")), match(r, lines)
        if not hh or found is None:
            continue
        geoid = r["state"] + r["county"] + r["tract"] + r["block group"]
        code, _type = lookup.get(block_group_key(geoid), ("", ""))
        g = groups.setdefault(code, {"code": code, "name": GROUPS.get(code, "Not classified"),
                                     "households": 0.0, "matched": 0.0, "block_groups": 0})
        n = sum(found.values())
        g["households"] += hh
        g["matched"] += n
        g["block_groups"] += 1
        total, matched = total + hh, matched + n
    out = sorted(groups.values(), key=lambda g: g["matched"], reverse=True)
    for g in out:
        g["share_of_households"] = 100 * g["households"] / total
        g["share_of_matched"] = 100 * g["matched"] / matched if matched else None
        g["match_rate"] = 100 * g["matched"] / g["households"]
    return {"households": total, "matched": matched, "groups": out}
