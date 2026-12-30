// Competition: how many businesses of the chosen type already serve this area, how big they are,
// and how they split into sub-categories. The type of business comes from the filter bar.
import { api, card, downloadCSV, fmt, h, loading, table } from "../util.js";
import { groupedBars, legend, plot, seriesColor } from "../charts.js";
import { ancestry, naicsLabel } from "../industry.js";
import { eachMarket, keyOf, marketParams, matchMarkets, withoutOverlaps } from "../markets.js";
import { shortName } from "./overview.js";

export default async function competition(view, { params, state, markets, profile, rerender }) {
  const drill = (code) => { state.naics = code; rerender(); };

  // Breadcrumb: All sectors > Accommodation and Food Services > Food Services ... (each clickable)
  const path = ancestry(state.naics);
  const labels = await Promise.all(path.map(naicsLabel));
  const subBox = h("div", {}, loading("Loading sub-categories…"));
  view.append(h("div", { class: "crumbs" },
    h("button", { title: "Show every sector in this area", onclick: () => subCategories(subBox, params, "", drill) }, "All sectors"),
    path.map((c, i) => [h("span", { class: "muted" }, "›"),
      i === path.length - 1 ? h("strong", {}, `${labels[i]} (${c})`) : h("button", { onclick: () => drill(c) }, labels[i] || c)])));

  if (markets.length > 1) {
    const box = h("div", {}, loading("Loading the selected markets…"));
    view.append(box);
    marketTable(box, markets, state, profile);
  }

  const body = h("div", {}, loading("Loading County Business Patterns…"));
  view.append(body);
  const [biz, [match]] = await Promise.all([api("/api/business", { ...params, naics: state.naics }), matchMarkets([keyOf(params)], state.states, profile)]);
  body.replaceChildren();
  const [main] = biz.comparison;
  if (!main || !main.estab) {
    body.append(h("div", { class: "notice" }, "No establishments with paid employees are reported for this type of business here. The Census Bureau also suppresses very small counts; try a broader category in the filter above, such as 4483 (jewelry, luggage and leather goods) or 454110 (online sellers)."));
  }

  const names = biz.comparison.map((r) => shortName(r.name));
  const tiles = [
    ["Establishments (with employees)", main?.estab, "count"],
    ["Employees", main?.emp, "count"],
    ["Average annual pay per employee", main?.avg_pay, "money"],
    ["Establishments per 10,000 residents", main?.estab_per_10k, "num"],
    ["Residents per establishment", main?.residents_per_estab, "count"],
    ["Matching households per establishment", main?.estab && match.data ? match.data.matched / main.estab : null, "count"],
    ["Nonemployer businesses (no staff)", biz.nonemployers?.estab, "count"],
    ["Nonemployer receipts", biz.nonemployers?.receipts_k != null ? biz.nonemployers.receipts_k * 1000 : null, "money_compact"],
  ];
  body.append(h("div", { class: "kpis" }, tiles.map(([l, v, k]) => h("div", { class: l.startsWith("Matching") ? "kpi filtered" : "kpi" },
    h("div", { class: "label" }, l), h("div", { class: "value" }, fmt(v, k))))));

  // Sub-categories of the chosen type in this area
  body.append(subBox);
  subCategories(subBox, params, state.naics, drill);

  const densEl = h("div", { class: "chart" }), sizeEl = h("div", { class: "chart" });
  body.append(h("div", { class: "grid cols-2", style: "margin-top:16px" },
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

  body.append(h("p", { class: "muted small" },
    "Sources: U.S. Census Bureau County Business Patterns (incl. ZIP Code Business Patterns) and Nonemployer Statistics. Nonemployer data is not published for ZIP codes. ZIP-level industry detail reports establishment counts only."));
}

/** Every selected market side by side, with a total that counts no place twice. */
async function marketTable(box, markets, state, profile) {
  const [got, match] = await Promise.all([eachMarket(markets, state.states, (k) => api("/api/business", { ...marketParams(k), naics: state.naics })),
    matchMarkets(markets, state.states, profile)]);
  const rows = got.map((g, i) => {
    const b = g.data?.comparison.find((c) => c.level === marketParams(g.key).level), matched = match[i].data?.matched ?? null;
    return { ...b, key: g.key, name: g.label, matched, per_match: b?.estab && matched != null ? matched / b.estab : null };
  });
  const { keys, dropped } = withoutOverlaps(markets);
  const counted = rows.filter((r) => keys.includes(r.key) && r.estab && r.population), complete = counted.every((r) => r.matched != null);
  const sum = (k) => counted.reduce((s, r) => s + r[k], 0);
  if (counted.length > 1) rows.push({ name: `Total, ${counted.length} places with a count`, estab: sum("estab"), population: sum("population"),
    estab_per_10k: 1e4 * sum("estab") / sum("population"), residents_per_estab: sum("population") / sum("estab"),
    matched: complete ? sum("matched") : null, per_match: complete ? sum("matched") / sum("estab") : null });
  const cols = [{ key: "name", label: "Place" }, { key: "estab", label: "Establishments", kind: "count" }, { key: "population", label: "Residents", kind: "count" },
    { key: "estab_per_10k", label: "Per 10k residents", kind: "num" }, { key: "residents_per_estab", label: "Residents per estab.", kind: "count" },
    { key: "matched", label: "Matching households", kind: "count" }, { key: "per_match", label: "Matching per estab.", kind: "count" }];
  box.replaceChildren(h("div", { class: "card", style: "margin-bottom:16px" }, h("div", { class: "card-head" }, h("h3", {}, "Selected places"),
    h("button", { onclick: () => downloadCSV(`competition-${state.naics}-markets.csv`, rows, cols) }, "Download CSV")), table(rows, cols),
    h("p", { class: "muted small" }, `${dropped} The rest of this tab shows the place highlighted in the filters.`.trim())));
}

async function subCategories(box, params, code, drill) {
  try {
    const d = await api("/api/business/breakdown", { ...params, naics: code });
    const rows = d.rows.filter((r) => r.estab);
    if (!rows.length) {
      box.replaceChildren(h("div", { class: "card", style: "margin-top:16px" }, h("h3", {}, "Sub-categories"),
        h("p", { class: "muted" }, "This is the most specific category the Census Bureau publishes (or none of its sub-categories are reported here)."),
        d.parent_of_parent ? h("button", { onclick: () => drill(d.parent_of_parent) }, "Go up one level") : null));
      return;
    }
    const chartEl = h("div", { class: "chart", style: `min-height:${Math.max(220, rows.length * 30 + 60)}px` });
    const cols = [{ key: "label", label: "Sub-category" }, { key: "code", label: "NAICS" },
      { key: "estab", label: "Establishments", kind: "count" }, { key: "emp", label: "Employees", kind: "count" }];
    const tbl = table(rows, cols);
    tbl.querySelectorAll("tbody tr").forEach((tr, i) => {
      tr.classList.add("clickable"); tr.title = "Drill into this sub-category";
      tr.addEventListener("click", () => drill(rows[i].code));
    });
    box.replaceChildren(h("div", { class: "grid cols-2", style: "margin-top:16px" },
      card(code ? "Sub-categories in this area" : "All sectors in this area", "Establishments with employees. Click a bar or row to drill in.", chartEl),
      h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Sub-category table"),
        h("button", { onclick: () => downloadCSV(`subcategories-${code}.csv`, rows, cols) }, "Download CSV")), tbl)));
    await plot(chartEl, [{ type: "bar", orientation: "h", y: rows.map((r) => r.label), x: rows.map((r) => r.estab),
      customdata: rows.map((r) => [r.code, r.emp]), marker: { color: seriesColor(0) },
      hovertemplate: "%{y} (%{customdata[0]})<br>%{x:,} establishments<extra></extra>" }],
      { yaxis: { autorange: "reversed", gridcolor: "rgba(0,0,0,0)" }, xaxis: { title: { text: "Establishments" } } });
    chartEl.on?.("plotly_click", (ev) => drill(ev.points[0].customdata[0]));
  } catch (e) {
    box.replaceChildren(h("div", { class: "notice" }, `Sub-categories: ${e.message}`));
  }
}
