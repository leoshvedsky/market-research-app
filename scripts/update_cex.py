"""Rebuild app/data/cex.json from the BLS Consumer Expenditure Survey.

BLS publishes this survey once a year (autumn). The app ships a snapshot so the
Spending tab works without a BLS key and without using up the small keyless
daily quota. Run this after a new release:

    python scripts/update_cex.py

Series IDs are CXU + item + demographic group + column + M (mean per consumer unit).
"""
from __future__ import annotations

import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.sources.spending import BRACKETS, CATEGORIES, REGIONS  # noqa: E402

OUT = ROOT / "app" / "data" / "cex.json"
KEY = os.getenv("BLS_API_KEY", "").strip()
URL = f"https://api.bls.gov/publicAPI/{'v2' if KEY else 'v1'}/timeseries/data/"
BATCH = 50 if KEY else 25


def fetch(ids: list[str]) -> dict[str, dict[str, float]]:
    body = {"seriesid": ids, **({"registrationkey": KEY} if KEY else {})}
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
                vals = {}
                for p in s["data"]:
                    try:
                        vals[p["year"]] = float(p["value"])
                    except ValueError:
                        continue  # "-" marks a figure BLS suppressed
                out[s["seriesID"]] = vals
            return out
        message = "; ".join(data.get("message") or ["unknown error"])
    raise SystemExit(f"BLS refused the request: {message}\nTry again tomorrow or set BLS_API_KEY.")


def main() -> None:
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
    history: dict[str, dict[str, float]] = {}
    for sid, (code, name) in ids.items():
        found = got.get(sid, {})
        years = [str(int(year) - i) for i in range(averaged.get(code, 1))]
        recent = [found[y] for y in years if y in found]
        values.setdefault(code, {})[name] = round(sum(recent) / len(recent), 1) if len(recent) == len(years) else None
        if name == "all":
            history[code] = dict(sorted(got.get(sid, {}).items()))
    missing = [f"{c}/{n}" for c, cols in values.items() for n, v in cols.items() if v is None]
    if missing:
        print("No value for:", ", ".join(missing))
    OUT.write_text(json.dumps({"year": int(year), "source": "BLS Consumer Expenditure Surveys, series CXU*M",
                               "values": values, "history": history}, indent=1) + "\n")
    print(f"Wrote {OUT.relative_to(ROOT)}: {len(values)} categories, {year}")


if __name__ == "__main__":
    main()
