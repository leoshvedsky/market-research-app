// Read a CSV downloaded from Google Trends. Google has no open API, so the person downloads the file.
// Time files:   "Week,coffee shop: (California)" then "2025-12-21,74"
// Region files: "Metro,coffee shop: (12/21/24 - 12/21/25)" then "Los Angeles CA,81"

function cells(line) {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  return [...out, cur.trim()];
}

function score(v) {
  if (!v) return null;
  if (v.startsWith("<")) return 0.5; // Google prints "<1"
  const n = Number(v.replace("%", ""));
  return Number.isFinite(n) ? n : null;
}

/** Returns { kind: "time" | "region", terms: [name], rows: [{ key, values }] }. Throws if unreadable. */
export function parseTrendsCSV(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map(cells);
  const start = lines.findIndex((l, i) => l.length > 1 && l.slice(1).every(Boolean)
    && lines[i + 1]?.length === l.length && lines[i + 1].slice(1).every((v) => v === "" || score(v) !== null));
  if (start < 0) throw new Error("This does not look like a Google Trends CSV. Use the download button on a Google Trends chart.");
  const width = lines[start].length, rows = [];
  for (const l of lines.slice(start + 1)) {
    if (l.length !== width) break; // a blank line ends the block
    rows.push({ key: l[0], values: l.slice(1).map(score) });
  }
  return {
    kind: /^\d{4}-\d{2}/.test(rows[0].key) ? "time" : "region",
    terms: lines[start].slice(1).map((t) => t.replace(/:\s*\(.*\)$/, "")),
    rows,
  };
}
