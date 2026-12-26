/*
 * Staged OPFS (or in-memory) blob storage for large files.
 * Blob bytes become the live revision only after commit; metadata is stored separately.
 * Safe to import in Node: no OPFS access at import time.
 */
import { BLOB_ENCODING, BLOB_MIGRATION_KEY, FILES, KV, SETTINGS } from './keys.js';
import { withStorageLock } from './storage-lock.js';

export const OPFS_ROOT_NAME = 'phygineer-blobs';
export const OPFS_BLOBS_DIR = 'blobs';
export const OPFS_STAGING_DIR = 'staging';
export const OPFS_EXPORTS_DIR = 'exports';
// Other places in browser storage that can point at a blob besides a file entry.
export const HISTORY_DATA_PREFIX = 'history:data:';
export const RESTORE_JOURNAL_KEY = 'restore:journal';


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

/** Bytes, or a Blob/File that is copied without reading it all into memory. */
async function asPayload(data) {
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data;
  return asBytes(data);
}

const missing = (blobId) => Object.assign(new Error(`Blob not found: ${blobId}`), { code: 'ENOENT' });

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
      const payload = await asPayload(data);
      staging.set(blobId, payload instanceof Uint8Array ? payload.slice() : new Uint8Array(await payload.arrayBuffer()));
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
        throw missing(blobId);
      }
      return sliceBytes(payload, start, end).slice();
    },
    /** The payload as a Blob. Read it before the lock on files is released: a later save can remove it. */
    async file(blobId) {
      const payload = committed.get(blobId);
      if (!payload) throw missing(blobId);
      return new Blob([payload]);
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
    // Take the space first. If it runs out during a write, Chrome may only report a broken data
    // pipe (AbortError). Here it is always a QuotaExceededError, and before any data is copied.
    await stream.truncate(bytes.size ?? bytes.byteLength);
    await stream.write(bytes);
    await stream.close();
  } catch (err) {
    await stream?.abort?.().catch(() => {});
    await dir.removeEntry(name).catch(() => {}); // Every blob has a new name, so this is only our own partial file.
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
      await writeHandleBytes(staging, blobId, await asPayload(data));
      return blobId;
    },
    async commit(blobId) {
      const { blobs, staging } = await dirs();
      const handle = await staging.getFileHandle(blobId);
      if (typeof handle.move === 'function') {
        try {
          await handle.move(blobs, blobId); // Atomic, and no second copy of a large file.
          return blobId;
        } catch {
          /* Some browsers have move() but not between folders. */
        }
      }
      await writeHandleBytes(blobs, blobId, await handle.getFile());
      await staging.removeEntry(blobId).catch(() => {});
      return blobId;
    },
    async abortStage(blobId) {
      const { staging } = await dirs();
      await staging.removeEntry(blobId).catch(() => {});
    },
    async read(blobId, range = {}) {
      const { blobs } = await dirs();
      return readHandleBytes(blobs, blobId, range).catch((err) => { throw err?.name === 'NotFoundError' ? missing(blobId) : err; });
    },
    async file(blobId) {
      const { blobs } = await dirs();
      const handle = await blobs.getFileHandle(blobId).catch((err) => { throw err?.name === 'NotFoundError' ? missing(blobId) : err; });
      return handle.getFile();
    },
    /** Stream chunks into a temporary file on disk and return it. Used for large downloads. */
    async writeExport(name, chunks) {
      const dir = await rootHandle.getDirectoryHandle(OPFS_EXPORTS_DIR, { create: true });
      const handle = await dir.getFileHandle(name, { create: true });
      const stream = await handle.createWritable();
      let size = 0;
      try {
        for await (const chunk of chunks) {
          size += chunk.size ?? chunk.byteLength;
          await stream.truncate(size); // Take the space first, as in writeHandleBytes.
          await stream.write(chunk);
        }
        await stream.close();
      } catch (err) {
        await stream.abort?.().catch(() => {});
        await dir.removeEntry(name).catch(() => {});
        throw err;
      }
      return handle.getFile();
    },
    /** Forget temporary exports, except ones young enough to still be downloading. */
    async clearExports({ olderThanMs = 0, now = Date.now() } = {}) {
      const dir = await rootHandle.getDirectoryHandle(OPFS_EXPORTS_DIR, { create: true });
      for (const name of await listNames(dir)) {
        const file = await dir.getFileHandle(name).then((handle) => handle.getFile()).catch(() => null);
        if (!file || now - file.lastModified >= olderThanMs) await dir.removeEntry(name).catch(() => {});
      }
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

/** Which blobs are in use, and by what: files, Trash, saved versions, or an unfinished restore. */
export async function listBlobReferences(store) {
  const references = new Map();
  if (!store || typeof store.keys !== 'function') return references;
  const note = (key, entry) => {
    if (entry && entry.encoding === BLOB_ENCODING && typeof entry.content === 'string' && entry.content) {
      references.set(entry.content, { key, path: entry.path ?? null, size: entry.size });
    }
  };
  const visit = async (name, prefix) => {
    if (typeof store.scan === 'function') return store.scan(name, prefix, note);
    for (const key of await store.keys(name, prefix)) note(key, await store.get(name, key));
    return undefined;
  };
  await visit(FILES, undefined);
  await visit(KV, HISTORY_DATA_PREFIX);
  const journal = await store.get(SETTINGS, RESTORE_JOURNAL_KEY);
  for (const id of journal?.blobIds ?? []) references.set(id, { key: RESTORE_JOURNAL_KEY, path: null });
  return references;
}

export async function listReferencedBlobIds(store) {
  return new Set((await listBlobReferences(store)).keys());
}

/**
 * Drop staged/orphaned blobs and roll back an interrupted inline-to-OPFS migration.
 * Live files, Trash, saved versions and unfinished restores keep their data. `damaged` lists
 * files whose data is gone, for example after the browser cleared part of its storage.
 */
export function recoverBlobs(options) {
  return withStorageLock("files", () => recoverLocked(options));
}

async function recoverLocked({ store, blobs }) {
  if (!blobs) return { orphansRemoved: 0, stagingRemoved: 0, migration: null, damaged: [] };

  const stagingBefore = typeof blobs.listStaging === 'function' ? await blobs.listStaging() : [];
  const committedBefore = typeof blobs.listCommitted === 'function' ? await blobs.listCommitted() : [];
  // If this throws, nothing is deleted: a list that could not be read is not an empty list.
  const references = await listBlobReferences(store);
  const keep = new Set(references.keys());
  if (stagingBefore.length || committedBefore.some((id) => !keep.has(id))) await blobs.cleanup({ keep });
  await blobs.clearExports?.({ olderThanMs: 60 * 60 * 1000 }).catch(() => {});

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

  const present = new Set(committedBefore);
  return {
    orphansRemoved: committedBefore.filter((id) => !keep.has(id)).length,
    stagingRemoved: stagingBefore.length,
    migration: migrationResult,
    damaged: [...references].filter(([id, ref]) => ref.path && !present.has(id)).map(([, ref]) => ref.path),
  };
}
