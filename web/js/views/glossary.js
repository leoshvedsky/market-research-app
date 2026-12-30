// Glossary: official definitions of every category in the app, one page per kind of data.
// `term` in the address opens a page or an entry: "bls", "cpi:SEGE", "census:median_rent", "industry:448320", "fred:UMCSENT".
import { FIT } from "../prices.js";
import { api, errorBox, h, loading } from "../util.js";

const PAGES = [
  ["bls", "Spending and jobs", "BLS"], ["cpi", "Prices", "BLS, CPI"], ["census", "People, homes and businesses", "Census"],
  ["industry", "Industries", "Census, NAICS"], ["fred", "Economic series", "FRED"],
];
const NAICS_REF = /((?:Industry Group|Industries|Industry|Subsector|Sector) )(\d\d-\d\d|\d{2,6})/;
const FRED_NOTICE = "This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.";

export default async function glossary(view, { state, params, setTerm }) {
  const [wanted, ...rest] = (state.term || "bls").split(":");
  const page = PAGES.some(([k]) => k === wanted) ? wanted : "bls", id = rest.join(":");
  const body = h("div", {}, loading("Loading definitions…"));
  const search = h("input", { type: "search", placeholder: "Search all definitions, e.g. luggage", "aria-label": "Search all definitions" });
  const go = (term) => { setTerm(term); glossaryAgain(); };
  const glossaryAgain = () => { view.replaceChildren(); glossary(view, { state, params, setTerm }).catch((e) => view.replaceChildren(errorBox(e))); };

  view.replaceChildren(
    h("div", { class: "toolbar gloss-bar" },
      h("div", { class: "gloss-pages", role: "group", "aria-label": "Glossary pages" }, PAGES.map(([k, label, agency]) =>
        h("button", { type: "button", "aria-pressed": String(k === page), onclick: () => go(k) }, label, h("span", { class: "muted small" }, ` ${agency}`)))),
      search),
    body);

  const show = () => ({ bls: termPage, cpi: termPage, census: termPage, industry: industryPage, fred: fredPage })[page](body, { page, id, go, state, params, setTerm });
  let timer = null;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const q = search.value.trim();
      (q.length < 2 ? show() : results(body, q, go, () => search.value.trim() === q)).catch((e) => body.replaceChildren(errorBox(e)));
    }, 250);
  });
  await show();
}

const paragraphs = (list) => list.map((t) => h("p", {}, t));
const appNote = (text) => (text ? h("p", { class: "gloss-note small" }, h("strong", {}, "In this app: "), text) : null);

/** One definition. Agency text first, then the app's own remark, then where the text sits in the source. */
function entry(key, title, ...content) {
  return h("article", { class: "card gloss-entry", id: `term-${key}`, tabindex: "-1" }, h("h3", {}, title), ...content);
}

function bibliography(rows) {
  return h("section", { class: "gloss-sources small" }, h("h3", {}, "Sources"), h("ol", {}, rows.map(([title, url]) =>
    h("li", {}, `${title} `, h("a", { href: url, target: "_blank", rel: "noopener" }, url)))));
}

/** Entries on the right, a jump list on the left. */
function withIndex(groups, setTerm, page) {
  const jump = (key) => { setTerm(`${page}:${key}`); focusEntry(key); };
  return h("div", { class: "gloss-cols" },
    h("nav", { class: "gloss-index", "aria-label": "Terms on this page" }, groups.map(([name, items]) => [
      h("div", { class: "muted small" }, name),
      items.map((i) => h("button", { type: "button", onclick: () => jump(i.key) }, i.title))])),
    h("div", {}, groups.map(([name, items]) => [h("h2", { class: "gloss-group" }, name), items.map((i) => i.el)])));
}

function focusEntry(key) {
  const el = document.getElementById(`term-${key}`);
  if (!el) return;
  document.querySelectorAll(".gloss-entry.found").forEach((x) => x.classList.remove("found"));
  el.classList.add("found");
  el.scrollIntoView({ block: "start" });
  el.focus({ preventScroll: true });
}

const byGroup = (items) => [...items.reduce((m, i) => m.set(i.group, [...(m.get(i.group) || []), i]), new Map())];

/** Spending line -> its CPI index, and CPI index -> the spending lines that use it. */
function priceLinks(page, t, map, go) {
  const link = (term, text) => h("button", { type: "button", class: "link", onclick: () => go(term) }, text);
  if (page === "bls") {
    const m = map.find((x) => x.line === t.id);
    return m ? h("p", { class: "gloss-note small" }, h("strong", {}, "Price index: "), link(`cpi:${m.code}`, `${m.title} (${m.code})`), `. ${FIT[m.fit]}. ${m.note}`) : null;
  }
  const used = map.filter((x) => x.code === t.id);
  return page === "cpi" && used.length ? h("div", { class: "gloss-note small" }, h("strong", {}, "In this app, used for: "),
    h("ul", {}, used.map((m) => h("li", {}, link(`bls:${m.line}`, m.label), `. ${FIT[m.fit]}. ${m.note}`)))) : null;
}

async function termPage(body, { page, id, go, setTerm }) {
  const d = await api("/api/glossary");
  const items = d[page].map((t) => ({ key: t.id, title: t.term, group: t.group, el: entry(t.id, t.term,
    paragraphs(t.text),
    t.note ? appNote(t.note) : null,
    t.parts ? h("dl", { class: "gloss-parts" }, t.parts.map((p) => [h("dt", {}, p.name), h("dd", {}, p.text)])) : null,
    t.covers ? [h("p", { class: "small" }, "Made up of these published indexes:"), h("ul", {}, t.covers.map((c) => h("li", {}, c)))] : null,
    priceLinks(page, t, d.price_map, go),
    t.source ? h("p", { class: "muted small" }, `From the ${d.sources[t.source].name}: ${t.where}`) : null) }));
  const used = [...new Set(d[page].map((t) => t.source).filter(Boolean)), ...(page === "census" ? [] : ["cpi_map"])];
  body.replaceChildren(
    h("p", { class: "muted small" }, "Definitions are quoted word for word, sometimes shortened to the sentences that define the term. Lines marked “In this app” are this app's own remarks."),
    page === "cpi" ? h("p", { class: "muted small" }, "The Consumer Price Index (CPI) measures how prices change. These are the national indexes this app uses to separate price changes from changes in how much households buy. BLS matches single items between its spending survey and the CPI; the choice of one index for each spending line is this app's. The figures for how much an index covers are this app's count, from that match and 2025 spending.") : null,
    withIndex(byGroup(items), setTerm, page),
    bibliography(used.map((k) => [`${d.sources[k].title} Retrieved ${d.retrieved}.`, d.sources[k].url])));
  if (id) focusEntry(id);
}

/** Text with every "Industry 453310" turned into a link to that entry. */
function linked(text, go) {
  const parts = text.split(NAICS_REF), out = [parts[0]];
  for (let i = 1; i < parts.length; i += 3) {
    out.push(parts[i], h("button", { type: "button", class: "link", onclick: () => go(`industry:${parts[i + 1]}`) }, parts[i + 1]), parts[i + 2]);
  }
  return out;
}

/** The manual's cross-references: often a lead-in ending in a dash, then a list. */
function elsewhere(items, go) {
  const tidy = items.map((x) => x.replaceAll(" -- ", " – ").replace(/ --$/, ":")), lead = tidy[0].endsWith(":") ? tidy.shift() : null;
  return [h("h4", {}, "Counted somewhere else"), lead ? h("p", {}, lead) : null, h("ul", {}, tidy.map((x) => h("li", {}, linked(x, go))))];
}

const industryButtons = (rows, go) => h("div", { class: "gloss-list" }, rows.map((r) =>
  h("button", { type: "button", onclick: () => go(`industry:${r.code}`) }, h("strong", {}, r.code), ` ${r.title}`)));

async function industryPage(body, { id, go, state }) {
  const code = id || state.naics;
  const [all, d, terms] = await Promise.all([api("/api/glossary/industries"),
    api("/api/glossary/industry", { code }).catch((e) => ({ error: e })), api("/api/glossary")]);
  const src = terms.sources.naics;
  const crumbs = d.error ? null : h("div", { class: "crumbs" }, d.path.map((p) => [h("button", { type: "button", onclick: () => go(`industry:${p.code}`) }, `${p.code} ${p.title}`), "›"]), h("span", {}, d.code));
  body.replaceChildren(
    h("p", { class: "muted small" }, "Every business is filed under one industry code. These are the official descriptions, word for word. The app opens on the type of business chosen on the other tabs."),
    d.error ? h("div", { class: "notice" }, `${d.error.message} The list of industries on other tabs also holds older and newer codes that this edition does not describe.`)
      : h("div", {}, crumbs, entry(d.code, `${d.code} ${d.title}`,
        d.same_as ? appNote(`This level covers the same businesses as ${d.same_as.code} ${d.same_as.title}, so the manual describes them once.`) : null,
        paragraphs(d.text),
        d.examples.length ? [h("h4", {}, "Examples"), h("ul", {}, d.examples.map((x) => h("li", {}, x)))] : null,
        d.elsewhere.length ? elsewhere(d.elsewhere, go) : null,
        h("p", { class: "muted small" }, `From the 2017 NAICS Manual, page ${d.page}`)),
      d.children.length ? [h("h2", { class: "gloss-group" }, "Inside this industry"), industryButtons(d.children, go)] : null),
    h("h2", { class: "gloss-group" }, "All sectors"), industryButtons(all.rows, go),
    bibliography([[`${src.title} Retrieved ${terms.retrieved}.`, src.url]]));
}

function fredEntry(s, go) {
  if (s.error) return entry(s.id, s.label, h("div", { class: "notice small" }, s.error));
  return entry(s.id, s.label || s.title,
    h("p", { class: "muted small" }, `${s.title} (${s.id}). ${[s.units, s.frequency, s.seasonal].filter(Boolean).join(", ")}.`),
    s.notes.length ? paragraphs(s.notes) : h("p", {}, "FRED publishes no notes for this series."),
    s.industry ? h("p", { class: "gloss-note small" }, h("strong", {}, "What these stores sell: "), "see industry ",
      h("button", { type: "button", class: "link", onclick: () => go(`industry:${s.industry.code}`) }, `${s.industry.code} ${s.industry.title}`), ".") : null);
}

async function fredPage(body, { id, go, params, state, setTerm }) {
  if (!state.status?.keys?.fred) {
    body.replaceChildren(h("div", { class: "notice small" }, "FRED's definitions are fetched live. Add a free FRED_API_KEY to .env to see them."));
    return;
  }
  body.replaceChildren(loading("Loading FRED's notes…"));
  const d = await api("/api/glossary/fred", params);
  const rows = [...d.rows];
  if (id && !rows.some((r) => r.id === id)) {
    rows.unshift({ id, group: "Series you looked up", ...await api("/api/glossary/fred/series", { series_id: id }).catch((e) => ({ label: id, error: e.message })) });
  }
  const custom = h("input", { type: "text", placeholder: "Any FRED series ID", "aria-label": "FRED series ID" });
  const items = rows.map((r) => ({ key: r.id, title: r.label || r.title, group: r.group, el: fredEntry(r, go) }));
  body.replaceChildren(
    h("p", { class: "muted small" }, "Notes come straight from FRED for the series this app offers, including those for the selected state or county. Some notes only say who publishes the series."),
    h("form", { class: "toolbar", onsubmit: (e) => { e.preventDefault(); const v = custom.value.trim().toUpperCase(); if (v) go(`fred:${v}`); } }, custom, h("button", { type: "submit" }, "Look up")),
    withIndex(byGroup(items), setTerm, "fred"),
    bibliography(rows.filter((r) => !r.error).map((r) => [`${r.title} [${r.id}]. Retrieved from FRED, Federal Reserve Bank of St. Louis.`, `https://fred.stlouisfed.org/series/${r.id}`])),
    h("p", { class: "muted small" }, FRED_NOTICE));
  if (id) focusEntry(id);
}

/** Matches from the BLS and Census terms and from every industry description. */
async function results(body, q, go, current) {
  const [d, ind] = await Promise.all([api("/api/glossary"), api("/api/glossary/industries", { q })]);
  if (!current()) return; // a newer search is running
  const words = q.toLowerCase().split(/\s+/);
  const find = (page) => d[page].map((t) => {
    const all = [t.term, t.note, ...t.text, ...(t.covers || []), ...(t.parts || []).flatMap((p) => [p.name, p.text])].join(" ").toLowerCase();
    return { t, rank: words.every((w) => t.term.toLowerCase().includes(w)) ? 0 : words.every((w) => all.includes(w)) ? 1 : 9 };
  }).filter((x) => x.rank < 9).sort((a, b) => a.rank - b.rank);
  const list = (page) => h("div", { class: "gloss-list" }, find(page).map(({ t }) => h("button", { type: "button", onclick: () => go(`${page}:${t.id}`) }, h("strong", {}, t.term), ` ${t.group}`)));
  const section = (title, rows, el) => (rows ? [h("h2", { class: "gloss-group" }, title), el] : null);
  const bls = find("bls").length, cpi = find("cpi").length, census = find("census").length;
  body.replaceChildren(h("div", {},
    bls + cpi + census + ind.total ? null : h("p", {}, `Nothing matches “${q}”. FRED series are not searched here; open the Economic series page for those.`),
    section("Spending and jobs", bls, list("bls")),
    section("Prices", cpi, list("cpi")),
    section("People, homes and businesses", census, list("census")),
    section(ind.total > ind.rows.length ? `Industries, first ${ind.rows.length} of ${ind.total}` : "Industries", ind.total, industryButtons(ind.rows, go))));
}
