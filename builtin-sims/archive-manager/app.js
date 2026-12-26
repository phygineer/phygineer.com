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
  if (typeof value === 'string') return strToU8(value);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  return new Uint8Array(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength);
}

function loadZipBytes(bytes) {
  if (!unzipSync) throw new ArchiveError('unavailable', 'ZIP support is not loaded.');
  if (bytes.byteLength > R.ARCHIVE_COMPRESSED_MAX) throw new ArchiveError('too_large', 'This ZIP is over 20 MB.');
  // Add up the sizes the archive declares before unpacking any of it: a small file can hold gigabytes.
  let expanded = 0;
  let count = 0;
  const files = unzipSync(bytes, {
    filter(entry) {
      expanded += entry.originalSize;
      count += 1;
      if (entry.originalSize > R.ARCHIVE_ENTRY_MAX || expanded > R.ARCHIVE_EXPANDED_MAX || count > R.ARCHIVE_FILES_MAX) {
        throw new ArchiveError('too_large', 'This ZIP holds more than can be unpacked here (500 files, 8 MB each, 50 MB in all).');
      }
      return true;
    },
  });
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
  try {
    // Names that are taken get a number, so nothing that is already there is replaced.
    const inside = destination ? `${destination}/` : '';
    const existing = (await walk()).filter((item) => item.path.startsWith(inside)).map((item) => item.path.slice(inside.length));
    const { plan } = planZipExtract(zipFiles, { destination, existing, selected: selectedOnly ? [...selectedEntries] : null });
    for (const item of plan) {
      if (signal.aborted) throw new ArchiveError('cancelled', `Cancelled after ${written} of ${plan.length} files.`);
      await home.write(item.to, zipFiles[item.from], { expectedRev: null });
      written += 1;
      setStatus(`Extracted ${written} of ${plan.length} files…`);
    }
    setStatus(`Extracted ${plan.length} files into ${destination || home.title || 'this app'}.`);
  } catch (err) {
    setStatus(err.code === 'cancelled' ? err.message : `${err.message} ${written} files were extracted.`, true);
  }
  await walk().then(renderFiles, () => {});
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
    const paths = assertCreateSources([...selectedProject]);
    const payload = {};
    let total = 0;
    for (const path of paths) {
      payload[path] = await bytesOf(await home.read(path)); // With its folders: two files may share a name.
      total += payload[path].byteLength;
      if (total > R.ARCHIVE_EXPANDED_MAX) throw new ArchiveError('too_large', 'Choose up to 50 MB of files.');
    }
    const bytes = zipSync(payload);
    const names = new Set((await walk()).map((item) => item.path));
    const name = R.uniqueExtractName('archive.zip', names);
    await home.write(name, bytes, { mime: 'application/zip', expectedRev: null });
    await refreshFiles();
    setStatus(`Saved ${name} with ${paths.length} files.`);
  } catch (err) {
    setStatus(err.message, true);
  }
});

let opened = false;
globalThis.Phy?.documents?.onOpen?.(async (record) => {
  opened = true;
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
});

globalThis.ArchiveManager = {
  loadZipBytes,
  extract,
  getListing: () => zipInfo,
  selectedProject,
};

setTimeout(() => {
  if (opened) return;
  home = ownHome();
  void refreshFiles();
}, 0);
})();
