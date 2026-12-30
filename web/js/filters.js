// The app-wide filters: who the customer is (householder age and household income) and where to look.
// One bar sits under the tabs on every data tab, and the full panel opens from it.
import { h } from "./util.js";
import { fitPicker } from "./fitpicker.js";
import { MAX_MARKETS, isZip, marketLabel, overlay } from "./markets.js";

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Tidy a profile: known keys only, in catalog order, named after the preset it equals. Null if a side is empty. */
export function cleanProfile(catalog, raw) {
  const keep = (items, on) => items.map((i) => i.key).filter((k) => (on || []).includes(k));
  const ages = keep(catalog.ages, raw?.ages), incomes = keep(catalog.incomes, raw?.incomes);
  if (!ages.length || !incomes.length) return null;
  const preset = catalog.segments.find((s) => sameSet(s.ages, ages) && sameSet(s.incomes, incomes));
  return { key: preset?.key || "custom", ages, incomes };
}

/** "any age, income $150k+": the filters in words. */
export function describeProfile(catalog, { ages, incomes }) {
  const all = catalog.incomes, on = all.map((b) => incomes.includes(b.key));
  const from = on.indexOf(true), to = on.lastIndexOf(true), inARow = on.slice(from, to + 1).every(Boolean);
  const low = (i) => all[i].label.match(/\$(\d+)/)[1]; // "$70-100k" starts at 70
  const income = incomes.length === all.length ? "any income"
    : !inARow ? `income ${all.filter((_, i) => on[i]).map((b) => b.label).join(", ")}`
      : from === 0 ? `income under $${low(to + 1)}k` : to === all.length - 1 ? `income $${low(from)}k+` : `income $${low(from)}-${low(to + 1)}k`;
  const age = ages.length === catalog.ages.length ? "any age" : `age ${catalog.ages.filter((a) => ages.includes(a.key)).map((a) => a.label).join(", ")}`;
  return `${age}, ${income}`;
}

/**
 * Draws into `el`. `state` is the app state (read only here); changes go out through
 * onProfile(profile), onMarkets(keys) and onFocus(key). Call sync() after any change to the state.
 */
export function createFilters(el, { state, catalog, onProfile, onMarkets, onFocus }) {
  const box = (items) => h("div", { class: "checks" }, items.map((it) => h("label", { class: "chip" }, h("input", { type: "checkbox", value: it.key }), it.label)));
  const ageBox = box(catalog.ages), incBox = box(catalog.incomes);
  const ticked = (b) => [...b.querySelectorAll("input:checked")].map((i) => i.value);
  const tick = (b, keys) => b.querySelectorAll("input").forEach((i) => { i.checked = keys.includes(i.value); });

  const segment = h("select", { "aria-label": "Customer profile" },
    catalog.segments.map((s) => h("option", { value: s.key }, s.label)), h("option", { value: "custom" }, "Custom"));
  const words = h("span", { class: "muted small" }), places = h("div", { class: "filter-places", role: "group", "aria-label": "Selected places" });
  const toggle = h("button", { type: "button", "aria-controls": "filter-panel" });
  const about = h("p", { class: "muted small" }), problem = h("p", { class: "small error", role: "alert" });
  const zip = h("input", { type: "text", id: "zip", inputmode: "numeric", maxlength: "5", placeholder: "ZIP code", "aria-label": "ZIP code" });
  const zipForm = h("form", { class: "toolbar", autocomplete: "off" }, zip, h("button", { type: "submit" }, "Add ZIP code"),
    h("button", { type: "button", onclick: () => change(["us"]) }, "Clear places"));

  /** Send a new selection to the app, or refuse it when it passes the limit. */
  function change(keys) {
    const next = keys.length ? keys : ["us"];
    if (next.length > MAX_MARKETS) {
      problem.textContent = `The limit is ${MAX_MARKETS} places. Remove some first.`;
      return false;
    }
    problem.textContent = "";
    onMarkets(next);
    return true;
  }
  const find = (st) => overlay(state.profile, st ? { level: "county", state: st } : { level: "state" })
    .then((d) => ({ ...d, rows: d.rows.map((r) => ({ ...r, name: r.name.split(",")[0] })) }));
  const picker = fitPicker({ states: state.states, loadStates: () => find(), loadCounties: find,
    onChange: (keys) => change([...keys, ...state.markets.filter(isZip)]) });

  const panel = h("div", { id: "filter-panel", class: "filter-panel" }, problem,
    h("div", { class: "grid cols-2" },
      h("div", {}, h("h3", {}, "Age of householder"), ageBox),
      h("div", {}, h("h3", {}, "Household income"), incBox)),
    about, picker.el, zipForm);
  el.replaceChildren(
    h("div", { class: "filter-row" }, h("strong", {}, "Filters"), segment, words, places, toggle), panel);

  let open = false, ranked = "", turn = 0;
  /** The panel loads its lists the first time it opens, and again only when the ages or incomes changed. */
  function fillPanel() {
    if (!open) return;
    const { ages, incomes } = state.profile, wanted = `${ages}|${incomes}`;
    picker.set(state.markets);
    if (wanted !== ranked) { ranked = wanted; picker.refresh(); }
  }
  function setOpen(on) {
    open = on;
    panel.classList.toggle("hidden", !on);
    toggle.textContent = on ? "Hide filters" : "Change filters";
    toggle.setAttribute("aria-expanded", String(on));
    fillPanel();
  }

  async function drawPlaces(oneAtATime) {
    const mine = ++turn, { markets, focus } = state;
    const labels = await Promise.all(markets.map((k) => marketLabel(k, state.states)));
    if (mine !== turn) return;
    const pickOne = oneAtATime && markets.length > 1, left = places.scrollLeft;
    places.replaceChildren(...markets.map((k, i) => h("span", { class: "market-chip" },
      pickOne ? h("button", { type: "button", "aria-pressed": String(k === focus), title: "Show this place on this tab", onclick: () => onFocus(k) }, labels[i]) : h("span", {}, labels[i]),
      k === "us" && markets.length === 1 ? h("span", {})
        : h("button", { type: "button", class: "market-x", "aria-label": `Remove ${labels[i]}`, onclick: () => change(markets.filter((x) => x !== k)) }, "×"))));
    places.scrollLeft = left;
  }

  function sync({ oneAtATime = false } = {}) {
    const p = state.profile;
    segment.value = p.key;
    words.textContent = describeProfile(catalog, p);
    about.textContent = catalog.segments.find((s) => s.key === p.key)?.about || "Your own mix of ages and incomes.";
    tick(ageBox, p.ages); tick(incBox, p.incomes);
    fillPanel();
    return drawPlaces(oneAtATime);
  }

  segment.addEventListener("change", () => {
    const s = catalog.segments.find((x) => x.key === segment.value);
    problem.textContent = "";
    if (s) onProfile(cleanProfile(catalog, s));
    else { segment.value = state.profile.key; setOpen(true); ageBox.querySelector("input").focus(); } // Custom: tick the boxes
  });
  [ageBox, incBox].forEach((b) => b.addEventListener("change", (e) => {
    const next = cleanProfile(catalog, { ages: ticked(ageBox), incomes: ticked(incBox) });
    problem.textContent = next ? "" : "Keep at least one age and one income range ticked.";
    if (next) onProfile(next); else e.target.checked = true;
  }));
  zipForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const key = `z${zip.value.trim()}`;
    if (!isZip(key)) { problem.textContent = "Enter a 5-digit ZIP code."; zip.focus(); return; }
    if (change([...new Set([...state.markets.filter((k) => k !== "us"), key])])) zip.value = "";
  });
  toggle.addEventListener("click", () => {
    setOpen(!open);
    if (open) panel.scrollIntoView({ block: "start" }); // the bar can be used from far down a page
  });
  setOpen(false);
  return { sync, setOpen };
}
