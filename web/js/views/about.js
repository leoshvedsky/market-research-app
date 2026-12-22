// Sources & settings: data provenance, vintages, key status and cache control.
import { api, clearMemo, h } from "../util.js";

const SOURCES = [
  ["American Community Survey 5-year Data Profiles", "U.S. Census Bureau",
    "Demographics, income, education, housing and commuting for states, counties and ZIP Code Tabulation Areas.",
    "https://www.census.gov/data/developers/data-sets/acs-5year.html"],
  ["County Business Patterns / ZIP Code Business Patterns", "U.S. Census Bureau",
    "Establishments, employment and payroll by NAICS industry and employee-size class.",
    "https://www.census.gov/programs-surveys/cbp.html"],
  ["Nonemployer Statistics", "U.S. Census Bureau",
    "Businesses with no paid employees, and their receipts, by industry for states and counties.",
    "https://www.census.gov/programs-surveys/nonemployer-statistics.html"],
  ["Local Area Unemployment Statistics", "U.S. Bureau of Labor Statistics",
    "Monthly unemployment rate, labor force and employment for states and counties.",
    "https://www.bls.gov/lau/"],
  ["Regional Economic Accounts", "U.S. Bureau of Economic Analysis",
    "Personal income, per capita income, population and GDP for states and counties.",
    "https://apps.bea.gov/regional/"],
  ["Consumer Expenditure Surveys", "U.S. Bureau of Labor Statistics",
    "Average annual spending per household by category, income range and region. National and regional only; the Spending tab combines it with local household incomes.",
    "https://www.bls.gov/cex/"],
  ["US Geodemographic Classification", "A. Singleton and co-authors, University of Liverpool",
    "Neighborhood groups for the Profiles tab, built from 2016-2020 ACS data. An open alternative to PRIZM. Downloaded from the authors on first use.",
    "https://github.com/alexsingleton/US_Geodemographic"],
  ["Surveys of Consumers", "University of Michigan, via FRED",
    "Monthly national consumer sentiment index and expected inflation.",
    "https://www.sca.isr.umich.edu/"],
  ["Google Trends", "Google",
    "Relative search interest, shown as Google's own embedded charts. Loads only when you press Show; your search terms then go to Google.",
    "https://trends.google.com/trends/"],
  ["FRED", "Federal Reserve Bank of St. Louis",
    "Aggregated state and national series: house prices, permits, retail sales, consumer sentiment and more.",
    "https://fred.stlouisfed.org/"],
];

const KEY_LINKS = {
  census: ["Census", "https://api.census.gov/data/key_signup.html", "required"],
  bls: ["BLS", "https://data.bls.gov/registrationEngine/", "optional"],
  fred: ["FRED", "https://fred.stlouisfed.org/docs/api/api_key.html", "optional"],
  bea: ["BEA", "https://apps.bea.gov/API/signup/", "optional"],
};

export default async function about(view) {
  const status = await api("/api/status");
  const v = status.vintages;
  view.append(h("div", { class: "grid cols-2" },
    h("div", { class: "card" }, h("h3", {}, "Data sources"),
      h("dl", { class: "sources" }, SOURCES.map(([name, agency, what, url]) => [
        h("dt", {}, h("a", { href: url, target: "_blank", rel: "noopener" }, name)),
        h("dd", {}, `${agency}. ${what}`)])),
      h("p", { class: "muted small" }, `Vintages in use: ACS 5-year ${v.acs5 - 4}-${v.acs5}, CBP ${v.cbp}, Nonemployer ${v.nes}. Change them with ACS_YEAR, CBP_YEAR and NES_YEAR in .env.`)),
    h("div", { class: "card" }, h("h3", {}, "API keys"),
      h("p", { class: "muted small" }, "Keys live in the .env file next to the app and never leave your computer except in requests to the agency that issued them."),
      h("table", {}, h("tbody", {}, Object.entries(KEY_LINKS).map(([k, [name, url, need]]) => h("tr", {},
        h("td", {}, h("a", { href: url, target: "_blank", rel: "noopener" }, `${name} key`), h("span", { class: "muted small" }, ` (${need})`)),
        h("td", {}, h("span", { class: `pill ${status.keys[k] ? "ok" : "off"}` }, status.keys[k] ? "set" : "not set")))))),
      h("h3", { style: "margin-top:20px" }, "Cache"),
      h("p", { class: "muted small" }, `${status.cache.entries} cached responses. Agencies update yearly or monthly, so cached answers stay valid for weeks.`),
      h("button", { onclick: async (e) => {
        const r = await fetch("/api/cache/clear", { method: "POST" }).then((x) => x.json());
        clearMemo(); e.target.textContent = `Cleared ${r.cleared}`;
      } }, "Clear cache"))));
}
