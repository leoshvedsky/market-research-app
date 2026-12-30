// Compare: side-by-side profile of the selected markets.
import { api, downloadCSV, fmt, h, loading, table } from "../util.js";
import { plot, seriesColor } from "../charts.js";
import { eachMarket, marketParams, matchMarkets } from "../markets.js";

export default async function compare(view, { state, markets, profile }) {
  view.append(loading("Loading selected markets…"));
  const [metrics, areas, match] = await Promise.all([api("/api/metrics"), eachMarket(markets, state.states, (k) => api("/api/profile", marketParams(k))),
    matchMarkets(markets, state.states, profile)]);
  const catalog = { matched: { label: "Matching households", kind: "count" }, match_share: { label: "Share of households matching", kind: "pct" }, ...metrics };
  const results = areas.map((r, i) => ({ label: r.label, error: r.error,
    p: r.data && { metrics: { ...r.data.area.metrics, matched: match[i].data?.matched, match_share: match[i].data?.share } } }));
  view.replaceChildren();

  const metricSel = h("select", { "aria-label": "Metric to chart" }, Object.entries(catalog).map(([k, m]) =>
    h("option", { value: k, selected: k === "match_share" }, m.label)));
  const chartEl = h("div", { class: "chart" });
  const ok = results.filter((r) => r.p);
  const rows = Object.entries(catalog).map(([k, m]) => {
    const r = { metric: m.label };
    ok.forEach((x, i) => { r["a" + i] = x.p.metrics[k]; r["f" + i] = fmt(x.p.metrics[k], m.kind); });
    return r;
  });
  const cols = [{ key: "metric", label: "Metric" }, ...ok.map((x, i) => ({ key: "f" + i, label: x.label }))];

  view.append(
    markets.length < 2 ? h("div", { class: "notice small" }, "Only one place is selected. Press “Change filters” above and tick more to compare them.") : "",
    results.filter((r) => r.error).map((r) => h("div", { class: "notice small" }, `${r.label}: ${r.error}`)),
    h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Chart a metric"), metricSel), chartEl),
    h("div", { class: "card", style: "margin-top:16px" }, h("div", { class: "card-head" }, h("h3", {}, "All metrics"),
      h("button", { onclick: () => downloadCSV("comparison.csv", rows, [{ key: "metric", label: "Metric" }, ...ok.map((x, i) => ({ key: "a" + i, label: x.label }))]) }, "Download CSV")),
      table(rows, cols)));

  const draw = () => {
    const k = metricSel.value, m = catalog[k];
    plot(chartEl, [{ type: "bar", x: ok.map((x) => x.label), y: ok.map((x) => x.p.metrics[k]),
      marker: { color: seriesColor(0) }, text: ok.map((x) => fmt(x.p.metrics[k], m.kind)), textposition: "outside",
      cliponaxis: false, hovertemplate: "%{x}: %{text}<extra></extra>" }],
      { yaxis: { title: { text: m.label }, rangemode: "tozero" }, xaxis: { gridcolor: "rgba(0,0,0,0)" }, margin: { l: 10, r: 10, t: 24, b: 10 } });
  };
  metricSel.addEventListener("change", draw);
  draw();
}
