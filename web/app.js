// Entry point: area picker, tab routing, URL-hash state.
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
import { MAX_MARKETS, isMarket, keyOf, marketLabel, marketParams, openPicker } from "./js/markets.js";

const VIEWS = { overview, customers, profiles, spending, competition, map: mapView, trends, compare, glossary, about };
const USES_INDUSTRY = new Set(["customers", "profiles", "competition", "map"]);
const COMBINES = new Set(["customers", "profiles", "map", "compare"]); // tabs that use every selected market
const $ = (id) => document.getElementById(id);

const state = {
  level: "county", state: "06", county: "037", zip: "", tab: "overview",
  naics: DEFAULT_NAICS, markets: [], term: "", status: null, states: [], counties: [],
};

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const k of ["level", "state", "county", "zip", "tab", "naics"]) if (p.get(k)) state[k] = p.get(k);
  state.term = p.get("term") || "";
  const listed = (p.get("markets") || "").split(",").filter(isMarket).slice(0, MAX_MARKETS);
  if (listed.length) state.markets = listed;
  else if (p.get("level")) state.markets = [focus()];
  else state.markets = savedMarkets();
  if (!state.markets.includes(focus())) setFocus(state.markets[0]);
}

/** Last selection on this computer, or areas saved by the older Compare list. */
function savedMarkets() {
  const saved = store.get("markets", null) || store.get("compare", []).map(keyOf);
  const keys = saved.filter(isMarket).slice(0, MAX_MARKETS);
  return keys.length ? keys : [focus()];
}
function writeHash() {
  const p = new URLSearchParams();
  p.set("tab", state.tab); p.set("level", state.level);
  if (state.level === "state" || state.level === "county") p.set("state", state.state);
  if (state.level === "county") p.set("county", state.county);
  if (state.level === "zip") p.set("zip", state.zip);
  if (state.naics) p.set("naics", state.naics);
  if (state.markets.length > 1) p.set("markets", state.markets.join(","));
  if (state.tab === "glossary" && state.term) p.set("term", state.term);
  history.replaceState(null, "", "#" + p.toString());
}

/** Query params that identify the market in focus for any API route. */
export function areaParams(s = state) {
  return marketParams(keyOf(s));
}

function areaLabel() {
  if (state.level === "us") return "United States";
  const st = state.states.find((s) => s.fips === state.state);
  if (state.level === "state") return st?.name || state.state;
  if (state.level === "zip") return `ZIP ${state.zip}`;
  const c = state.counties.find((c) => c.county === state.county);
  return `${c?.name || "County " + state.county}, ${st?.postal || ""}`;
}

const focus = () => keyOf(state);

/** Make one market the focus: tabs that show a single area follow it. */
function setFocus(key) {
  Object.assign(state, marketParams(key));
}

function setMarkets(keys, focusKey) {
  state.markets = [...new Set(keys)].filter(isMarket).slice(0, MAX_MARKETS);
  store.set("markets", state.markets);
  setFocus(state.markets.includes(focusKey) ? focusKey : state.markets[0]);
}

async function syncPicker() {
  $("level").value = state.level; $("state").value = state.state; $("zip").value = state.zip;
  syncPickerVisibility();
  await loadCounties();
}

/** Chips for the selected markets. Click one to bring it into focus. */
let barTurn = 0;
async function renderMarketBar() {
  const mine = ++barTurn;
  const bar = $("market-bar"), many = state.markets.length > 1 && state.tab !== "profiles" && state.tab !== "glossary"; // Profiles lists the selection in its own picker
  bar.classList.toggle("hidden", !many);
  if (!many) { bar.replaceChildren(); return; }
  const labels = await Promise.all(state.markets.map((k) => marketLabel(k, state.states)));
  if (mine !== barTurn) return;
  const show = async (keys, key) => { setMarkets(keys, key); await syncPicker(); render(); };
  bar.replaceChildren(h("strong", {}, `${state.markets.length} markets`), ...state.markets.map((k, i) => h("span", { class: "market-chip" },
    h("button", { type: "button", "aria-pressed": String(k === focus()), title: "Show this market in tabs that cover one at a time", onclick: () => show(state.markets, k) }, labels[i]),
    h("button", { type: "button", class: "market-x", "aria-label": `Remove ${labels[i]}`, onclick: () => show(state.markets.filter((x) => x !== k), focus()) }, "×"))),
    h("button", { type: "button", onclick: () => show([focus()], focus()) }, "Keep only the highlighted one"));
}

/** Fill the county list for the state in focus, or for one being browsed in the dropdown. */
async function loadCounties(fips = state.state) {
  if (!fips) return;
  $("county").replaceChildren(h("option", {}, "Loading counties…"));
  try {
    const counties = await api("/api/counties", { state: fips });
    if ($("state").value !== fips) return; // a newer choice is already loading
    if (fips === state.state) {
      state.counties = counties;
      if (state.level !== "county" && !counties.some((c) => c.county === state.county)) state.county = counties[0]?.county || "";
    }
    $("county").replaceChildren(...counties.map((c) =>
      h("option", { value: c.county, selected: fips === state.state && c.county === state.county }, c.name)));
  } catch (e) {
    if (fips === state.state) state.counties = [];
    $("county").replaceChildren(h("option", { value: "" }, "Counties unavailable"));
  }
}

function syncPickerVisibility() {
  const lvl = $("level").value;
  $("state").classList.toggle("hidden", !(lvl === "state" || lvl === "county"));
  $("county").classList.toggle("hidden", lvl !== "county");
  $("zip").classList.toggle("hidden", lvl !== "zip");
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

function renderHeading() {
  if (state.tab === "glossary") {
    $("area-name").textContent = "Glossary";
    $("area-sub").textContent = "What each category covers, in the agencies' own words";
    return;
  }
  const many = state.markets.length > 1;
  $("area-name").textContent = many && COMBINES.has(state.tab) ? `${state.markets.length} markets` : areaLabel();
  $("area-sub").textContent = many ? (COMBINES.has(state.tab) ? "Selected markets together" : "This tab shows one market at a time. Click another above to switch.") :
    state.level === "zip" ? "ZIP Code Tabulation Area" :
    state.level === "county" ? "County" : state.level === "state" ? "State" : "Nation";
}

/** Change the selection without redrawing the tab: for a tab that updates itself, such as the picker on Profiles. */
async function selectMarkets(keys) {
  setMarkets(keys, focus());
  writeHash();
  renderMarketBar();
  await syncPicker(); // the heading needs the county names of the state in focus
  renderHeading();
}

export async function render() {
  writeHash();
  document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === state.tab)));
  renderMarketBar();
  renderHeading();
  const bar = $("industry-bar");
  bar.classList.toggle("hidden", !USES_INDUSTRY.has(state.tab));
  if (USES_INDUSTRY.has(state.tab)) {
    renderIndustryBar(bar, state.naics, (code) => { state.naics = code; render(); });
  }
  // Each tab draws in its own pane, so a slow answer for a tab you already left cannot land on this one.
  const view = h("div");
  $("view").replaceChildren(view);
  try {
    await VIEWS[state.tab](view, { state, params: areaParams(), label: areaLabel(), markets: state.markets, selectMarkets, rerender: render, setTerm: (term) => { state.term = term; writeHash(); } });
  } catch (e) {
    view.replaceChildren(errorBox(e));
  }
}

async function addMarket(key, existing) {
  if (existing.length >= MAX_MARKETS && !existing.includes(key)) {
    $("area-sub").textContent = `You can select up to ${MAX_MARKETS} markets. Remove one first.`;
    return;
  }
  setMarkets([...existing, key], key);
  await syncPicker();
  render();
}

async function init() {
  const [status, states] = await Promise.all([api("/api/status"), api("/api/states")]);
  state.status = status; state.states = states;
  readHash();
  renderKeyNotice();
  $("state").replaceChildren(...states.map((s) => h("option", { value: s.fips, selected: s.fips === state.state }, s.name)));
  await syncPicker();

  // The dropdowns describe a market to show or add; they do not change the page until a button is pressed.
  const draft = () => ({ level: $("level").value, state: $("state").value, county: $("county").value, zip: $("zip").value });
  const validDraft = () => {
    const key = keyOf(draft());
    if (isMarket(key)) return key;
    ($("level").value === "zip" ? $("zip") : $("county")).focus();
    return null;
  };
  $("level").addEventListener("change", syncPickerVisibility);
  $("state").addEventListener("change", () => loadCounties($("state").value));
  $("picker").addEventListener("submit", (e) => {
    e.preventDefault();
    const key = validDraft();
    if (!key) return;
    // With several markets selected, "Show" keeps them and brings this one into focus.
    addMarket(key, state.markets.length > 1 ? state.markets : []);
  });
  $("add-market").addEventListener("click", () => { const key = validDraft(); if (key) addMarket(key, state.markets); });
  $("pick-markets").addEventListener("click", () => openPicker(state.states, state.markets, async (keys) => {
    setMarkets(keys, focus()); await syncPicker(); render();
  }));
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => { state.tab = t.dataset.tab; render(); }));
  $("theme").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("theme", document.documentElement.dataset.theme); } catch {}
    render();
  });
  window.addEventListener("hashchange", async () => { readHash(); await syncPicker(); render(); });
  render();
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
init().catch((e) => $("view").replaceChildren(errorBox(e)));
