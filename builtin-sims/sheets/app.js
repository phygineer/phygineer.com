/**
 * Sheets app: document handles, grid chrome, charts, agent commands.
 */
const Studio = globalThis.Studio;
const $ = (sel) => document.querySelector(sel);

const DRAFT_KEY = 'sheets-draft';
let state = globalThis.SheetsWorkbook.createWorkbookState();
let session = emptySession();
let dirty = false;
let autosaveTimer = 0;
let theirsText = '';
let mineText = '';
function emptySession() {
  return { handle: null, name: 'Workbook.physheet', mime: globalThis.SheetsWorkbook.WORKBOOK_MIME, rev: null, path: null, conflict: null };
}

function docs() {
  return globalThis.Phy?.documents;
}

function markDirty(on = true) {
  dirty = on;
  docs()?.setDirty?.(on);
  Studio?.unsaved?.(on);
  if (on) scheduleAutosave();
}

function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    void save({ quiet: true }).catch(() => {});
  }, 1200);
}

function decodeBytes(payload) {
  if (payload == null) return '';
  if (typeof payload === 'string') return payload;
  if (typeof payload.text === 'string') return payload.text;
  const data = payload.bytes || payload.data;
  if (typeof data === 'string') return data;
  if (data instanceof Uint8Array) return new TextDecoder().decode(data);
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  return '';
}

function loadText(text, name = session.name) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
    state.load(globalThis.SheetsWorkbook.workbookFromCsv(text, { name: name.replace(/\.(csv|tsv)$/i, ''), delimiter: lower.endsWith('.tsv') ? '\t' : undefined }));
  } else {
    state.load(text);
  }
  renderAll();
  markDirty(false);
}

async function openPayload(opened) {
  let payload = opened;
  if (opened?.handle && docs()?.read) {
    try {
      payload = { ...opened, ...(await docs().read(opened.handle)) };
    } catch {
      /* metadata only */
    }
  }
  session = { ...emptySession(), ...opened, conflict: null };
  const text = decodeBytes(payload);
  loadText(text, opened?.name || session.name);
  hideConflict();
}

async function save({ quiet = false, asCopy = false } = {}) {
  const api = docs();
  const content = state.serialize();
  if (!api) {
    await persistDraft(content);
    if (!quiet) Studio?.toast?.('Saved locally');
    markDirty(false);
    return true;
  }
  if (asCopy || !session.handle) {
    const result = await api.saveAs(content, { suggestedName: suggestName('.physheet'), mime: globalThis.SheetsWorkbook.WORKBOOK_MIME });
    Object.assign(session, result || {});
    markDirty(false);
    hideConflict();
    if (!quiet) Studio?.toast?.('Saved');
    return true;
  }
  try {
    const result = await api.save(session.handle, content, { expected: session.rev, expectedRev: session.rev });
    if (result && typeof result === 'object') {
      if (result.rev != null) session.rev = result.rev;
      if (result.handle) session.handle = result.handle;
    }
    session.conflict = null;
    markDirty(false);
    hideConflict();
    if (!quiet) Studio?.toast?.('Saved');
    return true;
  } catch (err) {
    if (String(err?.code).toLowerCase() === 'conflict') {
      mineText = content;
      try {
        const latest = await api.read(session.handle);
        theirsText = decodeBytes(latest);
        session.rev = latest.rev ?? session.rev;
      } catch {
        theirsText = '';
      }
      session.conflict = { code: 'conflict', path: err.path, expected: err.expected, actual: err.actual || err.current?.rev, message: err.message };
      showConflict();
      if (!quiet) Studio?.toast?.('Could not save: this file changed in another window', 'error');
      return false;
    }
    throw err;
  }
}

function showConflict() {
  const box = $('#conflict');
  box.hidden = false;
  $('#conflict-text').textContent =
    'This file changed in another window. Your copy and the saved copy are both here so you can keep either or both.';
}

function hideConflict() {
  $('#conflict').hidden = true;
}

function suggestName(ext) {
  const base = (session.name || 'Workbook').replace(/\.(csv|tsv|physheet)$/i, '');
  return base + ext;
}

async function persistDraft(content) {
  try {
    await globalThis.Phy?.store?.set(DRAFT_KEY, content);
  } catch {
    /* sandbox without store */
  }
}

async function recoverDraft() {
  try {
    const draft = await globalThis.Phy?.store?.get(DRAFT_KEY);
    if (draft) {
      loadText(draft, 'Recovered.physheet');
      markDirty(true);
      Studio?.toast?.('Recovered unsaved workbook');
    }
  } catch {
    /* none */
  }
}

const grid = globalThis.SheetsGrid.createGrid($('#grid'), $('#grid-wrap'), {
  sheet: () => state.active(),
  get: (c, r) => state.get(c, r),
  input: (c, r) => state.inputOf(c, r),
  set: (c, r, v) => {
    state.set(c, r, v);
    markDirty();
    renderCharts();
    renderTabs();
  },
  clear: (sel) => {
    state.clearRange(sel.c0, sel.r0, sel.c1, sel.r1);
    markDirty();
    grid.paint();
  },
  paste: (c, r, rows) => {
    state.setRange(c, r, rows);
    markDirty();
    renderAll();
  },
  resizeCol: (c, w) => state.setColWidth(c, w),
  undo: () => {
    state.undo();
    markDirty();
    renderAll();
  },
  redo: () => {
    state.redo();
    markDirty();
    renderAll();
  },
  used: () => state.usedBounds(),
  onSelect: (sel) => {
    const F = globalThis.SheetsFormula;
    $('#cell-name').value = F.formatA1(sel.c0, sel.r0);
    $('#formula').value = state.inputOf(sel.c0, sel.r0);
  },
});

function renderTabs() {
  const tabs = $('#tabs');
  const add = $('#add-sheet');
  tabs.querySelectorAll('[role="tab"]').forEach((el) => el.remove());
  for (const sheet of state.book.sheets) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(sheet.id === state.book.activeSheet));
    tab.textContent = sheet.name;
    tab.addEventListener('click', () => {
      state.setActive(sheet.id);
      renderAll();
    });
    tab.addEventListener('dblclick', () => {
      const name = window.prompt('Sheet name', sheet.name);
      if (name) {
        state.renameSheet(sheet.id, name);
        markDirty();
        renderTabs();
      }
    });
    tabs.insertBefore(tab, add);
  }
}

function renderCharts() {
  const box = $('#charts');
  box.replaceChildren();
  for (const chart of state.book.charts || []) {
    if (chart.sheet && chart.sheet !== state.book.activeSheet) continue;
    const model = globalThis.SheetsCharts.chartModel(state, chart);
    const card = document.createElement('div');
    card.className = 'chart-card';
    const svg = globalThis.SheetsCharts.renderChartSvg(model, { width: 520, height: 280 });
    const wrap = document.createElement('div');
    wrap.setAttribute('role', 'img');
    wrap.setAttribute('aria-label', globalThis.SheetsCharts.chartDescription(model));
    wrap.append(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement);
    const tools = document.createElement('div');
    const png = document.createElement('button');
    png.type = 'button';
    png.className = 'btn sm';
    png.textContent = 'Export PNG';
    png.addEventListener('click', () => exportChart(wrap.querySelector('svg'), 'png', chart.title || 'chart'));
    const svgBtn = document.createElement('button');
    svgBtn.type = 'button';
    svgBtn.className = 'btn sm';
    svgBtn.textContent = 'Export SVG';
    svgBtn.addEventListener('click', () => downloadText((chart.title || 'chart') + '.svg', svg, 'image/svg+xml'));
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'btn sm ghost';
    rm.textContent = 'Remove';
    rm.addEventListener('click', () => {
      state.removeChart(chart.id);
      markDirty();
      renderCharts();
    });
    tools.append(png, svgBtn, rm);
    card.append(wrap, tools);
    box.append(card);
  }
}

function renderAll() {
  grid.paint();
  renderTabs();
  renderCharts();
  const sel = grid.getSelection();
  $('#formula').value = state.inputOf(sel.c0, sel.r0);
  $('#undo').disabled = !state.canUndo();
  $('#redo').disabled = !state.canRedo();
}

function downloadText(name, text, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportChart(svg, kind, title) {
  if (!svg) return;
  if (kind === 'svg') {
    downloadText(`${title}.svg`, new XMLSerializer().serializeToString(svg), 'image/svg+xml');
    return;
  }
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    canvas.getContext('2d').drawImage(img, 0, 0, 640, 360);
    canvas.toBlob((png) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(png);
      a.download = `${title}.png`;
      a.click();
    });
    URL.revokeObjectURL(url);
  };
  img.src = url;
}

function exportSheet(delimiter) {
  const reasons = state.csvLossy();
  if (reasons.length && delimiter) {
    const ok = window.confirm(
      `Saving as CSV/TSV will drop ${reasons.join(', ')}. Use .physheet to keep everything. Continue?`,
    );
    if (!ok) {
      void save({ asCopy: true });
      return;
    }
  }
  const ext = delimiter === '\t' ? '.tsv' : '.csv';
  downloadText(suggestName(ext), state.sheetToCsv(null, { delimiter, computed: false }), delimiter === '\t' ? 'text/tab-separated-values' : 'text/csv');
}

async function pickFiles(multiple = false) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.tsv,.physheet,text/csv,text/tab-separated-values,application/json';
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

$('#new').onclick = () => {
  state = globalThis.SheetsWorkbook.createWorkbookState();
  session = emptySession();
  markDirty(false);
  renderAll();
};
$('#open').onclick = async () => {
  if (docs()?.open) {
    const opened = await docs().open();
    if (opened) await openPayload(opened);
    return;
  }
  const [file] = await pickFiles();
  if (!file) return;
  session.name = file.name;
  loadText(await file.text(), file.name);
  markDirty(false);
};
$('#save').onclick = () => save();
$('#undo').onclick = () => {
  state.undo();
  markDirty();
  renderAll();
};
$('#redo').onclick = () => {
  state.redo();
  markDirty();
  renderAll();
};
$('#add-sheet').onclick = () => {
  state.addSheet();
  markDirty();
  renderAll();
};
$('#import-csv').onclick = async () => {
  const [file] = await pickFiles();
  if (!file) return;
  state.importCsvSheets([{ name: file.name, text: await file.text() }]);
  markDirty();
  renderAll();
};
$('#import-many').onclick = async () => {
  const files = await pickFiles(true);
  if (!files.length) return;
  const packed = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
  state.importCsvSheets(packed);
  markDirty();
  renderAll();
};
$('#export-csv').onclick = () => exportSheet(',');
$('#export-tsv').onclick = () => exportSheet('\t');
$('#export-sheet').onclick = () => save({ asCopy: true });
$('#add-chart').onclick = () => {
  const sel = grid.getSelection();
  const F = globalThis.SheetsFormula;
  const cats = `${F.formatA1(sel.c0, sel.r0)}:${F.formatA1(sel.c0, sel.r1)}`;
  const series = `${F.formatA1(sel.c1, sel.r0)}:${F.formatA1(sel.c1, sel.r1)}`;
  state.addChart({ type: 'bar', title: 'Chart', categories: cats, series: [{ name: 'Series', range: series }], xLabel: 'Category', yLabel: 'Value' });
  markDirty();
  renderCharts();
};
$('#sort-asc').onclick = () => {
  state.sort(grid.getSelection().c0, 'asc');
  markDirty();
  renderAll();
};
$('#sort-desc').onclick = () => {
  state.sort(grid.getSelection().c0, 'desc');
  markDirty();
  renderAll();
};
$('#trim').onclick = () => {
  const s = grid.getSelection();
  state.trimRange(s.c0, s.r0, s.c1, s.r1);
  markDirty();
  renderAll();
};
$('#dedupe').onclick = () => {
  const s = grid.getSelection();
  state.removeDuplicates(s.c0, s.r0, s.c1, s.r1);
  markDirty();
  renderAll();
};
$('#to-number').onclick = () => {
  const s = grid.getSelection();
  state.convertTypes('number', s.c0, s.r0, s.c1, s.r1);
  markDirty();
  renderAll();
};
$('#to-text').onclick = () => {
  const s = grid.getSelection();
  state.convertTypes('text', s.c0, s.r0, s.c1, s.r1);
  markDirty();
  renderAll();
};
$('#ins-row').onclick = () => {
  state.insertRows(grid.getSelection().r0, 1);
  markDirty();
  renderAll();
};
$('#del-row').onclick = () => {
  state.deleteRows(grid.getSelection().r0, 1);
  markDirty();
  renderAll();
};
$('#ins-col').onclick = () => {
  state.insertCols(grid.getSelection().c0, 1);
  markDirty();
  renderAll();
};
$('#del-col').onclick = () => {
  state.deleteCols(grid.getSelection().c0, 1);
  markDirty();
  renderAll();
};

function openDialog(mode) {
  const dlg = $('#dialog');
  dlg.hidden = false;
  dlg.dataset.mode = mode;
  $('#dlg-find-wrap').hidden = mode !== 'replace';
  $('#dlg-rep-wrap').hidden = mode !== 'replace';
  $('#dialog-title').textContent = mode === 'replace' ? 'Find and replace' : 'Filter';
}
$('#filter').onclick = () => openDialog('filter');
$('#find-replace').onclick = () => openDialog('replace');
$('#dlg-cancel').onclick = () => {
  $('#dialog').hidden = true;
};
$('#dlg-ok').onclick = () => {
  const mode = $('#dialog').dataset.mode;
  const col = globalThis.SheetsFormula.lettersToCol($('#dlg-col').value);
  if (mode === 'filter') {
    state.filter([{ col: Math.max(0, col), op: 'contains', value: $('#dlg-val').value, header: true }]);
  } else {
    const s = grid.getSelection();
    state.findReplace($('#dlg-find').value, $('#dlg-rep').value, { range: s });
  }
  $('#dialog').hidden = true;
  markDirty();
  renderAll();
};

$('#formula').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const s = grid.getSelection();
    state.set(s.c0, s.r0, $('#formula').value);
    markDirty();
    renderAll();
  }
});
$('#conflict-mine').onclick = async () => {
  hideConflict();
  session.rev = session.conflict?.actual || session.rev;
  await save();
};
$('#conflict-theirs').onclick = () => {
  if (theirsText) loadText(theirsText, session.name);
  markDirty(false);
  hideConflict();
};
$('#conflict-both').onclick = async () => {
  const api = docs();
  if (api?.saveAs) await api.saveAs(mineText || state.serialize(), { suggestedName: suggestName('-mine.physheet') });
  else downloadText(suggestName('-mine.physheet'), mineText || state.serialize(), 'application/json');
  if (theirsText) loadText(theirsText, session.name);
  hideConflict();
};

state.onChange(() => {
  $('#undo').disabled = !state.canUndo();
  $('#redo').disabled = !state.canRedo();
});

Studio?.tools?.({
  list_sheets: (params) => globalThis.SheetsCommands.runCommand(state, 'list_sheets', params || {}, session),
  read_range: (params) => globalThis.SheetsCommands.runCommand(state, 'read_range', params || {}, session),
  propose_sheet: (params) => globalThis.SheetsCommands.runCommand(state, 'propose_sheet', params || {}, session),
  set_range: (params) => globalThis.SheetsCommands.runCommand(state, 'set_range', params || {}, session),
  add_chart: (params) => globalThis.SheetsCommands.runCommand(state, 'add_chart', params || {}, session),
  import_csvs: (params) => globalThis.SheetsCommands.runCommand(state, 'import_csvs', params || {}, session),
});

docs()?.onOpen?.(openPayload);
globalThis.Phy?.onOpenFile?.((file) => {
  if (file?.content != null) loadText(typeof file.content === 'string' ? file.content : decodeBytes(file), file.name);
});

window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  const packed = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
  if (packed.length === 1 && /\.physheet$/i.test(packed[0].name)) loadText(packed[0].text, packed[0].name);
  else {
    state.importCsvSheets(packed);
    markDirty();
  }
  renderAll();
});

globalThis.SheetsApp = {
  state: () => state,
  session: () => session,
  loadText,
  save,
  openPayload,
  renderAll,
  markDirty,
  showConflict: () => {
    mineText = state.serialize();
    theirsText = mineText;
    session.conflict = { code: 'conflict', expected: '1', actual: '2' };
    showConflict();
  },
  run: (id, params) => globalThis.SheetsCommands.runCommand(state, id, params, session),
};

renderAll();
if (new URLSearchParams(location.search).get('recover') !== '0') recoverDraft();
