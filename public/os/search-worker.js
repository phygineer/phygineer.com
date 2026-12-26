/*
 * Adapters for the search engine: an in-process copy (tests, Node, fallback)
 * and a module worker when the browser can start one.
 */
import { createSearchEngine } from './search-core.js';

export function createInProcessSearchAdapter() {
  const engine = createSearchEngine();
  return {
    kind: 'in-process',
    async reset(docs) { engine.reset(docs); },
    async upsert(doc) { engine.upsert(doc); },
    async remove(path) { engine.remove(path); },
    async query(text, options) { return engine.query(text, options); },
    async exportDocs() { return engine.exportDocs(); },
    async size() { return engine.size(); },
    dispose() {},
  };
}

function workerUrl() {
  try {
    return new URL('./search-index-worker.js', import.meta.url);
  } catch {
    return '/os/search-index-worker.js';
  }
}

export function createWorkerSearchAdapter({ Worker: WorkerImpl = globalThis.Worker, url = workerUrl() } = {}) {
  if (typeof WorkerImpl !== 'function') return createInProcessSearchAdapter();
  let worker;
  try {
    worker = new WorkerImpl(url, { type: 'module' });
  } catch {
    return createInProcessSearchAdapter();
  }
  let nextId = 1;
  const pending = new Map();
  worker.onmessage = (event) => {
    const { id, ok, result, error } = event.data || {};
    const wait = pending.get(id);
    if (!wait) return;
    pending.delete(id);
    if (ok) wait.resolve(result);
    else wait.reject(new Error(error || 'Search worker failed'));
  };
  worker.onerror = (event) => {
    for (const wait of pending.values()) wait.reject(event?.error || new Error('Search worker failed'));
    pending.clear();
  };
  function call(op, payload = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, op, ...payload });
    });
  }
  return {
    kind: 'worker',
    reset: (docs) => call('reset', { docs }),
    upsert: (doc) => call('upsert', { doc }),
    remove: (path) => call('remove', { path }),
    query: (text, options) => call('query', { text, options }),
    exportDocs: () => call('export'),
    size: () => call('size'),
    dispose() {
      pending.clear();
      worker.terminate?.();
    },
  };
}

export function createSearchAdapter(options = {}) {
  const preferWorker = options.worker ?? (typeof Worker === 'function' && typeof document !== 'undefined');
  if (preferWorker) return createWorkerSearchAdapter(options);
  return createInProcessSearchAdapter();
}
