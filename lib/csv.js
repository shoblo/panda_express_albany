// Minimal RFC 4180 CSV parser: quoted fields, doubled quotes, newlines inside quotes.
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', i = 0, quoted = false;
  text = String(text).replace(/^﻿/, '');
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"') { quoted = true; i++; continue; }
    if (ch === ',') { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += ch; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// First row = headers. Returns objects keyed by trimmed header; blank rows dropped.
export function csvToObjects(text) {
  const rows = parseCSV(text);
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim());
  return rows.slice(1)
    .filter(r => r.some(v => String(v).trim() !== ''))
    .map((r, n) => {
      const o = { _row: n + 2 };            // sheet row number, for error messages
      head.forEach((h, j) => { if (h) o[h] = (r[j] ?? '').trim(); });
      return o;
    });
}
