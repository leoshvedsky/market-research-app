// Trends: how the local economy has moved (BLS unemployment, BEA income, FRED series),
// how consumers feel (sentiment) and what they search for (Google Trends embeds).
import { api, card, fmt, h, loading, store } from "../util.js";
import { lineChart } from "../charts.js";

export default async function trends(view, { params, state }) {
  const keys = state.status?.keys || {};
  const moodBox = h("div", {}), searchBox = h("div", {});
  if (params.level === "zip") {
    view.append(h("div", { class: "notice" },
      "Time series from BLS, BEA and FRED are published for counties, states and the nation, not ZIP codes. Switch the picker to the county that contains this ZIP. National sentiment and search interest are below."));
    view.append(moodBox, searchBox);
    search(searchBox, params, state);
    await mood(moodBox, keys);
    return;
  }
  const blsBox = h("div", {}), beaBox = h("div", {}), fredBox = h("div", {});
  view.append(blsBox, moodBox, searchBox, beaBox, fredBox);
  search(searchBox, params, state);
  await Promise.all([mood(moodBox, keys), bls(blsBox, params), bea(beaBox, params, keys), fred(fredBox, params, keys)]);
}

const MOOD = [
  { id: "UMCSENT", title: "Consumer sentiment", kind: "num", unit: "index, 1966 = 100" },
  { id: "MICH", title: "Expected inflation, next 12 months", kind: "pct", unit: "median answer" },
  { id: "PSAVERT", title: "Personal saving rate", kind: "pct", unit: "% of disposable income" },
];

/** National consumer mood. No agency publishes a free county or state version. */
async function mood(box, keys) {
  const head = h("h2", { style: "margin-top:20px" }, "Consumer sentiment");
  if (!keys.fred) {
    box.replaceChildren(head, h("div", { class: "notice small" },
      "Add a free FRED_API_KEY to .env to see consumer sentiment, expected inflation and the saving rate."));
    return;
  }
  box.replaceChildren(head, loading("Loading consumer sentiment…"));
  const results = await Promise.allSettled(MOOD.map((m) => api("/api/trends/fred", { series_id: m.id })));
  const draw = [];
  const cards = MOOD.map((m, i) => {
    const r = results[i];
    if (r.status === "rejected" || !r.value.points.length) {
      return card(m.title, "", h("div", { class: "notice small" }, r.reason?.message || "No data returned."));
    }
    const pts = r.value.points, last = pts.at(-1);
    const yearAgo = pts.find((p) => p.date === `${Number(last.date.slice(0, 4)) - 1}${last.date.slice(4)}`);
    const el = h("div", { class: "chart short" });
    draw.push(() => lineChart(el, [{ name: m.title, points: pts }], { kind: m.kind === "num" ? "dec" : m.kind }));
    return card(m.title, m.unit, h("div", { class: "stat-big" }, fmt(last.value, m.kind)),
      h("div", { class: "muted small" }, `${last.date.slice(0, 7)}${yearAgo ? `, ${fmt(yearAgo.value, m.kind)} a year earlier` : ""}`), el);
  });
  box.replaceChildren(head, h("p", { class: "muted small" }, "United States only. These surveys are not published for states or counties."),
    h("div", { class: "grid cols-3" }, cards));
  draw.forEach((d) => d());
}

const SPANS = [["today 12-m", "Past 12 months"], ["today 5-y", "Past 5 years"], ["today 3-m", "Past 90 days"], ["all", "Since 2004"]];

/** Google's own embeddable charts. Google has no open API, so nothing is fetched or stored here. */
function search(box, params, state) {
  const postal = params.state ? state.states.find((s) => s.fips === params.state)?.postal : null;
  const geo = postal ? `US-${postal}` : "US";
  const place = postal ? state.states.find((s) => s.postal === postal).name : "United States";
  const terms = h("input", { type: "text", value: store.get("searchTerms", ""), maxlength: "200", style: "width:min(420px, 100%)",
    placeholder: "e.g. coffee shop, bakery", "aria-label": "Search terms, separated by commas" });
  const span = h("select", { "aria-label": "Time range" }, SPANS.map(([v, l]) => h("option", { value: v }, l)));
  const out = h("div", {});
  const show = (e) => {
    e.preventDefault();
    const list = terms.value.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 5);
    if (!list.length) { terms.focus(); return; }
    store.set("searchTerms", list.join(", "));
    const req = { comparisonItem: list.map((keyword) => ({ keyword, geo, time: span.value })), category: 0, property: "" };
    const link = `https://trends.google.com/trends/explore?${new URLSearchParams({ date: span.value, geo, q: list.join(",") })}`;
    const frame = (widget, title) => h("iframe", { class: "embed", title, loading: "lazy", referrerpolicy: "no-referrer",
      src: `https://trends.google.com/trends/embed/explore/${widget}?${new URLSearchParams({ req: JSON.stringify(req), tz: String(new Date().getTimezoneOffset()) })}` });
    out.replaceChildren(
      h("div", { class: "grid cols-2" }, frame("TIMESERIES", `Search interest over time, ${place}`), frame("GEO_MAP", `Search interest by area, ${place}`)),
      h("p", { class: "muted small" }, "Charts blank or refused? ",
        h("a", { href: link, target: "_blank", rel: "noopener" }, "Open this search in Google Trends"), ", where you can also download a CSV."));
  };
  box.replaceChildren(h("div", { class: "card", style: "margin-top:16px" },
    h("div", { class: "card-head" }, h("h3", {}, `Search interest, ${place}`), h("span", { class: "muted small" }, "Google Trends")),
    h("form", { class: "toolbar", onsubmit: show }, terms, span, h("button", { type: "submit" }, "Show")),
    h("p", { class: "muted small" }, "Up to five terms, separated by commas. Values are relative (0 to 100), not search counts. ",
      params.level === "county" ? "Google has no county data, so this shows the whole state. " : params.level === "zip" ? "Google has no ZIP data, so this shows the nation. " : "",
      "Pressing Show sends your terms to Google."),
    out));
}

async function bls(box, params) {
  box.append(loading("Loading BLS unemployment…"));
  try {
    const d = await api("/api/trends/bls", { ...params, years: 10 });
    const ur = d.series.unemployment_rate || [], lf = d.series.labor_force || [];
    const urEl = h("div", { class: "chart" }), lfEl = h("div", { class: "chart" });
    const last = ur.at(-1), lastLf = lf.at(-1);
    box.replaceChildren(h("div", { class: "grid cols-2" },
      card("Unemployment rate", last ? `Latest ${last.date.slice(0, 7)}: ${fmt(last.value, "pct")} (not seasonally adjusted for counties)` : "", urEl),
      card("Labor force", lastLf ? `Latest: ${fmt(lastLf.value, "count")} people` : "", lfEl)));
    lineChart(urEl, [{ name: "Unemployment rate", points: ur }], { kind: "pct" });
    lineChart(lfEl, [{ name: "Labor force", points: lf }], { kind: "count" });
  } catch (e) {
    box.replaceChildren(h("div", { class: "notice" }, `BLS: ${e.message}`));
  }
}

async function bea(box, params, keys) {
  if (!keys.bea) {
    box.replaceChildren(h("div", { class: "notice small", style: "margin-top:16px" },
      "Add a free BEA_API_KEY to .env to see personal income, per capita income and GDP history here."));
    return;
  }
  box.append(loading("Loading BEA regional accounts…"));
  try {
    const d = await api("/api/trends/bea", params);
    const cards = Object.values(d).filter((s) => s.points?.length).map((s) => {
      const el = h("div", { class: "chart" });
      requestAnimationFrame(() => lineChart(el, [{ name: s.label, points: s.points }],
        { kind: s.label.includes("$") && !s.label.includes("thousands") ? "money" : "count" }));
      return card(s.label, `Latest ${s.points.at(-1).date.slice(0, 4)}: ${fmt(s.points.at(-1).value, "count")}`, el);
    });
    box.replaceChildren(h("div", { class: "grid cols-2", style: "margin-top:16px" }, cards));
  } catch (e) {
    box.replaceChildren(h("div", { class: "notice" }, `BEA: ${e.message}`));
  }
}

async function fred(box, params, keys) {
  if (!keys.fred) {
    box.replaceChildren(h("div", { class: "notice small", style: "margin-top:16px" },
      "Add a free FRED_API_KEY to .env to chart state and national series (house prices, permits, retail sales, consumer sentiment and any other FRED series)."));
    return;
  }
  const presets = await api("/api/trends/fred/presets", params);
  const select = h("select", { "aria-label": "FRED series" }, presets.map((p) => h("option", { value: p.id }, p.label)));
  const custom = h("input", { type: "text", placeholder: "or any FRED series ID", style: "width:200px" });
  const el = h("div", { class: "chart" });
  const title = h("span", { class: "muted small" });
  const draw = async (id) => {
    el.replaceChildren(loading());
    try {
      const s = await api("/api/trends/fred", { series_id: id });
      title.textContent = `${s.title} (${s.units}, ${s.frequency})`;
      el.replaceChildren();
      lineChart(el, [{ name: s.id, points: s.points }]);
    } catch (e) {
      el.replaceChildren(h("div", { class: "notice" }, e.message));
    }
  };
  box.replaceChildren(h("div", { class: "card", style: "margin-top:16px" },
    h("div", { class: "card-head" }, h("h3", {}, "FRED economic series"), title),
    h("div", { class: "toolbar" }, select, custom, h("button", { onclick: () => custom.value && draw(custom.value) }, "Chart")),
    el));
  select.addEventListener("change", () => draw(select.value));
  await draw(select.value);
}
