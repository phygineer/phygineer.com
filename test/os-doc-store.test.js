import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_V2,
  collectBackupStream,
  exportBackup,
  exportBackupStream,
  importBackup,
  importBackupStream,
  parseBackup,
} from '../public/os/backup.js';
import { createDocStore, DocStoreError } from '../public/os/doc-store.js';
import { createDiskFolder } from '../public/os/disk-fs.js';
import { createFs, FsError } from '../public/os/fs.js';
import { BLOB_ENCODING, FILES, FILE_SIZE_MAX } from '../public/os/keys.js';
import { createMemoryBlobStore, recoverBlobs } from '../public/os/opfs-blobs.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { FakeDir } from './helpers-disk.js';

function makeClock() {
  let t = 1000;
  return () => (t += 1);
}

function fingerprint(bytes) {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function fillPattern(size) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = i & 255;
  return bytes;
}

function makeStack({ blobs = createMemoryBlobStore(), maxFileSize = FILE_SIZE_MAX } = {}) {
  const store = createStore(createMemoryBackend());
  let n = 0;
  const fs = createFs(store, { now: makeClock(), blobs, maxFileSize, makeId: () => `id-${++n}` });
  const docs = createDocStore(fs, { blobs, store });
  return { store, fs, docs, blobs };
}

const V1_FIXTURE = {
  format: BACKUP_FORMAT,
  version: 1,
  exportedAt: '2026-01-02T00:00:00.000Z',
  stores: {
    desktop: {},
    settings: {},
    kv: { 'kv:notes:draft': 'unsaved' },
    files: {
      'fs:/notes': {
        path: '/notes',
        name: 'notes',
        parent: '/',
        type: 'folder',
        mime: 'inode/directory',
        size: 0,
        encoding: null,
        content: null,
        createdAt: 1,
        updatedAt: 1,
      },
      'fs:/notes/hello.md': {
        path: '/notes/hello.md',
        name: 'hello.md',
        parent: '/notes',
        type: 'file',
        mime: 'text/markdown',
        size: 12,
        encoding: 'utf8',
        content: 'legacy notes',
        createdAt: 1,
        updatedAt: 1,
      },
    },
  },
};

test('doc-store: v1 backup and existing saves load without a rev field', async () => {
  const { store, fs, docs } = makeStack({ blobs: null });
  const result = await importBackup(store, V1_FIXTURE, { confirmed: true });
  assert.equal(result.imported, true);
  const parsed = parseBackup(V1_FIXTURE);
  assert.equal(parsed.format, BACKUP_FORMAT);
  assert.equal((await fs.readFile('/notes/hello.md')).content, 'legacy notes');
  const meta = await docs.stat('/notes/hello.md');
  assert.equal(meta.path, '/notes/hello.md');
  assert.equal(meta.mime, 'text/markdown');
  assert.equal(meta.size, 12);
  assert.equal(typeof meta.rev, 'string');
  assert.match(meta.rev, /^idb:/);
  assert.equal(await store.appGet('notes', 'draft'), 'unsaved');
});

test('doc-store: stale revisions reject and conflict carries current meta', async () => {
  const { docs } = makeStack({ blobs: null });
  const created = await docs.write('/brief.md', 'one', { expectedRev: null, mime: 'text/markdown' });
  assert.equal(created.rev.startsWith('r:'), true);
  await assert.rejects(
    () => docs.write('/brief.md', 'nope', { expectedRev: null }),
    (err) => err instanceof DocStoreError && err.code === 'conflict' && err.current.rev === created.rev,
  );
  await assert.rejects(
    () => docs.write('/brief.md', 'stale', { expectedRev: 'r:other' }),
    (err) => err instanceof DocStoreError && err.code === 'conflict' && err.current.size === 3,
  );
  const updated = await docs.write('/brief.md', 'two', { expectedRev: created.rev });
  assert.notEqual(updated.rev, created.rev);
  const { bytes, meta } = await docs.read('/brief.md');
  assert.equal(new TextDecoder().decode(bytes), 'two');
  assert.equal(meta.rev, updated.rev);
});

test('doc-store: range read, events after commit, and unsubscribe', async () => {
  const { docs, fs } = makeStack({ blobs: null });
  const events = [];
  const stop = docs.subscribe((event) => events.push(event));
  await docs.write('/data.txt', 'abcdef');
  const slice = await docs.read('/data.txt', { start: 2, end: 5 });
  assert.equal(new TextDecoder().decode(slice.bytes), 'cde');
  await fs.move('/data.txt', '/renamed.txt');
  await fs.remove('/renamed.txt');
  stop();
  await docs.write('/other.txt', 'x');
  assert.deepEqual(
    events.map((e) => e.type),
    ['create', 'move', 'trash'],
  );
  assert.equal(events[1].fromPath, '/data.txt');
  assert.equal(events[1].path, '/renamed.txt');
});

test('fs: interrupted blob write keeps the previous readable revision', async () => {
  const blobs = createMemoryBlobStore();
  const backend = createMemoryBackend();
  const base = createStore(backend);
  let crash = false;
  const store = {
    get: (...args) => base.get(...args),
    delete: (...args) => base.delete(...args),
    keys: (...args) => base.keys(...args),
    set: async (name, key, value) => {
      if (crash && name === FILES && key === 'fs:/big.bin') throw new Error('simulated crash');
      return base.set(name, key, value);
    },
  };
  const fs = createFs(store, { blobs, maxFileSize: 4, now: makeClock(), makeId: () => 'n' });
  const first = await fs.writeFile('/big.bin', new Uint8Array([1, 2, 3, 4, 5]), { blob: true });
  assert.equal(first.encoding, BLOB_ENCODING);
  crash = true;
  await assert.rejects(() => fs.writeFile('/big.bin', new Uint8Array([9, 9, 9, 9, 9]), { blob: true }));
  crash = false;
  const still = await fs.readFile('/big.bin', { as: 'bytes' });
  assert.deepEqual([...still.content], [1, 2, 3, 4, 5]);
  assert.equal(still.rev, first.rev);
  await blobs.stage(new Uint8Array([7, 7, 7]), { id: 'orphan' });
  await blobs.commit('orphan');
  const recovered = await recoverBlobs({ store: base, blobs });
  assert.equal(recovered.orphansRemoved >= 1, true);
  assert.equal(blobs._committed.has('orphan'), false);
  assert.deepEqual([...(await fs.readFile('/big.bin', { as: 'bytes' })).content], [1, 2, 3, 4, 5]);
});

test('doc-store: mount loss is unavailable and does not fall back to browser storage', async () => {
  const store = createStore(createMemoryBackend());
  const base = createFs(store);
  const root = new FakeDir('Work');
  let saved = null;
  const handles = {
    get: async () => saved,
    set: async (_s, _k, v) => {
      saved = v;
    },
    delete: async () => {
      saved = null;
    },
  };
  const win = { showDirectoryPicker: async () => root };
  const disk = createDiskFolder({ store: handles, base, win });
  await disk.connect();
  const docsOn = createDocStore(disk.fs);
  await docsOn.write('/apps/notes/trip.md', 'pack');
  root.permission = 'prompt';
  const locked = createDiskFolder({ store: handles, base, win });
  assert.equal((await locked.load()).state, 'locked');
  const docs = createDocStore(locked.fs);
  await assert.rejects(
    () => docs.read('/apps/notes/trip.md'),
    (err) => err instanceof DocStoreError && err.code === 'unavailable',
  );
  await assert.rejects(
    () => docs.write('/apps/notes/trip.md', 'changed'),
    (err) => err.code === 'unavailable',
  );
  assert.equal((await disk.fs.readFile('/apps/notes/trip.md')).content, 'pack');
});

test('disk: stale lastModified+size revision rejects', async () => {
  const root = new FakeDir('Work');
  const disk = createDiskFolder({
    store: {
      get: async () => root,
      set: async () => {},
      delete: async () => {},
    },
    base: createFs(createStore(createMemoryBackend())),
    win: { showDirectoryPicker: async () => root },
  });
  await disk.connect();
  const meta = await disk.fs.writeFile('/apps/notes/a.md', 'one');
  await assert.rejects(
    () => disk.fs.writeFile('/apps/notes/a.md', 'two', { expectedRev: 'disk:0:0' }),
    (err) => err instanceof FsError && err.code === 'ECONFLICT' && err.current.rev === meta.rev,
  );
  const next = await disk.fs.writeFile('/apps/notes/a.md', 'two', { expectedRev: meta.rev });
  assert.notEqual(next.rev, meta.rev);
});

test('streaming backup: 100 MiB OPFS file restores byte-for-byte', async () => {
  const size = 100 * 1024 * 1024;
  const payload = fillPattern(size);
  const expected = fingerprint(payload);
  const src = makeStack({ blobs: createMemoryBlobStore() });
  await src.docs.write('/media/clip.bin', payload, { mime: 'application/octet-stream' });
  const stat = await src.docs.stat('/media/clip.bin');
  assert.equal(stat.size, size);
  assert.equal((await src.fs.stat('/media/clip.bin')).encoding, BLOB_ENCODING);

  const packed = await collectBackupStream(exportBackupStream(src.store, { blobs: src.blobs, now: () => Date.UTC(2026, 0, 2) }));
  assert.equal(new TextDecoder().decode(packed.subarray(0, 6)), 'PHYB2\n');

  const dstBlobs = createMemoryBlobStore();
  const dstStore = createStore(createMemoryBackend());
  const imported = await importBackupStream(dstStore, packed, { confirmed: true, blobs: dstBlobs });
  assert.equal(imported.imported, true);
  const dstFs = createFs(dstStore, { blobs: dstBlobs });
  const dstDocs = createDocStore(dstFs, { blobs: dstBlobs, store: dstStore });
  const restored = await dstDocs.read('/media/clip.bin');
  assert.equal(restored.bytes.byteLength, size);
  assert.equal(fingerprint(restored.bytes), expected);
  assert.equal(restored.bytes[0], 0);
  assert.equal(restored.bytes[size - 1], (size - 1) & 255);
});

test('streaming backup: v1 JSON still imports through the stream helper', async () => {
  const { store, docs } = makeStack({ blobs: null });
  const imported = await importBackupStream(store, JSON.stringify(V1_FIXTURE), { confirmed: true });
  assert.equal(imported.imported, true);
  assert.equal(new TextDecoder().decode((await docs.read('/notes/hello.md')).bytes), 'legacy notes');
});

test('exportBackup stays on phygineer-backup@1 for inline files', async () => {
  const { store, fs } = makeStack({ blobs: null });
  await fs.writeFile('/notes/hello.txt', 'Hello Web OS!');
  const backup = await exportBackup(store, { now: () => Date.UTC(2026, 11, 19) });
  assert.equal(backup.format, BACKUP_FORMAT);
  assert.notEqual(backup.format, BACKUP_FORMAT_V2);
  const json = JSON.stringify(backup);
  const roundTrip = createStore(createMemoryBackend());
  await importBackup(roundTrip, json, { confirmed: true });
  assert.equal((await createFs(roundTrip).readFile('/notes/hello.txt')).content, 'Hello Web OS!');
});

test('doc-store: invalid paths and missing files use frozen error codes', async () => {
  const { docs } = makeStack({ blobs: null });
  await assert.rejects(() => docs.stat('../x'), (err) => err.code === 'invalid_args');
  await assert.rejects(() => docs.stat('/missing.txt'), (err) => err.code === 'not_found');
  await assert.rejects(() => docs.read('/missing.txt'), (err) => err.code === 'not_found');
  await assert.rejects(() => docs.write('/too.bin', new Uint8Array(FILE_SIZE_MAX + 1)), (err) => err.code === 'too_large');
});

test('two filesystem instances cannot commit the same expected revision', async () => {
  const store = createStore(createMemoryBackend());
  const first = createFs(store);
  const second = createFs(store);
  const initial = await first.writeFile('/shared.md', 'initial');
  const results = await Promise.allSettled([
    first.writeFile('/shared.md', 'first', { expectedRev: initial.rev }),
    second.writeFile('/shared.md', 'second', { expectedRev: initial.rev }),
  ]);
  const winner = results.find((result) => result.status === 'fulfilled');
  const loser = results.find((result) => result.status === 'rejected');
  assert.ok(winner);
  assert.equal(loser?.reason.code, 'ECONFLICT');
  assert.equal((await first.stat('/shared.md')).rev, winner.value.rev);
});

test('blob recovery waits for a concurrent file write to publish metadata', async () => {
  const store = createStore(createMemoryBackend());
  const blobs = createMemoryBlobStore();
  const commit = blobs.commit.bind(blobs);
  let release;
  const paused = new Promise((resolve) => { release = resolve; });
  let published;
  const committed = new Promise((resolve) => { published = resolve; });
  blobs.commit = async (id) => {
    await commit(id);
    published();
    await paused;
  };

  const fs = createFs(store, { blobs, maxFileSize: 2 });
  const write = fs.writeFile('/shared.bin', new Uint8Array([4, 5, 6]));
  await committed;
  const recovery = recoverBlobs({ store, blobs });
  release();
  await Promise.all([write, recovery]);
  assert.deepEqual((await fs.readFile('/shared.bin', { as: 'bytes' })).content, new Uint8Array([4, 5, 6]));
});
