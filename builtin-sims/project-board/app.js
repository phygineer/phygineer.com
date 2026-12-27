(() => {
const R = globalThis.BoardRuntime || {};
const BOARD_FORMAT = R.BOARD_FORMAT;
const addCard = R.addCard;
const cardsInColumn = R.cardsInColumn;
const emptyBoard = R.emptyBoard;
const moveCard = R.moveCard;
const parseBoard = R.parseBoard;
const removeCard = R.removeCard;
const serializeBoard = R.serializeBoard;
const updateCard = R.updateCard;

const boardEl = document.getElementById('board');
const conflictEl = document.getElementById('conflict');
let board = emptyBoard();
let fileRev = null;
let filePath = 'board.phyboard'; // in this app's own folder, until a project file is open
let doc = null; // the project file that is open: { handle, name }
let saving = Promise.resolve();
let unsaved = false;
let editingId = null;
let dragId = null;

const isConflict = (err) => ['conflict', 'econflict'].includes(String(err?.code || '').toLowerCase());
function showConflict(err) {
  conflictEl.hidden = false;
  const text = document.getElementById('conflict-text');
  const clash = isConflict(err);
  for (const id of ['conflict-mine', 'conflict-theirs']) document.getElementById(id).hidden = !clash;
  text.textContent = clash
    ? 'This board changed somewhere else. Your version is still here and not saved.'
    : err?.message || String(err);
}

function hideConflict() {
  conflictEl.hidden = true;
}

async function openLinked(path) {
  try {
    return await globalThis.Phy.openDocument({ path, mode: 'readwrite' });
  } catch (err) {
    showConflict(new Error(`Could not open ${path}: ${err.message}`));
    return null;
  }
}

function render() {
  document.getElementById('board-title').textContent = board.title;
  boardEl.replaceChildren();
  const columns = [...board.columns].sort((a, b) => a.order - b.order);
  for (const col of columns) {
    const column = document.createElement('section');
    column.className = 'col';
    column.dataset.columnId = col.id;
    column.addEventListener('dragover', (event) => {
      event.preventDefault();
      column.classList.add('over');
    });
    column.addEventListener('dragleave', () => column.classList.remove('over'));
    column.addEventListener('drop', (event) => {
      event.preventDefault();
      column.classList.remove('over');
      const id = event.dataTransfer.getData('text/plain') || dragId;
      if (!id) return;
      board = moveCard(board, id, col.id, cardsInColumn(board, col.id).length);
      persist();
      render();
    });
    const heading = document.createElement('h2');
    const title = document.createElement('span');
    title.textContent = col.title;
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn ghost sm';
    add.textContent = '+';
    add.addEventListener('click', () => openEditor(null, col.id));
    heading.append(title, add);
    column.append(heading);
    for (const card of cardsInColumn(board, col.id)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card';
      btn.draggable = true;
      btn.dataset.cardId = card.id;
      const name = document.createElement('strong');
      name.textContent = card.title;
      btn.append(name);
      if (card.due) {
        const due = document.createElement('div');
        due.className = 'due';
        due.textContent = card.due;
        btn.append(due);
      }
      if (card.labels.length) {
        const row = document.createElement('div');
        row.className = 'labels';
        for (const label of card.labels) {
          const chip = document.createElement('span');
          chip.className = 'label';
          chip.textContent = label;
          row.append(chip);
        }
        btn.append(row);
      }
      for (const link of card.links) {
        const linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.className = 'link';
        linkBtn.textContent = link.title || link.path;
        linkBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          openLinked(link.path);
        });
        btn.append(linkBtn);
      }
      btn.addEventListener('click', () => openEditor(card.id, col.id));
      btn.addEventListener('dragstart', (event) => {
        dragId = card.id;
        event.dataTransfer.setData('text/plain', card.id);
      });
      btn.addEventListener('keydown', (event) => {
        const cols = columns;
        const colIndex = cols.findIndex((item) => item.id === col.id);
        if (event.key === 'ArrowRight' && cols[colIndex + 1]) {
          board = moveCard(board, card.id, cols[colIndex + 1].id, 0);
          persist();
          render();
        } else if (event.key === 'ArrowLeft' && cols[colIndex - 1]) {
          board = moveCard(board, card.id, cols[colIndex - 1].id, 0);
          persist();
          render();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const list = cardsInColumn(board, col.id);
          const at = list.findIndex((item) => item.id === card.id);
          const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
          if (next >= 0 && next < list.length) {
            board = moveCard(board, card.id, col.id, next);
            persist();
            render();
          }
        }
      });
      column.append(btn);
    }
    boardEl.append(column);
  }
}

function openEditor(cardId, columnId) {
  editingId = cardId;
  const card = board.cards.find((item) => item.id === cardId);
  document.getElementById('card-title').value = card?.title || '';
  document.getElementById('card-desc').value = card?.description || '';
  document.getElementById('card-due').value = card?.due || '';
  document.getElementById('card-labels').value = (card?.labels || []).join(', ');
  document.getElementById('card-link').value = card?.links?.[0]?.path || '';
  document.getElementById('card-dialog').dataset.columnId = columnId || card?.columnId || board.columns[0].id;
  document.getElementById('card-dialog').showModal();
}

function readEditor() {
  const labels = document
    .getElementById('card-labels')
    .value.split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const path = document.getElementById('card-link').value.trim();
  return {
    title: document.getElementById('card-title').value,
    description: document.getElementById('card-desc').value,
    due: document.getElementById('card-due').value,
    labels,
    links: path ? [{ path, title: path.split('/').pop() }] : [],
    columnId: document.getElementById('card-dialog').dataset.columnId,
  };
}

const readBoard = () => (doc ? globalThis.Phy.documents.read(doc.handle) : globalThis.Phy.fs.read(filePath));
const writeBoard = (payload, expectedRev) => (doc
  ? globalThis.Phy.documents.save(doc.handle, payload, { expectedRev })
  : globalThis.Phy.fs.write(filePath, payload, { mime: 'application/json', encoding: 'utf8', expectedRev }));

/** Save the newest board. Saves take turns, so each starts from the version before it. */
function persist() {
  unsaved = true;
  globalThis.Phy?.documents?.setDirty?.(true);
  saving = saving.then(async () => {
    if (!unsaved) return;
    unsaved = false;
    try {
      const record = await writeBoard(serializeBoard(board), fileRev);
      fileRev = record?.rev ?? fileRev;
      hideConflict();
      if (!unsaved) globalThis.Phy?.documents?.setDirty?.(false);
    } catch (err) {
      unsaved = true; // fileRev stays, so nothing here can replace the other version by itself.
      showConflict(err);
    }
  });
  return saving;
}

/** Read the open board again: at the start, and when it changed somewhere else. */
async function load({ first = false } = {}) {
  const from = doc;
  let record;
  try {
    record = await readBoard();
  } catch (err) {
    if (first && !doc) return; // No board yet: the empty one stays.
    throw err;
  }
  if (from !== doc || (unsaved && !first) || record.rev === fileRev) return;
  board = parseBoard(await contentOf(record));
  fileRev = record.rev || null;
  render();
}
let outside = 0;
window.addEventListener('message', (event) => {
  if (event.source !== window.parent || event.data?.phy !== 'fs.changed') return;
  clearTimeout(outside);
  outside = setTimeout(() => { if (!unsaved) void saving.then(() => load()).catch(() => {}); }, 150);
});

async function openBoard(opened) {
  await saving;
  const previous = [doc, fileRev];
  doc = { handle: opened.handle, name: opened.name };
  try {
    const record = await readBoard();
    board = parseBoard(await contentOf(record));
    fileRev = record.rev || null;
    unsaved = false;
    hideConflict();
    render();
  } catch (err) {
    [doc, fileRev] = previous;
    throw err;
  }
}

async function contentOf(record) {
  const value = record?.content ?? record?.text ?? record?.data ?? record?.bytes ?? record;
  if (typeof value === 'string') return record.encoding === 'base64' ? new TextDecoder().decode(Uint8Array.from(atob(value), (char) => char.charCodeAt(0))) : value;
  if (value instanceof Blob) return value.text();
  return new TextDecoder().decode(value);
}

document.getElementById('new-card').addEventListener('click', () => openEditor(null, board.columns[0].id));
document.getElementById('card-cancel').addEventListener('click', () => document.getElementById('card-dialog').close());
document.getElementById('card-save').addEventListener('click', () => {
  const patch = readEditor();
  if (editingId) board = updateCard(board, editingId, patch);
  else {
    const added = addCard(board, patch);
    board = added.board;
  }
  document.getElementById('card-dialog').close();
  render();
  persist();
});
document.getElementById('card-delete').addEventListener('click', () => {
  if (editingId) {
    board = removeCard(board, editingId);
    render();
    persist();
  }
  document.getElementById('card-dialog').close();
});
document.getElementById('save-board').addEventListener('click', async () => {
  if (doc) return persist();
  // A board that is only in this app gets a file of its own, for example in the project.
  try {
    const record = await globalThis.Phy.documents.saveAs(serializeBoard(board), { suggestedName: 'Board.phyboard', mime: 'application/json' });
    doc = { handle: record.handle, name: record.name };
    fileRev = record.rev;
    unsaved = false;
    hideConflict();
  } catch (err) {
    if (err?.code !== 'denied') showConflict(err);
  }
});
document.getElementById('open-board').addEventListener('click', async () => {
  try {
    const opened = await globalThis.Phy.documents.open();
    if (opened) await openBoard(opened);
  } catch (err) {
    if (err?.code !== 'denied') showConflict(err);
  }
});
document.getElementById('conflict-mine').addEventListener('click', async () => {
  try {
    fileRev = (await readBoard()).rev;
    await persist();
  } catch (err) {
    showConflict(err);
  }
});
document.getElementById('conflict-theirs').addEventListener('click', async () => {
  unsaved = false;
  globalThis.Phy?.documents?.setDirty?.(false);
  hideConflict();
  fileRev = null;
  await load().catch(showConflict);
});

globalThis.Phy?.documents?.onOpen?.((opened) => openBoard(opened).catch(showConflict));

globalThis.ProjectBoard = {
  getBoard: () => board,
  setBoard: (next) => {
    board = parseBoard(next);
    render();
  },
  format: BOARD_FORMAT,
  persist,
  openLinked,
};

render();
const started = load({ first: true }).catch(showConflict);

/* ---------- For agents ---------- */
const BOARD_FILE = /\.phyboard$/i;
const columnsInOrder = () => [...board.columns].sort((a, b) => a.order - b.order);
const cardView = (card) => ({
  id: card.id, title: card.title, column: board.columns.find((col) => col.id === card.columnId)?.title, column_id: card.columnId,
  position: cardsInColumn(board, card.columnId).findIndex((item) => item.id === card.id),
  description: card.description, due: card.due, labels: card.labels, links: card.links,
});
const boardView = () => ({
  title: board.title, file: doc ? doc.name : filePath, in_project: Boolean(doc),
  columns: columnsInOrder().map((col) => ({ id: col.id, title: col.title, cards: cardsInColumn(board, col.id).map(cardView) })),
});
function findColumn(value) {
  const text = String(value ?? '').trim().toLowerCase();
  const found = board.columns.find((col) => col.id === value) ?? board.columns.find((col) => col.title.toLowerCase() === text);
  if (!found) throw new Error(`There is no column "${value}". Columns: ${columnsInOrder().map((col) => col.title).join(', ')}`);
  return found;
}
function findCard(id) {
  const card = board.cards.find((item) => item.id === id);
  if (!card) throw new Error(`There is no card "${id}". Call get_board or list_cards for the ids.`);
  if (editingId === id && document.getElementById('card-dialog').open) throw new Error('The person is editing this card now. Try again when they have finished.');
  return card;
}
function cardPatch({ title, description, due, labels, links }) {
  if (title !== undefined && !String(title).trim()) throw new Error('A card needs a title.');
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error('Give the due date as YYYY-MM-DD.');
  return Object.fromEntries(Object.entries({
    title, description, due, labels, links: links?.map((link) => (typeof link === 'string' ? { path: link } : link)),
  }).filter(([, value]) => value !== undefined));
}
/** Make a change and save it. When it cannot be saved, the board is as it was before. */
async function change(make) {
  await saving;
  if (unsaved) throw new Error('This board has changes that could not be saved. The person has to answer the message in Project Board first.');
  const before = board;
  board = parseBoard(make(board));
  render();
  await persist();
  if (!unsaved) return;
  board = before;
  unsaved = false;
  globalThis.Phy?.documents?.setDirty?.(false);
  const reason = document.getElementById('conflict-text').textContent;
  hideConflict();
  render();
  await load().catch(() => {});
  throw new Error(`Nothing was changed: ${reason} Read the board again and retry.`);
}
const reorder = (columns, id, position) => {
  const list = [...columns].sort((a, b) => a.order - b.order);
  const [moved] = list.splice(list.findIndex((col) => col.id === id), 1);
  list.splice(Math.max(0, Math.min(list.length, position)), 0, moved);
  return list.map((col, order) => ({ ...col, order }));
};
const boardFiles = async () => (await globalThis.Phy.fs.list('')).filter((item) => item.type !== 'folder' && BOARD_FILE.test(item.name || item.path));
const nameOf = (item) => String(item.path || item.name).split('/').pop();
async function showBoard(name) {
  await saving;
  if (unsaved) throw new Error('The open board has changes that are not saved.');
  const record = await globalThis.Phy.fs.read(name);
  const next = parseBoard(await contentOf(record));
  doc = null;
  filePath = name;
  board = next;
  fileRev = record.rev || null;
  hideConflict();
  render();
}
async function ownBoard(path) {
  const name = String(path ?? '').split('/').pop();
  if (!(await boardFiles()).some((item) => nameOf(item) === name)) throw new Error(`There is no board "${path}". Call list_boards.`);
  return name;
}
const tools = {
  get_board: () => boardView(),
  list_cards({ query = '', column, label, due_before } = {}) {
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    const only = column === undefined ? null : findColumn(column).id;
    return { cards: columnsInOrder().flatMap((col) => cardsInColumn(board, col.id)).filter((card) => (!only || card.columnId === only)
      && (!label || card.labels.includes(String(label).toLowerCase())) && (!due_before || (card.due && card.due < due_before))
      && words.every((word) => `${card.title} ${card.description} ${card.labels.join(' ')}`.toLowerCase().includes(word))).map(cardView) };
  },
  async create_card({ column, position, ...input } = {}) {
    if (!String(input.title ?? '').trim()) throw new Error('A card needs a title.');
    const patch = cardPatch(input);
    const columnId = column === undefined ? columnsInOrder()[0].id : findColumn(column).id;
    let id;
    await change((now) => {
      const added = addCard(now, { ...patch, columnId });
      id = added.card.id;
      return position === undefined ? added.board : moveCard(added.board, id, columnId, position);
    });
    return cardView(findCard(id));
  },
  async update_card({ id, ...input }) {
    findCard(id);
    const patch = cardPatch(input);
    if (!Object.keys(patch).length) throw new Error('Give something to change: title, description, due, labels or links.');
    await change((now) => updateCard(now, id, patch));
    return cardView(findCard(id));
  },
  async move_card({ id, column, position }) {
    const card = findCard(id);
    const columnId = column === undefined ? card.columnId : findColumn(column).id;
    await change((now) => moveCard(now, id, columnId, position));
    return cardView(findCard(id));
  },
  async delete_card({ id }) {
    const card = cardView(findCard(id));
    await change((now) => removeCard(now, id));
    return { deleted: card };
  },
  async create_column({ title, position }) {
    if (!String(title ?? '').trim()) throw new Error('A column needs a title.');
    const id = `col-${Date.now().toString(36)}`;
    await change((now) => {
      const columns = [...now.columns, { id, title, order: now.columns.length }];
      return { ...now, columns: reorder(columns, id, position ?? columns.length), rev: now.rev + 1 };
    });
    return { id, title: findColumn(id).title };
  },
  async update_column({ column, title, position }) {
    const { id } = findColumn(column);
    if (title === undefined && position === undefined) throw new Error('Give a title or a position.');
    if (title !== undefined && !String(title).trim()) throw new Error('A column needs a title.');
    await change((now) => {
      const columns = now.columns.map((col) => (col.id === id && title !== undefined ? { ...col, title } : col));
      return { ...now, columns: position === undefined ? columns : reorder(columns, id, position), rev: now.rev + 1 };
    });
    return { id, title: findColumn(id).title };
  },
  async delete_column({ column, move_cards_to }) {
    const { id } = findColumn(column);
    if (board.columns.length === 1) throw new Error('A board needs at least one column.');
    const cards = cardsInColumn(board, id);
    const to = move_cards_to === undefined ? null : findColumn(move_cards_to).id;
    if (cards.length && (!to || to === id)) throw new Error(`This column has ${cards.length} cards. Say in move_cards_to which column gets them.`);
    await change((now) => {
      const moved = cards.reduce((next, card) => moveCard(next, card.id, to), now);
      return { ...moved, columns: moved.columns.filter((col) => col.id !== id), rev: moved.rev + 1 };
    });
    return { deleted: id, moved_cards: cards.length };
  },
  async rename_board({ title }) {
    if (!String(title ?? '').trim()) throw new Error('A board needs a title.');
    await change((now) => ({ ...now, title, rev: now.rev + 1 }));
    return { title: board.title };
  },
  async list_boards() {
    const open = doc ? null : filePath;
    const list = (await boardFiles()).map((item) => ({ path: nameOf(item), open: nameOf(item) === open }));
    return { boards: doc ? [{ path: doc.name, open: true, in_project: true }, ...list] : list };
  },
  async open_board({ path }) {
    await showBoard(await ownBoard(path));
    return boardView();
  },
  async create_board({ title, columns }) {
    if (!String(title ?? '').trim()) throw new Error('A board needs a title.');
    await saving;
    if (unsaved) throw new Error('The open board has changes that are not saved.');
    const next = emptyBoard({ title });
    if (columns?.length) next.columns = columns.map((name, order) => ({ id: `col-${order + 1}`, title: name, order }));
    const base = String(title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'board';
    const taken = new Set((await boardFiles()).map((item) => nameOf(item).toLowerCase()));
    let name = `${base}.phyboard`;
    for (let n = 2; taken.has(name); n += 1) name = `${base}-${n}.phyboard`;
    await globalThis.Phy.fs.write(name, serializeBoard(next), { mime: 'application/json', encoding: 'utf8', expectedRev: null });
    await showBoard(name);
    return boardView();
  },
  async delete_board({ path }) {
    const name = await ownBoard(path);
    const isOpen = !doc && name === filePath;
    await saving;
    if (isOpen && unsaved) throw new Error('The open board has changes that are not saved.');
    await globalThis.Phy.fs.delete(name);
    if (isOpen) {
      const [other] = await boardFiles();
      if (other) await showBoard(nameOf(other));
      else {
        board = emptyBoard();
        filePath = 'board.phyboard';
        fileRev = null;
        render();
      }
    }
    return { deleted: name, note: 'It is in Trash.' };
  },
};
// The saved board has to be there before a tool reads or changes it.
Studio.tools(Object.fromEntries(Object.entries(tools).map(([name, run]) => [name, async (input) => { await started; return run(input ?? {}); }])));
})();
