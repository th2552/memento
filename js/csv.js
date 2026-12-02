// RFC 4180 CSV parsing / writing (quoted fields, embedded newlines, "" escapes).

export function parseDelimited(text, delim = ",") {
  const rows = [];
  let row = [], field = "", i = 0, inQuotes = false;
  text = text.replace(/^﻿/, "");
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === "") { inQuotes = true; i++; continue; }
    if (ch === delim) { row.push(field); field = ""; i++; continue; }
    if (ch === "\r") { i++; continue; }
    if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
    field += ch; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function parseCSV(text) {
  const rows = parseDelimited(text, ",").filter(r => r.some(c => c.trim() !== ""));
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim());
  return rows.slice(1).map(r => Object.fromEntries(head.map((h, k) => [h, r[k] ?? ""])));
}

function esc(v) {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCSV(objs, cols) {
  return [cols.join(","), ...objs.map(o => cols.map(c => esc(o[c])).join(","))].join("\n") + "\n";
}
