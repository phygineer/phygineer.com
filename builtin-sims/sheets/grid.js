/**
 * Virtualized spreadsheet grid. Uses textContent for cells.
 */
const ROW_H = 28;
const HEADER_W = 48;
const HEADER_H = 28;
const DEFAULT_W = 100;

export function createGrid(root, wrap, hooks) {
  const F = () => globalThis.SheetsFormula;
  let sel = { c0: 0, r0: 0, c1: 0, r1: 0 };
  let editing = null;
  let colDrag = null;

  function sheet() {
    return hooks.sheet();
  }
  function colW(c) {
    const w = sheet().colWidths?.[String(c)];
    return Number.isFinite(w) ? w : DEFAULT_W;
  }
  function xOf(c) {
    let x = HEADER_W;
    for (let i = 0; i < c; i++) x += colW(i);
    return x;
  }
  function colAt(x) {
    let pos = HEADER_W;
    const cols = sheet().cols;
    for (let c = 0; c < cols; c++) {
      const w = colW(c);
      if (x < pos + w) return { c, edge: x > pos + w - 6 };
      pos += w;
    }
    return { c: cols - 1, edge: false };
  }

  function inSel(c, r) {
    const c0 = Math.min(sel.c0, sel.c1);
    const c1 = Math.max(sel.c0, sel.c1);
    const r0 = Math.min(sel.r0, sel.r1);
    const r1 = Math.max(sel.r0, sel.r1);
    return c >= c0 && c <= c1 && r >= r0 && r <= r1;
  }

  function paint() {
    const s = sheet();
    const hidden = new Set(s.hiddenRows || []);
    let totalW = HEADER_W;
    for (let c = 0; c < s.cols; c++) totalW += colW(c);
    const totalH = HEADER_H + s.rows * ROW_H;
    root.style.width = `${totalW}px`;
    root.style.height = `${totalH}px`;
    const view = wrap;
    const left = view.scrollLeft;
    const top = view.scrollTop;
    const vw = view.clientWidth;
    const vh = view.clientHeight;
    let cStart = colAt(left).c;
    let cEnd = colAt(left + vw).c + 2;
    const rStart = Math.max(0, Math.floor((top - HEADER_H) / ROW_H) - 1);
    const rEnd = Math.min(s.rows, Math.ceil((top + vh - HEADER_H) / ROW_H) + 2);
    cStart = Math.max(0, cStart);
    cEnd = Math.min(s.cols, cEnd);
    const frag = document.createDocumentFragment();
    const corner = document.createElement('div');
    corner.className = 'corner';
    corner.style.cssText = `left:${left}px;top:${top}px;width:${HEADER_W}px;height:${HEADER_H}px;z-index:3`;
    frag.append(corner);
    for (let c = cStart; c < cEnd; c++) {
      const h = document.createElement('div');
      h.className = 'colh';
      h.textContent = F().colToLetters(c);
      h.style.cssText = `left:${xOf(c)}px;top:${top}px;width:${colW(c)}px;height:${HEADER_H}px;z-index:2`;
      h.dataset.col = String(c);
      h.setAttribute('role', 'columnheader');
      frag.append(h);
    }
    for (let r = rStart; r < rEnd; r++) {
      if (hidden.has(r)) continue;
      const rh = document.createElement('div');
      rh.className = 'rowh';
      rh.textContent = String(r + 1);
      rh.style.cssText = `left:${left}px;top:${HEADER_H + r * ROW_H}px;width:${HEADER_W}px;height:${ROW_H}px;z-index:2`;
      frag.append(rh);
      for (let c = cStart; c < cEnd; c++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.setAttribute('role', 'gridcell');
        const rec = hooks.get(c, r);
        const text = rec?.t === 'e' ? rec.v : rec?.v == null ? '' : String(rec.v);
        cell.textContent = text;
        if (rec?.f) cell.classList.add('formula');
        if (rec?.t === 'e') cell.classList.add('error');
        cell.style.cssText = `left:${xOf(c)}px;top:${HEADER_H + r * ROW_H}px;width:${colW(c)}px;height:${ROW_H}px`;
        cell.dataset.col = String(c);
        cell.dataset.row = String(r);
        if (c === sel.c0 && r === sel.r0) cell.setAttribute('aria-selected', 'true');
        else if (inSel(c, r)) cell.classList.add('in-range');
        const a1 = F().formatA1(c, r);
        cell.setAttribute('aria-label', `${a1} ${text}`);
        frag.append(cell);
      }
    }
    root.replaceChildren(frag);
    hooks.onSelect?.(sel);
  }

  function select(c, r, extend = false) {
    const s = sheet();
    c = Math.max(0, Math.min(s.cols - 1, c));
    r = Math.max(0, Math.min(s.rows - 1, r));
    if (extend) {
      sel = { ...sel, c1: c, r1: r };
    } else sel = { c0: c, r0: r, c1: c, r1: r };
    paint();
    const el = root.querySelector(`[data-col="${sel.c0}"][data-row="${sel.r0}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function startEdit(initial) {
    const { c0: c, r0: r } = sel;
    const existing = root.querySelector('input.edit');
    if (existing) existing.remove();
    const input = document.createElement('input');
    input.className = 'edit';
    input.setAttribute('aria-label', 'Edit cell');
    input.value = initial != null ? initial : hooks.input(c, r);
    const holder = root.querySelector(`[data-col="${c}"][data-row="${r}"]`);
    if (!holder) return;
    holder.textContent = '';
    holder.append(input);
    input.style.position = 'absolute';
    input.focus();
    input.select();
    editing = { c, r, input };
    const finish = (ok) => {
      if (!editing) return;
      const value = input.value;
      editing = null;
      if (ok) hooks.set(c, r, value);
      paint();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
        select(c, r + 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        finish(true);
        select(c + (e.shiftKey ? -1 : 1), r);
      }
    });
    input.addEventListener('blur', () => finish(true));
  }

  wrap.addEventListener('scroll', () => paint(), { passive: true });
  new ResizeObserver(() => paint()).observe(wrap);

  root.addEventListener('pointerdown', (e) => {
    const colh = e.target.closest('.colh');
    if (colh) {
      const c = Number(colh.dataset.col);
      const { edge } = colAt(e.clientX - wrap.getBoundingClientRect().left + wrap.scrollLeft);
      if (edge || e.offsetX > colh.clientWidth - 6) {
        colDrag = { c, startX: e.clientX, startW: colW(c) };
        wrap.setPointerCapture(e.pointerId);
        return;
      }
      select(c, sel.r0, e.shiftKey);
      return;
    }
    const cell = e.target.closest('.cell');
    if (!cell) return;
    const c = Number(cell.dataset.col);
    const r = Number(cell.dataset.row);
    if (e.detail === 2) {
      select(c, r);
      startEdit();
      return;
    }
    select(c, r, e.shiftKey);
    root.focus();
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!colDrag) return;
    hooks.resizeCol(colDrag.c, colDrag.startW + (e.clientX - colDrag.startX));
    paint();
  });
  wrap.addEventListener('pointerup', () => {
    colDrag = null;
  });

  root.addEventListener('keydown', (e) => {
    if (editing) return;
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? hooks.redo() : hooks.undo();
      return;
    }
    if (meta && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      hooks.redo();
      return;
    }
    if (meta && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      copy();
      return;
    }
    if (meta && e.key.toLowerCase() === 'v') {
      return;
    }
    if (meta && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      const u = hooks.used();
      sel = { c0: 0, r0: 0, c1: Math.max(0, u.maxC), r1: Math.max(0, u.maxR) };
      paint();
      return;
    }
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], Tab: [e.shiftKey ? -1 : 1, 0], Enter: [0, e.shiftKey ? -1 : 1] }[e.key];
    if (move) {
      e.preventDefault();
      select(sel.c0 + move[0], sel.r0 + move[1], e.shiftKey && e.key.startsWith('Arrow'));
      return;
    }
    if (e.key === 'F2') {
      e.preventDefault();
      startEdit();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      hooks.clear(sel);
      return;
    }
    if (e.key.length === 1 && !meta && !e.altKey) {
      startEdit(e.key);
    }
  });

  root.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain');
    if (text == null) return;
    e.preventDefault();
    const rows = globalThis.SheetsCsv.parseCsv(text, { delimiter: text.includes('\t') ? '\t' : ',' });
    hooks.paste(sel.c0, sel.r0, rows);
  });

  function copy() {
    const c0 = Math.min(sel.c0, sel.c1);
    const c1 = Math.max(sel.c0, sel.c1);
    const r0 = Math.min(sel.r0, sel.r1);
    const r1 = Math.max(sel.r0, sel.r1);
    const rows = [];
    for (let r = r0; r <= r1; r++) {
      const line = [];
      for (let c = c0; c <= c1; c++) line.push(hooks.input(c, r));
      rows.push(line);
    }
    const tsv = globalThis.SheetsCsv.serializeCsv(rows, { delimiter: '\t', newline: '\n' });
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(tsv);
  }

  return {
    paint,
    select,
    startEdit,
    getSelection() {
      return { ...sel };
    },
    setSelection(next) {
      sel = { ...sel, ...next };
      paint();
    },
  };
}

globalThis.SheetsGrid = { createGrid };
