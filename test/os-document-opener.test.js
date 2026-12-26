import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDocuments } from '../public/os/documents.js';
import { createDocumentOpener, OpenerError } from '../public/os/document-opener.js';
import { createFileHandlerRegistry } from '../public/os/documents.js';
import { bulkMove, nextAvailableName, createOpenWithMemory } from '../public/os/files-ops.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createFs } from '../public/os/fs.js';
import { createDocStore } from '../public/os/doc-store.js';
import { createIndex } from '../public/os/search-index.js';

function memoryDocStore() {
  const files = new Map();
  let seq = 0;
  const listeners = new Set();
  const emit = (event) => {
    for (const fn of listeners) fn(event);
  };
  return {
    files,
    async stat(path) {
      const rec = files.get(path);
      if (!rec) {
        const err = new Error('not found');
        err.code = 'not_found';
        throw err;
      }
      return { path, mime: rec.mime, size: rec.bytes.byteLength, rev: rec.rev };
    },
    async read(path) {
      const rec = files.get(path);
      if (!rec) {
        const err = new Error('not found');
        err.code = 'not_found';
        throw err;
      }
      return { bytes: rec.bytes, meta: { path, mime: rec.mime, size: rec.bytes.byteLength, rev: rec.rev } };
    },
    async write(path, data, { expectedRev, mime } = {}) {
      const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
      const existing = files.get(path);
      if (expectedRev !== undefined && expectedRev !== null) {
        if (!existing || existing.rev !== expectedRev) {
          const err = new Error('conflict');
          err.code = 'conflict';
          err.path = path;
          err.expected = expectedRev;
          err.actual = existing?.rev ?? null;
          err.current = existing ? { path, rev: existing.rev } : undefined;
          throw err;
        }
      }
      const rec = { path, bytes, mime: mime || existing?.mime || 'text/plain', rev: `r${++seq}` };
      files.set(path, rec);
      emit({ type: existing ? 'write' : 'create', path, rev: rec.rev });
      return { path, mime: rec.mime, size: bytes.byteLength, rev: rec.rev };
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

test('document opener: opens through one contract and fails with typed codes', async () => {
  const docStore = memoryDocStore();
  await docStore.write('/proj/note.md', 'hi', { mime: 'text/markdown' });
  const documents = createDocuments({ docStore });
  const launches = [];
  const opener = createDocumentOpener({
    documents,
    docStore,
    fileHandlers: createFileHandlerRegistry(),
    workspaces: {
      get: (id) => (id === 'ws1' ? { id: 'ws1', roots: ['/proj'] } : null),
      getActive: () => ({ id: 'ws1', roots: ['/proj'] }),
    },
    openInApp: async (session) => launches.push(session),
  });

  const opened = await opener.openDocument({
    workspaceId: 'ws1',
    path: '/proj/note.md',
    mode: 'readwrite',
    placement: 'tab',
  });
  assert.equal(opened.appId, 'notes');
  assert.ok(opened.sessionId.startsWith('sess:'));
  assert.equal(typeof opened.revision, 'string');
  assert.equal(launches[0].path, '/proj/note.md');
  assert.equal(launches[0].handle.startsWith('doc:'), true);

  await assert.rejects(
    () => opener.openDocument({ workspaceId: 'ws1', path: '/proj/missing.md' }),
    (err) => err instanceof OpenerError && err.code === 'not-found',
  );
  await assert.rejects(
    () => opener.openDocument({ workspaceId: 'ws1', path: '/secret/x.md' }),
    (err) => err.code === 'denied',
  );
  await docStore.write('/proj/blob.bin', 'xx', { mime: 'application/octet-stream' });
  await assert.rejects(
    () => opener.openDocument({ workspaceId: 'ws1', path: '/proj/blob.bin' }),
    (err) => err.code === 'no-handler',
  );

  const detached = createDocumentOpener({
    documents,
    docStore,
    fileHandlers: createFileHandlerRegistry(),
    isMounted: () => false,
  });
  await assert.rejects(
    () => detached.openDocument({ path: '/proj/note.md' }),
    (err) => err.code === 'detached-mount',
  );
});

test('stale writes reject with path, expected, actual', async () => {
  const docStore = memoryDocStore();
  await docStore.write('/a.md', 'one', { mime: 'text/markdown' });
  const docs = createDocuments({ docStore });
  const a = await docs.open('frame-a', '/a.md', 'readwrite');
  const b = await docs.open('frame-b', '/a.md', 'readwrite');
  await docs.save('frame-a', a.handle, 'two');
  await assert.rejects(() => docs.save('frame-b', b.handle, 'three'), (err) => {
    assert.equal(err.code, 'conflict');
    assert.equal(err.path, '/a.md');
    assert.equal(err.expected, b.rev);
    assert.ok(err.actual);
    assert.notEqual(err.actual, err.expected);
    return true;
  });
});

test('handles stay isolated between two frames', async () => {
  const docStore = memoryDocStore();
  await docStore.write('/a.md', 'x', { mime: 'text/markdown' });
  const docs = createDocuments({ docStore });
  const a = await docs.open('frame-a', '/a.md', 'readwrite');
  await assert.rejects(() => docs.read('frame-b', a.handle), (err) => err.code === 'denied');
});

test('bulk move renames collisions and never drops the source on failure', async () => {
  const store = createStore(createMemoryBackend());
  const fs = createFs(store, { now: () => 1, makeId: () => 't' });
  await fs.writeFile('/src/one.txt', '1');
  await fs.writeFile('/src/two.txt', '2');
  await fs.writeFile('/dst/one.txt', 'kept');
  const result = await bulkMove(fs, ['/src/one.txt', '/src/two.txt'], '/dst', { onCollision: 'rename' });
  assert.equal(result.moved.length, 2);
  assert.equal(result.collisions.length, 1);
  assert.ok(result.moved.some((item) => item.dest.includes('(2)')));
  assert.equal((await fs.readFile('/dst/one.txt')).content, 'kept');
  assert.equal(nextAvailableName('one.txt', ['one.txt']), 'one (2).txt');
});

test('Trash restore brings a file back', async () => {
  const store = createStore(createMemoryBackend());
  const fs = createFs(store, { now: () => 1, makeId: () => 'trash-1' });
  await fs.writeFile('/keep/a.txt', 'hello');
  await fs.remove('/keep/a.txt');
  assert.equal(await fs.stat('/keep/a.txt'), null);
  const restored = await fs.restoreTrash('trash-1');
  assert.equal(restored.path, '/keep/a.txt');
  assert.equal((await fs.readFile('/keep/a.txt')).content, 'hello');
});

test('scoped searchContent hides out-of-workspace files', async () => {
  const docStore = memoryDocStore();
  docStore.list = async (root) => [...docStore.files.values()].filter((file) => root === '/' || file.path === root || file.path.startsWith(`${root}/`)).map((file) => ({
    path: file.path, mime: file.mime, size: file.bytes.byteLength, rev: file.rev, type: 'file',
  }));
  await docStore.write('/alpha/a.md', 'alpha token unique', { mime: 'text/markdown' });
  await docStore.write('/beta/b.md', 'alpha token unique', { mime: 'text/markdown' });
  const workspaces = {
    get: (id) => (id === 'wa' ? { id: 'wa', roots: ['/alpha'] } : { id: 'wb', roots: ['/beta'] }),
  };
  const index = createIndex({ docStore, worker: false, workspaces });
  await index.rebuild({ roots: ['/'] });
  const alpha = await index.searchContent({ query: 'unique', workspaceId: 'wa' });
  assert.deepEqual(alpha.map((item) => item.path), ['/alpha/a.md']);
  assert.equal(alpha[0].type, 'markdown');
  const beta = await index.searchContent({ query: 'unique', workspaceId: 'wb' });
  assert.deepEqual(beta.map((item) => item.path), ['/beta/b.md']);
  index.dispose();
});

test('Open With memory recalls a previous app', () => {
  const mem = createOpenWithMemory();
  mem.remember({ name: 'table.csv', mime: 'text/csv' }, 'sheets');
  assert.equal(mem.recall({ path: '/x/other.csv' }), 'sheets');
});

test('doc-store maps revision conflicts onto the opener conflict shape', async () => {
  const store = createStore(createMemoryBackend());
  let n = 0;
  const fs = createFs(store, { now: () => 10, makeId: () => `id-${++n}` });
  const docs = createDocStore(fs);
  const first = await docs.write('/n.md', 'a', { expectedRev: null, mime: 'text/markdown' });
  await docs.write('/n.md', 'bb', { expectedRev: first.rev });
  await assert.rejects(() => docs.write('/n.md', 'ccc', { expectedRev: first.rev }), (err) => {
    assert.equal(err.code, 'conflict');
    assert.equal(err.path, '/n.md');
    assert.equal(err.expected, first.rev);
    assert.ok(err.actual);
    return true;
  });
});
