// Plotly wrappers that apply one consistent, theme-aware look to every chart.
import { cssVar, fmt, h } from "./util.js";

/** Series colors follow the entity: selected area, state benchmark, US benchmark. */
export const seriesColor = (i) => cssVar(`--series-${(i % 3) + 1}`);

function waitForPlotly() {
  if (window.Plotly) return Promise.resolve(window.Plotly);
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (window.Plotly) { clearInterval(iv); resolve(window.Plotly); }
      else if (Date.now() - t0 > 20000) { clearInterval(iv); reject(new Error("Chart library failed to load")); }
    }, 50);
  });
}

function baseLayout(extra = {}) {
  const text = cssVar("--text-primary"), muted = cssVar("--text-secondary"), grid = cssVar("--grid");
  const axis = { gridcolor: grid, zeroline: false, linecolor: grid, tickfont: { color: muted, size: 11 },
    title: { font: { color: muted, size: 12 } }, automargin: true };
  return {
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { family: getComputedStyle(document.body).fontFamily, color: text, size: 12 },
    margin: { l: 10, r: 10, t: 10, b: 10 },
    hoverlabel: { bgcolor: cssVar("--surface-1"), bordercolor: grid, font: { color: text } },
    legend: { orientation: "h", y: -0.18, font: { color: muted } },
    bargap: 0.25, bargroupgap: 0.08,
    ...extra,
    xaxis: { ...axis, ...(extra.xaxis || {}) },
    yaxis: { ...axis, ...(extra.yaxis || {}) },
  };
}

const config = { displaylogo: false, responsive: true,
  modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d", "toggleSpikelines"] };

export async function plot(el, traces, layout = {}) {
  try {
    const Plotly = await waitForPlotly();
    await Plotly.react(el, traces, baseLayout(layout), config);
  } catch (e) {
    el.replaceChildren(h("div", { class: "notice" }, e.message));
  }
}

/** Grouped bars comparing the area with its benchmarks. groups: [{name, values: [], color?}]
 *  `color` is a series index, for charts that skip a benchmark (color follows the entity). */
export function groupedBars(el, categories, groups, { kind = "pct", horizontal = false } = {}) {
  const suffix = kind === "pct" ? "%" : "", prefix = kind === "money" ? "$" : "";
  const digits = kind === "pct" ? ".1f" : kind === "money" ? ",.0f" : ".1f";
  const traces = groups.map((g, i) => ({
    type: "bar", name: g.name, orientation: horizontal ? "h" : "v",
    x: horizontal ? g.values : categories, y: horizontal ? categories : g.values,
    marker: { color: seriesColor(g.color ?? i), line: { color: cssVar("--surface-1"), width: 1 } },
    hovertemplate: `%{${horizontal ? "y" : "x"}}<br>${g.name}: ${prefix}%{${horizontal ? "x" : "y"}:${digits}}${suffix}<extra></extra>`,
  }));
  const valueAxis = { ticksuffix: suffix, tickprefix: prefix, rangemode: "tozero" };
  return plot(el, traces, horizontal
    ? { barmode: "group", xaxis: valueAxis, yaxis: { autorange: "reversed", gridcolor: "rgba(0,0,0,0)" }, showlegend: groups.length > 1 }
    : { barmode: "group", yaxis: valueAxis, xaxis: { gridcolor: "rgba(0,0,0,0)" }, showlegend: groups.length > 1 });
}

/** series: [{name, points: [{date, value}], color?, dash?}]. `yearly` is for one point a year. */
export function lineChart(el, series, { kind = "num", yTitle = "", yearly = false } = {}) {
  const traces = series.map((s, i) => ({
    type: "scatter", mode: "lines", name: s.name,
    x: s.points.map((p) => p.date), y: s.points.map((p) => p.value),
    line: { color: seriesColor(s.color ?? i), width: 2, dash: s.dash || "solid" },
    hovertemplate: `%{x|${yearly ? "%Y" : "%b %Y"}}<br>${s.name}: ${kind === "money" ? "$" : ""}%{y:,.${kind === "pct" || kind === "dec" ? 1 : 0}f}${kind === "pct" ? "%" : ""}<extra></extra>`,
  }));
  return plot(el, traces, {
    hovermode: "x unified", showlegend: series.length > 1,
    yaxis: { title: { text: yTitle }, ticksuffix: kind === "pct" ? "%" : "", tickprefix: kind === "money" ? "$" : "", ...(yearly ? { rangemode: "tozero" } : {}) },
    xaxis: { gridcolor: "rgba(0,0,0,0)", ...(yearly ? { hoverformat: "%Y" } : {}) },
  });
}

/** Choropleth for states (postal codes) or counties (5-digit FIPS + GeoJSON). */
export async function choropleth(el, rows, { level, valueKey = "value", kind = "num", label = "", geojson }) {
  // Start clean: a map reusing an element that held the other kind of map (states or counties) stays blank.
  window.Plotly?.purge(el);
  const usable = rows.filter((r) => r[valueKey] != null);
  const z = usable.map((r) => r[valueKey]);
  const trace = {
    type: "choropleth", z,
    text: usable.map((r) => `${r.name}<br>${label}: ${fmt(r[valueKey], kind)}`),
    hoverinfo: "text",
    colorscale: [[0, cssVar("--seq-low")], [1, cssVar("--seq-high")]],
    marker: { line: { color: cssVar("--surface-1"), width: level === "state" ? 1 : 0.4 } },
    colorbar: { thickness: 10, len: 0.8, outlinewidth: 0, tickfont: { color: cssVar("--text-secondary") },
      tickprefix: kind === "money" ? "$" : "", ticksuffix: kind === "pct" ? "%" : "" },
  };
  if (level === "state") {
    Object.assign(trace, { locationmode: "USA-states", locations: usable.map((r) => r.postal) });
  } else {
    Object.assign(trace, { geojson, featureidkey: "id", locations: usable.map((r) => r.fips) });
  }
  const geo = level === "state"
    ? { scope: "usa", bgcolor: "rgba(0,0,0,0)", showlakes: false, projection: { type: "albers usa" } }
    : { fitbounds: "locations", visible: false, bgcolor: "rgba(0,0,0,0)" };
  return plot(el, [trace], { geo, margin: { l: 0, r: 0, t: 0, b: 0 } });
}

export function legend(names) {
  return h("div", { class: "legend" }, names.map((n, i) => h("span", { style: `--c: ${seriesColor(i)}` }, n)));
}
