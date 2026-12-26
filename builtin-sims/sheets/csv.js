/**
 * RFC 4180 CSV/TSV parser and serializer. Pure: no DOM.
 * Quoted fields, embedded delimiters, multiline cells, BOM and CRLF.
 */

const BOM = '\uFEFF';

export function stripBom(text) {
  const s = String(text ?? '');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s.startsWith(BOM) ? s.slice(BOM.length) : s;
}

export function detectDelimiter(text) {
  const sample = stripBom(text).split(/\r\n|\n|\r/, 6).join('\n');
  let commas = 0;
  let tabs = 0;
  let inQuotes = false;
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if (ch === '"') {
      if (inQuotes && sample[i + 1] === '"') {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === ',') commas += 1;
    else if (ch === '\t') tabs += 1;
  }
  return tabs > commas ? '\t' : ',';
}

/**
 * Parse CSV or TSV text into an array of rows (arrays of strings).
 * Does not coerce types. Empty input yields [].
 */
export function parseCsv(text, { delimiter } = {}) {
  const src = stripBom(text);
  if (!src) return [];
  const d = delimiter == null ? detectDelimiter(src) : delimiter;
  const rows = [];
  let row = [];
  let field = '';
  let i = 0;
  let inQuotes = false;
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === d) {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      i += src[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (inQuotes) {
    row.push(field);
    rows.push(row);
  } else if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  } else if (src.endsWith('\n') || src.endsWith('\r')) {
    /* trailing newline does not add an extra empty row */
  }
  return rows;
}

function needsQuotes(value, delimiter) {
  const s = String(value ?? '');
  return (
    s.includes('"') ||
    s.includes('\n') ||
    s.includes('\r') ||
    (delimiter && s.includes(delimiter)) ||
    s.startsWith(' ') ||
    s.endsWith(' ')
  );
}

function quoteField(value, delimiter) {
  const s = String(value ?? '');
  if (!needsQuotes(s, delimiter)) return s;
  return `"${s.replaceAll('"', '""')}"`;
}

export function serializeCsv(rows, { delimiter = ',', newline = '\r\n' } = {}) {
  const lines = (rows || []).map((row) =>
    (Array.isArray(row) ? row : []).map((cell) => quoteField(cell, delimiter)).join(delimiter),
  );
  return lines.join(newline);
}

/**
 * True when a token should stay text so leading zeros and long IDs survive.
 */
export function keepAsText(raw) {
  if (raw == null) return false;
  const s = String(raw);
  if (!s) return false;
  if (/^0[0-9]/.test(s)) return true;
  if (/^[+-]?[0-9]{16,}$/.test(s)) return true;
  if (/^[0-9]+-[0-9]+$/.test(s)) return true;
  return false;
}

export function looksNumeric(raw) {
  if (raw == null) return false;
  const s = String(raw).trim();
  if (!s || keepAsText(s)) return false;
  if (!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(s)) return false;
  const n = Number(s);
  return Number.isFinite(n);
}

const api = {
  stripBom,
  detectDelimiter,
  parseCsv,
  serializeCsv,
  keepAsText,
  looksNumeric,
};
globalThis.SheetsCsv = api;
export default api;
