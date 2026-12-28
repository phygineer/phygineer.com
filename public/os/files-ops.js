/*
 * Pure file operation helpers for bulk moves, Open With memory, and collisions.
 * No DOM or IndexedDB at import time.
 */
import { baseName, joinPath, normalizePath, parentPath } from './fs.js';

export const COLLISION_RENAME = 'rename';
export const COLLISION_SKIP = 'skip';
export const COLLISION_ERROR = 'error';

export function splitStemExt(name) {
  const value = String(name || '');
  const dot = value.lastIndexOf('.');
  if (dot <= 0 || dot === value.length - 1) return { stem: value, ext: '' };
  return { stem: value.slice(0, dot), ext: value.slice(dot) };
}

/**
 * Choose a destination path that does not collide with existing names in the folder.
 * First collision becomes "name (2).ext", then (3), and so on.
 */
export function nextAvailableName(desiredName, taken) {
  const names = taken instanceof Set ? taken : new Set(taken || []);
  if (!names.has(desiredName)) return desiredName;
  const { stem, ext } = splitStemExt(desiredName);
  let n = 2;
  let candidate = `${stem} (${n})${ext}`;
  while (names.has(candidate)) {
    n += 1;
    candidate = `${stem} (${n})${ext}`;
  }
  return candidate;
}

export function destinationPath(folderPath, fileName) {
  return joinPath(normalizePath(folderPath || '/'), fileName);
}

export function openWithMemoryKey(record) {
  const name = String(record?.name || record?.path || '');
  const base = name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name;
  const { ext } = splitStemExt(base.toLowerCase());
  const mime = String(record?.mime || '').split(';')[0].trim().toLowerCase();
  return ext || mime || '*';
}

export function createOpenWithMemory(initial = {}) {
  const map = new Map(Object.entries(initial || {}));
  return {
    remember(record, appId) {
      const key = openWithMemoryKey(record);
      const id = String(appId || '').trim();
      if (!key || !id) return;
      map.set(key, id);
    },
    recall(record) {
      return map.get(openWithMemoryKey(record)) || null;
    },
    toJSON() {
      return Object.fromEntries(map);
    },
  };
}

function asConflictReport(src, dest, err) {
  return {
    ok: false,
    path: src,
    dest,
    code: err?.code || 'unavailable',
    message: err?.message || 'Move failed',
  };
}

/**
 * Move many items into destFolder. Collisions never overwrite unless requested.
 * Partial failure leaves already-moved items in place and reports the rest.
 */
export async function bulkMove(fs, sources, destFolder, { onCollision = COLLISION_RENAME } = {}) {
  if (!fs || typeof fs.move !== 'function') {
    throw new TypeError('bulkMove() requires fs.move');
  }
  const dest = normalizePath(destFolder || '/');
  const paths = [...new Set((Array.isArray(sources) ? sources : []).map((item) => normalizePath(item)))];
  const listing = typeof fs.list === 'function' ? await fs.list(dest).catch(() => []) : [];
  const taken = new Set(listing.map((item) => item.name));
  const moved = [];
  const skipped = [];
  const failed = [];
  const collisions = [];

  for (const src of paths) {
    const name = baseName(src);
    if (parentPath(src) === dest && name) {
      skipped.push({ path: src, reason: 'already-there' });
      continue;
    }
    let destName = name;
    let destPath = destinationPath(dest, destName);
    let existed = taken.has(destName);
    if (existed) {
      collisions.push({ path: src, dest: destPath, name: destName });
      if (onCollision === COLLISION_SKIP) {
        skipped.push({ path: src, reason: 'collision', dest: destPath });
        continue;
      }
      if (onCollision === COLLISION_ERROR) {
        failed.push({
          ok: false,
          path: src,
          dest: destPath,
          code: 'EEXIST',
          message: `Destination already exists: ${destPath}`,
        });
        continue;
      }
      destName = nextAvailableName(name, taken);
      destPath = destinationPath(dest, destName);
    }
    try {
      const meta = await fs.move(src, destPath, { overwrite: false, createParents: true });
      taken.add(destName);
      moved.push({ path: src, dest: meta?.path || destPath, renamed: existed });
    } catch (err) {
      failed.push(asConflictReport(src, destPath, err));
    }
  }

  return {
    dest,
    moved,
    skipped,
    failed,
    collisions,
    ok: failed.length === 0,
    partial: moved.length > 0 && failed.length > 0,
  };
}

/** Built-in app that usually opens a file of this type. */
export function defaultAppForFile(record) {
  const name = String(record?.name || record?.path || '').toLowerCase();
  const mime = String(record?.mime || '').toLowerCase();
  if (name.endsWith('.videoproject')) return 'video-studio';
  if (name.endsWith('.audioproject')) return 'audio-studio';
  if (name.endsWith('.song.json') || name.endsWith('.mid') || name.endsWith('.midi')) return 'music-composer';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf-studio';
  if (mime.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif|bmp|heic)$/.test(name)) return 'image-studio';
  if (mime.startsWith('audio/') || /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/.test(name)) return 'audio-studio';
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/.test(name)) return 'video-studio';
  if (mime === 'text/csv' || /\.(csv|tsv|physheet)$/.test(name)) return 'sheets';
  if (name.endsWith('.phyboard')) return 'project-board';
  if (mime === 'application/zip' || name.endsWith('.zip')) return 'archive-manager';
  if (/\.(html?|css|js|mjs|ts|tsx|jsx)$/.test(name)) return 'code-studio';
  if (mime === 'text/markdown' || /\.(md|markdown|txt)$/.test(name)) return 'notes';
  return null;
}

export function summarizeBulkResult(result) {
  const moved = result.moved?.length || 0;
  const failed = result.failed?.length || 0;
  const skipped = result.skipped?.length || 0;
  if (failed && moved) {
    return `Moved ${moved}, ${failed} failed, ${skipped} skipped. Original files that failed were not deleted.`;
  }
  if (failed && !moved) return result.failed[0]?.message || 'Could not move items';
  if (moved) return `Moved ${moved} ${moved === 1 ? 'item' : 'items'}`;
  if (skipped) return 'Nothing to move';
  return 'No items selected';
}
