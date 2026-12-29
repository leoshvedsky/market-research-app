// Pick places by how well they fit a customer profile: tick states, then counties inside them.
// Every row shows the share and number of households that match the ages and incomes in use.
import { MAX_MARKETS, isCounty, isState, isZip } from "./markets.js";
import { fmt, h } from "./util.js";

const TOP = 5;
const SORTS = {
  share: "Best match (share of households)",
  matched: "Most matching households",
  name: "Name, A to Z",
};

/** Counts too uncertain to rank go last in "best match", so tiny places do not crowd the top. */
export function sortByFit(rows, sort) {
  if (sort === "name") return [...rows].sort((a, b) => a.name.localeCompare(b.name));
  return [...rows].sort((a, b) => (sort === "share" ? Number(b.reliable) - Number(a.reliable) : 0) || (b[sort] ?? -1) - (a[sort] ?? -1));
}

/**
 * loadStates() and loadCounties(fips) resolve to { us_share, rows } for the current profile.
 * onChange(keys) runs on every change that leaves something selected. Call refresh() when the profile changes.
 */
export function fitPicker({ states, markets, loadStates, loadCounties, onChange }) {
  const chosen = new Map(); // state FIPS -> Set of county FIPS; an empty set means the whole state
  const groups = new Map(); // state FIPS -> { rows, error, el }
  const zips = markets.filter(isZip);
  for (const k of markets.filter((m) => isState(m) || isCounty(m))) {
    const st = k.slice(0, 2);
    if (!chosen.has(st)) chosen.set(st, new Set());
    if (isCounty(k)) chosen.get(st).add(k);
  }
  const nameOf = (st) => states.find((s) => s.fips === st)?.name || st;
  const keys = () => [...[...chosen].flatMap(([st, set]) => (set.size ? [...set] : [st])), ...zips];

  let stateData = null, turn = 0;
  const sort = h("select", { "aria-label": "Rank places by" }, Object.entries(SORTS).map(([k, label]) => h("option", { value: k }, label)));
  const search = (label) => h("input", { type: "search", placeholder: label, "aria-label": label });
  const stateSearch = search("Find a state"), countySearch = search("Find a county in the ticked states");
  const benchmark = h("span", { class: "muted small" }), summary = h("div", { class: "small market-bar fit-chosen", role: "status" });
  const stateList = h("div", { class: "fit-list" }), countyList = h("div", { class: "fit-list" });

  /** The selection as removable chips, kept below the lists so that they never move while you tick. */
  function summarize() {
    const chip = (label, remove) => h("span", { class: "market-chip" }, h("span", {}, label),
      h("button", { type: "button", class: "market-x", "aria-label": `Remove ${label}`, onclick: () => { edit(remove, () => {}); syncGroups(); drawStates(); drawGroups(); } }, "×"));
    const dropState = (st) => { chosen.delete(st); };
    const dropCounty = (st, k) => { chosen.get(st).delete(k); if (!chosen.get(st).size) chosen.delete(st); };
    const chips = [...chosen].flatMap(([st, set]) => {
      const postal = states.find((s) => s.fips === st)?.postal || "";
      if (!set.size) return [chip(`${nameOf(st)}, whole state`, () => dropState(st))];
      return [...set].map((k) => chip(`${groups.get(st)?.rows?.find((r) => r.fips === k)?.name || "County"}, ${postal}`, () => dropCounty(st, k)));
    });
    zips.forEach((z) => chips.push(chip(`ZIP ${z.slice(1)}`, () => { zips.splice(zips.indexOf(z), 1); })));
    summary.replaceChildren(h("strong", {}, `${chips.length} selected`), ...(chips.length ? chips
      : [h("span", { class: "muted" }, "Tick a state to start. Until then, the results below keep your last selection.")]),
    chips.length > 1 ? h("button", { type: "button", class: "small", onclick: () => { chosen.clear(); zips.length = 0; summarize(); syncGroups(); drawStates(); } }, "Clear all") : "");
  }

  /** Apply an edit, or undo it and say why if it passes the limit. Returns whether it was kept. */
  function edit(change, undo) {
    change();
    if (keys().length > MAX_MARKETS) {
      undo();
      summarize();
      summary.prepend(h("strong", {}, `The limit is ${MAX_MARKETS} places. Untick some first.`));
      return false;
    }
    summarize();
    if (keys().length) onChange(keys());
    return true;
  }

  const matches = (box, name) => name.toLowerCase().includes(box.value.trim().toLowerCase());
  const row = (r, widest, checked, onchange) => h("label", { class: "fit-row" },
    h("input", { type: "checkbox", checked, onchange }),
    h("span", { class: "fit-name" }, r.name, r.reliable ? null : h("span", { class: "pill", title: "Few survey answers here, so this figure is uncertain" }, "uncertain")),
    h("span", { class: "fit-bar", "aria-hidden": "true" }, h("span", { style: `width:${widest ? Math.max(1, 100 * (r.share || 0) / widest) : 0}%` })),
    h("span", { class: "fit-num" }, fmt(r.share, "pct")), h("span", { class: "fit-num" }, fmt(r.matched, "count")));
  const head = (first) => h("div", { class: "fit-row fit-head muted small" }, h("span", {}), h("span", {}, first),
    h("span", { class: "fit-bar-gap" }), h("span", { class: "fit-num" }, "Match"), h("span", { class: "fit-num" }, "Households"));
  const widestOf = (rows) => Math.max(0, ...rows.filter((r) => r.reliable).map((r) => r.share || 0));

  function drawStates() {
    if (!stateData) return;
    const top = stateList.scrollTop, widest = widestOf(stateData.rows);
    const rows = sortByFit(stateData.rows, sort.value).filter((r) => matches(stateSearch, r.name));
    stateList.replaceChildren(...rows.map((r) => row(r, widest, chosen.has(r.fips), (e) => {
      const on = e.target.checked, before = chosen.get(r.fips);
      if (edit(() => (on ? chosen.set(r.fips, new Set()) : chosen.delete(r.fips)), () => (on ? chosen.delete(r.fips) : chosen.set(r.fips, before)))) syncGroups();
      else e.target.checked = !on;
    })));
    stateList.scrollTop = top;
  }

  function drawGroup(st) {
    const g = groups.get(st), set = chosen.get(st);
    if (!g || !set) return;
    const say = () => {
      g.status.textContent = set.size ? `${set.size} of ${g.rows?.length ?? "?"} counties` : "whole state";
      g.whole.disabled = !set.size;
    };
    const setAll = (next) => {
      const before = [...set], fill = (list) => { set.clear(); list.forEach((k) => set.add(k)); };
      if (edit(() => fill(next), () => fill(before))) drawGroup(st);
    };
    g.whole.onclick = () => setAll([]);
    g.top.disabled = !g.rows;
    // "Top" means best match unless the list is ranked by household count.
    g.top.onclick = () => setAll([...new Set([...set, ...sortByFit(g.rows, sort.value === "matched" ? "matched" : "share").slice(0, TOP).map((r) => r.fips)])]);
    say();
    if (g.error || !g.rows) { g.list.replaceChildren(h("div", { class: "muted small" }, g.error || "Loading counties…")); return; }
    const rows = sortByFit(g.rows, sort.value).filter((r) => matches(countySearch, r.name)), widest = widestOf([...groups.values()].flatMap((x) => x.rows || []));
    g.list.replaceChildren(...(rows.length ? rows.map((r) => row(r, widest, set.has(r.fips), (e) => {
      const on = e.target.checked;
      if (edit(() => (on ? set.add(r.fips) : set.delete(r.fips)), () => (on ? set.delete(r.fips) : set.add(r.fips)))) say();
      else e.target.checked = !on;
    })) : [h("div", { class: "muted small" }, "No county matches your search.")]));
  }
  const drawGroups = () => { const top = countyList.scrollTop; [...groups.keys()].forEach(drawGroup); countyList.scrollTop = top; };

  async function fillGroup(st) {
    const mine = turn, g = groups.get(st);
    try { const d = await loadCounties(st); if (mine !== turn) return; g.rows = d.rows; g.error = null; } catch (e) {
      if (mine !== turn) return;
      g.rows = null; g.error = `Counties unavailable: ${e.message}`;
    }
    if (groups.get(st) !== g) return;
    drawGroups(); // bars share one scale across states
    summarize(); // names are known now
  }

  /** Add a block for each newly ticked state and drop the ones that were unticked. */
  function syncGroups() {
    for (const [st, g] of groups) if (!chosen.has(st)) { g.el.remove(); groups.delete(st); }
    for (const st of chosen.keys()) {
      if (groups.has(st)) continue;
      const g = { rows: null, error: null, status: h("span", { class: "muted small" }), list: h("div", {}),
        top: h("button", { type: "button", class: "small" }, `Add top ${TOP}`), whole: h("button", { type: "button", class: "small" }, "Use whole state") };
      g.el = h("div", { class: "fit-group", role: "group", "aria-label": `Counties in ${nameOf(st)}` },
        h("div", { class: "fit-group-head" }, h("strong", {}, nameOf(st)), g.status, g.top, g.whole), g.list);
      groups.set(st, g);
      countyList.prepend(g.el); // the state just ticked is the one being worked on
      drawGroup(st);
      fillGroup(st);
    }
    empty.classList.toggle("hidden", chosen.size > 0);
  }

  async function refresh() {
    const mine = ++turn;
    [...groups.keys()].forEach(fillGroup);
    try {
      const d = await loadStates();
      if (mine !== turn) return;
      stateData = d;
      benchmark.textContent = `Across the US, ${fmt(d.us_share, "pct")} of households match.`;
      drawStates();
    } catch (e) {
      if (mine === turn) stateList.replaceChildren(h("div", { class: "muted small" }, `States unavailable: ${e.message}`));
    }
  }

  const empty = h("p", { class: "muted small" }, "Tick a state to list its counties here.");
  stateList.append(h("div", { class: "muted small" }, "Loading states…"));
  sort.addEventListener("change", () => { drawStates(); drawGroups(); });
  stateSearch.addEventListener("input", drawStates);
  countySearch.addEventListener("input", drawGroups);
  const el = h("div", { class: "card", style: "margin-top:16px" },
    h("div", { class: "card-head" }, h("h3", {}, "Choose places that fit"), h("span", { class: "muted small" }, "ranked by the ages and incomes ticked above")),
    h("div", { class: "toolbar", style: "margin-bottom:10px" }, h("label", {}, h("span", { class: "muted small" }, "Rank by"), sort), benchmark),
    h("div", { class: "fit-cols" },
      h("div", {}, h("div", { class: "fit-step" }, "1. Tick states"), stateSearch, head("State"), stateList),
      h("div", {}, h("div", { class: "fit-step" }, "2. Tick counties, or leave a state as a whole"), countySearch, head("County"), empty, countyList)),
    summary);
  syncGroups();
  summarize();
  return { el, refresh };
}
