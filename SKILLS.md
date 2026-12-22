# SKILLS.md

Reusable skills and lessons from building this dashboard. Each section is written so
it can be copied into a future project, or handed to an AI coding agent as instructions.

---

## 1. Vibe-coding workflow for a data app

**When:** you want a working tool from a plain-English goal, built with an AI agent.

1. **State the goal as questions the tool must answer**, not features. "How many
   competitors per resident in this county?" leads to the right data; "add a competitor
   chart" does not.
2. **Name the scope boundary.** Here: descriptive only, no forecasting. It stops the
   agent from inventing models.
3. **Inventory the data before writing code.** Have the agent read each API's own
   metadata (variable lists, geography lists, code lists) and pick exact fields.
4. **Probe every endpoint live** with one real request before writing its connector.
   Docs drift; responses don't lie.
5. **Build vertical slices:** connector, then route, then view, then a test. One source at a time.
6. **Mock in tests, verify live in the app.** Offline tests keep CI green; a real run with
   screenshots proves it works.
7. **Ask for secrets the safe way:** an `.env.example` with empty values, a git-ignored
   `.env`, and a status panel that shows which keys are set without ever showing them.
8. **Capture lessons as you go** (this file).

**Prompt template:**
> Build a [browser/desktop] dashboard that answers: [3-6 questions]. Data: [sources].
> Scope: [descriptive only / no auth / local-first]. Keys go in .env with a .env.example.
> Probe each API before coding against it. Include offline tests with mocked responses,
> a README with screenshots, and a bibliography at the end.

---

## 2. Architecture: a thin cached proxy plus a no-build front end

**When:** a personal or small-team tool over third-party APIs that need keys.

- **Why a local server at all?** Keys must not ship to the browser, and several
  government APIs (FRED, BEA) do not allow cross-origin browser calls.
- **FastAPI + httpx (async)** for the proxy. One shared client, one `get_json()` helper
  that does caching and turns upstream failures into clear JSON errors with the agency name.
- **SQLite cache keyed by URL with secrets removed.** Agencies publish monthly or yearly,
  so a 30-day TTL is safe and keeps you far under free quotas. Test that keys never
  reach the cache.
- **No-build front end:** ES modules, a tiny `h()` DOM helper, one CSS file of design
  tokens. Nothing to compile, easy for an agent to edit, easy for a reader to follow.
- **Vendor third-party assets through the server** (`/assets/plotly.min.js`): downloaded
  once, cached, then the app works offline.
- **State in the URL hash** (`#tab=map&level=county&state=06&county=037`) gives
  shareable links and back-button support for free.
- **Soft-fail benchmarks:** if the state comparison fails, still show the county. Only
  an auth error (missing key) should fail the whole view, because it needs user action.

---

## 3. One codebase for browser and desktop

- **Browser:** `python run.py` starts uvicorn and opens the default browser.
- **Desktop window:** `pywebview` wraps the OS web view (WebKit, WebView2, GTK). Start
  uvicorn in a daemon thread on a free port, wait for `server.started`, then
  `webview.create_window(...)`. About 40 lines.
- **Installable PWA:** a `manifest.webmanifest`, an SVG icon and a small service worker
  (network-first for the shell, never cache `/api/`). Chrome and Edge then offer "Install".
- **Later, for a one-click app:** PyInstaller around `desktop.py`, or move the proxy to a
  small hosted service and keep the same front end.

---

## 4. U.S. public data API cookbook

### Census Data API (`api.census.gov/data`)
- **A key is now required** in practice: keyless calls get a `302` to `missing_key.html`.
  Detect that redirect and tell the user to set the key.
- Metadata endpoints (`variables.json`, `geography.json`, `variables/<VAR>.json`,
  `/data.json` for available vintages) work without a key. Use them to choose fields and
  to load code lists such as NAICS.
- Responses are arrays of arrays: first row is the header. All values are strings.
- **Sentinels:** `-666666666`, `-999999999`, `-888888888`, `-222222222` mean "not
  available". Treat anything at or below `-111111111` as null.
- **50-variable cap per call.** Chunk variable lists and merge rows by `NAME`.
- `204 No Content` means "valid query, no rows".
- **Geography syntax:** `for=county:037&in=state:06`, `for=state:*`,
  `for=zip code tabulation area:90210` (ACS) but `for=zip code:90210` (CBP).
- **ACS Data Profiles** (`acs/acs5/profile`) are the easiest source for dashboards:
  ready-made percentages (`...PE`) and estimates (`...E`). Variable numbers change
  between years; re-check labels when bumping `ACS_YEAR`.
- **CBP:** request `EMPSZES` (and `LFO` where present) and keep the `001` rows for
  totals. Size classes are codes `212`-`260`. CBP uses NAICS 2017; Nonemployer
  Statistics uses NAICS 2022.
- **Vintage lag:** ACS 5-year and CBP trail the calendar by about two years.

### BLS Public Data API (`api.bls.gov/publicAPI`)
- v1 works without a key (small daily quota); v2 with a free key gives more.
- POST JSON `{"seriesid": [...], "startyear", "endyear"}`.
- **LAUS series IDs are 20 characters:**
  state `LAUST` + 2-digit FIPS + `0000000000` + 3-digit measure suffix (e.g. `003`),
  county `LAUCN` + 5-digit FIPS + `0000000` + measure (`...0000000003`).
  Measure suffixes: `003` unemployment rate, `004` unemployed, `005` employed, `006` labor force.
- National equivalents are CPS series (`LNS14000000` etc.) and are in **thousands**.
- Skip period `M13` (annual average).

- **Consumer Expenditure Survey IDs:** `CXU` + item + group + column + `M`, e.g.
  `CXUFOODAWAYLB0223M` (restaurants, income $200k+). `LB01` quintiles, `LB02` income ranges,
  `LB11` regions; column `01` is everyone. Annual, national and regional only. Range codes are
  not in order (`18, 19, 07, 08, 09, 20-23`) and items get retired, so check for the latest year.
- **Overlaying age and income:** use ACS table B19037 (households by both at once) instead of
  multiplying separate shares. It goes down to block group.
- **Connecticut block groups:** GEOIDs changed county codes after 2020. Match on state + tract +
  block group there.
- **No API key at hand?** The same ACS tables are bulk files on `www2.census.gov`, useful for
  checking results.
- For data released once a year, bundle a snapshot plus a refresh script instead of
  spending every user's keyless quota.

### FRED (`api.stlouisfed.org/fred`)
- Key required; no browser CORS. Missing values are `"."`.
- Predictable state series: `{ST}UR`, `{ST}PCPI`, `{ST}STHPI`, `{ST}BPPRIVSA`,
  `{ST}POP`, `MEHOINUS{ST}A646N`. County per capita income: `PCPI{FIPS5}`.
- Let users type any series ID; it's the cheapest way to add breadth.

### BEA (`apps.bea.gov/api/data`)
- Key (`UserID`) required. `datasetname=Regional`, `TableName` `SAINC1`/`CAINC1`
  (lines 1 income, 2 population, 3 per capita), `SAGDP1`/`CAGDP1` for GDP.
- `GeoFips`: `00000` US, `06000` a state, `06037` a county, or `COUNTY` for all counties.
- `DataValue` is a string with commas; footnote codes appear as `(D)`, `(NA)`.
- Errors arrive inside a 200 response under `BEAAPI.Results.Error`. Check for them.

---

## 5. Descriptive dashboard design rules

- **Every number needs a benchmark.** A county figure means little without its state and
  the nation next to it. Show the delta (`+4.2 pts`, `+12%`).
- **Color follows the entity, not the rank:** area = blue, state = orange, US = teal,
  everywhere. Validate the palette for color-blind safety in light and dark mode.
- **One y-axis per chart.** Two measures with different units get two charts.
- **Sequential single-hue color for maps**, light to dark. No rainbows.
- **Every chart has a table and a CSV button.** Planning work ends in a spreadsheet.
- **Say what the numbers are:** source, vintage and caveats (margins of error,
  suppression, ZCTA vs ZIP) on the page, not only in the README.
- **Market sizing stays descriptive** when it is plain arithmetic on published shares,
  with its assumptions written beside it.

---

## 6. Working with an AI agent in a sandbox

- Cloud sandboxes often block outbound hosts. Allow-list exactly the API hosts you need
  instead of opening all network access.
- Never paste API keys into chat. Put them in `.env` locally, or in the environment's
  secret store.
- If the agent cannot reach a data source, have it build and unit-test against documented
  response shapes, then verify live on your machine.
- Ask the agent for a progress checklist and for the exact commands it ran, so the
  result can be reproduced.

---

## 7. Checklists

**Adding a new data source**
- [ ] Probe one live request; save the raw shape in a test fixture.
- [ ] Connector in `app/sources/` returning small, chart-ready dicts.
- [ ] Missing-key and empty-result paths return clear messages.
- [ ] Route in `app/main.py`, cached through `get_json()`.
- [ ] View or panel; table plus CSV.
- [ ] Source, vintage and caveats in the UI, README and bibliography.
- [ ] Test with mocked responses.

**Before calling it done**
- [ ] `pytest` and `ruff` pass.
- [ ] Each tab checked in the running app with live data, light and dark.
- [ ] Screenshots refreshed.
- [ ] `.env` not committed; `.env.example` up to date.

---

## 8. Lesson: test on the Python your users actually have

macOS ships Python 3.9 as `python3`. FastAPI evaluates route type hints at runtime, so
`str | None` in a route signature crashes on 3.9 even with `from __future__ import
annotations`. Use `Optional[str]` in anything FastAPI or Pydantic inspects, avoid
`zip(strict=...)`, set ruff's `target-version` to the oldest Python you support, and run
CI on a matrix that includes it.
