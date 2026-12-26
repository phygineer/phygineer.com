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
  if (typeof value === 'string') return value;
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
void load({ first: true }).catch(showConflict);
})();
