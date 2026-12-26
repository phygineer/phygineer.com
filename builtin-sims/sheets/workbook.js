/**
 * Workbook model: sheets, sparse cells, recalc, undo, sort/filter, cleaning.
 * Format: phygineer-workbook@1
 */

const Formula = () => {
  const m = globalThis.SheetsFormula;
  if (!m) throw new Error('formula.js must load before workbook.js');
  return m;
};
const Csv = () => {
  const m = globalThis.SheetsCsv;
  if (!m) throw new Error('csv.js must load before workbook.js');
  return m;
};

export const WORKBOOK_FORMAT = 'phygineer-workbook@1';
export const WORKBOOK_MIME = 'application/vnd.phygineer.workbook+json';

const MAX_ROWS = 10_000;
const MAX_COLS = 200;
const DEFAULT_ROWS = 100;
const DEFAULT_COLS = 26;
const UNDO_LIMIT = 80;
const KEY = (col, row) => `${col}:${row}`;

function uid(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function cellKey(col, row) {
  return KEY(col, row);
}

export function inferRaw(raw) {
  if (raw == null) return { kind: 'empty', raw: '' };
  if (typeof raw === 'number' && Number.isFinite(raw)) return { kind: 'number', raw, value: raw };
  if (typeof raw === 'boolean') return { kind: 'bool', raw, value: raw };
  const text = String(raw);
  if (!text) return { kind: 'empty', raw: '' };
  if (text.startsWith('=')) return { kind: 'formula', raw: text, formula: text };
  if (text.startsWith("'")) return { kind: 'text', raw: text, value: text.slice(1) };
  if (Csv().keepAsText(text)) return { kind: 'text', raw: text, value: text };
  if (text.toUpperCase() === 'TRUE') return { kind: 'bool', raw: text, value: true };
  if (text.toUpperCase() === 'FALSE') return { kind: 'bool', raw: text, value: false };
  if (Csv().looksNumeric(text)) return { kind: 'number', raw: text, value: Number(text) };
  return { kind: 'text', raw: text, value: text };
}

function emptySheet(name, index = 0) {
  return {
    id: uid('s'),
    name: name || `Sheet${index + 1}`,
    rows: DEFAULT_ROWS,
    cols: DEFAULT_COLS,
    cells: {},
    colWidths: {},
    filters: [],
    sort: null,
    hiddenRows: [],
  };
}

export function createEmptyWorkbook() {
  const sheet = emptySheet('Sheet1', 0);
  return {
    format: WORKBOOK_FORMAT,
    sheets: [sheet],
    activeSheet: sheet.id,
    charts: [],
  };
}

function majorVersion(format) {
  const m = /^phygineer-workbook@(\d+)/.exec(String(format || ''));
  return m ? Number(m[1]) : null;
}

export function parseWorkbook(text) {
  let data = text;
  if (typeof text === 'string') {
    const trimmed = text.trim();
    if (!trimmed) return createEmptyWorkbook();
    if (trimmed.startsWith('{')) {
      try {
        data = JSON.parse(trimmed);
      } catch {
        throw new Error('This workbook file is not valid JSON.');
      }
    } else {
      return workbookFromCsv(text);
    }
  }
  if (!data || typeof data !== 'object') throw new Error('This is not a workbook.');
  const major = majorVersion(data.format);
  if (data.format && major == null) throw new Error('This file is not a Phygineer workbook.');
  if (major != null && major !== 1) {
    throw new Error(`This workbook uses format ${data.format}, which Sheets cannot open. The file was not changed.`);
  }
  if (!Array.isArray(data.sheets) || !data.sheets.length) {
    return { ...createEmptyWorkbook(), ...data, sheets: [emptySheet('Sheet1', 0)] };
  }
  const sheets = data.sheets.map((sheet, i) => ({
    ...emptySheet(sheet.name || `Sheet${i + 1}`, i),
    ...sheet,
    cells: sheet.cells && typeof sheet.cells === 'object' ? { ...sheet.cells } : {},
    filters: Array.isArray(sheet.filters) ? sheet.filters : [],
    hiddenRows: Array.isArray(sheet.hiddenRows) ? sheet.hiddenRows : [],
    rows: clampInt(sheet.rows, 1, MAX_ROWS, DEFAULT_ROWS),
    cols: clampInt(sheet.cols, 1, MAX_COLS, DEFAULT_COLS),
  }));
  return {
    format: WORKBOOK_FORMAT,
    sheets,
    activeSheet: sheets.some((s) => s.id === data.activeSheet) ? data.activeSheet : sheets[0].id,
    charts: Array.isArray(data.charts) ? data.charts.map((c) => ({ ...c })) : [],
  };
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function workbookFromCsv(text, { name = 'Sheet1', delimiter } = {}) {
  const rows = Csv().parseCsv(text, { delimiter });
  const book = createEmptyWorkbook();
  const sheet = book.sheets[0];
  sheet.name = name;
  fillSheetFromRows(sheet, rows);
  return book;
}

export function fillSheetFromRows(sheet, rows) {
  sheet.cells = {};
  let maxCol = 0;
  const height = Math.min(rows.length, MAX_ROWS);
  for (let r = 0; r < height; r++) {
    const line = rows[r] || [];
    const width = Math.min(line.length, MAX_COLS);
    if (width - 1 > maxCol) maxCol = width - 1;
    for (let c = 0; c < width; c++) {
      const inferred = inferRaw(line[c]);
      if (inferred.kind === 'empty') continue;
      sheet.cells[KEY(c, r)] = cellFromInferred(inferred);
    }
  }
  sheet.rows = Math.max(sheet.rows, height + 20, DEFAULT_ROWS);
  sheet.cols = Math.max(sheet.cols, maxCol + 2, DEFAULT_COLS);
}

function cellFromInferred(inferred) {
  if (inferred.kind === 'formula') return { f: inferred.formula };
  if (inferred.kind === 'number') return { v: inferred.value, t: 'n' };
  if (inferred.kind === 'bool') return { v: inferred.value, t: 'b' };
  return { v: inferred.value, t: 's' };
}

export function serializeWorkbook(book) {
  return `${JSON.stringify(toJSON(book), null, 2)}\n`;
}

export function toJSON(book) {
  return {
    format: WORKBOOK_FORMAT,
    sheets: book.sheets.map((sheet) => ({
      id: sheet.id,
      name: sheet.name,
      rows: sheet.rows,
      cols: sheet.cols,
      cells: sheet.cells,
      colWidths: sheet.colWidths || {},
      filters: sheet.filters || [],
      sort: sheet.sort || null,
      hiddenRows: sheet.hiddenRows || [],
    })),
    activeSheet: book.activeSheet,
    charts: book.charts || [],
  };
}

export function csvLossy(book) {
  const reasons = [];
  if ((book.sheets || []).length > 1) reasons.push('multiple sheets');
  const hasFormula = (book.sheets || []).some((s) => Object.values(s.cells || {}).some((c) => c?.f));
  if (hasFormula) reasons.push('formulas');
  if ((book.charts || []).length) reasons.push('charts');
  const hasFilter = (book.sheets || []).some((s) => (s.filters || []).length || s.sort);
  if (hasFilter) reasons.push('sort or filter state');
  return reasons;
}

export function sheetToRows(sheet, { computed } = {}) {
  let maxR = 0;
  let maxC = 0;
  for (const key of Object.keys(sheet.cells || {})) {
    const [c, r] = key.split(':').map(Number);
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  const rows = [];
  for (let r = 0; r <= maxR; r++) {
    const row = [];
    for (let c = 0; c <= maxC; c++) {
      const cell = sheet.cells[KEY(c, r)];
      if (!cell) {
        row.push('');
        continue;
      }
      if (computed) {
        row.push(displayValue(cell));
      } else if (cell.f) row.push(cell.f);
      else if (cell.t === 'b') row.push(cell.v ? 'TRUE' : 'FALSE');
      else row.push(cell.v == null ? '' : String(cell.v));
    }
    rows.push(row);
  }
  return rows;
}

export function displayValue(cell) {
  if (!cell) return '';
  if (cell.t === 'e') return cell.v;
  if (cell.t === 'b') return cell.v ? 'TRUE' : 'FALSE';
  if (cell.v == null) return '';
  return String(cell.v);
}

function usedBounds(sheet) {
  let maxR = -1;
  let maxC = -1;
  for (const key of Object.keys(sheet.cells || {})) {
    const [c, r] = key.split(':').map(Number);
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  return { maxR, maxC };
}

export function uniqueSheetName(book, base) {
  const names = new Set(book.sheets.map((s) => s.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  let n = 2;
  while (names.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

export function createWorkbookState(initial) {
  let book = initial ? parseWorkbook(initial) : createEmptyWorkbook();
  const undo = [];
  const redo = [];
  const listeners = new Set();
  let snapshot = snapshotOf(book);

  function emit() {
    for (const fn of listeners) fn(book);
  }

  function pushUndo() {
    undo.push(snapshot);
    if (undo.length > UNDO_LIMIT) undo.shift();
    redo.length = 0;
    snapshot = snapshotOf(book);
  }

  function sheetById(id) {
    return book.sheets.find((s) => s.id === (id || book.activeSheet));
  }

  function sheetByName(name) {
    if (!name) return sheetById(book.activeSheet);
    return book.sheets.find((s) => s.name.toLowerCase() === String(name).toLowerCase());
  }

  function mutate(fn) {
    pushUndo();
    const result = fn();
    snapshot = snapshotOf(book);
    emit();
    return result;
  }

  function getRaw(sheet, col, row) {
    return sheet.cells[KEY(col, row)] || null;
  }

  function setCellOn(sheet, col, row, raw) {
    sheet.rows = Math.min(MAX_ROWS, Math.max(sheet.rows, row + 2));
    sheet.cols = Math.min(MAX_COLS, Math.max(sheet.cols, col + 2));
    const inferred = inferRaw(raw);
    if (inferred.kind === 'empty') {
      delete sheet.cells[KEY(col, row)];
      return;
    }
    sheet.cells[KEY(col, row)] = cellFromInferred(inferred);
  }

  function recalc() {
    const F = Formula();
    const visiting = new Set();
    const done = new Set();
    const values = new Map();
    function idOf(sheetId, col, row) {
      return `${sheetId}:${col}:${row}`;
    }
    function readValue(sheet, col, row, stack) {
      const id = idOf(sheet.id, col, row);
      if (values.has(id)) return values.get(id);
      if (visiting.has(id)) {
        const err = new F.FormulaError(F.ERR.CYCLE);
        values.set(id, err);
        return err;
      }
      const cell = getRaw(sheet, col, row);
      if (!cell) {
        values.set(id, '');
        return '';
      }
      if (!cell.f) {
        const v = cell.v;
        values.set(id, v == null ? '' : v);
        return values.get(id);
      }
      visiting.add(id);
      stack.push(id);
      const result = F.evaluateFormula(cell.f, {
        maxOps: 250_000,
        getCell(sheetName, c, r) {
          const target = sheetName ? sheetByName(sheetName) : sheet;
          if (!target) return { missing: true };
          return { value: readValue(target, c, r, stack) };
        },
        getRange(sheetName, c0, r0, c1, r1) {
          const target = sheetName ? sheetByName(sheetName) : sheet;
          if (!target) return [];
          const out = [];
          const cc0 = Math.min(c0, c1);
          const cc1 = Math.max(c0, c1);
          const rr0 = Math.min(r0, r1);
          const rr1 = Math.max(r0, r1);
          if ((cc1 - cc0 + 1) * (rr1 - rr0 + 1) > 100_000) {
            throw new F.FormulaError(F.ERR.NUM);
          }
          for (let r = rr0; r <= rr1; r++) {
            for (let c = cc0; c <= cc1; c++) out.push(readValue(target, c, r, stack));
          }
          return out;
        },
      });
      visiting.delete(id);
      stack.pop();
      done.add(id);
      if (values.has(id) && (values.get(id) instanceof F.FormulaError || F.isError(values.get(id)))) {
        cell.t = 'e';
        cell.v = values.get(id).code || F.ERR.CYCLE;
        return values.get(id);
      }
      if (result instanceof F.FormulaError || F.isError(result)) {
        cell.t = 'e';
        cell.v = result.code || String(result);
        values.set(id, result);
      } else if (typeof result === 'number') {
        cell.t = 'n';
        cell.v = result;
        values.set(id, result);
      } else if (typeof result === 'boolean') {
        cell.t = 'b';
        cell.v = result;
        values.set(id, result);
      } else {
        cell.t = 's';
        cell.v = result == null ? '' : result;
        values.set(id, cell.v);
      }
      return values.get(id);
    }
    for (const sheet of book.sheets) {
      for (const key of Object.keys(sheet.cells)) {
        const [c, r] = key.split(':').map(Number);
        readValue(sheet, c, r, []);
      }
    }
  }

  recalc();

  const api = {
    get book() {
      return book;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    serialize() {
      return serializeWorkbook(book);
    },
    toJSON() {
      return toJSON(book);
    },
    active() {
      return sheetById(book.activeSheet);
    },
    sheet(idOrName) {
      return sheetById(idOrName) || sheetByName(idOrName);
    },
    setActive(id) {
      if (sheetById(id)) {
        book.activeSheet = id;
        emit();
      }
    },
    get(col, row, sheetId) {
      const sheet = sheetById(sheetId);
      return getRaw(sheet, col, row);
    },
    inputOf(col, row, sheetId) {
      const cell = api.get(col, row, sheetId);
      if (!cell) return '';
      return cell.f || (cell.t === 'b' ? (cell.v ? 'TRUE' : 'FALSE') : cell.v == null ? '' : String(cell.v));
    },
    set(col, row, raw, sheetId) {
      mutate(() => {
        setCellOn(sheetById(sheetId) || api.active(), col, row, raw);
        recalc();
      });
    },
    setRange(startCol, startRow, values, sheetId) {
      mutate(() => {
        const sheet = sheetById(sheetId) || api.active();
        for (let r = 0; r < values.length; r++) {
          const line = values[r] || [];
          for (let c = 0; c < line.length; c++) setCellOn(sheet, startCol + c, startRow + r, line[c]);
        }
        recalc();
      });
    },
    clearRange(c0, r0, c1, r1, sheetId) {
      mutate(() => {
        const sheet = sheetById(sheetId) || api.active();
        for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
          for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) delete sheet.cells[KEY(c, r)];
        }
        recalc();
      });
    },
    addSheet(name) {
      return mutate(() => {
        const sheet = emptySheet(uniqueSheetName(book, name || 'Sheet'), book.sheets.length);
        book.sheets.push(sheet);
        book.activeSheet = sheet.id;
        return sheet;
      });
    },
    renameSheet(id, name) {
      mutate(() => {
        const sheet = sheetById(id);
        if (!sheet) return;
        const next = String(name || '').trim();
        if (!next) return;
        if (book.sheets.some((s) => s.id !== id && s.name.toLowerCase() === next.toLowerCase())) return;
        sheet.name = next;
      });
    },
    deleteSheet(id) {
      if (book.sheets.length <= 1) return;
      mutate(() => {
        book.sheets = book.sheets.filter((s) => s.id !== id);
        book.charts = (book.charts || []).filter((c) => c.sheet !== id);
        if (book.activeSheet === id) book.activeSheet = book.sheets[0].id;
      });
    },
    reorderSheet(id, toIndex) {
      mutate(() => {
        const from = book.sheets.findIndex((s) => s.id === id);
        if (from < 0) return;
        const [sheet] = book.sheets.splice(from, 1);
        book.sheets.splice(Math.max(0, Math.min(toIndex, book.sheets.length)), 0, sheet);
      });
    },
    insertRows(at, count = 1, sheetId) {
      mutate(() => shiftDim('rows', at, count, sheetId));
    },
    deleteRows(at, count = 1, sheetId) {
      mutate(() => shiftDim('rows', at, -count, sheetId));
    },
    insertCols(at, count = 1, sheetId) {
      mutate(() => shiftDim('cols', at, count, sheetId));
    },
    deleteCols(at, count = 1, sheetId) {
      mutate(() => shiftDim('cols', at, -count, sheetId));
    },
    setColWidth(col, width, sheetId) {
      const sheet = sheetById(sheetId) || api.active();
      sheet.colWidths = sheet.colWidths || {};
      sheet.colWidths[String(col)] = Math.max(48, Math.min(480, width));
      emit();
    },
    sort(col, dir = 'asc', { header = true } = {}, sheetId) {
      mutate(() => {
        const sheet = sheetById(sheetId) || api.active();
        const { maxR, maxC } = usedBounds(sheet);
        if (maxR < 0) return;
        const start = header ? 1 : 0;
        const rows = [];
        for (let r = start; r <= maxR; r++) {
          const line = [];
          for (let c = 0; c <= maxC; c++) line.push(sheet.cells[KEY(c, r)] || null);
          rows.push({ r, line, key: sortKey(sheet.cells[KEY(col, r)]) });
        }
        rows.sort((a, b) => (dir === 'desc' ? -cmpKey(a.key, b.key) : cmpKey(a.key, b.key)));
        for (let r = start; r <= maxR; r++) {
          for (let c = 0; c <= maxC; c++) delete sheet.cells[KEY(c, r)];
        }
        rows.forEach((item, i) => {
          const r = start + i;
          item.line.forEach((cell, c) => {
            if (cell) sheet.cells[KEY(c, r)] = clone(cell);
          });
        });
        sheet.sort = { col, dir, header };
        recalc();
      });
    },
    filter(conditions, sheetId) {
      mutate(() => {
        const sheet = sheetById(sheetId) || api.active();
        sheet.filters = Array.isArray(conditions) ? conditions.map((c) => ({ ...c })) : [];
        applyFilters(sheet);
      });
    },
    trimRange(c0, r0, c1, r1, sheetId) {
      mutate(() => {
        const sheet = sheetById(sheetId) || api.active();
        for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
          for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) {
            const cell = sheet.cells[KEY(c, r)];
            if (!cell || cell.f) continue;
            if (typeof cell.v === 'string') cell.v = cell.v.trim();
          }
        }
      });
    },
    removeDuplicates(c0, r0, c1, r1, sheetId) {
      mutate(() => {
        const sheet = sheetById(sheetId) || api.active();
        const seen = new Set();
        const minC = Math.min(c0, c1);
        const maxC = Math.max(c0, c1);
        for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
          const sig = [];
          for (let c = minC; c <= maxC; c++) sig.push(displayValue(sheet.cells[KEY(c, r)]));
          const key = sig.join('\u0001');
          if (seen.has(key)) {
            for (let c = minC; c <= maxC; c++) delete sheet.cells[KEY(c, r)];
          } else seen.add(key);
        }
      });
    },
    findReplace(find, replace, { range, sheetId } = {}) {
      mutate(() => {
        const sheet = sheetById(sheetId) || api.active();
        const { maxR, maxC } = usedBounds(sheet);
        const c0 = range ? Math.min(range.c0, range.c1) : 0;
        const c1 = range ? Math.max(range.c0, range.c1) : maxC;
        const r0 = range ? Math.min(range.r0, range.r1) : 0;
        const r1 = range ? Math.max(range.r0, range.r1) : maxR;
        const needle = String(find ?? '');
        const next = String(replace ?? '');
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const cell = sheet.cells[KEY(c, r)];
            if (!cell) continue;
            if (cell.f && cell.f.includes(needle)) cell.f = cell.f.split(needle).join(next);
            else if (typeof cell.v === 'string' && cell.v.includes(needle)) cell.v = cell.v.split(needle).join(next);
          }
        }
        recalc();
      });
    },
    convertTypes(kind, c0, r0, c1, r1, sheetId) {
      mutate(() => {
        const sheet = sheetById(sheetId) || api.active();
        for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
          for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) {
            const cell = sheet.cells[KEY(c, r)];
            if (!cell || cell.f) continue;
            if (kind === 'number' && Csv().looksNumeric(cell.v)) {
              cell.v = Number(cell.v);
              cell.t = 'n';
            } else if (kind === 'text') {
              cell.v = String(cell.v ?? '');
              cell.t = 's';
            } else if (kind === 'bool') {
              const s = String(cell.v).toUpperCase();
              if (s === 'TRUE' || s === 'FALSE' || cell.t === 'n') {
                cell.v = s === 'TRUE' || Number(cell.v) !== 0;
                cell.t = 'b';
              }
            }
          }
        }
      });
    },
    addChart(spec) {
      return mutate(() => {
        const chart = {
          id: uid('c'),
          type: spec.type === 'line' ? 'line' : 'bar',
          sheet: spec.sheet || book.activeSheet,
          title: spec.title || '',
          categories: spec.categories || '',
          series: Array.isArray(spec.series) ? spec.series : [],
          xLabel: spec.xLabel || '',
          yLabel: spec.yLabel || '',
        };
        book.charts = book.charts || [];
        book.charts.push(chart);
        return chart;
      });
    },
    removeChart(id) {
      mutate(() => {
        book.charts = (book.charts || []).filter((c) => c.id !== id);
      });
    },
    importCsvSheets(files) {
      mutate(() => {
        for (const file of files) {
          const rows = Csv().parseCsv(file.text, { delimiter: file.delimiter });
          const base = String(file.name || 'Sheet').replace(/\.(csv|tsv)$/i, '');
          if (book.sheets.length === 1 && Object.keys(book.sheets[0].cells).length === 0) {
            book.sheets[0].name = uniqueSheetName({ sheets: [] }, base);
            fillSheetFromRows(book.sheets[0], rows);
          } else {
            const sheet = emptySheet(uniqueSheetName(book, base), book.sheets.length);
            fillSheetFromRows(sheet, rows);
            book.sheets.push(sheet);
            book.activeSheet = sheet.id;
          }
        }
        recalc();
      });
    },
    undo() {
      if (!undo.length) return;
      redo.push(snapshotOf(book));
      book = parseWorkbook(undo.pop());
      snapshot = snapshotOf(book);
      recalc();
      emit();
    },
    redo() {
      if (!redo.length) return;
      undo.push(snapshotOf(book));
      book = parseWorkbook(redo.pop());
      snapshot = snapshotOf(book);
      recalc();
      emit();
    },
    canUndo() {
      return undo.length > 0;
    },
    canRedo() {
      return redo.length > 0;
    },
    recalc,
    usedBounds: () => usedBounds(api.active()),
    load(next) {
      book = parseWorkbook(next);
      undo.length = 0;
      redo.length = 0;
      snapshot = snapshotOf(book);
      recalc();
      emit();
    },
    csvLossy: () => csvLossy(book),
    sheetToCsv(sheetId, { delimiter = ',', computed = false } = {}) {
      const sheet = sheetById(sheetId) || api.active();
      return Csv().serializeCsv(sheetToRows(sheet, { computed }), { delimiter });
    },
  };

  function shiftDim(kind, at, count, sheetId) {
    const F = Formula();
    const sheet = sheetById(sheetId) || api.active();
    const next = {};
    for (const [key, cell] of Object.entries(sheet.cells)) {
      const [c, r] = key.split(':').map(Number);
      let col = c;
      let row = r;
      if (kind === 'rows') {
        if (count < 0 && r >= at && r < at - count) continue;
        if (r >= at) row = r + count;
      } else {
        if (count < 0 && c >= at && c < at - count) continue;
        if (c >= at) col = c + count;
      }
      const copy = clone(cell);
      if (copy.f) {
        copy.f = F.adjustFormula(copy.f, { kind, at, count, sheetName: sheet.name });
      }
      next[KEY(col, row)] = copy;
    }
    sheet.cells = next;
    if (kind === 'rows') sheet.rows = Math.min(MAX_ROWS, Math.max(DEFAULT_ROWS, sheet.rows + count));
    else sheet.cols = Math.min(MAX_COLS, Math.max(DEFAULT_COLS, sheet.cols + count));
    for (const other of book.sheets) {
      if (other.id === sheet.id) continue;
      for (const cell of Object.values(other.cells)) {
        if (cell.f) cell.f = F.adjustFormula(cell.f, { kind, at, count, sheetName: sheet.name });
      }
    }
    recalc();
  }

  return api;
}

function snapshotOf(book) {
  return serializeWorkbook(book);
}

function sortKey(cell) {
  if (!cell || cell.v == null || cell.v === '') return { t: 2, v: '' };
  if (cell.t === 'n' || typeof cell.v === 'number') return { t: 0, v: Number(cell.v) };
  return { t: 1, v: String(cell.v).toLowerCase() };
}

function cmpKey(a, b) {
  if (a.t !== b.t) return a.t - b.t;
  if (a.v < b.v) return -1;
  if (a.v > b.v) return 1;
  return 0;
}

function applyFilters(sheet) {
  const { maxR } = usedBounds(sheet);
  const hidden = [];
  const filters = sheet.filters || [];
  for (let r = 0; r <= maxR; r++) {
    let ok = true;
    for (const f of filters) {
      if (f.header && r === 0) continue;
      const cell = sheet.cells[KEY(f.col, r)];
      const text = displayValue(cell);
      const op = f.op || 'contains';
      const want = String(f.value ?? '');
      if (op === 'contains' && !text.toLowerCase().includes(want.toLowerCase())) ok = false;
      else if (op === 'equals' && text.toLowerCase() !== want.toLowerCase()) ok = false;
      else if (op === 'not' && text.toLowerCase().includes(want.toLowerCase())) ok = false;
      else if (op === '>' && !(Number(cell?.v) > Number(want))) ok = false;
      else if (op === '<' && !(Number(cell?.v) < Number(want))) ok = false;
      else if (op === 'blank' && text !== '') ok = false;
      else if (op === 'nonblank' && text === '') ok = false;
      if (!ok) break;
    }
    if (!ok) hidden.push(r);
  }
  sheet.hiddenRows = hidden;
}

globalThis.SheetsWorkbook = {
  WORKBOOK_FORMAT,
  WORKBOOK_MIME,
  createEmptyWorkbook,
  parseWorkbook,
  serializeWorkbook,
  workbookFromCsv,
  createWorkbookState,
  csvLossy,
  sheetToRows,
  displayValue,
  inferRaw,
};
export default globalThis.SheetsWorkbook;
