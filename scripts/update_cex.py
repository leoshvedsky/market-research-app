"""Rebuild app/data/cex.json from the BLS Consumer Expenditure Survey.

BLS publishes this survey once a year (autumn). The app ships a snapshot so the
Spending tab works without a BLS key and without using up the small keyless
daily quota. Run this after a new release:

    python scripts/update_cex.py            # everything
    python scripts/update_cex.py --history  # only the yearly US averages and price indexes behind the Trends graph

Series IDs are CXU + item + demographic group + column + M (mean per consumer unit).
"""
from __future__ import annotations

import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.config import settings  # noqa: E402
from app.sources.spending import ALL_ITEMS, BRACKETS, CATEGORIES, PRICE_INDEX, REGIONS, TREND_YEARS  # noqa: E402

OUT = ROOT / "app" / "data" / "cex.json"
KEY = settings.bls_key  # from .env or the environment
URL = f"https://api.bls.gov/publicAPI/{'v2' if KEY else 'v1'}/timeseries/data/"
BATCH = 50 if KEY else 25
SPAN = 20 if KEY else 10  # most years BLS returns in one request
CPI = "CUUR0000"  # + item code: CPI-U, US city average, not seasonally adjusted

SOURCE = "BLS Consumer Expenditure Surveys, series CXU*M; CPI-U, series CUUR0000SA0 and CUUR0000 + the codes in prices"


def fetch(ids: list[str], start: int | None = None, end: int | None = None) -> dict[str, dict[str, float]]:
    body = {"seriesid": ids, **({"registrationkey": KEY} if KEY else {}),
            **({"startyear": str(start), "endyear": str(end)} if start else {})}
    message = ""
    for attempt in range(6):
        if attempt:
            time.sleep(2 * attempt)
        try:
            data = httpx.post(URL, json=body, timeout=20).json()
        except (httpx.HTTPError, ValueError) as exc:
            message = exc.__class__.__name__
            continue
        if data.get("status") == "REQUEST_SUCCEEDED":
            out: dict[str, dict[str, float]] = {}
            for s in data["Results"]["series"]:
                found: dict[str, list[float]] = {}
                for p in s["data"]:
                    try:
                        found.setdefault(p["year"], []).append(float(p["value"]))
                    except ValueError:
                        continue  # "-" marks a figure BLS suppressed
                # CE has one value a year. The CPI is monthly, so its year is the mean of its months.
                out[s["seriesID"]] = {y: round(sum(v) / len(v), 3) for y, v in found.items()}
            return out
        message = "; ".join(data.get("message") or ["unknown error"])
    raise SystemExit(f"BLS refused the request: {message}\nTry again tomorrow or set BLS_API_KEY.")


def fetch_history(year: int) -> dict[str, dict]:
    """The `history`, `cpi` (all items) and `prices` (closest index per category) parts of the snapshot,
    for TREND_YEARS of growth ending in `year`."""
    first = year - TREND_YEARS - max(c.get("avg_years", 1) for c in CATEGORIES) + 1
    ids = {f"CXU{c['code']}LB0101M": c["code"] for c in CATEGORIES}
    items = sorted({ALL_ITEMS, *(p[0] for p in PRICE_INDEX.values())})
    wanted = [*ids, *(CPI + i for i in items)]
    got: dict[str, dict[str, float]] = {sid: {} for sid in wanted}
    for start in range(first, year + 1, SPAN):
        for i in range(0, len(wanted), BATCH):
            for sid, vals in fetch(wanted[i:i + BATCH], start, min(start + SPAN - 1, year)).items():
                got[sid].update(vals)
    prices = {i: dict(sorted(got[CPI + i].items())) for i in items}
    gaps = [i for i, vals in prices.items() if len(vals) != year - first + 1]
    if gaps:
        raise SystemExit(f"BLS has no complete history for CPI {', '.join(gaps)}. Choose other indexes in PRICE_INDEX.")
    return {"history": {code: dict(sorted(got[sid].items())) for sid, code in ids.items()},
            "cpi": prices.pop(ALL_ITEMS), "prices": prices}


def write(snap: dict) -> None:
    OUT.write_text(json.dumps(snap, indent=1) + "\n")
    print(f"Wrote {OUT.relative_to(ROOT)}: {len(snap['values'])} categories, {snap['year']}")


def main() -> None:
    if "--history" in sys.argv[1:]:
        snap = json.loads(OUT.read_text())
        write({**snap, "source": SOURCE, **fetch_history(snap["year"])})
        return
    columns = {"all": "LB0101", **{b["key"]: b["cex"] for b in BRACKETS}, **REGIONS}
    ids = {f"CXU{c['code']}{col}M": (c["code"], name) for c in CATEGORIES for name, col in columns.items()}
    wanted = list(ids)
    got: dict[str, dict[str, float]] = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for part in pool.map(fetch, [wanted[i:i + BATCH] for i in range(0, len(wanted), BATCH)]):
            got.update(part)
    averaged = {c["code"]: c["avg_years"] for c in CATEGORIES if c.get("avg_years")}
    year = max(y for vals in got.values() for y in vals)
    values: dict[str, dict[str, float | None]] = {}
    for sid, (code, name) in ids.items():
        found = got.get(sid, {})
        years = [str(int(year) - i) for i in range(averaged.get(code, 1))]
        recent = [found[y] for y in years if y in found]
        values.setdefault(code, {})[name] = round(sum(recent) / len(recent), 1) if len(recent) == len(years) else None
    missing = [f"{c}/{n}" for c, cols in values.items() for n, v in cols.items() if v is None]
    if missing:
        print("No value for:", ", ".join(missing))
    write({"year": int(year), "source": SOURCE, "values": values, **fetch_history(int(year))})


if __name__ == "__main__":
    main()
