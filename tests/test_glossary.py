"""Every category the app shows must have a definition, and FRED's notes must reach the page."""
import json

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from app import http
from app.config import ROOT, settings
from app.main import app
from app.sources import census, fred, glossary, spending

client = TestClient(app)


def test_every_spending_line_and_census_metric_is_defined():
    d = client.get("/api/glossary").json()
    bls = {t["id"]: t for t in d["bls"]}
    cen = {t["id"]: t for t in d["census"]}
    assert {c["code"] for c in spending.CATEGORIES} <= set(bls)
    assert {c["code"]: c["label"] for c in spending.CATEGORIES} == {c["code"]: bls[c["code"]]["term"] for c in spending.CATEGORIES}
    assert set(census.METRICS) <= set(cen)
    assert len(bls) == len(d["bls"]) and len(cen) == len(d["census"])  # no duplicate ids
    for t in d["bls"] + d["census"]:
        assert t["text"] or t.get("parts") or t["id"] == "population"
        if t["text"] or t.get("parts"):
            assert t["source"] in d["sources"] and t["where"]


def test_every_price_index_is_described_and_linked_to_its_spending_lines():
    d = client.get("/api/glossary").json()
    cpi = {t["id"]: t for t in d["cpi"]}
    assert set(cpi) == {m["code"] for m in d["price_map"]}  # nothing unused, nothing missing
    assert [m["line"] for m in d["price_map"]] == [c["code"] for c in spending.CATEGORIES]
    for t in cpi.values():
        assert t["term"].endswith(f"({t['id']})") and (t["text"] or t.get("parts") or t.get("covers"))
        assert t["source"] in d["sources"] and t["where"]
    assert any("suitcases" in p["text"] for p in cpi["SEGE"]["parts"])


def test_naics_manual_is_complete():
    entries = json.loads((ROOT / "app" / "data" / "naics.json").read_text(encoding="utf-8"))["entries"]
    levels = [census.naics_level(c) for c in entries]
    # The published size of NAICS 2017: sectors, subsectors, industry groups, industries, national industries.
    assert [levels.count(n) for n in (2, 3, 4, 5, 6)] == [20, 99, 311, 709, 1057]
    assert all(e["text"] or entries[e["see"]]["text"] for e in entries.values())


def test_industry_shows_description_path_and_what_is_counted_elsewhere():
    r = client.get("/api/glossary/industry", params={"code": "448320"}).json()
    assert r["title"] == "Luggage and Leather Goods Stores"
    assert "retailing new luggage, briefcases, and trunks" in r["text"][0]
    assert any("mail-order" in x and "Subsector 454" in x for x in r["elsewhere"])
    assert [p["code"] for p in r["path"]] == ["44-45", "448", "4483", "44832"]
    same = client.get("/api/glossary/industry", params={"code": "44832"}).json()
    assert same["same_as"]["code"] == "448320" and same["text"] == r["text"]
    assert client.get("/api/glossary/industry", params={"code": "233"}).status_code == 404


def test_industry_search():
    rows = client.get("/api/glossary/industries", params={"q": "luggage"}).json()["rows"]
    assert rows[0]["code"] == "4483" or rows[0]["code"] == "448320"
    assert "316998" in [r["code"] for r in rows]  # found through its examples
    assert client.get("/api/glossary/industries", params={"q": "zzzz"}).json() == {"total": 0, "rows": []}
    assert len(client.get("/api/glossary/industries").json()["rows"]) == 20


def test_retail_series_point_at_real_industries():
    assert set(glossary.RETAIL_NAICS) == set(fred.RETAIL) - {"RSAFS"}
    for code in glossary.RETAIL_NAICS.values():
        assert glossary.industry(code)["text"]


def test_fred_glossary_needs_a_key():
    assert client.get("/api/glossary/fred").status_code == 401


@respx.mock
def test_fred_notes_are_split_into_paragraphs_and_one_failure_does_not_hide_the_rest(monkeypatch):
    http.cache.clear()
    monkeypatch.setattr(glossary, "settings", type(settings)(fred_key="k"))
    monkeypatch.setattr(fred, "settings", type(settings)(fred_key="k"))

    def responder(request: httpx.Request):
        sid = request.url.params["series_id"]
        if sid == "MICH":
            return httpx.Response(500, text="down")
        info = {"id": sid, "title": f"Title {sid}", "units": "Index", "frequency": "Monthly",
                "seasonal_adjustment": "Not Seasonally Adjusted", "notes": "First.\r\n\r\nSecond."}
        return httpx.Response(200, json={"seriess": [info]})

    respx.get(url__startswith="https://api.stlouisfed.org/fred/series").mock(side_effect=responder)
    rows = {r["id"]: r for r in client.get("/api/glossary/fred", params={"level": "state", "state": "06"}).json()["rows"]}
    assert rows["UMCSENT"]["notes"] == ["First.", "Second."]
    assert rows["CAUR"]["group"] == "Selected area"
    assert "error" in rows["MICH"] and "notes" not in rows["MICH"]
    assert rows["RSCCAS"]["industry"]["code"] == "448"
    assert set(fred.RETAIL) <= set(rows)
    http.cache.clear()


@pytest.mark.parametrize("path", ["/js/views/glossary.js", "/"])
def test_glossary_is_served(path):
    assert client.get(path).status_code == 200
