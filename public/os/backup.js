/*
 * Backup and restore for Phygineer Web OS.
 * Pure export, validation, summary, and import logic does not touch DOM or
 * IndexedDB at import time so node:test can import it directly.
 *
 * A restore has three steps:
 *   1. Check. The whole file is read and verified. Nothing is saved.
 *   2. Stage. Checked rows go under `restore:stage:` and large files into OPFS under new ids,
 *      with a journal that names them. The live desktop is still untouched.
 *   3. Swap. One IndexedDB transaction replaces live rows with staged ones and drops the journal.
 * After a crash, recoverRestore() discards a restore that stopped in step 2 and finishes one that
 * stopped before step 3, so the desktop is always entirely the old one or entirely the new one.
 */
import { NOTIFICATIONS_KEY } from './notifications.js';
import { BLOB_ENCODING, DESKTOP, FILE_SIZE_MAX, FILES, KV, SETTINGS, STORES } from './keys.js';
import { DISK_FOLDER_KEY } from './disk-fs.js';
import { HISTORY_DATA_PREFIX, RESTORE_JOURNAL_KEY, recoverBlobs } from './opfs-blobs.js';
import { tryStorageLock, withStorageLock } from './storage-lock.js';
import { PROFILE_MARKER_KEY, requireRoom } from './storage-health.js';
import { baseName, bytesToBase64, normalizePath, parentPath } from './fs.js';
import { USER_SETTINGS_KEY, loadState } from './state.js';
import {
  BackupError, FULL_FORMAT, STREAM_MAGIC, WORKSPACE_FORMAT,
  checkStream, cloneWithoutSecrets, coalesce, isSecretKey, isStream, writeStream,
} from './backup-format.js';

export { BackupError } from './backup-format.js';
export const BACKUP_FORMAT = 'phygineer-backup@1';
export const BACKUP_VERSION = 1;
export const BACKUP_FORMAT_V2 = FULL_FORMAT;
export const BACKUP_STREAM_VERSION = 2;
export const BACKUP_STREAM_MAGIC = STREAM_MAGIC;
export const BACKUP_DIR_HANDLE_KEY = 'backup:dirHandle';
export const BACKUP_LAST_AT_KEY = 'backup:lastAt';
export const BACKUP_LAST_TARGET_KEY = 'backup:lastTarget';
export const DEFAULT_CONFIRM_OVERWRITING_IMPORTS = true;

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const STORE_SET = new Set(STORES);

export const RESTORE_STAGE_PREFIX = 'restore:stage:';
export const RESTORE_REPORT_KEY = 'restore:last';
export const RESTORE_CHANNEL = 'phygineer-restore';
/** Marks this tab's own messages: a BroadcastChannel also reaches other channel objects in the same tab. */
export const RESTORE_TAB_ID = globalThis.crypto.randomUUID();
const HISTORY_META_PREFIX = 'history:meta:';
const WORKSPACES_KEY = 'desktop:workspaces';
const DESKTOP_STATE = 'desktop:state';
const DERIVED_KEYS = new Set(['search-index:v1']); // Rebuilt from files when missing.

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function cloneJsonSafe(value) {
  return cloneWithoutSecrets(value);
}

// Agent grants act as credentials for this browser's desktop, so they never leave it.
const AGENT_GRANTS_KEY = 'desktop:agent-grants';

/** Rows that belong to this browser: never written to a backup, and never touched by a restore. */
export function isLocalOnlyKey(storeName, key) {
  if (isSecretKey(key)) return true;
  if (storeName === SETTINGS) {
    return [BACKUP_DIR_HANDLE_KEY, DISK_FOLDER_KEY, PROFILE_MARKER_KEY, RESTORE_JOURNAL_KEY, RESTORE_REPORT_KEY].includes(key);
  }
  if (storeName === DESKTOP) return key === AGENT_GRANTS_KEY || key === NOTIFICATIONS_KEY;
  if (storeName === KV) return key.startsWith(RESTORE_STAGE_PREFIX) || key.startsWith('job-lease:');
  return false;
}

const skipsExport = (storeName, key) =>
  !isSafeKey(key) || isLocalOnlyKey(storeName, key) || (storeName === KV && (DERIVED_KEYS.has(key) || key.startsWith('models:')));

/** The value to write for a row, or undefined to leave it out. Large saved versions stay behind. */
function exportValue(storeName, key, value) {
  if (value === undefined) return undefined;
  if (storeName === KV && key.startsWith(HISTORY_DATA_PREFIX) && value?.encoding === BLOB_ENCODING) return undefined;
  if (storeName === KV && key.startsWith(HISTORY_META_PREFIX) && Array.isArray(value?.versions)) {
    const versions = value.versions.filter((item) => item.encoding !== BLOB_ENCODING);
    return versions.length ? cloneJsonSafe({ ...value, versions }) : undefined;
  }
  try {
    return cloneJsonSafe(value);
  } catch {
    return undefined; // Local handles and other objects that JSON cannot hold.
  }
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
    const sortedKeys = [...keys].filter((key) => !skipsExport(storeName, key)).sort();
    for (const key of sortedKeys) {
      if (storeName === KV && key.startsWith('history:')) continue; // Only the streaming format has versions.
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
      const clean = exportValue(storeName, key, value);
      if (clean !== undefined) entries[key] = clean;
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
export async function importBackup(store, input, options = {}) {
  if (
    !store ||
    typeof store.keys !== 'function' ||
    typeof store.get !== 'function' ||
    typeof store.set !== 'function' ||
    typeof store.delete !== 'function'
  ) {
    throw new TypeError('importBackup() requires a store with keys/get/set/delete');
  }
  const opened = await openBackup(input, options);
  if (opened.kind === 'workspace') {
    throw new BackupError('WRONG_KIND', 'This file holds one project. Restore it from Storage and recovery.');
  }
  return restoreBackup(store, opened, options);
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

export async function recordLastBackup(store, target, now = () => Date.now()) {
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

  const permitted = await ensureReadWritePermission(targetHandle).catch(() => false);
  if (!permitted) {
    return { ok: false, reason: 'permission-denied', error: 'Write permission was denied for the backup folder.' };
  }

  const backup = blobs ? null : await exportBackup(store, { now });
  const name = filename || backupFilename(now, blobs);
  let writable;
  try {
    const fileHandle = await targetHandle.getFileHandle(name, { create: true });
    writable = await fileHandle.createWritable();
  } catch (err) {
    if (err?.name !== 'NotFoundError') throw err;
    return { ok: false, reason: 'detached', error: 'The backup folder is not available. Reconnect its drive or choose another folder.' };
  }
  try {
    if (blobs) {
      await withStorageLock('files', async () => {
        for await (const chunk of coalesce(exportBackupStream(store, { now, blobs }))) await writable.write(chunk);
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

/**
 * Write a streaming backup to one file. With OPFS it is built on disk, so a large desktop does not
 * have to fit in memory; the copy is removed later by recoverBlobs().
 */
export async function buildBackupFile({ store, blobs, now, name, workspaceId = null }) {
  const chunks = () => coalesce(workspaceId
    ? exportWorkspaceStream(store, workspaceId, { now, blobs })
    : exportBackupStream(store, { now, blobs }));
  return withStorageLock('files', async () => {
    if (blobs?.writeExport) return blobs.writeExport(`${Date.now()}-${name}`, chunks());
    const parts = [];
    for await (const chunk of chunks()) parts.push(chunk);
    return new Blob(parts, { type: 'application/octet-stream' });
  });
}

export function saveToComputer(doc, blob, name) {
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = name;
  link.style.display = 'none';
  doc.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // A large file can still be copying.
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
  const summary = backup ? summarizeBackup(backup) : null;

  if (!doc || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return { ok: false, filename: name, backup, summary };
  }

  const blob = blobs
    ? await buildBackupFile({ store, blobs, now, name })
    : new Blob([serializeBackup(backup)], { type: 'application/json' });
  saveToComputer(doc, blob, name);

  const lastAt = await recordLastBackup(store, 'file', now);
  return { ok: true, filename: name, lastAt, summary, size: blob.size };
}

/** Download one project: its files, tabs, versions, runs, jobs and the packages it uses. */
export async function downloadWorkspaceBackup({ store, blobs = null, workspace, now = () => Date.now(), doc = document }) {
  const label = String(workspace.name).replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/ +/g, '-').slice(0, 60) || 'project';
  const name = `${label}-${buildBackupFilename(now).slice('phygineer-backup-'.length).replace(/\.json$/, '.phyproject')}`;
  const blob = await buildBackupFile({ store, blobs, now, name, workspaceId: workspace.id });
  saveToComputer(doc, blob, name);
  return { ok: true, filename: name, size: blob.size };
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

const isoTime = (now) => new Date(typeof now === 'function' ? now() : now).toISOString();

/** One stored row as a backup record. A large file whose data is gone is listed, not fatal. */
async function rowToRecord(storeName, key, value, blobs) {
  if (storeName === FILES && value?.encoding === BLOB_ENCODING) {
    if (!blobs) throw new BackupError('UNAVAILABLE', 'Streaming backup needs blob storage to copy large files.');
    try {
      const blob = await blobs.file(value.content);
      return { type: 'blob-meta', store: storeName, key, value: { ...cloneJsonSafe(value), size: blob.size }, blob };
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      return { type: 'omitted', store: storeName, path: value.path, reason: 'missing-data' };
    }
  }
  const clean = exportValue(storeName, key, value);
  return clean === undefined ? null : { type: 'entry', store: storeName, key, value: clean };
}

/** Yield a full backup as a PHYB2 stream. Release 28ca6bc can restore it too. */
export async function* exportBackupStream(store, { now = () => Date.now(), blobs = null } = {}) {
  if (!store || typeof store.keys !== 'function' || typeof store.get !== 'function') {
    throw new TypeError('exportBackupStream() requires a store with keys() and get()');
  }
  async function* records() {
    const folder = await store.get(SETTINGS, DISK_FOLDER_KEY);
    if (folder) yield { type: 'omitted', reason: 'connected-folder', path: folder.name ?? '' };
    for (const storeName of STORES) {
      const keys = (await store.keys(storeName)).filter((key) => !skipsExport(storeName, key)).sort();
      for (const key of keys) {
        const record = await rowToRecord(storeName, key, await store.get(storeName, key), blobs);
        if (record) yield record;
      }
    }
  }
  yield* writeStream({ format: BACKUP_FORMAT_V2, version: BACKUP_STREAM_VERSION, exportedAt: isoTime(now) }, records());
}

const within = (path, root) => root === '/' || path === root || path.startsWith(`${root}/`);

/**
 * Does a row that is not a file belong to a project? Other modules opt in by putting the
 * workspace id in the key as its own `:` part, or as `workspaceId` in the value.
 */
export function belongsToWorkspace(key, value, workspaceId) {
  return key.split(':').includes(workspaceId) || value?.workspaceId === workspaceId;
}

/** Every app a project refers to, in its windows, tabs and recent files. */
function appsOfWorkspace(workspace) {
  const items = [...(workspace?.layout?.windows ?? []), ...(workspace?.tabs ?? []), ...(workspace?.recent ?? [])];
  return new Set(items.map((item) => item?.appId).filter((id) => typeof id === 'string'));
}

function pathsOfWorkspace(workspace) {
  const items = [...(workspace?.layout?.windows ?? []), ...(workspace?.tabs ?? []), ...(workspace?.recent ?? [])];
  return [...new Set([...items.map((item) => item?.path), ...(workspace?.pins ?? [])].filter((path) => typeof path === 'string' && path))];
}

/** Yield one project as a stream that can be added to another desktop without replacing it. */
export async function* exportWorkspaceStream(store, workspaceId, { now = () => Date.now(), blobs = null } = {}) {
  const workspace = (await store.get(DESKTOP, WORKSPACES_KEY))?.items?.[workspaceId];
  if (!workspace) throw new BackupError('NOT_FOUND', 'That project no longer exists.');
  const inside = (path) => workspace.roots.some((root) => within(path, root));
  const apps = appsOfWorkspace(workspace);

  async function* records() {
    if (await store.get(SETTINGS, DISK_FOLDER_KEY) && workspace.roots.some((root) => within(root, '/apps') || root === '/')) {
      yield { type: 'omitted', reason: 'connected-folder', path: '/apps' };
    }
    for (const key of (await store.keys(FILES, 'fs:/')).sort()) {
      if (!inside(key.slice(3))) continue;
      const record = await rowToRecord(FILES, key, await store.get(FILES, key), blobs);
      if (record) yield record;
    }
    const versions = [];
    for (const storeName of [KV, SETTINGS, DESKTOP]) {
      for (const key of (await store.keys(storeName)).sort()) {
        if (skipsExport(storeName, key) || key.startsWith(HISTORY_DATA_PREFIX) || (storeName === DESKTOP && key === WORKSPACES_KEY)) continue;
        if (key.startsWith(HISTORY_META_PREFIX)) {
          if (!inside(key.slice(HISTORY_META_PREFIX.length))) continue;
        } else if (/^(pkg|pkg-bundle|app):/.test(key)) {
          if (![...apps].some((slug) => ownsAppRow(slug, key))) continue;
        } else if (!belongsToWorkspace(key, await store.get(storeName, key), workspaceId)) continue;
        const record = await rowToRecord(storeName, key, await store.get(storeName, key), blobs);
        if (!record) continue;
        if (key.startsWith(HISTORY_META_PREFIX)) versions.push(...record.value.versions.map((item) => item.id));
        yield record;
      }
    }
    for (const id of versions) {
      const key = HISTORY_DATA_PREFIX + id;
      const record = await rowToRecord(KV, key, await store.get(KV, key), blobs);
      if (record) yield record;
    }
  }
  yield* writeStream({ format: WORKSPACE_FORMAT, version: 1, exportedAt: isoTime(now), workspace: cloneJsonSafe(workspace) }, records());
}

const packageSlug = (id) => `pkg-${id.replace(/\./g, '-')}`;
function ownsAppRow(slug, key) {
  const [kind, id] = key.split(':');
  return kind === 'app' ? id === slug : packageSlug(id) === slug;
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

/* -------------------------------------------------------------------------- */
/*                         Step 1: open and check a backup                    */
/* -------------------------------------------------------------------------- */

/** Why a row cannot be restored, or null. Such rows are left out and reported. */
function findDamage(storeName, key, value) {
  if (storeName !== FILES) return null;
  if (!isPlainObject(value)) return 'not a file record';
  if (!key.startsWith('fs:/')) return key.startsWith('fs:trash') ? null : 'unknown file key';
  try {
    if (normalizePath(value.path) !== value.path || key !== `fs:${value.path}`) return 'its name does not match its place';
  } catch {
    return 'invalid name';
  }
  if (value.type === 'folder') return null;
  if (value.type !== 'file') return 'unknown kind of item';
  if (value.encoding !== BLOB_ENCODING && typeof value.content !== 'string') return 'its contents are missing';
  if (value.encoding === 'base64' && !/^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(value.content)) return 'its contents are damaged';
  return null;
}

/** Collects what a backup holds while it is checked, without keeping file contents. */
function createInspector() {
  const seen = new Set();
  const counts = { desktop: 0, settings: 0, kv: 0, files: 0 };
  const paths = new Set();
  const damaged = [];
  const packages = new Map();
  const bundles = new Set();
  const userApps = new Set();
  const jobs = [];
  let fileBytes = 0;
  let largeBytes = 0;
  let subscribed = [];
  let workspaces = [];
  return {
    skip: new Set(),
    add(record, { size, blob = false }) {
      const { store: storeName, key, value } = record;
      const id = `${storeName}\0${key}`;
      if (!STORE_SET.has(storeName) || !isSafeKey(key) || skipsExport(storeName, key)) return this.skip.add(id);
      if (seen.has(id)) throw new BackupError('INVALID_FORMAT', 'Duplicate backup item.');
      seen.add(id);
      const damage = findDamage(storeName, key, value);
      if (damage) {
        damaged.push({ item: value?.path ?? key, reason: damage });
        return this.skip.add(id);
      }
      counts[storeName] += 1;
      if (blob) largeBytes += size;
      if (storeName === FILES && key.startsWith('fs:/')) {
        paths.add(value.path);
        if (value.type === 'file') fileBytes += Number(value.size) || 0;
      } else if (storeName === DESKTOP) {
        if (key === DESKTOP_STATE && Array.isArray(value?.subscribed)) subscribed = value.subscribed.filter((slug) => typeof slug === 'string');
        else if (key === WORKSPACES_KEY && isPlainObject(value?.items)) workspaces = Object.values(value.items).filter(isPlainObject);
        else if (key.startsWith('pkg:')) packages.set(key.slice(4), value);
        else if (key.startsWith('pkg-bundle:')) bundles.add(key.slice(11));
        else if (key.startsWith('app:')) userApps.add(key.slice(4));
      } else if (storeName === KV && key.startsWith('job:')) jobs.push(key.slice(4));
      return undefined;
    },
    get: () => ({ counts, paths, damaged, packages, bundles, userApps, jobs, fileBytes, largeBytes, subscribed, workspaces }),
  };
}

async function readInput(input) {
  const binary = ArrayBuffer.isView(input) || input instanceof ArrayBuffer || input instanceof Blob || Boolean(input?.[Symbol.asyncIterator]);
  if (typeof input === 'string' || (isPlainObject(input) && !binary)) return { json: input };
  let bytes = input;
  if (ArrayBuffer.isView(input) && !(input instanceof Uint8Array)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (input?.[Symbol.asyncIterator]) bytes = await collectBackupStream(input);
  if (!(bytes instanceof Uint8Array) && !(bytes instanceof Blob)) throw new BackupError('INVALID_FORMAT', 'No readable backup file provided.');
  if (await isStream(bytes)) return { stream: bytes };
  if (bytes instanceof Uint8Array) return { json: new TextDecoder().decode(bytes) };
  return { json: await bytes.text() };
}

/**
 * Check a backup completely without changing anything. Accepts a File, bytes, JSON text or object,
 * in any format since phygineer-backup@1. Throws BackupError when the file cannot be trusted.
 * `installedApps` are the app slugs of this desktop, used to report what will be missing.
 */
export async function openBackup(input, { installedApps = null, blobs = null, onProgress, signal } = {}) {
  const read = await readInput(input);
  const inspector = createInspector();
  let opened;
  if (read.json !== undefined) {
    const backup = parseBackup(read.json);
    for (const storeName of STORES) {
      for (const [key, value] of Object.entries(backup.stores[storeName])) inspector.add({ store: storeName, key, value }, { size: 0 });
    }
    opened = {
      kind: 'full', format: BACKUP_FORMAT, exportedAt: backup.exportedAt, verified: false, omitted: [], workspace: null,
      async *records() {
        for (const storeName of STORES) for (const [key, value] of Object.entries(backup.stores[storeName])) yield { store: storeName, key, value };
      },
    };
  } else {
    const checked = await checkStream(read.stream, {
      onProgress, signal,
      onRecord: (record, { size }) => {
        if (record.type === 'entry' && record.store === FILES && record.value?.encoding === BLOB_ENCODING) {
          throw new BackupError('INVALID_FORMAT', 'Binary files must include their payload in a streaming backup.');
        }
        inspector.add(record, { size, blob: record.type === 'blob-meta' });
      },
    });
    const { header } = checked;
    const workspace = header.format === WORKSPACE_FORMAT;
    if (!workspace && header.format !== BACKUP_FORMAT_V2) throw new BackupError('INVALID_FORMAT', 'This file is not a Phygineer streaming backup.');
    if (header.version !== (workspace ? 1 : BACKUP_STREAM_VERSION)) {
      throw new BackupError('UNSUPPORTED_VERSION', `Unsupported backup version: ${String(header.version)}.`);
    }
    if (workspace && !(isPlainObject(header.workspace) && isSafeKey(header.workspace.id) && validRoots(header.workspace.roots))) {
      throw new BackupError('INVALID_FORMAT', 'This project backup has no valid project record.');
    }
    opened = {
      kind: workspace ? 'workspace' : 'full', format: header.format, verified: checked.verified, omitted: checked.omitted,
      exportedAt: typeof header.exportedAt === 'string' ? header.exportedAt : null,
      workspace: workspace ? header.workspace : null, records: checked.records,
    };
  }
  const found = inspector.get();
  if (found.largeBytes && !blobs) throw new BackupError('UNAVAILABLE', 'Restoring large files needs blob storage.');
  const { skip } = inspector;
  const { records } = opened;
  return {
    ...opened,
    async *records() {
      for await (const record of records()) if (!skip.has(`${record.store}\0${record.key}`)) yield record;
    },
    found,
    summary: {
      exportedAt: opened.exportedAt,
      counts: found.counts,
      apps: found.subscribed.length,
      projects: opened.workspace ? 1 : found.workspaces.length,
      fileBytes: found.fileBytes,
      totalEntries: Object.values(found.counts).reduce((sum, count) => sum + count, 0),
    },
    report: buildReport(opened, found, installedApps),
  };
}

function validRoots(roots) {
  try {
    return Array.isArray(roots) && roots.length > 0 && roots.every((root) => normalizePath(root) === root);
  } catch {
    return false;
  }
}

/** What will not work after a restore: files, apps and permissions that are not in the backup. */
function buildReport(opened, found, installedApps) {
  const projects = opened.workspace ? [opened.workspace] : found.workspaces;
  const missingFiles = [...new Set(projects.flatMap(pathsOfWorkspace))].filter((path) => !found.paths.has(path)).sort();
  const packageApps = [];
  const missingApps = new Set();
  const permissions = [];
  for (const [id, record] of found.packages) {
    if (found.bundles.has(`${id}:${record?.activeVersion}`)) packageApps.push(packageSlug(id));
    else missingApps.add(record?.activeManifest?.title ?? id);
    const wanted = record?.activeManifest?.permissions;
    if (Array.isArray(wanted) && wanted.length) permissions.push({ app: record.activeManifest.title ?? id, permissions: wanted });
  }
  if (installedApps) {
    const have = new Set([...installedApps, ...found.userApps, ...packageApps]);
    for (const slug of [...found.subscribed, ...projects.flatMap((project) => [...appsOfWorkspace(project)])]) {
      if (!have.has(slug) && ![...found.packages.keys()].some((id) => packageSlug(id) === slug)) missingApps.add(slug);
    }
  }
  return {
    missingFiles,
    missingApps: [...missingApps].sort(),
    permissions,
    damaged: found.damaged,
    omitted: opened.omitted.map(({ reason, path }) => ({ reason, path: String(path ?? '') })),
    credentials: 'Sign-in keys and agent access are never in a backup. Add them again if this is a new browser.',
  };
}

/* -------------------------------------------------------------------------- */
/*                         Steps 2 and 3: stage and swap                      */
/* -------------------------------------------------------------------------- */

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** Restored jobs wait for the person: work queued on another desktop must not start by itself. */
function importValue(storeName, key, value) {
  if (storeName === KV && key.startsWith('job:') && isPlainObject(value)) {
    const state = value.state === 'running' || value.state === 'queued' ? 'paused' : value.state;
    return { ...value, state, owner: null, attemptId: null };
  }
  return value;
}

async function discardStage(store, blobs, journal) {
  const keys = await store.keys(KV, `${RESTORE_STAGE_PREFIX}${journal.id}:`);
  await store.batch(keys.map((key) => ({ type: 'delete', store: KV, key })));
  for (const id of journal.blobIds ?? []) await blobs?.remove(id);
  await store.delete(SETTINGS, RESTORE_JOURNAL_KEY);
}

/** Step 3. Safe to run again after a crash: everything it needs is in the journal and the stage. */
async function swapIn(store, journal) {
  const merges = [
    { store: SETTINGS, key: RESTORE_JOURNAL_KEY, change: () => undefined },
    { store: SETTINGS, key: RESTORE_REPORT_KEY, change: () => journal.outcome },
  ];
  if (journal.workspace) {
    merges.push({
      store: DESKTOP,
      key: WORKSPACES_KEY,
      change: (current) => {
        const envelope = isPlainObject(current) ? current : { schema: 1, rev: 0, activeId: null, items: {}, tombstones: {}, writeId: null };
        return {
          ...envelope,
          rev: (Number(envelope.rev) || 0) + 1,
          writeId: journal.id,
          activeId: envelope.activeId ?? journal.workspace.id,
          items: { ...envelope.items, [journal.workspace.id]: journal.workspace },
        };
      },
    });
  }
  await store.promote({
    stageStore: KV,
    stagePrefix: `${RESTORE_STAGE_PREFIX}${journal.id}:`,
    removes: journal.mode === 'full' ? (storeName, key) => !isLocalOnlyKey(storeName, key) : undefined,
    merges,
  });
}

/** Tell other tabs that what they hold in memory is out of date. */
function announce(outcome) {
  if (typeof window === 'undefined' || typeof BroadcastChannel !== 'function') return;
  const channel = new BroadcastChannel(RESTORE_CHANNEL);
  channel.postMessage({ type: 'restored', mode: outcome.mode, from: RESTORE_TAB_ID });
  channel.close();
}

/**
 * Run once at startup, before saved state is read. Returns null when there was nothing to do,
 * `{action: 'discarded'|'completed'}` after an interrupted restore, or `{action: 'active'}` while
 * another tab is still restoring.
 */
export async function recoverRestore({ store, blobs = null }) {
  if (!(await store.get(SETTINGS, RESTORE_JOURNAL_KEY))) return null;
  const result = await tryStorageLock('restore', async () => {
    const journal = await store.get(SETTINGS, RESTORE_JOURNAL_KEY);
    if (!journal) return null;
    if (journal.status === 'ready') {
      await swapIn(store, journal);
      return { action: 'completed', outcome: journal.outcome };
    }
    await discardStage(store, blobs, journal);
    return { action: 'discarded' };
  });
  return result.ran ? result.value : { action: 'active' };
}

const STAGE_BATCH_BYTES = 4 * 1024 * 1024;

/**
 * Restore a backup from openBackup(). A full backup replaces the desktop. A project backup is added
 * next to what is there: when its folder or id is taken it gets a new one, so nothing is overwritten.
 */
export async function restoreBackup(store, opened, {
  confirmed = false, confirmFn = null, settings = null, state = null, blobs = null, onProgress = () => {}, signal, hooks = {},
} = {}) {
  const { summary, report } = opened;
  const effectiveSettings =
    settings ??
    (state && typeof state.get === 'function' ? state.get().settings : null) ??
    (await store.get(SETTINGS, USER_SETTINGS_KEY));

  if (!confirmed && opened.kind === 'full' && shouldConfirmOverwritingImports(effectiveSettings)) {
    if (typeof confirmFn !== 'function') return { imported: false, cancelled: true, reason: 'confirmation-required', summary, report };
    const { counts, apps } = summary;
    const s = (count) => (count === 1 ? '' : 's');
    const accepted = await confirmFn({
      backup: opened,
      summary,
      report,
      message: `Importing this backup will overwrite your desktop (${apps} app${s(apps)}, ${counts.kv} app data record${s(counts.kv)}, ${counts.files} file item${s(counts.files)}).`,
    });
    if (!accepted) return { imported: false, cancelled: true, reason: 'cancelled', summary, report };
  }

  await requireRoom(opened.found.largeBytes + opened.found.fileBytes);
  const lock = await tryStorageLock('restore', () => withStorageLock('files', () => runRestore(store, opened, { blobs, onProgress, signal, hooks })));
  if (!lock.ran) throw new BackupError('BUSY', 'Another tab is restoring a backup. Wait for it to finish.');
  const outcome = lock.value;

  if (opened.kind === 'full' && state && typeof state.update === 'function') {
    const reloaded = await loadState(store);
    await state.update(() => reloaded);
  }
  announce(outcome);
  // Large files of the replaced desktop are no longer referenced. Failing here only delays cleanup.
  if (blobs) await recoverBlobs({ store, blobs }).catch(() => {});
  return { imported: true, cancelled: false, summary, report: { ...report, skipped: outcome.skipped }, workspace: outcome.workspace };
}

async function runRestore(store, opened, { blobs, onProgress, signal, hooks }) {
  const id = newId();
  const stale = await store.get(SETTINGS, RESTORE_JOURNAL_KEY);
  if (stale) await discardStage(store, blobs, stale); // Left by a tab that closed after startup recovery.

  const plan = opened.kind === 'workspace' ? await planWorkspace(store, opened, id) : null;
  const total = summaryTotal(opened);
  const journal = { id, status: 'staging', mode: opened.kind, startedAt: isoTime(Date.now), blobIds: [] };
  await store.set(SETTINGS, RESTORE_JOURNAL_KEY, journal);
  try {
    let batch = [];
    let batchBytes = 0;
    let row = 0;
    const flush = async () => {
      await store.batch(batch);
      batch = [];
      batchBytes = 0;
    };
    const stage = async (storeName, key, value) => {
      batch.push({ type: 'set', store: KV, key: `${RESTORE_STAGE_PREFIX}${id}:${String(row++).padStart(9, '0')}`, value: { store: storeName, key, value } });
      batchBytes += (typeof value === 'string' ? value.length : value?.content?.length ?? 0) + 512;
      if (batchBytes >= STAGE_BATCH_BYTES || batch.length >= 500) await flush();
    };
    let done = 0;
    for await (const record of opened.records()) {
      signal?.throwIfAborted();
      let value = importValue(record.store, record.key, cloneJsonSafe(record.value));
      if (record.blob) {
        const blobId = `restore-${newId()}`;
        // Named in the journal first, so a crash during the copy still finds it.
        journal.blobIds.push(blobId);
        await store.set(SETTINGS, RESTORE_JOURNAL_KEY, journal);
        await blobs.stage(record.blob, { id: blobId });
        await blobs.commit(blobId);
        value = { ...value, content: blobId };
      }
      const target = plan ? plan.place(record.store, record.key, value) : { key: record.key, value };
      if (target) await stage(record.store, target.key, target.value);
      done += 1;
      await hooks.afterRow?.(done);
      onProgress({ phase: 'copying', done, total });
    }
    for (const folder of plan?.folders() ?? []) await stage(FILES, `fs:${folder.path}`, folder);
    await flush();
    signal?.throwIfAborted();
    journal.status = 'ready';
    journal.workspace = plan?.workspace ?? null;
    journal.outcome = {
      at: isoTime(Date.now), mode: opened.kind, exportedAt: opened.exportedAt,
      skipped: plan?.skipped ?? [], workspace: plan ? { id: plan.workspace.id, name: plan.workspace.name, roots: plan.workspace.roots } : null,
    };
    await store.set(SETTINGS, RESTORE_JOURNAL_KEY, journal);
  } catch (err) {
    await discardStage(store, blobs, journal).catch(() => {}); // Startup recovery tries again.
    throw err;
  }
  await hooks.beforeSwap?.();
  onProgress({ phase: 'finishing', done: total, total });
  try {
    await swapIn(store, journal);
  } catch (err) {
    await discardStage(store, blobs, journal).catch(() => {});
    throw err;
  }
  return journal.outcome;
}

const summaryTotal = (opened) => opened.summary.totalEntries;

/** Decide where each row of a project goes, so that nothing already on this desktop is replaced. */
async function planWorkspace(store, opened, restoreId) {
  const taken = new Set();
  for (const storeName of STORES) for (const key of await store.keys(storeName)) taken.add(`${storeName}\0${key}`);
  const livePaths = [...taken].filter((id) => id.startsWith(`${FILES}\0fs:/`)).map((id) => id.slice(FILES.length + 4));
  const busy = (path) => livePaths.some((live) => live.startsWith(`${path}/`)) || taken.has(`${KV}\0${HISTORY_META_PREFIX}${path}`);
  const occupied = (path) => livePaths.includes(path) || busy(path);

  const { workspace } = opened;
  const moves = [];
  for (const root of [...workspace.roots].sort((a, b) => a.length - b.length)) {
    if (moves.some((move) => within(root, move.from))) continue;
    const base = root === '/' ? `/Restored ${String(workspace.name).replace(/[\\/\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80) || 'project'}` : root;
    let to = base;
    // An existing empty folder can be used; a file or a folder with something in it cannot.
    const single = opened.found.paths.has(root) && opened.found.paths.size === 1;
    if (root === '/' || single ? occupied(to) : busy(to)) {
      for (let n = 1; occupied(to); n++) to = `${base} (restored${n > 1 ? ` ${n}` : ''})`;
    }
    moves.push({ from: root, to });
  }
  const placePath = (path) => {
    const move = moves.find((item) => within(path, item.from));
    if (!move) return path;
    return move.from === '/' ? (path === '/' ? move.to : move.to + path) : move.to + path.slice(move.from.length);
  };

  const envelope = await store.get(DESKTOP, WORKSPACES_KEY);
  const known = envelope?.items?.[workspace.id] || envelope?.tombstones?.[workspace.id] !== undefined;
  const suffix = restoreId.slice(0, 8);
  const ids = new Map([[workspace.id, known ? `ws_${newId()}` : workspace.id]]);
  // Job ids move with the project, or a second copy would share its jobs with the first.
  if (known) for (const id of opened.found.jobs) ids.set(id, `${id}~${suffix}`);
  const versionId = (id) => `${id}~${suffix}`;
  const rewrite = (value) => {
    if (typeof value === 'string') return ids.get(value) ?? (value.startsWith('/') && value.length <= 512 ? placePath(value) : value);
    if (Array.isArray(value)) return value.map(rewrite);
    if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
    return value;
  };
  const skipped = [];
  const placed = new Set();
  const at = Date.now();

  return {
    skipped,
    workspace: { ...rewrite(workspace), id: ids.get(workspace.id), rev: 1 },
    place(storeName, key, value) {
      if (storeName === FILES) {
        if (!key.startsWith('fs:/') || !moves.some((move) => within(value.path, move.from))) return null;
        const path = placePath(value.path);
        placed.add(path);
        return { key: `fs:${path}`, value: { ...value, path, name: baseName(path), parent: parentPath(path) } };
      }
      if (key.startsWith(HISTORY_META_PREFIX)) {
        const path = placePath(key.slice(HISTORY_META_PREFIX.length));
        return { key: HISTORY_META_PREFIX + path, value: { ...value, path, versions: value.versions.map((item) => ({ ...item, id: versionId(item.id) })) } };
      }
      if (key.startsWith(HISTORY_DATA_PREFIX)) return { key: HISTORY_DATA_PREFIX + versionId(key.slice(HISTORY_DATA_PREFIX.length)), value };
      if (/^(pkg|pkg-bundle|app):/.test(key)) {
        // The person decides again what a package from a shared project may do.
        const clean = key.startsWith('pkg:') ? { ...value, grantedPermissions: [] } : value;
        const owner = key.split(':').slice(0, 2).join(':').replace('pkg-bundle:', 'pkg:');
        if (taken.has(`${storeName}\0${owner}`)) {
          if (key === owner) skipped.push({ item: value?.activeManifest?.title ?? value?.title ?? key, reason: 'already installed here' });
          return null;
        }
        return { key, value: clean };
      }
      if (storeName === DESKTOP && (key === DESKTOP_STATE || key === WORKSPACES_KEY) || (storeName === SETTINGS && key === USER_SETTINGS_KEY)) return null;
      const next = key.split(':').map((part) => ids.get(part) ?? part).join(':');
      if (taken.has(`${storeName}\0${next}`)) {
        skipped.push({ item: next, reason: 'this desktop already has it' });
        return null;
      }
      return { key: next, value: rewrite(value) };
    },
    /** Folders above and at each root that neither the backup nor this desktop has. */
    folders() {
      const out = [];
      for (const { to } of moves) {
        for (let path = placed.has(to) ? parentPath(to) : to; path && path !== '/'; path = parentPath(path)) {
          if (placed.has(path) || livePaths.includes(path)) continue;
          placed.add(path);
          out.push({
            path, name: baseName(path), parent: parentPath(path), type: 'folder', mime: 'inode/directory',
            size: 0, encoding: null, content: null, createdAt: at, updatedAt: at,
          });
        }
      }
      return out;
    },
  };
}

/** Import a full backup in any supported format. Project backups are added by restoreBackup(). */
export async function importBackupStream(store, input, options = {}) {
  return importBackup(store, input, options);
}
