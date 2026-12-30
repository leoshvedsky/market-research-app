// Overview: headline demographics for the area, benchmarked against its state and the US.
import { api, card, defineLink, delta, downloadCSV, fmt, h, loading, table } from "../util.js";
import { groupedBars, legend } from "../charts.js";
import { keyOf, matchMarkets } from "../markets.js";

export const KPI_KEYS = ["population", "median_hh_income", "per_capita_income", "median_age",
  "households", "bachelors_plus", "poverty_rate", "unemployment_rate", "median_home_value",
  "median_rent", "owner_occupied", "work_from_home"];

export default async function overview(view, { params, state, profile }) {
  view.append(loading("Loading American Community Survey profile…"));
  // The place, its state and the US: the same order as the benchmarks below.
  const around = [keyOf(params), params.level === "county" ? params.state : null, params.level === "us" ? null : "us"].filter(Boolean);
  const [data, catalog, match] = await Promise.all([api("/api/profile", params), api("/api/metrics"), matchMarkets(around, state.states, profile)]);
  const all = [data.area, ...data.benchmarks];
  const names = all.map((p) => shortName(p.name));
  view.replaceChildren();

  // KPI tiles
  const kpis = h("div", { class: "kpis" }, KPI_KEYS.map((k) => {
    const m = catalog[k], v = data.area.metrics[k];
    return h("div", { class: "kpi" },
      h("div", { class: "label" }, m.label),
      h("div", { class: "value" }, fmt(v, m.kind)),
      h("div", { class: "bench" }, data.benchmarks.map((b) => {
        const d = delta(v, b.metrics[k], m.kind);
        return h("div", {}, `${shortName(b.name)} ${fmt(b.metrics[k], m.kind)}`,
          d ? h("span", { class: d.up ? "up" : "down" }, `  ${d.text}`) : null);
      })));
  }));
  const [here, ...others] = match;
  const matchTile = (label, key, kind) => h("div", { class: "kpi filtered" }, h("div", { class: "label" }, label),
    h("div", { class: "value" }, fmt(here.data?.[key], kind)),
    h("div", { class: "bench" }, here.error ? here.error : others.map((b) => h("div", {}, `${b.label} ${fmt(b.data?.[key], kind)}`))));
  kpis.prepend(matchTile("Matching households", "matched", "count"), matchTile("Share of households matching", "share", "pct"));
  view.append(kpis);

  const ageEl = h("div", { class: "chart" }), incEl = h("div", { class: "chart" }), raceEl = h("div", { class: "chart" });
  view.append(h("div", { class: "grid cols-2" },
    card("Age distribution", "% of residents", legend(names), ageEl),
    card("Household income distribution", "% of households", legend(names), incEl)));

  // Full metric table
  const rows = Object.entries(catalog).map(([k, m]) => {
    const r = { metric: m.label, group: m.group };
    all.forEach((p, i) => { r["v" + i] = fmt(p.metrics[k], m.kind); r["raw" + i] = p.metrics[k]; });
    return r;
  });
  const cols = [{ key: "metric", label: "Metric" }, ...all.map((p, i) => ({ key: "v" + i, label: shortName(p.name) }))];
  const csv = h("button", { onclick: () => downloadCSV(`profile-${slug(data.area.name)}.csv`, rows,
    [{ key: "group", label: "Group" }, { key: "metric", label: "Metric" }, ...all.map((p, i) => ({ key: "raw" + i, label: p.name }))]) }, "Download CSV");

  view.append(h("div", { class: "grid cols-2", style: "margin-top:16px" },
    card("Race and ethnicity", "% of residents", legend(names), raceEl),
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "All profile metrics"), defineLink("census", "What do these mean?"), csv), table(rows, cols))));

  groupedBars(ageEl, data.area.age.map((a) => a.band), all.map((p, i) => ({ name: names[i], values: p.age.map((a) => a.pct) })));
  groupedBars(incEl, data.area.income.map((a) => a.band), all.map((p, i) => ({ name: names[i], values: p.income.map((a) => a.pct) })));
  groupedBars(raceEl, data.area.race.map((a) => a.group), all.map((p, i) => ({ name: names[i], values: p.race.map((a) => a.pct) })), { horizontal: true });

  view.append(h("p", { class: "muted small" },
    "Source: U.S. Census Bureau, American Community Survey 5-year Data Profiles. Five-year estimates pool survey responses; small areas have wider margins of error."));
}

export function shortName(name = "") {
  return name.replace(/^ZCTA5 /, "ZIP ").replace(" County,", ",").replace(", United States", "");
}
const slug = (s = "") => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
