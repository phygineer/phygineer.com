import { withStorageLock } from './storage-lock.js';
/*
 * Staged OPFS (or in-memory) blob storage for large files.
 * Blob bytes become the live revision only after commit; metadata is stored separately.
 * Safe to import in Node: no OPFS access at import time.
 */
import { BLOB_ENCODING, BLOB_MIGRATION_KEY, FILES, SETTINGS } from './keys.js';

export const OPFS_ROOT_NAME = 'phygineer-blobs';
export const OPFS_BLOBS_DIR = 'blobs';
export const OPFS_STAGING_DIR = 'staging';

function randomId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function asBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  throw new TypeError('Blob payload must be a Uint8Array or ArrayBuffer');
}

function sliceBytes(bytes, start, end) {
  const length = bytes.byteLength;
  const from = start === undefined || start === null ? 0 : start;
  const to = end === undefined || end === null ? length : end;
  return bytes.subarray(from, to);
}

/**
 * In-memory blob store used in tests and when OPFS is unavailable.
 * Same stage/commit/read/cleanup contract as the OPFS adapter.
 */
export function createMemoryBlobStore({ makeId = randomId } = {}) {
  const committed = new Map();
  const staging = new Map();

  return {
    kind: 'memory',
    async stage(data, { id } = {}) {
      const blobId = id || makeId();
      staging.set(blobId, asBytes(data).slice());
      return blobId;
    },
    async commit(blobId) {
      const payload = staging.get(blobId);
      if (!payload) {
        throw new Error(`No staged blob ${blobId}`);
      }
      committed.set(blobId, payload);
      staging.delete(blobId);
      return blobId;
    },
    async abortStage(blobId) {
      staging.delete(blobId);
    },
    async read(blobId, { start, end } = {}) {
      const payload = committed.get(blobId);
      if (!payload) {
        throw Object.assign(new Error(`Blob not found: ${blobId}`), { code: 'ENOENT' });
      }
      return sliceBytes(payload, start, end).slice();
    },
    async remove(blobId) {
      committed.delete(blobId);
      staging.delete(blobId);
    },
    async listCommitted() {
      return [...committed.keys()];
    },
    async listStaging() {
      return [...staging.keys()];
    },
    async cleanup({ keep = new Set() } = {}) {
      for (const id of [...staging.keys()]) staging.delete(id);
      for (const id of [...committed.keys()]) {
        if (!keep.has(id)) committed.delete(id);
      }
    },
    _committed: committed,
    _staging: staging,
  };
}

async function writeHandleBytes(dir, name, bytes) {
  const handle = await dir.getFileHandle(name, { create: true });
  let stream;
  try {
    stream = await handle.createWritable();
    await stream.write(bytes);
    await stream.close();
  } catch (err) {
    await stream?.abort?.().catch(() => {});
    throw err;
  }
}

async function readHandleBytes(dir, name, range) {
  const handle = await dir.getFileHandle(name);
  const file = await handle.getFile();
  const blob =
    range && (range.start !== undefined || range.end !== undefined)
      ? file.slice(range.start ?? 0, range.end ?? file.size)
      : file;
  return new Uint8Array(await blob.arrayBuffer());
}

async function listNames(dir) {
  const names = [];
  if (typeof dir.entries === 'function') {
    for await (const [name] of dir.entries()) names.push(name);
    return names;
  }
  if (typeof dir.keys === 'function') {
    for await (const name of dir.keys()) names.push(name);
  }
  return names;
}

/**
 * Bind a directory handle (OPFS or File System Access) as a staged blob store.
 */
export function createBlobStore(rootHandle, { makeId = randomId } = {}) {
  if (!rootHandle || typeof rootHandle.getDirectoryHandle !== 'function') {
    throw new TypeError('createBlobStore() requires a directory handle');
  }

  async function dirs() {
    const blobs = await rootHandle.getDirectoryHandle(OPFS_BLOBS_DIR, { create: true });
    const staging = await rootHandle.getDirectoryHandle(OPFS_STAGING_DIR, { create: true });
    return { blobs, staging };
  }

  return {
    kind: 'opfs',
    async stage(data, { id } = {}) {
      const blobId = id || makeId();
      const { staging } = await dirs();
      await writeHandleBytes(staging, blobId, asBytes(data));
      return blobId;
    },
    async commit(blobId) {
      const { blobs, staging } = await dirs();
      const bytes = await readHandleBytes(staging, blobId);
      await writeHandleBytes(blobs, blobId, bytes);
      await staging.removeEntry(blobId).catch(() => {});
      return blobId;
    },
    async abortStage(blobId) {
      const { staging } = await dirs();
      await staging.removeEntry(blobId).catch(() => {});
    },
    async read(blobId, range = {}) {
      const { blobs } = await dirs();
      return readHandleBytes(blobs, blobId, range);
    },
    async remove(blobId) {
      const { blobs, staging } = await dirs();
      await blobs.removeEntry(blobId).catch(() => {});
      await staging.removeEntry(blobId).catch(() => {});
    },
    async listCommitted() {
      const { blobs } = await dirs();
      return listNames(blobs);
    },
    async listStaging() {
      const { staging } = await dirs();
      return listNames(staging);
    },
    async cleanup({ keep = new Set() } = {}) {
      const { blobs, staging } = await dirs();
      for (const name of await listNames(staging)) {
        await staging.removeEntry(name).catch(() => {});
      }
      for (const name of await listNames(blobs)) {
        if (!keep.has(name)) await blobs.removeEntry(name).catch(() => {});
      }
    },
  };
}

export function isOpfsAvailable(nav = typeof navigator !== 'undefined' ? navigator : null) {
  return typeof nav?.storage?.getDirectory === 'function';
}

/**
 * Open the named OPFS subdirectory used for file blobs, or null when unsupported.
 */
export async function openOpfsBlobStore(options = {}) {
  if (!isOpfsAvailable()) return null;
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(OPFS_ROOT_NAME, { create: true });
  return createBlobStore(dir, options);
}

export async function listReferencedBlobIds(store) {
  const keep = new Set();
  if (!store || typeof store.keys !== 'function') return keep;
  const keys = await store.keys(FILES);
  for (const key of keys) {
    const entry = await store.get(FILES, key);
    if (entry && entry.encoding === BLOB_ENCODING && typeof entry.content === 'string' && entry.content) {
      keep.add(entry.content);
    }
  }
  return keep;
}

/**
 * Drop staged/orphaned blobs and roll back an interrupted inline-to-OPFS migration.
 * Live and trash entries that still point at a blob keep a readable revision.
 */
export function recoverBlobs(options) {
  return withStorageLock("files", () => recoverLocked(options));
}

async function recoverLocked({ store, blobs }) {
  if (!blobs) return { orphansRemoved: 0, stagingRemoved: 0, migration: null };

  const stagingBefore = typeof blobs.listStaging === 'function' ? await blobs.listStaging() : [];
  const committedBefore = typeof blobs.listCommitted === 'function' ? await blobs.listCommitted() : [];
  const keep = await listReferencedBlobIds(store);
  await blobs.cleanup({ keep });

  let migrationResult = null;
  if (store && typeof store.get === 'function') {
    const migration = await store.get(SETTINGS, BLOB_MIGRATION_KEY);
    if (migration && typeof migration === 'object' && migration.status && migration.status !== 'done') {
      if (migration.blobId && !keep.has(migration.blobId)) {
        await blobs.remove(migration.blobId);
      }
      if (store.delete) await store.delete(SETTINGS, BLOB_MIGRATION_KEY);
      migrationResult = { rolledBack: true, status: migration.status };
    }
  }

  return {
    orphansRemoved: committedBefore.filter((id) => !keep.has(id)).length,
    stagingRemoved: stagingBefore.length,
    migration: migrationResult,
  };
}
