/*
 * Backup and restore for Phygineer Web OS.
 * Pure export, validation, summary, and import logic does not touch DOM or
 * IndexedDB at import time so node:test can import it directly.
 */
import { NOTIFICATIONS_KEY } from './notifications.js';
import { DESKTOP, FILES, KV, SETTINGS, STORES } from './keys.js';
import { DISK_FOLDER_KEY } from './disk-fs.js';
import { USER_SETTINGS_KEY, loadState } from './state.js';

export const BACKUP_FORMAT = 'phygineer-backup@1';
export const BACKUP_VERSION = 1;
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
export async function exportBackup(store, { now = () => Date.now() } = {}) {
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
  { confirmed = false, confirmFn = null, settings = null, state = null } = {},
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

  const backup = await exportBackup(store, { now });
  const name = filename || buildBackupFilename(now);
  const fileHandle = await targetHandle.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(serializeBackup(backup));
  await writable.close();

  const lastAt = await recordLastBackup(store, `folder:${targetHandle.name || 'folder'}`, now);
  return {
    ok: true,
    filename: name,
    folderName: targetHandle.name || 'Backup folder',
    lastAt,
    summary: summarizeBackup(backup),
  };
}

/* -------------------------------------------------------------------------- */
/*                           Browser file download                            */
/* -------------------------------------------------------------------------- */

/**
 * Download a backup object as a single JSON file in the browser.
 */
export async function downloadBackupFile({
  store,
  filename = null,
  now = () => Date.now(),
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  const backup = await exportBackup(store, { now });
  const name = filename || buildBackupFilename(now);
  const json = serializeBackup(backup);

  if (!doc || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return { ok: false, filename: name, backup, summary: summarizeBackup(backup) };
  }

  const blob = new Blob([json], { type: 'application/json' });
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
    summary: summarizeBackup(backup),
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
