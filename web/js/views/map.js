// Map & rankings: one measure across every state, or every county in a state.
import { api, card, defineLink, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { choropleth } from "../charts.js";
import { scopeName, statesOf } from "../markets.js";

let countyGeo = null;
export async function countyShapes() {
  if (!countyGeo) countyGeo = fetch("/assets/counties.geojson").then((r) => { if (!r.ok) throw new Error("County shapes unavailable"); return r.json(); });
  return countyGeo;
}

export default async function mapView(view, { state, markets }) {
  const catalog = await api("/api/metrics");
  const prefs = store.get("map", { source: "acs", metric: "median_hh_income", scope: state.level === "county" ? "county" : "state" });
  const stateList = statesOf(markets, state.state), stateName = scopeName(stateList, state.states), inStates = stateList.join(",");

  const source = h("select", { "aria-label": "Measure type" },
    h("option", { value: "acs", selected: prefs.source === "acs" }, "Demographics (ACS)"),
    h("option", { value: "biz", selected: prefs.source === "biz" }, `Competitors per 10k residents (NAICS ${state.naics})`),
    h("option", { value: "bea", selected: prefs.source === "bea" }, "Per capita personal income (BEA, counties)"));
  const metric = h("select", { "aria-label": "Metric" }, Object.entries(catalog).map(([k, m]) =>
    h("option", { value: k, selected: k === prefs.metric }, m.label)));
  const scope = h("select", { "aria-label": "Scope" },
    h("option", { value: "state", selected: prefs.scope === "state" }, "All states"),
    h("option", { value: "county", selected: prefs.scope === "county" }, `Counties in ${stateName}`));
  const mapEl = h("div", { class: "chart map" });
  const tableBox = h("div", {});
  const csvBtn = h("button", {}, "Download CSV");
  const define = h("span", {});
  view.append(h("div", { class: "toolbar" }, source, metric, scope, define),
    h("div", { class: "grid cols-2" },
      card("Map", "Darker = higher", mapEl),
      h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Rankings"), csvBtn), tableBox)));

  async function draw() {
    const p = { source: source.value, metric: metric.value, scope: scope.value };
    if (p.source === "bea") { p.scope = "county"; scope.value = "county"; }
    metric.classList.toggle("hidden", p.source !== "acs");
    define.replaceChildren(p.source === "acs" ? defineLink(`census:${p.metric}`) : "");
    store.set("map", p);
    mapEl.replaceChildren(loading()); tableBox.replaceChildren();
    try {
      let rows, valueKey = "value", kind, label;
      if (p.source === "acs") {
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
      rows = rows.map((r) => ({ ...r, postal: postal[r.fips] }));
      mapEl.replaceChildren();
      const geojson = p.scope === "county" ? await countyShapes() : null;
      await choropleth(mapEl, rows, { level: p.scope, valueKey, kind, label, geojson });

      const ranked = [...rows].filter((r) => r[valueKey] != null).sort((a, b) => b[valueKey] - a[valueKey])
        .map((r, i) => ({ rank: i + 1, ...r }));
      const cols = [{ key: "rank", label: "#" }, { key: "name", label: "Area" }, { key: valueKey, label, kind }];
      if (p.source === "biz") cols.push({ key: "estab", label: "Establishments", kind: "count" });
      if (p.source !== "bea") cols.push({ key: "population", label: "Population", kind: "count" });
      tableBox.replaceChildren(table(ranked, cols));
      csvBtn.onclick = () => downloadCSV(`rankings-${p.source}-${p.metric}-${p.scope}.csv`, ranked, cols);
    } catch (e) {
      mapEl.replaceChildren(h("div", { class: "notice" }, e.message));
    }
  }
  [source, metric, scope].forEach((el) => el.addEventListener("change", draw));
  await draw();
}
