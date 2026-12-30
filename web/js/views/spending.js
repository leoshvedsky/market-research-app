// Spending: what US households spend by category and income (BLS), plus national retail sales.
// Published averages only. Market size within an area is on the Profiles tab.
import { priceLine } from "../prices.js";
import { api, card, defineLink, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { groupedBars, lineChart } from "../charts.js";
import { overlay } from "../markets.js";

const REGION = 1, US = 2; // series colors: regional benchmark, US benchmark

export default async function spending(view, { params, state, profile }) {
  const luggage = h("div", {}), homes = h("div", {}), retail = h("div", { style: "margin-top:16px" });
  view.append(luggage, homes, retail);
  await Promise.all([luggageMarket(luggage, state.status?.keys || {}), householdSpending(homes, params, profile), retailSales(retail, state.status?.keys || {})]);
}

async function householdSpending(box, params, profile) {
  box.append(loading("Loading household spending…"));
  let d, goods;
  try {
    // `goods` compares the income ranges in the filters with the US average. It needs the Census key, so the tab works without it.
    [d, goods] = await Promise.all([api("/api/spending", params), overlay(profile, { level: "us" }).then((o) => o.goods, () => null)]);
  } catch (e) {
    box.replaceChildren(h("div", { class: "notice" }, e.message));
    return;
  }
  const main = d.rows.filter((r) => r.part_of === "TOTALEXP" && !r.food).sort((a, b) => b.us - a.us);
  const barsEl = h("div", { class: "chart tall" }), incEl = h("div", { class: "chart tall" });
  const saved = store.get("spendGood", "430130");
  const pick = h("select", { "aria-label": "Spending category" }, d.rows.map((r) =>
    h("option", { value: r.code, selected: r.code === saved }, r.label)));
  const pickOut = h("p", { class: "muted small" }), priceOut = h("p", { class: "muted small" });
  const cols = [
    { key: "name", label: "Category" }, { key: "us", label: "US average", kind: "money" },
    ...(d.region ? [{ key: "region", label: `${d.region} average`, kind: "money" }] : []),
    ...(goods ? [{ key: "yours", label: "Your income ranges", kind: "money" }] : []),
    { key: "top_income", label: "Households at $200k+", kind: "money" },
    { key: "top_ratio", label: "$200k+ vs average (times)", kind: "num" },
    { key: "us_change_pct", label: `US change from ${d.year - 1}`, kind: "pct" },
    { key: "price_change_pct", label: `Its prices, change from ${d.year - 1}`, kind: "pct" },
  ];
  d.rows.forEach((r) => { r.yours = goods?.[r.code] == null || r.us == null ? null : goods[r.code] * r.us; });
  const rows = d.rows.map((r) => ({ ...r, name: r.part_of && r.part_of !== "TOTALEXP" ? `– ${r.label}` : r.label }));

  box.replaceChildren(
    h("p", { class: "muted small" }, `US${d.region ? ` and ${d.region} region` : ""} averages per household for ${d.year}, not figures for the selected area. `,
      "To count the households you could sell to here, use the Profiles tab."),
    h("div", { class: "grid cols-2" },
      card("Spending by category", "$ per household per year; food is only in the table below", barsEl),
      card("Who spends it?", "US $ per household, by household income", h("div", { class: "toolbar", style: "margin-bottom:4px" }, pick), pickOut, incEl, priceOut)),
    h("div", { class: "card", style: "margin-top:16px" },
      h("div", { class: "card-head" }, h("h3", {}, "All categories"),
        h("button", { onclick: () => downloadCSV(`us-household-spending-${d.year}.csv`, d.rows,
          [{ key: "label", label: "Category" }, ...cols.slice(1)]) }, "Download CSV")),
      h("p", { class: "muted small" }, `Prices come from the closest national CPI index for each category; prices overall rose ${fmt(d.overall_price_change_pct, "pct")}. Some indexes fit loosely: pick a category above, or see Trends, for which one is used.`),
      table(rows, cols),
      h("p", { class: "muted small" }, "Lines starting with a dash are part of a broader line above them, so do not add them twice.", goods ? " “Your income ranges” averages the BLS figures for the incomes in your filters, weighted by how many matching US households are in each range. It is national, and it does not show how spending differs by age." : "")));

  groupedBars(barsEl, main.map((r) => r.label), [
    { name: "United States", values: main.map((r) => r.us), color: US },
    ...(d.region ? [{ name: d.region, values: main.map((r) => r.region), color: REGION }] : []),
  ], { kind: "money", horizontal: true });

  const drawIncome = () => {
    const r = d.rows.find((x) => x.code === pick.value);
    store.set("spendGood", r.code);
    pickOut.replaceChildren(`Households earning $200k or more spend ${fmt(r.top_ratio)} times the US average of ${fmt(r.us, "money")}. `, r.yours == null ? "" : `The income ranges in your filters average ${fmt(r.yours, "money")}. `, defineLink(`bls:${r.code}`));
    groupedBars(incEl, d.brackets, [{ name: r.label, values: r.by_bracket, color: US }], { kind: "money" });
    priceOut.replaceChildren(`Its prices changed ${fmt(r.price_change_pct, "pct")} from ${d.year - 1}, against ${fmt(d.overall_price_change_pct, "pct")} overall. `, ...priceLine(r.price).filter(Boolean));
  };
  pick.addEventListener("change", drawIncome);
  drawIncome();
}

/** BEA consumer spending on luggage and similar items: every seller, so direct-to-consumer brands are inside it.
 *  The $4B comparison is the BLS average ($29) times about 135 million US households. */
async function luggageMarket(box, keys) {
  if (!keys.fred) return; // the retail section below already asks for the key
  try {
    const s = await api("/api/trends/fred", { series_id: "DLUGRC1A027NBEA" });
    const last = s.points.at(-1), prev = s.points.at(-2);
    const el = h("div", { class: "chart short" });
    box.replaceChildren(h("div", { style: "margin-bottom:16px" }, card("US spending on luggage and similar items", "consumer spending per year, not inflation-adjusted",
      h("div", { class: "stat-big" }, fmt(last.value * 1e9, "money_compact")),
      h("div", { class: "muted small" }, `${last.date.slice(0, 4)}${prev ? `, ${fmt(100 * (last.value / prev.value - 1), "pct")} change in a year` : ""}. From stores and online. This is much broader than suitcases: the household survey below, at about $29 per household, points to roughly $4B a year for luggage alone. No free source separates direct-to-consumer brands.`), el)));
    lineChart(el, [{ name: "US luggage and similar items", points: s.points.map((p) => ({ ...p, value: p.value * 1e9 })) }], { kind: "money", yTitle: "$ a year" });
  } catch (e) {
    box.replaceChildren(h("div", { class: "notice" }, `US luggage spending: ${e.message}`));
  }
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
