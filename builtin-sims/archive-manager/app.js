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
let destination = '';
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

async function refreshFiles() {
  try {
    const listing = await globalThis.Phy.fs.list('');
    renderFiles(Array.isArray(listing) ? listing : listing?.items || []);
  } catch (err) {
    setStatus(err.message, true);
  }
}

function loadZipBytes(bytes) {
  if (!unzipSync) throw new ArchiveError('unavailable', 'ZIP support is not loaded.');
  const files = unzipSync(bytes);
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
  const selected = selectedOnly ? [...selectedEntries] : null;
  const existing = [...fileList.querySelectorAll('span')].map((node) => node.textContent);
  const { plan } = planZipExtract(zipFiles, { destination, existing, selected });
  const dest = destination;
  try {
    for (const item of plan) {
      if (abort.signal.aborted) throw new ArchiveError('cancelled', 'Extract was cancelled.');
      const bytes = zipFiles[item.from];
      const rel = dest ? `${dest.replace(/\/+$/, '')}/${item.to.replace(/^\/+/, '')}` : item.to;
      if (dest && globalThis.Phy.folder?.write) {
        await globalThis.Phy.folder.write(rel, bytes);
      } else {
        await globalThis.Phy.fs.write(rel, bytes, { overwrite: false });
      }
    }
    setStatus(`Extracted ${plan.length} files.`);
    await refreshFiles();
  } catch (err) {
    setStatus(err.message || String(err), true);
  }
}

document.getElementById('open-zip').addEventListener('click', () => zipInput.click());
zipInput.addEventListener('change', async () => {
  const file = zipInput.files?.[0];
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    loadZipBytes(bytes);
  } catch (err) {
    setStatus(err.message, true);
  }
});
document.getElementById('extract-all').addEventListener('click', () => extract(false));
document.getElementById('extract-selected').addEventListener('click', () => extract(true));
document.getElementById('cancel').addEventListener('click', () => abort?.abort());
document.getElementById('choose-folder').addEventListener('click', async () => {
  try {
    const root = await globalThis.Phy.folder.request();
    destination = '';
    setStatus(`Extracting into granted folder ${root || ''}.`);
  } catch (err) {
    const name = window.prompt('Folder name inside this app', 'extracted');
    destination = name || '';
  }
});
document.getElementById('refresh').addEventListener('click', () => refreshFiles());
document.getElementById('create-zip').addEventListener('click', async () => {
  try {
    const paths = assertCreateSources([...selectedProject]);
    const payload = {};
    for (const path of paths) {
      const record = await globalThis.Phy.fs.read(path);
      const content = record.content ?? record.text ?? '';
      payload[path.split('/').pop()] = typeof content === 'string' ? strToU8(content) : content;
    }
    const bytes = zipSync(payload);
    const blob = new Blob([bytes], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'archive.zip';
    document.body.append(link);
    link.click();
    link.remove();
    globalThis.__lastArchive = bytes;
    setStatus(`Created archive.zip with ${paths.length} files.`);
  } catch (err) {
    setStatus(err.message, true);
  }
});

globalThis.Phy?.onOpenFile?.(async (file) => {
  try {
    const raw = file.content || file.bytes;
    if (raw instanceof ArrayBuffer) loadZipBytes(new Uint8Array(raw));
    else if (raw instanceof Uint8Array) loadZipBytes(raw);
    else if (typeof raw === 'string') {
      const bin = atob(raw);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      loadZipBytes(bytes);
    }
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

refreshFiles();
})();
