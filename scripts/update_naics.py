"""Rebuild app/data/naics.json: the official description of every NAICS 2017 industry.

    python scripts/update_naics.py

Reads the 2017 NAICS Manual that the Census Bureau publishes as a PDF. The app uses the
2017 edition because County Business Patterns is still coded to it. Needs `pdftohtml`
(macOS: brew install poppler; Ubuntu: apt install poppler-utils).
"""
from __future__ import annotations

import json
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

import httpx

URL = "https://www2.census.gov/library/reference/naics/publications/2017-NAICS-Manual.pdf"
OUT = Path(__file__).resolve().parent.parent / "app" / "data" / "naics.json"

BODY_TOP, BODY_BOTTOM = 80, 1062  # points on the page; outside this are running heads and page numbers
SECTOR = re.compile(r"^Sector (\d\d(?:-\d\d)?)\s*--\s*(.*)$")
CODE = re.compile(r"^(\d{3,6})\b\s*(.*)$")
SEE = re.compile(r"^See industry description for (\d{6})\.?$")


def clean(text: str) -> str:
    text = re.sub(r"\s+", " ", text.replace("\u00a0", " ")).strip()
    return re.sub(r"\s*--\s*", " -- ", text).strip()  # the manual's dash, spaced the same way everywhere


def lines(page: ET.Element) -> list[dict[str, Any]]:
    """Text pieces of a page joined into lines, in reading order. Two-column lists stay separate."""
    out: list[dict[str, Any]] = []
    for el in page.iter("text"):
        top, left, height = int(el.get("top")), int(el.get("left")), int(el.get("height"))
        text = "".join(el.itertext())
        if not BODY_TOP <= top <= BODY_BOTTOM or (text.strip() and height < 12 and not text.startswith("\uf0b7")):
            continue  # skips running heads, footers and the small T / US / CAN comparability marks
        bold, italic = el.find("b") is not None, el.find(".//i") is not None
        last = out[-1] if out else None
        if last and abs(last["top"] - top) <= 3 and last["text"].strip() and text.strip() and left >= last["right"] - 2 \
                and not (left > 440 and last["left"] <= 110 and not bold and last["right"] < 440 and left - last["right"] > 40):
            last["text"] += " " + text
            last["right"] = left + int(el.get("width"))
            continue
        out.append({"top": top, "left": left, "right": left + int(el.get("width")), "text": text, "bold": bold, "italic": italic,
                    "big": height >= 18})
    return out


def parse(xml: str) -> dict[str, dict[str, Any]]:
    entries: dict[str, dict[str, Any]] = {}
    entry: dict[str, Any] | None = None
    part, fresh, title_open, started, closed = "text", True, False, False, False
    for page in ET.fromstring(xml).iter("page"):
        number = int(page.get("number")) - 2  # the printed page number
        for ln in lines(page):
            text = clean(ln["text"])
            if not text or text == "\uf0b7":
                fresh = True
                title_open = title_open and not text
                continue
            sector = SECTOR.match(text) if ln["bold"] and ln["big"] else None
            if sector and ln["left"] > 110:  # the summary at the front has the same headings, but flush left
                started, closed = True, False
                entry = {"title": re.sub(r" (T|US|CAN|MEX)$", "", sector[2]), "page": number, "text": []}
                entries[sector[1]] = entry
                part, fresh, title_open = "text", True, True
                continue
            if not started or closed:
                continue
            if ln["bold"] and ln["big"] and not title_open:
                closed = True  # "Part II" and the appendices follow the last sector
                continue
            code = CODE.match(text) if ln["bold"] and ln["left"] <= 112 else None
            if code:
                entry = {"title": code[2], "page": number, "text": []}
                entries[code[1]] = entry
                part, fresh, title_open = "text", True, True
                continue
            if ln["bold"] and title_open and not entry["text"]:
                entry["title"] = clean(f"{entry['title']} {text}")
                continue
            title_open = False
            if text == "The Sector as a Whole":
                continue
            if text.startswith("Illustrative Example"):
                part, fresh = "examples", True
                continue
            if text.startswith("Cross-References"):
                part, fresh = "elsewhere", True
                text = clean(text.removeprefix("Cross-References").lstrip(". "))
                if not text:
                    continue
            bucket = entry.setdefault(part, [])
            wrapped = part == "examples" and bucket and text[0].islower()  # examples start with a capital
            if not wrapped and (fresh or not bucket or part == "examples"):
                bucket.append(text)
            else:
                bucket[-1] = clean(f"{bucket[-1]} {text}")
            fresh = False
    for e in entries.values():
        see = SEE.match(e["text"][0]) if e["text"] else None
        if see:
            e["see"] = see[1]
            e["text"] = []
    # The manual leaves out the text of a group that matches the only level below or above it, so point there.
    for code in sorted(entries, key=len, reverse=True):
        e = entries[code]
        if not e["text"] and "see" not in e:
            kids = [c for c in entries if len(c) == len(code) + 1 and c.startswith(code)]
            if len(kids) == 1:
                e["see"] = entries[kids[0]].get("see", kids[0])
            elif sum(len(c) == len(code) and c.startswith(code[:-1]) for c in entries) == 1:
                e["see"] = code[:-1]
    return entries


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        pdf = Path(tmp) / "naics.pdf"
        pdf.write_bytes(httpx.get(URL, timeout=120).raise_for_status().content)
        subprocess.run(["pdftohtml", "-xml", "-i", "-q", str(pdf), str(Path(tmp) / "naics")], check=True)
        entries = parse((Path(tmp) / "naics.xml").read_text(encoding="utf-8"))
    OUT.write_text(json.dumps({"source": URL, "entries": entries}, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(f"{len(entries)} industries written to {OUT}")


if __name__ == "__main__":
    main()
