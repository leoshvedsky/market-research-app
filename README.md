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
| How many households fit my target customer? What is the spend pool? | **Customers** |
| How big is my addressable market in each county or state for a given customer profile, and what kinds of neighborhood do those households live in? | **Profiles** |
| What do US households spend, by category, and which incomes spend it? | **Spending** |
| How many competitors are already here? How big are they? Is the market saturated? | **Competition** |
| Which counties or states have the most of my customers, or the fewest competitors per resident? | **Map & rankings** |
| Is the local economy growing? Unemployment, labor force, income, GDP, house prices, permits | **Trends** |
| Which kinds of household spending grew or shrank over 20 years? | **Trends** (yearly change, total growth, CAGR) |
| How do consumers feel, and what are they searching for? | **Trends** (sentiment, search interest) |
| Which of my candidate locations looks best on paper? | **Compare** |
| What exactly does a category such as "Apparel and services" or "NAICS 448320" cover? | **Glossary** |

Everything is **descriptive**: the dashboard reports published statistics and simple
arithmetic on them. Forecasting (predictive) and recommendations (prescriptive) are out
of scope for this version.

## Features

- **Geographies:** United States, any state, any county, any ZIP code (ZCTA).
- **Benchmarks everywhere:** a county is shown next to its state and the nation; a ZIP next to the nation.
- **One set of filters for the whole app:** the bar under the tabs holds the customer (householder age and income) and the places. It opens in full on Profiles, and “Change filters” opens it on any other tab. Each tab says which of its figures follow the filters, because some sources are national only or are not split by age and income.
- **Customer sizing:** enter spend per household and get matching households, a spend pool and matching households per competitor for the filters in use.
- **Addressable market by customer profile:** a free, PRIZM-style view. Pick a profile (householder age and income) and see addressable households, share of the state or US market, concentration and households per competitor for every county or state, the neighborhood groups they live in, and which premium or everyday goods such households buy more of nationally.
- **Household spending:** published US and regional averages for 24 categories, who spends it by income range, and US retail sales by type of store.
- **Sentiment and search interest:** national consumer sentiment, expected inflation and saving rate, plus a Google Trends shortcut for your area that charts the CSV you download.
- **Opens on direct-to-consumer luggage.** No statistics agency has that category, so each tab uses the closest match: luggage stores (NAICS 448320) for competitors, household luggage spending (BLS), consumer spending on luggage (BEA, through FRED), online sellers for retail sales, and luggage search terms. Everything else stays selectable. To change it, edit `DEFAULT_NAICS` in `web/js/industry.js`.
- **Type-of-business filter:** drill down from sector to subsector, industry group, industry and specific business type (all ~1,900 NAICS codes), or search by name. Shared by the Customers, Profiles, Competition and Map tabs.
- **Competition by industry:** a breakdown of every sub-category present in the area (click to drill in), with presets for common small businesses. Establishments, employees, average pay, establishments per 10,000 residents, size classes, plus businesses with no employees (Nonemployer Statistics).
- **Maps and rankings:** 21 demographic metrics, competitor density or BEA per capita income, across all states or all counties in one or more states. Sortable tables.
- **Spending over time (Trends):** 20 years of US household spending in each BLS category, with yearly change, total growth and compound annual growth rate (CAGR): as spent, after overall inflation, and after the category's own price change. National averages only.
- **Trends:** BLS monthly unemployment and labor force; BEA personal income, per capita income, population and GDP; FRED series with presets plus any series ID you type.
- **Choose places by fit:** in the filters, tick states and then counties inside each one. Both lists show the share and number of households that match your ages and incomes, and re-rank when those change. ZIP codes can be added too. Nothing ticked means the whole United States.
- **Several places at once:** up to 50. Profiles and Customers add them up without counting overlaps twice; Map & rankings covers the counties of every selected state and marks your places; Competition lists them with a total; Overview, Spending and Trends show the one highlighted in the bar. The filters are kept in the page address, so a view can be bookmarked.
- **Compare:** every selected market side by side.
- **Glossary:** official definitions of every category in the app: BLS spending lines and job terms, the CPI price index behind each spending line, Census measures, all 2,196 NAICS 2017 industries, and FRED's own notes for each series. Search it, or press "Definition" next to a category on the other tabs.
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
| Census Bureau | Overview, Customers, Profiles, Competition, Map, Compare | **Yes** | api.census.gov/data/key_signup.html |
| BLS | Unemployment trends | No, a key raises the daily limit | data.bls.gov/registrationEngine |
| FRED | FRED series and sentiment on Trends, retail sales on Spending, series notes in the Glossary | Yes, for those panels | fred.stlouisfed.org/docs/api/api_key.html |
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
    spending.py      BLS household spending by category and income
    profiles.py      customer profile overlay and neighborhood groups
    glossary.py      definitions: BLS and Census terms, NAICS, FRED notes
  data/glossary.json BLS and Census definitions, quoted from the agencies
  data/naics.json    2017 NAICS Manual descriptions (rebuild: scripts/update_naics.py)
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
- **Luggage stand-ins.** NAICS 448320 counts stores with staff, not online-only brands, and about 74
  counties have a published count. NAICS 454110 counts all online sellers with no product split.
  BLS luggage spending comes from few households a year, so the app shows a 3-year average;
  read differences between income ranges as rough. BEA luggage spending covers every seller but
  includes "similar personal items", and at $51B (2025) it is far above the roughly $4B the BLS
  survey implies for luggage alone.
- **Customer profiles** count households from ACS table B19037, which publishes age of householder
  and income together. An addressable household fits the profile; it is not a forecast of buyers.
  The ACS $60,000-74,999 range straddles a BLS boundary and is split two thirds / one third.
  The goods chart uses national spending by income, not county spending. "Premium" goods are categories
  that grow faster than total spending across income ranges (elasticity above 1.1); "everyday"
  goods grow slower (below 0.9). This cannot show brand choice, or premium versus budget
  versions of the same product.
- **Neighborhood groups** come from the US Geodemographic Classification, built on 2016-2020 ACS
  data. Its repository states no license for the data file, so this repo does not include it; the
  app downloads it from the authors on first use. Ask the authors before redistributing it or
  using it commercially. About 1% of current block groups have no match and show as
  "Not classified".
- **Household spending is national and regional.** BLS publishes no county or ZIP figures, and
  the app does not estimate them. Use Profiles to size the market inside an area.
- **Consumer Expenditure data is bundled** and comes out once a year. After a release run
  `python scripts/update_cex.py` (add `--history` to refresh only the yearly figures behind the
  20-year graph). CAGR uses only the first and last year. "After overall inflation" uses the all-items CPI-U; "after own price
  change" uses the CPI index closest to each category (see below). BLS has no luggage or pet figures before 2010, so those two
  cover 13 and 15 years. Luggage is a small, noisy line; read its growth as rough.
- **Price index for each category.** BLS matches single spending items to CPI items, not whole categories, so the choice
  of index is this app's (`PRICE_INDEX` in `app/sources/spending.py`). Each is marked "Close match", "Broader index",
  "Partial match" or "No CPI index", with the reason. Luggage uses "Miscellaneous personal goods" (SEGE), which also covers
  stationery and infants' equipment, because BLS publishes no index for luggage alone. All indexes are national. BLS has no
  October 2025 CPI, so 2025 averages 11 months.
- **Consumer sentiment and retail sales are national.** There is no free county version.
- **Google Trends** has no open API (the official one is a limited alpha) and refuses embedded
  charts to browsers without its cookies. The app opens the search on Google Trends for the
  selected state and charts the CSV you download. The file is read in the browser only.
- **Yelp is not included:** its free access is a 30-day evaluation trial, and its terms do not
  allow commercial analysis of the data.
- **Glossary text** is quoted from the agencies and marked with where it sits in the source; "In this app" lines are
  this app's own remarks. BLS and Census terms are stored in `app/data/glossary.json` and were copied on 2026-12-30, so
  check them after a new release. FRED notes are fetched live and need the FRED key.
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
- U.S. Bureau of Labor Statistics. "Glossary," Consumer Expenditure Surveys. https://www.bls.gov/cex/csxgloss.htm
- U.S. Bureau of Labor Statistics. "Glossary." https://www.bls.gov/bls/glossary.htm
- U.S. Census Bureau. "American Community Survey and Puerto Rico Community Survey: 2024 Subject Definitions." https://www2.census.gov/programs-surveys/acs/tech_docs/subject_definitions/2024_ACSSubjectDefinitions.pdf
- U.S. Census Bureau. "County Business Patterns (CBP) Glossary." https://www.census.gov/programs-surveys/cbp/about/glossary.html
- U.S. Census Bureau. "Nonemployer Statistics (NES) Glossary." https://www.census.gov/programs-surveys/nonemployer-statistics/about/glossary.html
- U.S. Office of Management and Budget. "North American Industry Classification System: United States, 2017." https://www2.census.gov/library/reference/naics/publications/2017-NAICS-Manual.pdf
- U.S. Bureau of Labor Statistics. "Consumer Expenditures 2025" (news release, October 29, 2026). https://www.bls.gov/news.release/archives/cesan_10292026.htm
- Singleton, A. et al. US Geodemographic Classification: paper in *EPJ Data Science* (2024), https://epjdatascience.springeropen.com/articles/10.1140/epjds/s13688-024-00466-1; data, https://github.com/alexsingleton/US_Geodemographic
- U.S. Census Bureau. "B19037: Age of Householder by Household Income." https://api.census.gov/data/2024/acs/acs5/groups/B19037.html
- U.S. Bureau of Economic Analysis. "Personal consumption expenditures: Luggage and similar personal items" (DLUGRC1A027NBEA). https://fred.stlouisfed.org/series/DLUGRC1A027NBEA
- U.S. Census Bureau. "Retail Sales: Electronic Shopping and Mail-Order Houses" (MRTSSM4541USS). https://fred.stlouisfed.org/series/MRTSSM4541USS
- U.S. Bureau of Labor Statistics. "CE UCC to CPI ELI Concordance" (item 430130, luggage). https://www.bls.gov/cpi/additional-resources/ce-cpi-concordance.htm
- University of Michigan. "Surveys of Consumers." https://www.sca.isr.umich.edu/
- Federal Reserve Bank of St. Louis. "Advance Monthly Sales for Retail and Food Services" (release 9). https://alfred.stlouisfed.org/release?rid=9
- Google. "Export, embed, and cite Trends data." https://support.google.com/trends/answer/4365538
- Google. "Google Trends API (alpha)." https://developers.google.com/search/apis/trends
- Yelp. "Places API FAQ." https://docs.developer.yelp.com/docs/places-faq
- Federal Reserve Bank of St. Louis. "FRED API." https://fred.stlouisfed.org/docs/api/fred/
- Plotly. "plotly.js" and "geojson-counties-fips.json" (plotly/datasets). https://github.com/plotly/plotly.js, https://github.com/plotly/datasets
- pywebview. https://pywebview.flowrl.com/
