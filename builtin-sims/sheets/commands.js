/**
 * Typed Sheets commands. Read commands return data. Write commands return
 * proposals {operations, summary} and never save.
 */

const Formula = () => globalThis.SheetsFormula;
const Workbook = () => globalThis.SheetsWorkbook;

export const COMMANDS = [
  {
    id: 'list_sheets',
    title: 'List sheets',
    effect: 'read',
    params: {
      type: 'object',
      properties: {},
    },
  },
  {
    id: 'read_range',
    title: 'Read a range',
    effect: 'read',
    params: {
      type: 'object',
      properties: {
        sheet: { type: 'string', description: 'Sheet name' },
        range: { type: 'string', description: 'A1 range such as A1:C20' },
      },
      required: ['range'],
    },
  },
  {
    id: 'propose_sheet',
    title: 'Propose a new sheet',
    effect: 'write',
    params: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        rows: {
          type: 'array',
          items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } },
          description: 'Grid of values for the new sheet',
        },
        csv: { type: 'string', description: 'CSV text to fill the sheet' },
      },
    },
  },
  {
    id: 'set_range',
    title: 'Set a range',
    effect: 'write',
    params: {
      type: 'object',
      properties: {
        sheet: { type: 'string' },
        range: { type: 'string' },
        values: { type: 'array', items: { type: 'array' } },
      },
      required: ['range', 'values'],
    },
  },
  {
    id: 'add_chart',
    title: 'Add a chart',
    effect: 'write',
    params: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['bar', 'line'] },
        sheet: { type: 'string' },
        title: { type: 'string' },
        categories: { type: 'string' },
        series: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, range: { type: 'string' } },
            required: ['range'],
          },
        },
        xLabel: { type: 'string' },
        yLabel: { type: 'string' },
      },
      required: ['categories', 'series'],
    },
  },
  {
    id: 'import_csvs',
    title: 'Import CSVs as sheets',
    effect: 'write',
    params: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, text: { type: 'string' } },
            required: ['text'],
          },
        },
      },
      required: ['files'],
    },
  },
];

const RANGE_CAP = 4000;

function parseRange(range, sheetName) {
  const spec = globalThis.SheetsCharts.parseRangeA1(range);
  if (!spec) throw new Error('Give a range such as A1:C10');
  spec.sheet = spec.sheet || sheetName || null;
  const size = (spec.c1 - spec.c0 + 1) * (spec.r1 - spec.r0 + 1);
  if (size > RANGE_CAP) throw new Error(`Range is too large (max ${RANGE_CAP} cells)`);
  return spec;
}

function cloneBook(state) {
  return Workbook().parseWorkbook(state.serialize());
}

function pathOf(session) {
  return session?.path || session?.name || 'workbook.physheet';
}

function proposalFrom(state, session, mutate, summary) {
  const next = globalThis.SheetsWorkbook.createWorkbookState(cloneBook(state));
  mutate(next);
  const content = next.serialize();
  const baseRevision = session?.rev ?? null;
  return {
    summary,
    proposed: content,
    operations: [
      {
        id: `op_${Math.random().toString(36).slice(2, 8)}`,
        kind: session?.handle || session?.path ? 'write' : 'create',
        path: pathOf(session),
        baseRevision,
        content,
      },
    ],
  };
}

export function runCommand(state, id, params = {}, session = {}) {
  const cmd = COMMANDS.find((c) => c.id === id);
  if (!cmd) throw new Error(`Unknown command "${id}"`);
  if (cmd.effect === 'read') return readCommand(state, id, params);
  return writeCommand(state, id, params, session);
}

function readCommand(state, id, params) {
  if (id === 'list_sheets') {
    return {
      sheets: state.book.sheets.map((s) => ({
        id: s.id,
        name: s.name,
        rows: s.rows,
        cols: s.cols,
        cells: Object.keys(s.cells).length,
      })),
      activeSheet: state.book.activeSheet,
    };
  }
  if (id === 'read_range') {
    const spec = parseRange(params.range, params.sheet);
    const sheet = spec.sheet ? state.sheet(spec.sheet) : state.active();
    if (!sheet) throw new Error('That sheet is not in this workbook');
    const values = [];
    const formulas = [];
    for (let r = spec.r0; r <= spec.r1; r++) {
      const row = [];
      const frow = [];
      for (let c = spec.c0; c <= spec.c1; c++) {
        const cell = state.get(c, r, sheet.id);
        row.push(cell?.t === 'e' ? cell.v : cell?.v ?? '');
        frow.push(cell?.f || null);
      }
      values.push(row);
      formulas.push(frow);
    }
    return {
      sheet: sheet.name,
      range: params.range,
      values,
      formulas,
    };
  }
  throw new Error(`Unknown command "${id}"`);
}

function writeCommand(state, id, params, session) {
  if (id === 'propose_sheet') {
    const name = String(params.name || 'Summary').trim() || 'Summary';
    return proposalFrom(
      state,
      session,
      (next) => {
        const sheet = next.addSheet(name);
        if (params.csv) {
          const rows = globalThis.SheetsCsv.parseCsv(params.csv);
          let r = 0;
          for (const line of rows) {
            next.setRange(0, r, [line], sheet.id);
            r += 1;
          }
        } else if (Array.isArray(params.rows)) {
          next.setRange(0, 0, params.rows, sheet.id);
        }
      },
      `Add sheet “${name}” built from the given values.`,
    );
  }
  if (id === 'set_range') {
    const spec = parseRange(params.range, params.sheet);
    const values = params.values;
    if (!Array.isArray(values)) throw new Error('values must be a grid');
    return proposalFrom(
      state,
      session,
      (next) => {
        const sheet = spec.sheet ? next.sheet(spec.sheet) : next.active();
        if (!sheet) throw new Error('That sheet is not in this workbook');
        next.setRange(spec.c0, spec.r0, values, sheet.id);
      },
      `Set ${params.range} on ${params.sheet || 'the active sheet'}.`,
    );
  }
  if (id === 'add_chart') {
    return proposalFrom(
      state,
      session,
      (next) => {
        const sheet = params.sheet ? next.sheet(params.sheet) : next.active();
        next.addChart({
          type: params.type,
          sheet: sheet?.id,
          title: params.title,
          categories: params.categories,
          series: params.series,
          xLabel: params.xLabel,
          yLabel: params.yLabel,
        });
      },
      `Add a ${(params.type || 'bar')} chart from ${params.categories}.`,
    );
  }
  if (id === 'import_csvs') {
    const files = params.files || [];
    if (!files.length) throw new Error('Give one or more CSV files');
    return proposalFrom(
      state,
      session,
      (next) => next.importCsvSheets(files),
      `Import ${files.length} CSV file${files.length === 1 ? '' : 's'} as sheets.`,
    );
  }
  throw new Error(`Unknown command "${id}"`);
}

const api = { COMMANDS, runCommand };
globalThis.SheetsCommands = api;
export default api;
