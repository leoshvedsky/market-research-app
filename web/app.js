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
import about from "./js/views/about.js";
import { DEFAULT_NAICS, renderIndustryBar } from "./js/industry.js";

const VIEWS = { overview, customers, profiles, spending, competition, map: mapView, trends, compare, about };
const USES_INDUSTRY = new Set(["customers", "profiles", "competition", "map"]);
const $ = (id) => document.getElementById(id);

const state = {
  level: "county", state: "06", county: "037", zip: "", tab: "overview",
  naics: DEFAULT_NAICS, status: null, states: [], counties: [],
};

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const k of ["level", "state", "county", "zip", "tab", "naics"]) if (p.get(k)) state[k] = p.get(k);
}
function writeHash() {
  const p = new URLSearchParams();
  p.set("tab", state.tab); p.set("level", state.level);
  if (state.level === "state" || state.level === "county") p.set("state", state.state);
  if (state.level === "county") p.set("county", state.county);
  if (state.level === "zip") p.set("zip", state.zip);
  if (state.naics) p.set("naics", state.naics);
  history.replaceState(null, "", "#" + p.toString());
}

/** Query params that identify the selected area for any API route. */
export function areaParams(s = state) {
  if (s.level === "us") return { level: "us" };
  if (s.level === "state") return { level: "state", state: s.state };
  if (s.level === "county") return { level: "county", state: s.state, county: s.county };
  return { level: "zip", zip: s.zip };
}

function areaLabel() {
  if (state.level === "us") return "United States";
  const st = state.states.find((s) => s.fips === state.state);
  if (state.level === "state") return st?.name || state.state;
  if (state.level === "zip") return `ZIP ${state.zip}`;
  const c = state.counties.find((c) => c.county === state.county);
  return `${c?.name || "County " + state.county}, ${st?.postal || ""}`;
}

async function loadCounties() {
  if (!state.state) return;
  $("county").replaceChildren(h("option", {}, "Loading counties…"));
  try {
    state.counties = await api("/api/counties", { state: state.state });
    if (!state.counties.some((c) => c.county === state.county)) state.county = state.counties[0]?.county || "";
    $("county").replaceChildren(...state.counties.map((c) =>
      h("option", { value: c.county, selected: c.county === state.county }, c.name)));
  } catch (e) {
    state.counties = [];
    $("county").replaceChildren(h("option", {}, "Counties unavailable"));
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

export async function render() {
  writeHash();
  document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === state.tab)));
  $("area-name").textContent = areaLabel();
  $("area-sub").textContent = state.level === "zip" ? "ZIP Code Tabulation Area" :
    state.level === "county" ? "County" : state.level === "state" ? "State" : "Nation";
  const bar = $("industry-bar");
  bar.classList.toggle("hidden", !USES_INDUSTRY.has(state.tab));
  if (USES_INDUSTRY.has(state.tab)) {
    renderIndustryBar(bar, state.naics, (code) => { state.naics = code; render(); });
  }
  const view = $("view");
  view.replaceChildren();
  try {
    await VIEWS[state.tab](view, { state, params: areaParams(), label: areaLabel(), rerender: render });
  } catch (e) {
    view.replaceChildren(errorBox(e));
  }
}

async function init() {
  readHash();
  const [status, states] = await Promise.all([api("/api/status"), api("/api/states")]);
  state.status = status; state.states = states;
  renderKeyNotice();
  $("state").replaceChildren(...states.map((s) => h("option", { value: s.fips, selected: s.fips === state.state }, s.name)));
  $("level").value = state.level;
  $("zip").value = state.zip;
  syncPickerVisibility();
  await loadCounties();

  $("level").addEventListener("change", syncPickerVisibility);
  $("state").addEventListener("change", async () => { state.state = $("state").value; await loadCounties(); });
  $("picker").addEventListener("submit", (e) => {
    e.preventDefault();
    const lvl = $("level").value;
    if (lvl === "zip" && !/^\d{5}$/.test($("zip").value)) { $("zip").focus(); return; }
    Object.assign(state, { level: lvl, state: $("state").value, county: $("county").value, zip: $("zip").value });
    render();
  });
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => { state.tab = t.dataset.tab; render(); }));
  $("theme").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("theme", document.documentElement.dataset.theme); } catch {}
    render();
  });
  $("add-compare").addEventListener("click", () => {
    const list = store.get("compare", []);
    const entry = { ...areaParams(), label: areaLabel() };
    if (!list.some((x) => x.label === entry.label)) list.push(entry);
    store.set("compare", list.slice(-8));
    $("add-compare").textContent = "Added ✓";
    setTimeout(() => ($("add-compare").textContent = "+ Compare"), 1500);
    if (state.tab === "compare") render();
  });
  window.addEventListener("hashchange", async () => {
    const before = state.state;
    readHash();
    $("level").value = state.level; $("state").value = state.state; $("zip").value = state.zip;
    syncPickerVisibility();
    if (before !== state.state) await loadCounties();
    $("county").value = state.county;
    render();
  });
  render();
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
init().catch((e) => $("view").replaceChildren(errorBox(e)));
