// Spending: what US households spend by category and income (BLS), plus national retail sales.
// Published averages only. Market size within an area is on the Customers tab.
import { api, card, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { groupedBars, lineChart } from "../charts.js";

const REGION = 1, US = 2; // series colors: regional benchmark, US benchmark

export default async function spending(view, { params, state }) {
  const homes = h("div", {}), retail = h("div", { style: "margin-top:16px" });
  view.append(homes, retail);
  await Promise.all([householdSpending(homes, params), retailSales(retail, state.status?.keys || {})]);
}

async function householdSpending(box, params) {
  box.append(loading("Loading household spending…"));
  let d;
  try {
    d = await api("/api/spending", params);
  } catch (e) {
    box.replaceChildren(h("div", { class: "notice" }, e.message));
    return;
  }
  const main = d.rows.filter((r) => r.part_of === "TOTALEXP").sort((a, b) => b.us - a.us);
  const barsEl = h("div", { class: "chart tall" }), incEl = h("div", { class: "chart tall" });
  const saved = store.get("spendCategory", "FOODAWAY");
  const pick = h("select", { "aria-label": "Spending category" }, d.rows.map((r) =>
    h("option", { value: r.code, selected: r.code === saved }, r.label)));
  const pickOut = h("p", { class: "muted small" });
  const cols = [
    { key: "name", label: "Category" }, { key: "us", label: "US average", kind: "money" },
    ...(d.region ? [{ key: "region", label: `${d.region} average`, kind: "money" }] : []),
    { key: "top_income", label: "Households at $200k+", kind: "money" },
    { key: "top_ratio", label: "$200k+ vs average (times)", kind: "num" },
    { key: "us_change_pct", label: `US change from ${d.year - 1}`, kind: "pct" },
  ];
  const rows = d.rows.map((r) => ({ ...r, name: r.part_of && r.part_of !== "TOTALEXP" ? `– ${r.label}` : r.label }));

  box.replaceChildren(
    h("p", { class: "muted small" }, `US${d.region ? ` and ${d.region} region` : ""} averages per household for ${d.year}, not figures for the selected area. `,
      "To count the households you could sell to here, use the Customers tab."),
    h("div", { class: "grid cols-2" },
      card("Spending by category", "$ per household per year", barsEl),
      card("Who spends it?", "US $ per household, by household income", h("div", { class: "toolbar", style: "margin-bottom:4px" }, pick), pickOut, incEl)),
    h("div", { class: "card", style: "margin-top:16px" },
      h("div", { class: "card-head" }, h("h3", {}, "All categories"),
        h("button", { onclick: () => downloadCSV(`us-household-spending-${d.year}.csv`, d.rows,
          [{ key: "label", label: "Category" }, ...cols.slice(1)]) }, "Download CSV")),
      table(rows, cols),
      h("p", { class: "muted small" }, "Lines starting with a dash are part of a broader line above them, so do not add them twice.")));

  groupedBars(barsEl, main.map((r) => r.label), [
    { name: "United States", values: main.map((r) => r.us), color: US },
    ...(d.region ? [{ name: d.region, values: main.map((r) => r.region), color: REGION }] : []),
  ], { kind: "money", horizontal: true });

  const drawIncome = () => {
    const r = d.rows.find((x) => x.code === pick.value);
    store.set("spendCategory", r.code);
    pickOut.textContent = `Households earning $200k or more spend ${fmt(r.top_ratio)} times the US average of ${fmt(r.us, "money")}.`;
    groupedBars(incEl, d.brackets, [{ name: r.label, values: r.by_bracket, color: US }], { kind: "money" });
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
      card("Latest month", "United States only",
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
