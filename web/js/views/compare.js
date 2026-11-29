// Compare: side-by-side profile of up to eight saved areas.
import { api, card, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { plot, seriesColor } from "../charts.js";

export default async function compare(view, { rerender }) {
  const list = store.get("compare", []);
  if (!list.length) {
    view.append(h("div", { class: "notice" },
      "Pick an area in the header and press “+ Compare”. Add a few candidate locations (counties, ZIPs or states) to see them side by side."));
    return;
  }
  view.append(loading("Loading saved areas…"));
  const catalog = await api("/api/metrics");
  const results = await Promise.all(list.map((a) => {
    const { label, ...params } = a;
    return api("/api/profile", params).then((d) => ({ label, p: d.area })).catch((e) => ({ label, error: e.message }));
  }));
  view.replaceChildren();

  const metricSel = h("select", { "aria-label": "Metric to chart" }, Object.entries(catalog).map(([k, m]) =>
    h("option", { value: k, selected: k === "median_hh_income" }, m.label)));
  const chartEl = h("div", { class: "chart" });
  const ok = results.filter((r) => r.p);
  const rows = Object.entries(catalog).map(([k, m]) => {
    const r = { metric: m.label };
    ok.forEach((x, i) => { r["a" + i] = x.p.metrics[k]; r["f" + i] = fmt(x.p.metrics[k], m.kind); });
    return r;
  });
  const cols = [{ key: "metric", label: "Metric" }, ...ok.map((x, i) => ({ key: "f" + i, label: x.label }))];

  view.append(
    h("div", { class: "toolbar" }, h("span", { class: "muted" }, `${list.length} saved area${list.length > 1 ? "s" : ""}`),
      h("button", { onclick: () => { store.set("compare", []); rerender(); } }, "Clear all")),
    results.filter((r) => r.error).map((r) => h("div", { class: "notice small" }, `${r.label}: ${r.error}`)),
    h("div", { class: "grid cols-2" },
      h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Chart a metric"), metricSel), chartEl),
      h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Saved areas"),
        h("button", { onclick: () => downloadCSV("comparison.csv", rows, [{ key: "metric", label: "Metric" }, ...ok.map((x, i) => ({ key: "a" + i, label: x.label }))]) }, "Download CSV")),
        h("ul", {}, list.map((a, i) => h("li", {}, a.label, " ",
          h("button", { class: "icon-btn small", "aria-label": `Remove ${a.label}`, onclick: () => { list.splice(i, 1); store.set("compare", list); rerender(); } }, "×")))))),
    h("div", { style: "margin-top:16px" }, card("All metrics", null, table(rows, cols))));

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
