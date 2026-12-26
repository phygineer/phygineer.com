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
let filePath = 'board.phyboard';
let editingId = null;
let dragId = null;

function showConflict(err) {
  conflictEl.hidden = false;
  conflictEl.textContent =
    err?.code === 'conflict'
      ? `Conflict on ${err.path || filePath}. Expected ${err.expected}, actual ${err.actual}. Both versions are kept for review.`
      : err?.message || String(err);
}

function hideConflict() {
  conflictEl.hidden = true;
}

function openLinked(path) {
  const phy = globalThis.Phy;
  if (typeof phy?.openDocument === 'function') {
    return phy.openDocument({ path, appId: 'notes', mode: 'read' });
  }
  return phy?.documents?.open?.();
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

async function persist() {
  const payload = serializeBoard(board);
  globalThis.Phy?.documents?.setDirty?.(true);
  try {
    const record = await globalThis.Phy.fs.write(filePath, payload, {
      mime: 'application/json',
      encoding: 'utf8',
      expectedRev: fileRev === null ? undefined : fileRev,
    });
    fileRev = record?.rev ?? fileRev;
    hideConflict();
    globalThis.Phy?.documents?.setDirty?.(false);
  } catch (err) {
    showConflict(err);
  }
}

async function loadFromFs() {
  try {
    const record = await globalThis.Phy.fs.read(filePath);
    board = parseBoard(contentOf(record));
    fileRev = record.rev || null;
    render();
  } catch {
    board = emptyBoard();
    render();
  }
}

function contentOf(record) {
  if (typeof record === 'string') return record;
  return record?.content || record?.text || '';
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
document.getElementById('save-board').addEventListener('click', () => persist());
document.getElementById('open-board').addEventListener('click', async () => {
  const docs = globalThis.Phy?.documents;
  if (docs?.open) {
    const record = await docs.open();
    board = parseBoard(await docs.read(record.handle).then((item) => contentOf(item)));
    render();
  }
});

globalThis.Phy?.onOpenFile?.((file) => {
  try {
    board = parseBoard(contentOf(file));
    filePath = file.name || filePath;
    fileRev = file.rev || null;
    render();
  } catch (err) {
    showConflict(err);
  }
});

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

loadFromFs();
render();
})();
