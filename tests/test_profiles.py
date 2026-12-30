"""Customer profile overlay. Census is mocked; the spending snapshot is the real one."""
import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from app.config import settings
from app.http import cache
from app.main import app
from app.sources import profiles, spending

client = TestClient(app)
PREMIUM = {"ages": "45_64", "incomes": "150_200,200_up"}
HEADERS = {first for _, _, first in profiles.AGES}


def responder(places: list[dict]):
    """Answer B19037 queries. Each place: geography columns plus `cells`, {line: households}."""
    def reply(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/acs/acs5")
        names = request.url.params["get"].split(",")
        assert len(names) <= 50  # the API's limit
        us = request.url.params["for"] == "us:1"
        rows = [{"geo": {"us": "1"}, "cells": {52: 10, 20: 90}}] if us else places
        geo = list(rows[0]["geo"])
        out = [names + geo]
        for p in rows:
            def value(var: str, p=p) -> str:
                if var == "NAME":
                    return "Place"
                n, suffix = int(var[7:10]), var[-1]
                if suffix == "M":
                    return "30"
                return str(sum(p["cells"].values()) if n == 1 else p["cells"].get(n, 0))
            out.append([value(v) for v in names] + list(p["geo"].values()))
        return httpx.Response(200, json=out)
    return reply


def test_profile_lines_cover_every_household_once():
    used: dict[int, float] = {}
    for parts in profiles.profile_lines(profiles.AGE_KEYS, profiles.INCOME_KEYS).values():
        for n, w in parts.items():
            used[n] = used.get(n, 0) + w
    assert sorted(used) == [n for n in range(3, 70) if n not in HEADERS]
    assert all(abs(w - 1) < 1e-9 for w in used.values())


def test_profile_lines_match_the_published_table():
    # B19037_051/052: householder 45 to 64 years, $150,000 to $199,999 / $200,000 or more.
    assert profiles.profile_lines(["45_64"], ["150_200", "200_up"]) == {"150_200": {51: 1}, "200_up": {52: 1}}


@respx.mock
def test_overlay_counts_market_share_index_and_margin():
    cache.clear()
    respx.get(url__startswith="https://api.census.gov/data/").mock(side_effect=responder([
        {"geo": {"state": "06", "county": "001"}, "cells": {52: 20, 20: 80}},
        {"geo": {"state": "06", "county": "003"}, "cells": {51: 1000, 52: 1000}}]))
    r = client.get("/api/profiles/overlay", params={**PREMIUM, "state": "06"})
    assert r.status_code == 200, r.text
    body = r.json()
    small, big = body["rows"]
    v = spending.snapshot()["values"]["FOODAWAY"]
    assert small["matched"] == 20 and small["share"] == 20 and small["index"] == pytest.approx(200)
    assert body["market"] == 2020 and big["market_share"] == pytest.approx(100 * 2000 / 2020)
    assert body["goods"]["FOODAWAY"] == pytest.approx(v["200_up"] / v["all"])  # the US mock has only $200k+
    assert small["moe"] == pytest.approx((30**2 + 30**2) ** 0.5)  # one estimate plus the largest zero cell
    assert small["reliable"] is False and big["reliable"] is True


@respx.mock
def test_neighborhoods_split_a_county_and_handle_connecticut():
    cache.clear()
    path = settings.cache_dir / "assets" / "us_geodemographic.csv"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("GEOID,type,group\n090010101011,D1,D\n090010101012,G1,G\n")  # 2020 county 001
    profiles._read_lookup.cache_clear()
    place = {"state": "09", "county": "190", "tract": "010101"}  # planning region 190 today
    respx.get(url__startswith="https://api.census.gov/data/").mock(side_effect=responder([
        {"geo": {**place, "block group": "1"}, "cells": {52: 30, 20: 10}},
        {"geo": {**place, "block group": "2"}, "cells": {52: 10, 20: 40}},
        {"geo": {**place, "block group": "3"}, "cells": {20: 10}}]))
    r = client.get("/api/profiles/neighborhoods", params={**PREMIUM, "state": "09", "county": "190"})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["households"] == 100 and d["matched"] == 40
    assert [(g["code"], g["matched"]) for g in d["groups"]] == [("D", 30), ("G", 10), ("", 0)]
    assert d["groups"][0]["match_rate"] == 75 and d["groups"][2]["name"] == "Not classified"


def test_goods_lean_as_expected():
    cats = {c["code"]: c for c in client.get("/api/profiles/catalog").json()["categories"]}
    assert cats["TOTALEXP"]["elasticity"] == pytest.approx(1)
    assert cats["ENTRTAIN"]["lean"] == "premium" and cats["FOODHOME"]["lean"] == "everyday"
    assert cats["INSPENSN"]["lean"] is None  # payroll taxes and saving, not goods


@pytest.mark.parametrize("bad", [{"ages": "x"}, {"incomes": ""}, {"state": "99"}, {"level": "zip"}])
def test_bad_profile_input_returns_400(bad):
    r = client.get("/api/profiles/overlay", params={**PREMIUM, "state": "06", **bad})
    assert r.status_code == 400


def test_every_profile_and_group_has_a_definition():
    cat = client.get("/api/profiles/catalog").json()
    assert all(s["about"] for s in cat["segments"])
    assert [g["code"] for g in cat["groups"]] == list("ABCDEFG") and all(g["about"] for g in cat["groups"])
    assert 99 < sum(g["us"] for g in cat["groups"]) <= 100.1  # a sliver of block groups is unclassified


def test_overlay_joins_counties_from_several_states():
    asked = []

    def by_state(request: httpx.Request) -> httpx.Response:
        state = request.url.params.get("in", "state:").split(":")[1]
        if state:
            asked.append(state)
        return responder([{"geo": {"state": state, "county": "001"}, "cells": {52: 100, 20: 300}}])(request)

    with respx.mock:
        cache.clear()
        respx.get(url__startswith="https://api.census.gov").mock(side_effect=by_state)
        body = client.get("/api/profiles/overlay", params={**PREMIUM, "state": "06,36,06"}).json()
    assert set(asked) == {"06", "36"}  # a repeated state is asked for once
    assert [r["fips"] for r in body["rows"]] == ["06001", "36001"]
    assert body["market"] == 200  # the market is every selected state together
    assert [r["market_share"] for r in body["rows"]] == [50, 50]


@respx.mock
def test_overlay_covers_one_zip_and_the_nation():
    cache.clear()
    respx.get(url__startswith="https://api.census.gov/data/").mock(side_effect=responder([
        {"geo": {"zip code tabulation area": "90210"}, "cells": {52: 300, 20: 700}}]))
    z = client.get("/api/profiles/overlay", params={**PREMIUM, "level": "zip", "zip": "90210"}).json()
    assert [(r["fips"], r["matched"], r["share"]) for r in z["rows"]] == [("z90210", 300, 30)]
    us = client.get("/api/profiles/overlay", params={**PREMIUM, "level": "us"}).json()
    assert [(r["fips"], r["matched"], r["index"]) for r in us["rows"]] == [("us", 10, pytest.approx(100))]
