// Map & rankings: one measure across every state, or every county in a state.
import { api, card, defineLink, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { choropleth } from "../charts.js";
import { overlay, scopeName, statesOf } from "../markets.js";

let countyGeo = null;
export async function countyShapes() {
  if (!countyGeo) countyGeo = fetch("/assets/counties.geojson").then((r) => { if (!r.ok) throw new Error("County shapes unavailable"); return r.json(); });
  return countyGeo;
}

export default async function mapView(view, { state, markets, profile }) {
  const catalog = await api("/api/metrics");
  const prefs = store.get("map", { source: "match", metric: "median_hh_income", scope: "county" });
  const stateList = statesOf(markets), stateName = scopeName(stateList, state.states), inStates = stateList.join(",");

  if (!stateList.length) { // the nation or ZIP codes alone: there is no state whose counties could be shown
    prefs.scope = "state";
    if (prefs.source === "bea") prefs.source = "match";
  }

  const source = h("select", { "aria-label": "Measure type" },
    h("option", { value: "match", selected: prefs.source === "match" }, "Matching households (your filters)"),
    h("option", { value: "acs", selected: prefs.source === "acs" }, "Demographics (ACS)"),
    h("option", { value: "biz", selected: prefs.source === "biz" }, `Competitors per 10k residents (NAICS ${state.naics})`),
    stateList.length ? h("option", { value: "bea", selected: prefs.source === "bea" }, "Per capita personal income (BEA, counties)") : null);
  const matchKey = h("select", { "aria-label": "Matching households as" },
    h("option", { value: "share", selected: prefs.matchKey !== "matched" }, "Share of households"), h("option", { value: "matched", selected: prefs.matchKey === "matched" }, "Number of households"));
  const metric = h("select", { "aria-label": "Metric" }, Object.entries(catalog).map(([k, m]) =>
    h("option", { value: k, selected: k === prefs.metric }, m.label)));
  const scope = h("select", { "aria-label": "Scope" },
    h("option", { value: "state", selected: prefs.scope === "state" }, "All states"),
    stateList.length ? h("option", { value: "county", selected: prefs.scope === "county" }, `Counties in ${stateName}`) : null);
  const mapEl = h("div", { class: "chart map" });
  const tableBox = h("div", {});
  const csvBtn = h("button", {}, "Download CSV");
  const define = h("span", {});
  view.append(h("div", { class: "toolbar" }, source, matchKey, metric, scope, define),
    h("div", { class: "grid cols-2" },
      card("Map", "Darker = higher", mapEl),
      h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Rankings"), csvBtn), tableBox)));

  async function draw() {
    const p = { source: source.value, metric: metric.value, matchKey: matchKey.value, scope: scope.value };
    if (p.source === "bea") { p.scope = "county"; scope.value = "county"; }
    metric.classList.toggle("hidden", p.source !== "acs");
    matchKey.classList.toggle("hidden", p.source !== "match");
    define.replaceChildren(p.source === "acs" ? defineLink(`census:${p.metric}`) : "");
    mapEl.replaceChildren(loading()); tableBox.replaceChildren();
    try {
      let rows, valueKey = "value", kind, label;
      if (p.source === "match") {
        const d = await overlay(profile, { level: p.scope, state: p.scope === "county" ? inStates : null });
        rows = d.rows; valueKey = p.matchKey; kind = valueKey === "share" ? "pct" : "count"; label = valueKey === "share" ? "Share matching" : "Matching households";
      } else if (p.source === "acs") {
        const d = await api("/api/map", { metric: p.metric, level: p.scope, state: inStates });
        rows = d.rows; kind = d.meta.kind; label = d.meta.label;
      } else if (p.source === "biz") {
        const d = await api("/api/business/map", { naics: state.naics, level: p.scope, state: inStates });
        rows = d.rows; valueKey = "estab_per_10k"; kind = "num"; label = "Establishments per 10k";
      } else {
        const d = await api("/api/bea/map", { state: inStates });
        rows = d.rows; kind = "money"; label = "Per capita personal income";
      }
      const postal = Object.fromEntries(state.states.map((s) => [s.fips, s.postal]));
      rows = rows.map((r) => ({ ...r, postal: postal[r.fips], picked: markets.includes(r.fips) ? "✓" : "" }));
      mapEl.replaceChildren();
      const geojson = p.scope === "county" ? await countyShapes() : null;
      await choropleth(mapEl, rows, { level: p.scope, valueKey, kind, label, geojson });

      const ranked = [...rows].filter((r) => r[valueKey] != null).sort((a, b) => b[valueKey] - a[valueKey])
        .map((r, i) => ({ rank: i + 1, ...r }));
      const cols = [{ key: "rank", label: "#" }, { key: "name", label: "Area" }, { key: "picked", label: "Selected" }, { key: valueKey, label, kind }];
      if (p.source === "biz") cols.push({ key: "estab", label: "Establishments", kind: "count" });
      if (p.source === "match") cols.push(valueKey === "share" ? { key: "matched", label: "Households", kind: "count" } : { key: "share", label: "Share", kind: "pct" }, { key: "moe", label: "±", kind: "count" });
      else if (p.source !== "bea") cols.push({ key: "population", label: "Population", kind: "count" });
      tableBox.replaceChildren(table(ranked, cols));
      csvBtn.onclick = () => downloadCSV(`rankings-${p.source}-${p.metric}-${p.scope}.csv`, ranked, cols);
    } catch (e) {
      mapEl.replaceChildren(h("div", { class: "notice" }, e.message));
    }
  }
  [source, matchKey, metric, scope].forEach((el) => el.addEventListener("change", () => {
    store.set("map", { source: source.value, metric: metric.value, matchKey: matchKey.value, scope: scope.value });
    draw();
  }));
  await draw();
}
