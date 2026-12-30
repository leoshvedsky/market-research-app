"""Unit tests that run offline. Upstream APIs are mocked with respx using
response shapes copied from the agencies' documented formats."""
import asyncio

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from app.geo import FIPS_TO_POSTAL, Area
from app.http import cache
from app.main import app
from app.sources import bls, census, fred, spending

client = TestClient(app)


def test_to_number_handles_census_sentinels():
    assert census.to_number("1234") == 1234
    assert census.to_number("-666666666") is None
    assert census.to_number("-999999999") is None
    assert census.to_number(None) is None
    assert census.to_number("(X)") is None


def test_area_validation():
    assert Area("county", "06", "037").fips == "06037"
    assert [p.level for p in Area("county", "06", "037").parents()] == ["state", "us"]
    assert [p.level for p in Area("zip", zip_code="90210").parents()] == ["us"]
    with pytest.raises(ValueError):
        Area("county", "06", "37")
    with pytest.raises(ValueError):
        Area("zip", zip_code="9021")
    with pytest.raises(ValueError):
        Area("state", "99")


def test_census_geo_params():
    assert Area("county", "06", "037").census_params() == {"for": "county:037", "in": "state:06"}
    assert Area("zip", zip_code="90210").census_params() == {"for": "zip code tabulation area:90210"}
    assert Area("zip", zip_code="90210").census_params("zip code") == {"for": "zip code:90210"}


def test_bls_series_ids_are_20_chars():
    st = bls.laus_series(Area("state", "06"), "03")
    cty = bls.laus_series(Area("county", "06", "037"), "03")
    assert st == "LAUST060000000000003" and len(st) == 20
    assert cty == "LAUCN060370000000003" and len(cty) == 20


def _profile_payload(name: str, geo_cols: dict[str, str]) -> list[list[str]]:
    header = ["NAME", *census._all_profile_vars()[:45]]
    return [header + list(geo_cols), [name, *["10"] * 45, *geo_cols.values()]]


@respx.mock
def test_profile_endpoint_shapes_data_and_strips_key_from_cache():
    cache.clear()

    def responder(request: httpx.Request):
        assert request.url.params["key"] == "test-key"
        q = request.url.params["for"]
        names = {"county:037": "Los Angeles County, California", "state:06": "California", "us:1": "United States"}
        variables = request.url.params["get"].split(",")
        row = [names[q]] + ["-666666666" if v == "DP03_0062E" else "10" for v in variables[1:]]
        return httpx.Response(200, json=[variables, row])

    respx.get(url__startswith="https://api.census.gov/data/").mock(side_effect=responder)
    r = client.get("/api/profile", params={"level": "county", "state": "06", "county": "037"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["area"]["name"] == "Los Angeles County, California"
    assert [b["name"] for b in body["benchmarks"]] == ["California", "United States"]
    assert body["area"]["metrics"]["population"] == 10
    assert body["area"]["metrics"]["median_hh_income"] is None  # sentinel removed
    assert len(body["area"]["age"]) == 13
    # The API key must never be written into the cache.
    keys = [k for (k,) in cache._db.execute("SELECT key FROM http_cache")]
    assert keys and all("test-key" not in k for k in keys)


@respx.mock
def test_missing_census_key_is_reported_clearly():
    cache.clear()
    respx.get(url__startswith="https://api.census.gov/data/").mock(
        return_value=httpx.Response(302, headers={"location": "https://api.census.gov/data/missing_key.html"}))
    r = client.get("/api/profile", params={"level": "state", "state": "06"})
    assert r.status_code == 401
    assert "CENSUS_API_KEY" in r.json()["error"]


def test_bad_input_returns_400():
    r = client.get("/api/profile", params={"level": "county", "state": "06", "county": "x"})
    assert r.status_code == 400


def test_status_reports_keys_without_values():
    r = client.get("/api/status").json()
    assert r["keys"] == {"census": True, "bls": False, "fred": False, "bea": False}
    assert "test-key" not in str(r)


def test_fred_without_key_is_401():
    r = client.get("/api/trends/fred", params={"series_id": "UMCSENT"})
    assert r.status_code == 401


def test_index_and_static_served():
    assert client.get("/").status_code == 200
    assert client.get("/app.js").status_code == 200
    assert client.get("/js/views/overview.js").status_code == 200


def test_naics_hierarchy():
    assert census.naics_parent("722511") == "72251"
    assert census.naics_parent("311") == "31-33"
    assert census.naics_parent("72") is None
    assert census.is_child("311", "31-33") and census.is_child("441", "44-45")
    assert census.is_child("72", None) and not census.is_child("722", None)
    assert census.is_child("7225", "722") and not census.is_child("72251", "722")
    assert not census.is_child("00", None)


@respx.mock
def test_breakdown_returns_children_sorted():
    cache.clear()
    header = ["NAME", "NAICS2017", "NAICS2017_LABEL", "ESTAB", "EMP", "PAYANN", "zip code"]
    rows = [
        ["ZIP 90210", "72", "Accommodation and food services", "120", "0", "0", "90210"],
        ["ZIP 90210", "722", "Food services and drinking places", "110", "0", "0", "90210"],
        ["ZIP 90210", "7225", "Restaurants and other eating places", "100", "0", "0", "90210"],
        ["ZIP 90210", "7224", "Drinking places", "10", "0", "0", "90210"],
        ["ZIP 90210", "72251", "Restaurants", "100", "0", "0", "90210"],
    ]
    respx.get(url__startswith="https://api.census.gov/data/").mock(return_value=httpx.Response(200, json=[header, *rows]))
    r = client.get("/api/business/breakdown", params={"level": "zip", "zip": "90210", "naics": "722"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert [x["code"] for x in body["rows"]] == ["7225", "7224"]
    assert body["parent_of_parent"] == "72"


def test_ui_files_are_not_cached_stale():
    assert client.get("/app.js").headers["cache-control"] == "no-cache"


# --------------------------------------------------------------------------- spending
def test_cex_snapshot_is_complete_and_adds_up():
    snap = spending.snapshot()
    columns = {"all", *(b["key"] for b in spending.BRACKETS), *spending.REGIONS}
    main = [c["code"] for c in spending.CATEGORIES if c["part_of"] == "TOTALEXP"]
    for c in spending.CATEGORIES:
        assert set(snap["values"][c["code"]]) == columns
        missing = {k for k, v in snap["values"][c["code"]].items() if v is None}
        assert missing <= ({"lt15"} if c.get("avg_years") else set())  # BLS suppressed luggage under $15k
    for col in columns:  # top-level categories must cover total spending without overlap
        assert abs(sum(snap["values"][c][col] for c in main) - snap["values"]["TOTALEXP"][col]) <= 5
    # Published 2025 figures: BLS news release "Consumer Expenditures 2025", table A.
    if snap["year"] == 2025:
        assert snap["values"]["TOTALEXP"]["all"] == 81905 and snap["values"]["FOODAWAY"]["all"] == 4142


def test_spending_trend_covers_20_years_and_cagr_compounds_back():
    snap, body = spending.snapshot(), client.get("/api/spending/trend").json()
    assert body["end"] == snap["year"] and body["end"] - body["start"] == spending.TREND_YEARS == 20
    shorter = {"430130": 2012, "PETS": 2010}  # BLS has no figures for these before 2010
    for r in body["rows"]:
        start = shorter.get(r["code"], body["start"])
        assert r["from_year"] == start and r["to_year"] == body["end"], r["code"]
        assert [p["year"] for p in r["points"]] == list(range(start, body["end"] + 1)), r["code"]
        n = r["to_year"] - r["from_year"]
        first, last = r["points"][0], r["points"][-1]
        assert first["value"] * (1 + r["cagr_pct"] / 100) ** n == pytest.approx(last["value"])
        assert first["real"] * (1 + r["real_cagr_pct"] / 100) ** n == pytest.approx(last["real"])
        if not r.get("avg_years"):
            assert last["value"] == last["real"] == snap["values"][r["code"]]["all"]
    luggage = next(r for r in body["rows"] if r["code"] == "430130")
    assert luggage["points"][-1]["value"] == snap["values"]["430130"]["all"]  # same 3-year average as the Spending tab


def test_every_spending_line_has_a_price_index_with_full_history():
    snap = spending.snapshot()
    assert set(spending.PRICE_INDEX) == {c["code"] for c in spending.CATEGORIES}
    assert {fit for _, fit, _ in spending.PRICE_INDEX.values()} == {"close", "broad", "partial", "none"}
    for code, (cpi, fit, note) in spending.PRICE_INDEX.items():
        assert note or fit == "close", code  # a loose fit is always explained
        assert (cpi == "SA0") if fit == "none" else True
        assert set(spending._prices(cpi)) == set(snap["cpi"]), cpi  # no missing years


def test_trend_removes_the_categorys_own_price_change():
    rows = {r["code"]: r for r in client.get("/api/spending/trend").json()["rows"]}
    prices = spending.snapshot()["prices"]
    for r in rows.values():
        n, first, last = r["to_year"] - r["from_year"], r["points"][0], r["points"][-1]
        assert first["own"] * (1 + r["own_cagr_pct"] / 100) ** n == pytest.approx(last["own"], rel=1e-5)
        assert r["price_points"][0] == pytest.approx({"year": r["from_year"], "own": 100, "overall": 100})
        assert r["price_points"][-1]["own"] == pytest.approx(100 + r["price_growth_pct"])
        if r["price"]["code"] == "SA0":
            assert r["own_cagr_pct"] == pytest.approx(r["real_cagr_pct"])
    shoes = rows["FOOTWEAR"]
    assert shoes["price"]["code"] == "SEAE" and shoes["price"]["title"] == "Footwear"
    first = shoes["points"][0]
    assert first["own"] == pytest.approx(first["value"] * prices["SEAE"]["2025"] / prices["SEAE"]["2005"], abs=1e-3)
    luggage = rows["430130"]
    assert luggage["price"]["code"] == "SEGE" and luggage["price"]["fit"] == "broad"
    assert luggage["own_cagr_pct"] > luggage["real_cagr_pct"]  # these prices rose less than prices overall


def test_spending_shows_price_change_beside_overall():
    body = client.get("/api/spending").json()
    snap = spending.snapshot()
    y, before = str(snap["year"]), str(snap["year"] - 1)
    assert body["overall_price_change_pct"] == pytest.approx(100 * (snap["cpi"][y] / snap["cpi"][before] - 1))
    food = next(r for r in body["rows"] if r["code"] == "FOODHOME")
    p = snap["prices"]["SAF11"]
    assert food["price_change_pct"] == pytest.approx(100 * (p[y] / p[before] - 1))


def test_cagr():
    assert spending.cagr(100, 200, 10) == pytest.approx(7.177, abs=1e-3)
    assert spending.cagr(100, 50, 1) == pytest.approx(-50)
    assert spending.cagr(0, 50, 5) is None


def test_income_ranges_use_every_acs_household_once():
    used: dict[str, float] = {}
    for b in spending.BRACKETS:
        for line, weight in b["acs"].items():
            used[line] = used.get(line, 0) + weight
    assert sorted(used) == [f"{n:03d}" for n in range(2, 18)]
    assert all(abs(w - 1) < 1e-9 for w in used.values())


def test_every_state_has_one_census_region():
    assert set(spending.STATE_REGION) == set(FIPS_TO_POSTAL) - {"72"}


def test_spending_reports_published_figures_with_region():
    v = spending.snapshot()["values"]["FOODAWAY"]
    body = client.get("/api/spending", params={"level": "county", "state": "06", "county": "037"}).json()
    row = next(x for x in body["rows"] if x["code"] == "FOODAWAY")
    assert body["region"] == "West" and row["region"] == v["West"] and row["us"] == v["all"]
    assert row["top_ratio"] == pytest.approx(v["200_up"] / v["all"])
    assert len(row["by_bracket"]) == len(body["brackets"]) == 9
    # A ZIP or the nation has no region here, so only US figures are returned.
    body = client.get("/api/spending", params={"level": "zip", "zip": "90210"}).json()
    assert body["region"] is None and body["rows"][0]["region"] is None


def test_year_over_year_matches_months_not_rows():
    pts = [{"date": "2025-10-01", "value": 100.0}, {"date": "2025-12-01", "value": 1.0}, {"date": "2026-10-01", "value": 110.0}]
    assert fred.year_over_year(pts)["yoy_pct"] == pytest.approx(10)
    assert fred.year_over_year(pts[:1])["yoy_pct"] is None


def test_retail_without_key_is_401():
    assert client.get("/api/spending/retail").status_code == 401


def test_app_opens_on_luggage_and_the_codes_exist():
    js = client.get("/js/industry.js").text
    assert 'DEFAULT_NAICS = "448320"' in js and census.NAICS_2017_TO_2022["448320"] == "458320"
    codes = [c["code"] for c in spending.CATEGORIES]
    assert f'"spendGood", "{codes[codes.index("430130")]}"' in client.get("/js/views/spending.js").text
    assert next(iter(fred.RETAIL)) == "MRTSSM4541USS"


@respx.mock
def test_nonemployers_use_the_2022_luggage_code():
    cache.clear()
    route = respx.get(url__startswith="https://api.census.gov/data/").mock(return_value=httpx.Response(
        200, json=[["NAME", "NESTAB", "NRCPTOT", "NAICS2022", "state"], ["California", "12", "340", "458320", "06"]]))
    got = asyncio.run(census.nonemployers(Area("state", "06"), "448320"))
    assert route.calls.last.request.url.params["NAICS2022"] == "458320" and got["estab"] == 12
