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
let opening = false;
let theirsText = '';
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
    void save({ quiet: true }).catch((err) => Studio?.toast?.(`Could not save: ${err.message}`, 'error'));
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

/** Show a file the desktop handed over. Its text comes through the handle, which is also where Save writes. */
async function openPayload(opened) {
  opening = true;
  clearTimeout(autosaveTimer);
  try {
    let payload = opened;
    if (opened?.handle && docs()?.read) payload = { ...opened, ...(await docs().read(opened.handle)) };
    loadText(decodeBytes(payload), opened?.name || session.name);
    session = { ...emptySession(), ...opened, path: opened?.relPath || opened?.path || null, rev: payload.rev ?? opened?.rev ?? null, conflict: null };
    hideConflict();
    const draft = await readDraft();
    if (draft && draft.path && draft.path === session.path && draft.rev === session.rev) {
      state.load(draft.content);
      renderAll();
      markDirty();
      Studio?.toast?.('Recovered changes that were not saved');
    }
  } catch (err) {
    Studio?.toast?.(`Could not open ${opened?.name || 'the file'}: ${err.message}`, 'error');
  } finally {
    opening = false;
  }
}

/** The text that belongs in the open file, or null when a CSV cannot hold what this workbook has. */
function fileContent() {
  const ext = /\.(csv|tsv)$/i.exec(session.name || '')?.[1]?.toLowerCase();
  if (!ext) return state.serialize();
  if (csvDrops().length) return null;
  return state.sheetToCsv(null, { delimiter: ext === 'tsv' ? '\t' : ',', computed: false });
}

/** Sorting has already moved the rows and a filter only hides them, so a CSV keeps both. */
const csvDrops = () => state.csvLossy().filter((reason) => reason !== 'sort or filter state');

async function saveCopy() {
  const result = await docs().saveAs(state.serialize(), { suggestedName: suggestName('.physheet'), mime: globalThis.SheetsWorkbook.WORKBOOK_MIME });
  session = { ...emptySession(), ...result };
  saved();
}

function saved() {
  session.conflict = null;
  markDirty(false);
  hideConflict();
  void persistDraft('');
}

async function save({ quiet = false, asCopy = false } = {}) {
  clearTimeout(autosaveTimer);
  const api = docs();
  const content = session.handle && !asCopy ? fileContent() : null;
  if (!api || (quiet && (content === null || session.conflict))) {
    // Nowhere to put it yet without asking: keep it safe here and leave it marked as not saved.
    await persistDraft(state.serialize());
    if (!quiet) Studio?.toast?.('Kept in this browser');
    return true;
  }
  if (session.conflict && !asCopy) {
    showConflict();
    return false;
  }
  if (content === null) {
    if (session.handle && !asCopy) Studio?.toast?.(`A CSV cannot keep ${csvDrops().join(', ')}. Saving as a workbook instead; the CSV stays as it was.`);
    try {
      await saveCopy();
    } catch (err) {
      if (err?.code === 'denied') return false; // The person closed the question.
      throw err;
    }
    Studio?.toast?.('Saved');
    return true;
  }
  const before = state.serialize();
  try {
    const result = await api.save(session.handle, content, { expectedRev: session.rev });
    if (result?.rev != null) session.rev = result.rev;
    if (state.serialize() === before) saved(); // Otherwise more was typed while saving: the next save takes it.
    if (!quiet) Studio?.toast?.('Saved');
    return true;
  } catch (err) {
    if (String(err?.code).toLowerCase() !== 'conflict') throw err;
    let latest = null;
    try {
      latest = await api.read(session.handle);
    } catch {
      /* The choices still work without the other text. */
    }
    theirsText = decodeBytes(latest);
    // session.rev stays: until the person chooses, nothing here may replace the other version.
    session.conflict = { code: 'conflict', path: err.path, expected: err.expected, actual: latest?.rev ?? err.actual ?? err.current?.rev, message: err.message };
    await persistDraft(before);
    showConflict();
    if (!quiet) Studio?.toast?.('Could not save: this file changed in another window', 'error');
    return false;
  }
}

/** Show what another window or an approved agent change saved, unless there are edits here to keep. */
async function takeOutsideChange() {
  if (!session.handle || dirty || opening || session.conflict) return;
  const { handle } = session;
  const next = await docs().read(handle).catch(() => null);
  if (!next || next.rev === session.rev || dirty || opening || session.handle !== handle) return;
  const active = state.active()?.name;
  loadText(decodeBytes(next), session.name);
  session.rev = next.rev;
  const same = state.book.sheets.find((sheet) => sheet.name === active);
  if (same) state.setActive(same.id);
  renderAll();
}
let outside = 0;
window.addEventListener('message', (e) => {
  if (e.source !== window.parent || e.data?.phy !== 'fs.changed') return;
  clearTimeout(outside);
  outside = setTimeout(() => void takeOutsideChange(), 150);
});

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
    await globalThis.Phy?.store?.set(DRAFT_KEY, content && JSON.stringify({ path: session.path, rev: session.rev, name: session.name, content }));
  } catch {
    /* sandbox without store */
  }
}

async function readDraft() {
  try {
    const draft = JSON.parse(await globalThis.Phy?.store?.get(DRAFT_KEY));
    return typeof draft?.content === 'string' ? draft : null;
  } catch {
    return null;
  }
}

/** Bring back a workbook that was never saved to a file. A file being opened always comes first. */
async function recoverDraft() {
  const draft = await readDraft();
  if (!draft || draft.path || session.handle || opening || dirty) return;
  loadText(draft.content, 'Recovered.physheet');
  markDirty(true);
  Studio?.toast?.('Recovered unsaved workbook');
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

$('#new').onclick = async () => {
  if (dirty && session.handle) await save({ quiet: true });
  if (dirty && !window.confirm('Start a new workbook? The changes here are not saved to a file.')) return;
  void persistDraft('');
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
  session.rev = session.conflict?.actual ?? session.rev;
  session.conflict = null;
  hideConflict();
  await save();
};
function takeTheirs() {
  if (theirsText) loadText(theirsText, session.name);
  session.rev = session.conflict?.actual ?? session.rev;
  saved();
}
$('#conflict-theirs').onclick = takeTheirs;
$('#conflict-both').onclick = async () => {
  const mine = state.serialize(); // with everything typed since the message appeared
  const api = docs();
  try {
    if (api?.saveAs) await api.saveAs(mine, { suggestedName: suggestName('-mine.physheet') });
    else downloadText(suggestName('-mine.physheet'), mine, 'application/json');
  } catch (err) {
    if (err?.code !== 'denied') Studio?.toast?.(`Could not save the copy: ${err.message}`, 'error');
    return; // Nothing was chosen: both versions are still here.
  }
  takeTheirs();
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
  select: grid.select,
  showConflict: () => {
    theirsText = state.serialize();
    session.conflict = { code: 'conflict', expected: '1', actual: '2' };
    showConflict();
  },
  run: (id, params) => globalThis.SheetsCommands.runCommand(state, id, params, session),
};

renderAll();
if (new URLSearchParams(location.search).get('recover') !== '0') recoverDraft();
