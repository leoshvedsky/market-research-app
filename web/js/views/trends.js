// Trends: how the local economy has moved (BLS unemployment, BEA income, FRED series).
import { api, card, fmt, h, loading } from "../util.js";
import { lineChart } from "../charts.js";

export default async function trends(view, { params, state }) {
  if (params.level === "zip") {
    view.append(h("div", { class: "notice" },
      "Time series from BLS, BEA and FRED are published for counties, states and the nation, not ZIP codes. Switch the picker to the county that contains this ZIP."));
    return;
  }
  const keys = state.status?.keys || {};
  const blsBox = h("div", {}), beaBox = h("div", {}), fredBox = h("div", {});
  view.append(blsBox, beaBox, fredBox);
  await Promise.all([bls(blsBox, params), bea(beaBox, params, keys), fred(fredBox, params, keys)]);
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
