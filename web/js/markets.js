// Markets: the set of areas being researched. Each is a short key:
// "us", "06" (state), "06037" (county) or "z90210" (ZIP).
import { api } from "./util.js";

export const MAX_MARKETS = 50;

export const isState = (k) => /^\d{2}$/.test(k);
export const isCounty = (k) => /^\d{5}$/.test(k);
export const isZip = (k) => /^z\d{5}$/.test(k);
export const isMarket = (k) => k === "us" || isState(k) || isCounty(k) || isZip(k);

export function keyOf(p) {
  if (p.level === "us") return "us";
  if (p.level === "state") return p.state;
  if (p.level === "county") return `${p.state}${p.county}`;
  return `z${p.zip}`;
}

/** Query params that identify a market for any API route. */
export function marketParams(k) {
  if (k === "us") return { level: "us" };
  if (isState(k)) return { level: "state", state: k };
  if (isCounty(k)) return { level: "county", state: k.slice(0, 2), county: k.slice(2) };
  return { level: "zip", zip: k.slice(1) };
}

export async function marketLabel(k, states) {
  if (k === "us") return "United States";
  if (isZip(k)) return `ZIP ${k.slice(1)}`;
  const st = states.find((s) => s.fips === k.slice(0, 2));
  if (isState(k)) return st?.name || k;
  const list = await api("/api/counties", { state: k.slice(0, 2) }).catch(() => []);
  return `${list.find((c) => c.county === k.slice(2))?.name || `County ${k.slice(2)}`}, ${st?.postal || ""}`;
}

/** Markets that can be added up without counting anyone twice. */
export function withoutOverlaps(keys) {
  if (keys.includes("us")) return { keys: ["us"], dropped: keys.length > 1 ? "The other markets are inside the United States, so they are not added again." : "" };
  const inState = keys.filter((k) => isCounty(k) && keys.includes(k.slice(0, 2)));
  const zips = keys.filter(isZip), places = keys.filter((k) => !isZip(k));
  const mixed = zips.length > 0 && places.length > 0;
  const notes = [];
  if (inState.length) notes.push("Counties inside a selected state are not added again.");
  if (mixed) notes.push("ZIP codes are left out of the total because they may lie inside the selected counties or states.");
  return { keys: keys.filter((k) => !inState.includes(k) && !(mixed && isZip(k))), dropped: notes.join(" ") };
}

/** States touched by the selection, for county maps and rankings. Empty for the nation or ZIP codes alone. */
export function statesOf(keys) {
  return [...new Set(keys.filter((k) => isState(k) || isCounty(k)).map((k) => k.slice(0, 2)))];
}

export const scopeName = (fips, states) => (fips.length === 1
  ? states.find((s) => s.fips === fips[0])?.name || "selected state" : `${fips.length} states`);

/** Fetch something for every market, four at a time. A failed market keeps its error and does not stop the rest. */
export async function eachMarket(keys, states, fetchOne) {
  const out = new Array(keys.length);
  let next = 0;
  const worker = async () => {
    while (next < keys.length) {
      const i = next++, key = keys[i], label = await marketLabel(key, states);
      try { out[i] = { key, label, data: await fetchOne(key) }; } catch (e) { out[i] = { key, label, error: e.message }; }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
}

/** Households that fit the age and income filters, in every state, every county of a state, one ZIP, or the nation. */
export const overlay = (profile, where) => api("/api/profiles/overlay", { ages: profile.ages.join(","), incomes: profile.incomes.join(","), ...where });

/** The same count for each selected market. Counties of one state share a request. */
export function matchMarkets(keys, states, profile) {
  return eachMarket(keys, states, async (k) => {
    const where = isCounty(k) ? { level: "county", state: k.slice(0, 2) } : isState(k) ? { level: "state" } : marketParams(k);
    const d = await overlay(profile, where), row = d.rows.find((r) => r.fips === k);
    if (!row) throw new Error("the Census Bureau publishes no household count here");
    return { ...row, us_share: d.us_share };
  });
}

/** Add up matching households. The margin of a sum is the root of the summed squares. */
export function sumMatches(rows, usShare) {
  const sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0), households = sum("households"), matched = sum("matched");
  const share = households ? 100 * matched / households : null;
  return { households, matched, share, moe: Math.round(Math.sqrt(rows.reduce((s, r) => s + (r.moe || 0) ** 2, 0))),
    index: share == null || !usShare ? null : 100 * share / usShare };
}
