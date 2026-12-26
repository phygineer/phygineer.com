/*
 * Earlier versions of files. createFs() hands over the entry a save is about to replace, inside the
 * lock on files, so no version is lost between tabs. A large file is not copied: its OPFS blob moves
 * from the file to the version. Pure module: no DOM or IndexedDB access at import time.
 *
 * Storage, in the kv store:
 *   history:meta:<path>  {path, versions: [{id, rev, size, mime, encoding, savedAt}]}, newest first
 *   history:data:<id>    {encoding, content, size}
 */
import { BLOB_ENCODING, KV } from './keys.js';
import { base64ToBytes, legacyFileRev, normalizePath } from './fs.js';
import { HISTORY_DATA_PREFIX } from './opfs-blobs.js';
import { withStorageLock } from './storage-lock.js';

export const HISTORY_META_PREFIX = 'history:meta:';

/** The newest version always stays, even when it is over the byte limits. */
export const HISTORY_LIMITS = Object.freeze({
  perFile: 30, // versions
  perFileBytes: 64 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024,
  maxAgeMs: 60 * 24 * 60 * 60 * 1000,
  // Autosave can write every second: within this time only the first replaced version is kept.
  minGapMs: 60 * 1000,
});

export class HistoryError extends Error {
  constructor(code, message, current = null) {
    super(message);
    this.name = 'HistoryError';
    this.code = code;
    if (current) this.current = current;
  }
}

const metaKey = (path) => HISTORY_META_PREFIX + path;
const dataKey = (id) => HISTORY_DATA_PREFIX + id;

/** Split versions (newest first) into the ones to keep and the ones over the limits. */
export function applyRetention(versions, limits, now) {
  const keep = [];
  const drop = [];
  let bytes = 0;
  for (const item of versions) {
    bytes += item.size;
    const fits = keep.length < limits.perFile && bytes <= limits.perFileBytes && now - item.savedAt <= limits.maxAgeMs;
    if (!keep.length || fits) keep.push(item);
    else drop.push(item);
  }
  return { keep, drop };
}

export function createRevisions({ store, blobs = null, now = () => Date.now(), makeId = () => crypto.randomUUID(), limits: custom = {} }) {
  const limits = { ...HISTORY_LIMITS, ...custom };
  let fs = null;

  const load = async (path) => (await store.get(KV, metaKey(path)))?.versions ?? [];

  async function drop(items) {
    if (!items.length) return;
    // Rows first: a blob without a row is an orphan that recovery removes; the reverse is a broken version.
    const rows = await Promise.all(items.map((item) => (item.encoding === BLOB_ENCODING ? store.get(KV, dataKey(item.id)) : null)));
    await store.batch(items.map((item) => ({ type: 'delete', store: KV, key: dataKey(item.id) })));
    for (const row of rows) if (row?.content) await blobs?.remove(row.content);
  }

  const saveMeta = (path, versions) => (versions.length
    ? { type: 'set', store: KV, key: metaKey(path), value: { path, versions } }
    : { type: 'delete', store: KV, key: metaKey(path) });

  /* ------------------ Called by createFs() while it holds the lock on files ------------------ */
  const hooks = {
    /**
     * Plan to keep the entry a save replaces. The caller commits `ops` in the same transaction as the
     * new entry, so a blob never belongs to both or to neither, then calls `after()`.
     * `tookBlob` means the version now owns the entry's blob. Null means nothing is kept.
     */
    async replaced(entry, { force = false } = {}) {
      if (entry?.type !== 'file') return null;
      const versions = await load(entry.path);
      const rev = entry.rev || legacyFileRev(entry);
      if (versions.some((item) => item.rev === rev)) return null;
      const at = now();
      if (!force && versions.length && at - versions[0].savedAt < limits.minGapMs) return null;
      const version = {
        id: makeId(), rev, size: Number(entry.size) || 0, mime: entry.mime, encoding: entry.encoding || 'utf8',
        savedAt: at, changedAt: entry.updatedAt ?? null,
      };
      const { keep, drop: old } = applyRetention([version, ...versions], limits, at);
      return {
        ops: [
          { type: 'set', store: KV, key: dataKey(version.id), value: { encoding: version.encoding, content: entry.content, size: version.size } },
          saveMeta(entry.path, keep),
        ],
        tookBlob: version.encoding === BLOB_ENCODING,
        after: () => drop(old),
      };
    },
    /** Versions follow a file or folder that moved. */
    async moved(from, to) {
      try {
        const ops = [];
        const keys = [metaKey(from), ...(await store.keys(KV, `${metaKey(from)}/`))];
        for (const key of keys) {
          const record = await store.get(KV, key);
          if (!record) continue;
          const path = to + record.path.slice(from.length);
          const existing = await load(path);
          const merged = applyRetention([...record.versions, ...existing].sort((a, b) => b.savedAt - a.savedAt), limits, now());
          ops.push(saveMeta(path, merged.keep), { type: 'delete', store: KV, key });
          for (const item of merged.drop) ops.push({ type: 'delete', store: KV, key: dataKey(item.id) });
        }
        if (ops.length) await store.batch(ops);
      } catch {
        /* The files moved; their earlier versions stay under the old name. */
      }
    },
    /** Emptying Trash is a permanent delete, so versions from before the delete go too. */
    async purged(items) {
      for (const { path, trashedAt } of items) {
        const versions = await load(path);
        const gone = versions.filter((item) => item.savedAt <= trashedAt);
        if (!gone.length) continue;
        await store.batch([saveMeta(path, versions.filter((item) => item.savedAt > trashedAt))]);
        await drop(gone);
      }
    },
  };

  /* ------------------------------------ For Documents and Files ------------------------------------ */

  /** Versions of a file, newest first: `{id, rev, size, mime, savedAt, changedAt}`. */
  async function list(path) {
    return (await load(normalizePath(path))).map(({ encoding, ...item }) => ({ ...item, large: encoding === BLOB_ENCODING }));
  }

  /** The contents of one version: `{bytes, mime, size, savedAt, rev}`. */
  async function read(path, id) {
    const norm = normalizePath(path);
    return withStorageLock('files', async () => {
      const version = (await load(norm)).find((item) => item.id === id);
      const row = version && (await store.get(KV, dataKey(id)));
      if (!row) throw new HistoryError('not_found', 'That version is no longer kept.');
      let bytes;
      if (row.encoding === BLOB_ENCODING) {
        if (!blobs) throw new HistoryError('unavailable', 'Large versions cannot be read in this browser.');
        bytes = await blobs.read(row.content).catch((err) => {
          throw err?.code === 'ENOENT' ? new HistoryError('not_found', 'The browser removed the contents of that version.') : err;
        });
      } else bytes = row.encoding === 'base64' ? base64ToBytes(row.content) : new TextEncoder().encode(row.content ?? '');
      return { bytes, mime: version.mime, size: version.size, savedAt: version.savedAt, rev: version.rev, text: row.encoding === 'utf8' ? row.content : null };
    });
  }

  /**
   * Put a version back as a normal save. Pass the revision the person was looking at as `expectedRev`,
   * so an edit made meanwhile is a conflict instead of being lost. The replaced contents become a version.
   */
  async function restore(path, id, { expectedRev } = {}) {
    if (!fs) throw new HistoryError('unavailable', 'Files are not available.');
    const version = await read(path, id);
    const current = await fs.stat(path);
    return fs.writeFile(path, version.text ?? version.bytes, {
      mime: version.mime, createParents: true, overwrite: true, keepVersion: true,
      expectedRev: expectedRev === undefined ? current?.rev ?? null : expectedRev,
    });
  }

  /** Bring all versions under the total limit, oldest first. Run it when the desktop is idle. */
  function prune() {
    return withStorageLock('files', async () => {
      const files = new Map();
      await store.scan(KV, HISTORY_META_PREFIX, (key, record) => { files.set(record.path, record.versions); });
      const all = [...files].flatMap(([path, versions]) => versions.map((item, index) => ({ path, item, newest: index === 0 })));
      let total = all.reduce((sum, { item }) => sum + item.size, 0);
      const removed = [];
      for (const entry of all.sort((a, b) => a.item.savedAt - b.item.savedAt)) {
        if (total <= limits.totalBytes) break;
        if (entry.newest && entry.item.size <= limits.perFileBytes) continue;
        removed.push(entry);
        total -= entry.item.size;
      }
      const gone = new Set(removed.map(({ item }) => item.id));
      const paths = new Set(removed.map(({ path }) => path));
      const ops = [...paths].map((path) => saveMeta(path, files.get(path).filter((item) => !gone.has(item.id))));
      if (ops.length) await store.batch(ops);
      await drop(removed.map(({ item }) => item));
      // Data rows left by a save that stopped between two steps.
      const known = new Set([...files.values()].flat().map((item) => item.id));
      const stray = (await store.keys(KV, HISTORY_DATA_PREFIX)).filter((key) => !known.has(key.slice(HISTORY_DATA_PREFIX.length)));
      await store.batch(stray.map((key) => ({ type: 'delete', store: KV, key })));
      return { removed: removed.length, bytes: total };
    });
  }

  return { hooks, attach(target) { fs = target; }, list, read, restore, prune };
}
