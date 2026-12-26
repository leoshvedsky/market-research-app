// Customers: size a target segment from ACS age and income distributions.
// Pure arithmetic on published shares: no modelling, so it stays descriptive.
import { api, card, fmt, h, loading, store } from "../util.js";
import { groupedBars, legend } from "../charts.js";
import { shortName } from "./overview.js";

// BLS: average US household spending on luggage, rounded (see the Spending tab).
const LUGGAGE_SPEND = 30;

export default async function customers(view, { params, state }) {
  view.append(loading("Loading customer profile…"));
  const data = await api("/api/profile", params);
  const a = data.area, pop = a.metrics.population, hh = a.metrics.households;
  const saved = store.get("segment", { ages: ["25-34", "35-44"], incomes: ["$75-100k", "$100-150k", "$150-200k", "$200k+"], spend: LUGGAGE_SPEND });
  if (saved.spend === 500) saved.spend = LUGGAGE_SPEND; // the old placeholder, saved before luggage became the default
  view.replaceChildren();

  const chips = (items, key, selected) => h("div", { class: "checks" }, items.map((it) =>
    h("label", { class: "chip" }, h("input", { type: "checkbox", value: it[key], checked: selected.includes(it[key]) }), it[key])));
  const ageBox = chips(a.age, "band", saved.ages);
  const incBox = chips(a.income, "band", saved.incomes);
  const spend = h("input", { type: "number", min: "0", step: "50", value: saved.spend, style: "width:120px" });
  const out = h("div", { class: "grid cols-3" });
  const segEl = h("div", { class: "chart" });

  view.append(
    h("div", { class: "grid cols-2" },
      card("Who are your customers? Age", "Pick the age bands you sell to", ageBox),
      card("Household income", "Pick the income bands you sell to", incBox)),
    h("div", { class: "card", style: "margin-top:16px" },
      h("div", { class: "toolbar" }, h("label", {}, "Annual spend per target household in your category ($)", spend),
        h("span", { class: "muted small" }, `$${LUGGAGE_SPEND} is about the US average for luggage`)),
      out),
    h("div", { class: "grid cols-2", style: "margin-top:16px" },
      card("Segment share vs benchmarks", "% of residents / households", legend([a, ...data.benchmarks].map((p) => shortName(p.name))), segEl),
      card("How these numbers are built", null, h("ul", { class: "small muted" },
        h("li", {}, "Target residents = population × share in the selected age bands."),
        h("li", {}, "Target households = households × share in the selected income bands."),
        h("li", {}, "Combined estimate multiplies both shares. It assumes age and income are independent, so treat it as a rough planning range, not a count."),
        h("li", {}, "Spend pool = target households × your spend figure. The Spending tab lists average spend per household by category and income range."),
        h("li", {}, "Load an industry on the Competition tab to see target households per competitor.")))));

  const pick = (box) => [...box.querySelectorAll("input:checked")].map((i) => i.value);
  const share = (p, list, field) => p[field].filter((x) => list.includes(x.band)).reduce((s, x) => s + (x.pct || 0), 0);

  async function update() {
    const ages = pick(ageBox), incomes = pick(incBox), spendV = Number(spend.value) || 0;
    store.set("segment", { ages, incomes, spend: spendV });
    const ageShare = share(a, ages, "age"), incShare = share(a, incomes, "income");
    const residents = pop * ageShare / 100, households = hh * incShare / 100;
    const combined = hh * (ageShare / 100) * (incShare / 100);
    let perCompetitor = null;
    try {
      const biz = await api("/api/business", { ...params, naics: state.naics });
      const estab = biz.comparison[0]?.estab;
      if (estab) perCompetitor = { value: households / estab, naics: state.naics, estab };
    } catch { /* competition data optional here */ }
    const tile = (label, value, sub) => h("div", {}, h("div", { class: "muted small" }, label), h("div", { class: "stat-big" }, value), h("div", { class: "muted small" }, sub));
    out.replaceChildren(
      tile("Target residents (age)", fmt(residents, "count"), `${fmt(ageShare, "pct")} of ${fmt(pop, "count")} residents`),
      tile("Target households (income)", fmt(households, "count"), `${fmt(incShare, "pct")} of ${fmt(hh, "count")} households`),
      tile("Combined rough estimate", fmt(combined, "count"), "households matching both (independence assumed)"),
      tile("Annual spend pool", fmt(households * spendV, "money_compact"), `target households × $${spendV}`),
      tile("Target households per competitor", perCompetitor ? fmt(perCompetitor.value, "count") : "n/a",
        perCompetitor ? `${fmt(perCompetitor.estab, "count")} establishments in NAICS ${perCompetitor.naics}` : "pick an industry on Competition"),
    );
    const all = [a, ...data.benchmarks];
    groupedBars(segEl, ["Residents in age bands", "Households in income bands"],
      all.map((p, i) => ({ name: shortName(p.name), values: [share(p, ages, "age"), share(p, incomes, "income")] })));
  }
  view.addEventListener("change", update);
  spend.addEventListener("input", update);
  await update();
}
