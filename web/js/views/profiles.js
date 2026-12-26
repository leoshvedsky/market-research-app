// Profiles: size the addressable market for a customer profile (age x income) in each place.
import { api, card, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { choropleth, groupedBars, plot, seriesColor } from "../charts.js";
import { eachMarket, isCounty, isState, isZip, scopeName, statesOf, withoutOverlaps } from "../markets.js";
import { countyShapes } from "./map.js";

const MEASURES = {
  matched: { label: "Addressable households", kind: "count" },
  share: { label: "Share of local households", kind: "pct" },
  index: { label: "Concentration (US = 100)", kind: "count" },
  per_estab: { label: "Addressable households per business", kind: "count" },
};
const LEAN = [["premium", "Premium-leaning goods", 0], ["neutral", "In between", 2], ["everyday", "Everyday goods", 1]]; // name, series color

export default async function profiles(view, { state, markets }) {
  view.append(loading("Loading profiles…"));
  const cat = await api("/api/profiles/catalog");
  const saved = store.get("profile", { ...cat.segments[0], measure: "matched", scope: "county" });
  const stateList = statesOf(markets, state.state), stateName = scopeName(stateList, state.states);
  const postal = Object.fromEntries(state.states.map((s) => [s.fips, s.postal]));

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
  const marketBox = h("div", {});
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
    marketBox,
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
    const counties = markets.filter(isCounty);
    if (!counties.length) {
      hoods.replaceChildren(h("div", { class: "notice small" }, "Select one or more counties to see which kinds of neighborhood these households live in."));
      return;
    }
    hoods.replaceChildren(loading("Loading neighborhoods (large counties take a few seconds)…"));
    try {
      const got = await eachMarket(counties, state.states, (k) =>
        api("/api/profiles/neighborhoods", { ...query, state: k.slice(0, 2), county: k.slice(2) }));
      if (mine !== turn) return;
      const ok = got.filter((g) => g.data), failed = got.filter((g) => g.error);
      if (!ok.length) throw new Error(failed[0].error);
      const d = combineGroups(ok.map((g) => g.data));
      const covers = ok.length === 1 ? ok[0].label : `${ok.length} counties combined`;
      const el = h("div", { class: "chart" });
      hoods.replaceChildren(h("div", { class: "grid cols-2" },
        card("Kinds of neighborhood", `${covers}: share of all households vs share of addressable households`, el),
        card("Profile by neighborhood group", "open alternative to PRIZM, from 2016-2020 data", table(d.groups, [
          { key: "name", label: "Neighborhood group" }, { key: "households", label: "Households", kind: "count" },
          { key: "matched", label: "Addressable", kind: "count" }, { key: "match_rate", label: "Share addressable", kind: "pct" }]))),
        failed.length ? h("p", { class: "muted small" }, `Not included: ${failed.map((f) => `${f.label} (${f.error})`).join("; ")}`) : "");
      await groupedBars(el, d.groups.map((g) => g.name), [
        { name: "All households", values: d.groups.map((g) => g.share_of_households), color: 2 },
        { name: "Addressable households", values: d.groups.map((g) => g.share_of_matched), color: 0 }], { kind: "pct", horizontal: true });
    } catch (e) {
      if (mine === turn) hoods.replaceChildren(h("div", { class: "notice" }, e.message));
    }
  }

  /** The selected markets one by one, plus their total without double counting. */
  function drawMarkets(byState, byCounty, usRows) {
    const national = byState.filter((r) => r.fips !== "72"); // Puerto Rico is not in the US totals
    const add = (list, name) => {
      const sum = (k, from = list) => from.reduce((s, r) => s + (r[k] || 0), 0);
      const counted = list.filter((r) => r.estab), households = sum("households"), matched = sum("matched");
      const share = households ? 100 * matched / households : null;
      return { name, households, matched, moe: Math.round(Math.sqrt(list.reduce((s, r) => s + (r.moe || 0) ** 2, 0))), share,
        index: share == null ? null : 100 * share / usRows.us_share, estab: counted.length ? sum("estab") : null,
        per_estab: counted.length ? sum("matched", counted) / sum("estab", counted) : null, uncounted: list.length - counted.length };
    };
    const find = (k) => (k === "us" ? { ...add(national, "United States"), fips: "us" } : (isState(k) ? byState : byCounty).find((r) => r.fips === k));
    const rows = markets.filter((k) => !isZip(k)).map(find).filter(Boolean);
    const { keys, dropped } = withoutOverlaps(markets.filter((k) => !isZip(k)));
    const inTotal = rows.filter((r) => keys.includes(r.fips));
    if (!inTotal.length) {
      tiles.replaceChildren(h("div", { class: "notice small" }, `US share for this profile: ${fmt(usRows.us_share, "pct")}. Select states or counties at the top to see their figures here. ZIP codes are not covered on this tab.`));
      marketBox.replaceChildren();
      return;
    }
    const total = inTotal.length === 1 ? inTotal[0] : add(inTotal, `Total, ${inTotal.length} markets`);
    const onlyCounties = inTotal.every((r) => isCounty(r.fips));
    const base = (onlyCounties ? byCounty.filter((r) => stateList.includes(r.fips.slice(0, 2))) : national).reduce((s, r) => s + r.matched, 0);
    tiles.replaceChildren(
      tile("Addressable households", fmt(total.matched, "count"), `± ${fmt(total.moe, "count")}, ${total.name}`),
      tile("Share of households", fmt(total.share, "pct"), `US ${fmt(usRows.us_share, "pct")}, index ${fmt(total.index, "count")}`),
      tile(`Share of the ${onlyCounties ? stateName : "US"} market`, fmt(base ? 100 * total.matched / base : null, "pct"), `of ${fmt(base, "count")} addressable households`),
      tile("Addressable households per business", fmt(total.per_estab, "count"), total.estab
        ? `${fmt(total.estab, "count")} in NAICS ${state.naics}${total.uncounted ? `; ${total.uncounted} market${total.uncounted > 1 ? "s" : ""} without a count left out` : ""}`
        : `no count for NAICS ${state.naics}`));
    if (markets.length < 2) { marketBox.replaceChildren(); return; }
    const cols = [{ key: "name", label: "Market" }, { key: "matched", label: "Addressable", kind: "count" }, { key: "moe", label: "±", kind: "count" },
      { key: "households", label: "All households", kind: "count" }, { key: "share", label: "Share", kind: "pct" }, { key: "index", label: "US = 100", kind: "count" },
      { key: "estab", label: "Businesses", kind: "count" }, { key: "per_estab", label: "Per business", kind: "count" }];
    const all = inTotal.length > 1 ? [...rows, total] : rows;
    const notes = [dropped, markets.some(isZip) ? "ZIP codes are not covered on this tab." : ""].filter(Boolean).join(" ");
    marketBox.replaceChildren(h("div", { class: "card", style: "margin-bottom:16px" },
      h("div", { class: "card-head" }, h("h3", {}, "Selected markets"),
        h("button", { onclick: () => downloadCSV(`profile-${segment.value}-markets.csv`, all, cols) }, "Download CSV")),
      table(all, cols), notes ? h("p", { class: "muted small" }, notes) : null));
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
      const load = async (level, codes) => {
        const where = { level, state: codes?.join(",") };
        const [d, biz] = await Promise.all([api("/api/profiles/overlay", { ...query, ...where }),
          api("/api/business/map", { naics: state.naics, ...where }).catch(() => null)]); // competitors are optional here
        const estab = Object.fromEntries((biz?.rows || []).map((r) => [r.fips, r.estab]));
        const placeName = (r) => r.name.split(",")[0] + (level === "county" && codes.length > 1 ? `, ${postal[r.fips.slice(0, 2)]}` : "");
        return { ...d, rows: d.rows.map((r) => ({ ...r, name: placeName(r), postal: postal[r.fips], estab: estab[r.fips] ?? null,
          per_estab: estab[r.fips] ? r.matched / estab[r.fips] : null, reliability: r.reliable ? "OK" : "Low" })) };
      };
      const needStates = scope.value === "state" || markets.some((k) => k === "us" || isState(k));
      const needCounties = scope.value === "county" || markets.some(isCounty);
      const [byState, byCounty] = await Promise.all([needStates ? load("state") : null, needCounties ? load("county", stateList) : null]);
      if (mine !== turn) return;
      const d = scope.value === "county" ? byCounty : byState, rows = d.rows;
      drawMarkets(byState?.rows || [], byCounty?.rows || [], d);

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

/** Add up neighborhood groups across counties and work out the shares again. */
function combineGroups(parts) {
  const sum = (k) => parts.reduce((s, p) => s + p[k], 0), households = sum("households"), matched = sum("matched");
  const groups = new Map();
  for (const g of parts.flatMap((p) => p.groups)) {
    const t = groups.get(g.code) || { code: g.code, name: g.name, households: 0, matched: 0 };
    t.households += g.households; t.matched += g.matched;
    groups.set(g.code, t);
  }
  const pct = (a, b) => (b ? 100 * a / b : 0);
  return { groups: [...groups.values()].sort((a, b) => b.matched - a.matched).map((g) => ({ ...g,
    share_of_households: pct(g.households, households), share_of_matched: pct(g.matched, matched), match_rate: pct(g.matched, g.households) })) };
}
