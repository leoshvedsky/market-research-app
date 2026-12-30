// Customers: what the households that match the filters are worth to a business in the selected places.
// Pure arithmetic on published counts: no modelling, so it stays descriptive.
import { api, card, downloadCSV, fmt, h, loading, store, table } from "../util.js";
import { groupedBars } from "../charts.js";
import { eachMarket, isCounty, marketParams, matchMarkets, sumMatches, withoutOverlaps } from "../markets.js";

// BLS: average US household spending on luggage, rounded (see the Spending tab).
const LUGGAGE_SPEND = 30;

export default async function customers(view, { state, markets, profile }) {
  view.append(loading("Counting matching households…"));
  const { keys, dropped } = withoutOverlaps(markets);
  // One place is compared with its state and the US, several places with the US.
  const extra = [keys.length === 1 && isCounty(keys[0]) ? keys[0].slice(0, 2) : null, keys[0] === "us" ? null : "us"].filter(Boolean);
  const [found, benchmarks, counts] = await Promise.all([
    matchMarkets(keys, state.states, profile), matchMarkets(extra, state.states, profile),
    eachMarket(keys, state.states, (k) => api("/api/business", { ...marketParams(k), naics: state.naics }))]);
  const failed = found.filter((x) => x.error);
  if (failed.length === found.length) throw new Error(failed[0].error);
  const rows = found.map((x, i) => {
    const estab = counts[i].data?.comparison.find((c) => c.level === marketParams(x.key).level)?.estab || null;
    return { ...x.data, name: x.label, ok: Boolean(x.data), estab, per: estab && x.data ? x.data.matched / estab : null };
  }).filter((r) => r.ok);
  const total = sumMatches(rows, rows[0].us_share), counted = rows.filter((r) => r.estab);
  const estab = counted.reduce((s, r) => s + r.estab, 0), uncounted = rows.length - counted.length;
  const place = rows.length === 1 ? rows[0].name : `${rows.length} places together`;
  const notes = [dropped, failed.length ? `Not included: ${failed.map((f) => `${f.label} (${f.error})`).join("; ")}` : ""].filter(Boolean).join(" ");

  // "segment" also held this tab's own ages and incomes before the filters covered the whole app.
  const saved = store.get("segment", {}).spend;
  const spend = h("input", { type: "number", min: "0", step: "10", value: saved == null || saved === 500 ? LUGGAGE_SPEND : saved, style: "width:120px" });
  const out = h("div", { class: "grid cols-2" }), placeBox = h("div", {}), shareEl = h("div", { class: "chart short" });
  const bars = [{ label: place, share: total.share }, ...benchmarks.filter((b) => b.data).map((b) => ({ label: b.label, share: b.data.share, color: b.key === "us" ? 2 : 1 }))];
  view.replaceChildren(
    h("div", { class: "card" },
      h("div", { class: "toolbar" }, h("label", {}, "Annual spend per matching household in your category ($)", spend),
        h("span", { class: "muted small" }, `$${LUGGAGE_SPEND} is about the US average for luggage`)),
      out, notes ? h("p", { class: "muted small" }, notes) : null),
    placeBox,
    h("div", { class: "grid cols-2", style: "margin-top:16px" },
      card("Share of households matching", "% of all households", shareEl),
      card("How these numbers are built", null, h("ul", { class: "small muted" },
        h("li", {}, "Matching households fit both the ages and the incomes in the filters. They come from one Census table that counts the two together (B19037), so nothing is assumed about how they overlap."),
        h("li", {}, "Age is the householder's: the person, or one of the people, whose name is on the home."),
        h("li", {}, "± is the Census 90% margin of error."),
        h("li", {}, "Spend pool = matching households × your spend figure. The Spending tab lists average spend per household by category and income range."),
        h("li", {}, "Competitors are businesses with staff in the type of business chosen above.")))));

  const tile = (label, value, sub) => h("div", {}, h("div", { class: "muted small" }, label), h("div", { class: "stat-big" }, value), h("div", { class: "muted small" }, sub));
  function update() {
    const each = Math.max(0, Number(spend.value) || 0);
    store.set("segment", { spend: each });
    out.replaceChildren(
      tile("Matching households", fmt(total.matched, "count"), `± ${fmt(total.moe, "count")}, ${place}`),
      tile("Share of households", fmt(total.share, "pct"), `of ${fmt(total.households, "count")} households; US ${fmt(rows[0].us_share, "pct")}`),
      tile("Annual spend pool", fmt(total.matched * each, "money_compact"), `matching households × $${each}`),
      tile("Matching households per competitor", estab ? fmt(counted.reduce((s, r) => s + r.matched, 0) / estab, "count") : "n/a",
        estab ? `${fmt(estab, "count")} establishments in NAICS ${state.naics}${uncounted ? `; ${uncounted} without a count left out` : ""}` : `no count for NAICS ${state.naics}`));
    if (rows.length < 2) return;
    const cols = [{ key: "name", label: "Place" }, { key: "matched", label: "Matching households", kind: "count" }, { key: "moe", label: "±", kind: "count" },
      { key: "share", label: "Share of households", kind: "pct" }, { key: "spend", label: "Spend pool", kind: "money_compact" },
      { key: "estab", label: "Competitors", kind: "count" }, { key: "per", label: "Households per competitor", kind: "count" }];
    const list = rows.map((r) => ({ ...r, spend: r.matched * each }));
    placeBox.replaceChildren(h("div", { class: "card", style: "margin-top:16px" },
      h("div", { class: "card-head" }, h("h3", {}, "Selected places"), h("span", { class: "muted small" }, "add up to the figures above"),
        h("button", { onclick: () => downloadCSV("customers.csv", list, cols) }, "Download CSV")), table(list, cols)));
  }
  spend.addEventListener("input", update);
  update();
  await groupedBars(shareEl, ["Matching households"], bars.map((b) => ({ name: b.label, values: [b.share], color: b.color ?? 0 })));
}
