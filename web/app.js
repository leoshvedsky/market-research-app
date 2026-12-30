// Entry point: app-wide filters, tab routing, URL-hash state.
import { api, h, store, errorBox } from "./js/util.js";
import overview from "./js/views/overview.js";
import customers from "./js/views/customers.js";
import spending from "./js/views/spending.js";
import profiles from "./js/views/profiles.js";
import competition from "./js/views/competition.js";
import mapView from "./js/views/map.js";
import trends from "./js/views/trends.js";
import compare from "./js/views/compare.js";
import glossary from "./js/views/glossary.js";
import about from "./js/views/about.js";
import { DEFAULT_NAICS, renderIndustryBar } from "./js/industry.js";
import { cleanProfile, createFilters } from "./js/filters.js";
import { MAX_MARKETS, isMarket, isZip, keyOf, marketLabel, marketParams } from "./js/markets.js";

const VIEWS = { overview, customers, profiles, spending, competition, map: mapView, trends, compare, glossary, about };
const USES_INDUSTRY = new Set(["customers", "profiles", "competition", "map"]);
const ONE_PLACE = new Set(["overview", "spending", "competition", "trends"]); // tabs that show the highlighted place
const NO_FILTERS = new Set(["glossary", "about"]);
// What the filters do on each tab. Said out loud, because some sources cannot follow them.
const APPLIES = {
  overview: "Matching households use your ages and incomes. Every other figure describes everyone who lives in the place.",
  customers: "Uses all your filters: every place, age and income range.",
  profiles: "Uses all your filters: every place, age and income range.",
  spending: "National figures. Your income ranges set one column in the table, and the place sets which region is shown. No free source has spending by county or state.",
  competition: "Business counts follow your places. Ages and incomes change only the figures for matching households.",
  map: "Covers your states, with your places marked in the rankings. Ages and incomes change only the “Matching households” measure.",
  trends: "Unemployment, income and GDP follow the place, and search interest follows its state. Household spending and sentiment are US figures. Ages and incomes change nothing here, because none of these series is split that way.",
  compare: "Your places side by side. Ages and incomes change only the two “matching” rows.",
};
const $ = (id) => document.getElementById(id);

const state = {
  focus: "06037", markets: [], profile: null, tab: "overview", naics: DEFAULT_NAICS, term: "",
  status: null, states: [], catalog: null,
};
let filters;

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (VIEWS[p.get("tab")]) state.tab = p.get("tab");
  if (p.get("naics")) state.naics = p.get("naics");
  state.term = p.get("term") || "";
  const one = keyOf({ level: p.get("level"), state: p.get("state"), county: p.get("county"), zip: p.get("zip") });
  if (p.get("level") && isMarket(one)) state.focus = one;
  const listed = (p.get("markets") || "").split(",").filter(isMarket).slice(0, MAX_MARKETS);
  state.markets = listed.length ? listed : p.get("level") ? [state.focus] : savedMarkets();
  if (!state.markets.includes(state.focus)) state.focus = state.markets[0];
  const split = (k) => (p.get(k) || "").split(",");
  state.profile = cleanProfile(state.catalog, { ages: split("ages"), incomes: split("incomes") })
    || cleanProfile(state.catalog, store.get("profile", null)) || cleanProfile(state.catalog, state.catalog.segments[0]);
}

/** Last selection on this computer, or areas saved by the older Compare list. */
function savedMarkets() {
  const saved = store.get("markets", null) || store.get("compare", []).map(keyOf);
  const keys = saved.filter(isMarket).slice(0, MAX_MARKETS);
  return keys.length ? keys : [state.focus];
}

function writeHash() {
  const p = new URLSearchParams({ tab: state.tab, ...marketParams(state.focus) });
  if (state.naics) p.set("naics", state.naics);
  if (state.markets.length > 1) p.set("markets", state.markets.join(","));
  p.set("ages", state.profile.ages.join(",")); p.set("incomes", state.profile.incomes.join(","));
  if (state.tab === "glossary" && state.term) p.set("term", state.term);
  history.replaceState(null, "", "#" + p.toString());
}

function renderKeyNotice() {
  const k = state.status?.keys || {};
  const missing = [];
  if (!k.census) missing.push("CENSUS_API_KEY (required for demographics and business data)");
  if (!k.fred) missing.push("FRED_API_KEY (optional, Trends and Spending tabs)");
  if (!k.bea) missing.push("BEA_API_KEY (optional, Trends tab)");
  $("key-notice").replaceChildren(missing.length
    ? h("div", { class: "notice small" }, h("strong", {}, "API keys not set: "), missing.join("; "),
        ". Add them to the .env file and restart. See Sources & settings.")
    : "");
}

let headTurn = 0;
async function renderHeading() {
  const mine = ++headTurn, { tab, markets, focus } = state;
  const many = markets.length > 1, one = ONE_PLACE.has(tab);
  const place = many && !one ? `${markets.length} places` : await marketLabel(focus, state.states);
  if (mine !== headTurn) return;
  const plain = { glossary: ["Glossary", "What each category covers, in the agencies' own words"], about: ["Sources & settings", ""] }[tab];
  $("area-name").textContent = plain ? plain[0] : place;
  $("area-sub").textContent = plain ? plain[1] : many ? (one ? `1 of ${markets.length} places. Click another in the filters to switch.` : "Selected places together")
    : focus === "us" ? "Nation" : isZip(focus) ? "ZIP Code Tabulation Area" : focus.length === 2 ? "State" : "County";
  $("applies").textContent = APPLIES[tab] || "";
}

/** Everything around the tab: address, filters, heading and type of business. */
function renderFrame() {
  writeHash();
  document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === state.tab)));
  $("filters").classList.toggle("hidden", NO_FILTERS.has(state.tab));
  filters.sync({ oneAtATime: ONE_PLACE.has(state.tab) });
  renderHeading();
  const bar = $("industry-bar");
  bar.classList.toggle("hidden", !USES_INDUSTRY.has(state.tab));
  if (USES_INDUSTRY.has(state.tab)) {
    renderIndustryBar(bar, state.naics, (code) => { state.naics = code; render(); });
  }
}

let shown = null, pending = null;
async function render() {
  clearTimeout(pending);
  if (shown !== state.tab) filters.setOpen(state.tab === "profiles"); // the full filters are always in view on Profiles
  renderFrame();
  // Each tab draws in its own pane, so a slow answer for a tab you already left cannot land on this one.
  const view = h("div"), holder = $("view");
  holder.style.minHeight = shown === state.tab ? `${holder.offsetHeight}px` : ""; // keep the scroll position while redrawing
  shown = state.tab;
  holder.replaceChildren(view);
  try {
    await VIEWS[state.tab](view, { state, params: marketParams(state.focus), markets: state.markets, profile: state.profile,
      rerender: render, setTerm: (term) => { state.term = term; writeHash(); } });
  } catch (e) {
    view.replaceChildren(errorBox(e));
  }
  if (view.isConnected) holder.style.minHeight = "";
}

/** A filter changed: show it at once, then redraw the tab after a pause between clicks. */
function filtersChanged() {
  store.set("markets", state.markets);
  store.set("profile", state.profile);
  renderFrame();
  clearTimeout(pending);
  pending = setTimeout(render, 400);
}

function setMarkets(keys) {
  state.markets = [...new Set(keys)].filter(isMarket).slice(0, MAX_MARKETS);
  if (!state.markets.includes(state.focus)) state.focus = state.markets[0];
  filtersChanged();
}

async function init() {
  [state.status, state.states, state.catalog] = await Promise.all([api("/api/status"), api("/api/states"), api("/api/profiles/catalog")]);
  readHash();
  renderKeyNotice();
  filters = createFilters($("filters"), { state, catalog: state.catalog, onMarkets: setMarkets,
    onProfile: (profile) => { state.profile = profile; filtersChanged(); },
    onFocus: (key) => { state.focus = key; render(); } });
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => { state.tab = t.dataset.tab; render(); }));
  $("theme").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("theme", document.documentElement.dataset.theme); } catch {}
    render();
  });
  window.addEventListener("hashchange", () => { readHash(); render(); });
  render();
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
init().catch((e) => $("view").replaceChildren(errorBox(e)));
