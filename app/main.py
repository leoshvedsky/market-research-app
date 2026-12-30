"""FastAPI app: a thin, cached API over public agency data plus the static dashboard."""
from __future__ import annotations

import asyncio
from builtins import zip as zip_items  # `zip` is also a query parameter name below
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from .config import ROOT, settings
from .geo import STATES, Area
from .http import UpstreamError, cache, client, close_client
from .sources import bea, bls, census, fred, glossary, profiles
from .sources import spending as cex

WEB = ROOT / "web"

# Third-party browser assets, fetched once and kept in the local cache so the
# desktop app keeps working offline after the first run.
ASSETS = {
    "plotly.min.js": ("https://cdn.jsdelivr.net/npm/plotly.js-dist-min@2.35.2/plotly.min.js",
                      "application/javascript"),
    "counties.geojson": ("https://raw.githubusercontent.com/plotly/datasets/master/geojson-counties-fips.json",
                         "application/geo+json"),
}


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    await close_client()


app = FastAPI(title="Market Research Dashboard", version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def no_stale_ui(request: Request, call_next):
    """Make browsers re-check the dashboard's own files, so a `git pull` shows up on reload."""
    response = await call_next(request)
    if not request.url.path.startswith(("/api/", "/assets/")):
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.exception_handler(UpstreamError)
async def upstream_error(_: Request, exc: UpstreamError) -> JSONResponse:
    return JSONResponse({"error": exc.message, "source": exc.source}, status_code=exc.status)


@app.exception_handler(ValueError)
async def bad_input(_: Request, exc: ValueError) -> JSONResponse:
    return JSONResponse({"error": str(exc), "source": "input"}, status_code=400)


def area_from(level: str, state: Optional[str], county: Optional[str], zip_code: Optional[str]) -> Area:
    return Area(level, state or None, county or None, zip_code or None)


def _states(raw: Optional[str]) -> list[str]:
    """One or more state FIPS codes, comma separated (e.g. "06,36")."""
    codes = [s for s in dict.fromkeys((raw or "").split(",")) if s]
    return [Area("state", s).state for s in codes or [""]]  # type: ignore[misc]  (validates each code)


async def _by_state(raw: Optional[str], fetch) -> list[Any]:
    """Run `fetch(state)` for each state, a few at a time, and join the rows."""
    limit = asyncio.Semaphore(4)

    async def one(state: str) -> list[Any]:
        async with limit:
            return await fetch(state)

    parts = await asyncio.gather(*(one(s) for s in _states(raw)))
    return [row for part in parts for row in part]


async def _gather_soft(*coros) -> list[Any]:
    """Run calls concurrently; a failed benchmark becomes None instead of failing the page."""
    results = await asyncio.gather(*coros, return_exceptions=True)
    for r in results:
        if isinstance(r, UpstreamError) and r.status == 401:
            raise r
    return [None if isinstance(r, Exception) else r for r in results]


# --------------------------------------------------------------------------- meta
@app.get("/api/status")
async def status() -> dict[str, Any]:
    return {"keys": settings.key_status(),
            "vintages": {"acs5": settings.acs_year, "cbp": settings.cbp_year, "nes": settings.nes_year},
            "cache": cache.stats()}


@app.post("/api/cache/clear")
async def clear_cache() -> dict[str, int]:
    return {"cleared": cache.clear()}


@app.get("/api/states")
async def states() -> list[dict[str, str]]:
    return [{"fips": f, "postal": p, "name": n} for f, p, n in STATES]


@app.get("/api/counties")
async def counties(state: str) -> list[dict[str, str]]:
    return await census.counties(Area("state", state).state)  # validates the FIPS code


@app.get("/api/metrics")
async def metrics() -> dict[str, Any]:
    return census.METRICS


# --------------------------------------------------------------------------- demographics
@app.get("/api/profile")
async def profile(level: str = "state", state: Optional[str] = None, county: Optional[str] = None,
                  zip: Optional[str] = Query(None, alias="zip")) -> dict[str, Any]:
    area = area_from(level, state, county, zip)
    main = await census.profile(area)
    parents = await _gather_soft(*(census.profile(p) for p in area.parents()))
    return {"area": main, "benchmarks": [p for p in parents if p]}


@app.get("/api/map")
async def metric_map(metric: str, level: str = "state", state: Optional[str] = None) -> dict[str, Any]:
    if metric not in census.METRICS:
        raise ValueError(f"unknown metric {metric!r}")
    if level == "county":
        rows = await _by_state(state, lambda s: census.metric_by_geography(metric, level, s))
    else:
        rows = await census.metric_by_geography(metric, level, None)
    return {"metric": metric, "meta": census.METRICS[metric], "level": level, "rows": rows}


# --------------------------------------------------------------------------- competition
@app.get("/api/naics")
async def naics() -> list[dict[str, str]]:
    return await census.naics_codes()


def _per_10k(estab: Optional[float], pop: Optional[float]) -> Optional[float]:
    if estab is None or not pop:
        return None
    return round(estab / pop * 10000, 3)


@app.get("/api/business")
async def business(naics: str, level: str = "state", state: Optional[str] = None,
                   county: Optional[str] = None, zip: Optional[str] = Query(None, alias="zip")) -> dict[str, Any]:
    area = area_from(level, state, county, zip)
    areas = [area, *area.parents()]
    summaries = await _gather_soft(*(census.business_summary(a, naics) for a in areas))
    profiles = await _gather_soft(*(census.profile(a) for a in areas))
    sizes, nonemp = await _gather_soft(census.size_classes(area, naics), census.nonemployers(area, naics))
    rows = []
    for a, s, p in zip_items(areas, summaries, profiles):  # noqa: B905 (strict= needs Python 3.10)
        if s is None:
            continue
        pop = p["metrics"]["population"] if p else None
        hh = p["metrics"]["households"] if p else None
        s = {**s, "level": a.level, "population": pop, "households": hh,
             "estab_per_10k": _per_10k(s.get("estab"), pop),
             "residents_per_estab": round(pop / s["estab"]) if pop and s.get("estab") else None,
             "avg_pay": round(s["payroll_k"] * 1000 / s["emp"]) if s.get("payroll_k") and s.get("emp") else None,
             "name": s.get("name") or (p or {}).get("name")}
        rows.append(s)
    return {"naics": naics, "comparison": rows, "size_classes": sizes or [], "nonemployers": nonemp}


@app.get("/api/business/map")
async def business_map(naics: str, level: str = "state", state: Optional[str] = None) -> dict[str, Any]:
    if level == "county":
        biz, pop = await asyncio.gather(
            _by_state(state, lambda s: census.industry_by_geography(naics, level, s)),
            _by_state(state, lambda s: census.metric_by_geography("population", level, s)))
    else:
        biz, pop = await asyncio.gather(census.industry_by_geography(naics, level, None),
                                        census.metric_by_geography("population", level, None))
    pop_by = {r["fips"]: r["value"] for r in pop}
    names = {r["fips"]: r["name"] for r in pop}
    rows = []
    for r in biz:
        p = pop_by.get(r["fips"])
        rows.append({**r, "name": names.get(r["fips"], r["name"]), "population": p,
                     "estab_per_10k": _per_10k(r["estab"], p)})
    return {"naics": naics, "level": level, "rows": rows}


@app.get("/api/business/breakdown")
async def business_breakdown(naics: Optional[str] = None, level: str = "state", state: Optional[str] = None,
                             county: Optional[str] = None,
                             zip: Optional[str] = Query(None, alias="zip")) -> dict[str, Any]:
    """Sub-categories of an industry (or all sectors) with establishment counts in the area."""
    rows = await census.industry_breakdown(area_from(level, state, county, zip), naics)
    return {"parent": naics, "parent_of_parent": census.naics_parent(naics) if naics else None, "rows": rows}


@app.get("/api/sectors")
async def sectors(level: str = "state", state: Optional[str] = None, county: Optional[str] = None,
                  zip: Optional[str] = Query(None, alias="zip")) -> list[dict[str, Any]]:
    return await census.top_sectors(area_from(level, state, county, zip))


# --------------------------------------------------------------------------- spending
@app.get("/api/spending")
async def spending(level: str = "us", state: Optional[str] = None, county: Optional[str] = None,
                   zip: Optional[str] = Query(None, alias="zip")) -> dict[str, Any]:
    """Published US household spending by category and income, plus the area's region."""
    return cex.spending(area_from(level, state, county, zip))


@app.get("/api/spending/trend")
async def spending_trend() -> dict[str, Any]:
    """20 years of US household spending by category, with total growth and CAGR."""
    return cex.trend()


@app.get("/api/spending/retail")
async def retail_sales() -> dict[str, Any]:
    """National monthly retail sales by type of store, with change from a year earlier."""
    results = await asyncio.gather(*(fred.series(sid, "2015-01-01") for sid in fred.RETAIL), return_exceptions=True)
    failures = [r for r in results if isinstance(r, Exception)]
    for r in failures:
        if not isinstance(r, UpstreamError):
            raise r
    if len(failures) == len(results):
        raise failures[0]
    rows = [{"id": sid, "label": label, "points": r["points"], **fred.year_over_year(r["points"])}
            for (sid, label), r in zip_items(fred.RETAIL.items(), results)  # noqa: B905
            if not isinstance(r, Exception) and r["points"]]
    return {"rows": rows, "missing": len(results) - len(rows)}


# --------------------------------------------------------------------------- trends
@app.get("/api/trends/bls")
async def trends_bls(level: str = "state", state: Optional[str] = None, county: Optional[str] = None,
                     years: int = 10) -> dict[str, Any]:
    return await bls.unemployment(area_from(level, state, county, None), max(1, min(years, 20)))


@app.get("/api/trends/fred/presets")
async def fred_presets(level: str = "state", state: Optional[str] = None,
                       county: Optional[str] = None) -> list[dict[str, str]]:
    return fred.preset_series(area_from(level, state, county, None))


@app.get("/api/trends/fred")
async def trends_fred(series_id: str, start: str = "2010-01-01") -> dict[str, Any]:
    return await fred.series(series_id, start)


@app.get("/api/trends/bea")
async def trends_bea(level: str = "state", state: Optional[str] = None,
                     county: Optional[str] = None) -> dict[str, Any]:
    return await bea.income_history(area_from(level, state, county, None))


@app.get("/api/bea/map")
async def bea_map(state: str) -> dict[str, Any]:
    rows: list[Any] = []
    for s in _states(state):  # one cached national download, filtered per state
        rows += await bea.per_capita_income_counties(s)
    return {"rows": rows}


# --------------------------------------------------------------------------- customer profiles
@app.get("/api/profiles/catalog")
async def profiles_catalog() -> dict[str, Any]:
    return profiles.catalog()


def _profile_choice(ages: str, incomes: str) -> tuple[list[str], list[str]]:
    return (profiles.parse_keys(ages, profiles.AGE_KEYS, "ages"),
            profiles.parse_keys(incomes, profiles.INCOME_KEYS, "incomes"))


@app.get("/api/profiles/overlay")
async def profiles_overlay(ages: str, incomes: str, level: str = "county",
                           state: Optional[str] = None,
                           zip: Optional[str] = Query(None, alias="zip")) -> dict[str, Any]:
    """Addressable market: households matching a customer profile.

    Every state, every county of the given states, one ZIP code, or the nation.
    """
    if level == "state":
        geos = [{"for": "state:*"}]
    elif level == "county":
        geos = [{"for": "county:*", "in": f"state:{s}"} for s in _states(state)]
    else:
        geos = [area_from(level, None, None, zip).census_params()]
    return await profiles.overlay(level, geos, *_profile_choice(ages, incomes))


@app.get("/api/profiles/neighborhoods")
async def profiles_neighborhoods(ages: str, incomes: str, state: str, county: str) -> dict[str, Any]:
    """The same matching households split by neighborhood group, from block groups."""
    return await profiles.neighborhoods(Area("county", state, county), *_profile_choice(ages, incomes))


# --------------------------------------------------------------------------- glossary
@app.get("/api/glossary")
async def glossary_terms() -> dict[str, Any]:
    """BLS and Census definitions of the categories in the app, with their sources and price indexes."""
    return {**glossary.terms(), "price_map": cex.price_map()}


@app.get("/api/glossary/industries")
async def glossary_industries(q: str = "") -> dict[str, Any]:
    """Search the NAICS descriptions, or list the sectors when there is no query."""
    if q.strip():
        return glossary.search_industries(q)
    rows = glossary.sectors()
    return {"total": len(rows), "rows": rows}


@app.get("/api/glossary/industry")
async def glossary_industry(code: str) -> dict[str, Any]:
    return glossary.industry(code)


@app.get("/api/glossary/fred")
async def glossary_fred(level: str = "us", state: Optional[str] = None, county: Optional[str] = None,
                        zip: Optional[str] = Query(None, alias="zip")) -> dict[str, Any]:
    return await glossary.fred_terms(area_from(level, state, county, zip))


@app.get("/api/glossary/fred/series")
async def glossary_fred_series(series_id: str) -> dict[str, Any]:
    return await glossary.fred_series(series_id)


# --------------------------------------------------------------------------- assets + UI
@app.get("/assets/{name}")
async def asset(name: str) -> Response:
    if name not in ASSETS:
        return JSONResponse({"error": "not found"}, status_code=404)
    url, media = ASSETS[name]
    path: Path = settings.cache_dir / "assets" / name
    if not path.exists():
        try:
            resp = await client().get(url, follow_redirects=True)
            resp.raise_for_status()
        except Exception as exc:  # noqa: BLE001 - surface any network problem as 502
            return JSONResponse({"error": f"could not download {name}: {exc}"}, status_code=502)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(resp.content)
    return FileResponse(path, media_type=media, headers={"Cache-Control": "max-age=604800"})


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(WEB / "index.html")


app.mount("/", StaticFiles(directory=WEB), name="web")
