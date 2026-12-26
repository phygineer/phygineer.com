import { withStorageLock } from './storage-lock.js';
/*
 * Keep the studios' folders on the real disk. The person picks one folder; each studio gets a
 * subfolder in it, and /apps/<studio> in the virtual file system reads and writes there directly.
 * Everything else stays in browser storage. Needs the File System Access API (Chrome and Edge on
 * a computer); elsewhere the base file system is used unchanged.
 *
 * External-change detection (best-effort, not a lock):
 * - Revision is `disk:<lastModified>:<size>` from the File object after a successful read/stat.
 * - Same-second, same-size edits by another program are not detected.
 * - FileSystemObserver, when present, signals that *something* changed; it does not name the file
 *   or guarantee a revision bump. Focus/visibility refresh is the fallback.
 * - Mount loss is explicit: a saved folder without permission is `ELOCKED` and never falls back
 *   to browser storage. A mid-operation permission denial is `EACCES` with the same reconnect
 *   guidance. Disconnect (`off`) is not mount loss; studio paths then use browser storage.
 */
import { SETTINGS } from './keys.js';
import { FsError, baseName, bytesToBase64, guessMime, isWithinPath, joinPath, normalizePath, parentPath, validateName } from './fs.js';

export const DISK_FOLDER_KEY = 'disk-folder';
export const DISK_TRASH_DIR = '.phygineer-trash';
const DISK_TRASH_PREFIX = 'disk-';

/** How strongly external disk edits are observed. Documented for A02/A04 consumers. */
export const DISK_CHANGE_DETECTION = Object.freeze({
  strength: 'best-effort',
  revision: 'lastModified + size',
  observer: 'FileSystemObserver when the browser provides it; otherwise refresh on window focus',
  undetected: 'external writes that keep both lastModified and size unchanged',
  mountLoss: 'ELOCKED (saved folder, permission not granted) or EACCES (denied mid-operation); no silent browser fallback while locked',
});

export function diskFileRev(file) {
  return `disk:${Number(file?.lastModified) || 0}:${Number(file?.size) || 0}`;
}
// Text and base64 reads go through messages and agents, so they keep the browser-storage limit.
const TEXT_READ_MAX = 16 * 1024 * 1024;

/** Apps whose folder can live on disk, and the name of that folder there. */
export const DISK_APPS = Object.freeze({
  'pdf-studio': 'PDF Studio',
  'image-studio': 'Image Studio',
  'audio-studio': 'Audio Studio',
  'video-studio': 'Video Studio',
  'qr-studio': 'QR Studio',
  notes: 'Notes',
});

export function isDiskSupported(win = globalThis.window) {
  return typeof win?.showDirectoryPicker === 'function';
}

function toFsError(err, path) {
  if (err instanceof FsError) return err;
  const code = {
    NotFoundError: 'ENOENT', TypeMismatchError: 'EISDIR', NotAllowedError: 'EACCES',
    NoModificationAllowedError: 'EBUSY', QuotaExceededError: 'ENOSPC', TypeError: 'EINVAL',
  }[err?.name] || 'EIO';
  const text = {
    ENOENT: `Not found: ${path}`,
    EISDIR: `That name is already used by a different kind of item: ${path}`,
    EACCES: 'The browser no longer has permission to use the folder. Reconnect it.',
    EBUSY: 'Another program is using that file.',
    ENOSPC: 'The disk is full.',
    EINVAL: `This computer does not allow that name: ${path}`,
  }[code] || err?.message || 'Disk error';
  return new FsError(code, text);
}

const guard = async (path, fn) => {
  try {
    return await fn();
  } catch (err) {
    throw toFsError(err, path);
  }
};

const isTextMime = (mime) => /^text\/|json|xml|javascript/.test(mime);

const folderMeta = (path, at = 0) => ({
  path, name: baseName(path), parent: parentPath(path), type: 'folder', mime: 'inode/directory', size: 0, encoding: null, createdAt: at, updatedAt: at,
});
const fileMeta = (path, file) => ({
  path, name: baseName(path), parent: parentPath(path), type: 'file', mime: file.type || guessMime(path),
  size: file.size, encoding: null, rev: diskFileRev(file), createdAt: file.lastModified, updatedAt: file.lastModified,
});

/** The names a folder can show: no dot files, and nothing the virtual file system cannot name. */
function isVisible(name) {
  if (name.startsWith('.')) return false;
  try {
    return validateName(name) === name;
  } catch {
    return false;
  }
}

async function readText(handle) {
  return (await handle.getFile()).text();
}

async function writeHandle(dir, name, content) {
  const isNew = !(await dir.getFileHandle(name).catch(() => null));
  const handle = await dir.getFileHandle(name, { create: true });
  let stream;
  try {
    stream = await handle.createWritable(); // Writes to the side; the file changes on close.
    await stream.write(content);
    await stream.close();
  } catch (err) {
    await stream?.abort?.().catch(() => {});
    if (isNew) await dir.removeEntry(name).catch(() => {}); // Leave no empty file behind.
    throw err;
  }
  return handle;
}

async function copyInto(source, dir, name) {
  if (source.kind === 'file') {
    await writeHandle(dir, name, await source.getFile());
    return;
  }
  const target = await dir.getDirectoryHandle(name, { create: true });
  for await (const [child, handle] of source.entries()) await copyInto(handle, target, child);
}

/**
 * Layer disk folders over a base file system.
 * `getRoot()` returns the folder handle, null when none is chosen, or throws when it is locked.
 */
export function createDiskFs(base, { getRoot, noteLoss = async () => {}, apps = DISK_APPS, now = () => Date.now(), makeId = () => crypto.randomUUID() }) {
  const listeners = new Set();
  function emit(event, fromBase = false) {
    if (fromBase && event?.path && locate(event.path)) return;
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        /* ignore */
      }
    }
  }
  if (typeof base.subscribe === 'function') {
    base.subscribe((event) => emit(event, true));
  }
  function subscribe(listener) {
    if (typeof listener !== 'function') throw new FsError('EINVAL', 'Listener must be a function');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
  /** Where a path lives: null for the base file system, or its app folder and the names below it. */
  function locate(rawPath) {
    const path = normalizePath(rawPath);
    const [top, slug, ...rest] = path.slice(1).split('/');
    if (top !== 'apps' || !slug || !Object.hasOwn(apps, slug)) return null;
    const root = getRoot(path);
    return root ? { path, root, slug, names: [apps[slug], ...rest] } : null;
  }

  async function dirAt(root, names, create = false) {
    let dir = root;
    try {
      for (const name of names) dir = await dir.getDirectoryHandle(name, { create });
    } catch (err) {
      if (err?.name === 'NotFoundError' && dir === root) {
        await noteLoss();
        getRoot(); // Throws when the whole folder is gone.
      }
      throw err;
    }
    return dir;
  }

  /** The handle at a location, or null. */
  async function handleAt({ root, names }) {
    let dir;
    try {
      dir = await dirAt(root, names.slice(0, -1));
    } catch (err) {
      if (err.name === 'NotFoundError' || err.name === 'TypeMismatchError') return null;
      throw err;
    }
    const name = names.at(-1);
    try {
      return await dir.getFileHandle(name);
    } catch (err) {
      if (err.name === 'NotFoundError') return null;
      if (err.name !== 'TypeMismatchError') throw err;
      return dir.getDirectoryHandle(name);
    }
  }
  const metaOf = async (path, handle) => (handle.kind === 'file' ? fileMeta(path, await handle.getFile()) : folderMeta(path));
  const sorted = (entries) => entries.sort((a, b) =>
    a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));

  async function stat(rawPath) {
    const at = locate(rawPath);
    if (!at) return base.stat(rawPath);
    return guard(at.path, async () => {
      const handle = await handleAt(at);
      return handle ? metaOf(at.path, handle) : null;
    });
  }

  async function mkdir(rawPath, options) {
    const at = locate(rawPath);
    if (!at) return base.mkdir(rawPath, options);
    return guard(at.path, async () => {
      if (options?.recursive === false && (await handleAt(at))) throw new FsError('EEXIST', `${at.path} already exists`);
      const existed = Boolean(await handleAt(at));
      await dirAt(at.root, at.names, true);
      const meta = folderMeta(at.path, now());
      if (!existed) emit({ type: 'create', path: at.path, rev: null });
      return meta;
    });
  }

  async function list(rawPath = '/') {
    const at = locate(rawPath);
    if (at) {
      return guard(at.path, async () => {
        const dir = await dirAt(at.root, at.names);
        const entries = [];
        for await (const [name, handle] of dir.entries()) {
          if (!isVisible(name)) continue;
          // A file can vanish between listing and reading it.
          const meta = await metaOf(joinPath(at.path, name), handle).catch(() => null);
          if (meta) entries.push(meta);
        }
        return sorted(entries);
      });
    }
    const path = normalizePath(rawPath);
    if (path !== '/' && path !== '/apps') return base.list(rawPath);
    const root = rootOrNull();
    if (!root) return base.list(rawPath);
    const present = [];
    for (const [slug, folder] of Object.entries(apps)) {
      if (await root.getDirectoryHandle(folder).catch(() => null)) present.push(folderMeta(`/apps/${slug}`));
    }
    const entries = await base.list(rawPath).catch((err) => {
      if (err.code === 'ENOENT' && present.length) return [];
      throw err;
    });
    const extra = path === '/apps' ? present : present.length ? [folderMeta('/apps')] : [];
    return sorted([...entries, ...extra.filter((e) => !entries.some((have) => have.path === e.path))]);
  }
  function rootOrNull() {
    try {
      return getRoot();
    } catch {
      return null;
    }
  }

  async function readFile(rawPath, options = {}) {
    const at = locate(rawPath);
    if (!at) return base.readFile(rawPath, options);
    return guard(at.path, async () => {
      const handle = await handleAt(at);
      if (!handle) throw new FsError('ENOENT', `File not found: ${at.path}`);
      if (handle.kind !== 'file') throw new FsError('EISDIR', `Cannot read folder as a file: ${at.path}`);
      const file = await handle.getFile();
      const meta = fileMeta(at.path, file);
      if (options.as === 'blob') return { ...meta, encoding: 'blob', content: file };
      if (file.size > TEXT_READ_MAX) throw new FsError('EFBIG', 'That file is too large to read this way. Open it in its studio.');
      return isTextMime(meta.mime)
        ? { ...meta, encoding: 'utf8', content: await file.text() }
        : { ...meta, encoding: 'base64', content: bytesToBase64(await file.arrayBuffer()) };
    });
  }

  /** Refuse when the file is no longer the revision that was reviewed. */
  async function expectRev(path, expectedRev) {
    if (expectedRev === undefined) return;
    const current = await stat(path);
    if (current?.rev !== expectedRev) throw new FsError('ECONFLICT', `Revision conflict: ${path}`, { current });
  }

  async function writeFile(rawPath, content, options = {}) {
    const at = locate(rawPath);
    if (!at) return base.writeFile(rawPath, content, options);
    return guard(at.path, async () => {
      if (at.names.length < 2) throw new FsError('EISDIR', `Cannot overwrite folder with file: ${at.path}`);
      const existing = await handleAt(at);
      if (existing && existing.kind !== 'file') throw new FsError('EISDIR', `Cannot overwrite folder with file: ${at.path}`);
      if (existing && options.overwrite === false && options.expectedRev === undefined) {
        throw new FsError('EEXIST', `File already exists: ${at.path}`);
      }
      if (options.expectedRev !== undefined) {
        if (options.expectedRev === null) {
          if (existing) {
            throw new FsError('ECONFLICT', `File already exists: ${at.path}`, { current: await metaOf(at.path, existing) });
          }
        } else if (typeof options.expectedRev !== 'string') {
          throw new FsError('EINVAL', 'expectedRev must be a string, null, or omitted');
        } else if (!existing) {
          throw new FsError('ENOENT', `File not found: ${at.path}`);
        } else {
          const current = await metaOf(at.path, existing);
          if (current.rev !== options.expectedRev) {
            throw new FsError('ECONFLICT', `Revision conflict: ${at.path}`, { current });
          }
        }
      }
      let data = content;
      if (options.encoding === 'base64' && typeof content === 'string') data = Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
      else if (content == null) data = '';
      const dir = await dirAt(at.root, at.names.slice(0, -1), options.createParents !== false);
      const handle = await writeHandle(dir, at.names.at(-1), data);
      const meta = fileMeta(at.path, await handle.getFile());
      emit({ type: existing ? 'write' : 'create', path: at.path, rev: meta.rev });
      return meta;
    });
  }

  /** Copy a file or folder between any two places, then return nothing. The target must be free. */
  async function copyTree(from, to) {
    const meta = await stat(from);
    if (meta.type === 'folder') {
      await mkdir(to);
      for (const child of await list(from)) await copyTree(child.path, joinPath(to, child.name));
      return;
    }
    const { content: blob, mime } = await readFile(from, { as: 'blob' });
    // Browser storage keeps text as text, so notes stay searchable and readable there.
    const content = !locate(to) && isTextMime(mime) ? await blob.text() : blob;
    await writeFile(to, content, { mime, createParents: true, overwrite: false });
  }

  async function move(rawSrc, rawDest, options = {}) {
    const from = locate(rawSrc);
    const to = locate(rawDest);
    if (!from && !to) return base.move(rawSrc, rawDest, options);
    const src = normalizePath(rawSrc);
    const dest = normalizePath(rawDest);
    const meta = await stat(src);
    if (!meta) throw new FsError('ENOENT', `Not found: ${src}`);
    await expectRev(src, options.expectedRev);
    if (src === dest) return meta;
    if (from && from.names.length < 2) throw new FsError('EINVAL', 'A studio folder cannot be moved');
    if (meta.type === 'folder' && isWithinPath(dest, src)) throw new FsError('EINVAL', 'Cannot move a folder into itself');
    const taken = await stat(dest);
    // On most computers "Photo.png" and "photo.png" are the same file: go through another name.
    // If the folder lists the new name itself, they are two different files after all.
    const sameFile = Boolean(taken) && Boolean(from && to) && src.toLowerCase() === dest.toLowerCase()
      && !(await list(parentPath(dest))).some((entry) => entry.path === dest);
    if (taken && !sameFile && !(options.overwrite && taken.type === 'file' && meta.type === 'file')) {
      throw new FsError('EEXIST', `Destination already exists: ${dest}`);
    }
    if (!options.createParents && !(await stat(parentPath(dest)))) {
      throw new FsError('ENOENT', `Destination folder does not exist: ${parentPath(dest)}`);
    }
    // Another program can save the file while it is copied: then keep the original and drop the copy.
    const checkCopied = async (copy) => {
      try {
        await expectRev(src, options.expectedRev);
      } catch (err) {
        await remove(copy).catch(() => {});
        throw err;
      }
    };
    if (sameFile) {
      const middle = joinPath(parentPath(src), `renaming ${makeId()}`);
      await copyOnDisk(src, middle);
      await checkCopied(middle);
      await erase(src);
      await copyOnDisk(middle, dest);
      await erase(middle);
      const renamed = await stat(dest);
      emit({ type: 'move', path: dest, fromPath: src, rev: renamed?.rev ?? null });
      return renamed;
    }
    if (taken) await remove(dest); // Kept in Trash, never overwritten in place.
    if (from && to) {
      await copyOnDisk(src, dest);
      await checkCopied(dest);
      await erase(src);
    } else {
      await copyTree(src, dest);
      await checkCopied(dest);
      await remove(src, { expectedRev: options.expectedRev }); // To Trash: copyTree leaves out hidden files, so keep the original.
    }
    const moved = await stat(dest);
    emit({ type: 'move', path: dest, fromPath: src, rev: moved?.rev ?? null });
    return moved;
  }
  /** Copy between two places on disk, hidden files included. */
  async function copyOnDisk(from, to) {
    const source = locate(from);
    const target = locate(to);
    await guard(to, async () => {
      const dir = await dirAt(target.root, target.names.slice(0, -1), true);
      await copyInto(await handleAt(source), dir, target.names.at(-1));
    });
  }
  /** Remove from disk for good, only after a complete copy. */
  async function erase(path) {
    const at = locate(path);
    await guard(path, async () => {
      const dir = await dirAt(at.root, at.names.slice(0, -1));
      await dir.removeEntry(at.names.at(-1), { recursive: true });
    });
  }

  async function rename(rawPath, newName, options = {}) {
    if (!locate(rawPath)) return base.rename(rawPath, newName, options);
    return move(rawPath, joinPath(parentPath(rawPath), validateName(newName)), options);
  }

  async function remove(rawPath, options = {}) {
    const at = locate(rawPath);
    if (!at) return base.remove(rawPath, options);
    await expectRev(at.path, options.expectedRev);
    if (options.preserve) await expectRev(normalizePath(options.preserve.path), options.preserve.rev);
    return guard(at.path, async () => {
      if (at.names.length < 2) throw new FsError('EINVAL', 'A studio folder on your disk cannot be deleted here');
      const handle = await handleAt(at);
      if (!handle) throw new FsError('ENOENT', `Not found: ${at.path}`);
      const meta = await metaOf(at.path, handle);
      const id = `${DISK_TRASH_PREFIX}${makeId()}`;
      const box = await dirAt(at.root, [DISK_TRASH_DIR, id], true);
      await copyInto(handle, box, 'item');
      const record = { id, name: meta.name, type: meta.type, originalPath: at.path, trashedAt: now(), size: meta.size, mime: meta.mime, itemCount: 1 };
      await writeHandle(box, 'record.json', JSON.stringify(record));
      try {
        await expectRev(at.path, options.expectedRev);
      } catch (err) {
        await (await at.root.getDirectoryHandle(DISK_TRASH_DIR)).removeEntry(id, { recursive: true }).catch(() => {});
        throw err;
      }
      await erase(at.path); // Only after the copy is complete.
      emit({ type: 'trash', path: at.path, rev: meta.rev ?? null });
      return record;
    });
  }

  async function diskTrash() {
    const root = rootOrNull();
    const bin = await root?.getDirectoryHandle(DISK_TRASH_DIR).catch(() => null);
    const records = [];
    if (!bin) return records;
    for await (const [id, dir] of bin.entries()) {
      if (dir.kind !== 'directory' || !id.startsWith(DISK_TRASH_PREFIX)) continue;
      try {
        const record = JSON.parse(await readText(await dir.getFileHandle('record.json')));
        // The file is on the person's disk and could have been edited: only accept a studio path.
        if (record.id === id && locate(record.originalPath)?.names.length > 1) records.push({ ...record, name: baseName(record.originalPath) });
      } catch {
        /* An unfinished delete: the original is still in place. */
      }
    }
    return records;
  }

  async function listTrash() {
    const all = [...(await base.listTrash()), ...(await diskTrash())];
    return all.sort((a, b) => (b.trashedAt || 0) - (a.trashedAt || 0));
  }

  async function restoreTrash(id, options = {}) {
    if (typeof id !== 'string' || !id.startsWith(DISK_TRASH_PREFIX)) {
      return base.restoreTrash(id, options);
    }
    const record = (await diskTrash()).find((item) => item.id === id);
    if (!record) throw new FsError('ENOENT', `Trash item not found: ${id}`);
    let path = record.originalPath;
    if (await stat(path)) {
      if (options.onConflict !== 'rename') throw new FsError('EEXIST', `An item already exists at ${path}`);
      const dot = record.name.lastIndexOf('.');
      const [stem, ext] = dot > 0 ? [record.name.slice(0, dot), record.name.slice(dot)] : [record.name, ''];
      for (let n = 1; await stat(path); n++) path = joinPath(parentPath(record.originalPath), `${stem} (restored${n > 1 ? ` ${n}` : ''})${ext}`);
    }
    const at = locate(path);
    return guard(path, async () => {
      const bin = await at.root.getDirectoryHandle(DISK_TRASH_DIR);
      const box = await bin.getDirectoryHandle(id);
      const item = await box.getFileHandle('item').catch(() => box.getDirectoryHandle('item'));
      await copyInto(item, await dirAt(at.root, at.names.slice(0, -1), true), at.names.at(-1));
      await bin.removeEntry(id, { recursive: true });
      const entry = await stat(path);
      emit({ type: 'restore', path, rev: entry?.rev ?? null });
      return { path, entry };
    });
  }

  async function emptyTrash() {
    const { deleted } = await base.emptyTrash();
    const records = await diskTrash();
    const bin = records.length ? await getRoot().getDirectoryHandle(DISK_TRASH_DIR) : null;
    for (const { id } of records) await bin.removeEntry(id, { recursive: true });
    return { deleted: deleted + records.length };
  }

  async function search(query, options = {}) {
    const root = rootOrNull();
    const found = await base.search(query, options);
    if (!root) return found;
    const scope = normalizePath(options.dir ?? '/');
    const terms = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const limit = Number.isFinite(options.limit) && options.limit > 0 ? options.limit : 100;
    if (!terms.length) return found;
    const hits = [];
    const walk = async (dir) => {
      for (const entry of await list(dir)) {
        if (hits.length >= limit) return;
        let text = `${entry.name}\n${entry.path}`.toLowerCase();
        if (options.includeContent && /^text\/|json/.test(entry.mime) && entry.size < 1048576) {
          text += `\n${(await readFile(entry.path)).content.toLowerCase()}`;
        }
        if (isWithinPath(entry.path, scope) && entry.path !== scope && terms.every((t) => text.includes(t))) hits.push(entry);
        if (entry.type === 'folder') await walk(entry.path);
      }
    };
    for (const slug of Object.keys(apps)) {
      const top = `/apps/${slug}`;
      if (isWithinPath(top, scope)) await walk(top).catch(() => {});
      else if (isWithinPath(scope, top)) await walk(scope).catch(() => {});
    }
    // Browser copies below a folder that now lives on disk are not reachable, so do not list them.
    return sorted([...found.filter((e) => !locate(e.path)), ...hits]).slice(0, limit);
  }

  /** One change on disk at a time, in all tabs. The functions above call each other, so the lock is taken here. */
  const locked = (operation) => (...args) => (args.slice(0, 2).some((path) => typeof path === 'string' && touchesDisk(path))
    ? withStorageLock('disk-files', () => operation(...args)) : operation(...args));
  const touchesDisk = (path) => {
    try { return Boolean(locate(path)); } catch { return false; } // The operation itself reports what is wrong.
  };

  return {
    stat, mkdir, list, readFile, search, listTrash,
    writeFile: locked(writeFile), move: locked(move), rename: locked(rename), remove: locked(remove), trash: locked(remove),
    restoreTrash, emptyTrash, subscribe };
}

/**
 * The chosen folder and its permission. State is 'unsupported', 'off', 'locked' or 'on'.
 * connect() must run from a click: the browser shows its own folder and permission dialogs.
 */
export function createDiskFolder({ store, base, win = globalThis.window, apps = DISK_APPS, onChange = () => {} }) {
  let handle = null;
  let state = isDiskSupported(win) ? 'off' : 'unsupported';
  let observer = null;

  // Why the folder is locked: 'permission', or 'missing' when it was moved, deleted or its drive is gone.
  let reason = null;
  const status = () => ({ state, name: handle?.name ?? null, ...(state === 'locked' ? { reason } : {}) });
  const isReachable = async () => {
    try {
      for await (const entry of handle.entries()) { void entry; break; }
      return true;
    } catch (err) {
      return err?.name !== 'NotFoundError';
    }
  };
  /** After a "not found", tell a missing file from a missing folder. Without this, a folder on a
   *  drive that was unplugged looks like an empty one. */
  async function noteLoss() {
    if (state !== 'on' || (await isReachable())) return;
    reason = 'missing';
    set('locked');
  }
  function set(next) {
    state = next;
    onChange(status());
  }

  const fs = createDiskFs(base, {
    apps,
    // Never fall back silently to browser storage: files would end up in two places.
    getRoot() {
      if (state === 'locked') {
        throw Object.assign(new FsError('ELOCKED', reason === 'missing'
          ? `The folder “${handle.name}” is not available. Reconnect its drive or put it back, then reconnect it in Settings, Storage.`
          : `Reconnect the folder “${handle.name}” to use these files.`), { reason });
      }
      return state === 'on' ? handle : null;
    },
    noteLoss,
  });

  async function watch() {
    observer?.disconnect?.();
    observer = null;
    if (state !== 'on' || typeof win.FileSystemObserver !== 'function') return;
    try {
      observer = new win.FileSystemObserver(() => onChange(status()));
      await observer.observe(handle, { recursive: true });
    } catch {
      observer = null; // Lists still refresh when the window gets focus.
    }
  }

  async function load() {
    if (state === 'unsupported') return status();
    handle = (await store.get(SETTINGS, DISK_FOLDER_KEY).catch(() => null)) ?? null;
    if (!handle) return status();
    const allowed = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt');
    reason = allowed !== 'granted' ? 'permission' : (await isReachable()) ? null : 'missing';
    set(reason ? 'locked' : 'on');
    await watch();
    return status();
  }

  /** Copy what the studios already have in browser storage. Existing files on disk always stay. */
  async function copyExisting() {
    let copied = 0;
    const walk = async (path) => {
      for (const entry of await base.list(path).catch(() => [])) {
        if (entry.type === 'folder') await walk(entry.path);
        else if (!(await fs.stat(entry.path))) {
          const { content, mime } = await base.readFile(entry.path, { as: 'blob' });
          await fs.writeFile(entry.path, content, { mime, overwrite: false });
          copied += 1;
        }
      }
    };
    for (const slug of Object.keys(apps)) await walk(`/apps/${slug}`);
    return copied;
  }

  async function connect({ pick = false } = {}) {
    if (state === 'unsupported') throw new FsError('ENOTSUP', 'This browser cannot save to a folder. Use Chrome or Edge on a computer.');
    if (handle && !pick) {
      if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') return { ...status(), copied: 0 };
      reason = (await isReachable()) ? null : 'missing';
      set(reason ? 'locked' : 'on');
      await watch();
      return { ...status(), copied: 0 };
    }
    let next;
    try {
      next = await win.showDirectoryPicker({ id: 'phygineer', mode: 'readwrite' });
    } catch (err) {
      if (err?.name === 'AbortError') return { ...status(), copied: 0, cancelled: true };
      throw err;
    }
    await store.set(SETTINGS, DISK_FOLDER_KEY, next);
    handle = next;
    state = 'on';
    try {
      for (const slug of Object.keys(apps)) await fs.mkdir(`/apps/${slug}`);
      return { ...status(), copied: await copyExisting() };
    } finally {
      set('on'); // Also after a failed copy: the folder is in use, and the originals are still in the browser.
      await watch();
    }
  }

  /** Go back to browser storage. Nothing on the disk is touched. */
  async function disconnect() {
    await store.delete(SETTINGS, DISK_FOLDER_KEY);
    observer?.disconnect?.();
    observer = null;
    handle = null;
    if (state !== 'unsupported') set('off');
    return status();
  }

  return { fs, load, connect, disconnect, status };
}
