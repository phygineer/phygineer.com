/*
 * Storage namespaces, store names, and key validation rules for Phygineer Web OS.
 * Pure module: no DOM or IndexedDB access, safe to import in Node tests.
 */

// Kept identical to public/experiment.js (SIM_KEY / SIM_VALUE_MAX).
export const APP_KEY_RE = /^[\w.:-]{1,80}$/;
export const APP_VALUE_MAX = 512 * 1024;

// Files in the Web OS file system get a larger per-file limit (16 MB) when stored inline in IndexedDB.
export const FILE_SIZE_MAX = 16 * 1024 * 1024;
// Larger binaries live in OPFS; metadata in IndexedDB becomes visible only after the blob commits.
export const FILE_BLOB_MAX = 256 * 1024 * 1024;
export const BLOB_ENCODING = 'opfs';
export const BLOB_MIGRATION_KEY = 'fs:blob-migration';
export const FS_PREFIX = 'fs:';

// Lowercase letters, digits, and hyphens; 1 to 80 characters.
export const SLUG_RE = /^[a-z0-9-]{1,80}$/;

export const KV = 'kv';
export const FILES = 'files';
export const SETTINGS = 'settings';
export const DESKTOP = 'desktop';
export const STORES = Object.freeze([KV, FILES, SETTINGS, DESKTOP]);

export const DB_NAME = 'phygineer';
export const DB_VERSION = 1;

const LEGACY_PREFIX = 'phy-sim:';

export function isValidAppKey(key) {
  return typeof key === 'string' && APP_KEY_RE.test(key);
}

export function isValidSlug(slug) {
  return typeof slug === 'string' && SLUG_RE.test(slug);
}

export function appKvKey(slug, key) {
  if (!isValidSlug(slug)) {
    throw new TypeError(`Invalid app slug: ${String(slug)}`);
  }
  if (!isValidAppKey(key)) {
    throw new TypeError(`Invalid app key: ${String(key)}`);
  }
  return `kv:${slug}:${key}`;
}

export function parseLegacyKey(localStorageKey) {
  if (typeof localStorageKey !== 'string' || !localStorageKey.startsWith(LEGACY_PREFIX)) {
    return null;
  }
  const rest = localStorageKey.slice(LEGACY_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep === -1) return null;

  const slug = rest.slice(0, sep);
  const key = rest.slice(sep + 1);
  if (!isValidSlug(slug) || !isValidAppKey(key)) return null;

  return { slug, key };
}
