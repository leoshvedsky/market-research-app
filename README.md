# Market Research Dashboard

A free, local-first market and customer research tool for small businesses. It pulls
public data from the U.S. Census Bureau, the Bureau of Labor Statistics, the Bureau of
Economic Analysis and FRED, and turns it into a descriptive dashboard you can use to
answer planning questions about a state, county or ZIP code.

It runs in any web browser and as a desktop window, on macOS, Windows and Linux.

> Built as a vibe-coding project: specified in plain English, built with an AI coding
> agent, verified against the live APIs. See [How this was built](#how-this-was-built)
> and [SKILLS.md](SKILLS.md) for the reusable lessons.

![Overview tab](docs/screenshots/overview.png)

## What it answers

| Question | Where |
|---|---|
| Who lives here? Age, income, education, housing, ethnicity, commuting | **Overview** |
| How does this county compare with its state and the US? | **Overview**, every tile and chart |
| How many people or households fit my target customer? What is the spend pool? | **Customers** |
| How big is my addressable market in each county or state for a given customer profile, and what kinds of neighborhood do those households live in? | **Profiles** |
| What do households here spend, by category, and which incomes spend it? | **Spending** |
| How many competitors are already here? How big are they? Is the market saturated? | **Competition** |
| Which counties or states have the most of my customers, or the fewest competitors per resident? | **Map & rankings** |
| Is the local economy growing? Unemployment, labor force, income, GDP, house prices, permits | **Trends** |
| How do consumers feel, and what are they searching for? | **Trends** (sentiment, search interest) |
| Which of my candidate locations looks best on paper? | **Compare** |

Everything is **descriptive**: the dashboard reports published statistics and simple
arithmetic on them. Forecasting (predictive) and recommendations (prescriptive) are out
of scope for this version.

## Features

- **Geographies:** United States, any state, any county, any ZIP code (ZCTA).
- **Benchmarks everywhere:** a county is shown next to its state and the nation; a ZIP next to the nation.
- **Customer sizing:** pick age bands and income bands, enter spend per household, and get target residents, target households, a spend pool and households per competitor.
- **Addressable market by customer profile:** a free, PRIZM-style view. Pick a profile (householder age and income) and see addressable households, share of the state or US market, concentration and households per competitor for every county or state, the neighborhood groups they live in, and which premium or everyday goods such households buy more of nationally.
- **Household spending:** estimated spend per household and area total for 24 categories, an index against the US, who spends it by income range, and US retail sales by type of store.
- **Sentiment and search interest:** national consumer sentiment, expected inflation and saving rate, plus Google Trends charts for up to five search terms by state.
- **Type-of-business filter:** drill down from sector to subsector, industry group, industry and specific business type (all ~1,900 NAICS codes), or search by name. Shared by the Customers, Competition and Map tabs.
- **Competition by industry:** a breakdown of every sub-category present in the area (click to drill in), with presets for common small businesses. Establishments, employees, average pay, establishments per 10,000 residents, size classes, plus businesses with no employees (Nonemployer Statistics).
- **Maps and rankings:** 21 demographic metrics, competitor density or BEA per capita income, across all states or all counties in a state. Sortable tables.
- **Trends:** BLS monthly unemployment and labor force; BEA personal income, per capita income, population and GDP; FRED series with presets plus any series ID you type.
- **Compare:** save up to eight areas and see them side by side.
- **CSV export** on every table, **light and dark themes**, shareable URLs (the area and tab live in the address bar).
- **Fast and quota-friendly:** every agency response is cached on disk for 30 days (configurable).
- **Keys stay private:** keys live in a git-ignored `.env` file and are used only by the local server.

## Quick start

Requires Python 3.9 or newer (the version that ships with recent macOS works).

```bash
git clone https://github.com/leoshvedsky/market-research-app.git
cd market-research-app
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # Windows: copy .env.example .env
```

Open `.env` in a text editor and paste your Census key after `CENSUS_API_KEY=`.
Then start it:

```bash
python run.py        # opens http://127.0.0.1:8765 in your browser
```

### Desktop app

```bash
pip install -r requirements-desktop.txt
python desktop.py    # opens the dashboard in its own window
```

You can also install it from the browser: in Chrome or Edge, open the dashboard and
choose **Install Market Research Dashboard** from the address bar. The local server
must be running.

With `make`: `make install`, then `make run` or `make desktop-install && make desktop`.

## API keys

| Agency | Needed for | Required? | Sign up |
|---|---|---|---|
| Census Bureau | Overview, Customers, Profiles, Spending, Competition, Map, Compare | **Yes** | api.census.gov/data/key_signup.html |
| BLS | Unemployment trends | No, a key raises the daily limit | data.bls.gov/registrationEngine |
| FRED | FRED series and sentiment on Trends, retail sales on Spending | Yes, for those panels | fred.stlouisfed.org/docs/api/api_key.html |
| BEA | Income and GDP history, BEA map | Yes, for those panels | apps.bea.gov/API/signup |

All four are free. Put them in `.env` (see `.env.example`), never in code. `.env` is
listed in `.gitignore`. The app shows which keys are set under **Sources & settings**.

## How it works

```mermaid
flowchart LR
  UI["Browser or desktop window<br/>(HTML + JS modules + Plotly)"] -->|/api/*| API["FastAPI server<br/>app/main.py"]
  API --> C[(SQLite cache<br/>.cache/)]
  API --> CEN["Census Data API<br/>ACS, CBP, NES"]
  API --> BLS["BLS API<br/>LAUS"]
  API --> BEA["BEA API<br/>Regional"]
  API --> FRED["FRED API"]
```

- **`app/`**: a thin Python API over the agencies. It validates input, adds keys, caches
  responses (with keys stripped from cache keys), and reshapes the data into small JSON
  objects the UI can chart directly.
- **`web/`**: a no-build front end. Plain ES modules, one CSS file with light and dark
  design tokens, and Plotly for charts and maps. Plotly and the county shapes are
  downloaded once and served from the local cache, so the app keeps working offline
  for anything already cached.
- **`desktop.py`**: starts the same server on a free port and opens it in a native
  window with pywebview.

```
app/
  main.py            routes
  config.py          .env settings and data vintages
  cache.py           SQLite response cache
  http.py            shared HTTP client and error handling
  geo.py             state FIPS table, Area model
  sources/
    census.py        ACS profile, CBP, Nonemployer, NAICS list
    bls.py           LAUS unemployment
    bea.py           Regional income and GDP
    fred.py          FRED series, presets and retail sales
    spending.py      household spending estimates
    profiles.py      customer profile overlay and neighborhood groups
  data/cex.json      BLS Consumer Expenditure snapshot (rebuild: scripts/update_cex.py)
web/
  index.html, styles.css, app.js
  js/util.js, js/charts.js, js/views/*.js
tests/               offline tests with mocked APIs
```

## Data notes and limits

- **ACS 5-year** figures are survey estimates pooled over five years. Small counties and
  ZIP codes have wide margins of error. Treat them as ranges.
- **ZIP codes** are Census ZIP Code Tabulation Areas (ZCTAs), which approximate postal ZIPs.
  BLS, BEA and FRED do not publish ZIP-level data, so Trends needs a county or state.
- **County Business Patterns** counts only establishments with paid employees and
  suppresses some small counts. Nonemployer Statistics fills in sole proprietors at the
  county and state level.
- **Household spending is an estimate.** BLS publishes the Consumer Expenditure Survey for the
  nation and regions, not counties or ZIPs. The app multiplies national average spending in
  each of nine income ranges by the local households in that range (ACS table B19001). It
  captures local income only, not local prices, ages or tastes. The ACS $60,000-74,999 range
  straddles a BLS boundary and is split two thirds / one third.
- **Customer profiles** count households from ACS table B19037, which publishes age of householder
  and income together. An addressable household fits the profile; it is not a forecast of buyers.
  The goods chart uses national spending by income, not county spending. "Premium" goods are categories
  that grow faster than total spending across income ranges (elasticity above 1.1); "everyday"
  goods grow slower (below 0.9). This cannot show brand choice, or premium versus budget
  versions of the same product.
- **Neighborhood groups** come from the US Geodemographic Classification, built on 2016-2020 ACS
  data. Its repository states no license for the data file, so this repo does not include it; the
  app downloads it from the authors on first use. Ask the authors before redistributing it or
  using it commercially. About 1% of current block groups have no match and show as
  "Not classified".
- **Consumer Expenditure data is bundled** and comes out once a year. After a release run
  `python scripts/update_cex.py`.
- **Consumer sentiment and retail sales are national.** There is no free county version.
- **Google Trends** has no open API (the official one is a limited alpha), so the app shows
  Google's own embedded charts. They load only when you press Show, and your search terms go to
  Google at that point. State level is the finest geography offered here.
- **Yelp is not included:** its free access is a 30-day evaluation trial, and its terms do not
  allow commercial analysis of the data.
- **Industry codes:** CBP uses NAICS 2017, Nonemployer Statistics uses NAICS 2022. Most
  2-4 digit codes are identical.
- **Connecticut** replaced its counties with planning regions in 2022. County maps for
  Connecticut may show no shapes, because the bundled county outlines predate the change.
- **Vintages** are set in `.env` (`ACS_YEAR`, `CBP_YEAR`, `NES_YEAR`). When the agencies
  release a new year, bump the number and clear the cache under **Sources & settings**.

## Development

```bash
pip install -r requirements-dev.txt
pytest -q          # offline tests, upstream APIs are mocked
ruff check .
```

Continuous integration runs both on every push (`.github/workflows/ci.yml`).

## How this was built

This repository is a showcase of building a practical tool with an AI coding agent.
The workflow:

1. **Goal in plain English.** "Customer and market research for my small business,
   breakdowns by region, descriptive only, works in a browser and on desktop, using the
   free sources the SBA lists for market research."
2. **Data inventory before code.** The agent read the APIs' own metadata (variables,
   geographies, code lists) to choose exact variables, rather than guessing.
3. **Probe, then build.** Each endpoint was called live before writing the connector,
   which caught details like the Census API now requiring a key and the exact length of
   BLS series IDs.
4. **Vertical slices.** Each connector shipped with its route, its view and a test.
5. **Verify in the real app.** Tests mock the APIs; the running app was checked against
   live data and screenshotted.
6. **Write down the lessons.** [SKILLS.md](SKILLS.md) captures what to reuse next time.

## Roadmap

- Predictive: trend projections for population, income and competitor counts.
- Prescriptive: location scoring with user-set weights.
- More sources: BLS QCEW wages by industry, OpenStreetMap competitor locations, Census Business Formation Statistics.
- Saved projects and PDF report export.

## License

MIT. See [LICENSE](LICENSE). Data is public domain from U.S. federal agencies; FRED
series carry the terms of their original sources.

## Bibliography

- U.S. Small Business Administration. "Plan your business: Market research." *SBA counseling*. https://www.sba.gov/counseling/plan-your-business/#market-research
- U.S. Census Bureau. "American Community Survey 5-Year Data." Census Data API. https://www.census.gov/data/developers/data-sets/acs-5year.html
- U.S. Census Bureau. "County Business Patterns (CBP)." https://www.census.gov/programs-surveys/cbp.html
- U.S. Census Bureau. "Nonemployer Statistics (NES)." https://www.census.gov/programs-surveys/nonemployer-statistics.html
- U.S. Census Bureau. "Request a Key." https://api.census.gov/data/key_signup.html
- U.S. Bureau of Labor Statistics. "Local Area Unemployment Statistics." https://www.bls.gov/lau/
- U.S. Bureau of Labor Statistics. "BLS Public Data API." https://www.bls.gov/developers/
- U.S. Bureau of Economic Analysis. "BEA Data API." https://apps.bea.gov/api/
- U.S. Bureau of Labor Statistics. "Consumer Expenditure Surveys." https://www.bls.gov/cex/
- U.S. Bureau of Labor Statistics. "Consumer Expenditures 2025" (news release, October 29, 2026). https://www.bls.gov/news.release/archives/cesan_10292026.htm
- Singleton, A. et al. US Geodemographic Classification: paper in *EPJ Data Science* (2024), https://epjdatascience.springeropen.com/articles/10.1140/epjds/s13688-024-00466-1; data, https://github.com/alexsingleton/US_Geodemographic
- U.S. Census Bureau. "B19037: Age of Householder by Household Income." https://api.census.gov/data/2024/acs/acs5/groups/B19037.html
- University of Michigan. "Surveys of Consumers." https://www.sca.isr.umich.edu/
- Federal Reserve Bank of St. Louis. "Advance Monthly Sales for Retail and Food Services" (release 9). https://alfred.stlouisfed.org/release?rid=9
- Google. "Export, embed, and cite Trends data." https://support.google.com/trends/answer/4365538
- Google. "Google Trends API (alpha)." https://developers.google.com/search/apis/trends
- Yelp. "Places API FAQ." https://docs.developer.yelp.com/docs/places-faq
- Federal Reserve Bank of St. Louis. "FRED API." https://fred.stlouisfed.org/docs/api/fred/
- Plotly. "plotly.js" and "geojson-counties-fips.json" (plotly/datasets). https://github.com/plotly/plotly.js, https://github.com/plotly/datasets
- pywebview. https://pywebview.flowrl.com/
