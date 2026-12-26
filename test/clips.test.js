/* Acceptance tests for A10 companion clipping and desktop Inbox import. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createClipInbox, formatClipFiles, validateClip } from '../public/os/clips.js';
import { createExtension } from '../public/os/extension.js';
import { createWebFetch } from '../public/os/web-fetch.js';

function createMemoryDocStore() {
  const files = new Map();
  return {
    files,
    async write(filePath, data, { expectedRev, mime } = {}) {
      if (expectedRev === null && files.has(filePath)) {
        throw Object.assign(new Error(`Conflict: ${filePath}`), { code: 'conflict' });
      }
      files.set(filePath, { data, mime, rev: 'rev-1' });
      return { path: filePath, rev: 'rev-1' };
    },
  };
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

function createWorkspaces(list, activeId = list[0]?.id) {
  return {
    async list() { return list; },
    async getActive() { return list.find((w) => w.id === activeId) || null; },
  };
}

function fakeExtensionHarness({ methods = ['hello', 'web.fetch', 'clip.list', 'clip.ack', 'desktop.register'], queue = [] } = {}) {
  const listeners = [];
  let ackedIds = [];
  const view = {
    location: { origin: 'https://phygineer.com' },
    addEventListener: (_type, fn) => listeners.push(fn),
    postMessage(data) {
      queueMicrotask(() => {
        if (data.phyExt !== 'ask') return;
        let reply;
        if (data.method === 'hello') {
          reply = { ok: true, result: { v: 1, version: '1.0.0', methods } };
        } else if (data.method === 'clip.list') {
          const desktopId = data.params?.desktopId;
          const clips = queue.filter((c) => !c.targetDesktopId || !desktopId || c.targetDesktopId === desktopId);
          reply = { ok: true, result: { v: 1, clips } };
        } else if (data.method === 'clip.ack') {
          ackedIds = ackedIds.concat(data.params?.ids || []);
          for (const id of data.params?.ids || []) {
            const idx = queue.findIndex((c) => c.id === id);
            if (idx >= 0) queue.splice(idx, 1);
          }
          reply = { ok: true, result: { v: 1, ok: true } };
        } else if (data.method === 'desktop.register') {
          reply = { ok: true, result: { v: 1, ok: true } };
        } else if (data.method === 'web.fetch') {
          reply = { ok: true, result: { status: 200, headers: {}, setCookies: [], body: btoa('ok') } };
        } else {
          reply = { ok: false, error: 'Unsupported' };
        }
        for (const fn of listeners) fn({ source: view, data: { phyExt: 'answer', id: data.id, ...reply } });
      });
    },
  };
  return {
    ext: createExtension(view),
    getAckedIds: () => ackedIds,
    emitClipAdded(payload) {
      for (const fn of listeners) fn({ source: view, data: { phyExt: 'event', v: 1, event: 'clip.added', payload } });
    },
  };
}

const sampleClip = {
  v: 1,
  id: 'clip_abc12345',
  url: 'https://example.com/research/paper',
  title: 'Research Paper',
  text: 'Key finding from the paper.',
  image: { mime: 'image/png', base64: btoa('fake-png-data') },
  capturedAt: '2026-12-26T12:00:00.000Z',
};

test('clips: missing extension returns ENOEXT status without writing', async () => {
  const missingExt = createExtension({
    location: { origin: 'https://phygineer.com' },
    addEventListener() {},
    postMessage() {},
  });
  const docStore = createMemoryDocStore();
  const inbox = createClipInbox({
    extension: missingExt,
    docStore,
    workspaces: createWorkspaces([{ id: 'ws-1', name: 'Research', roots: ['/projects/research'] }]),
    storage: createMemoryStorage(),
  });
  const res = await inbox.syncPending();
  assert.equal(res.status, 'no-extension');
  assert.equal(res.code, 'ENOEXT');
  assert.equal(docStore.files.size, 0);
});

test('clips: older extension returns EOLDEXT status and preserves web.fetch', async () => {
  const { ext } = fakeExtensionHarness({ methods: ['hello', 'web.fetch'] });
  const docStore = createMemoryDocStore();
  const inbox = createClipInbox({
    extension: ext,
    docStore,
    workspaces: createWorkspaces([{ id: 'ws-1', name: 'Research', roots: ['/projects/research'] }]),
    storage: createMemoryStorage(),
  });
  const res = await inbox.syncPending();
  assert.equal(res.status, 'old-extension');
  assert.equal(res.code, 'EOLDEXT');
  assert.equal(docStore.files.size, 0);

  const webFetch = createWebFetch(ext);
  const fetched = await webFetch({ url: 'https://example.com/' });
  assert.equal(new TextDecoder().decode(fetched.body), 'ok');
});

test('clips: permission denied error from extension leaves inbox untouched', async () => {
  const docStore = createMemoryDocStore();
  const inbox = createClipInbox({
    extension: {
      async info() { return { version: '1.0.0', methods: ['hello', 'clip.list'] }; },
      async call() { throw Object.assign(new Error('Permission denied on this page.'), { code: 'EPERM' }); },
    },
    docStore,
    workspaces: createWorkspaces([{ id: 'ws-1', name: 'Research', roots: ['/projects/research'] }]),
    storage: createMemoryStorage(),
  });
  await assert.rejects(inbox.syncPending(), { code: 'EPERM' });
  assert.equal(docStore.files.size, 0);
});

test('clips: two open desktops route targeted clips without cross-delivery', async () => {
  const queue = [{ ...sampleClip, targetDesktopId: 'desk-b' }];
  const harnessA = fakeExtensionHarness({ queue });
  const harnessB = fakeExtensionHarness({ queue });
  const storeA = createMemoryDocStore();
  const storeB = createMemoryDocStore();

  const inboxA = createClipInbox({
    extension: harnessA.ext,
    docStore: storeA,
    workspaces: createWorkspaces([{ id: 'ws-a', name: 'Alpha', roots: ['/projects/alpha'] }]),
    desktopId: 'desk-a',
    storage: createMemoryStorage(),
  });
  const inboxB = createClipInbox({
    extension: harnessB.ext,
    docStore: storeB,
    workspaces: createWorkspaces([{ id: 'ws-b', name: 'Beta', roots: ['/projects/beta'] }]),
    desktopId: 'desk-b',
    storage: createMemoryStorage(),
  });

  await inboxA.start();
  await inboxB.start();

  // Also test live event targeted at desk-b arriving on both listeners
  const liveClip = { ...sampleClip, id: 'clip_live9999' };
  harnessA.emitClipAdded({ v: 1, clip: liveClip, targetDesktopId: 'desk-b' });
  harnessB.emitClipAdded({ v: 1, clip: liveClip, targetDesktopId: 'desk-b' });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(storeA.files.size, 0);
  assert.equal(storeB.files.size, 4); // 2 clips * (md + png)
  assert.ok(Array.from(storeB.files.keys()).every((k) => k.startsWith('/projects/beta/Inbox/')));

  inboxA.stop();
  inboxB.stop();
});

test('clips: duplicate delivery is deduplicated by id and docStore conflict', async () => {
  const docStore = createMemoryDocStore();
  const workspaces = createWorkspaces([{ id: 'ws-1', name: 'Research', roots: ['/projects/research'] }]);
  const storage = createMemoryStorage();

  const inbox1 = createClipInbox({ docStore, workspaces, storage });
  const first = await inbox1.importClip(sampleClip);
  assert.equal(first.status, 'imported');
  assert.equal(docStore.files.size, 2);

  // Same instance duplicate (via seen store)
  const second = await inbox1.importClip(sampleClip);
  assert.equal(second.status, 'duplicate');
  assert.equal(docStore.files.size, 2);

  // Fresh instance with empty seen storage (via docStore conflict)
  const inbox2 = createClipInbox({ docStore, workspaces, storage: createMemoryStorage() });
  const third = await inbox2.importClip(sampleClip);
  assert.equal(third.status, 'duplicate');
  assert.equal(docStore.files.size, 2);
});

test('clips: offline inbox import writes Markdown and sibling image to chosen workspace Inbox and acks', async () => {
  const queue = [{ ...sampleClip }];
  const { ext, getAckedIds } = fakeExtensionHarness({ queue });
  const docStore = createMemoryDocStore();
  const importedEvents = [];

  const inbox = createClipInbox({
    extension: ext,
    docStore,
    workspaces: createWorkspaces([
      { id: 'ws-1', name: 'Default', roots: ['/projects/default'] },
      { id: 'ws-2', name: 'Reading', roots: ['/projects/reading'] },
    ], 'ws-2'),
    storage: createMemoryStorage(),
    notify: (ev) => importedEvents.push(ev),
  });

  const result = await inbox.start();
  assert.equal(result.status, 'ok');
  assert.equal(result.imported.length, 1);
  assert.deepEqual(getAckedIds(), ['clip_abc12345']);
  assert.equal(queue.length, 0);

  const mdPath = result.imported[0].path;
  const imgPath = result.imported[0].imagePath;
  assert.ok(mdPath.startsWith('/projects/reading/Inbox/2026-12-26-research-paper-'));
  assert.ok(mdPath.endsWith('.md'));
  assert.equal(imgPath, mdPath.replace(/\.md$/, '.png'));
  assert.ok(docStore.files.has(mdPath));
  assert.ok(docStore.files.has(imgPath));
  assert.equal(docStore.files.get(mdPath).mime, 'text/markdown');
  assert.equal(docStore.files.get(imgPath).mime, 'image/png');
  assert.ok(docStore.files.get(mdPath).data.includes(`![Clipped image](./${imgPath.split('/').pop()})`));
  assert.equal(importedEvents.length, 1);
  inbox.stop();
});

test('clips: untrusted page content is escaped and dangerous payloads are rejected', () => {
  assert.throws(() => validateClip({ ...sampleClip, url: 'javascript:alert(1)' }), { code: 'EINVAL' });
  assert.throws(() => validateClip({ ...sampleClip, image: { mime: 'image/svg+xml', base64: btoa('<svg/>') } }), { code: 'EINVAL' });

  const { mdPath, markdown } = formatClipFiles({
    v: 1,
    id: 'clip_xss12345',
    url: 'https://evil.example.com/a(b)?q=1',
    title: '../../etc/passwd <script>alert(1)</script>',
    text: '<img src=x onerror=alert(1)>\n[phish](https://evil.example.com)',
    capturedAt: '2026-12-26T12:00:00.000Z',
  }, '/projects/notes');

  assert.ok(mdPath.startsWith('/projects/notes/Inbox/'));
  assert.equal(mdPath.includes('..'), false);
  assert.equal(markdown.includes('<script>'), false);
  assert.equal(markdown.includes('<img'), false);
  assert.ok(markdown.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(markdown.includes('\\[phish\\]'));
});
