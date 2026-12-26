/* Backup, restore and recovery in a real browser, with real IndexedDB and OPFS. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { chromePath, launchChrome, openPage, serve, skip, until } from './w09-helpers.mjs';

const MiB = 1024 * 1024;

/** Put helpers on `window.t`: a second connection to the same storage. */
const withTools = (desk) => desk.inPage(async () => {
  const load = (name) => import(`/os/${name}.js`);
  const [storage, blobsModule, fsModule, backup, health] = await Promise.all(['storage', 'opfs-blobs', 'fs', 'backup', 'storage-health'].map(load));
  const store = await storage.openStorage();
  const blobs = await blobsModule.openOpfsBlobStore();
  const sha = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
  globalThis.t = { store, blobs, fs: fsModule.createFs(store, { blobs }), backup, health, sha, recoverBlobs: blobsModule.recoverBlobs };
});

describe('Storage and recovery', { skip, timeout: 60_000 }, () => {
  let server;
  let folder;
  const open = [];
  const profile = async (url = '/?store=tools') => {
    const chrome = await launchChrome(chromePath);
    open.push(chrome);
    const desk = await openPage(chrome, server.origin + url);
    return Object.assign(desk, { chrome });
  };
  const downloaded = async (extension) => {
    let last = -1;
    return until(async () => {
      const name = (await readdir(folder)).find((item) => item.endsWith(extension));
      if (!name) return null;
      const { size } = await import('node:fs/promises').then((fs) => fs.stat(path.join(folder, name)));
      const steady = size > 0 && size === last;
      last = size;
      return steady ? path.join(folder, name) : null;
    }, `a ${extension} download`, 30_000);
  };

  before(async () => { server = await serve(); folder = await mkdtemp(path.join(os.tmpdir(), 'phygineer-w09-')); });
  after(async () => {
    for (const chrome of open) await chrome.close();
    server?.close();
    if (folder) await rm(folder, { recursive: true, force: true });
  });

  it('moves a desktop with a 100 MiB file, and one project, into fresh profiles', async (t) => {
    const source = await profile();
    await source.ready();
    await withTools(source);
    await source.page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: folder });
    const made = await source.inPage(async (size) => {
      const parts = [];
      for (let at = 0; at < size; at += 65_536) parts.push(crypto.getRandomValues(new Uint8Array(65_536)));
      const file = new Blob(parts);
      const { t } = globalThis;
      const start = performance.now();
      await t.fs.writeFile('/Film/raw.bin', file);
      const writeMs = performance.now() - start;
      await t.fs.writeFile('/Film/notes.md', '# Film notes');
      await t.fs.writeFile('/Elsewhere/other.txt', 'not in the project');
      const { createWorkspaces } = await import('/os/workspaces.js');
      const workspaces = await createWorkspaces({ store: t.store });
      const film = await workspaces.create({ name: 'Film', roots: ['/Film'] });
      await workspaces.update(film.id, { recent: [{ path: '/Film/notes.md', appId: 'notes' }, { path: '/Film/lost.md', appId: 'notes' }] });
      return { hash: await t.sha(file), writeMs };
    }, 100 * MiB);
    await source.page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await source.openFromSearch('Use the light theme');
    await until(() => source.inPage(() => document.documentElement.dataset.theme === 'light'), 'the light theme');
    await source.openFromSearch('Storage and recovery');
    let started = performance.now();
    await source.click('Export everything');
    const full = await downloaded('.phybackup');
    const exportMs = performance.now() - started;
    await source.click('Export project');
    const project = await downloaded('.phyproject');

    const fresh = await profile();
    await fresh.ready();
    const witness = await openPage(fresh.chrome, `${server.origin}/?store=tools`);
    await witness.ready();
    assert.equal(await witness.inPage(() => document.documentElement.dataset.theme === 'light'), false);
    await fresh.openFromSearch('Storage and recovery');
    started = performance.now();
    await fresh.chooseFile('.os-storage input[type=file]', full);
    await until(async () => (await fresh.text('.os-storage-preview')).includes('checksum verified'), 'the preview', 30_000);
    const checkMs = performance.now() - started;
    assert.match(await fresh.text('.os-storage-preview'), /\/Film\/lost\.md/);
    await fresh.shot('restore-preview');
    started = performance.now();
    await fresh.click('Replace this desktop');
    await until(async () => (await fresh.text('.os-storage')).includes('Restore finished'), 'the restore', 30_000);
    const restoreMs = performance.now() - started;
    // The other tab lets go of its old settings. The restoring tab does not talk to itself.
    await until(async () => (await witness.text('body')).includes('restored in another tab'), 'the notice in the other tab');
    assert.doesNotMatch(await fresh.text('body'), /restored in another tab/);
    assert.equal(await witness.inPage(() => document.documentElement.dataset.theme), 'light');
    await witness.page.close();
    await fresh.shot('restore-finished');
    const verify = async (desk, file) => {
      await withTools(desk);
      return desk.inPage(async (name) => globalThis.t.sha((await globalThis.t.fs.readFile(name, { as: 'blob' })).content), file);
    };
    assert.equal(await verify(fresh, '/Film/raw.bin'), made.hash);
    started = performance.now();
    await fresh.go(`${server.origin}/?store=tools`);
    await fresh.ready();
    const launchMs = performance.now() - started;
    assert.equal(await verify(fresh, '/Film/raw.bin'), made.hash, 'the same after a reload');
    const ms = (value) => `${Math.round(value)} ms`;
    t.diagnostic(`100 MiB: write ${ms(made.writeMs)}, export and download ${ms(exportMs)}, check ${ms(checkMs)}, restore ${ms(restoreMs)}, next launch ${ms(launchMs)}`);

    // The project goes next to what is there, under a new name.
    await fresh.openFromSearch('Storage and recovery');
    await fresh.chooseFile('.os-storage input[type=file]', project);
    await until(async () => (await fresh.text('.os-storage-preview')).includes('Project “Film”'), 'the project preview', 30_000);
    await fresh.shot('restore-project');
    await fresh.click('Add this project');
    await until(async () => (await fresh.text('.os-storage')).includes('Added “Film” in /Film (restored)'), 'the added project', 30_000);
    assert.equal(await verify(fresh, '/Film (restored)/raw.bin'), made.hash);
    assert.equal(await verify(fresh, '/Film/raw.bin'), made.hash);
  });

  it('survives a tab that closes while restoring: all old, or all new', async () => {
    const desk = await profile();
    await desk.ready();
    await withTools(desk);
    await desk.inPage(async () => {
      const { t } = globalThis;
      await t.fs.writeFile('/new.txt', 'from the backup');
      await t.fs.writeFile('/new.bin', new Uint8Array(3e6).fill(9), { blob: true });
      const file = await t.backup.buildBackupFile({ store: t.store, blobs: t.blobs, now: Date.now, name: 'b' });
      const root = await navigator.storage.getDirectory();
      const stream = await (await root.getFileHandle('kept.phybackup', { create: true })).createWritable();
      await stream.write(await file.arrayBuffer());
      await stream.close();
      await t.fs.remove('/new.txt');
      await t.fs.remove('/new.bin');
      await t.fs.emptyTrash();
      await t.fs.writeFile('/old.txt', 'from before');
      await t.fs.writeFile('/old.bin', new Uint8Array(2e6).fill(4), { blob: true });
    });
    const crash = async (from, hook) => {
      await withTools(from);
      // The tab is closed by the browser while the restore waits at the hook.
      await from.inPage(async (name) => {
        const { t } = globalThis;
        const root = await navigator.storage.getDirectory();
        const opened = await t.backup.openBackup(await (await root.getFileHandle('kept.phybackup')).getFile(), { blobs: t.blobs });
        await new Promise((reached) => {
          let rows = 0;
          const stop = () => { reached(); return new Promise(() => {}); };
          void t.backup.restoreBackup(t.store, opened, {
            blobs: t.blobs, confirmed: true,
            hooks: name === 'beforeSwap' ? { beforeSwap: stop } : { afterRow: () => (++rows === opened.summary.totalEntries ? stop() : undefined) },
          });
        });
      }, hook);
      const next = await openPage(desk.chrome, 'about:blank');
      await from.page.close();
      await next.go(`${server.origin}/?store=tools`);
      await next.ready();
      await withTools(next);
      return next;
    };
    const look = (from) => from.inPage(async () => {
      const { t } = globalThis;
      const read = (name) => t.fs.readFile(name, { as: 'bytes' }).then((file) => `${file.size}:${file.content[0]}`, () => null);
      const recovered = await t.recoverBlobs(t);
      return {
        files: [await read('/old.txt'), await read('/old.bin'), await read('/new.txt'), await read('/new.bin')],
        blobs: (await t.blobs.listCommitted()).length, damaged: recovered.damaged,
        left: (await t.store.keys('kv', 'restore:')).length, journal: await t.store.get('settings', 'restore:journal') ?? null,
      };
    });
    let next = await crash(desk, 'afterRow');
    assert.deepEqual(await look(next), { files: ['11:102', '2000000:4', null, null], blobs: 1, damaged: [], left: 0, journal: null });
    next = await crash(next, 'beforeSwap');
    assert.deepEqual(await look(next), { files: [null, null, '15:102', '3000000:9'], blobs: 1, damaged: [], left: 0, journal: null });

    // A staged write and an orphan from a crashed save go away at the next start.
    await next.inPage(async () => {
      const { t } = globalThis;
      await t.blobs.stage(new Uint8Array(1e6), { id: 'half-written' });
      await t.blobs.commit(await t.blobs.stage(new Uint8Array(1e6), { id: 'never-published' }));
    });
    await next.go(`${server.origin}/?store=tools`);
    await next.ready();
    await withTools(next);
    await until(() => next.inPage(async () => (await globalThis.t.blobs.listStaging()).length === 0 && (await globalThis.t.blobs.listCommitted()).length === 1), 'startup clean-up');
    assert.equal((await look(next)).files[3], '3000000:9');
  });

  it('starts an upgraded profile from release 28ca6bc', async () => {
    const saved = JSON.parse(await readFile(new URL('../fixtures/w09/release-28ca6bc.profile.json', import.meta.url), 'utf8'));
    const desk = await profile('/favicon.svg');
    await until(() => desk.inPage(() => location.pathname === '/favicon.svg').catch(() => false), 'a page without the desktop');
    await desk.inPage(async ({ rows, blobs }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('phygineer', 1);
        request.onupgradeneeded = () => { for (const name of ['kv', 'files', 'settings', 'desktop']) request.result.createObjectStore(name); };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['kv', 'files', 'settings', 'desktop'], 'readwrite');
      for (const row of rows) tx.objectStore(row.store).put(row.value, row.key);
      await new Promise((resolve) => { tx.oncomplete = resolve; });
      db.close();
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('phygineer-blobs', { create: true });
      const dir = await root.getDirectoryHandle('blobs', { create: true });
      for (const [id, data] of Object.entries(blobs)) {
        const stream = await (await dir.getFileHandle(id, { create: true })).createWritable();
        await stream.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
        await stream.close();
      }
    }, saved);
    await desk.go(`${server.origin}/?store=tools`);
    await desk.ready();
    await withTools(desk);
    const found = await desk.inPage(async () => {
      const { t } = globalThis;
      return {
        theme: document.documentElement.dataset.theme, brief: (await t.fs.readFile('/Research/brief.md')).content,
        media: (await t.fs.readFile('/Research/media/clip.bin', { as: 'bytes' })).content.length, trash: (await t.fs.listTrash()).length,
        project: Object.values((await t.store.get('desktop', 'desktop:workspaces')).items)[0].name, damaged: (await t.recoverBlobs(t)).damaged,
      };
    });
    assert.deepEqual(found, { theme: 'dark', brief: '# Synthetic brief\n\nMade by release 28ca6bc.\n', media: 20_000, trash: 1, project: 'Release research', damaged: [] });
  });

  it('explains a detached folder, and keeps old contents when storage is full', async () => {
    const desk = await profile();
    await desk.ready();
    await withTools(desk);
    // An OPFS folder is a real directory handle, so it stands in for one the person picked.
    await desk.inPage(async () => {
      const root = await navigator.storage.getDirectory();
      await globalThis.t.store.set('settings', 'disk-folder', await root.getDirectoryHandle('My drive', { create: true }));
    });
    await desk.go(`${server.origin}/?store=tools`);
    await desk.ready();
    await withTools(desk);
    await desk.inPage(async () => (await navigator.storage.getDirectory()).removeEntry('My drive', { recursive: true }));
    await desk.go(`${server.origin}/?store=tools`);
    await desk.ready();
    await desk.openFromSearch('Storage and recovery');
    await until(async () => (await desk.text('.os-storage-alerts')).includes('The folder is not available'), 'the problem');
    await desk.shot('detached-folder');
    await desk.click('Reconnect “My drive”');
    await until(async () => (await desk.text('.os-storage-status')).includes('still not available'), 'the answer');
    await desk.inPage(async () => (await navigator.storage.getDirectory()).getDirectoryHandle('My drive', { create: true }));
    await desk.click('Reconnect “My drive”');
    await until(async () => (await desk.text('.os-storage-status')).includes('Connected to “My drive”'), 'the folder');

    await withTools(desk);
    await desk.inPage(async () => { await globalThis.t.fs.writeFile('/safe.bin', new Uint8Array(1000).fill(1), { blob: true }); });
    const { usage } = await desk.inPage(() => navigator.storage.estimate());
    await desk.page.send('Storage.overrideQuotaForOrigin', { origin: server.origin, quotaSize: Math.round(usage + MiB) });
    const result = await desk.inPage(async () => {
      const { t } = globalThis;
      const describe = (work) => work.then(() => null, (err) => t.health.describeStorageError(err));
      const failure = await describe(t.fs.writeFile('/safe.bin', new Uint8Array(30e6), { blob: true }));
      // Chrome used to name one in five of these a broken pipe, so once is not enough.
      const codes = new Set();
      for (let i = 0; i < 20; i++) codes.add((await describe(t.fs.writeFile('/safe.bin', new Uint8Array(30e6), { blob: true })))?.code);
      for (let i = 0; i < 20; i++) codes.add((await describe(t.blobs.writeExport('big', [new Uint8Array(4e5), new Uint8Array(30e6)])))?.code);
      const kept = (await t.fs.readFile('/safe.bin', { as: 'bytes' })).content;
      return { code: failure?.code, steps: failure?.steps.length, codes: [...codes], left: (await t.blobs.listStaging()).length, kept: [kept.length, kept[0]] };
    });
    assert.deepEqual(result, { code: 'quota', steps: 3, codes: ['quota'], left: 0, kept: [1000, 1] });
  });
});
