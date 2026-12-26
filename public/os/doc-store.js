/*
 * Document store: host-facing file API with opaque revisions and post-commit events.
 * Wraps the virtual FS (and optional disk/OPFS backends). Safe to import in Node tests.
 */
import { BLOB_ENCODING, FILE_BLOB_MAX, FILE_SIZE_MAX } from './keys.js';
import { FsError, guessMime, normalizePath } from './fs.js';
import { recoverBlobs } from './opfs-blobs.js';

const DOC_CODES = new Set(['invalid_args', 'not_found', 'conflict', 'too_large', 'unavailable']);

export class DocStoreError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'DocStoreError';
    this.code = DOC_CODES.has(code) ? code : 'unavailable';
    if (extra.current) this.current = extra.current;
    if (extra.path) this.path = extra.path;
    if (extra.expected !== undefined) this.expected = extra.expected;
    if (extra.actual !== undefined) this.actual = extra.actual;
  }
}

function mapCode(err) {
  const code = err?.code;
  if (code === 'EINVAL' || code === 'ENOTDIR' || code === 'EISDIR') return 'invalid_args';
  if (code === 'ENOENT') return 'not_found';
  if (code === 'ECONFLICT' || code === 'EEXIST') return 'conflict';
  if (code === 'EFBIG' || code === 'ENOSPC') return 'too_large';
  if (code === 'ELOCKED' || code === 'EACCES' || code === 'EIO' || code === 'EBUSY' || code === 'ENOTSUP') {
    return 'unavailable';
  }
  return 'unavailable';
}

function wrap(err) {
  if (err instanceof DocStoreError) return err;
  const extra = err?.current ? { current: toPublicMeta(err.current) } : {};
  if (err?.path) extra.path = err.path;
  if (err?.expected !== undefined) extra.expected = err.expected;
  if (err?.actual !== undefined) extra.actual = err.actual;
  const message =
    mapCode(err) === 'unavailable' && (err?.code === 'ELOCKED' || err?.code === 'EACCES')
      ? err.message || 'The disk folder is unavailable. Reconnect it to use these files.'
      : err?.message || 'Document store error';
  return new DocStoreError(mapCode(err), message, extra);
}

function toPublicMeta(meta) {
  if (!meta) return meta;
  return {
    path: meta.path,
    mime: meta.mime || (meta.type === 'folder' ? 'inode/directory' : 'application/octet-stream'),
    size: Number.isFinite(meta.size) ? meta.size : 0,
    rev: meta.rev ?? null,
  };
}

async function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof Blob !== 'undefined' && data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  if (typeof data === 'string') return new TextEncoder().encode(data);
  throw new DocStoreError('invalid_args', 'Write data must be bytes, a Blob, or a string');
}

/**
 * Frozen document API other lanes code against.
 *
 * stat(path) -> { path, mime, size, rev }
 * read(path, { start, end }?) -> { bytes: Uint8Array, meta }
 * write(path, data, { expectedRev, mime }?) -> meta
 *   omitted expectedRev is unconditional; null means the file must not exist;
 *   a string must match the current rev.
 * subscribe(listener) -> unsubscribe
 *   events { type: 'create'|'write'|'move'|'trash'|'restore', path, fromPath?, rev? }
 *   are emitted only after commit. rev is an opaque string.
 */
export function createDocStore(fs, options = {}) {
  if (!fs || typeof fs.stat !== 'function' || typeof fs.readFile !== 'function' || typeof fs.writeFile !== 'function') {
    throw new TypeError('createDocStore() requires an fs with stat/readFile/writeFile');
  }

  const blobs = options.blobs || null;
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : blobs ? FILE_BLOB_MAX : FILE_SIZE_MAX;
  const listeners = new Set();

  function emit(event) {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        /* ignore */
      }
    }
  }

  if (typeof fs.subscribe === 'function') {
    fs.subscribe((event) => emit(event));
  }

  async function stat(path) {
    let norm;
    try {
      norm = normalizePath(path);
    } catch (err) {
      throw wrap(err);
    }
    let meta;
    try {
      meta = await fs.stat(norm);
    } catch (err) {
      throw wrap(err);
    }
    if (!meta) {
      throw new DocStoreError('not_found', `File not found: ${norm}`);
    }
    if (meta.type === 'folder') {
      throw new DocStoreError('invalid_args', `Not a file: ${norm}`);
    }
    return toPublicMeta(meta);
  }

  async function read(path, range = {}) {
    let norm;
    try {
      norm = normalizePath(path);
    } catch (err) {
      throw wrap(err);
    }
    try {
      const record = await fs.readFile(norm, { as: 'blob' });
      const start = Math.min(range.start ?? 0, record.size);
      const end = Math.min(range.end ?? record.size, record.size);
      const bytes = new Uint8Array(await record.content.slice(start, end).arrayBuffer());
      const meta = toPublicMeta(record);
      const result = { bytes, meta };
      // Keep the original document API shape for clients that read the full file.
      return result;
    } catch (err) {
      throw wrap(err);
    }
  }

  async function write(path, data, { expectedRev, mime } = {}) {
    let norm;
    try {
      norm = normalizePath(path);
    } catch (err) {
      throw wrap(err);
    }
    let bytes;
    try {
      bytes = await toBytes(data);
    } catch (err) {
      throw wrap(err);
    }
    if (bytes.byteLength > maxBytes) {
      throw new DocStoreError('too_large', `File exceeds maximum size of ${maxBytes} bytes`);
    }
    const type =
      typeof mime === 'string' && mime.trim() ? mime.trim() : guessMime(norm);
    try {
      const payload = typeof data === 'string' && bytes.byteLength <= FILE_SIZE_MAX ? data : bytes;
      const meta = await fs.writeFile(norm, payload, {
        mime: type,
        createParents: true,
        overwrite: true,
        expectedRev,
        blob: Boolean(blobs) && (bytes.byteLength > FILE_SIZE_MAX || options.preferBlob),
      });
      return toPublicMeta(meta);
    } catch (err) {
      throw wrap(err);
    }
  }

  async function list(path, { cursor = null, limit = 50 } = {}) {
    const offset = Number(cursor ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new DocStoreError('invalid_args', 'Invalid file cursor');
    try {
      const items = await fs.list(path);
      return {
        path,
        items: items.slice(offset, offset + limit),
        nextCursor: offset + limit < items.length ? String(offset + limit) : null,
      };
    } catch (err) {
      throw wrap(err);
    }
  }

  async function* walk(root, { signal } = {}) {
    const dirs = [root];
    while (dirs.length) {
      signal?.throwIfAborted();
      for (const item of await fs.list(dirs.pop())) {
        yield item;
        if (item.type === 'folder') dirs.push(item.path);
      }
    }
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new DocStoreError('invalid_args', 'Listener must be a function');
    }
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  async function recover() {
    if (!blobs) return { orphansRemoved: 0, stagingRemoved: 0, migration: null };
    const store = options.store || null;
    return recoverBlobs({ store, blobs });
  }

  return {
    stat,
    read,
    write,
    list,
    walk,
    subscribe,
    recover,
    encoding: BLOB_ENCODING,
  };
}

export { wrap as wrapFsError };
