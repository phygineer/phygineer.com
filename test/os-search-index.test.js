import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpus, platform, totalmem } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIndex, resolveSearchRoots, STORAGE_KEY } from '../public/os/search-index.js';
import { createInProcessSearchAdapter, createSearchAdapter } from '../public/os/search-worker.js';
import { makeSnippet, pathUnderAnyRoot } from '../public/os/search-core.js';

function encode(text) {
  return new TextEncoder().encode(text);
}

function createFixtureDocStore(seed = []) {
  const files = new Map();
  const listeners = new Set();
  let seq = 0;
  for (const file of seed) put(file);

  function put(file) {
    const bytes = file.bytes ?? encode(file.text || '');
    files.set(file.path, {
      path: file.path,
      mime: file.mime || 'text/plain',
      size: bytes.byteLength ?? bytes.length ?? 0,
      rev: file.rev ?? '1',
      type: file.type || 'file',
      bytes,
    });
  }

  function emit(event) {
    seq += 1;
    const payload = { ...event, seq };
    for (const fn of listeners) fn(payload);
    return payload;
  }

  return {
    files,
    put,
    emit,
    async stat(path) {
      const file = files.get(path);
      if (!file) throw Object.assign(new Error(`Not found: ${path}`), { code: 'ENOENT' });
      return { path: file.path, mime: file.mime, size: file.size, rev: file.rev, type: file.type };
    },
    async read(path) {
      const file = files.get(path);
      if (!file) throw Object.assign(new Error(`Not found: ${path}`), { code: 'ENOENT' });
      return { bytes: file.bytes, meta: { path: file.path, mime: file.mime, size: file.size, rev: file.rev } };
    },
    async list(root) {
      const out = [];
      for (const file of files.values()) {
        if (root === '/' || file.path === root || file.path.startsWith(`${root}/`)) {
          out.push({ path: file.path, mime: file.mime, size: file.size, rev: file.rev, type: file.type });
        }
      }
      return out;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function createMemoryStorage() {
  const data = new Map();
  return {
    data,
    async get(store, key) {
      if (key === undefined) return data.get(store);
      return data.get(`${store}:${key}`);
    },
    async set(store, key, value) {
      if (arguments.length === 2) data.set(store, key);
      else data.set(`${store}:${key}`, value);
    },
  };
}

const seed = [
  { path: '/alpha/notes/brief.md', mime: 'text/markdown', text: 'Pack the blue umbrella for the coast.', rev: 'a1' },
  { path: '/alpha/notes/todo.txt', mime: 'text/plain', text: 'Buy milk and bread.', rev: 'a2' },
  { path: '/beta/secret.md', mime: 'text/markdown', text: 'The blue umbrella stays in beta.', rev: 'b1' },
  { path: '/alpha/report.pdf', mime: 'application/pdf', text: '%PDF', rev: 'p1' },
];

function paths(result) {
  return result.items.map((item) => item.path);
}

test('search roots: empty list is empty; missing list follows the workspace then /', () => {
  assert.deepEqual(resolveSearchRoots([]), []);
  assert.deepEqual(resolveSearchRoots(['/alpha']), ['/alpha']);
  assert.deepEqual(resolveSearchRoots(undefined, { getActive: () => ({ id: 'w', roots: ['/beta'] }) }), ['/beta']);
  assert.deepEqual(resolveSearchRoots(undefined), ['/']);
  assert.equal(pathUnderAnyRoot('/alpha/a.md', []), false);
});

test('search index: empty roots return nothing and hits stay inside the given roots', async () => {
  const docStore = createFixtureDocStore(seed);
  const index = createIndex({ docStore, worker: false });
  await index.rebuild({ roots: ['/'] });
  assert.deepEqual(await index.query('umbrella', { roots: [] }), { items: [], nextCursor: null });
  const alpha = await index.query('umbrella', { roots: ['/alpha'] });
  assert.deepEqual(paths(alpha), ['/alpha/notes/brief.md']);
  const beta = await index.query('umbrella', { roots: ['/beta'] });
  assert.deepEqual(paths(beta), ['/beta/secret.md']);
  assert.ok(alpha.items[0].snippet.includes('umbrella'));
  index.dispose();
});

test('search index: Markdown content and injected PDF text are searchable', async () => {
  const docStore = createFixtureDocStore(seed);
  const extractPdfText = async (bytes, { maxChars }) => {
    assert.ok(bytes);
    assert.equal(maxChars > 0, true);
    return { text: 'Quarterly revenue brief for the board', pages: 2, truncated: false };
  };
  const index = createIndex({ docStore, extractPdfText, worker: false });
  await index.rebuild({ roots: ['/alpha'] });
  assert.ok(paths(await index.query('coast', { roots: ['/alpha'] })).includes('/alpha/notes/brief.md'));
  assert.deepEqual(paths(await index.query('revenue', { roots: ['/alpha'] })), ['/alpha/report.pdf']);
  index.dispose();
});

test('search index: a snapshot answers queries after restart without a rebuild', async () => {
  const docStore = createFixtureDocStore(seed);
  const storage = createMemoryStorage();
  const first = createIndex({ docStore, storage, worker: false });
  await first.rebuild({ roots: ['/alpha'] });
  first.dispose();
  assert.ok(storage.data.get(`kv:${STORAGE_KEY}`)?.docs?.length > 0);

  let reads = 0;
  const read = docStore.read.bind(docStore);
  docStore.read = async (...args) => {
    reads += 1;
    return read(...args);
  };
  const second = createIndex({ docStore, storage, worker: false });
  await second.ready();
  assert.deepEqual(paths(await second.query('umbrella', { roots: ['/alpha'] })), ['/alpha/notes/brief.md']);
  assert.equal(reads, 0, 'matching revisions reuse the snapshot instead of re-reading files');
  second.dispose();
});

test('search index: move, trash and restore update incrementally', async () => {
  const docStore = createFixtureDocStore(seed);
  const index = createIndex({ docStore, worker: false });
  await index.rebuild({ roots: ['/alpha'] });
  await index.ready();

  const moved = docStore.files.get('/alpha/notes/todo.txt');
  docStore.files.delete('/alpha/notes/todo.txt');
  moved.path = '/alpha/kept/todo.txt';
  docStore.files.set(moved.path, moved);
  docStore.emit({ type: 'move', path: moved.path, fromPath: '/alpha/notes/todo.txt', rev: 'a3' });

  assert.deepEqual(paths(await index.query('milk', { roots: ['/alpha'] })), ['/alpha/kept/todo.txt']);
  assert.equal(paths(await index.query('milk', { roots: ['/alpha/notes'] })).length, 0);

  docStore.files.delete('/alpha/notes/brief.md');
  docStore.emit({ type: 'trash', path: '/alpha/notes/brief.md' });
  assert.equal(paths(await index.query('coast', { roots: ['/alpha'] })).length, 0);

  docStore.put({ path: '/alpha/notes/brief.md', mime: 'text/markdown', text: 'Pack the blue umbrella for the coast.', rev: 'a9' });
  docStore.emit({ type: 'restore', path: '/alpha/notes/brief.md', rev: 'a9' });
  assert.ok(paths(await index.query('coast', { roots: ['/alpha'] })).includes('/alpha/notes/brief.md'));
  index.dispose();
});

test('search index: missed events are repaired on ready, and rebuild can be cancelled', async () => {
  const docStore = createFixtureDocStore(seed);
  const storage = createMemoryStorage();
  const first = createIndex({ docStore, storage, worker: false });
  await first.rebuild({ roots: ['/alpha'] });
  first.dispose();

  docStore.put({ path: '/alpha/notes/brief.md', mime: 'text/markdown', text: 'The lantern is packed instead.', rev: 'missed' });
  const second = createIndex({ docStore, storage, worker: false });
  await second.ready();
  assert.deepEqual(paths(await second.query('lantern', { roots: ['/alpha'] })), ['/alpha/notes/brief.md']);
  assert.equal(paths(await second.query('umbrella', { roots: ['/alpha'] })).length, 0);

  const abort = new AbortController();
  abort.abort();
  await assert.rejects(() => second.rebuild({ roots: ['/alpha'], signal: abort.signal }), { name: 'AbortError' });
  second.dispose();
});

test('search index: pages with a cursor and agent queries use the same root scope', async () => {
  const many = [];
  for (let i = 0; i < 8; i++) {
    many.push({ path: `/alpha/p${i}.md`, mime: 'text/markdown', text: `shared token number ${i}`, rev: String(i) });
  }
  const docStore = createFixtureDocStore(many);
  const index = createIndex({ docStore, worker: false });
  await index.rebuild({ roots: ['/alpha'] });
  const page1 = await index.query('shared', { roots: ['/alpha'], limit: 3 });
  assert.equal(page1.items.length, 3);
  assert.equal(typeof page1.nextCursor, 'string');
  const page2 = await index.query('shared', { roots: ['/alpha'], limit: 3, cursor: page1.nextCursor });
  assert.equal(page2.items.length, 3);
  assert.notEqual(page2.items[0].path, page1.items[0].path);

  const workspaces = { getActive: () => ({ id: 'ws-alpha', roots: ['/alpha'] }) };
  const scoped = await index.query('shared', { workspaces });
  assert.ok(scoped.items.every((item) => item.path.startsWith('/alpha/')));
  const denied = await index.query('shared', { roots: ['/beta'] });
  assert.deepEqual(denied.items, []);
  index.dispose();
});

test('search worker adapter: in-process is used when workers are off', () => {
  const adapter = createSearchAdapter({ worker: false });
  assert.equal(adapter.kind, 'in-process');
  assert.equal(createInProcessSearchAdapter().kind, 'in-process');
  assert.ok(makeSnippet('Pack the blue umbrella today', 'umbrella').includes('umbrella'));
});

test('search index: 1,000-file synthetic project timings', async () => {
  const files = [];
  for (let i = 0; i < 1000; i += 1) {
    const kind = i % 5;
    const ext = ['.md', '.txt', '.js', '.csv', '.css'][kind];
    const mime = ['text/markdown', 'text/plain', 'application/javascript', 'text/csv', 'text/css'][kind];
    files.push({
      path: `/bench/folder${Math.floor(i / 50)}/file-${i}${ext}`,
      mime,
      text: `Token lantern-${i % 17} in document ${i} with extra words for ranking.`,
      rev: `v${i}`,
    });
  }
  const docStore = createFixtureDocStore(files);
  const index = createIndex({
    docStore,
    worker: false,
    workspaces: { get: () => ({ id: 'bench', roots: ['/bench'] }) },
  });
  const t0 = performance.now();
  const built = await index.rebuild({ roots: ['/bench'] });
  const indexMs = performance.now() - t0;
  const t1 = performance.now();
  const hits = await index.searchContent({ query: 'lantern-3', workspaceId: 'bench', limit: 20 });
  const queryMs = performance.now() - t1;
  assert.equal(built.indexed, 1000);
  assert.ok(hits.length > 0);
  assert.ok(hits.every((hit) => hit.path.startsWith('/bench/')));
  const hardware = {
    platform: platform(),
    cpu: cpus()[0]?.model || 'unknown',
    cores: cpus().length,
    ramGiB: Math.round(totalmem() / (1024 ** 3) * 10) / 10,
    indexMs: Math.round(indexMs),
    queryMs: Math.round(queryMs * 100) / 100,
    indexed: built.indexed,
    hits: hits.length,
  };
  const outDir = join(dirname(fileURLToPath(import.meta.url)), '../docs/webos/lanes');
  if (process.env.LANE_SHOTS) mkdirSync(outDir, { recursive: true });
  if (process.env.LANE_SHOTS) writeFileSync(join(outDir, 'w02-search-bench.json'), JSON.stringify(hardware, null, 2));
  index.dispose();
});
