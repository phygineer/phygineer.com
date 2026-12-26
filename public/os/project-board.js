/*
 * Versioned Project Board file format (phygineer-board@1).
 * Cards can link to project documents opened through the host opener.
 * Pure module: no DOM.
 */

export const BOARD_FORMAT = 'phygineer-board@1';
export const BOARD_LABELS = Object.freeze(['bug', 'feature', 'docs', 'research', 'blocked']);

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/;

export class BoardError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BoardError';
    this.code = code;
  }
}

function cleanText(value, max = 200) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, max) : '';
}

function newId(prefix) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}${rand}`;
}

export function emptyBoard({ title = 'Project board' } = {}) {
  const todo = { id: 'col-todo', title: 'To do', order: 0 };
  const doing = { id: 'col-doing', title: 'Doing', order: 1 };
  const done = { id: 'col-done', title: 'Done', order: 2 };
  return {
    format: BOARD_FORMAT,
    rev: 1,
    title: cleanText(title, 80) || 'Project board',
    columns: [todo, doing, done],
    cards: [],
  };
}

function normalizeColumn(raw, index) {
  if (!raw || typeof raw !== 'object') throw new BoardError('invalid_args', `columns[${index}] is invalid.`);
  const id = typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : newId('col');
  return {
    id,
    title: cleanText(raw.title, 40) || 'Column',
    order: Number.isInteger(raw.order) ? raw.order : index,
  };
}

function normalizeLink(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const path = cleanText(raw.path, 512);
  if (!path) return null;
  if (path.includes('..') || path.includes('\\') || path.startsWith('/')) {
    // Absolute workspace paths are allowed; traversal is not.
    if (path.includes('..') || path.includes('\\')) return null;
  }
  return { path, title: cleanText(raw.title, 80) || path.split('/').pop() };
}

function normalizeCard(raw, columns) {
  if (!raw || typeof raw !== 'object') throw new BoardError('invalid_args', 'Card is invalid.');
  const colIds = new Set(columns.map((col) => col.id));
  const columnId = colIds.has(raw.columnId) ? raw.columnId : columns[0]?.id;
  if (!columnId) throw new BoardError('invalid_args', 'Board has no columns.');
  const labels = (Array.isArray(raw.labels) ? raw.labels : [])
    .map((item) => cleanText(String(item), 24).toLowerCase())
    .filter((item) => BOARD_LABELS.includes(item) || item);
  const links = (Array.isArray(raw.links) ? raw.links : []).map(normalizeLink).filter(Boolean);
  return {
    id: typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : newId('card'),
    columnId,
    title: cleanText(raw.title, 120) || 'Untitled',
    description: cleanText(raw.description, 4000),
    due: typeof raw.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.due) ? raw.due : '',
    labels: [...new Set(labels)].slice(0, 8),
    links: links.slice(0, 12),
    order: Number.isInteger(raw.order) ? raw.order : 0,
  };
}

export function parseBoard(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new BoardError('invalid_args', 'Board must be a JSON object.');
  }
  if (data.format !== BOARD_FORMAT) {
    throw new BoardError('invalid_args', `Unsupported board format: ${String(data.format)}`);
  }
  const rev = Number.isInteger(data.rev) && data.rev >= 1 ? data.rev : 1;
  const columns = (Array.isArray(data.columns) ? data.columns : emptyBoard().columns).map(normalizeColumn);
  if (columns.length === 0) throw new BoardError('invalid_args', 'Board needs at least one column.');
  const cards = (Array.isArray(data.cards) ? data.cards : []).map((card) => normalizeCard(card, columns));
  return {
    format: BOARD_FORMAT,
    rev,
    title: cleanText(data.title, 80) || 'Project board',
    columns: columns.sort((a, b) => a.order - b.order),
    cards,
  };
}

export function serializeBoard(board) {
  const parsed = parseBoard(board);
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

export function addCard(board, { columnId, title, description = '', due = '', labels = [], links = [] } = {}) {
  const next = parseBoard(board);
  const col = next.columns.find((item) => item.id === (columnId || next.columns[0].id)) || next.columns[0];
  const siblings = next.cards.filter((card) => card.columnId === col.id);
  const card = normalizeCard(
    {
      id: newId('card'),
      columnId: col.id,
      title,
      description,
      due,
      labels,
      links,
      order: siblings.length,
    },
    next.columns,
  );
  next.cards.push(card);
  next.rev += 1;
  return { board: next, card };
}

export function moveCard(board, cardId, columnId, index) {
  const next = parseBoard(board);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card) throw new BoardError('not_found', `Card ${cardId} was not found.`);
  const col = next.columns.find((item) => item.id === columnId);
  if (!col) throw new BoardError('invalid_args', 'Unknown column.');
  card.columnId = col.id;
  const others = next.cards.filter((item) => item.id !== cardId && item.columnId === col.id).sort((a, b) => a.order - b.order);
  const at = Math.max(0, Math.min(others.length, Number.isInteger(index) ? index : others.length));
  others.splice(at, 0, card);
  others.forEach((item, i) => {
    item.order = i;
  });
  next.rev += 1;
  return next;
}

export function updateCard(board, cardId, patch) {
  const next = parseBoard(board);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card) throw new BoardError('not_found', `Card ${cardId} was not found.`);
  Object.assign(card, normalizeCard({ ...card, ...patch, id: card.id, columnId: patch.columnId || card.columnId }, next.columns));
  next.rev += 1;
  return next;
}

export function removeCard(board, cardId) {
  const next = parseBoard(board);
  const before = next.cards.length;
  next.cards = next.cards.filter((item) => item.id !== cardId);
  if (next.cards.length === before) throw new BoardError('not_found', `Card ${cardId} was not found.`);
  next.rev += 1;
  return next;
}

export function cardsInColumn(board, columnId) {
  return parseBoard(board)
    .cards.filter((card) => card.columnId === columnId)
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}
