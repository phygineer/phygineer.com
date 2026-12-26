/*
 * Storage trouble in words a person can act on: full storage, storage the browser cleared,
 * and folders that went away. Pure module: no DOM or IndexedDB access at import time.
 */
import { SETTINGS } from './keys.js';
import { isSecretKey } from './backup-format.js';

export const PROFILE_MARKER_KEY = 'profile:marker';
const LOCAL_MARKER = 'phygineer:profile-marker';
const MiB = 1024 * 1024;

const PROBLEMS = {
  quota: {
    title: 'Storage is full',
    message: 'The browser has no room left for Phygineer. Nothing you had saved was changed.',
    steps: ['Empty Trash in Files, or delete files you no longer need.', 'Export a backup first if you want to keep a copy.', 'Free some space on this computer, then try again.'],
  },
  permission: {
    title: 'The folder needs your permission',
    message: 'The browser no longer allows Phygineer to use that folder. The files in it are untouched.',
    steps: ['Open Settings, then Storage.', 'Select Reconnect folder and allow access.'],
  },
  detached: {
    title: 'The folder is not available',
    message: 'The folder was moved, renamed or deleted, or its drive is disconnected.',
    steps: ['Reconnect the drive or put the folder back where it was.', 'Then select Reconnect folder in Settings, Storage.', 'Or choose another folder there.'],
  },
  evicted: {
    title: 'Saved data is missing',
    message: 'The browser cleared Phygineer’s saved data on this device. This can happen when a disk is nearly full or site data is cleared.',
    steps: ['Restore your latest backup file.', 'Then turn on persistent storage to protect it.'],
  },
  unavailable: {
    title: 'Storage is not available',
    message: 'This browser is not letting Phygineer save data.',
    steps: ['Leave private browsing, or allow site data for this site.', 'Close other Phygineer tabs and reload.'],
  },
  unknown: {
    title: 'Something went wrong',
    message: 'The last action did not finish.',
    steps: ['Try again.', 'If it keeps happening, export a backup and reload this tab.'],
  },
};

/** Turn any storage error into `{code, title, message, steps, detail}`. */
export function describeStorageError(err) {
  const name = err?.name;
  const code = err?.code;
  let kind = 'unknown';
  if (name === 'QuotaExceededError' || code === 'ENOSPC' || code === 'quota') kind = 'quota';
  else if (code === 'ELOCKED') kind = err.reason === 'missing' ? 'detached' : 'permission';
  else if (name === 'NotAllowedError' || code === 'EACCES') kind = 'permission';
  else if (code === 'detached') kind = 'detached';
  else if (name === 'InvalidStateError' || name === 'UnknownError' || name === 'SecurityError') kind = 'unavailable';
  return { code: kind, ...PROBLEMS[kind], detail: String(err?.message ?? '') };
}

export const describeProblem = (kind) => ({ code: kind, ...(PROBLEMS[kind] ?? PROBLEMS.unknown), detail: '' });

/** Throw a quota error before starting work that cannot fit. An unknown quota is allowed through. */
export async function requireRoom(bytes, storage = globalThis.navigator?.storage) {
  const estimate = await storage?.estimate?.().catch(() => null);
  if (!Number.isFinite(estimate?.quota) || !Number.isFinite(estimate?.usage)) return;
  const free = estimate.quota - estimate.usage;
  if (free >= bytes) return;
  throw Object.assign(
    new Error(`This needs about ${Math.ceil(bytes / MiB)} MB, and the browser has ${Math.max(0, Math.floor(free / MiB))} MB left.`),
    { name: 'QuotaExceededError', code: 'quota' },
  );
}

/**
 * Find out whether the browser cleared our data since the last visit. A small marker is kept both
 * in localStorage and in IndexedDB; only the second one missing means the data went away.
 * Browsers that clear both at once look like a first visit, so this can miss an eviction.
 */
export async function checkEviction({ store, local = globalThis.localStorage, now = () => Date.now() }) {
  const saved = await store.get(SETTINGS, PROFILE_MARKER_KEY);
  let seen = null;
  try {
    seen = local?.getItem(LOCAL_MARKER) ?? null;
  } catch {
    /* Blocked: treat as a first visit. */
  }
  const evicted = Boolean(seen && !saved);
  const id = saved?.id ?? `${now()}`;
  if (!saved) await store.set(SETTINGS, PROFILE_MARKER_KEY, { id, at: now() });
  try {
    local?.setItem(LOCAL_MARKER, id);
  } catch {
    /* Not needed to run. */
  }
  return { evicted };
}

/** Is a picked folder usable now: 'ok', 'permission' or 'detached'. Never prompts. */
export async function checkFolder(handle) {
  const allowed = await handle.queryPermission?.({ mode: 'readwrite' }).catch(() => 'prompt');
  if (allowed && allowed !== 'granted') return 'permission';
  try {
    for await (const entry of handle.entries()) { void entry; break; }
    return 'ok';
  } catch (err) {
    return err?.name === 'NotAllowedError' ? 'permission' : 'detached';
  }
}

/** What uses the space: counts and sizes only, never contents or the names of credentials. */
export async function measureUsage(store, storage = globalThis.navigator?.storage) {
  const groups = { files: { count: 0, bytes: 0 }, trash: { count: 0, bytes: 0 }, versions: { count: 0, bytes: 0 }, apps: { count: 0, bytes: 0 } };
  const add = (group, bytes) => { groups[group].count += 1; groups[group].bytes += Number(bytes) || 0; };
  await store.scan('files', 'fs:', (key, entry) => {
    if (entry?.type !== 'file' || (key.startsWith('fs:trash:'))) return;
    add(key.startsWith('fs:trash-item:') ? 'trash' : 'files', entry.size);
  });
  await store.scan('kv', '', (key, value) => {
    if (isSecretKey(key)) return;
    if (key.startsWith('history:data:')) add('versions', value?.size);
    else if (key.startsWith('kv:')) add('apps', typeof value === 'string' ? value.length : 0);
  });
  const estimate = await storage?.estimate?.().catch(() => null);
  const persisted = await storage?.persisted?.().catch(() => null);
  return { groups, usage: estimate?.usage ?? null, quota: estimate?.quota ?? null, persisted: persisted ?? null };
}
