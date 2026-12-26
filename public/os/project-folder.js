/*
 * User-granted project folder access for sandboxed apps.
 * The host (not the app) enforces that every list/read/write/create/rename/delete
 * stays inside the granted folder. Pure module: no DOM.
 */
import { FsError, isWithinPath, joinPath, normalizePath, parentPath, validateName } from './fs.js';

export const FOLDER_OPS = Object.freeze(['list', 'read', 'write', 'create', 'rename', 'delete']);

export class FolderGrantError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'FolderGrantError';
    this.code = code;
    if (extra.path) this.path = extra.path;
    if (extra.expected !== undefined) this.expected = extra.expected;
    if (extra.actual !== undefined) this.actual = extra.actual;
  }
}

export function normalizeGrantedFolder(rawPath) {
  const root = normalizePath(rawPath);
  if (root === '/') {
    throw new FolderGrantError('denied', 'Cannot grant the filesystem root.');
  }
  return root;
}

function relativeToRoot(root, target) {
  if (target === root) return '';
  const prefix = `${root}/`;
  if (!target.startsWith(prefix)) {
    throw new FolderGrantError('denied', 'Path is outside the granted folder.', { path: target });
  }
  return target.slice(prefix.length);
}

/**
 * Resolve a path the app asked for against one granted folder.
 * `rawPath` is relative to the grant (or empty for the folder itself).
 * Absolute paths are accepted only when they stay inside the grant.
 */
export function resolveFolderAccess(grantedRoot, rawPath, operation = 'read') {
  if (!FOLDER_OPS.includes(operation)) {
    throw new FolderGrantError('invalid_args', `Unknown folder operation: ${operation}`);
  }
  const root = normalizeGrantedFolder(grantedRoot);

  let target;
  if (rawPath === undefined || rawPath === null || rawPath === '' || rawPath === '.' || rawPath === './') {
    target = root;
  } else {
    if (typeof rawPath !== 'string') {
      throw new FolderGrantError('invalid_args', 'Path must be a string.');
    }
    if (rawPath.includes('\\') || /[\x00-\x1f\x7f]/.test(rawPath)) {
      throw new FolderGrantError('invalid_args', 'Path contains invalid characters.');
    }
    if (rawPath.startsWith('/')) {
      target = normalizePath(rawPath);
    } else {
      const parts = [];
      for (const seg of rawPath.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') {
          throw new FolderGrantError('denied', 'Path traversal is not allowed.', { path: rawPath });
        }
        validateName(seg);
        parts.push(seg);
      }
      target = parts.length ? joinPath(root, parts.join('/')) : root;
    }
  }

  if (!isWithinPath(target, root)) {
    throw new FolderGrantError('denied', 'Path is outside the granted folder.', { path: target });
  }

  if ((operation === 'write' || operation === 'create' || operation === 'delete' || operation === 'rename') && target === root) {
    if (operation === 'write' || operation === 'delete') {
      throw new FolderGrantError('denied', 'Cannot overwrite or delete the granted folder itself.', { path: target });
    }
  }

  return {
    root,
    path: target,
    relative: relativeToRoot(root, target),
    parent: target === root ? null : parentPath(target),
    operation,
  };
}

export function mapFolderWriteConflict(err, { path, expected } = {}) {
  const code = String(err?.code || '');
  if (code === 'ECONFLICT' || code === 'conflict') {
    const actual = err.actual ?? err.current?.rev ?? err.current ?? null;
    return new FolderGrantError('conflict', err.message || 'Revision conflict', {
      path,
      expected: expected ?? null,
      actual,
    });
  }
  if (code === 'EACCES') return new FolderGrantError('denied', err.message || 'Access denied', { path });
  if (code === 'ENOENT') return new FolderGrantError('not_found', err.message || 'Not found', { path });
  return err;
}

export function createFolderGrantState() {
  let root = null;
  return {
    get root() {
      return root;
    },
    grant(path) {
      root = normalizeGrantedFolder(path);
      return root;
    },
    clear() {
      root = null;
    },
    resolve(rawPath, operation) {
      if (!root) throw new FolderGrantError('denied', 'No project folder has been granted.');
      return resolveFolderAccess(root, rawPath, operation);
    },
  };
}
