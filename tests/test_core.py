"""Unit tests that run offline. Upstream APIs are mocked with respx using
response shapes copied from the agencies' documented formats."""
import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from app.geo import Area
from app.http import cache
from app.main import app
from app.sources import bls, census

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
