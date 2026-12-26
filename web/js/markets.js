// Markets: the set of areas being researched. Each is a short key:
// "us", "06" (state), "06037" (county) or "z90210" (ZIP).
import { api, h } from "./util.js";

export const MAX_MARKETS = 30;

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

/** States touched by the selection, for county maps and rankings. */
export function statesOf(keys, fallback) {
  const found = [...new Set(keys.filter((k) => isState(k) || isCounty(k)).map((k) => k.slice(0, 2)))];
  return found.length ? found : [fallback];
}

export const scopeName = (fips, states) => (fips.length === 1
  ? states.find((s) => s.fips === fips[0])?.name || "selected state" : `${fips.length} states`);

/** One combined profile: counts are added, shares are weighted by residents or households. */
export function combineProfiles(list) {
  const sum = (k) => list.reduce((s, p) => s + (p.metrics[k] || 0), 0);
  const blend = (field, weight) => list[0][field].map((x, i) => ({ band: x.band,
    pct: list.reduce((s, p) => s + (p[field][i].pct || 0) * (p.metrics[weight] || 0), 0) / (sum(weight) || 1) }));
  return { name: `${list.length} markets combined`, metrics: { population: sum("population"), households: sum("households") },
    age: blend("age", "population"), income: blend("income", "households") };
}

/** Dialog to tick several states and, inside each, several counties. Resolves through onApply(keys). */
export function openPicker(states, current, onApply) {
  const chosen = new Map(); // state FIPS -> Set of county codes; an empty set means the whole state
  for (const k of current) {
    if (!isState(k) && !isCounty(k)) continue;
    const st = k.slice(0, 2);
    if (!chosen.has(st)) chosen.set(st, new Set());
    if (isCounty(k)) chosen.get(st).add(k.slice(2));
  }
  const keep = current.filter(isZip);
  const keys = () => [...[...chosen].flatMap(([st, cs]) => (cs.size ? [...cs].map((c) => st + c) : [st])), ...keep];

  const count = h("span", { class: "muted small", role: "status" });
  const apply = h("button", { class: "primary", type: "button", onclick: () => { onApply(keys()); dialog.close(); } }, "Show these markets");
  const refresh = () => {
    const n = keys().length;
    count.textContent = n > MAX_MARKETS ? `${n} markets selected. The limit is ${MAX_MARKETS}.` : `${n} market${n === 1 ? "" : "s"} selected`;
    apply.disabled = !n || n > MAX_MARKETS;
  };

  const countyBox = h("div", { class: "pick-counties" });
  const hint = h("p", { class: "muted small" }, "Tick one or more states on the left.");
  const groups = new Map();
  async function addState(st) {
    const picked = chosen.get(st), name = states.find((s) => s.fips === st)?.name;
    const status = h("span", { class: "muted small" }), list = h("div", { class: "pick-list" }, h("span", { class: "muted small" }, "Loading counties…"));
    const filter = h("input", { type: "search", placeholder: `Find a county in ${name}`, "aria-label": `Find a county in ${name}` });
    const say = () => { status.textContent = picked.size ? ` ${picked.size} selected` : " whole state"; refresh(); };
    const box = h("fieldset", {}, h("legend", {}, h("strong", {}, name), status), filter, list);
    groups.set(st, box); countyBox.append(box); say();
    filter.addEventListener("input", () => list.querySelectorAll("label").forEach((l) =>
      l.classList.toggle("hidden", !l.textContent.toLowerCase().includes(filter.value.trim().toLowerCase()))));
    try {
      const counties = await api("/api/counties", { state: st });
      list.replaceChildren(...counties.map((c) => h("label", {}, h("input", { type: "checkbox", checked: picked.has(c.county),
        onchange: (e) => { if (e.target.checked) picked.add(c.county); else picked.delete(c.county); say(); } }), " ", c.name)));
    } catch (e) {
      list.replaceChildren(h("span", { class: "muted small" }, `Counties unavailable: ${e.message}`));
    }
  }
  const toggleState = (st, on) => {
    if (on) { chosen.set(st, new Set()); addState(st); } else { chosen.delete(st); groups.get(st)?.remove(); groups.delete(st); }
    hint.classList.toggle("hidden", chosen.size > 0);
    refresh();
  };
  const dialog = h("dialog", { class: "picker-dialog", "aria-label": "Select markets" },
    h("h2", {}, "Select markets"),
    h("p", { class: "muted small" }, "Tick every state you want. Leave a state as it is to use the whole state, or tick counties to use only those."),
    h("div", { class: "pick-cols" },
      h("div", { class: "pick-list pick-states" }, states.map((s) => h("label", {}, h("input", { type: "checkbox", checked: chosen.has(s.fips),
        onchange: (e) => toggleState(s.fips, e.target.checked) }), " ", s.name))),
      h("div", {}, hint, countyBox)),
    h("div", { class: "toolbar", style: "margin:12px 0 0" }, apply, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), count));
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  for (const st of chosen.keys()) addState(st);
  hint.classList.toggle("hidden", chosen.size > 0);
  refresh();
  dialog.showModal();
}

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
