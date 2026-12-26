// Profiles: size the addressable market for a customer profile (age x income) in each place.
import { api, card, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { choropleth, groupedBars, plot, seriesColor } from "../charts.js";
import { countyShapes } from "./map.js";

const MEASURES = {
  matched: { label: "Addressable households", kind: "count" },
  share: { label: "Share of local households", kind: "pct" },
  index: { label: "Concentration (US = 100)", kind: "count" },
  per_estab: { label: "Addressable households per business", kind: "count" },
};
const LEAN = [["premium", "Premium-leaning goods", 0], ["neutral", "In between", 2], ["everyday", "Everyday goods", 1]]; // name, series color

export default async function profiles(view, { params, state }) {
  view.append(loading("Loading profiles…"));
  const cat = await api("/api/profiles/catalog");
  const saved = store.get("profile", { ...cat.segments[0], measure: "matched", scope: "county" });
  const stateName = state.states.find((s) => s.fips === state.state)?.name || "selected state";

  const option = (value, label, current) => h("option", { value, selected: value === current }, label);
  const segment = h("select", { "aria-label": "Customer profile" },
    cat.segments.map((s) => option(s.key, s.label, saved.key)), option("custom", "Custom", saved.key));
  const measure = h("select", { "aria-label": "Measure" }, Object.entries(MEASURES).map(([k, m]) => option(k, m.label, saved.measure)));
  const scope = h("select", { "aria-label": "Scope" },
    option("county", `Counties in ${stateName}`, saved.scope), option("state", "All states", saved.scope));
  const chips = (items, on) => h("div", { class: "checks" }, items.map((it) =>
    h("label", { class: "chip" }, h("input", { type: "checkbox", value: it.key, checked: on.includes(it.key) }), it.label)));
  const ageBox = chips(cat.ages, saved.ages), incBox = chips(cat.incomes, saved.incomes);
  const labelled = (text, el) => h("label", {}, h("span", { class: "muted small" }, text), el);

  const tiles = h("div", { class: "kpis", style: "margin-top:16px" });
  const mapEl = h("div", { class: "chart map" }), rankBox = h("div", {}), csvBtn = h("button", {}, "Download CSV");
  const hoods = h("div", { style: "margin-top:16px" });
  const leanEl = h("div", { class: "chart tall" });
  const define = (term, note, text) => [h("dt", {}, term, note ? h("span", { class: "muted small" }, ` · ${note}`) : null), h("dd", {}, text)];
  const definitions = h("div", { class: "grid cols-2", style: "margin-top:16px" },
    card("Customer profiles", "the presets you can pick above", h("dl", { class: "sources" },
      cat.segments.map((s) => define(s.label, null, s.about)),
      define("Custom", null, "Any mix of the age and income boxes you tick.")),
      h("p", { class: "small muted" }, "Age is the householder's: the person, or one of the people, whose name is on the home. Income is for the whole household, before taxes.")),
    card("Neighborhood groups", "kinds of place, from the US Geodemographic Classification", h("dl", { class: "sources" },
      cat.groups.map((g) => define(g.name, `${fmt(g.us, "pct")} of US households, ${fmt(g.premium, "pct")} of them earn $150k+`, g.about))),
      h("p", { class: "small muted" }, "Short summaries of the authors' longer descriptions. They describe what is typical of an area; individual households differ. The authors chose the names, with AI help. Percentages: Census, 2020-2024.")));
  const aboutEl = h("span", { class: "muted small" });
  view.replaceChildren(
    h("div", { class: "card" },
      h("div", { class: "toolbar" }, labelled("Customer profile", segment), aboutEl,
        h("button", { onclick: () => definitions.scrollIntoView({ behavior: "smooth" }) }, "All definitions")),
      h("div", { class: "grid cols-2" },
        h("div", {}, h("div", { class: "muted small" }, "Age of householder"), ageBox),
        h("div", {}, h("div", { class: "muted small" }, "Household income"), incBox))),
    tiles,
    h("div", { class: "toolbar" }, labelled("Show", measure), scope),
    h("div", { class: "grid cols-2" }, card("Where they are", "Darker = higher", mapEl),
      h("div", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Rankings"), csvBtn), rankBox)),
    hoods,
    definitions,
    h("div", { class: "grid cols-2", style: "margin-top:16px" },
      card("What these households buy more of", "spending vs the average US household; 1.0 = average (national figures)", leanEl),
      card("How these numbers are built", null, h("ul", { class: "small muted" },
        h("li", {}, "Addressable households = households whose age and income fit the profile. They could buy; it does not say how many will."),
        h("li", {}, "They come from one Census table that counts age and income together (B19037), so nothing is assumed about how the two overlap."),
        h("li", {}, "Goods chart: average US spending (BLS) for the profile's income ranges; age is not included, and food is left out. Luggage is a small survey item, so read it as approximate. “Premium-leaning” goods take a bigger share of higher budgets. No free source shows whether people buy the premium or the budget version of the same product."),
        h("li", {}, "± is the Census 90% margin of error. “Low” reliability means the count is too uncertain to rank on."),
        h("li", {}, "The $60-75k Census range crosses the BLS $70k boundary, so it is split two thirds / one third."),
        h("li", {}, "The profile presets and the premium cut-offs (above 1.1, below 0.9) are this app's choices, not official definitions."))))
  );

  const pick = (box) => [...box.querySelectorAll("input:checked")].map((i) => i.value);
  const tile = (label, value, sub) => h("div", { class: "kpi" }, h("div", { class: "label" }, label),
    h("div", { class: "value" }, value), h("div", { class: "bench" }, sub));
  let turn = 0;

  async function drawNeighborhoods(query, mine) {
    if (params.level !== "county") {
      hoods.replaceChildren(h("div", { class: "notice small" }, "Pick a county at the top to see which kinds of neighborhood these households live in."));
      return;
    }
    hoods.replaceChildren(loading("Loading neighborhoods (large counties take a few seconds)…"));
    try {
      const d = await api("/api/profiles/neighborhoods", { ...query, state: params.state, county: params.county });
      if (mine !== turn) return;
      const el = h("div", { class: "chart" });
      hoods.replaceChildren(h("div", { class: "grid cols-2" },
        card("Kinds of neighborhood", "share of all households vs share of addressable households", el),
        card("Profile by neighborhood group", "open alternative to PRIZM, from 2016-2020 data", table(d.groups, [
          { key: "name", label: "Neighborhood group" }, { key: "households", label: "Households", kind: "count" },
          { key: "matched", label: "Addressable", kind: "count" }, { key: "match_rate", label: "Share addressable", kind: "pct" }]))));
      await groupedBars(el, d.groups.map((g) => g.name), [
        { name: "All households", values: d.groups.map((g) => g.share_of_households), color: 2 },
        { name: "Addressable households", values: d.groups.map((g) => g.share_of_matched), color: 0 }], { kind: "pct", horizontal: true });
    } catch (e) {
      if (mine === turn) hoods.replaceChildren(h("div", { class: "notice" }, e.message));
    }
  }

  function drawGoods(multiples) {
    const goods = cat.categories.filter((c) => c.lean && !c.food && multiples[c.code] != null)
      .sort((a, b) => multiples[b.code] - multiples[a.code]);
    return plot(leanEl, LEAN.map(([key, name, color]) => {
      const mine = goods.filter((c) => c.lean === key);
      return { type: "bar", orientation: "h", name, y: mine.map((c) => c.label), x: mine.map((c) => multiples[c.code]),
        marker: { color: seriesColor(color) }, hovertemplate: "%{y}: %{x:.1f}× the US average<extra></extra>" };
    }), { barmode: "overlay", xaxis: { ticksuffix: "×", rangemode: "tozero" },
      yaxis: { categoryorder: "array", categoryarray: goods.map((c) => c.label).reverse(), gridcolor: "rgba(0,0,0,0)" } });
  }

  async function update() {
    const mine = ++turn;
    aboutEl.textContent = cat.segments.find((s) => s.key === segment.value)?.about || "Your own mix of ages and incomes.";
    const ages = pick(ageBox), incomes = pick(incBox);
    if (!ages.length || !incomes.length) {
      tiles.replaceChildren(h("div", { class: "notice" }, "Pick at least one age and one income range."));
      mapEl.replaceChildren(); rankBox.replaceChildren(); hoods.replaceChildren();
      return;
    }
    store.set("profile", { key: segment.value, ages, incomes, measure: measure.value, scope: scope.value });
    const query = { ages: ages.join(","), incomes: incomes.join(",") };
    drawNeighborhoods(query, mine);
    mapEl.replaceChildren(loading()); rankBox.replaceChildren(); tiles.replaceChildren();
    try {
      const where = { level: scope.value, state: scope.value === "county" ? state.state : undefined };
      const [d, biz] = await Promise.all([api("/api/profiles/overlay", { ...query, ...where }),
        api("/api/business/map", { naics: state.naics, ...where }).catch(() => null)]); // competitors are optional here
      if (mine !== turn) return;
      const postal = Object.fromEntries(state.states.map((s) => [s.fips, s.postal]));
      const estab = Object.fromEntries((biz?.rows || []).map((r) => [r.fips, r.estab]));
      const rows = d.rows.map((r) => ({ ...r, name: r.name.split(",")[0], postal: postal[r.fips], estab: estab[r.fips] ?? null,
        per_estab: estab[r.fips] ? r.matched / estab[r.fips] : null, reliability: r.reliable ? "OK" : "Low" }));

      const here = rows.find((r) => r.fips === (scope.value === "county" ? params.state + params.county : params.state));
      tiles.replaceChildren(...(here ? [
        tile("Addressable households", fmt(here.matched, "count"), `± ${fmt(here.moe, "count")}, ${here.name}`),
        tile("Share of households", fmt(here.share, "pct"), `US ${fmt(d.us_share, "pct")}, index ${fmt(here.index, "count")}`),
        tile(`Share of the ${scope.value === "county" ? stateName : "US"} market`, fmt(here.market_share, "pct"), `of ${fmt(d.market, "count")} addressable households`),
        tile("Addressable households per business", fmt(here.per_estab, "count"),
          here.estab ? `${fmt(here.estab, "count")} in NAICS ${state.naics}` : `no count for NAICS ${state.naics}`),
      ] : [h("div", { class: "notice small" }, `US share for this profile: ${fmt(d.us_share, "pct")}. Pick a state or county at the top to see its figures here.`)]));

      drawGoods(d.goods);
      const m = MEASURES[measure.value];
      mapEl.replaceChildren();
      const geojson = scope.value === "county" ? await countyShapes() : null;
      if (mine !== turn) return;
      await choropleth(mapEl, rows, { level: scope.value, valueKey: measure.value, kind: m.kind, label: m.label, geojson });
      const ranked = rows.filter((r) => r[measure.value] != null).sort((a, b) => b[measure.value] - a[measure.value])
        .map((r, i) => ({ rank: i + 1, ...r }));
      const cols = [{ key: "rank", label: "#" }, { key: "name", label: "Area" }, { key: "matched", label: "Addressable", kind: "count" }, { key: "moe", label: "±", kind: "count" },
        { key: "market_share", label: "Of market", kind: "pct" }, { key: "share", label: "Of local", kind: "pct" }, { key: "index", label: "US = 100", kind: "count" }, { key: "per_estab", label: "Per business", kind: "count" },
        { key: "reliability", label: "Reliability" }];
      rankBox.replaceChildren(table(ranked, cols));
      csvBtn.onclick = () => downloadCSV(`profile-${segment.value}-${scope.value}.csv`, ranked, cols);
    } catch (e) {
      if (mine === turn) mapEl.replaceChildren(h("div", { class: "notice" }, e.message));
    }
  }

  segment.addEventListener("change", () => {
    const s = cat.segments.find((x) => x.key === segment.value);
    if (s) for (const [box, keys] of [[ageBox, s.ages], [incBox, s.incomes]]) box.querySelectorAll("input").forEach((i) => { i.checked = keys.includes(i.value); });
    update();
  });
  [ageBox, incBox].forEach((box) => box.addEventListener("change", () => { segment.value = "custom"; update(); }));
  [measure, scope].forEach((el) => el.addEventListener("change", update));
  await update();
}
