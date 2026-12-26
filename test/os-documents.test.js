import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDocuments,
  createFileHandlerRegistry,
  matchFileHandlers,
  BUILTIN_FILE_HANDLERS,
} from '../public/os/documents.js';
import { createAppMessageHandler, openAppWindow } from '../public/os/app-frame.js';
import { listOpenWithCandidates, suggestAppForFile } from '../public/os/files.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createFs } from '../public/os/fs.js';

const ROOT = dirname(fileURLToPath(import.meta.url));

/** In-test A01 fixture. Do not treat this as public/os/doc-store.js. */
function createMemoryDocStore() {
  const files = new Map();
  let seq = 0;
  const listeners = new Set();

  function metaFor(path, record) {
    return { path, mime: record.mime, size: record.bytes.byteLength, rev: record.rev };
  }

  function emit(event) {
    for (const fn of listeners) {
      try {
        fn(event);
      } catch {
        /* ignore */
      }
    }
  }

  function conflict(record) {
    const err = new Error('Revision conflict');
    err.code = 'conflict';
    err.current = metaFor(record.path, record);
    return err;
  }

  return {
    async stat(path) {
      const record = files.get(path);
      if (!record) {
        const err = new Error('Not found');
        err.code = 'not_found';
        throw err;
      }
      return metaFor(path, record);
    },
    async read(path, range = {}) {
      const record = files.get(path);
      if (!record) {
        const err = new Error('Not found');
        err.code = 'not_found';
        throw err;
      }
      let bytes = record.bytes;
      if (Number.isInteger(range.start) || Number.isInteger(range.end)) {
        const start = Number.isInteger(range.start) ? range.start : 0;
        const end = Number.isInteger(range.end) ? range.end : bytes.byteLength;
        bytes = bytes.subarray(start, end);
      }
      return { bytes, meta: metaFor(path, record) };
    },
    async write(path, data, { expectedRev, mime } = {}) {
      const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
      const existing = files.get(path);
      if (expectedRev === null) {
        if (existing) throw conflict(existing);
      } else if (expectedRev !== undefined) {
        if (!existing) {
          const err = new Error('Not found');
          err.code = 'not_found';
          throw err;
        }
        if (existing.rev !== expectedRev) throw conflict(existing);
      }
      const record = {
        path,
        bytes,
        mime: mime || existing?.mime || 'application/octet-stream',
        rev: `rev-${++seq}`,
      };
      files.set(path, record);
      emit({ op: existing ? 'write' : 'create', path, meta: metaFor(path, record) });
      return metaFor(path, record);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function createFakeWindow() {
  const messages = [];
  return {
    messages,
    postMessage(data, targetOrigin) {
      messages.push({ data, targetOrigin });
    },
  };
}

function lastResult(win) {
  return [...win.messages].reverse().find((m) => m.data?.phy === 'fs.result')?.data;
}

function makeFs() {
  const store = createStore(createMemoryBackend());
  return { store, fs: createFs(store, { now: () => 1, makeId: () => 't1' }) };
}

test('documents: two apps can open the same file; a stale save reports conflict', async () => {
  const docStore = createMemoryDocStore();
  await docStore.write('/research/brief.md', 'draft', { expectedRev: null, mime: 'text/markdown' });
  const docs = createDocuments({ docStore });

  const notes = await docs.open('notes-win', '/research/brief.md', 'readwrite');
  const pdf = await docs.open('pdf-win', '/research/brief.md', 'readwrite');

  assert.equal(notes.name, 'brief.md');
  assert.equal(notes.mode, 'readwrite');
  assert.notEqual(notes.handle, pdf.handle);
  assert.equal(notes.handle.startsWith('doc:'), true);
  assert.equal('path' in notes, false);

  const saved = await docs.save('notes-win', notes.handle, '# Brief\n');
  assert.notEqual(saved.rev, notes.rev);

  await assert.rejects(() => docs.save('pdf-win', pdf.handle, 'stale'), (err) => {
    assert.equal(err.code, 'conflict');
    assert.equal(err.current.rev, saved.rev);
    assert.equal(err.path, '/research/brief.md');
    assert.equal(err.expected, notes.rev);
    assert.equal(err.actual, saved.rev);
    return true;
  });

  const still = await docs.read('notes-win', notes.handle);
  assert.equal(new TextDecoder().decode(still.bytes), '# Brief\n');
});

test('documents: a separate app instance cannot reuse a handle', async () => {
  const docStore = createMemoryDocStore();
  await docStore.write('/docs/a.txt', 'hello', { expectedRev: null, mime: 'text/plain' });
  const docs = createDocuments({ docStore });
  const opened = await docs.open('app-a', '/docs/a.txt', 'readwrite');

  await assert.rejects(() => docs.read('app-b', opened.handle), (err) => err.code === 'denied');
  await assert.rejects(() => docs.save('app-b', opened.handle, 'stolen'), (err) => err.code === 'denied');

  docs.revoke('app-a');
  await assert.rejects(() => docs.save('app-a', opened.handle, 'after close'), (err) => err.code === 'denied');
});

test('documents: saveAs creates a handle; read-only save is denied; recent and dirty hooks work', async () => {
  const docStore = createMemoryDocStore();
  const dirtyEvents = [];
  const docs = createDocuments({ docStore, now: () => 42 });
  docs.onDirtyChange((event) => dirtyEvents.push(event));

  const created = await docs.saveAs('writer', 'hello', { path: '/inbox/clip.md', mime: 'text/markdown' });
  assert.equal(created.name, 'clip.md');
  assert.equal(created.mode, 'readwrite');

  const readOpened = await docs.open('reader', '/inbox/clip.md', 'read');
  await assert.rejects(() => docs.save('reader', readOpened.handle, 'nope'), (err) => err.code === 'denied');

  docs.setDirty('writer', true);
  assert.equal(docs.isDirty('writer'), true);
  await docs.save('writer', created.handle, 'hello world');
  assert.equal(docs.isDirty('writer'), false);

  const recent = docs.listRecent();
  assert.equal(recent[0].path, '/inbox/clip.md');
  assert.equal(recent[0].name, 'clip.md');
  assert.deepEqual(dirtyEvents.map((e) => e.dirty), [false, true, false]);
});

test('file handlers: packaged apps can register; Open With ranks matches first', () => {
  const registry = createFileHandlerRegistry();
  registry.register('csv-studio', {
    mimeTypes: ['text/csv'],
    extensions: ['.csv'],
    title: 'Spreadsheet',
  });

  const csv = { name: 'data.csv', mime: 'text/csv', path: '/data.csv' };
  const matched = registry.match(csv);
  assert.equal(matched.some((h) => h.appId === 'csv-studio'), true);

  const apps = listOpenWithCandidates(csv, {
    catalogApps: [
      { slug: 'notes', title: 'Notes' },
      { slug: 'csv-studio', title: 'Spreadsheet' },
      { slug: 'orbit-golf', title: 'Orbit Golf' },
    ],
    extraHandlers: registry.list(),
  });
  assert.equal(apps[0].slug, 'sheets');
  assert.equal(apps.find((app) => app.slug === 'csv-studio').handler, true);
  assert.equal(apps.find((app) => app.slug === 'orbit-golf').handler, false);
  assert.equal(suggestAppForFile({ name: 'todo.md' }), 'notes');
  assert.equal(suggestAppForFile({ name: 'data.csv' }), 'sheets');
  assert.equal(matchFileHandlers({ name: 'x.pdf', mime: 'application/pdf' }, BUILTIN_FILE_HANDLERS)[0].appId, 'pdf-studio');
  assert.equal(matchFileHandlers({ name: 'data.csv', mime: 'text/csv' }, BUILTIN_FILE_HANDLERS)[0].appId, 'sheets');

  registry.unregister('csv-studio');
  assert.equal(registry.match(csv).some((h) => h.appId === 'csv-studio'), false);
});

test('app-frame: iframe document messages bind handles to the instance and ignore raw paths', async () => {
  const docStore = createMemoryDocStore();
  await docStore.write('/w/note.md', 'one', { expectedRev: null, mime: 'text/markdown' });
  const docs = createDocuments({ docStore });
  const winA = createFakeWindow();
  const winB = createFakeWindow();

  const handleA = createAppMessageHandler({
    slug: 'notes',
    appInstanceId: 'notes-1',
    documents: docs,
    getFrameWindow: () => winA,
    onChooseOpen: async () => ({ path: '/w/note.md', mode: 'readwrite' }),
    onChooseSaveAs: async () => ({ path: '/w/copy.md', mime: 'text/markdown' }),
  });
  const handleB = createAppMessageHandler({
    slug: 'pdf-studio',
    appInstanceId: 'pdf-1',
    documents: docs,
    getFrameWindow: () => winB,
  });

  await handleA({
    source: winA,
    data: { phy: 'documents.open', id: 1, path: '/secret/other.md' },
  });
  const opened = lastResult(winA);
  assert.equal(opened.ok, true);
  assert.equal(opened.data.name, 'note.md');
  assert.equal(opened.data.path, undefined);

  await handleB({
    source: winB,
    data: { phy: 'documents.save', id: 2, handle: opened.data.handle, data: 'stolen' },
  });
  const stolen = lastResult(winB);
  assert.equal(stolen.ok, false);
  assert.equal(stolen.error.code, 'denied');

  await handleA({
    source: winA,
    data: { phy: 'documents.save', id: 3, handle: opened.data.handle, data: 'two' },
  });
  assert.equal(lastResult(winA).ok, true);

  await handleA({
    source: winA,
    data: { phy: 'documents.saveAs', id: 4, data: 'copy', suggestedName: 'copy.md' },
  });
  assert.equal(lastResult(winA).ok, true);
  assert.equal(lastResult(winA).data.name, 'copy.md');
  assert.equal((await docStore.stat('/w/copy.md')).size > 0, true);

  await handleA({ source: winA, data: { phy: 'documents.setDirty', dirty: true } });
  assert.equal(docs.isDirty('notes-1'), true);
});

test('app-frame: legacy file-open still works when document services are attached', async () => {
  const { fs, store } = makeFs();
  const sharedFile = await fs.writeFile('/docs/input.txt', 'hello app');
  const record = await fs.readFile(sharedFile.path);
  const docStore = createMemoryDocStore();
  await docStore.write('/docs/input.txt', 'hello app', { expectedRev: null, mime: 'text/plain' });
  const documents = createDocuments({ docStore });

  const windowTarget = {
    listeners: new Set(),
    addEventListener(_type, fn) {
      this.listeners.add(fn);
    },
    removeEventListener(_type, fn) {
      this.listeners.delete(fn);
    },
    dispatch(event) {
      for (const fn of [...this.listeners]) fn(event);
    },
  };

  let capturedFrame = null;
  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      const attrs = new Map();
      const el = {
        tagName: tag.toUpperCase(),
        className: '',
        title: '',
        src: '',
        allow: '',
        allowFullscreen: false,
        dataset: {},
        contentWindow: createFakeWindow(),
        setAttribute(k, v) {
          attrs.set(k, String(v));
        },
        getAttribute(k) {
          return attrs.get(k) ?? null;
        },
      };
      if (tag === 'iframe') capturedFrame = el;
      return el;
    },
  };

  try {
    const wm = {
      getWindow: () => null,
      open(spec) {
        return {
          id: spec.id,
          slug: spec.slug,
          element: { dataset: { paused: 'false' } },
          getSnap: () => null,
          focus() {},
          maximize() {},
          unmaximize() {},
          close() {
            spec.onClose?.(this);
          },
        };
      },
    };

    const handle = openAppWindow({
      wm,
      app: { slug: 'demo-app', title: 'Demo App', icon: 'flask' },
      store,
      fs,
      documents,
      windowTarget,
    });

    handle.openFile(record, { writable: true });
    windowTarget.dispatch({ source: capturedFrame.contentWindow, data: { phy: 'hello' } });
    await new Promise((r) => setTimeout(r, 20));

    const msgs = capturedFrame.contentWindow.messages;
    const fileOpen = msgs.find((m) => m.data?.phy === 'file-open');
    const docOpen = msgs.find((m) => m.data?.phy === 'document-open');
    assert.ok(fileOpen, 'legacy file-open must still be delivered');
    assert.equal(fileOpen.data.file.path, '/docs/input.txt');
    assert.equal(fileOpen.data.file.content, 'hello app');
    assert.ok(docOpen);
    assert.equal(docOpen.data.document.name, 'input.txt');
    assert.equal(docOpen.data.document.path, undefined);
    assert.match(docOpen.data.document.handle, /^doc:/);

    windowTarget.dispatch({
      source: capturedFrame.contentWindow,
      data: { phy: 'fs.read', id: 1, path: '/docs/input.txt' },
    });
    await new Promise((r) => setTimeout(r, 10));
    const readReply = msgs.find((m) => m.data?.phy === 'fs.result');
    assert.equal(readReply.data.ok, true);
    assert.equal(readReply.data.data.content, 'hello app');

    windowTarget.dispatch({
      source: capturedFrame.contentWindow,
      data: { phy: 'store-set', key: 'draft', value: 'kept' },
    });
    assert.equal(await store.appGet('demo-app', 'draft'), 'kept');

    handle.close();
    await assert.rejects(
      () => documents.read(handle.appInstanceId, docOpen.data.document.handle),
      (err) => err.code === 'denied',
    );
  } finally {
    globalThis.document = originalDoc;
  }
});

test('phy.js SDK exposes documents.open/save/saveAs/onOpen/setDirty', () => {
  const src = readFileSync(join(ROOT, '../public/kit/phy.js'), 'utf8');
  assert.match(src, /sendFsRequest\('documents\.open'/);
  assert.match(src, /sendFsRequest\('documents\.save'/);
  assert.match(src, /sendFsRequest\('documents\.saveAs'/);
  assert.match(src, /phy: 'documents\.setDirty'/);
  assert.match(src, /expectedRev/);
  assert.match(src, /onOpen\(fn\)/);
  assert.match(src, /document-open/);
  assert.match(src, /isDirty\(\)/);
});
