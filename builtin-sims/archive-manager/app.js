(() => {
const R = globalThis.ArchiveRuntime || {};
const ArchiveError = R.ArchiveError;
const assertCreateSources = R.assertCreateSources;
const inspectZipEntries = R.inspectZipEntries;
const planZipExtract = R.planZipExtract;

const unzipSync = globalThis.fflate?.unzipSync;
const zipSync = globalThis.fflate?.zipSync;
const strToU8 = globalThis.fflate?.strToU8 || ((s) => new TextEncoder().encode(s));

const zipList = document.getElementById('zip-list');
const fileList = document.getElementById('file-list');
const statusEl = document.getElementById('status');
const zipInput = document.getElementById('zip-input');

let zipFiles = null;
let zipInfo = null;
let zipName = 'archive';
let destination = ''; // a folder under `home`
let home = null; // the project's folder, or this app's own
let abort = null;
let openPath = null; // the open archive's path under `home`, when it is there
const selectedEntries = new Set();
const selectedProject = new Set();

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('err', isError);
}

function renderZip() {
  zipList.replaceChildren();
  if (!zipInfo) return;
  for (const entry of zipInfo.entries) {
    const row = document.createElement('label');
    row.className = 'row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = selectedEntries.has(entry.path);
    box.addEventListener('change', () => {
      if (box.checked) selectedEntries.add(entry.path);
      else selectedEntries.delete(entry.path);
    });
    const name = document.createElement('span');
    name.textContent = `${entry.path} (${entry.size} bytes)`;
    row.append(box, name);
    zipList.append(row);
  }
}

function renderFiles(items) {
  fileList.replaceChildren();
  for (const item of items) {
    if (item.type === 'folder') continue;
    const row = document.createElement('label');
    row.className = 'row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    const path = String(item.path || item.name || '').replace(/^\/apps\/archive-manager\/?/, '');
    box.checked = selectedProject.has(path);
    box.addEventListener('change', () => {
      if (box.checked) selectedProject.add(path);
      else selectedProject.delete(path);
    });
    const name = document.createElement('span');
    name.textContent = path;
    row.append(box, name);
    fileList.append(row);
  }
}

const MAX_FILES = 2000;
const ownHome = () => ({
  root: '/apps/archive-manager',
  list: (path) => globalThis.Phy.fs.list(path),
  read: (path) => globalThis.Phy.fs.read(path),
  write: (path, content, options) => globalThis.Phy.fs.write(path, content, options),
  delete: (path) => globalThis.Phy.fs.delete(path),
});
async function folderHome() {
  const { path, title, workspaceId } = await globalThis.Phy.folder.request();
  return { root: path, title, workspaceId, ...globalThis.Phy.folder };
}
const relative = (path) => (String(path).startsWith(`${home.root}/`) ? String(path).slice(home.root.length + 1) : String(path));

async function walk(dir = '', found = []) {
  for (const item of await home.list(dir)) {
    if (found.length >= MAX_FILES) break;
    const path = relative(item.path);
    if (item.type === 'folder') await walk(path, found);
    else found.push({ path, size: item.size });
  }
  return found;
}

async function refreshFiles() {
  try {
    renderFiles(await walk());
  } catch (err) {
    setStatus(err.message, true);
  }
}

async function bytesOf(record) {
  const value = record?.content ?? record?.data ?? record?.bytes ?? '';
  // The desktop hands a binary file over as base64 text.
  if (typeof value === 'string' && record.encoding === 'base64') return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  if (typeof value === 'string') return strToU8(value);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  return new Uint8Array(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength);
}

function unpack(bytes) {
  if (!unzipSync) throw new ArchiveError('unavailable', 'ZIP support is not loaded.');
  if (bytes.byteLength > R.ARCHIVE_COMPRESSED_MAX) throw new ArchiveError('too_large', 'This ZIP is over 20 MB.');
  // Add up the sizes the archive declares before unpacking any of it: a small file can hold gigabytes.
  let expanded = 0;
  let count = 0;
  return unzipSync(bytes, {
    filter(entry) {
      expanded += entry.originalSize;
      count += 1;
      if (entry.originalSize > R.ARCHIVE_ENTRY_MAX || expanded > R.ARCHIVE_EXPANDED_MAX || count > R.ARCHIVE_FILES_MAX) {
        throw new ArchiveError('too_large', 'This ZIP holds more than can be unpacked here (500 files, 8 MB each, 50 MB in all).');
      }
      return true;
    },
  });
}

function loadZipBytes(bytes) {
  const files = unpack(bytes);
  openPath = null;
  zipFiles = files;
  zipInfo = inspectZipEntries(files);
  selectedEntries.clear();
  for (const entry of zipInfo.entries) selectedEntries.add(entry.path);
  renderZip();
  setStatus(`${zipInfo.fileCount} files, ${zipInfo.expandedBytes} bytes expanded.`);
}

async function extract(selectedOnly) {
  if (!zipFiles) return setStatus('Open a ZIP first.', true);
  abort = new AbortController();
  const { signal } = abort;
  let written = 0;
  const paths = [];
  let error = null;
  try {
    // Names that are taken get a number, so nothing that is already there is replaced.
    const inside = destination ? `${destination}/` : '';
    const existing = (await walk()).filter((item) => item.path.startsWith(inside)).map((item) => item.path.slice(inside.length));
    const { plan } = planZipExtract(zipFiles, { destination, existing, selected: selectedOnly ? [...selectedEntries] : null });
    for (const item of plan) {
      if (signal.aborted) throw new ArchiveError('cancelled', `Cancelled after ${written} of ${plan.length} files.`);
      await home.write(item.to, zipFiles[item.from], { expectedRev: null });
      written += 1;
      paths.push(item.to);
      setStatus(`Extracted ${written} of ${plan.length} files…`);
    }
    setStatus(`Extracted ${plan.length} files into ${destination || home.title || 'this app'}.`);
  } catch (err) {
    error = err;
    setStatus(err.code === 'cancelled' ? err.message : `${err.message} ${written} files were extracted.`, true);
  }
  await walk().then(renderFiles, () => {});
  return { paths, error };
}

/** Pack project files, and `texts` ({ path: text }), into a new ZIP. Returns its path. */
async function createZip(sources, { name = 'archive.zip', texts = {} } = {}) {
  const payload = await collect(sources, texts);
  const names = new Set((await walk()).map((item) => item.path));
  const path = R.uniqueExtractName(name, names);
  await home.write(path, zipSync(payload), { mime: 'application/zip', expectedRev: null });
  await refreshFiles();
  setStatus(`Saved ${path} with ${Object.keys(payload).length} files.`);
  return { path, files: Object.keys(payload) };
}
async function collect(sources, texts = {}) {
  const payload = {};
  let total = 0;
  const add = (path, bytes) => {
    payload[path] = bytes;
    total += bytes.byteLength;
    if (bytes.byteLength > R.ARCHIVE_ENTRY_MAX || total > R.ARCHIVE_EXPANDED_MAX) throw new ArchiveError('too_large', 'Choose up to 50 MB of files, 8 MB each.');
  };
  for (const path of sources.length ? assertCreateSources(sources) : []) add(path, await bytesOf(await home.read(path))); // With its folders: two files may share a name.
  for (const [path, text] of Object.entries(texts)) add(R.normalizeZipEntryPath(path), strToU8(text));
  return payload;
}

document.getElementById('open-zip').addEventListener('click', () => zipInput.click());
zipInput.addEventListener('change', async () => {
  const file = zipInput.files?.[0];
  if (!file) return;
  try {
    zipName = file.name.replace(/\.zip$/i, '') || 'archive';
    loadZipBytes(new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    setStatus(err.message, true);
  }
});
document.getElementById('extract-all').addEventListener('click', () => extract(false));
document.getElementById('extract-selected').addEventListener('click', () => extract(true));
document.getElementById('cancel').addEventListener('click', () => abort?.abort());
document.getElementById('choose-folder').addEventListener('click', () => {
  const name = window.prompt(`Folder inside ${home.title || 'this app'} to extract into. Leave it empty for the top.`, destination || zipName);
  if (name === null) return;
  try {
    destination = name.trim() ? R.normalizeZipEntryPath(name.trim()) : '';
    setStatus(`Files will be extracted into ${destination || home.title || 'this app'}.`);
  } catch {
    setStatus('Use a folder name without .. or a leading slash.', true);
  }
});
document.getElementById('refresh').addEventListener('click', () => refreshFiles());
document.getElementById('create-zip').addEventListener('click', async () => {
  try {
    await createZip(assertCreateSources([...selectedProject]));
  } catch (err) {
    setStatus(err.message, true);
  }
});

let opened = false;
let settled = Promise.resolve(); // the folder and archive being opened; tools wait for it
globalThis.Phy?.documents?.onOpen?.((record) => { opened = true; settled = openRecord(record); });
async function openRecord(record) {
  try {
    if (record.workspaceId && home?.workspaceId !== record.workspaceId) home = await folderHome();
    home ??= ownHome();
    selectedProject.clear();
    await refreshFiles();
    zipName = record.name.replace(/\.zip$/i, '') || 'archive';
    destination = zipName;
    loadZipBytes(await bytesOf(await globalThis.Phy.documents.read(record.handle)));
  } catch (err) {
    setStatus(err.message, true);
  }
}

globalThis.ArchiveManager = {
  loadZipBytes,
  extract,
  getListing: () => zipInfo,
  selectedProject,
};

settled = new Promise((done) => setTimeout(done, 0)).then(() => {
  if (opened) return;
  home = ownHome();
  void refreshFiles();
});

/* ---------- For agents ---------- */
const ZIP = /\.zip$/i;
const listing = () => ({ archive: openPath ?? `${zipName}.zip`, files: zipInfo.entries.map(({ path, size }) => ({ path, size })), expanded_bytes: zipInfo.expandedBytes });
const needArchive = () => { if (!zipInfo) throw new Error('No archive is open. Call open_archive first.'); };
const needEntry = (path) => { if (!zipInfo.entries.some((entry) => entry.path === path)) throw new Error(`The archive has no file "${path}". Call list_archive.`); };
const inside = (path) => R.normalizeZipEntryPath(relative(String(path ?? '')).replace(/^\/+/, ''));
const zipPath = (path) => { const name = inside(path); if (!ZIP.test(name)) throw new Error('Give the path of a .zip file.'); return name; };
const textMap = (texts = []) => Object.fromEntries(texts.map(({ path, text }) => [path, String(text ?? '')]));
async function openArchive(path) {
  const name = zipPath(path);
  loadZipBytes(await bytesOf(await home.read(name)));
  openPath = name;
  zipName = name.split('/').pop().replace(ZIP, '') || 'archive';
  destination = zipName;
}
const tools = {
  async list_files({ query = '' } = {}) {
    const text = String(query).toLowerCase();
    return { folder: home.title || home.root, files: (await walk()).filter((item) => item.path.toLowerCase().includes(text)).map((item) => ({ ...item, archive: ZIP.test(item.path) })) };
  },
  async open_archive({ path }) {
    await openArchive(path);
    return listing();
  },
  list_archive() { needArchive(); return listing(); },
  read_entry({ path, max_chars = 20000 }) {
    needArchive();
    needEntry(path);
    const file = Object.entries(zipFiles).find(([name]) => !name.endsWith('/') && R.normalizeZipEntryPath(name) === path)[1];
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(file); } catch { throw new Error(`${path} is not text. Extract it instead.`); }
    const limit = Math.max(1, Math.min(200000, Number(max_chars) || 20000));
    return { path, text: text.slice(0, limit), truncated: text.length > limit };
  },
  async extract({ paths, to } = {}) {
    needArchive();
    for (const path of paths ?? []) needEntry(path);
    if (paths && !paths.length) throw new Error('Give the files to extract, or leave paths out for all of them.');
    if (to !== undefined) destination = to === '' || to === '/' ? '' : inside(to);
    selectedEntries.clear();
    for (const path of paths ?? zipInfo.entries.map((entry) => entry.path)) selectedEntries.add(path);
    renderZip();
    const { paths: written, error } = await extract(true);
    if (error) throw new Error(`${error.message} Files extracted before that: ${written.length}.`);
    return { extracted: written };
  },
  async create_archive({ name = 'archive.zip', paths = [], texts = [] }) {
    if (!paths.length && !texts.length) throw new Error('Give paths of files, or texts to put into the archive.');
    return createZip(paths.map(inside), { name: zipPath(ZIP.test(name) ? name : `${name}.zip`), texts: textMap(texts) });
  },
  async update_archive({ path, add = [], texts = [], remove = [] }) {
    if (!add.length && !texts.length && !remove.length) throw new Error('Give files to add or remove.');
    const name = zipPath(path);
    const record = await home.read(name);
    const files = Object.fromEntries(Object.entries(unpack(await bytesOf(record))).filter(([entry]) => !entry.endsWith('/')));
    for (const entry of remove) {
      if (!Object.hasOwn(files, entry)) throw new Error(`The archive has no file "${entry}".`);
      delete files[entry];
    }
    Object.assign(files, await collect(add.map(inside), textMap(texts)));
    if (!Object.keys(files).length) throw new Error('Nothing would be left. Use delete_archive instead.');
    const { entries } = inspectZipEntries(files);
    await home.write(name, zipSync(files), { mime: 'application/zip', expectedRev: record.rev });
    if (openPath === name) await openArchive(name);
    await refreshFiles();
    return { path: name, files: entries.map((entry) => entry.path) };
  },
  async delete_archive({ path }) {
    const name = zipPath(path);
    await home.delete(name);
    if (openPath === name) {
      zipFiles = zipInfo = openPath = null;
      selectedEntries.clear();
      renderZip();
      setStatus('Open a ZIP to preview its contents.');
    }
    await refreshFiles();
    return { deleted: name, note: 'It is in Trash.' };
  },
};
async function whenSettled() {
  let last;
  do { last = settled; await last; } while (last !== settled);
}
Studio.tools(Object.fromEntries(Object.entries(tools).map(([name, run]) => [name, async (input) => { await whenSettled(); return run(input ?? {}); }])));
})();
