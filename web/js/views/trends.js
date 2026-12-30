// Trends: how the local economy has moved (BLS unemployment, BEA income, FRED series),
// how household spending has grown (BLS), how consumers feel (sentiment) and what they search for (Google Trends).
import { api, card, defineLink, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { groupedBars, lineChart } from "../charts.js";
import { FIT, priceLine } from "../prices.js";
import { parseTrendsCSV } from "../trendscsv.js";

export default async function trends(view, { params, state }) {
  const keys = state.status?.keys || {};
  const spendBox = h("div", {}), moodBox = h("div", {}), searchBox = h("div", {});
  if (params.level === "zip") {
    view.append(h("div", { class: "notice" },
      "Time series from BLS, BEA and FRED are published for counties, states and the nation, not ZIP codes. To see them, add the county that contains this ZIP in the filters. National spending, sentiment and search interest are below."));
    view.append(spendBox, moodBox, searchBox);
    search(searchBox, params, state);
    await Promise.all([spend(spendBox), mood(moodBox, keys)]);
    return;
  }
  const blsBox = h("div", {}), beaBox = h("div", {}), fredBox = h("div", {});
  view.append(spendBox, blsBox, moodBox, searchBox, beaBox, fredBox);
  search(searchBox, params, state);
  await Promise.all([spend(spendBox), mood(moodBox, keys), bls(blsBox, params), bea(beaBox, params, keys), fred(fredBox, params, keys)]);
}

const US = 2, OWN = 1; // series colors: US benchmark, the category's own prices

/** 20 years of US household spending by category (BLS), with growth and CAGR. */
async function spend(box) {
  const head = h("h2", {}, "Household spending over time");
  box.replaceChildren(head, loading("Loading spending history…"));
  let d;
  try {
    d = await api("/api/spending/trend");
  } catch (e) {
    box.replaceChildren(head, h("div", { class: "notice" }, `Spending history: ${e.message}`));
    return;
  }
  const signed = (v) => `${v > 0 ? "+" : ""}${fmt(v, "pct")}`;
  const saved = store.get("trendGood", "430130");
  const pick = h("select", { "aria-label": "Spending category" }, d.rows.map((r) =>
    h("option", { value: r.code, selected: r.code === saved }, r.label)));
  const basis = h("select", { "aria-label": "Dollars" },
    h("option", { value: "" }, "Dollars as spent"),
    h("option", { value: "real_", selected: store.get("trendBasis", "") === "real_" }, `After overall inflation (${d.end} dollars)`),
    h("option", { value: "own_", selected: store.get("trendBasis", "") === "own_" }, "After the category's own price change"));
  const phrase = { "": "", real_: ", after overall inflation", own_: ", after the category's own price change" };
  const cagrOut = h("div", { class: "stat-big" }), note = h("p", { class: "muted small" });
  const priceOut = h("p", {}), priceNote = h("p", { class: "muted small" }), priceEl = h("div", { class: "chart short" });
  const lineEl = h("div", { class: "chart" }), yearEl = h("div", { class: "chart short" }), rankEl = h("div", { class: "chart", style: "height:640px" });
  const define = h("span", {});
  const rankSub = h("span", { class: "muted small" });

  const draw = () => {
    const r = d.rows.find((x) => x.code === pick.value), pre = basis.value;
    store.set("trendGood", r.code); store.set("trendBasis", pre);
    const first = r.points[0], last = r.points.at(-1), key = { "": "value", real_: "real", own_: "own" }[pre];
    const ownIndex = r.price.code !== "SA0";
    // Without an index of its own, a category falls back to overall inflation, so say that instead.
    const said = pre === "own_" && !ownIndex ? phrase.real_ : phrase[pre];
    define.replaceChildren(defineLink(`bls:${r.code}`));
    cagrOut.textContent = `${signed(r[`${pre}cagr_pct`])} a year`;
    note.textContent = `Compound annual growth rate (CAGR), ${r.from_year} to ${r.to_year}${said}. `
      + `Average household spending went from ${fmt(first[key], "money")} to ${fmt(last[key], "money")}, ${signed(r[`${pre}growth_pct`])} in total. `
      + ["", "real_", "own_"].filter((b) => b !== pre && (ownIndex || b !== (pre === "own_" ? "real_" : "own_"))).map((b) => `${{ "": "In dollars as spent", real_: "After overall inflation", own_: "After the category's own price change" }[b]}, the CAGR is ${signed(r[`${b}cagr_pct`])}.`).join(" ")
      + (r.from_year > d.start ? ` BLS has no earlier figures for this category, so it covers ${r.to_year - r.from_year} years, not ${d.years}.` : "")
      + (r.avg_years ? ` Each point averages ${r.avg_years} years, because few households buy in any one year.` : "");
    lineChart(lineEl, [
      { name: "Dollars as spent", color: US, points: r.points.map((p) => ({ date: `${p.year}-01-01`, value: p.value })) },
      { name: "After overall inflation", color: US, dash: "dot", points: r.points.map((p) => ({ date: `${p.year}-01-01`, value: p.real })) },
      ...(ownIndex ? [{ name: "After its own price change", color: OWN, dash: "dash", points: r.points.map((p) => ({ date: `${p.year}-01-01`, value: p.own })) }] : []),
    ], { kind: "money", yearly: true, yTitle: "$ per household" });
    priceOut.textContent = ownIndex
      ? `Prices in this category: ${signed(r.price_growth_pct)} from ${r.from_year} to ${r.to_year} (${signed(r.price_cagr_pct)} a year). Prices overall: ${signed(r.overall_growth_pct)} (${signed(r.overall_cagr_pct)} a year).`
      : `Prices overall: ${signed(r.overall_growth_pct)} from ${r.from_year} to ${r.to_year} (${signed(r.overall_cagr_pct)} a year).`;
    priceNote.replaceChildren(...priceLine(r.price).filter(Boolean));
    const priced = (k) => r.price_points.map((p) => ({ date: `${p.year}-01-01`, value: p[k] }));
    lineChart(priceEl, [
      { name: "Prices overall", color: US, points: priced("overall") },
      ...(ownIndex ? [{ name: r.price.title, color: OWN, points: priced("own") }] : []),
    ], { yearly: true, yTitle: `${r.from_year} = 100` });
    const yearly = r.points.filter((p) => p.change_pct != null);
    groupedBars(yearEl, yearly.map((p) => String(p.year)),
      [{ name: "Change from the year before", color: US, values: yearly.map((p) => p[`${pre}change_pct`]) }]);
    const ranked = d.rows.filter((x) => !x.food && x[`${pre}cagr_pct`] != null).sort((a, b) => b[`${pre}cagr_pct`] - a[`${pre}cagr_pct`]);
    rankSub.textContent = `CAGR, ${d.start} to ${d.end}${phrase[pre] || ", dollars as spent"}`;
    groupedBars(rankEl, ranked.map((x) => x.from_year > d.start ? `${x.label}, from ${x.from_year}` : x.label), [{ name: "CAGR", color: US, values: ranked.map((x) => x[`${pre}cagr_pct`]) }], { horizontal: true });
  };

  const rows = d.rows.map((r) => ({ ...r, name: r.part_of && r.part_of !== "TOTALEXP" ? `– ${r.label}` : r.label,
    span: `${r.from_year} to ${r.to_year}`, first: r.points[0]?.value, last: r.points.at(-1)?.value,
    index: r.price.fit === "none" ? "None, uses overall" : `${r.price.title} (${r.price.code})`, fit: FIT[r.price.fit] }));
  const cols = [
    { key: "name", label: "Category" }, { key: "span", label: "Years" }, { key: "first", label: "First year", kind: "money" }, { key: "last", label: "Last year", kind: "money" },
    { key: "growth_pct", label: "Total change", kind: "pct" }, { key: "cagr_pct", label: "CAGR", kind: "pct" },
    { key: "real_cagr_pct", label: "CAGR after inflation", kind: "pct" }, { key: "own_cagr_pct", label: "CAGR after own prices", kind: "pct" },
    { key: "price_cagr_pct", label: "Own prices, a year", kind: "pct" }, { key: "fit", label: "Index fit" }, { key: "index", label: "Price index (CPI)" },
  ];
  const years = Array.from({ length: d.end - d.start + 1 }, (_, i) => d.start + i);
  const csvRows = rows.map((r) => ({ ...r, ...Object.fromEntries(r.points.map((p) => [`y${p.year}`, p.value])) }));
  const save = () => downloadCSV(`us-household-spending-${d.start}-${d.end}.csv`, csvRows,
    [{ key: "label", label: "Category" }, { key: "span", label: "Years compared" }, ...years.map((y) => ({ key: `y${y}`, label: String(y) })), ...cols.slice(4),
      { key: "real_growth_pct", label: "Total change after overall inflation" }, { key: "own_growth_pct", label: "Total change after own price change" },
      { key: "price_growth_pct", label: "Own prices, total change" }, { key: "overall_cagr_pct", label: "Overall prices, change a year" }]);

  box.replaceChildren(head,
    h("p", { class: "muted small" }, "US averages per household, not figures for the selected area. BLS does not publish spending for states or counties."),
    h("div", { class: "toolbar" }, pick, basis, define),
    h("div", { class: "grid cols-2" },
      card("Spending per year", "US average per household", cagrOut, note, lineEl, h("h3", {}, "Change from the year before"), yearEl),
      h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Which categories grew or shrank?"), rankSub), rankEl,
        h("p", { class: "muted small" }, "Food is only in the table below."))),
    h("div", { style: "margin-top:16px" }, card("Prices in the chosen category", "against prices overall",
      h("div", { class: "grid cols-2" }, h("div", {}, priceOut, priceNote), priceEl))),
    h("div", { class: "card", style: "margin:16px 0" },
      h("div", { class: "card-head" }, h("h3", {}, "Growth by category"), h("button", { onclick: save }, "Download CSV")),
      table(rows, cols),
      h("p", { class: "muted small" }, "CAGR compares only the first and last year, so an unusual year at either end moves it. After overall inflation shows whether spending outgrew prices in general. After own price change shows roughly whether households buy more of it. Read “Broader index” and “Partial match” rows as rough. Lines starting with a dash are part of a broader line above them.")));
  pick.addEventListener("change", draw);
  basis.addEventListener("change", draw);
  draw();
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

const MAX_TERMS = 3; // one per series color
const SPANS = [["today 12-m", "Past 12 months"], ["today 5-y", "Past 5 years"], ["today 3-m", "Past 90 days"], ["all", "Since 2004"]];

/** Google has no open API and refuses framed charts to new visitors, so this opens the search
 *  on Google Trends and charts the CSV the person downloads there. The file stays in the browser. */
function search(box, params, state) {
  const st = params.state ? state.states.find((s) => s.fips === params.state) : null;
  const geo = st ? `US-${st.postal}` : "US", place = st ? st.name : "United States";
  const terms = h("input", { type: "text", value: store.get("searchTerms", "luggage, carry on luggage, suitcase"), maxlength: "200", style: "width:min(360px, 100%)",
    placeholder: "e.g. luggage, carry on luggage", "aria-label": "Search terms, separated by commas" });
  const span = h("select", { "aria-label": "Time range" }, SPANS.map(([v, l]) => h("option", { value: v }, l)));
  const file = h("input", { type: "file", accept: ".csv,text/csv", "aria-label": "Google Trends CSV file" });
  const out = h("div", {});
  const open = (e) => {
    e.preventDefault();
    const list = terms.value.split(",").map((t) => t.trim()).filter(Boolean).slice(0, MAX_TERMS);
    if (!list.length) { terms.focus(); return; }
    store.set("searchTerms", list.join(", "));
    const q = Object.entries({ date: span.value, geo, q: list.join(",") }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    window.open(`https://trends.google.com/trends/explore?${q}`, "_blank", "noopener");
  };
  file.addEventListener("change", async () => {
    if (!file.files[0]) return;
    try {
      drawSearch(out, parseTrendsCSV(await file.files[0].text()));
    } catch (e) {
      out.replaceChildren(h("div", { class: "notice small" }, e.message));
    }
  });
  box.replaceChildren(h("div", { class: "card", style: "margin-top:16px" },
    h("div", { class: "card-head" }, h("h3", {}, `Search interest, ${place}`), h("span", { class: "muted small" }, "Google Trends")),
    h("form", { class: "toolbar", onsubmit: open }, h("strong", {}, "1."), terms, span, h("button", { type: "submit" }, "Open in Google Trends")),
    h("div", { class: "toolbar" }, h("strong", {}, "2."), h("label", {}, "Download a chart's CSV there, then load it here", file)),
    h("p", { class: "muted small" }, `Up to ${MAX_TERMS} terms, separated by commas. Values are relative (0 to 100), not search counts. `,
      params.level === "county" ? "Google has no county data, so this covers the whole state. " : params.level === "zip" ? "Google has no ZIP data, so this covers the nation. " : "",
      "Your terms go to Google when you open the search; the file you load stays on this computer."),
    out));
}

function drawSearch(out, { kind, terms, rows }) {
  const el = h("div", { class: "chart" });
  const shown = terms.slice(0, MAX_TERMS);
  const flat = rows.map((r) => ({ key: r.key, ...Object.fromEntries(r.values.map((v, i) => [`t${i}`, v])) }));
  out.replaceChildren(h("div", { class: "grid cols-2" }, el,
    table(kind === "time" ? flat.reverse() : flat, [{ key: "key", label: kind === "time" ? "Date" : "Area" },
      ...terms.map((t, i) => ({ key: `t${i}`, label: t, kind: "num" }))])));
  if (kind === "time") {
    lineChart(el, shown.map((name, i) => ({ name, points: rows.map((r) => ({ date: r.key.slice(0, 10), value: r.values[i] })) })), { yTitle: "relative interest" });
  } else {
    const top = [...rows].sort((a, b) => (b.values[0] ?? -1) - (a.values[0] ?? -1)).slice(0, 10);
    groupedBars(el, top.map((r) => r.key), shown.map((name, i) => ({ name, values: top.map((r) => r.values[i]) })), { kind: "num", horizontal: true });
  }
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
      title.replaceChildren(`${s.title} (${s.units}, ${s.frequency}) `, defineLink(`fred:${s.id}`));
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
