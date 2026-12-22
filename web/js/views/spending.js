// Spending: what households here are likely to spend, by category, plus national retail sales.
// Local figures are BLS averages by income range weighted by local household counts: arithmetic, not a forecast.
import { api, card, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { groupedBars, lineChart } from "../charts.js";
import { shortName } from "./overview.js";

const AREA = 0, US = 2; // series colors: selected area, US benchmark

export default async function spending(view, { params, state }) {
  const local = h("div", {}), retail = h("div", { style: "margin-top:16px" });
  view.append(local, retail);
  await Promise.all([localSpending(local, params), retailSales(retail, state.status?.keys || {})]);
}

async function localSpending(box, params) {
  box.append(loading("Loading household spending…"));
  let d;
  try {
    d = await api("/api/spending", params);
  } catch (e) {
    box.replaceChildren(h("div", { class: "notice" }, e.message));
    return;
  }
  const name = shortName(d.name), isUS = params.level === "us";
  const total = d.rows.find((r) => r.code === "TOTALEXP");
  const main = d.rows.filter((r) => r.part_of === "TOTALEXP").sort((a, b) => b.avg - a.avg);
  const kpi = (label, value, sub) => h("div", { class: "kpi" }, h("div", { class: "label" }, label),
    h("div", { class: "value" }, value), h("div", { class: "bench" }, sub));

  const barsEl = h("div", { class: "chart tall" }), incEl = h("div", { class: "chart tall" });
  const saved = store.get("spendCategory", "FOODAWAY");
  const pick = h("select", { "aria-label": "Spending category" }, d.rows.map((r) =>
    h("option", { value: r.code, selected: r.code === saved }, r.label)));
  const pickOut = h("p", { class: "muted small" });

  const cols = [
    { key: "name", label: "Category" }, { key: "avg", label: "Per household here", kind: "money" },
    ...(isUS ? [] : [{ key: "index", label: "Index (US = 100)", kind: "count" }]),
    { key: "total", label: "Area total per year", kind: "money_compact" },
    ...(d.region ? [{ key: "region_published", label: `${d.region} average (BLS)`, kind: "money" }] : []),
    { key: "us_published", label: "US average (BLS)", kind: "money" },
    { key: "us_change_pct", label: `US change from ${d.year - 1}`, kind: "pct" },
  ];
  const rows = d.rows.map((r) => ({ ...r, name: r.part_of && r.part_of !== "TOTALEXP" ? `– ${r.label}` : r.label }));

  box.replaceChildren(
    h("div", { class: "kpis" },
      kpi("Estimated spending per household", fmt(total.avg, "money"), `per year, ${d.year} prices`),
      kpi("Estimated spending, all households", fmt(total.total, "money_compact"), `${fmt(d.households, "count")} households`),
      isUS ? null : kpi("Spending index", fmt(total.index, "count"), "US = 100, from income mix only"),
      kpi("Restaurants, per household", fmt(d.rows.find((r) => r.code === "FOODAWAY").avg, "money"), "food away from home")),
    h("div", { class: "grid cols-2" },
      card("Spending by category", "estimated $ per household per year", barsEl),
      card("Who spends it?", "average $ per household, by household income (US)", h("div", { class: "toolbar", style: "margin-bottom:4px" }, pick), pickOut, incEl)),
    h("div", { class: "card", style: "margin-top:16px" },
      h("div", { class: "card-head" }, h("h3", {}, "All categories"),
        h("button", { onclick: () => downloadCSV(`spending-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`, d.rows,
          [{ key: "label", label: "Category" }, ...cols.slice(1)]) }, "Download CSV")),
      table(rows, cols),
      h("p", { class: "muted small" },
        "Indented lines are part of the line above them, so do not add them twice. Estimate = BLS national average spending in each income range × the households here in that range. ",
        "It reflects local income only: local prices, ages and tastes are not included, and BLS publishes no county or ZIP figures to check it against. ",
        "BLS surveys “consumer units”, which are close to but not the same as Census households.")));

  groupedBars(barsEl, main.map((r) => r.label), [
    { name, values: main.map((r) => r.avg), color: isUS ? US : AREA },
    ...(isUS ? [] : [{ name: "United States (same method)", values: main.map((r) => (r.index ? r.avg / r.index * 100 : null)), color: US }]),
  ], { kind: "money", horizontal: true });

  const drawIncome = () => {
    const r = d.rows.find((x) => x.code === pick.value);
    store.set("spendCategory", r.code);
    const spend = d.brackets.map((b, i) => (r.by_bracket[i] ?? 0) * b.households);
    const high = d.brackets.reduce((s, b, i) => s + (["100_150", "150_200", "200_up"].includes(b.key) ? spend[i] : 0), 0);
    const all = spend.reduce((s, x) => s + x, 0);
    const hh = d.brackets.filter((b) => ["100_150", "150_200", "200_up"].includes(b.key)).reduce((s, b) => s + b.households, 0);
    pickOut.textContent = `In ${name}, households earning $100k or more are ${fmt(100 * hh / d.households, "pct")} of households and an estimated ${fmt(100 * high / all, "pct")} of this spending.`;
    groupedBars(incEl, d.brackets.map((b) => b.label), [{ name: r.label, values: r.by_bracket, color: US }], { kind: "money" });
  };
  pick.addEventListener("change", drawIncome);
  drawIncome();
}

async function retailSales(box, keys) {
  if (!keys.fred) {
    box.replaceChildren(h("div", { class: "notice small" },
      "Add a free FRED_API_KEY to .env to see monthly US retail sales by type of store here."));
    return;
  }
  box.append(loading("Loading retail sales…"));
  try {
    const d = await api("/api/spending/retail");
    const el = h("div", { class: "chart" });
    const pick = h("select", { "aria-label": "Type of store" }, d.rows.map((r) => h("option", { value: r.id }, r.label)));
    const draw = () => {
      const r = d.rows.find((x) => x.id === pick.value);
      lineChart(el, [{ name: r.label, points: r.points.map((p) => ({ ...p, value: p.value * 1e6 })) }], { kind: "money", yTitle: "$ a month" });
    };
    box.replaceChildren(h("div", { class: "grid cols-2" },
      card("US retail sales by type of store", "seasonally adjusted, not inflation-adjusted", h("div", { class: "toolbar" }, pick), el),
      card("Latest month", "United States only; not published for counties",
        table(d.rows.map((r) => ({ ...r, month: r.date.slice(0, 7), dollars: r.latest * 1e6 })), [
          { key: "label", label: "Type of store" }, { key: "month", label: "Month" },
          { key: "dollars", label: "Sales", kind: "money_compact" }, { key: "yoy_pct", label: "Change in a year", kind: "pct" }]),
        d.missing ? h("p", { class: "muted small" }, `${d.missing} store types could not be loaded from FRED.`) : null)));
    pick.addEventListener("change", draw);
    draw();
  } catch (e) {
    box.replaceChildren(h("div", { class: "notice" }, `Retail sales: ${e.message}`));
  }
}
