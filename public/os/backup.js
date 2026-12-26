/*
 * Backup and restore for Phygineer Web OS.
 * Pure export, validation, summary, and import logic does not touch DOM or
 * IndexedDB at import time so node:test can import it directly.
 */
import { NOTIFICATIONS_KEY } from './notifications.js';
import { BLOB_ENCODING, DESKTOP, FILE_SIZE_MAX, FILES, KV, SETTINGS, STORES } from './keys.js';
import { DISK_FOLDER_KEY } from './disk-fs.js';
import { withStorageLock } from './storage-lock.js';
import { bytesToBase64 } from './fs.js';
import { USER_SETTINGS_KEY, loadState } from './state.js';

export const BACKUP_FORMAT = 'phygineer-backup@1';
export const BACKUP_VERSION = 1;
export const BACKUP_FORMAT_V2 = 'phygineer-backup@2';
export const BACKUP_STREAM_VERSION = 2;
export const BACKUP_STREAM_MAGIC = 'PHYB2\n';
export const BACKUP_DIR_HANDLE_KEY = 'backup:dirHandle';
export const BACKUP_LAST_AT_KEY = 'backup:lastAt';
export const BACKUP_LAST_TARGET_KEY = 'backup:lastTarget';
export const DEFAULT_CONFIRM_OVERWRITING_IMPORTS = true;

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const STORE_SET = new Set(STORES);

export class BackupError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function cloneJsonSafe(value) {
  return JSON.parse(JSON.stringify(value));
}

// Agent grants act as credentials for this browser's desktop, so they never leave it.
const AGENT_GRANTS_KEY = 'desktop:agent-grants';

function isLocalOnlyKey(storeName, key) {
  return (
    (storeName === SETTINGS && (key === BACKUP_DIR_HANDLE_KEY || key === DISK_FOLDER_KEY)) ||
    (storeName === DESKTOP && (key === AGENT_GRANTS_KEY || key === NOTIFICATIONS_KEY))
  );
}

/**
 * Return whether importing a backup should ask for confirmation first.
 * Defaults to true unless explicitly turned off in settings.
 */
export function shouldConfirmOverwritingImports(settings) {
  if (settings && typeof settings.confirmOverwritingImports === 'boolean') {
    return settings.confirmOverwritingImports;
  }
  return DEFAULT_CONFIRM_OVERWRITING_IMPORTS;
}

/**
 * Build a dated JSON filename for a desktop backup.
 */
export function buildBackupFilename(now = () => Date.now()) {
  const ts = typeof now === 'function' ? now() : now;
  const date = new Date(ts);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `phygineer-backup-${year}-${month}-${day}.json`;
}

/**
 * Export the whole desktop (desktop, settings, kv, and files stores) as one
 * plain JSON-serializable object. Browser-local directory handles are omitted.
 */
export async function exportBackup(store, { now = () => Date.now(), blobs = null } = {}) {
  if (!store || typeof store.keys !== 'function' || typeof store.get !== 'function') {
    throw new TypeError('exportBackup() requires a store with keys() and get()');
  }

  const stores = {};
  for (const storeName of STORES) {
    const entries = {};
    const keys = await store.keys(storeName);
    const sortedKeys = [...keys].filter((key) => isSafeKey(key)).sort();
    for (const key of sortedKeys) {
      if (isLocalOnlyKey(storeName, key)) continue;
      const value = await store.get(storeName, key);
      if (value === undefined) continue;
      if (storeName === FILES && value?.encoding === BLOB_ENCODING) {
        if (!blobs || Number(value.size) > FILE_SIZE_MAX) {
          throw new BackupError('UNAVAILABLE', 'Use the backup file in Settings to export large files.');
        }
        const raw = await blobs.read(value.content);
        entries[key] = cloneJsonSafe({ ...value, encoding: 'base64', content: bytesToBase64(raw) });
        continue;
      }
      try {
        entries[key] = cloneJsonSafe(value);
      } catch {
        /* Skip non-JSON-serializable local handles/objects. */
      }
    }
    stores[storeName] = entries;
  }

  const ts = typeof now === 'function' ? now() : now;
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(ts).toISOString(),
    stores,
  };
}

/**
 * Serialize a backup object to formatted JSON text.
 */
export function serializeBackup(backup) {
  return JSON.stringify(backup, null, 2);
}

/**
 * Parse and validate a backup from a JSON string or plain object.
 * Throws BackupError on invalid JSON, unknown format, or unsupported version.
 */
export function parseBackup(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      throw new BackupError('INVALID_JSON', 'Backup file is not valid JSON.');
    }
  }

  if (!isPlainObject(raw)) {
    throw new BackupError('INVALID_FORMAT', 'Backup file must contain a JSON object.');
  }

  if (raw.format !== BACKUP_FORMAT) {
    throw new BackupError('INVALID_FORMAT', 'This file is not a Phygineer Web OS backup.');
  }

  if (raw.version !== BACKUP_VERSION) {
    throw new BackupError(
      'UNSUPPORTED_VERSION',
      `Unsupported backup version: ${String(raw.version)}.`,
    );
  }

  if (!isPlainObject(raw.stores)) {
    throw new BackupError('INVALID_FORMAT', 'Backup is missing its data stores.');
  }

  const stores = {};
  for (const storeName of STORES) {
    const rawStore = raw.stores[storeName];
    if (rawStore === undefined) {
      stores[storeName] = {};
      continue;
    }
    if (!isPlainObject(rawStore)) {
      throw new BackupError('INVALID_FORMAT', `Backup store "${storeName}" must be an object.`);
    }
    const clean = {};
    for (const key of Object.keys(rawStore)) {
      if (!isSafeKey(key)) continue;
      if (isLocalOnlyKey(storeName, key)) continue;
      const value = rawStore[key];
      if (value === undefined) continue;
      if (storeName === FILES && value?.encoding === BLOB_ENCODING) {
        throw new BackupError('INVALID_FORMAT', 'Binary files must include their payload in a streaming backup.');
      }
      clean[key] = cloneJsonSafe(value);
    }
    stores[storeName] = clean;
  }

  for (const key of Object.keys(raw.stores)) {
    if (!STORE_SET.has(key)) {
      throw new BackupError('INVALID_FORMAT', `Backup contains unknown store "${key}".`);
    }
  }

  const exportedAt =
    typeof raw.exportedAt === 'string' && raw.exportedAt.trim() ? raw.exportedAt.trim() : null;

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    stores,
  };
}

/**
 * Summarize a validated backup for display in confirmation dialogs and UI.
 */
export function summarizeBackup(backup) {
  const counts = {
    desktop: Object.keys(backup?.stores?.[DESKTOP] || {}).length,
    settings: Object.keys(backup?.stores?.[SETTINGS] || {}).length,
    kv: Object.keys(backup?.stores?.[KV] || {}).length,
    files: Object.keys(backup?.stores?.[FILES] || {}).length,
  };
  const desktopState = backup?.stores?.[DESKTOP]?.['desktop:state'];
  const apps = Array.isArray(desktopState?.subscribed) ? desktopState.subscribed.length : 0;
  return {
    exportedAt: backup?.exportedAt ?? null,
    counts,
    apps,
    totalEntries: counts.desktop + counts.settings + counts.kv + counts.files,
  };
}

/**
 * Validate and import a backup into storage, overwriting existing data.
 * When confirmation is required by settings (default: true), invokes confirmFn
 * unless `confirmed: true` is explicitly passed. Nothing is overwritten until
 * confirmation succeeds.
 */
export async function importBackup(
  store,
  input,
  { confirmed = false, confirmFn = null, settings = null, state = null, prepare = null } = {},
) {
  if (
    !store ||
    typeof store.keys !== 'function' ||
    typeof store.get !== 'function' ||
    typeof store.set !== 'function' ||
    typeof store.delete !== 'function'
  ) {
    throw new TypeError('importBackup() requires a store with keys/get/set/delete');
  }

  const backup = parseBackup(input);
  const summary = summarizeBackup(backup);

  const effectiveSettings =
    settings ??
    (state && typeof state.get === 'function' ? state.get().settings : null) ??
    (await store.get(SETTINGS, USER_SETTINGS_KEY));

  const needsConfirm = !confirmed && shouldConfirmOverwritingImports(effectiveSettings);
  if (needsConfirm) {
    if (typeof confirmFn !== 'function') {
      return {
        imported: false,
        cancelled: true,
        reason: 'confirmation-required',
        summary,
      };
    }
    const accepted = await confirmFn({
      backup,
      summary,
      message: `Importing this backup will overwrite your desktop (${summary.apps} app${summary.apps === 1 ? '' : 's'}, ${summary.counts.kv} app data record${summary.counts.kv === 1 ? '' : 's'}, ${summary.counts.files} file item${summary.counts.files === 1 ? '' : 's'}).`,
    });
    if (!accepted) {
      return {
        imported: false,
        cancelled: true,
        reason: 'cancelled',
        summary,
      };
    }
  }

  if (prepare) await prepare(backup);
  for (const storeName of STORES) {
    const existingKeys = await store.keys(storeName);
    const incoming = backup.stores[storeName] || {};
    const incomingKeys = new Set(Object.keys(incoming));

    const deletes = [];
    for (const key of existingKeys) {
      if (isLocalOnlyKey(storeName, key)) continue;
      if (!incomingKeys.has(key)) {
        deletes.push(store.delete(storeName, key));
      }
    }
    await Promise.all(deletes);

    const writes = [];
    for (const key of Object.keys(incoming)) {
      writes.push(store.set(storeName, key, cloneJsonSafe(incoming[key])));
    }
    await Promise.all(writes);
  }

  if (state && typeof state.update === 'function') {
    const reloaded = await loadState(store);
    await state.update(() => reloaded);
  }

  return {
    imported: true,
    cancelled: false,
    summary,
  };
}

/**
 * Return the last recorded backup metadata from IndexedDB settings store.
 */
export async function getLastBackupInfo(store) {
  if (!store || typeof store.get !== 'function') {
    return { lastAt: null, lastTarget: null };
  }
  const [lastAt, lastTarget] = await Promise.all([
    store.get(SETTINGS, BACKUP_LAST_AT_KEY),
    store.get(SETTINGS, BACKUP_LAST_TARGET_KEY),
  ]);
  return {
    lastAt: typeof lastAt === 'string' ? lastAt : null,
    lastTarget: typeof lastTarget === 'string' ? lastTarget : null,
  };
}

async function recordLastBackup(store, target, now = () => Date.now()) {
  if (!store || typeof store.set !== 'function') return null;
  const ts = typeof now === 'function' ? now() : now;
  const iso = new Date(ts).toISOString();
  await Promise.all([
    store.set(SETTINGS, BACKUP_LAST_AT_KEY, iso),
    store.set(SETTINGS, BACKUP_LAST_TARGET_KEY, target),
  ]);
  return iso;
}

/* -------------------------------------------------------------------------- */
/*                     Folder backup (File System Access API)                 */
/* -------------------------------------------------------------------------- */

/**
 * Return true when the browser supports showDirectoryPicker (Chrome/Edge).
 */
export function isFolderBackupSupported(win = typeof window !== 'undefined' ? window : null) {
  return Boolean(win && typeof win.showDirectoryPicker === 'function');
}

/**
 * Save a FileSystemDirectoryHandle in IndexedDB.
 */
export async function saveBackupDirHandle(store, handle) {
  if (!store || typeof store.set !== 'function') return;
  await store.set(SETTINGS, BACKUP_DIR_HANDLE_KEY, handle);
}

/**
 * Load the saved FileSystemDirectoryHandle from IndexedDB, or null if none.
 */
export async function getBackupDirHandle(store) {
  if (!store || typeof store.get !== 'function') return null;
  return (await store.get(SETTINGS, BACKUP_DIR_HANDLE_KEY)) || null;
}

/**
 * Remove the saved backup folder handle from IndexedDB.
 */
export async function clearBackupDirHandle(store) {
  if (!store || typeof store.delete !== 'function') return;
  await store.delete(SETTINGS, BACKUP_DIR_HANDLE_KEY);
}

/**
 * Ask the user to pick a backup folder via showDirectoryPicker and keep the
 * handle in IndexedDB.
 */
export async function pickBackupFolder({
  store,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  if (!isFolderBackupSupported(win)) {
    return { ok: false, supported: false, cancelled: false, error: 'Folder backup is not supported in this browser.' };
  }
  try {
    const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
    if (store) {
      await saveBackupDirHandle(store, handle);
    }
    return {
      ok: true,
      supported: true,
      cancelled: false,
      handle,
      name: handle?.name || 'Backup folder',
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, supported: true, cancelled: true, error: null };
    }
    return {
      ok: false,
      supported: true,
      cancelled: false,
      error: err?.message || 'Could not open backup folder.',
    };
  }
}

async function ensureReadWritePermission(handle) {
  if (typeof handle?.queryPermission === 'function') {
    const current = await handle.queryPermission({ mode: 'readwrite' });
    if (current === 'granted') return true;
  }
  if (typeof handle?.requestPermission === 'function') {
    const requested = await handle.requestPermission({ mode: 'readwrite' });
    return requested === 'granted';
  }
  return true;
}

/**
 * Export the desktop backup as a JSON file inside the chosen (or saved) folder.
 */
export async function backupToFolder({
  store,
  handle = null,
  filename = null,
  now = () => Date.now(),
  blobs = null,
} = {}) {
  if (!store) {
    throw new TypeError('backupToFolder() requires a store');
  }
  const targetHandle = handle || (await getBackupDirHandle(store));
  if (!targetHandle) {
    return { ok: false, reason: 'no-folder', error: 'No backup folder selected.' };
  }

  const permitted = await ensureReadWritePermission(targetHandle);
  if (!permitted) {
    return { ok: false, reason: 'permission-denied', error: 'Write permission was denied for the backup folder.' };
  }

  const backup = blobs ? null : await exportBackup(store, { now });
  const name = filename || backupFilename(now, blobs);
  const fileHandle = await targetHandle.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    if (blobs) {
      await withStorageLock('files', async () => {
        for await (const chunk of exportBackupStream(store, { now, blobs })) await writable.write(chunk);
      });
    } else {
      await writable.write(serializeBackup(backup));
    }
    await writable.close();
  } catch (err) {
    await writable.abort?.().catch(() => {});
    throw err;
  }

  const lastAt = await recordLastBackup(store, `folder:${targetHandle.name || 'folder'}`, now);
  return {
    ok: true,
    filename: name,
    folderName: targetHandle.name || 'Backup folder',
    lastAt,
    summary: backup ? summarizeBackup(backup) : null,
  };
}

/* -------------------------------------------------------------------------- */
/*                           Browser file download                            */
/* -------------------------------------------------------------------------- */

/**
 * Download a backup object as a single JSON file in the browser.
 */
function backupFilename(now, blobs) {
  const name = buildBackupFilename(now);
  return blobs ? name.replace(/\.json$/, '.phybackup') : name;
}

export async function downloadBackupFile({
  store,
  filename = null,
  now = () => Date.now(),
  doc = typeof document !== 'undefined' ? document : null,
  blobs = null,
} = {}) {
  const backup = blobs ? null : await exportBackup(store, { now });
  const name = filename || backupFilename(now, blobs);
  const json = backup ? serializeBackup(backup) : null;

  if (!doc || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return { ok: false, filename: name, backup, summary: summarizeBackup(backup) };
  }

  const blob = blobs
    ? await withStorageLock('files', async () => {
      const chunks = [];
      for await (const chunk of exportBackupStream(store, { now, blobs })) chunks.push(chunk);
      return new Blob(chunks, { type: 'application/octet-stream' });
    })
    : new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = name;
  link.style.display = 'none';
  doc.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  const lastAt = await recordLastBackup(store, 'file', now);
  return {
    ok: true,
    filename: name,
    lastAt,
    summary: backup ? summarizeBackup(backup) : null,
  };
}

/**
 * Read a File selected by the user as UTF-8 text.
 */
export async function readBackupFile(file) {
  if (!file || typeof file.text !== 'function') {
    throw new BackupError('INVALID_FORMAT', 'No readable backup file provided.');
  }
  return file.text();
}

/* -------------------------------------------------------------------------- */
/*                     Streaming backup (phygineer-backup@2)                  */
/* -------------------------------------------------------------------------- */

const streamEncoder = new TextEncoder();
const streamDecoder = new TextDecoder();

function streamFrame(type, payload) {
  const body = payload instanceof Uint8Array ? payload : streamEncoder.encode(JSON.stringify(payload));
  const out = new Uint8Array(5 + body.byteLength);
  new DataView(out.buffer).setUint32(0, body.byteLength, true);
  out[4] = type;
  out.set(body, 5);
  return out;
}

/**
 * Yield a length-prefixed PHYB2 stream: JSON frames (type 1) and blob frames (type 2).
 * Large OPFS payloads are copied byte-for-byte after their metadata frame.
 */
export async function* exportBackupStream(store, { now = () => Date.now(), blobs = null } = {}) {
  if (!store || typeof store.keys !== 'function' || typeof store.get !== 'function') {
    throw new TypeError('exportBackupStream() requires a store with keys() and get()');
  }
  yield streamEncoder.encode(BACKUP_STREAM_MAGIC);
  const ts = typeof now === 'function' ? now() : now;
  yield streamFrame(1, {
    type: 'header',
    format: BACKUP_FORMAT_V2,
    version: BACKUP_STREAM_VERSION,
    exportedAt: new Date(ts).toISOString(),
  });

  for (const storeName of STORES) {
    const keys = [...(await store.keys(storeName))].filter((key) => isSafeKey(key)).sort();
    for (const key of keys) {
      if (isLocalOnlyKey(storeName, key)) continue;
      const value = await store.get(storeName, key);
      if (value === undefined) continue;
      if (storeName === FILES && value && value.encoding === BLOB_ENCODING) {
        if (!blobs) {
          throw new BackupError('UNAVAILABLE', 'Streaming backup needs blob storage to copy large files.');
        }
        const bytes = await blobs.read(value.content);
        yield streamFrame(1, { type: 'blob-meta', store: storeName, key, value: cloneJsonSafe(value) });
        yield streamFrame(2, bytes);
        continue;
      }
      try {
        yield streamFrame(1, { type: 'entry', store: storeName, key, value: cloneJsonSafe(value) });
      } catch {
        /* Skip non-JSON-serializable local handles/objects. */
      }
    }
  }
  yield streamFrame(1, { type: 'end' });
}

export async function collectBackupStream(iterable) {
  const chunks = [];
  let total = 0;
  for await (const chunk of iterable) {
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    chunks.push(bytes);
    total += bytes.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function readStreamFrames(bytes) {
  const magic = streamEncoder.encode(BACKUP_STREAM_MAGIC);
  if (bytes.byteLength < magic.byteLength) {
    throw new BackupError('INVALID_FORMAT', 'Backup stream is too short.');
  }
  const prefix = streamDecoder.decode(bytes.subarray(0, magic.byteLength));
  if (prefix !== BACKUP_STREAM_MAGIC) {
    throw new BackupError('INVALID_FORMAT', 'This file is not a Phygineer streaming backup.');
  }
  const frames = [];
  let offset = magic.byteLength;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (offset < bytes.byteLength) {
    if (offset + 5 > bytes.byteLength) {
      throw new BackupError('INVALID_FORMAT', 'Truncated backup stream.');
    }
    const length = view.getUint32(offset, true);
    const type = bytes[offset + 4];
    offset += 5;
    if (offset + length > bytes.byteLength) {
      throw new BackupError('INVALID_FORMAT', 'Truncated backup stream payload.');
    }
    frames.push({ type, payload: bytes.subarray(offset, offset + length) });
    offset += length;
  }
  return frames;
}

/**
 * Import a PHYB2 stream or fall back to a v1 JSON backup (string, object, or bytes).
 */
export async function importBackupStream(
  store,
  input,
  { confirmed = false, confirmFn = null, settings = null, state = null, blobs = null } = {},
) {
  if (typeof input === 'string' || (input && typeof input === 'object' && !(input instanceof Uint8Array) && !input[Symbol.asyncIterator] && !ArrayBuffer.isView(input))) {
    return importBackup(store, input, { confirmed, confirmFn, settings, state });
  }
  const bytes = input instanceof Uint8Array ? input : await collectBackupStream(input);
  const magic = streamEncoder.encode(BACKUP_STREAM_MAGIC);
  const looksV2 =
    bytes.byteLength >= magic.byteLength &&
    streamDecoder.decode(bytes.subarray(0, magic.byteLength)) === BACKUP_STREAM_MAGIC;
  if (!looksV2) {
    return importBackup(store, streamDecoder.decode(bytes), { confirmed, confirmFn, settings, state });
  }

  return withStorageLock('files', () => restoreBinaryBackup(store, bytes, { confirmed, confirmFn, settings, state, blobs }));
}

async function restoreBinaryBackup(store, bytes, { confirmed, confirmFn, settings, state, blobs }) {
  const frames = readStreamFrames(bytes);
  const stores = {};
  for (const name of STORES) stores[name] = {};
  let exportedAt = null;
  let pendingMeta = null;
  const payloads = [];
  const seen = new Set();

  for (const frame of frames) {
    if (frame.type === 2) {
      if (!pendingMeta) {
        throw new BackupError('INVALID_FORMAT', 'Blob payload without metadata.');
      }
      if (!blobs) {
        throw new BackupError('UNAVAILABLE', 'Restoring large files needs blob storage.');
      }
      if (frame.payload.byteLength !== pendingMeta.value.size) {
        throw new BackupError('INVALID_FORMAT', 'Binary payload length does not match its metadata.');
      }
      const value = { ...pendingMeta.value, encoding: BLOB_ENCODING, content: null, size: frame.payload.byteLength };
      payloads.push({ value, bytes: frame.payload, storeName: pendingMeta.store, key: pendingMeta.key });
      stores[pendingMeta.store][pendingMeta.key] = { ...value, encoding: 'base64', content: '' };
      pendingMeta = null;
      continue;
    }
    if (frame.type !== 1) {
      throw new BackupError('INVALID_FORMAT', `Unknown backup frame type ${frame.type}.`);
    }
    let record;
    try {
      record = JSON.parse(streamDecoder.decode(frame.payload));
    } catch {
      throw new BackupError('INVALID_JSON', 'Backup stream JSON is invalid.');
    }
    if (record.type === 'header') {
      if (record.format !== BACKUP_FORMAT_V2) {
        throw new BackupError('INVALID_FORMAT', 'This file is not a Phygineer streaming backup.');
      }
      if (record.version !== BACKUP_STREAM_VERSION) {
        throw new BackupError('UNSUPPORTED_VERSION', `Unsupported backup version: ${String(record.version)}.`);
      }
      exportedAt = typeof record.exportedAt === 'string' ? record.exportedAt : null;
      continue;
    }
    if (record.type === 'end') continue;
    if (record.type === 'blob-meta' || record.type === 'entry') {
      if (pendingMeta) throw new BackupError('INVALID_FORMAT', 'Blob metadata is missing its payload.');
      if (!isSafeKey(record.key) || !STORE_SET.has(record.store) || isLocalOnlyKey(record.store, record.key)) continue;
      const id = record.store + '\0' + record.key;
      if (seen.has(id)) throw new BackupError('INVALID_FORMAT', 'Duplicate backup item.');
      seen.add(id);
      if (record.type === 'blob-meta') {
        if (record.store !== FILES || record.value?.type !== 'file' || record.value.encoding !== BLOB_ENCODING) {
          throw new BackupError('INVALID_FORMAT', 'Invalid binary file metadata.');
        }
        pendingMeta = record;
      } else {
        stores[record.store][record.key] = record.value;
      }
    }
  }

  if (pendingMeta) {
    throw new BackupError('INVALID_FORMAT', 'Blob metadata is missing its payload.');
  }

  const backup = { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt, stores };
  return importBackup(store, backup, {
    confirmed, confirmFn, settings, state,
    prepare: async (validated) => {
      for (const { value, bytes, storeName, key } of payloads) {
        const blobId = await blobs.stage(bytes);
        await blobs.commit(blobId);
        validated.stores[storeName][key] = { ...value, content: blobId };
      }
    },
  });
}
