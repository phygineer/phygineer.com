import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_VALUE_MAX,
  FILE_SIZE_MAX,
  FILES,
  FS_PREFIX,
} from '../public/os/keys.js';
import {
  FsError,
  appRootPath,
  base64ToBytes,
  baseName,
  bytesToBase64,
  createAppFileGrants,
  createFs,
  guessMime,
  isWithinPath,
  joinPath,
  normalizePath,
  parentPath,
  resolveAppAccess,
  validateName,
} from '../public/os/fs.js';
import { createAppMessageHandler, openAppWindow } from '../public/os/app-frame.js';
import {
  FILES_WINDOW_ID,
  buildDataUrl,
  detectAppOwnerSlug,
  suggestAppForFile,
  formatFileSize,
  getBreadcrumbSegments,
  isTextMime,
} from '../public/os/files.js';
import { getDockItems } from '../public/os/dock.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';

function makeFs(options = {}) {
  let clock = 1000;
  let seq = 0;
  const store = createStore(createMemoryBackend());
  const fs = createFs(store, {
    now: () => (clock += 10),
    makeId: () => `trash-${++seq}`,
    ...options,
  });
  return { store, fs };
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

function createFakeEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
    },
  };
}

test('keys: files use fs: prefix and a larger limit than app kv values', () => {
  assert.equal(FS_PREFIX, 'fs:');
  assert.ok(FILE_SIZE_MAX > APP_VALUE_MAX);
});

test('fs paths: normalizePath, validateName, parentPath, baseName, joinPath, isWithinPath', () => {
  assert.equal(normalizePath('/'), '/');
  assert.equal(normalizePath('///notes///a.txt/'), '/notes/a.txt');
  assert.equal(normalizePath('/notes/./sub/./file.md'), '/notes/sub/file.md');

  for (const bad of ['', 'relative/path', '/a/../b', '/../secret', '/a\\b', '/a\0b', '/a\nb', null, 42]) {
    assert.throws(() => normalizePath(bad), (err) => err instanceof FsError && err.code === 'EINVAL');
  }
  assert.throws(() => normalizePath(`/${'a'.repeat(121)}`), FsError);
  assert.throws(() => normalizePath(`/${'seg/'.repeat(140)}x`), FsError);

  assert.equal(validateName('  report.txt  '), 'report.txt');
  for (const bad of ['', '   ', '.', '..', 'a/b', 'a\\b', 'a\0b']) {
    assert.throws(() => validateName(bad), FsError);
  }

  assert.equal(parentPath('/'), null);
  assert.equal(parentPath('/a.txt'), '/');
  assert.equal(parentPath('/notes/work/a.txt'), '/notes/work');

  assert.equal(baseName('/'), '/');
  assert.equal(baseName('/notes/work/a.txt'), 'a.txt');

  assert.equal(joinPath('/', 'notes', 'a.txt'), '/notes/a.txt');
  assert.equal(joinPath('/notes/', './sub/b.txt'), '/notes/sub/b.txt');
  assert.throws(() => joinPath('/notes', '../secret'), FsError);

  assert.equal(isWithinPath('/apps/a/file.txt', '/apps/a'), true);
  assert.equal(isWithinPath('/apps/a', '/apps/a'), true);
  assert.equal(isWithinPath('/apps/ab/file.txt', '/apps/a'), false);
  assert.equal(isWithinPath('/notes/x.txt', '/'), true);
  assert.equal(appRootPath('orbit-golf'), '/apps/orbit-golf');
  assert.throws(() => appRootPath('Bad Slug!'), (err) => err instanceof FsError && err.code === 'EACCES');
});

test('fs: folders, read, write, list sorting, stat, and binary round trip', async () => {
  const { fs } = makeFs();

  assert.deepEqual(await fs.list('/'), []);
  assert.equal((await fs.stat('/')).type, 'folder');
  assert.equal(await fs.stat('/missing.txt'), null);

  await assert.rejects(() => fs.mkdir('/a/b/c', { recursive: false }), (e) => e.code === 'ENOENT');
  const folder = await fs.mkdir('/notes/physics', { recursive: true });
  assert.equal(folder.path, '/notes/physics');
  assert.equal(folder.type, 'folder');

  // Idempotent when recursive
  await fs.mkdir('/notes/physics', { recursive: true });
  await assert.rejects(() => fs.mkdir('/notes/physics', { recursive: false }), (e) => e.code === 'EEXIST');

  await fs.writeFile('/notes/zebra.txt', 'hello world');
  await fs.writeFile('/notes/alpha.json', '{"ok":true}', { overwrite: false });
  await assert.rejects(
    () => fs.writeFile('/notes/alpha.json', '{}', { overwrite: false }),
    (e) => e.code === 'EEXIST',
  );
  await assert.rejects(() => fs.writeFile('/notes/physics', 'nope'), (e) => e.code === 'EISDIR');

  const listing = await fs.list('/notes');
  assert.deepEqual(
    listing.map((entry) => [entry.type, entry.name]),
    [
      ['folder', 'physics'],
      ['file', 'alpha.json'],
      ['file', 'zebra.txt'],
    ],
  );
  assert.equal('content' in listing[1], false);

  const read = await fs.readFile('/notes/zebra.txt');
  assert.equal(read.content, 'hello world');
  assert.equal(read.mime, 'text/plain');
  assert.equal(read.size, 11);
  assert.equal(read.encoding, 'utf8');

  // Binary round trip
  const rawBytes = new Uint8Array([0, 1, 2, 127, 128, 255]);
  assert.deepEqual(base64ToBytes(bytesToBase64(rawBytes)), rawBytes);
  const binMeta = await fs.writeFile('/notes/blob.bin', rawBytes);
  assert.equal(binMeta.encoding, 'base64');
  assert.equal(binMeta.size, 6);
  const binRead = await fs.readFile('/notes/blob.bin');
  assert.deepEqual(base64ToBytes(binRead.content), rawBytes);
  assert.equal(guessMime('diagram.png'), 'image/png');
});

test('fs: enforces maxFileSize limit', async () => {
  const { fs } = makeFs({ maxFileSize: 10 });
  await fs.writeFile('/ok.txt', '1234567890');
  await assert.rejects(() => fs.writeFile('/big.txt', '12345678901'), (e) => e.code === 'EFBIG');
  await assert.rejects(() => fs.writeFile('/big.bin', new Uint8Array(11)), (e) => e.code === 'EFBIG');
});

test('fs: move, rename, and search work for files and nested folders', async () => {
  const { fs } = makeFs();
  await fs.writeFile('/docs/lab/data.csv', 't,x\n0,1');
  await fs.writeFile('/docs/lab/notes.md', 'pendulum resonance experiment');
  await fs.mkdir('/archive');

  // Cannot move folder into itself
  await assert.rejects(() => fs.move('/docs/lab', '/docs/lab/inner'), (e) => e.code === 'EINVAL');
  await assert.rejects(() => fs.move('/', '/archive/root'), (e) => e.code === 'EINVAL');

  // Rename file
  const renamed = await fs.rename('/docs/lab/data.csv', 'measurements.csv');
  assert.equal(renamed.path, '/docs/lab/measurements.csv');
  assert.equal(await fs.stat('/docs/lab/data.csv'), null);

  // Move folder with descendants
  const moved = await fs.move('/docs/lab', '/archive/lab');
  assert.equal(moved.path, '/archive/lab');
  assert.equal(await fs.stat('/docs/lab'), null);
  assert.equal((await fs.readFile('/archive/lab/measurements.csv')).content, 't,x\n0,1');
  assert.equal((await fs.stat('/archive/lab/notes.md')).parent, '/archive/lab');

  // Search by name/path
  assert.deepEqual(
    (await fs.search('measure')).map((item) => item.path),
    ['/archive/lab/measurements.csv'],
  );
  // Scoped search
  assert.deepEqual(await fs.search('measure', { dir: '/docs' }), []);
  // Search including content
  assert.deepEqual(
    (await fs.search('resonance', { includeContent: true })).map((item) => item.path),
    ['/archive/lab/notes.md'],
  );
  assert.deepEqual(await fs.search('resonance', { includeContent: false }), []);
});

test('fs: remove moves to trash, restore recovers, emptyTrash is the only permanent delete', async () => {
  const { fs, store } = makeFs();
  await fs.writeFile('/work/report.txt', 'v1');
  await fs.writeFile('/work/sub/figure.txt', 'fig');

  // Trash single file
  const trashedFile = await fs.remove('/work/report.txt');
  assert.equal(trashedFile.name, 'report.txt');
  assert.equal(trashedFile.originalPath, '/work/report.txt');
  assert.equal(await fs.stat('/work/report.txt'), null);
  assert.equal((await fs.listTrash()).length, 1);

  // All entries remain under fs: namespace for backup/export
  const allKeys = await store.keys(FILES, FS_PREFIX);
  assert.ok(allKeys.every((k) => k.startsWith('fs:')));

  // Conflict on restore: error by default, rename when requested
  await fs.writeFile('/work/report.txt', 'v2');
  await assert.rejects(() => fs.restoreTrash(trashedFile.id), (e) => e.code === 'EEXIST');
  const restoredCopy = await fs.restoreTrash(trashedFile.id, { onConflict: 'rename' });
  assert.equal(restoredCopy.path, '/work/report (restored).txt');
  assert.equal((await fs.readFile(restoredCopy.path)).content, 'v1');
  assert.equal((await fs.readFile('/work/report.txt')).content, 'v2');

  // Trash whole folder and delete its parent before restoring
  const trashedFolder = await fs.remove('/work');
  assert.equal(trashedFolder.type, 'folder');
  assert.equal(trashedFolder.itemCount, 5);
  assert.deepEqual(await fs.list('/'), []);

  // Restoring recreates the folder and all nested children
  const restoredFolder = await fs.restoreTrash(trashedFolder.id);
  assert.equal(restoredFolder.path, '/work');
  assert.equal((await fs.readFile('/work/sub/figure.txt')).content, 'fig');
  assert.deepEqual(await fs.listTrash(), []);

  // Trash again and verify emptyTrash permanently deletes
  await fs.remove('/work');
  assert.equal((await fs.listTrash()).length, 1);
  const emptied = await fs.emptyTrash();
  assert.equal(emptied.deleted, 1);
  assert.deepEqual(await fs.listTrash(), []);
  assert.deepEqual(await store.keys(FILES, FS_PREFIX), []);
});

test('fs: resolveAppAccess enforces strict per-app folder isolation and grants', () => {
  const grants = createAppFileGrants();
  grants.grant('/shared/dataset.csv', { read: true, write: false });

  // Own folder access
  assert.equal(resolveAppAccess('app-a', 'note.txt', grants, { operation: 'write' }).path, '/apps/app-a/note.txt');
  assert.equal(resolveAppAccess('app-a', '', grants, { operation: 'list' }).path, '/apps/app-a');
  assert.equal(resolveAppAccess('app-a', '/', grants, { operation: 'list' }).path, '/apps/app-a');
  assert.equal(resolveAppAccess('app-a', '/apps/app-a/sub/x.json', grants, { operation: 'read' }).path, '/apps/app-a/sub/x.json');

  // Cannot access other app or root
  for (const op of ['read', 'write', 'list', 'delete']) {
    assert.throws(() => resolveAppAccess('app-a', '/apps/app-b/secret.txt', grants, { operation: op }), (e) => e.code === 'EACCES');
    assert.throws(() => resolveAppAccess('app-a', '/shared/other.csv', grants, { operation: op }), (e) => e.code === 'EACCES');
    assert.throws(() => resolveAppAccess('app-a', '../app-b/secret.txt', grants, { operation: op }), FsError);
    assert.throws(() => resolveAppAccess('app-a', '/apps/app-a/../app-b/secret.txt', grants, { operation: op }), FsError);
  }

  // Cannot overwrite or delete own root folder
  assert.throws(() => resolveAppAccess('app-a', '/apps/app-a', grants, { operation: 'write' }), (e) => e.code === 'EACCES');
  assert.throws(() => resolveAppAccess('app-a', '/apps/app-a', grants, { operation: 'delete' }), (e) => e.code === 'EACCES');

  // Granted file: read allowed, write/list/delete denied
  assert.equal(resolveAppAccess('app-a', '/shared/dataset.csv', grants, { operation: 'read' }).viaGrant, true);
  assert.throws(() => resolveAppAccess('app-a', '/shared/dataset.csv', grants, { operation: 'write' }), (e) => e.code === 'EACCES');
  assert.throws(() => resolveAppAccess('app-a', '/shared/dataset.csv', grants, { operation: 'list' }), (e) => e.code === 'EACCES');
  assert.throws(() => resolveAppAccess('app-a', '/shared/dataset.csv', grants, { operation: 'delete' }), (e) => e.code === 'EACCES');

  // Explicit write grant allows write, still never delete
  grants.grant('/shared/dataset.csv', { write: true });
  assert.equal(resolveAppAccess('app-a', '/shared/dataset.csv', grants, { operation: 'write' }).viaGrant, true);
  assert.throws(() => resolveAppAccess('app-a', '/shared/dataset.csv', grants, { operation: 'delete' }), (e) => e.code === 'EACCES');
});

test('app-frame: fs.* messages isolate apps, respect grants, and trash on delete', async () => {
  const { fs, store } = makeFs();
  await fs.writeFile('/apps/app-b/secret.txt', 'top secret');
  await fs.writeFile('/shared/opened.txt', 'user shared file');
  await fs.writeFile('/shared/private.txt', 'not shared');

  const frameA = createFakeWindow();
  const otherFrame = createFakeWindow();
  const grantsA = createAppFileGrants();

  const handleA = createAppMessageHandler({
    slug: 'app-a',
    store,
    fs,
    fileGrants: grantsA,
    getFrameWindow: () => frameA,
  });

  // Wrong source ignored completely
  assert.equal(
    await handleA({ source: otherFrame, data: { phy: 'fs.read', id: 0, path: '/apps/app-a/x.txt' } }),
    false,
  );

  // Empty app folder lists as [] before first write
  await handleA({ source: frameA, data: { phy: 'fs.list', id: 1, path: '' } });
  assert.deepEqual(frameA.messages.at(-1), {
    data: { phy: 'fs.result', id: 1, ok: true, data: [] },
    targetOrigin: '*',
  });

  // Write inside own folder, read back, list
  await handleA({ source: frameA, data: { phy: 'fs.write', id: 2, path: 'runs/run1.json', content: '{"v":1}' } });
  assert.equal(frameA.messages.at(-1).data.ok, true);
  assert.equal(frameA.messages.at(-1).data.data.path, '/apps/app-a/runs/run1.json');

  await handleA({ source: frameA, data: { phy: 'fs.read', id: 3, path: 'runs/run1.json' } });
  assert.equal(frameA.messages.at(-1).data.ok, true);
  assert.equal(frameA.messages.at(-1).data.data.content, '{"v":1}');

  // Isolation: cannot read/write/list/delete app-b or ungranted shared file
  await handleA({ source: frameA, data: { phy: 'fs.read', id: 4, path: '/apps/app-b/secret.txt' } });
  assert.equal(frameA.messages.at(-1).data.ok, false);
  assert.equal(frameA.messages.at(-1).data.error.code, 'EACCES');

  await handleA({ source: frameA, data: { phy: 'fs.write', id: 5, path: '/apps/app-b/pwn.txt', content: 'x' } });
  assert.equal(frameA.messages.at(-1).data.ok, false);
  assert.equal(frameA.messages.at(-1).data.error.code, 'EACCES');

  await handleA({ source: frameA, data: { phy: 'fs.list', id: 6, path: '/apps/app-b' } });
  assert.equal(frameA.messages.at(-1).data.ok, false);
  assert.equal(frameA.messages.at(-1).data.error.code, 'EACCES');

  await handleA({ source: frameA, data: { phy: 'fs.delete', id: 7, path: '/apps/app-b/secret.txt' } });
  assert.equal(frameA.messages.at(-1).data.ok, false);
  assert.equal(frameA.messages.at(-1).data.error.code, 'EACCES');

  await handleA({ source: frameA, data: { phy: 'fs.read', id: 8, path: '/shared/private.txt' } });
  assert.equal(frameA.messages.at(-1).data.ok, false);
  assert.equal(frameA.messages.at(-1).data.error.code, 'EACCES');

  await handleA({ source: frameA, data: { phy: 'fs.read', id: 9, path: '../app-b/secret.txt' } });
  assert.equal(frameA.messages.at(-1).data.ok, false);
  assert.equal(frameA.messages.at(-1).data.error.code, 'EINVAL');

  // Grant one specific file -> readable, still isolated from sibling
  grantsA.grant('/shared/opened.txt', { read: true });
  await handleA({ source: frameA, data: { phy: 'fs.read', id: 10, path: '/shared/opened.txt' } });
  assert.equal(frameA.messages.at(-1).data.ok, true);
  assert.equal(frameA.messages.at(-1).data.data.content, 'user shared file');

  await handleA({ source: frameA, data: { phy: 'fs.delete', id: 11, path: '/shared/opened.txt' } });
  assert.equal(frameA.messages.at(-1).data.ok, false);
  assert.equal(frameA.messages.at(-1).data.error.code, 'EACCES');

  // fs.delete inside own folder moves to Trash (recoverable)
  await handleA({ source: frameA, data: { phy: 'fs.delete', id: 12, path: 'runs/run1.json' } });
  assert.equal(frameA.messages.at(-1).data.ok, true);
  assert.equal(await fs.stat('/apps/app-a/runs/run1.json'), null);
  const trash = await fs.listTrash();
  assert.equal(trash.length, 1);
  assert.equal(trash[0].originalPath, '/apps/app-a/runs/run1.json');

  // Verify app-b's secret was never touched
  assert.equal((await fs.readFile('/apps/app-b/secret.txt')).content, 'top secret');
});

test('app-frame: openAppWindow grants opened file and queues file-open until hello', async () => {
  const { fs, store } = makeFs();
  const sharedFile = await fs.writeFile('/docs/input.txt', 'hello app');
  const record = await fs.readFile(sharedFile.path);
  const windowTarget = createFakeEventTarget();
  let capturedWin = null;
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
        capturedWin = {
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
        return capturedWin;
      },
    };

    const handle = openAppWindow({
      wm,
      app: { slug: 'demo-app', title: 'Demo App', icon: 'flask' },
      store,
      fs,
      windowTarget,
    });

    handle.openFile(record);
    // Queued until hello arrives
    assert.equal(capturedFrame.contentWindow.messages.length, 0);

    windowTarget.dispatch('message', { source: capturedFrame.contentWindow, data: { phy: 'hello' } });
    const fileOpenMsg = capturedFrame.contentWindow.messages.find((m) => m.data?.phy === 'file-open');
    assert.ok(fileOpenMsg);
    assert.equal(fileOpenMsg.data.file.path, '/docs/input.txt');
    assert.equal(fileOpenMsg.targetOrigin, '*');

    // Granted file can now be read via fs.read message
    windowTarget.dispatch('message', {
      source: capturedFrame.contentWindow,
      data: { phy: 'fs.read', id: 1, path: '/docs/input.txt' },
    });
    await new Promise((r) => setTimeout(r, 10));
    const readReply = capturedFrame.contentWindow.messages.find((m) => m.data?.phy === 'fs.result');
    assert.equal(readReply.data.ok, true);
    assert.equal(readReply.data.data.content, 'hello app');

    handle.close();
  } finally {
    globalThis.document = originalDoc;
  }
});

test('files helpers and dock system-window exclusion', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');

  assert.deepEqual(getBreadcrumbSegments('/'), [{ name: 'All Files', path: '/' }]);
  assert.deepEqual(getBreadcrumbSegments('/apps/orbit-golf/logs'), [
    { name: 'All Files', path: '/' },
    { name: 'apps', path: '/apps' },
    { name: 'orbit-golf', path: '/apps/orbit-golf' },
    { name: 'logs', path: '/apps/orbit-golf/logs' },
  ]);

  assert.equal(isTextMime('text/plain'), true);
  assert.equal(isTextMime('application/json'), true);
  assert.equal(isTextMime('application/octet-stream', 'notes.md'), true);
  assert.equal(isTextMime('image/png', 'photo.png'), false);

  assert.equal(
    buildDataUrl({ type: 'file', name: 'hi.txt', mime: 'text/plain', encoding: 'utf8', content: 'hi' }),
    'data:text/plain;base64,aGk=',
  );
  assert.equal(detectAppOwnerSlug('/apps/orbit-golf/level.json'), 'orbit-golf');
  assert.equal(detectAppOwnerSlug('/docs/notes.txt'), null);
  assert.equal(suggestAppForFile({ name: 'Report.PDF' }), 'pdf-studio');
  assert.equal(suggestAppForFile({ name: 'x', mime: 'image/jpeg' }), 'image-studio');
  assert.equal(suggestAppForFile({ name: 'song.m4a' }), 'audio-studio');
  assert.equal(suggestAppForFile({ name: 'sketch.song.json' }), 'music-composer');
  assert.equal(suggestAppForFile({ name: 'lead.mid' }), 'music-composer');
  assert.equal(suggestAppForFile({ name: 'clip.mov' }), 'video-studio');
  assert.equal(suggestAppForFile({ name: 'todo.md' }), 'notes');
  assert.equal(suggestAppForFile({ name: 'sales.csv' }), 'sheets');
  assert.equal(suggestAppForFile({ name: 'book.physheet' }), 'sheets');
  assert.equal(suggestAppForFile({ name: 'data.bin' }), null);

  const dockItems = getDockItems(
    { subscribed: [], pinned: [] },
    [{ slug: 'orbit-golf', title: 'Orbit Golf', icon: 'orbit' }],
    [
      { id: FILES_WINDOW_ID, title: 'Files', focused: true },
      { id: 'orbit-golf', title: 'Orbit Golf', focused: false },
    ],
  );
  assert.deepEqual(dockItems.map((i) => i.slug), ['orbit-golf']);
});

test('clip exports persist in the simulator folder and never overwrite another recording', async () => {
  const { fs, store } = makeFs();
  const frame = createFakeWindow();
  let changes = 0;
  const handle = createAppMessageHandler({
    slug: 'humanoid-simulator',
    getFrameWindow: () => frame,
    fs,
    onFilesChanged: () => { changes++; },
  });
  const bytes = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 255]);
  for (const ext of ['mp4', 'webm']) {
    const path = 'dance.' + ext;
    const mime = 'video/' + ext;
    const data = { phy: 'fs.write', id: 1, path, content: bytes.buffer, mime, overwrite: false };
    await handle({ source: frame, data });
    const saved = frame.messages.at(-1).data.data;
    assert.equal(saved.path, '/apps/humanoid-simulator/' + path);
    assert.equal(saved.size, bytes.byteLength);
    await handle({ source: frame, data: { ...data, id: 2, content: new ArrayBuffer(0) } });
    assert.equal(frame.messages.at(-1).data.error.code, 'EEXIST');
    const file = await createFs(store).readFile(saved.path);
    assert.equal(buildDataUrl(file), 'data:' + mime + ';base64,' + bytesToBase64(bytes));
  }
  assert.equal(changes, 2);
});
