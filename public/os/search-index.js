/*
 * Incremental local search index. Text and Markdown are decoded here; PDFs go
 * through the injected extractor. Snapshots live in `storage` so a reload can
 * query without waiting on a rebuild.
 *
 * Document store (consumed): stat, read, subscribe, and list/walk for rebuilds.
 */
import {
  CONTENT_CHAR_MAX,
  INDEX_VERSION,
  PDF_CHAR_MAX,
  STORAGE_KEY,
  bytesToText,
  classifySearchType,
  fileNameOf,
  isFolderMeta,
  isPdfMime,
  isTextMime,
  normalizeSearchPath,
  normalizeSearchTypes,
  pathUnderAnyRoot,
  pathUnderRoot,
  resolveSearchRoots,
} from './search-core.js';
import { createSearchAdapter } from './search-worker.js';

export { INDEX_VERSION, STORAGE_KEY, resolveSearchRoots } from './search-core.js';

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const error = new Error('The search rebuild was cancelled.');
    error.name = 'AbortError';
    error.code = 'ABORT_ERR';
    throw error;
  }
}

async function loadSnapshot(storage) {
  if (!storage?.get) return null;
  try {
    const named = await storage.get('kv', STORAGE_KEY);
    if (named != null) return named;
  } catch { /* store names are optional on test doubles */ }
  try {
    return await storage.get(STORAGE_KEY);
  } catch {
    return null;
  }
}

async function saveSnapshot(storage, snapshot) {
  if (!storage?.set) return;
  try {
    await storage.set('kv', STORAGE_KEY, snapshot);
    return;
  } catch { /* fall through */ }
  try {
    await storage.set(STORAGE_KEY, snapshot);
  } catch { /* quota: keep the in-memory index */ }
}

async function collectUnderRoot(docStore, root, signal) {
  throwIfAborted(signal);
  if (typeof docStore.walk === 'function') {
    const out = [];
    for await (const item of docStore.walk(root, { signal })) {
      throwIfAborted(signal);
      if (item) out.push(item);
    }
    return out;
  }
  if (typeof docStore.list === 'function') {
    const listed = await docStore.list(root, { signal });
    return Array.isArray(listed) ? listed : [];
  }
  return [];
}

function metaFrom(stat, path) {
  const mime = stat?.mime || '';
  return {
    path: normalizeSearchPath(stat?.path || path),
    mime,
    size: stat?.size ?? 0,
    rev: stat?.rev ?? null,
    type: stat?.type,
  };
}

export function createIndex({
  docStore,
  extractPdfText = null,
  storage = null,
  adapter = null,
  worker = undefined,
  workspaces = null,
} = {}) {
  if (!docStore) throw new Error('createIndex requires a docStore');
  const engine = adapter || createSearchAdapter({ worker });
  const indexedRoots = [];
  const known = new Map(); // path -> rev
  let unsubscribe = null;
  let readyPromise = null;
  let persistTimer = null;
  let disposed = false;
  let seq = 0;
  let chain = Promise.resolve();

  function enqueue(work) {
    const run = chain.then(work, work);
    chain = run.catch(() => {});
    return run;
  }

  function rememberRoots(roots) {
    indexedRoots.length = 0;
    for (const root of roots || []) indexedRoots.push(normalizeSearchPath(root));
  }

  function inScope(path) {
    return pathUnderAnyRoot(path, indexedRoots);
  }

  function schedulePersist() {
    if (!storage || disposed) return;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => { void persist(); }, 40);
  }

  async function persist() {
    if (!storage || disposed) return;
    const docs = await engine.exportDocs();
    for (const doc of docs) known.set(doc.path, doc.rev);
    await saveSnapshot(storage, {
      version: INDEX_VERSION,
      seq,
      roots: [...indexedRoots],
      docs,
    });
  }

  async function extractRecord(path, statHint) {
    const stat = statHint || await docStore.stat(path).catch(() => null);
    if (!stat) return null;
    const meta = metaFrom(stat, path);
    if (isFolderMeta(meta)) {
      return { path: meta.path, name: fileNameOf(meta.path), mime: meta.mime || 'inode/directory', rev: meta.rev, text: '' };
    }
    let text = '';
    let pages;
    if (isPdfMime(meta.mime) && typeof extractPdfText === 'function') {
      const read = await docStore.read(meta.path).catch(() => null);
      if (read) {
        const extracted = await extractPdfText(read.bytes, { maxChars: PDF_CHAR_MAX, signal: undefined });
        if (Array.isArray(extracted)) {
          pages = extracted;
          text = extracted.map((page) => String(page?.text ?? '')).join('\n\n').slice(0, PDF_CHAR_MAX);
        } else {
          text = String(extracted?.text ?? '').slice(0, PDF_CHAR_MAX);
          if (Array.isArray(extracted?.pageTexts)) pages = extracted.pageTexts;
        }
      }
    } else if (isTextMime(meta.mime, meta.path) && (meta.size == null || meta.size <= CONTENT_CHAR_MAX * 4)) {
      const read = await docStore.read(meta.path).catch(() => null);
      if (read) {
        if (typeof read.meta?.text === 'string') text = read.meta.text;
        else text = bytesToText(read.bytes);
        text = text.slice(0, CONTENT_CHAR_MAX);
      }
    }
    return { path: meta.path, name: fileNameOf(meta.path), mime: meta.mime, rev: meta.rev, text, pages };
  }

  async function upsertPath(path, statHint) {
    const record = await extractRecord(path, statHint);
    if (!record) {
      await engine.remove(path);
      known.delete(normalizeSearchPath(path));
      return;
    }
    await engine.upsert(record);
    known.set(record.path, record.rev);
  }

  async function dropPath(path) {
    const norm = normalizeSearchPath(path);
    await engine.remove(norm);
    known.delete(norm);
  }

  async function handleEvent(event) {
    if (!event || disposed) return;
    if (event.type === 'missed' || event.type === 'rebuild') {
      if (indexedRoots.length) await rebuildNow({ roots: indexedRoots });
      return;
    }
    if (typeof event.seq === 'number') {
      if (seq && event.seq > seq + 1) {
        seq = event.seq;
        if (indexedRoots.length) await rebuildNow({ roots: indexedRoots });
        return;
      }
      seq = event.seq;
    }
    const type = event.type;
    if (type === 'trash') {
      await dropPath(event.path);
      schedulePersist();
      return;
    }
    if (type === 'move') {
      const from = event.fromPath ? normalizeSearchPath(event.fromPath) : '';
      const to = event.path ? normalizeSearchPath(event.path) : '';
      if (from) {
        const prefix = `${from}/`;
        const descendants = [...known.keys()].filter((path) => path === from || path.startsWith(prefix));
        for (const oldPath of descendants) {
          await dropPath(oldPath);
          if (!to) continue;
          const next = oldPath === from ? to : to + oldPath.slice(from.length);
          if (inScope(next) || !indexedRoots.length) await upsertPath(next);
        }
        if (!descendants.length && to && (inScope(to) || !indexedRoots.length)) await upsertPath(to);
      } else if (to && (inScope(to) || !indexedRoots.length)) {
        await upsertPath(to);
      }
      schedulePersist();
      return;
    }
    if (type === 'create' || type === 'write' || type === 'restore') {
      if (event.path && (inScope(event.path) || !indexedRoots.length)) await upsertPath(event.path);
      schedulePersist();
    }
  }

  async function rebuildNow({ roots, signal } = {}) {
    throwIfAborted(signal);
    const scope = Array.isArray(roots) ? roots.map(normalizeSearchPath) : [...indexedRoots];
    rememberRoots(scope);
    if (!scope.length) {
      await engine.reset([]);
      known.clear();
      schedulePersist();
      return { indexed: 0 };
    }
    const records = [];
    known.clear();
    for (const root of scope) {
      const entries = await collectUnderRoot(docStore, root, signal);
      for (const entry of entries) {
        throwIfAborted(signal);
        const path = normalizeSearchPath(entry.path || entry);
        if (!pathUnderRoot(path, root)) continue;
        const record = await extractRecord(path, entry);
        if (record) {
          records.push(record);
          known.set(record.path, record.rev);
        }
      }
    }
    await engine.reset(records);
    await persist();
    return { indexed: records.length };
  }

  async function reconcile() {
    if (!indexedRoots.length) return;
    if (typeof docStore.list !== 'function' && typeof docStore.walk !== 'function') return;
    const seen = new Set();
    for (const root of indexedRoots) {
      const entries = await collectUnderRoot(docStore, root);
      for (const entry of entries) {
        const path = normalizeSearchPath(entry.path || entry);
        if (!pathUnderRoot(path, root)) continue;
        seen.add(path);
        const rev = entry.rev ?? (await docStore.stat(path).catch(() => null))?.rev;
        if (known.get(path) !== rev) await upsertPath(path, entry);
      }
    }
    for (const path of [...known.keys()]) {
      if (!seen.has(path) && inScope(path)) await dropPath(path);
    }
    schedulePersist();
  }

  async function hydrate() {
    const snap = await loadSnapshot(storage);
    if (!snap || snap.version !== INDEX_VERSION || !Array.isArray(snap.docs)) return;
    rememberRoots(snap.roots || []);
    seq = snap.seq || 0;
    await engine.reset(snap.docs);
    known.clear();
    for (const doc of snap.docs) known.set(normalizeSearchPath(doc.path), doc.rev);
    await reconcile().catch(() => {});
  }

  function attach() {
    if (unsubscribe || typeof docStore.subscribe !== 'function') return;
    unsubscribe = docStore.subscribe((event) => {
      void enqueue(() => handleEvent(event));
    });
  }

  function ready() {
    if (!readyPromise) {
      readyPromise = enqueue(async () => {
        await hydrate();
        attach();
      });
    }
    return readyPromise;
  }

  function rebuild(options) {
    return enqueue(() => rebuildNow(options));
  }

  async function query(text, { roots, limit, cursor, workspaces } = {}) {
    await ready();
    return enqueue(async () => {
      const scope = resolveSearchRoots(roots, workspaces);
      return engine.query(text, { roots: scope, limit, cursor });
    });
  }

  /**
   * Contract: searchContent({ query, workspaceId, types?, limit? })
   * -> [{ path, title, snippet, type, page?, line? }]
   */
  async function searchContent({ query: textQuery, workspaceId, types, limit = 50, roots: rootsOpt } = {}) {
    await ready();
    const wanted = normalizeSearchTypes(types);
    let roots;
    if (Array.isArray(rootsOpt)) {
      roots = rootsOpt;
    } else if (workspaceId && workspaces && typeof workspaces.get === 'function') {
      const workspace = workspaces.get(workspaceId);
      roots = Array.isArray(workspace?.roots) ? workspace.roots : [];
    } else if (workspaceId && workspaces && typeof workspaces.list === 'function') {
      const workspace = workspaces.list().find((item) => item.id === workspaceId);
      roots = Array.isArray(workspace?.roots) ? workspace.roots : [];
    } else {
      roots = resolveSearchRoots(undefined, workspaces);
    }
    if (workspaceId && (!roots || roots.length === 0)) return [];
    const result = await query(textQuery, { roots, limit: Math.max(1, Number(limit) || 50) * 4, workspaces: roots ? undefined : workspaces });
    const items = Array.isArray(result?.items) ? result.items : [];
    return items
      .filter((item) => !wanted || wanted.includes(item.type || classifySearchType('', item.path)))
      .slice(0, Math.max(1, Number(limit) || 50))
      .map((item) => ({
        path: item.path,
        title: item.title || fileNameOf(item.path),
        snippet: item.snippet || '',
        type: item.type || classifySearchType('', item.path),
        ...(item.page ? { page: item.page } : {}),
        ...(item.line ? { line: item.line } : {}),
      }));
  }

  function dispose() {
    disposed = true;
    clearTimeout(persistTimer);
    unsubscribe?.();
    unsubscribe = null;
    engine.dispose?.();
  }

  return { ready, rebuild, query, searchContent, dispose, adapter: engine };
}
