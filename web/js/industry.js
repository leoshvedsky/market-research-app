// Industry filter: drill down the NAICS hierarchy
// Sector (2) > Subsector (3) > Industry group (4) > Industry (5) > National industry (6).
import { api, defineLink, h } from "./util.js";

// The app opens on the closest official match to direct-to-consumer luggage.
export const DEFAULT_NAICS = "448320";

export const PRESETS = [
  ["448320", "Luggage and leather goods stores"], ["454110", "Online and mail-order sellers (all products)"],
  ["4483", "Jewelry, luggage and leather goods stores"], ["316998", "Luggage and other leather goods makers"],
  ["448", "Clothing and accessory stores"],
  ["812112", "Beauty salons"], ["812111", "Barber shops"], ["713940", "Fitness centers"],
  ["811111", "General auto repair"], ["541", "Professional services"], ["541940", "Veterinary services"],
  ["624410", "Child day care"], ["238", "Specialty trade contractors"], ["531210", "Real estate agents"],
  ["722511", "Full-service restaurants"], ["722513", "Limited-service restaurants"],
  ["722515", "Snack and coffee bars"], ["445110", "Grocery stores"],
];

// Shown under the filter where a code is a stand-in for something the statistics do not separate.
const NOTES = {
  448320: "Closest match to direct-to-consumer luggage. It counts stores with staff, not online-only brands. Counties with very few stores are left out by the Census Bureau.",
  454110: "All online and mail-order sellers. The Census Bureau does not split out luggage here.",
  316998: "Luggage makers are counted together with other leather goods makers.",
};

const LEVEL_NAMES = { 2: "Sector", 3: "Subsector", 4: "Industry group", 5: "Industry", 6: "Specific type" };
const RANGES = ["31-33", "44-45", "48-49"];

export const level = (c) => (c.includes("-") ? 2 : c.length);
const prefixes = (c) => {
  if (!c.includes("-")) return [c];
  const [lo, hi] = c.split("-").map(Number);
  return Array.from({ length: hi - lo + 1 }, (_, i) => String(lo + i));
};
export function parent(c) {
  if (level(c) <= 2) return null;
  if (c.length === 3) return RANGES.find((r) => prefixes(r).includes(c.slice(0, 2))) || c.slice(0, 2);
  return c.slice(0, -1);
}
export function isChild(c, p) {
  if (!/^[\d-]+$/.test(c) || c === "00") return false;
  if (!p) return level(c) === 2;
  return level(c) === level(p) + 1 && prefixes(p).some((x) => c.startsWith(x));
}
export function ancestry(c) {
  const out = [];
  for (let x = c; x; x = parent(x)) out.unshift(x);
  return out;
}

let codes = null;
export async function naicsCodes() {
  if (!codes) codes = api("/api/naics").catch(() => []);
  return codes;
}
export async function naicsLabel(code) {
  return (await naicsCodes()).find((n) => n.code === code)?.label || PRESETS.find((p) => p[0] === code)?.[1] || "";
}

/** Render the filter bar into `el`. Calls onChange(code) when the selection changes. */
export async function renderIndustryBar(el, current, onChange) {
  const list = await naicsCodes();
  if (!list.length) {
    el.replaceChildren(h("span", { class: "muted small" }, "Industry list unavailable (check your Census key)."));
    return;
  }
  const labelOf = Object.fromEntries(list.map((n) => [n.code, n.label]));
  const path = ancestry(current).filter((c) => labelOf[c]);
  const selects = [];
  for (let i = 0; i <= path.length && i < 5; i++) {
    const p = i === 0 ? null : path[i - 1];
    const kids = list.filter((n) => isChild(n.code, p));
    if (!kids.length) break;
    const lvl = i + 2;
    const sel = h("select", { "aria-label": LEVEL_NAMES[lvl], title: LEVEL_NAMES[lvl],
      onchange: (e) => onChange(e.target.value || p || path[0]) },
      h("option", { value: "" }, i === 0 ? "Choose a sector…" : `All of ${labelOf[p]}`),
      kids.map((n) => h("option", { value: n.code, selected: n.code === path[i] }, `${n.code} · ${n.label}`)));
    selects.push(h("label", { class: "ind-step" }, h("span", { class: "muted small" }, LEVEL_NAMES[lvl]), sel));
  }

  const search = h("input", { type: "search", list: "naics-list", placeholder: "Search by name or code", "aria-label": "Search industries" });
  const datalist = h("datalist", { id: "naics-list" }, list.map((n) => h("option", { value: `${n.code} ${n.label}` })));
  search.addEventListener("change", () => {
    const v = search.value.trim();
    const code = v.split(" ")[0];
    const hit = labelOf[code] ? code : list.find((n) => n.label.toLowerCase().includes(v.toLowerCase()))?.code;
    if (hit) onChange(hit);
  });
  const presets = h("select", { "aria-label": "Common small-business industries", onchange: (e) => e.target.value && onChange(e.target.value) },
    h("option", { value: "" }, "Common small businesses…"), PRESETS.map(([c, l]) => h("option", { value: c }, l)));

  el.replaceChildren(
    h("div", { class: "ind-head" }, h("strong", {}, "Type of business"),
      h("span", { class: "muted small" }, `NAICS ${current}: ${labelOf[current] || ""}`), defineLink(`industry:${current}`)),
    h("div", { class: "ind-row" }, selects, h("label", { class: "ind-step" }, h("span", { class: "muted small" }, "Or search"), search), datalist,
      h("label", { class: "ind-step" }, h("span", { class: "muted small" }, "Shortcuts"), presets)),
    NOTES[current] ? h("p", { class: "muted small ind-note" }, NOTES[current]) : "");
}
