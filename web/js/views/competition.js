// Competition: how many businesses in your industry already serve this area, and how big they are.
import { api, card, downloadCSV, fmt, h, loading, table } from "../util.js";
import { groupedBars, legend, plot, seriesColor } from "../charts.js";
import { shortName } from "./overview.js";

export const PRESETS = [
  ["722511", "Full-service restaurants"], ["722513", "Limited-service restaurants"],
  ["722515", "Snack and coffee bars"], ["445110", "Grocery stores"], ["448", "Clothing stores"],
  ["812112", "Beauty salons"], ["812111", "Barber shops"], ["713940", "Fitness centers"],
  ["811111", "General auto repair"], ["541", "Professional services"], ["541940", "Veterinary services"],
  ["624410", "Child day care"], ["238", "Specialty trade contractors"], ["531210", "Real estate agents"],
];

export default async function competition(view, { params, state, rerender }) {
  const naicsList = await api("/api/naics").catch(() => []);
  const label = (code) => naicsList.find((n) => n.code === code)?.label || PRESETS.find((p) => p[0] === code)?.[1] || "";

  const input = h("input", { type: "search", list: "naics-list", value: state.naics, placeholder: "NAICS code or name", style: "min-width:280px" });
  const datalist = h("datalist", { id: "naics-list" }, naicsList.map((n) => h("option", { value: n.code }, `${n.code} ${n.label}`)));
  const presets = h("select", { "aria-label": "Common industries", onchange: (e) => { if (e.target.value) { state.naics = e.target.value; rerender(); } } },
    h("option", { value: "" }, "Common small-business industries…"), PRESETS.map(([c, l]) => h("option", { value: c }, `${l} (${c})`)));
  const go = h("button", { class: "primary", onclick: () => {
    const v = input.value.trim();
    const code = /^[\d-]+$/.test(v) ? v : naicsList.find((n) => n.label.toLowerCase().includes(v.toLowerCase()))?.code;
    if (code) { state.naics = code; rerender(); }
  } }, "Load industry");
  view.append(h("div", { class: "toolbar" }, input, datalist, go, presets),
    h("h3", {}, `NAICS ${state.naics}: ${label(state.naics)}`));

  const body = h("div", {}, loading("Loading County Business Patterns…"));
  view.append(body);
  const biz = await api("/api/business", { ...params, naics: state.naics });
  body.replaceChildren();
  const [main] = biz.comparison;
  if (!main || !main.estab) {
    body.append(h("div", { class: "notice" }, "No establishments with paid employees are reported for this industry here. The Census Bureau also suppresses very small counts; try a broader (shorter) NAICS code."));
  }

  const names = biz.comparison.map((r) => shortName(r.name));
  const tiles = [
    ["Establishments (with employees)", main?.estab, "count"],
    ["Employees", main?.emp, "count"],
    ["Average annual pay per employee", main?.avg_pay, "money"],
    ["Establishments per 10,000 residents", main?.estab_per_10k, "num"],
    ["Residents per establishment", main?.residents_per_estab, "count"],
    ["Nonemployer businesses (no staff)", biz.nonemployers?.estab, "count"],
    ["Nonemployer receipts", biz.nonemployers?.receipts_k != null ? biz.nonemployers.receipts_k * 1000 : null, "money_compact"],
  ];
  body.append(h("div", { class: "kpis" }, tiles.map(([l, v, k]) => h("div", { class: "kpi" },
    h("div", { class: "label" }, l), h("div", { class: "value" }, fmt(v, k))))));

  const densEl = h("div", { class: "chart" }), sizeEl = h("div", { class: "chart" }), secEl = h("div", { class: "chart tall" });
  body.append(h("div", { class: "grid cols-2" },
    card("Market saturation", "Establishments per 10,000 residents", legend(names), densEl),
    card("Competitor size", "Establishments by number of employees", sizeEl)));
  groupedBars(densEl, ["Establishments per 10k residents"], biz.comparison.map((r, i) => ({ name: names[i], values: [r.estab_per_10k] })), { kind: "num" });
  plot(sizeEl, [{ type: "bar", x: biz.size_classes.map((s) => s.size), y: biz.size_classes.map((s) => s.estab),
    marker: { color: seriesColor(0) }, hovertemplate: "%{x} employees: %{y:,} establishments<extra></extra>" }],
    { xaxis: { title: { text: "Employees per establishment" }, gridcolor: "rgba(0,0,0,0)" }, yaxis: { title: { text: "Establishments" } } });

  const cmpCols = [{ key: "name", label: "Area" }, { key: "estab", label: "Establishments", kind: "count" },
    { key: "emp", label: "Employees", kind: "count" }, { key: "avg_pay", label: "Avg pay", kind: "money" },
    { key: "estab_per_10k", label: "Per 10k residents", kind: "num" }, { key: "residents_per_estab", label: "Residents per estab.", kind: "count" }];
  body.append(h("div", { class: "card", style: "margin-top:16px" },
    h("div", { class: "card-head" }, h("h3", {}, "Benchmark table"),
      h("button", { onclick: () => downloadCSV(`competition-${state.naics}.csv`, biz.comparison, cmpCols) }, "Download CSV")),
    table(biz.comparison, cmpCols)));

  const secCard = card("Largest sectors in this area", "All industries, establishments with employees", secEl);
  body.append(h("div", { style: "margin-top:16px" }, secCard));
  try {
    const sectors = (await api("/api/sectors", params)).slice(0, 15);
    plot(secEl, [{ type: "bar", orientation: "h", y: sectors.map((s) => s.label), x: sectors.map((s) => s.estab),
      marker: { color: seriesColor(0) }, customdata: sectors.map((s) => [s.emp, s.code]),
      hovertemplate: "%{y} (%{customdata[1]})<br>%{x:,} establishments<br>%{customdata[0]:,} employees<extra></extra>" }],
      { yaxis: { autorange: "reversed", gridcolor: "rgba(0,0,0,0)" }, xaxis: { title: { text: "Establishments" } }, margin: { l: 10, r: 10, t: 10, b: 10 } });
  } catch (e) {
    secEl.replaceChildren(h("div", { class: "notice" }, e.message));
  }
  body.append(h("p", { class: "muted small" },
    "Sources: U.S. Census Bureau County Business Patterns (incl. ZIP Code Business Patterns) and Nonemployer Statistics. Nonemployer data is not published for ZIP codes."));
}
