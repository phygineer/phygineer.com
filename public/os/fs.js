import { withStorageLock } from './storage-lock.js';
/*
 * Virtual file system for Phygineer Web OS, layered over the IndexedDB `files` store interface.
 * Pure module: no DOM or IndexedDB access at import time, safe to import in Node tests.
 *
 * Storage key layout (all under the `fs:` namespace):
 *   - Live entries:        fs:<normalizedPath>        (e.g. fs:/notes/hello.txt)
 *   - Trash index records: fs:trash:<id>              (lightweight metadata for Trash view)
 *   - Trashed entries:     fs:trash-item:<id>:<path>  (original entry payload)
 *
 * Deleting moves entries to Trash. emptyTrash() is the only permanent delete.
 */
import { BLOB_ENCODING, FILE_BLOB_MAX, FILE_SIZE_MAX, FILES, FS_PREFIX, isValidSlug } from './keys.js';

export const LIVE_PREFIX = `${FS_PREFIX}/`;
export const TRASH_PREFIX = `${FS_PREFIX}trash:`;
export const TRASH_ITEM_PREFIX = `${FS_PREFIX}trash-item:`;

const MAX_PATH_LENGTH = 512;
const MAX_SEGMENT_LENGTH = 120;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

const MIME_BY_EXT = Object.freeze({
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  physheet: 'application/vnd.phygineer.workbook+json',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  zip: 'application/zip',
});

const textEncoder = new TextEncoder();

export class FsError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'FsError';
    this.code = code;
    if (extra.current) this.current = extra.current;
    if (extra.path) this.path = extra.path;
    if (extra.expected !== undefined) this.expected = extra.expected;
    if (extra.actual !== undefined) this.actual = extra.actual;
  }
}

function liveKey(normalizedPath) {
  return `${FS_PREFIX}${normalizedPath}`;
}

function trashKey(id) {
  return `${TRASH_PREFIX}${id}`;
}

function trashItemKey(id, normalizedPath) {
  return `${TRASH_ITEM_PREFIX}${id}:${normalizedPath}`;
}

function trashItemPrefix(id) {
  return `${TRASH_ITEM_PREFIX}${id}:`;
}

function randomId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function assertValidSegment(segment) {
  if (!segment || segment === '.' || segment === '..') {
    throw new FsError('EINVAL', `Invalid name: ${String(segment)}`);
  }
  if (segment.length > MAX_SEGMENT_LENGTH) {
    throw new FsError('EINVAL', `Name is too long (max ${MAX_SEGMENT_LENGTH} characters)`);
  }
  if (segment.includes('/') || segment.includes('\\') || CONTROL_CHAR_RE.test(segment)) {
    throw new FsError('EINVAL', `Name contains invalid characters: ${segment}`);
  }
}

/**
 * Validate a single file or folder name (no slashes, traversal, or control characters).
 */
export function validateName(name) {
  if (typeof name !== 'string') {
    throw new FsError('EINVAL', 'Name must be a string');
  }
  const trimmed = name.trim();
  assertValidSegment(trimmed);
  return trimmed;
}

/**
 * Normalize and validate an absolute virtual FS path.
 * Always starts with "/", strips duplicate/trailing slashes and "." segments,
 * and rejects traversal (".."), backslashes, and control characters.
 */
export function normalizePath(rawPath) {
  if (typeof rawPath !== 'string') {
    throw new FsError('EINVAL', 'Path must be a string');
  }
  if (rawPath.length === 0) {
    throw new FsError('EINVAL', 'Path cannot be empty');
  }
  if (CONTROL_CHAR_RE.test(rawPath)) {
    throw new FsError('EINVAL', 'Path contains invalid control characters');
  }
  if (rawPath.includes('\\')) {
    throw new FsError('EINVAL', 'Backslashes are not allowed in paths');
  }
  if (!rawPath.startsWith('/')) {
    throw new FsError('EINVAL', 'Path must start with "/"');
  }

  const rawSegments = rawPath.split('/');
  const segments = [];
  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      throw new FsError('EINVAL', 'Parent directory traversal ("..") is not allowed');
    }
    assertValidSegment(seg);
    segments.push(seg);
  }

  const normalized = segments.length === 0 ? '/' : `/${segments.join('/')}`;
  if (normalized.length > MAX_PATH_LENGTH) {
    throw new FsError('EINVAL', `Path is too long (max ${MAX_PATH_LENGTH} characters)`);
  }
  return normalized;
}

/**
 * Return the parent folder path for a normalized path ("/" for root's children, null for "/").
 */
export function parentPath(rawPath) {
  const norm = normalizePath(rawPath);
  if (norm === '/') return null;
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '/' : norm.slice(0, idx);
}

/**
 * Return the final segment of a normalized path ("/" for root).
 */
export function baseName(rawPath) {
  const norm = normalizePath(rawPath);
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  return norm.slice(idx + 1);
}

/**
 * Join a base path with one or more relative segments, rejecting traversal.
 */
export function joinPath(base, ...parts) {
  const start = normalizePath(base);
  const segs = start === '/' ? [] : start.slice(1).split('/');
  for (const part of parts) {
    if (typeof part !== 'string') {
      throw new FsError('EINVAL', 'Path segment must be a string');
    }
    if (CONTROL_CHAR_RE.test(part) || part.includes('\\')) {
      throw new FsError('EINVAL', 'Path contains invalid characters');
    }
    for (const seg of part.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        throw new FsError('EINVAL', 'Parent directory traversal ("..") is not allowed');
      }
      assertValidSegment(seg);
      segs.push(seg);
    }
  }
  const joined = segs.length === 0 ? '/' : `/${segs.join('/')}`;
  if (joined.length > MAX_PATH_LENGTH) {
    throw new FsError('EINVAL', `Path is too long (max ${MAX_PATH_LENGTH} characters)`);
  }
  return joined;
}

/**
 * Return true if candidatePath equals rootPath or lies inside it.
 */
export function isWithinPath(candidatePath, rootPath) {
  const candidate = normalizePath(candidatePath);
  const root = normalizePath(rootPath);
  if (root === '/') return true;
  return candidate === root || candidate.startsWith(`${root}/`);
}

/**
 * Return the virtual folder root reserved for an app slug.
 */
export function appRootPath(slug) {
  if (!isValidSlug(slug)) {
    throw new FsError('EACCES', `Invalid app slug: ${String(slug)}`);
  }
  return `/apps/${slug}`;
}

/**
 * Create a per-window grant table tracking files explicitly opened from Files into an app.
 */
export function createAppFileGrants() {
  const grants = new Map();

  return {
    grant(rawPath, { read = true, write = false } = {}) {
      const norm = normalizePath(rawPath);
      if (norm === '/') {
        throw new FsError('EACCES', 'Cannot grant root directory');
      }
      const existing = grants.get(norm) || { read: false, write: false };
      grants.set(norm, {
        read: Boolean(existing.read || read),
        write: Boolean(existing.write || write),
      });
      return norm;
    },
    revoke(rawPath) {
      try {
        return grants.delete(normalizePath(rawPath));
      } catch {
        return false;
      }
    },
    hasRead(rawPath) {
      try {
        return Boolean(grants.get(normalizePath(rawPath))?.read);
      } catch {
        return false;
      }
    },
    hasWrite(rawPath) {
      try {
        return Boolean(grants.get(normalizePath(rawPath))?.write);
      } catch {
        return false;
      }
    },
    list() {
      return [...grants.entries()].map(([path, perms]) => ({ path, ...perms }));
    },
    clear() {
      grants.clear();
    },
  };
}

/**
 * Resolve and authorize a path requested by an app sandbox.
 * Apps may only access their own /apps/<slug> folder unless a specific file was granted.
 */
export function resolveAppAccess(slug, rawPath, grants = null, { operation = 'read' } = {}) {
  const root = appRootPath(slug);

  let target;
  if (rawPath === undefined || rawPath === null || rawPath === '' || rawPath === '.' || rawPath === './' || rawPath === '/') {
    target = root;
  } else {
    if (typeof rawPath !== 'string') {
      throw new FsError('EINVAL', 'Path must be a string');
    }
    if (CONTROL_CHAR_RE.test(rawPath) || rawPath.includes('\\')) {
      throw new FsError('EINVAL', 'Path contains invalid characters');
    }
    if (rawPath.startsWith('/')) {
      target = normalizePath(rawPath);
    } else {
      target = joinPath(root, rawPath);
    }
  }

  const inOwnFolder = isWithinPath(target, root);
  const isOwnRoot = target === root;

  if (operation === 'list') {
    if (!inOwnFolder) {
      throw new FsError('EACCES', 'Apps can only list inside their own folder');
    }
    return { path: target, root, ownFolder: true, viaGrant: false };
  }

  if (operation === 'delete') {
    if (!inOwnFolder || isOwnRoot) {
      throw new FsError('EACCES', 'Apps can only delete items inside their own folder');
    }
    return { path: target, root, ownFolder: true, viaGrant: false };
  }

  if (operation === 'write') {
    if (inOwnFolder) {
      if (isOwnRoot) {
        throw new FsError('EACCES', 'Cannot overwrite app root folder');
      }
      return { path: target, root, ownFolder: true, viaGrant: false };
    }
    if (grants && typeof grants.hasWrite === 'function' && grants.hasWrite(target)) {
      return { path: target, root, ownFolder: false, viaGrant: true };
    }
    throw new FsError('EACCES', 'Write access denied outside app folder');
  }

  // operation === 'read'
  if (inOwnFolder) {
    return { path: target, root, ownFolder: true, viaGrant: false };
  }
  if (grants && typeof grants.hasRead === 'function' && grants.hasRead(target)) {
    return { path: target, root, ownFolder: false, viaGrant: true };
  }
  throw new FsError('EACCES', 'Read access denied outside app folder');
}

/**
 * Infer a MIME type from a file name extension.
 */
export function guessMime(nameOrPath) {
  if (typeof nameOrPath !== 'string') return 'application/octet-stream';
  const dot = nameOrPath.lastIndexOf('.');
  if (dot === -1 || dot === nameOrPath.length - 1) return 'application/octet-stream';
  const ext = nameOrPath.slice(dot + 1).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

/**
 * Encode a Uint8Array / ArrayBuffer into base64 (safe in both Node and browsers).
 */
export function bytesToBase64(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Decode a base64 string into a Uint8Array.
 */
export function base64ToBytes(base64) {
  const binary = atob(String(base64 ?? ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function estimateBase64Size(base64) {
  const clean = base64.replace(/\s+/g, '');
  if (!clean) return 0;
  let padding = 0;
  if (clean.endsWith('==')) padding = 2;
  else if (clean.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

export function legacyFileRev(entry) {
  return `idb:${Number(entry?.updatedAt) || 0}:${Number(entry?.size) || 0}`;
}

function toMeta(entry) {
  const encoding = entry.type === 'file' ? entry.encoding || 'utf8' : null;
  return {
    path: entry.path,
    name: entry.name,
    parent: entry.parent,
    type: entry.type,
    mime: entry.mime || (entry.type === 'folder' ? 'inode/directory' : 'application/octet-stream'),
    size: Number.isFinite(entry.size) ? entry.size : 0,
    encoding,
    rev: entry.type === 'file' ? entry.rev || legacyFileRev(entry) : null,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function sortEntries(entries) {
  return [...entries].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  });
}

function makeRootMeta(now = 0) {
  return {
    path: '/',
    name: '/',
    parent: null,
    type: 'folder',
    mime: 'inode/directory',
    size: 0,
    encoding: null,
    createdAt: now,
    updatedAt: now,
  };
}

function splitNameExt(name) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { stem: name, ext: '' };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

function sliceRange(bytes, start, end) {
  const length = bytes.byteLength;
  const from = start === undefined || start === null ? 0 : start;
  const to = end === undefined || end === null ? length : end;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from > length || to > length || to < from) {
    throw new FsError('EINVAL', 'Invalid read range');
  }
  return bytes.subarray(from, to);
}

/**
 * Create the pure virtual file system bound to a Web OS storage object.
 * Optional `blobs` is a staged OPFS (or memory) backend for payloads above FILE_SIZE_MAX.
 * Optional `history` (see revisions.js) keeps the versions that saves replace.
 */
export function createFs(
  store,
  {
    now = () => Date.now(),
    makeId = randomId,
    maxFileSize = FILE_SIZE_MAX,
    maxBlobSize = FILE_BLOB_MAX,
    blobs = null,
    history = null,
  } = {},
) {
  if (!store || typeof store.get !== 'function' || typeof store.set !== 'function') {
    throw new TypeError('createFs() requires a store with get/set/delete/keys');
  }

  const listeners = new Set();
  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new FsError('EINVAL', 'Listener must be a function');
    }
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
  function emit(event) {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        /* Subscriber errors must not roll back a committed write. */
      }
    }
  }

  async function getRaw(norm) {
    return (await store.get(FILES, liveKey(norm))) || null;
  }

  async function ensureFolderRecursive(norm, timestamp) {
    if (norm === '/') return makeRootMeta(timestamp);
    const existing = await getRaw(norm);
    if (existing) {
      if (existing.type !== 'folder') {
        throw new FsError('EEXIST', `A file already exists at ${norm}`);
      }
      return existing;
    }
    const parent = parentPath(norm);
    if (parent && parent !== '/') {
      await ensureFolderRecursive(parent, timestamp);
    }
    const entry = {
      path: norm,
      name: baseName(norm),
      parent,
      type: 'folder',
      mime: 'inode/directory',
      size: 0,
      encoding: null,
      content: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await store.set(FILES, liveKey(norm), entry);
    return entry;
  }

  async function getAllLiveEntries() {
    const keys = await store.keys(FILES, LIVE_PREFIX);
    const entries = await Promise.all(keys.map((key) => store.get(FILES, key)));
    return entries.filter(Boolean);
  }

  async function stat(rawPath) {
    const norm = normalizePath(rawPath);
    if (norm === '/') return makeRootMeta();
    const entry = await getRaw(norm);
    if (!entry) return null;
    return toMeta(entry);
  }

  async function mkdir(rawPath, { recursive = true } = {}) {
    const norm = normalizePath(rawPath);
    if (norm === '/') return makeRootMeta();

    const timestamp = now();
    if (recursive) {
      return toMeta(await ensureFolderRecursive(norm, timestamp));
    }

    const existing = await getRaw(norm);
    if (existing) {
      throw new FsError('EEXIST', `${norm} already exists`);
    }
    const parent = parentPath(norm);
    if (parent && parent !== '/') {
      const parentEntry = await getRaw(parent);
      if (!parentEntry) {
        throw new FsError('ENOENT', `Parent folder does not exist: ${parent}`);
      }
      if (parentEntry.type !== 'folder') {
        throw new FsError('ENOTDIR', `Not a folder: ${parent}`);
      }
    }

    const entry = {
      path: norm,
      name: baseName(norm),
      parent,
      type: 'folder',
      mime: 'inode/directory',
      size: 0,
      encoding: null,
      content: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await store.set(FILES, liveKey(norm), entry);
    const meta = toMeta(entry);
    emit({ type: 'create', path: norm, rev: null });
    return meta;
  }

  async function list(rawPath = '/') {
    const norm = normalizePath(rawPath);
    if (norm !== '/') {
      const dir = await getRaw(norm);
      if (!dir) {
        throw new FsError('ENOENT', `Folder not found: ${norm}`);
      }
      if (dir.type !== 'folder') {
        throw new FsError('ENOTDIR', `Not a folder: ${norm}`);
      }
    }

    const prefix = norm === '/' ? LIVE_PREFIX : `${liveKey(norm)}/`;
    const keys = await store.keys(FILES, prefix);
    const childKeys = keys.filter((key) => {
      const rest = key.slice(prefix.length);
      return rest.length > 0 && !rest.includes('/');
    });
    const entries = await Promise.all(childKeys.map((key) => store.get(FILES, key)));
    return sortEntries(entries.filter(Boolean).map(toMeta));
  }

  async function bytesFromEntry(entry, range) {
    if (entry.encoding === BLOB_ENCODING) {
      if (!blobs) {
        throw new FsError('EIO', 'Binary storage is unavailable');
      }
      return blobs.read(entry.content, range);
    }
    const all =
      entry.encoding === 'base64'
        ? base64ToBytes(entry.content)
        : textEncoder.encode(entry.content ?? '');
    if (range && (range.start !== undefined || range.end !== undefined)) {
      return sliceRange(all, range.start, range.end);
    }
    return all;
  }

  /** Read a file. `as: 'blob'` returns the content as a Blob instead of text or base64. */
  async function readFile(rawPath, { as, start, end } = {}) {
    const norm = normalizePath(rawPath);
    if (norm === '/') {
      throw new FsError('EISDIR', 'Cannot read root folder as a file');
    }
    const entry = await getRaw(norm);
    if (!entry) {
      throw new FsError('ENOENT', `File not found: ${norm}`);
    }
    if (entry.type === 'folder') {
      throw new FsError('EISDIR', `Cannot read folder as a file: ${norm}`);
    }
    const ranged = start !== undefined || end !== undefined;
    if (as === 'blob' || as === 'bytes' || ranged) {
      const bytes = await bytesFromEntry(entry, ranged ? { start, end } : undefined);
      if (as === 'bytes' || (ranged && as !== 'blob')) {
        return { ...toMeta(entry), encoding: 'bytes', content: bytes };
      }
      return { ...toMeta(entry), encoding: 'blob', content: new Blob([bytes], { type: entry.mime || '' }) };
    }
    if (entry.encoding === BLOB_ENCODING) {
      const bytes = await bytesFromEntry(entry);
      return {
        ...toMeta(entry),
        encoding: 'base64',
        content: bytesToBase64(bytes),
      };
    }
    return {
      ...toMeta(entry),
      content: entry.content ?? '',
    };
  }

  function assertExpectedRev(existing, expectedRev, path) {
    if (expectedRev === undefined) return;
    if (expectedRev === null) {
      if (existing) {
        throw new FsError('ECONFLICT', `File already exists: ${path}`, { current: toMeta(existing) });
      }
      return;
    }
    if (typeof expectedRev !== 'string') {
      throw new FsError('EINVAL', 'expectedRev must be a string, null, or omitted');
    }
    if (!existing) {
      throw new FsError('ENOENT', `File not found: ${path}`);
    }
    const currentRev = existing.rev || legacyFileRev(existing);
    if (currentRev !== expectedRev) {
      throw new FsError('ECONFLICT', `Revision conflict: ${path}`, {
        current: toMeta(existing),
        path,
        expected: expectedRev,
        actual: currentRev,
      });
    }
  }

  function writeFile(rawPath, content, options = {}) {
    return withStorageLock("files", () => commitFile(rawPath, content, options));
  }

  /** Publish an entry. With history, the replaced one is kept in the same transaction. */
  async function publish(key, entry, existing, { force = false, also = [] } = {}) {
    const kept = existing && history && store.batch
      ? await history.replaced(existing, { force }).catch(() => null)
      : null;
    if (kept) {
      try {
        await store.batch([{ type: 'set', store: FILES, key, value: entry }, ...also, ...kept.ops]);
        await kept.after().catch(() => {});
        return kept.tookBlob;
      } catch {
        /* No room for the old version as well: the save itself still matters more. */
      }
    }
    if (also.length && store.batch) await store.batch([{ type: 'set', store: FILES, key, value: entry }, ...also]);
    else {
      await store.set(FILES, key, entry);
      for (const op of also) await store.delete(FILES, op.key);
    }
    return false;
  }

  async function commitFile(rawPath, content, options) {
    const norm = normalizePath(rawPath);
    if (norm === '/') {
      throw new FsError('EISDIR', 'Cannot write to root folder');
    }

    const { createParents = true, overwrite = true, expectedRev } = options;
    // A large Blob or File is copied to OPFS as it is, never held in memory.
    let blobSource = null;
    if (content instanceof Blob) {
      if (blobs && (options.blob === true || content.size > maxFileSize)) blobSource = content;
      else content = await content.arrayBuffer();
    }
    let encodedContent;
    let encoding;
    let size;
    let blobBytes = null;

    if (blobSource) {
      size = blobSource.size;
      encoding = 'base64';
      encodedContent = null;
    } else if (content instanceof Uint8Array || content instanceof ArrayBuffer) {
      blobBytes = content instanceof Uint8Array ? content : new Uint8Array(content);
      size = blobBytes.byteLength;
      encoding = 'base64';
      encodedContent = null;
    } else {
      const str = typeof content === 'string' ? content : String(content ?? '');
      encoding = options.encoding === 'base64' ? 'base64' : 'utf8';
      size = encoding === 'base64' ? estimateBase64Size(str) : textEncoder.encode(str).byteLength;
      encodedContent = str;
    }

    const useBlob =
      Boolean(blobs) &&
      (options.blob === true || encoding === BLOB_ENCODING || blobSource || (blobBytes && size > maxFileSize));
    const limit = useBlob ? maxBlobSize : maxFileSize;
    if (size > limit) {
      throw new FsError('EFBIG', `File exceeds maximum size of ${limit} bytes`);
    }

    const existing = await getRaw(norm);
    if (existing) {
      if (existing.type === 'folder') {
        throw new FsError('EISDIR', `Cannot overwrite folder with file: ${norm}`);
      }
      if (!overwrite && expectedRev === undefined) {
        throw new FsError('EEXIST', `File already exists: ${norm}`);
      }
    }
    assertExpectedRev(existing, expectedRev, norm);

    const timestamp = now();
    const parent = parentPath(norm);
    if (parent && parent !== '/') {
      if (createParents) {
        await ensureFolderRecursive(parent, timestamp);
      } else {
        const parentEntry = await getRaw(parent);
        if (!parentEntry) {
          throw new FsError('ENOENT', `Parent folder does not exist: ${parent}`);
        }
        if (parentEntry.type !== 'folder') {
          throw new FsError('ENOTDIR', `Not a folder: ${parent}`);
        }
      }
    }

    const name = baseName(norm);
    const mime =
      typeof options.mime === 'string' && options.mime.trim()
        ? options.mime.trim()
        : existing?.mime || guessMime(name);

    if (blobBytes && !useBlob) {
      encoding = 'base64';
      encodedContent = bytesToBase64(blobBytes);
      blobBytes = null;
    }

    let previousBlobId = existing?.encoding === BLOB_ENCODING ? existing.content : null;
    let stagedId = null;
    if (useBlob) {
      const payload =
        blobSource ||
        blobBytes ||
        (encoding === 'base64' ? base64ToBytes(encodedContent) : textEncoder.encode(encodedContent ?? ''));
      encoding = BLOB_ENCODING;
      stagedId = await blobs.stage(payload);
      await blobs.commit(stagedId);
      encodedContent = stagedId;
      previousBlobId = previousBlobId && previousBlobId !== stagedId ? previousBlobId : null;
    }

    const rev = `r:${makeId()}`;
    const entry = {
      path: norm,
      name,
      parent,
      type: 'file',
      mime,
      size,
      encoding,
      content: encodedContent,
      rev,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };

    try {
      if (await publish(liveKey(norm), entry, existing, { force: options.keepVersion === true })) previousBlobId = null;
    } catch (err) {
      if (stagedId && blobs) await blobs.remove(stagedId).catch(() => {});
      throw err;
    }

    if (previousBlobId && blobs) await blobs.remove(previousBlobId).catch(() => {});

    const meta = toMeta(entry);
    emit({ type: existing ? 'write' : 'create', path: norm, rev: meta.rev });
    return meta;
  }

  async function move(rawSrc, rawDest, { overwrite = false, createParents = false, expectedRev } = {}) {
    const src = normalizePath(rawSrc);
    const dest = normalizePath(rawDest);

    if (src === '/') {
      throw new FsError('EINVAL', 'Cannot move root folder');
    }
    if (dest === '/') {
      throw new FsError('EINVAL', 'Cannot overwrite root folder');
    }

    const srcEntry = await getRaw(src);
    if (!srcEntry) {
      throw new FsError('ENOENT', `Not found: ${src}`);
    }

    assertExpectedRev(srcEntry, expectedRev, src);

    if (src === dest) {
      return toMeta(srcEntry);
    }

    if (srcEntry.type === 'folder' && isWithinPath(dest, src)) {
      throw new FsError('EINVAL', 'Cannot move a folder into itself');
    }

    const destExisting = await getRaw(dest);
    if (destExisting) {
      if (srcEntry.type === 'folder' || destExisting.type === 'folder' || !overwrite) {
        throw new FsError('EEXIST', `Destination already exists: ${dest}`);
      }
    }

    const timestamp = now();
    const destParent = parentPath(dest);
    if (destParent && destParent !== '/') {
      if (createParents) {
        await ensureFolderRecursive(destParent, timestamp);
      } else {
        const parentEntry = await getRaw(destParent);
        if (!parentEntry) {
          throw new FsError('ENOENT', `Destination folder does not exist: ${destParent}`);
        }
        if (parentEntry.type !== 'folder') {
          throw new FsError('ENOTDIR', `Destination parent is not a folder: ${destParent}`);
        }
      }
    }

    const movedRoot = {
      ...srcEntry,
      path: dest,
      name: baseName(dest),
      parent: destParent,
      updatedAt: timestamp,
    };

    if (srcEntry.type === 'file') {
      const tookBlob = await publish(liveKey(dest), movedRoot, destExisting, {
        force: true, also: [{ type: 'delete', store: FILES, key: liveKey(src) }],
      });
      if (destExisting?.encoding === BLOB_ENCODING && !tookBlob) await blobs?.remove(destExisting.content).catch(() => {});
      await history?.moved(src, dest);
      const meta = toMeta(movedRoot);
      emit({ type: 'move', path: dest, fromPath: src, rev: meta.rev });
      return meta;
    }

    // Folder move: rewrite folder and all descendant entries.
    const descPrefix = `${liveKey(src)}/`;
    const descKeys = await store.keys(FILES, descPrefix);
    const descendants = await Promise.all(
      descKeys.map(async (key) => ({ key, entry: await store.get(FILES, key) })),
    );

    const writes = [store.set(FILES, liveKey(dest), movedRoot)];
    const deletes = [store.delete(FILES, liveKey(src))];

    for (const { key, entry } of descendants) {
      if (!entry) continue;
      const suffix = entry.path.slice(src.length);
      const nextPath = `${dest}${suffix}`;
      writes.push(
        store.set(FILES, liveKey(nextPath), {
          ...entry,
          path: nextPath,
          name: baseName(nextPath),
          parent: parentPath(nextPath),
          updatedAt: timestamp,
        }),
      );
      deletes.push(store.delete(FILES, key));
    }

    await Promise.all(writes);
    await Promise.all(deletes);
    await history?.moved(src, dest);
    const meta = toMeta(movedRoot);
    emit({ type: 'move', path: dest, fromPath: src, rev: meta.rev });
    return meta;
  }

  async function rename(rawPath, newName, options = {}) {
    const src = normalizePath(rawPath);
    if (src === '/') {
      throw new FsError('EINVAL', 'Cannot rename root folder');
    }
    const cleanName = validateName(newName);
    const dest = joinPath(parentPath(src), cleanName);
    return move(src, dest, options);
  }

  async function search(query, { dir = '/', includeContent = false, limit = 100 } = {}) {
    const scope = normalizePath(dir);
    const terms = String(query ?? '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    if (terms.length === 0) return [];

    const all = await getAllLiveEntries();
    const matches = [];

    for (const entry of all) {
      if (!isWithinPath(entry.path, scope) || entry.path === scope) continue;
      let haystack = `${entry.name}\n${entry.path}`.toLowerCase();
      if (
        includeContent &&
        entry.type === 'file' &&
        entry.encoding !== 'base64' &&
        entry.encoding !== BLOB_ENCODING &&
        typeof entry.content === 'string'
      ) {
        haystack += `\n${entry.content.toLowerCase()}`;
      }
      if (terms.every((term) => haystack.includes(term))) {
        matches.push(toMeta(entry));
      }
    }

    const sorted = sortEntries(matches);
    return Number.isFinite(limit) && limit > 0 ? sorted.slice(0, limit) : sorted;
  }

  async function remove(rawPath, { expectedRev, preserve } = {}) {
    const norm = normalizePath(rawPath);
    if (norm === '/') {
      throw new FsError('EINVAL', 'Cannot delete root folder');
    }
    const entry = await getRaw(norm);
    if (!entry) {
      throw new FsError('ENOENT', `Not found: ${norm}`);
    }

    assertExpectedRev(entry, expectedRev, norm);
    if (preserve) {
      const otherPath = normalizePath(preserve.path);
      assertExpectedRev(await getRaw(otherPath), preserve.rev, otherPath);
    }

    const id = makeId();
    const trashedAt = now();
    const items = [entry];

    if (entry.type === 'folder') {
      const descPrefix = `${liveKey(norm)}/`;
      const descKeys = await store.keys(FILES, descPrefix);
      const descEntries = await Promise.all(descKeys.map((key) => store.get(FILES, key)));
      for (const desc of descEntries) {
        if (desc) items.push(desc);
      }
    }

    let totalSize = 0;
    for (const item of items) {
      if (item.type === 'file' && Number.isFinite(item.size)) {
        totalSize += item.size;
      }
    }

    const trashRecord = {
      id,
      name: entry.name,
      type: entry.type,
      originalPath: entry.path,
      trashedAt,
      size: totalSize,
      mime: entry.mime || (entry.type === 'folder' ? 'inode/directory' : 'application/octet-stream'),
      itemCount: items.length,
    };

    // Copy to trash first, then remove live keys so data is never lost mid-operation.
    await Promise.all(items.map((item) => store.set(FILES, trashItemKey(id, item.path), item)));
    await store.set(FILES, trashKey(id), trashRecord);
    await Promise.all(items.map((item) => store.delete(FILES, liveKey(item.path))));

    emit({ type: 'trash', path: norm, rev: entry.type === 'file' ? (entry.rev || legacyFileRev(entry)) : null });
    return trashRecord;
  }

  async function listTrash() {
    const keys = await store.keys(FILES, TRASH_PREFIX);
    const records = await Promise.all(keys.map((key) => store.get(FILES, key)));
    return records
      .filter(Boolean)
      .sort((a, b) => (b.trashedAt || 0) - (a.trashedAt || 0) || a.name.localeCompare(b.name));
  }

  async function findAvailableRestorePath(originalPath) {
    const parent = parentPath(originalPath);
    const name = baseName(originalPath);
    const { stem, ext } = splitNameExt(name);
    let candidate = joinPath(parent, `${stem} (restored)${ext}`);
    let index = 2;
    while (await getRaw(candidate)) {
      candidate = joinPath(parent, `${stem} (restored ${index})${ext}`);
      index += 1;
    }
    return candidate;
  }

  async function restoreTrash(id, { onConflict = 'error' } = {}) {
    if (typeof id !== 'string' || !id) {
      throw new FsError('EINVAL', 'Invalid trash item id');
    }
    const record = await store.get(FILES, trashKey(id));
    if (!record) {
      throw new FsError('ENOENT', `Trash item not found: ${id}`);
    }

    let targetPath = record.originalPath;
    if (await getRaw(targetPath)) {
      if (onConflict === 'rename') {
        targetPath = await findAvailableRestorePath(record.originalPath);
      } else {
        throw new FsError('EEXIST', `An item already exists at ${targetPath}`);
      }
    }

    const prefix = trashItemPrefix(id);
    const itemKeys = await store.keys(FILES, prefix);
    const entries = (await Promise.all(itemKeys.map((key) => store.get(FILES, key)))).filter(Boolean);
    if (entries.length === 0) {
      await store.delete(FILES, trashKey(id));
      throw new FsError('ENOENT', `Trash item data missing: ${id}`);
    }

    const timestamp = now();
    const targetParent = parentPath(targetPath);
    if (targetParent && targetParent !== '/') {
      await ensureFolderRecursive(targetParent, timestamp);
    }

    const restoredWrites = [];
    for (const item of entries) {
      const suffix = item.path.slice(record.originalPath.length);
      const nextPath = `${targetPath}${suffix}`;
      restoredWrites.push(
        store.set(FILES, liveKey(nextPath), {
          ...item,
          path: nextPath,
          name: baseName(nextPath),
          parent: parentPath(nextPath),
          updatedAt: timestamp,
        }),
      );
    }

    await Promise.all(restoredWrites);
    await Promise.all(itemKeys.map((key) => store.delete(FILES, key)));
    await store.delete(FILES, trashKey(id));

    const restored = toMeta(await getRaw(targetPath));
    emit({ type: 'restore', path: targetPath, rev: restored?.rev ?? null });
    return {
      path: targetPath,
      entry: restored,
    };
  }

  /**
   * Permanently delete all items in Trash. This is the ONLY permanent delete in the FS.
   */
  async function emptyTrash() {
    const [indexKeys, itemKeys] = await Promise.all([
      store.keys(FILES, TRASH_PREFIX),
      store.keys(FILES, TRASH_ITEM_PREFIX),
    ]);
    if (blobs || history) {
      const trashEntries = await Promise.all(itemKeys.map((key) => store.get(FILES, key)));
      if (history) {
        const records = new Map(await Promise.all(indexKeys.map(async (key) => [key.slice(TRASH_PREFIX.length), await store.get(FILES, key)])));
        const trashedAt = (key) => records.get(key.slice(TRASH_ITEM_PREFIX.length).split(':/')[0])?.trashedAt ?? now();
        await history.purged(trashEntries.flatMap((item, i) => (item?.type === 'file' ? [{ path: item.path, trashedAt: trashedAt(itemKeys[i]) }] : [])));
      }
      if (blobs) await Promise.all(
        trashEntries
          .filter((item) => item && item.encoding === BLOB_ENCODING && item.content)
          .map((item) => blobs.remove(item.content).catch(() => {})),
      );
    }
    await Promise.all([...itemKeys, ...indexKeys].map((key) => store.delete(FILES, key)));
    return { deleted: indexKeys.length };
  }

  const locked = (operation) => (...args) => withStorageLock('files', () => operation(...args));
  return {
    stat,
    mkdir: locked(mkdir),
    list,
    readFile: blobs ? locked(readFile) : readFile,
    writeFile,
    move: locked(move),
    bulkMove: locked(async (sources, destFolder, options) => {
      const { bulkMove: runBulk } = await import('./files-ops.js');
      return runBulk({ move, list, stat }, sources, destFolder, options);
    }),
    rename: locked(rename),
    search,
    remove: locked(remove),
    trash: locked(remove),
    listTrash,
    restoreTrash: locked(restoreTrash),
    emptyTrash: locked(emptyTrash),
    subscribe,
  };
}

const MUTATORS = ['mkdir', 'writeFile', 'move', 'bulkMove', 'rename', 'remove', 'trash', 'restoreTrash', 'emptyTrash'];

/** Wrap a file system so onChange runs shortly after changes, once for a burst of them. */
export function watchFs(fs, onChange, { delay = 120 } = {}) {
  let timer = null;
  const changed = () => {
    timer ??= setTimeout(() => {
      timer = null;
      onChange();
    }, delay);
  };
  const wrapped = { ...fs };
  for (const name of MUTATORS) {
    wrapped[name] = async (...args) => {
      const result = await fs[name](...args);
      changed();
      return result;
    };
  }
  return wrapped;
}
