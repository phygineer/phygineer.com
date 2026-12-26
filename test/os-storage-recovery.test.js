import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import {
  collectBackupStream, exportBackup, exportBackupStream, exportWorkspaceStream, importBackup, importBackupStream,
  openBackup, recoverRestore, restoreBackup,
} from '../public/os/backup.js';
import { crc32 } from '../public/os/backup-format.js';
import { createDiskFolder } from '../public/os/disk-fs.js';
import { createFs } from '../public/os/fs.js';
import { createMemoryBlobStore, recoverBlobs } from '../public/os/opfs-blobs.js';
import { createRevisions } from '../public/os/revisions.js';
import { initState } from '../public/os/state.js';
import { checkEviction, checkFolder, describeStorageError, measureUsage, requireRoom } from '../public/os/storage-health.js';
import { SKIP, createMemoryBackend, createStore } from '../public/os/storage.js';
import { createWorkspaces } from '../public/os/workspaces.js';
import { FakeDir } from './helpers-disk.js';
import { allRows, createFillableStore, quotaError } from './helpers-w09.js';

const fixture = (name) => readFile(new URL(`./fixtures/w09/${name}`, import.meta.url));
const memory = () => createStore(createMemoryBackend());
const pack = (stream) => collectBackupStream(stream);
const SECRET = 'sk-never-leave-this-browser';

/** A desktop with one of everything a backup has to carry. */
async function desktop({ store = memory(), blobs = createMemoryBlobStore(), limits } = {}) {
  const history = createRevisions({ store, blobs, limits: { minGapMs: 0, ...limits } });
  const fs = createFs(store, { blobs, history: history.hooks });
  history.attach(fs);
  const state = await initState(store);
  await state.update((draft) => { draft.subscribed = ['notes', 'gone-app']; draft.settings.theme = 'dark'; });
  await fs.writeFile('/Work/plan.md', 'first');
  await fs.writeFile('/Work/plan.md', 'second');
  await fs.writeFile('/Work/big.bin', new Uint8Array(9000).fill(5), { blob: true });
  await fs.writeFile('/Other/private.txt', 'other project');
  await store.appSet('notes', 'draft', 'hello');
  const workspaces = await createWorkspaces({ store, broadcast: null });
  const work = await workspaces.create({ name: 'Work', roots: ['/Work'] });
  await workspaces.create({ name: 'Other', roots: ['/Other'] });
  await workspaces.update(work.id, {
    recent: [{ path: '/Work/plan.md', appId: 'notes' }, { path: '/Work/lost.md', appId: 'notes' }],
    layout: { desktop: 1, windows: [{ id: 'w', appId: 'pkg-org-csv', path: '/Work/plan.md', x: 1, y: 2, width: 300, height: 200 }] },
  });
  await store.set('kv', `workbench:state:${work.id}`, { workspaceId: work.id, runs: [{ id: 'run', task: 'x' }], proposals: {} });
  await store.set('kv', 'job:j1', { id: 'j1', type: 'csv-clean', workspaceId: work.id, params: { files: ['/Work/a.csv'], workspaceId: work.id }, state: 'running', owner: 'tab', attemptId: 'a', outputs: [], checkpoint: { n: 1 } });
  await store.set('kv', 'job-lease:j1', { tab: 'tab', until: 1 });
  await store.set('desktop', 'pkg:org.csv', { id: 'org.csv', status: 'active', storageSlug: 'pkg-org-csv', activeVersion: '1.0.0', activeManifest: { title: 'CSV helper', permissions: ['files.read'] }, grantedPermissions: ['files.read'] });
  await store.set('desktop', 'pkg-bundle:org.csv:1.0.0', { files: { 'index.html': 'x' } });
  return { store, blobs, fs, history, state, workspaces, work };
}

async function addSecrets(store) {
  await store.set('settings', 'secret:provider', { key: SECRET });
  await store.set('kv', 'secret:token', SECRET);
  await store.set('desktop', 'secret:other', SECRET);
  await store.set('kv', 'kv:notes:secret:key', SECRET);
  await store.set('settings', 'provider:config', { model: 'm', 'secret:key': SECRET, nested: [{ 'secret:key': SECRET }] });
}

/* ------------------------------- Storage ------------------------------- */

test('storage: update is one step, SKIP writes nothing, and promote is all or nothing', async () => {
  const store = memory();
  await Promise.all(Array.from({ length: 50 }, () => store.update('kv', 'n', (n = 0) => n + 1)));
  assert.equal(await store.get('kv', 'n'), 50);
  assert.equal(await store.update('kv', 'n', () => SKIP), null);
  await store.set('kv', 'stage:1', { store: 'kv', key: 'new', value: 1 });
  const before = await allRows(store);
  await assert.rejects(store.promote({ stageStore: 'kv', stagePrefix: 'stage:', removes: () => true, merges: [{ store: 'kv', key: 'x', change: () => { throw new Error('stop'); } }] }), /stop/);
  assert.deepEqual(await allRows(store), before);
  await store.promote({ stageStore: 'kv', stagePrefix: 'stage:', removes: (name, key) => key === 'n' });
  assert.deepEqual(await allRows(store), { 'kv/new': 1 });
});

test('crc32 matches the standard check value and continues over chunks', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
  assert.equal(crc32(bytes.subarray(4), crc32(bytes.subarray(0, 4))), 0xcbf43926);
});

/* ------------------------------- Backups ------------------------------- */

test('a full backup carries every kind of data to a fresh browser and reports what is missing', async () => {
  const source = await desktop();
  const bytes = await pack(exportBackupStream(source.store, { blobs: source.blobs }));
  const target = { store: memory(), blobs: createMemoryBlobStore() };
  const opened = await openBackup(new Blob([bytes]), { blobs: target.blobs, installedApps: ['notes'] });
  assert.equal(opened.verified, true);
  assert.deepEqual(opened.report.missingFiles, ['/Work/lost.md']);
  assert.deepEqual(opened.report.missingApps, ['gone-app']);
  assert.deepEqual(opened.report.permissions, [{ app: 'CSV helper', permissions: ['files.read'] }]);
  assert.equal((await allRows(target.store))['files/fs:/Work'], undefined, 'checking changes nothing');
  const state = await initState(target.store);
  await restoreBackup(target.store, opened, { ...target, state, confirmed: true });
  assert.equal(state.get().settings.theme, 'dark');
  const [from, to] = [await allRows(source.store), await allRows(target.store)];
  const local = /job-lease|restore:last|settings:user|desktop:state/;
  const big = 'files/fs:/Work/big.bin';
  assert.deepEqual(Object.keys(to).filter((key) => !local.test(key)), Object.keys(from).filter((key) => !local.test(key)));
  for (const [key, value] of Object.entries(from)) {
    if (local.test(key) || key === big || key === 'kv/job:j1') continue;
    assert.deepEqual(to[key], JSON.parse(JSON.stringify(value)), key);
  }
  // Restored jobs wait for the person.
  assert.deepEqual([to['kv/job:j1'].state, to['kv/job:j1'].owner, to['kv/job:j1'].checkpoint], ['paused', null, { n: 1 }]);
  const files = createFs(target.store, { blobs: target.blobs });
  assert.deepEqual((await files.readFile('/Work/big.bin', { as: 'bytes' })).content, new Uint8Array(9000).fill(5));
  const versions = createRevisions({ store: target.store, blobs: target.blobs });
  const [version] = await versions.list('/Work/plan.md');
  assert.equal((await versions.read('/Work/plan.md', version.id)).text, 'first');
});

test('credentials never reach a backup, an export or the usage report, and restores leave them alone', async () => {
  const { store, blobs, work } = await desktop();
  await addSecrets(store);
  const outputs = [
    JSON.stringify(await exportBackup(store, { blobs })),
    Buffer.from(await pack(exportBackupStream(store, { blobs }))).toString('latin1'),
    Buffer.from(await pack(exportWorkspaceStream(store, work.id, { blobs }))).toString('latin1'),
    JSON.stringify(await measureUsage(store, null)),
  ];
  for (const text of outputs) {
    assert.equal(text.includes(SECRET), false);
    assert.equal(text.includes('secret:'), false);
  }
  assert.ok(outputs[1].includes('"model":"m"'), 'the rest of that record is kept');

  // A backup made elsewhere can neither plant nor delete credentials here.
  const planted = await exportBackup(store, { blobs });
  planted.stores.settings['secret:provider'] = { key: 'planted' };
  await importBackup(store, planted, { confirmed: true, blobs });
  assert.deepEqual(await store.get('settings', 'secret:provider'), { key: SECRET });
  assert.equal(await store.get('kv', 'secret:token'), SECRET);
  assert.equal(await store.get('kv', 'kv:notes:secret:key'), SECRET);
});

test('a damaged or cut backup is refused before anything changes', async () => {
  const { store, blobs } = await desktop();
  const bytes = await pack(exportBackupStream(store, { blobs }));
  const target = await desktop();
  const before = await allRows(target.store);
  const blobsBefore = await target.blobs.listCommitted();
  const refuse = async (input, why) => assert.rejects(
    importBackupStream(target.store, input, { confirmed: true, blobs: target.blobs }), { name: 'BackupError' }, why);
  for (let i = 0; i < bytes.length; i += Math.ceil(bytes.length / 150)) {
    const copy = bytes.slice();
    copy[i] ^= 0x10;
    await refuse(copy, `flipped byte ${i}`);
    await refuse(bytes.subarray(0, i), `cut at ${i}`);
  }
  await refuse(new Blob([bytes, 'x']));
  await refuse('{"format":"phygineer-backup@1"');
  await refuse(new Uint8Array(0));
  assert.deepEqual(await allRows(target.store), before);
  assert.deepEqual(await target.blobs.listCommitted(), blobsBefore);
});

test('a single bad row is left out and reported, and the rest is restored', async () => {
  const backup = JSON.parse(await fixture('release-28ca6bc.json'));
  backup.stores.files['fs:/legacy.txt'].path = '/../etc';
  backup.stores.files['fs:/Research/brief.md'].content = null;
  const opened = await openBackup(backup);
  assert.deepEqual(opened.report.damaged.map((item) => item.item), ['/Research/brief.md', '/../etc']);
  const store = memory();
  await restoreBackup(store, opened, { confirmed: true });
  assert.equal(await store.get('files', 'fs:/legacy.txt'), undefined);
  assert.equal((await createFs(store).readFile('/Research/data/sales.csv')).size, 34);
});

describe('an interrupted restore', () => {
  const stop = () => { throw Object.assign(new Error('crash'), { crash: true }); };
  /** Run a restore that dies at a hook without any clean-up, by freezing the storage first. */
  async function crashAt(hook, target, opened) {
    const real = { ...target.store };
    const frozen = { on: false };
    const dying = Object.fromEntries(Object.entries(real).map(([name, fn]) => [name, (...args) => (frozen.on ? Promise.reject(new Error('tab closed')) : fn(...args))]));
    const deadBlobs = Object.fromEntries(Object.entries(target.blobs).map(([name, fn]) => [name, typeof fn === 'function' ? (...args) => (frozen.on ? Promise.reject(new Error('tab closed')) : fn(...args)) : fn]));
    const die = () => { frozen.on = true; stop(); };
    await assert.rejects(restoreBackup(dying, opened, { confirmed: true, blobs: deadBlobs, hooks: hook(die) }));
  }

  test('is undone when it stops while copying, at any row, and finished when it stops before the swap', async () => {
    const source = await desktop();
    const bytes = await pack(exportBackupStream(source.store, { blobs: source.blobs }));
    const total = (await openBackup(bytes, { blobs: source.blobs })).summary.totalEntries;
    for (let at = 1; at <= total; at++) {
      const target = await desktop();
      const before = await allRows(target.store);
      const files = await target.blobs.listCommitted();
      await crashAt((die) => ({ afterRow: (n) => { if (n === at) die(); } }), target, await openBackup(bytes, { blobs: target.blobs }));
      assert.ok(await target.store.get('settings', 'restore:journal'));
      // Recovery of large files may run first: it must not touch the unfinished restore's data.
      await recoverBlobs(target);
      assert.deepEqual(await recoverRestore(target), { action: 'discarded' });
      assert.deepEqual(await allRows(target.store), before, `stopped after row ${at}`);
      assert.deepEqual(await target.blobs.listCommitted(), files);
      assert.equal(await recoverRestore(target), null);
    }
    const target = await desktop();
    await crashAt((die) => ({ beforeSwap: die }), target, await openBackup(bytes, { blobs: target.blobs }));
    await recoverBlobs(target);
    assert.equal((await recoverRestore(target)).action, 'completed');
    assert.deepEqual((await createFs(target.store, target).readFile('/Work/big.bin', { as: 'bytes' })).content, new Uint8Array(9000).fill(5));
    assert.deepEqual((await target.store.keys('kv', 'restore:')).length, 0);
    assert.equal((await recoverBlobs(target)).damaged.length, 0);
  });

  test('leaves the desktop as it was when storage fills up at any point', async () => {
    const source = await desktop();
    const bytes = await pack(exportBackupStream(source.store, { blobs: source.blobs }));
    for (const when of [(name, key) => key.startsWith('restore:stage:'), (name, key) => key === 'promote']) {
      const { store, full } = createFillableStore();
      const target = await desktop({ store });
      const before = await allRows(store);
      const files = await target.blobs.listCommitted();
      full.when = when;
      await assert.rejects(importBackupStream(store, bytes, { confirmed: true, blobs: target.blobs }), { name: 'QuotaExceededError' });
      assert.deepEqual(await allRows(store), before);
      assert.deepEqual(await target.blobs.listCommitted(), files);
    }
    await assert.rejects(requireRoom(10 * 1048576, { estimate: async () => ({ usage: 95, quota: 100 }) }), { code: 'quota' });
    await requireRoom(1e12, { estimate: async () => ({}) });
  });
});

describe('one project', () => {
  test('goes into a fresh browser with its files, versions, runs, jobs and packages, and nothing else', async () => {
    const source = await desktop();
    const bytes = await pack(exportWorkspaceStream(source.store, source.work.id, { blobs: source.blobs }));
    assert.equal(Buffer.from(bytes).includes('other project'), false);
    const target = { store: memory(), blobs: createMemoryBlobStore() };
    await target.store.set('kv', 'kv:keep:me', 'mine');
    const result = await restoreBackup(target.store, await openBackup(bytes, target), target);
    assert.equal(result.imported, true);
    const workspaces = await createWorkspaces({ store: target.store, broadcast: null });
    assert.deepEqual(workspaces.getActive(), { ...source.workspaces.get(source.work.id), rev: 1 });
    const rows = await allRows(target.store);
    assert.equal(rows['kv/kv:keep:me'], 'mine');
    assert.equal(rows['kv/job:j1'].state, 'paused');
    assert.deepEqual(rows['desktop/pkg:org.csv'].grantedPermissions, [], 'packages ask again');
    assert.ok(rows['desktop/pkg-bundle:org.csv:1.0.0'] && rows[`kv/workbench:state:${source.work.id}`]);
    assert.equal((await createRevisions(target).list('/Work/plan.md')).length, 1);
  });

  test('is added as a copy when it already exists, without changing one existing row', async () => {
    const { store, blobs, work, fs } = await desktop();
    const bytes = await pack(exportWorkspaceStream(store, work.id, { blobs }));
    await fs.writeFile('/Work/plan.md', 'edited since');
    const before = await allRows(store);
    const { workspace, report } = await restoreBackup(store, await openBackup(bytes, { blobs }), { blobs });
    assert.notEqual(workspace.id, work.id);
    assert.deepEqual(workspace.roots, ['/Work (restored)']);
    assert.deepEqual(report.skipped, [{ item: 'CSV helper', reason: 'already installed here' }]);
    const after = await allRows(store);
    for (const key of Object.keys(before)) if (!key.endsWith('desktop:workspaces')) assert.deepEqual(after[key], before[key], key);
    assert.equal((await fs.readFile('/Work (restored)/plan.md')).content, 'second');
    const copy = (await createWorkspaces({ store, broadcast: null })).get(workspace.id);
    assert.equal(copy.recent[0].path, '/Work (restored)/plan.md');
    assert.equal(copy.layout.windows[0].path, '/Work (restored)/plan.md');
    const [job] = Object.entries(after).filter(([key, value]) => key.startsWith('kv/job:') && value.workspaceId === workspace.id);
    assert.equal(job[0], `kv/job:${job[1].id}`);
    assert.deepEqual(job[1].params, { files: ['/Work (restored)/a.csv'], workspaceId: workspace.id });
    // Deleting the copy's versions must not take the original's.
    const history = createRevisions({ store, blobs });
    await history.hooks.purged([{ path: '/Work (restored)/plan.md', trashedAt: Infinity }]);
    const [, first] = await history.list('/Work/plan.md');
    assert.equal((await history.read('/Work/plan.md', first.id)).text, 'first');
    await restoreBackup(store, await openBackup(bytes, { blobs }), { blobs });
    assert.ok(await fs.stat('/Work (restored 2)/plan.md'));
  });

  test('cannot be mistaken for a full backup', async () => {
    const { store, blobs, work } = await desktop();
    const bytes = await pack(exportWorkspaceStream(store, work.id, { blobs }));
    await assert.rejects(importBackupStream(memory(), bytes, { confirmed: true, blobs }), { code: 'WRONG_KIND' });
  });
});

describe('release 28ca6bc', () => {
  const check = async (store, blobs) => {
    const fs = createFs(store, { blobs });
    assert.match((await fs.readFile('/Research/brief.md')).content, /Made by release 28ca6bc/);
    assert.equal((await fs.readFile('/legacy.txt')).content, 'legacy');
    const media = (await fs.readFile('/Research/media/clip.bin', { as: 'bytes' })).content;
    assert.deepEqual(media, Uint8Array.from({ length: 20_000 }, (_, i) => (i * 31 + (i >> 8)) & 255));
    assert.equal((await fs.listTrash())[0].originalPath, '/Research/old.txt');
    assert.equal(await store.appGet('notes', 'draft'), 'An unsent synthetic draft');
    const project = (await createWorkspaces({ store, broadcast: null })).getActive();
    assert.equal(project.name, 'Release research');
    assert.equal((await store.get('kv', `workbench:state:${project.id}`)).runs.length, 1);
  };

  test('its JSON and binary backups restore', async () => {
    for (const name of ['release-28ca6bc.json', 'release-28ca6bc.phybackup']) {
      const [store, blobs] = [memory(), createMemoryBlobStore()];
      const result = await importBackupStream(store, new Uint8Array(await fixture(name)), { confirmed: true, blobs });
      assert.deepEqual([result.report.damaged, result.report.missingFiles], [[], []]);
      await check(store, blobs);
    }
    await assert.rejects(importBackupStream(memory(), new Uint8Array(await fixture('release-28ca6bc.phybackup')), { confirmed: true }), { code: 'UNAVAILABLE' });
  });

  test('its profile works after an upgrade, with versions from the first save on', async () => {
    const profile = JSON.parse(await fixture('release-28ca6bc.profile.json'));
    const [store, blobs] = [memory(), createMemoryBlobStore()];
    for (const { store: name, key, value } of profile.rows) await store.set(name, key, value);
    for (const [id, data] of Object.entries(profile.blobs)) await blobs.commit(await blobs.stage(new Uint8Array(Buffer.from(data, 'base64')), { id }));
    assert.equal(await recoverRestore({ store, blobs }), null);
    assert.deepEqual(await recoverBlobs({ store, blobs }), { orphansRemoved: 0, stagingRemoved: 0, migration: null, damaged: [] });
    await check(store, blobs);
    const history = createRevisions({ store, blobs });
    const fs = createFs(store, { blobs, history: history.hooks });
    history.attach(fs);
    await fs.writeFile('/legacy.txt', 'new text');
    const [version] = await history.list('/legacy.txt');
    await history.restore('/legacy.txt', version.id);
    assert.equal((await fs.readFile('/legacy.txt')).content, 'legacy');
  });
});

/* ------------------------------- Large files ------------------------------- */

test('orphaned blobs go, and files, Trash, versions and unfinished restores keep theirs', async () => {
  const { store, blobs, fs } = await desktop();
  const big = (n) => new Uint8Array(100).fill(n);
  await fs.writeFile('/Work/big.bin', big(1), { blob: true }); // The first one becomes a version.
  await fs.writeFile('/Work/trashed.bin', big(2), { blob: true });
  await fs.remove('/Work/trashed.bin');
  await store.set('settings', 'restore:journal', { id: 'r', status: 'ready', blobIds: ['in-restore'] });
  await blobs.commit(await blobs.stage(big(3), { id: 'in-restore' }));
  const live = (await blobs.listCommitted()).sort();
  assert.equal(live.length, 4);
  await blobs.commit(await blobs.stage(big(4), { id: 'orphan' }));
  await blobs.stage(big(5), { id: 'half-written' });
  const result = await recoverBlobs({ store, blobs });
  assert.deepEqual([result.orphansRemoved, result.stagingRemoved, result.damaged], [1, 1, []]);
  assert.deepEqual((await blobs.listCommitted()).sort(), live);

  // If the list of live files cannot be read, nothing may be deleted.
  await blobs.commit(await blobs.stage(big(4), { id: 'orphan' }));
  const broken = { ...store, scan: async () => { throw new Error('read error'); } };
  await assert.rejects(recoverBlobs({ store: broken, blobs }), /read error/);
  assert.equal((await blobs.listCommitted()).length, 5);

  // Data that the browser removed is reported, and does not stop a backup of the rest.
  await blobs.remove((await store.get('files', 'fs:/Work/big.bin')).content);
  assert.deepEqual((await recoverBlobs({ store, blobs })).damaged, ['/Work/big.bin']);
  const opened = await openBackup(await pack(exportBackupStream(store, { blobs })), { blobs });
  assert.deepEqual(opened.report.omitted, [{ reason: 'missing-data', path: '/Work/big.bin' }]);
});

test('a save that fails half-way keeps the old contents, and leaves nothing behind after recovery', async () => {
  const { store, full } = createFillableStore();
  const { blobs, fs, history } = await desktop({ store });
  const before = await allRows(store);
  full.when = (name) => name === 'files';
  await assert.rejects(fs.writeFile('/Work/plan.md', 'third'), { name: 'QuotaExceededError' });
  await assert.rejects(fs.writeFile('/Work/big.bin', new Uint8Array(50), { blob: true }), { name: 'QuotaExceededError' });
  assert.deepEqual(await allRows(store), before);
  assert.equal((await fs.readFile('/Work/big.bin', { as: 'bytes' })).content.length, 9000);
  await recoverBlobs({ store, blobs });
  assert.equal((await blobs.listCommitted()).length, 1);
  // No room for the old version: the save itself still works.
  full.when = (name, key) => key.startsWith('history:');
  await fs.writeFile('/Work/plan.md', 'third');
  assert.equal((await fs.readFile('/Work/plan.md')).content, 'third');
  assert.equal((await history.list('/Work/plan.md')).length, 1);
});

/* ------------------------------- Versions ------------------------------- */

describe('versions', () => {
  test('are listed and restored without losing the current text or a newer edit', async () => {
    const { fs, history } = await desktop();
    const [version] = await history.list('/Work/plan.md');
    const seen = await fs.stat('/Work/plan.md');
    await fs.writeFile('/Work/plan.md', 'someone else');
    await assert.rejects(history.restore('/Work/plan.md', version.id, { expectedRev: seen.rev }), { code: 'ECONFLICT' });
    await history.restore('/Work/plan.md', version.id);
    assert.equal((await fs.readFile('/Work/plan.md')).content, 'first');
    const texts = await Promise.all((await history.list('/Work/plan.md')).map(async ({ id }) => (await history.read('/Work/plan.md', id)).text));
    assert.deepEqual(texts, ['someone else', 'second', 'first']);
    await assert.rejects(history.read('/Work/plan.md', 'nope'), { code: 'not_found' });
  });

  test('stay within their limits, and autosave does not use them up', async () => {
    let clock = 1_000_000;
    const [store, blobs] = [memory(), createMemoryBlobStore()];
    const history = createRevisions({ store, blobs, now: () => clock, limits: { perFile: 4, perFileBytes: 1000, totalBytes: 700, maxAgeMs: 1e6, minGapMs: 60_000 } });
    const fs = createFs(store, { blobs, now: () => clock, history: history.hooks });
    history.attach(fs);
    for (let i = 0; i < 600; i++) { await fs.writeFile('/a.md', `text ${i}`); clock += 1000; }
    const list = await history.list('/a.md');
    assert.equal(list.length, 4);
    assert.ok(list[0].savedAt - list[1].savedAt >= 60_000);
    // Restoring always keeps what it replaces, even moments after another version.
    await fs.writeFile('/a.md', 'just typed');
    await history.restore('/a.md', (await history.list('/a.md')).at(-1).id);
    const [newest] = await history.list('/a.md');
    assert.equal((await history.read('/a.md', newest.id)).text, 'just typed');

    for (let i = 0; i < 6; i++) { await fs.writeFile('/b.bin', new Uint8Array(300).fill(i), { blob: true }); clock += 61_000; }
    assert.equal((await history.list('/b.bin')).length, 3);
    assert.equal((await blobs.listCommitted()).length, 4, 'dropped versions free their blobs');
    const result = await history.prune();
    assert.ok(result.bytes <= 700);
    assert.equal((await recoverBlobs({ store, blobs })).orphansRemoved, 0);
    assert.deepEqual((await fs.readFile('/b.bin', { as: 'bytes' })).content, new Uint8Array(300).fill(5));
    assert.equal((await store.keys('kv', 'history:data:')).length, (await history.list('/a.md')).length + (await history.list('/b.bin')).length);
  });

  test('follow a renamed folder, and end when Trash is emptied', async () => {
    const { store, fs, history, blobs } = await desktop();
    await fs.writeFile('/Work/big.bin', new Uint8Array(10), { blob: true });
    await fs.move('/Work', '/Renamed');
    assert.equal((await history.list('/Work/plan.md')).length, 0);
    const [version] = await history.list('/Renamed/plan.md');
    assert.equal((await history.read('/Renamed/plan.md', version.id)).text, 'first');
    // Replacing a file by moving another one onto it keeps the replaced one.
    await fs.writeFile('/Renamed/new.md', 'moved here');
    await fs.move('/Renamed/new.md', '/Renamed/plan.md', { overwrite: true });
    assert.equal((await history.read('/Renamed/plan.md', (await history.list('/Renamed/plan.md'))[0].id)).text, 'second');
    await fs.remove('/Renamed');
    await fs.emptyTrash();
    assert.deepEqual(await store.keys('kv', 'history:'), []);
    assert.deepEqual(await blobs.listCommitted(), []);
  });
});

/* ------------------------------- Trouble ------------------------------- */

test('a folder that goes away is reported as missing, not as empty, and works again after reconnecting', async () => {
  const gone = () => Object.assign(new Error('gone'), { name: 'NotFoundError' });
  const root = new FakeDir('Studio');
  const { get } = root;
  const entries = root.entries.bind(root);
  root.unplugged = false;
  root.get = function guarded(...args) { if (root.unplugged) throw gone(); return get.apply(root, args); };
  root.entries = async function* list() { if (root.unplugged) throw gone(); yield* entries(); };
  const store = memory();
  await store.set('settings', 'disk-folder', root);
  const changes = [];
  const disk = createDiskFolder({ store, base: createFs(store), win: { showDirectoryPicker() {} }, onChange: (status) => changes.push(status) });
  assert.equal((await disk.load()).state, 'on');
  await disk.fs.writeFile('/apps/notes/a.md', 'on disk');
  assert.equal(await disk.fs.stat('/apps/notes/none.md'), null, 'a missing file is still just missing');

  root.unplugged = true;
  assert.equal(await checkFolder(root), 'detached');
  await assert.rejects(disk.fs.stat('/apps/notes/a.md'), (err) => err.code === 'ELOCKED' && describeStorageError(err).code === 'detached');
  await assert.rejects(disk.fs.writeFile('/apps/notes/b.md', 'x'), { code: 'ELOCKED' });
  assert.deepEqual(disk.status(), { state: 'locked', name: 'Studio', reason: 'missing' });
  assert.equal(changes.at(-1).reason, 'missing');
  assert.equal((await disk.connect()).state, 'locked');
  assert.equal(await store.get('files', 'fs:/apps/notes/b.md'), undefined, 'nothing went to browser storage instead');

  root.unplugged = false;
  assert.equal((await disk.connect()).state, 'on');
  assert.equal((await disk.fs.readFile('/apps/notes/a.md')).content, 'on disk');

  root.permission = 'prompt';
  await disk.load();
  assert.equal(disk.status().reason, 'permission');
  assert.equal(await checkFolder(root), 'permission');
});

test('cleared storage is noticed, and problems say what to do', async () => {
  const items = new Map();
  const local = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
  const store = memory();
  assert.deepEqual(await checkEviction({ store, local }), { evicted: false });
  assert.deepEqual(await checkEviction({ store, local }), { evicted: false });
  assert.deepEqual(await checkEviction({ store: memory(), local }), { evicted: true });
  assert.deepEqual(await checkEviction({ store: memory(), local: null }), { evicted: false });
  for (const [err, code] of [[quotaError(), 'quota'], [{ code: 'ENOSPC' }, 'quota'], [{ name: 'NotAllowedError' }, 'permission'], [{ name: 'InvalidStateError' }, 'unavailable'], [new Error('?'), 'unknown']]) {
    const problem = describeStorageError(err);
    assert.equal(problem.code, code);
    assert.ok(problem.title && problem.message && problem.steps.length);
  }
});
