/*
 * Tokenizing, snippets, and the in-memory filename/content index.
 * Shared by the search worker and the in-process adapter so Node tests and the
 * desktop see the same ranking.
 */

export const INDEX_VERSION = 1;
export const STORAGE_KEY = 'search-index:v1';
export const CONTENT_CHAR_MAX = 80_000;
export const PDF_CHAR_MAX = 40_000;
export const SNIPPET_RADIUS = 52;
export const SNIPPET_MAX = 140;

const TEXT_MIME = /^(text\/|application\/(json|javascript|xml|x-javascript|xhtml\+xml))/i;
const PDF_MIME = /^application\/pdf$/i;
const FOLDER_MIME = /^(inode\/directory|application\/x-directory)$/i;

export function fold(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

export function tokenize(text) {
  return fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export function normalizeSearchPath(path) {
  if (typeof path !== 'string' || path.length === 0) return '/';
  const trimmed = path.replace(/\\/g, '/').replace(/\/+/g, '/');
  if (trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

export function pathUnderRoot(path, root) {
  const p = normalizeSearchPath(path);
  const r = normalizeSearchPath(root);
  if (r === '/') return true;
  return p === r || p.startsWith(`${r}/`);
}

export function pathUnderAnyRoot(path, roots) {
  if (!Array.isArray(roots) || roots.length === 0) return false;
  return roots.some((root) => pathUnderRoot(path, root));
}

/** Palette and agent queries share this: missing roots fall back to the workspace, then `/`. */
export function resolveSearchRoots(roots, workspaces) {
  if (roots !== undefined && roots !== null) {
    return Array.isArray(roots) ? roots.map(normalizeSearchPath) : [];
  }
  const active = workspaces?.getActive?.();
  if (active && Array.isArray(active.roots)) return active.roots.map(normalizeSearchPath);
  return ['/'];
}

export function fileNameOf(path) {
  const norm = normalizeSearchPath(path);
  if (norm === '/') return '/';
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

export function isFolderMeta(meta = {}) {
  return meta.type === 'folder' || FOLDER_MIME.test(meta.mime || '');
}

export function isPdfMime(mime) {
  return PDF_MIME.test(mime || '');
}

export function isTextMime(mime, path = '') {
  if (TEXT_MIME.test(mime || '')) return true;
  const name = fileNameOf(path).toLowerCase();
  return /\.(md|markdown|txt|csv|tsv|json|js|mjs|cjs|ts|tsx|jsx|css|html|htm|xml|svg|py|rs|go)$/.test(name);
}

const SEARCH_TYPES = new Set(['markdown', 'text', 'pdf', 'code', 'csv']);

export function classifySearchType(mime, path = '') {
  const name = fileNameOf(path).toLowerCase();
  if (isPdfMime(mime) || name.endsWith('.pdf')) return 'pdf';
  if (/\.(md|markdown)$/.test(name) || mime === 'text/markdown') return 'markdown';
  if (/\.(csv|tsv)$/.test(name) || mime === 'text/csv' || mime === 'text/tab-separated-values') return 'csv';
  if (
    /\.(js|mjs|cjs|ts|tsx|jsx|css|html|htm|json|xml|svg|py|rs|go|java|c|h|cpp)$/.test(name) ||
    /javascript|json|xml/.test(mime || '')
  ) {
    return 'code';
  }
  if (isTextMime(mime, path)) return 'text';
  return 'other';
}

export function normalizeSearchTypes(types) {
  if (!Array.isArray(types) || types.length === 0) return null;
  const wanted = types.map((item) => String(item || '').toLowerCase()).filter((item) => SEARCH_TYPES.has(item));
  return wanted.length ? wanted : null;
}

export function lineOfMatch(text, query) {
  const terms = tokenize(query);
  if (!terms.length) return undefined;
  const lines = String(text ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const folded = fold(lines[i]);
    if (terms.some((term) => folded.includes(term))) return i + 1;
  }
  return undefined;
}

export function locateContentHit(doc, query) {
  const terms = tokenize(query);
  if (Array.isArray(doc?.pages) && doc.pages.length) {
    for (const page of doc.pages) {
      const folded = fold(page.text);
      if (terms.length && terms.every((term) => folded.includes(term))) {
        return { page: page.page, line: lineOfMatch(page.text, query) };
      }
    }
    for (const page of doc.pages) {
      const folded = fold(page.text);
      if (terms.some((term) => folded.includes(term))) {
        return { page: page.page, line: lineOfMatch(page.text, query) };
      }
    }
  }
  const line = lineOfMatch(doc?.text, query);
  return line ? { line } : {};
}

export function bytesToText(bytes) {
  if (bytes == null) return '';
  if (typeof bytes === 'string') return bytes;
  const view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  if (!view || typeof view.length !== 'number') return '';
  return new TextDecoder('utf-8', { fatal: false }).decode(view);
}

export function makeSnippet(text, query, { radius = SNIPPET_RADIUS, max = SNIPPET_MAX } = {}) {
  const source = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!source) return '';
  const terms = tokenize(query);
  const folded = fold(source);
  let at = 0;
  for (const term of terms) {
    const found = folded.indexOf(term);
    if (found >= 0) {
      at = found;
      break;
    }
  }
  const start = Math.max(0, at - radius);
  const slice = source.slice(start, start + max);
  const prefix = start > 0 ? '…' : '';
  const suffix = start + max < source.length ? '…' : '';
  return `${prefix}${slice}${suffix}`;
}

function addPosting(postings, token, path, weight) {
  let byPath = postings.get(token);
  if (!byPath) {
    byPath = new Map();
    postings.set(token, byPath);
  }
  byPath.set(path, (byPath.get(path) || 0) + weight);
}

function removePathFromPostings(postings, path) {
  for (const [token, byPath] of postings) {
    byPath.delete(path);
    if (byPath.size === 0) postings.delete(token);
  }
}

/**
 * Inverted index over filename and extracted text. Query never returns a path
 * outside the given roots; an empty roots list yields no hits.
 */
export function createSearchEngine() {
  const docs = new Map();
  const postings = new Map();

  function indexRecord(record) {
    const path = normalizeSearchPath(record.path);
    const name = record.name || fileNameOf(path);
    const text = String(record.text ?? '');
    docs.set(path, {
      path,
      name,
      mime: record.mime || '',
      rev: record.rev ?? null,
      text,
      pages: Array.isArray(record.pages) ? record.pages.map((page) => ({ page: page.page, text: page.text })) : undefined,
    });
    for (const token of tokenize(name)) addPosting(postings, token, path, 8);
    const nameFold = fold(name);
    if (nameFold) addPosting(postings, nameFold, path, 4);
    let i = 0;
    for (const token of tokenize(text)) {
      addPosting(postings, token, path, 1);
      i += 1;
      if (i > 20_000) break;
    }
  }

  function remove(path) {
    const norm = normalizeSearchPath(path);
    if (!docs.has(norm)) return;
    docs.delete(norm);
    removePathFromPostings(postings, norm);
  }

  function upsert(record) {
    if (!record?.path) return;
    remove(record.path);
    indexRecord(record);
  }

  function reset(records) {
    docs.clear();
    postings.clear();
    for (const record of records || []) upsert(record);
  }

  function query(text, { roots, limit = 50, cursor = null } = {}) {
    if (!Array.isArray(roots) || roots.length === 0) {
      return { items: [], nextCursor: null };
    }
    const q = String(text ?? '').trim();
    if (!q) return { items: [], nextCursor: null };
    const terms = tokenize(q);
    const scores = new Map();

    const bump = (path, amount) => {
      if (!pathUnderAnyRoot(path, roots)) return;
      scores.set(path, (scores.get(path) || 0) + amount);
    };

    if (terms.length) {
      for (const term of terms) {
        const byPath = postings.get(term);
        if (!byPath) continue;
        for (const [path, weight] of byPath) bump(path, weight);
      }
    }

    const foldedQuery = fold(q);
    for (const doc of docs.values()) {
      if (!pathUnderAnyRoot(doc.path, roots)) continue;
      const name = fold(doc.name);
      const hay = `${name} ${fold(doc.path)} ${fold(doc.text)}`;
      if (name === foldedQuery) bump(doc.path, 40);
      else if (name.startsWith(foldedQuery)) bump(doc.path, 24);
      else if (name.includes(foldedQuery)) bump(doc.path, 12);
      if (terms.length && terms.every((term) => hay.includes(term))) bump(doc.path, 6);
    }

    const ranked = [...scores.entries()]
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

    const offset = Math.max(0, Number.parseInt(cursor ?? '0', 10) || 0);
    const size = Math.max(1, Number(limit) || 50);
    const page = ranked.slice(offset, offset + size);
    const items = page.map(([path, score]) => {
      const doc = docs.get(path);
      const hit = locateContentHit(doc, q);
      const type = classifySearchType(doc.mime, path);
      return {
        path,
        title: doc.name,
        snippet: makeSnippet(`${doc.name} ${doc.text}`, q),
        type,
        score,
        ...(hit.page ? { page: hit.page } : {}),
        ...(hit.line ? { line: hit.line } : {}),
      };
    });
    const next = offset + page.length;
    return { items, nextCursor: next < ranked.length ? String(next) : null };
  }

  function exportDocs() {
    return [...docs.values()].map((doc) => ({ ...doc }));
  }

  return { reset, upsert, remove, query, exportDocs, has: (path) => docs.has(normalizeSearchPath(path)), size: () => docs.size };
}
