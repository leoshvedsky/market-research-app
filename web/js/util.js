// Small shared helpers: API calls, number formatting, DOM building, CSV export.

const memo = new Map();

/** GET a JSON API route. Responses are memoised for the session; the server caches on disk too. */
export async function api(path, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const url = `${path}${qs.toString() ? "?" + qs : ""}`;
  if (memo.has(url)) return memo.get(url);
  const p = fetch(url).then(async (r) => {
    const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) {
      const err = new Error(body.error || `HTTP ${r.status}`);
      err.source = body.source; err.status = r.status;
      throw err;
    }
    return body;
  });
  memo.set(url, p);
  p.catch(() => memo.delete(url));
  return p;
}

export function clearMemo() { memo.clear(); }

const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const nfSmall = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 2 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function fmt(value, kind = "num") {
  if (value === null || value === undefined || Number.isNaN(value)) return "n/a";
  switch (kind) {
    case "money": return usd.format(value);
    case "money_compact": return "$" + compact.format(value);
    case "pct": return nf1.format(value).replace(/^-0$/, "0") + "%";
    case "count": return nf0.format(value);
    case "compact": return compact.format(value);
    default: return value && Math.abs(value) < 1 ? nfSmall.format(value) : nf1.format(value); // 0.043, not 0
  }
}

/** "+12% vs CA" style comparison against a benchmark. */
export function delta(value, bench, kind) {
  if (value == null || bench == null || bench === 0) return null;
  if (kind === "pct") {
    const d = value - bench;
    return { text: `${d >= 0 ? "+" : ""}${nf1.format(d)} pts`, up: d >= 0 };
  }
  const d = (value / bench - 1) * 100;
  return { text: `${d >= 0 ? "+" : ""}${nf0.format(d)}%`, up: d >= 0 };
}

/** Tiny hyperscript: h("div", {class: "x"}, "text", child) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function loading(text = "Loading data…") { return h("div", { class: "loading" }, text); }

export function errorBox(err) {
  const msg = err?.message || String(err);
  return h("div", { class: "notice" }, h("strong", {}, err?.source ? `${err.source}: ` : "Error: "), msg);
}

export function downloadCSV(filename, rows, columns) {
  const cols = columns || Object.keys(rows[0] || {});
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [cols.map((c) => esc(c.label || c)).join(","),
    ...rows.map((r) => cols.map((c) => esc(r[c.key || c])).join(","))].join("\n");
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/csv" })), download: filename });
  document.body.append(a); a.click(); a.remove();
}

/** A sortable table. columns: [{key, label, kind}] */
export function table(rows, columns, { maxRows = 500 } = {}) {
  let sortKey = null, asc = false;
  const tbody = h("tbody");
  const render = () => {
    const sorted = [...rows];
    if (sortKey) sorted.sort((a, b) => {
      const x = a[sortKey], y = b[sortKey];
      if (x == null) return 1; if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * (asc ? 1 : -1);
    });
    tbody.replaceChildren(...sorted.slice(0, maxRows).map((r) =>
      h("tr", {}, columns.map((c) => h("td", {}, c.kind ? fmt(r[c.key], c.kind) : (r[c.key] ?? ""))))));
  };
  const head = h("thead", {}, h("tr", {}, columns.map((c) => h("th", {
    scope: "col", title: "Sort",
    onclick: () => { asc = sortKey === c.key ? !asc : false; sortKey = c.key; render(); },
  }, c.label))));
  render();
  return h("div", { class: "table-wrap" }, h("table", {}, head, tbody));
}

export function card(title, subtitle, ...body) {
  return h("div", { class: "card" },
    h("div", { class: "card-head" }, h("h3", {}, title), subtitle ? h("span", { class: "muted small" }, subtitle) : null),
    ...body);
}

/** Link to a glossary entry, such as "bls:FOOTWEAR" or "industry:448320". Back returns to the page you left. */
export function defineLink(term, text = "Definition") {
  return h("a", { href: "#", class: "small define", onclick: (e) => {
    e.preventDefault();
    const p = new URLSearchParams(location.hash.slice(1));
    p.set("tab", "glossary"); p.set("term", term);
    location.hash = p.toString();
  } }, text);
}

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } },
};
