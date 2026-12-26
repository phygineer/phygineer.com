/*
 * Host-owned document handles, recent files, dirty-state, and file-handler
 * registration for Phygineer Web OS. Pure module: no DOM. Apps never see
 * raw paths; handles are opaque tokens bound to one app instance.
 */
import { baseName, guessMime, normalizePath } from './fs.js';

const MODES = new Set(['read', 'readwrite']);
const RECENT_LIMIT_DEFAULT = 40;

export const BUILTIN_FILE_HANDLERS = Object.freeze([
  { appId: 'pdf-studio', title: 'PDF Studio', mimeTypes: ['application/pdf'], extensions: ['.pdf'] },
  {
    appId: 'image-studio',
    title: 'Image Studio',
    mimeTypes: ['image/*'],
    extensions: ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.heic'],
  },
  {
    appId: 'audio-studio',
    title: 'Audio Studio',
    mimeTypes: ['audio/*'],
    extensions: ['.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.opus', '.audioproject'],
  },
  {
    appId: 'video-studio',
    title: 'Video Studio',
    mimeTypes: ['video/*'],
    extensions: ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.videoproject'],
  },
  {
    appId: 'notes',
    title: 'Notes',
    mimeTypes: ['text/markdown', 'text/plain'],
    extensions: ['.md', '.markdown', '.txt'],
  },
  {
    appId: 'sheets',
    title: 'Sheets',
    mimeTypes: ['text/csv', 'text/tab-separated-values', 'application/vnd.phygineer.workbook+json'],
    extensions: ['.csv', '.tsv', '.physheet'],
  },
]);

export function createDocError(code, message, extra = {}) {
  const err = new Error(message || code);
  err.name = 'DocError';
  err.code = code;
  if (extra.current) err.current = extra.current;
  if (extra.path) err.path = extra.path;
  if (extra.expected !== undefined) err.expected = extra.expected;
  if (extra.actual !== undefined) err.actual = extra.actual;
  return err;
}

function requireString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw createDocError('invalid_args', `${label} is required`);
  }
  return value;
}

function canonicalPath(rawPath) {
  try {
    const path = normalizePath(rawPath);
    if (path === '/') throw createDocError('invalid_args', 'A file path is required');
    return path;
  } catch (err) {
    if (err?.code === 'invalid_args') throw err;
    throw createDocError('invalid_args', err?.message || 'Invalid path');
  }
}

function fileExtension(nameOrPath) {
  const name = String(nameOrPath || '');
  const base = name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return `.${base.slice(dot + 1).toLowerCase()}`;
}

function normalizeExt(ext) {
  const value = String(ext || '').trim().toLowerCase();
  if (!value) return '';
  return value.startsWith('.') ? value : `.${value}`;
}

export function normalizeFileHandler(handler, fallbackAppId = '') {
  if (!handler || typeof handler !== 'object') return null;
  const appId = String(handler.appId || handler.id || fallbackAppId || '').trim();
  if (!appId) return null;
  const mimeTypes = (Array.isArray(handler.mimeTypes) ? handler.mimeTypes : [])
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean);
  const extensions = (Array.isArray(handler.extensions) ? handler.extensions : [])
    .map(normalizeExt)
    .filter(Boolean);
  return {
    appId,
    title: typeof handler.title === 'string' && handler.title.trim() ? handler.title.trim() : appId,
    mimeTypes,
    extensions,
    command: typeof handler.command === 'string' ? handler.command : '',
  };
}

export function fileMatchesHandler(record, handler) {
  if (!handler) return false;
  const name = String(record?.name || record?.path || '');
  const mime = String(record?.mime || '').split(';')[0].trim().toLowerCase();
  const ext = fileExtension(name);
  if (ext && handler.extensions?.includes(ext)) return true;
  if (!mime || !handler.mimeTypes?.length) return false;
  for (const pattern of handler.mimeTypes) {
    if (pattern === mime) return true;
    if (pattern.endsWith('/*') && mime.startsWith(pattern.slice(0, -1))) return true;
  }
  return false;
}

export function matchFileHandlers(record, handlers = []) {
  const seen = new Set();
  const matched = [];
  for (const raw of handlers) {
    const handler = raw?.appId ? raw : normalizeFileHandler(raw);
    if (!handler || seen.has(handler.appId) || !fileMatchesHandler(record, handler)) continue;
    seen.add(handler.appId);
    matched.push(handler);
  }
  return matched;
}

/**
 * Registry packaged apps (A09) use to declare file handlers.
 * Built-in handlers stay available even when no package has registered.
 */
export function createFileHandlerRegistry(initialHandlers = BUILTIN_FILE_HANDLERS) {
  const byApp = new Map();

  function replaceApp(appId, handlers) {
    const id = String(appId || '').trim();
    if (!id) throw createDocError('invalid_args', 'appId is required');
    const list = (Array.isArray(handlers) ? handlers : [handlers])
      .map((item) => normalizeFileHandler(item, id))
      .filter(Boolean);
    if (list.length === 0) byApp.delete(id);
    else byApp.set(id, list);
    return list.slice();
  }

  return {
    register(appId, handlers) {
      return replaceApp(appId, handlers);
    },
    unregister(appId) {
      byApp.delete(String(appId || '').trim());
    },
    list() {
      const builtins = (initialHandlers || []).map((item) => normalizeFileHandler(item)).filter(Boolean);
      const extra = [];
      for (const list of byApp.values()) extra.push(...list);
      return [...builtins, ...extra];
    },
    match(record) {
      return matchFileHandlers(record, this.list());
    },
  };
}

function newHandleId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `doc:${globalThis.crypto.randomUUID()}`;
  }
  return `doc:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  }
  if (typeof data === 'string') return new TextEncoder().encode(data);
  throw createDocError('invalid_args', 'Unsupported document payload');
}

function publicRecord(entry, extras = {}) {
  return {
    handle: entry.handle,
    name: entry.name,
    mime: entry.mime,
    size: entry.size,
    rev: entry.rev,
    mode: entry.mode,
    ...extras,
  };
}

function attachConflict(mapped, err) {
  if (err?.current) mapped.current = err.current;
  if (err?.path) mapped.path = err.path;
  if (err?.expected !== undefined) mapped.expected = err.expected;
  if (err?.actual !== undefined) mapped.actual = err.actual;
  if (mapped.code === 'conflict' && mapped.current?.rev != null && mapped.actual === undefined) {
    mapped.actual = mapped.current.rev;
  }
  if (mapped.code === 'conflict' && mapped.current?.path && !mapped.path) {
    mapped.path = mapped.current.path;
  }
  return mapped;
}

function mapStoreError(err) {
  if (err?.code && ['invalid_args', 'not_found', 'conflict', 'denied', 'too_large', 'unavailable'].includes(err.code)) {
    return attachConflict(err, err);
  }
  const mapped = createDocError(err?.code || 'unavailable', err?.message || 'Document store error');
  return attachConflict(mapped, err);
}

/**
 * Document service consumed by Files, app frames, and packaged apps.
 *
 * createDocuments({ docStore }) where docStore matches A01:
 *   stat(path) -> { path, mime, size, rev }
 *   read(path, { start, end }?) -> { bytes, meta }
 *   write(path, data, { expectedRev, mime }?) -> meta  (null expectedRev = must not exist)
 *   subscribe(listener) -> unsubscribe
 */
export function createDocuments({
  docStore,
  now = () => Date.now(),
  recentLimit = RECENT_LIMIT_DEFAULT,
  makeHandle = newHandleId,
} = {}) {
  if (!docStore || typeof docStore.stat !== 'function' || typeof docStore.write !== 'function') {
    throw new TypeError('createDocuments() requires a docStore');
  }

  const handles = new Map();
  const dirty = new Map();
  const recents = [];
  const dirtyListeners = new Set();
  let unsubscribeStore = null;

  function rewritePath(fromPath, toPath, value) {
    if (value === fromPath) return toPath;
    if (typeof value === 'string' && value.startsWith(`${fromPath}/`)) {
      return toPath + value.slice(fromPath.length);
    }
    return value;
  }

  if (typeof docStore.subscribe === 'function') {
    unsubscribeStore = docStore.subscribe((event) => {
      if (event?.type !== 'move' || !event.fromPath || !event.path) return;
      for (const entry of handles.values()) {
        const next = rewritePath(event.fromPath, event.path, entry.path);
        if (next !== entry.path) {
          entry.path = next;
          entry.name = baseName(next);
          if (event.rev) entry.rev = event.rev;
        }
      }
      for (const item of recents) {
        item.path = rewritePath(event.fromPath, event.path, item.path);
      }
    });
  }

  function rememberRecent(meta, appInstanceId) {
    const path = meta.path;
    const name = meta.name || baseName(path);
    const entry = {
      path,
      name,
      mime: meta.mime || guessMime(name),
      size: meta.size ?? 0,
      openedAt: now(),
      appInstanceId,
    };
    const idx = recents.findIndex((item) => item.path === path);
    if (idx !== -1) recents.splice(idx, 1);
    recents.unshift(entry);
    while (recents.length > recentLimit) recents.pop();
  }

  function lookup(appInstanceId, handle) {
    const id = requireString(appInstanceId, 'appInstanceId');
    const token = requireString(handle, 'handle');
    const entry = handles.get(token);
    if (!entry || entry.appInstanceId !== id) {
      throw createDocError('denied', 'This document handle is not valid for this app');
    }
    return entry;
  }

  function emitDirty(appInstanceId, value) {
    for (const fn of dirtyListeners) {
      try {
        fn({ appInstanceId, dirty: value });
      } catch {
        /* listener errors must not break save/open */
      }
    }
  }

  async function open(appInstanceId, path, mode = 'read') {
    const instanceId = requireString(appInstanceId, 'appInstanceId');
    if (!MODES.has(mode)) throw createDocError('invalid_args', 'mode must be read or readwrite');
    const canonical = canonicalPath(path);
    let meta;
    try {
      meta = await docStore.stat(canonical);
    } catch (err) {
      throw mapStoreError(err);
    }
    if (!meta) throw createDocError('not_found', 'File not found');
    const handle = makeHandle();
    const name = meta.name || baseName(meta.path || canonical);
    const entry = {
      handle,
      appInstanceId: instanceId,
      path: meta.path || canonical,
      name,
      mime: meta.mime || guessMime(name),
      size: meta.size ?? 0,
      rev: meta.rev,
      mode,
    };
    handles.set(handle, entry);
    rememberRecent(entry, instanceId);
    return publicRecord(entry);
  }

  async function read(appInstanceId, handle) {
    const entry = lookup(appInstanceId, handle);
    let result;
    try {
      result = await docStore.read(entry.path);
    } catch (err) {
      throw mapStoreError(err);
    }
    const meta = result?.meta || {};
    if (meta.rev) entry.rev = meta.rev;
    if (typeof meta.size === 'number') entry.size = meta.size;
    if (meta.mime) entry.mime = meta.mime;
    const bytes = result?.bytes instanceof Uint8Array ? result.bytes : toBytes(result?.bytes ?? new Uint8Array());
    return {
      ...publicRecord(entry),
      bytes,
    };
  }

  async function save(appInstanceId, handle, data, { expectedRev } = {}) {
    const entry = lookup(appInstanceId, handle);
    if (entry.mode !== 'readwrite') {
      throw createDocError('denied', 'This document is open as read-only');
    }
    const bytes = toBytes(data);
    const expected = expectedRev !== undefined ? expectedRev : entry.rev;
    let meta;
    try {
      // Text stays text in storage, so Files, search and agents read it as such.
      meta = await docStore.write(entry.path, typeof data === 'string' ? data : bytes, { expectedRev: expected, mime: entry.mime });
    } catch (err) {
      const mapped = mapStoreError(err);
      if (mapped.code === 'conflict') {
        mapped.path = mapped.path || entry.path;
        mapped.expected = mapped.expected ?? expected;
        mapped.actual = mapped.actual ?? mapped.current?.rev;
      }
      throw mapped;
    }
    entry.rev = meta.rev;
    entry.size = meta.size ?? bytes.byteLength;
    if (meta.mime) entry.mime = meta.mime;
    dirty.set(entry.appInstanceId, false);
    emitDirty(entry.appInstanceId, false);
    rememberRecent(entry, entry.appInstanceId);
    return publicRecord(entry);
  }

  async function saveAs(appInstanceId, data, { path, mime } = {}) {
    const instanceId = requireString(appInstanceId, 'appInstanceId');
    const canonical = canonicalPath(path);
    const bytes = toBytes(data);
    const stored = typeof data === 'string' ? data : bytes;
    const nextMime = typeof mime === 'string' && mime.trim() ? mime.trim() : guessMime(canonical);
    let meta;
    try {
      const existing = await docStore.stat(canonical).catch((err) => {
        if (err?.code === 'not_found') return null;
        throw err;
      });
      if (!existing) {
        meta = await docStore.write(canonical, stored, { expectedRev: null, mime: nextMime });
      } else {
        meta = await docStore.write(canonical, stored, { expectedRev: existing.rev, mime: nextMime });
      }
    } catch (err) {
      throw mapStoreError(err);
    }
    const handle = makeHandle();
    const name = meta.name || baseName(meta.path || canonical);
    const entry = {
      handle,
      appInstanceId: instanceId,
      path: meta.path || canonical,
      name,
      mime: meta.mime || nextMime,
      size: meta.size ?? bytes.byteLength,
      rev: meta.rev,
      mode: 'readwrite',
    };
    handles.set(handle, entry);
    dirty.set(instanceId, false);
    emitDirty(instanceId, false);
    rememberRecent(entry, instanceId);
    return publicRecord(entry);
  }

  function revoke(appInstanceId) {
    const instanceId = requireString(appInstanceId, 'appInstanceId');
    for (const [token, entry] of handles) {
      if (entry.appInstanceId === instanceId) handles.delete(token);
    }
    dirty.delete(instanceId);
    emitDirty(instanceId, false);
  }

  function setDirty(appInstanceId, value) {
    const instanceId = requireString(appInstanceId, 'appInstanceId');
    const flag = Boolean(value);
    dirty.set(instanceId, flag);
    emitDirty(instanceId, flag);
    return flag;
  }

  function isDirty(appInstanceId) {
    return dirty.get(appInstanceId) === true;
  }

  function onDirtyChange(fn) {
    if (typeof fn !== 'function') return () => {};
    dirtyListeners.add(fn);
    return () => dirtyListeners.delete(fn);
  }

  function listRecent({ limit = recentLimit } = {}) {
    const cap = Number.isFinite(limit) ? Math.max(0, limit) : recentLimit;
    return recents.slice(0, cap).map((item) => ({ ...item }));
  }

  function clearRecent() {
    recents.length = 0;
  }

  /** Host-only: resolve an opaque handle for the owning instance. */
  function inspect(appInstanceId, handle) {
    const entry = lookup(appInstanceId, handle);
    return { ...entry };
  }

  function dispose() {
    unsubscribeStore?.();
    unsubscribeStore = null;
    handles.clear();
  }

  return {
    open,
    read,
    save,
    saveAs,
    revoke,
    setDirty,
    isDirty,
    onDirtyChange,
    listRecent,
    clearRecent,
    inspect,
    dispose,
  };
}
