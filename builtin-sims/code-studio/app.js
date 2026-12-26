(() => {
const R = globalThis.CodeStudioRuntime || {};
const STARTER_FILES = R.STARTER_FILES || {};
const PREVIEW_SANDBOX = R.PREVIEW_SANDBOX || 'allow-scripts';
const buildPreviewDocument = R.buildPreviewDocument;
const normalizePreviewConsoleMessage = R.normalizePreviewConsoleMessage;
const bumpSemver = R.bumpSemver;
const buildCodePackageManifest = R.buildCodePackageManifest;
const buildPackageFileMap = R.buildPackageFileMap;
const collectPackageAssets = R.collectPackageAssets;
const validatePackageDraft = R.validatePackageDraft;

const CM = globalThis.CodeStudioEditor || globalThis.Editor || null;
const zipSync = globalThis.fflate?.zipSync;
const strToU8 = globalThis.fflate?.strToU8 || ((s) => new TextEncoder().encode(s));

const el = (id) => document.getElementById(id);
const treeEl = el('tree');
const tabsEl = el('tabs');
const editorEl = el('editor');
const consoleEl = el('console');
const preview = el('preview');
const work = el('work');
const previewCol = el('preview-col');

const files = new Map(); // path -> { text, rev, mime }
const dirty = new Set();
const tabs = [];
let activePath = '';
let selectedPath = '';
let editorView = null;
let usingFolder = false;
let pendingExpected = '';
let searchQuery = '';

function languageFor(path) {
  if (!CM) return null;
  const ext = path.split('.').pop().toLowerCase();
  if (ext === 'html' || ext === 'htm') return CM.html?.();
  if (ext === 'css') return CM.css?.();
  if (ext === 'js' || ext === 'mjs') return CM.javascript?.();
  if (ext === 'json') return CM.javascript?.({ json: true }) || CM.javascript?.();
  if (ext === 'md' || ext === 'markdown') return CM.markdown?.();
  return null;
}

function mimeFor(path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  return (
    {
      html: 'text/html',
      htm: 'text/html',
      css: 'text/css',
      js: 'text/javascript',
      json: 'application/json',
      md: 'text/markdown',
      svg: 'image/svg+xml',
    }[ext] || 'text/plain'
  );
}

function showConflict(message) {
  el('conflict').hidden = false;
  el('conflict-text').textContent = message;
}

function hideConflict() {
  el('conflict').hidden = true;
}

function isConflict(err) {
  return String(err?.code || '').toLowerCase() === 'conflict';
}

async function folderOrFs(method, ...args) {
  const folder = globalThis.Phy?.folder;
  if (usingFolder && folder && typeof folder[method] === 'function') return folder[method](...args);
  const fs = globalThis.Phy?.fs;
  if (!fs || typeof fs[method] !== 'function') throw new Error('File access is unavailable');
  return fs[method](...args);
}

function contentOf(record) {
  if (record == null) return '';
  if (typeof record === 'string') return record;
  if (typeof record.content === 'string') return record.content;
  if (typeof record.text === 'string') return record.text;
  return '';
}

async function loadTree(dir = '') {
  const listing = await folderOrFs('list', dir);
  const items = Array.isArray(listing) ? listing : listing?.items || [];
  for (const item of items) {
    const path = String(item.path || item.name || '').replace(/^\/apps\/code-studio\/?/, '');
    const rel = path.replace(/^\/+/, '');
    if (!rel) continue;
    if (item.type === 'folder') {
      await loadTree(item.path || rel);
    } else {
      const record = await folderOrFs('read', item.path || rel);
      files.set(rel, { text: contentOf(record), rev: record.rev || '', mime: record.mime || mimeFor(rel) });
    }
  }
}

async function writePath(path, text, expectedRev) {
  const opts = { mime: mimeFor(path), encoding: 'utf8' };
  if (expectedRev !== undefined) opts.expectedRev = expectedRev;
  try {
    const record = await folderOrFs('write', path, text, opts);
    files.set(path, { text, rev: record?.rev || files.get(path)?.rev || '', mime: mimeFor(path) });
    dirty.delete(path);
    hideConflict();
    return record;
  } catch (err) {
    if (isConflict(err)) {
      pendingExpected = expectedRev || '';
      showConflict(`Conflict on ${err.path || path}. Expected ${err.expected ?? expectedRev}, actual ${err.actual ?? err.current?.rev ?? 'unknown'}.`);
    }
    throw err;
  }
}

async function createStarter() {
  files.clear();
  dirty.clear();
  tabs.length = 0;
  for (const [path, text] of Object.entries(STARTER_FILES)) {
    await writePath(path, text);
  }
  renderTree();
  openTab('index.html');
}

function renderTree() {
  const q = searchQuery.trim().toLowerCase();
  treeEl.replaceChildren();
  const names = [...files.keys()].sort();
  for (const path of names) {
    if (q && !path.toLowerCase().includes(q) && !files.get(path).text.toLowerCase().includes(q)) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'row';
    btn.dataset.path = path;
    btn.setAttribute('role', 'treeitem');
    if (path === selectedPath) btn.setAttribute('aria-current', 'true');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = path;
    btn.append(name);
    btn.addEventListener('click', () => {
      selectedPath = path;
      openTab(path);
      renderTree();
    });
    treeEl.append(btn);
  }
}

function renderTabs() {
  tabsEl.replaceChildren();
  for (const path of tabs) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'tab';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(path === activePath));
    const label = document.createElement('span');
    label.textContent = dirty.has(path) ? `${path.split('/').pop()} •` : path.split('/').pop();
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close';
    close.textContent = '×';
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      closeTab(path);
    });
    tab.append(label, close);
    tab.addEventListener('click', () => openTab(path));
    tabsEl.append(tab);
  }
}

function setEditorText(text, path) {
  editorEl.replaceChildren();
  if (CM?.EditorView) {
    const lang = languageFor(path);
    const extensions = [CM.basicSetup, CM.EditorView.lineWrapping];
    if (lang) extensions.push(lang);
    if (CM.indentWithTab && CM.keymap) extensions.push(CM.keymap.of([CM.indentWithTab]));
    extensions.push(
      CM.EditorView.updateListener.of((update) => {
        if (!update.docChanged || !activePath) return;
        const next = update.state.doc.toString();
        const rec = files.get(activePath);
        if (rec && rec.text !== next) {
          rec.text = next;
          dirty.add(activePath);
          globalThis.Phy?.documents?.setDirty?.(true);
          renderTabs();
        }
      }),
    );
    editorView = new CM.EditorView({
      state: CM.EditorState.create({ doc: text, extensions }),
      parent: editorEl,
    });
  } else {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('aria-label', 'Editor');
    area.addEventListener('input', () => {
      if (!activePath) return;
      const rec = files.get(activePath);
      if (rec) rec.text = area.value;
      dirty.add(activePath);
      globalThis.Phy?.documents?.setDirty?.(true);
      renderTabs();
    });
    editorEl.append(area);
    editorView = { state: { doc: { toString: () => area.value } } };
  }
}

function openTab(path) {
  if (!files.has(path)) return;
  if (!tabs.includes(path)) tabs.push(path);
  activePath = path;
  selectedPath = path;
  setEditorText(files.get(path).text, path);
  renderTabs();
  renderTree();
}

async function closeTab(path) {
  if (dirty.has(path) && !window.confirm(`Close ${path} without saving?`)) return;
  const idx = tabs.indexOf(path);
  if (idx !== -1) tabs.splice(idx, 1);
  if (activePath === path) activePath = tabs[idx] || tabs[idx - 1] || '';
  if (activePath) setEditorText(files.get(activePath).text, activePath);
  else editorEl.replaceChildren();
  renderTabs();
}

async function saveActive() {
  if (!activePath) return;
  const rec = files.get(activePath);
  if (!rec) return;
  await writePath(activePath, rec.text, rec.rev || undefined);
  renderTabs();
}

function appendConsole(entry) {
  const line = document.createElement('div');
  line.className = `line ${entry.level}`;
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = entry.line ? `${entry.level}:${entry.line}` : entry.level;
  const body = document.createElement('span');
  body.textContent = entry.text || entry.args?.join(' ') || '';
  line.append(meta, body);
  consoleEl.append(line);
  consoleEl.scrollTop = consoleEl.scrollHeight;
}

function clearConsole() {
  consoleEl.replaceChildren();
}

function projectObject() {
  const out = {};
  for (const [path, rec] of files) out[path] = rec.text;
  return out;
}

function runPreview() {
  previewCol.hidden = false;
  work.classList.add('preview-on');
  el('run-preview').setAttribute('aria-pressed', 'true');
  preview.setAttribute('sandbox', PREVIEW_SANDBOX);
  const html = buildPreviewDocument(projectObject(), { entry: files.has('index.html') ? 'index.html' : activePath });
  preview.srcdoc = html;
}

window.addEventListener('message', (event) => {
  if (event.source !== preview.contentWindow) return;
  const entry = normalizePreviewConsoleMessage(event.data);
  if (entry) appendConsole(entry);
});

function downloadBlob(name, bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportZip() {
  if (!zipSync) throw new Error('ZIP support is not loaded.');
  const payload = {};
  for (const [path, rec] of files) payload[path] = strToU8(rec.text);
  const bytes = zipSync(payload);
  downloadBlob('project.zip', bytes, 'application/zip');
  return bytes;
}

function readDraft() {
  return {
    id: el('pkg-id').value,
    version: el('pkg-version').value,
    title: el('pkg-title-input').value,
    summary: el('pkg-summary').value,
    icon: el('pkg-icon').value,
    entry: el('pkg-entry').value,
    fileHandlers: [
      {
        mime: el('pkg-mime').value.trim(),
        extensions: el('pkg-ext')
          .value.split(',')
          .map((part) => part.trim())
          .filter(Boolean),
        command: el('pkg-cmd-id').value.trim() || 'openPreview',
      },
    ],
    commands: [
      {
        id: el('pkg-cmd-id').value,
        title: el('pkg-cmd-title').value,
        params: { type: 'object', properties: { path: { type: 'string' } } },
        effect: el('pkg-cmd-effect').value,
      },
    ],
  };
}

function showFieldErrors(errors) {
  for (const key of ['title', 'id', 'version', 'entry', 'fileHandlers', 'commands', 'form']) {
    const node = el(`err-${key}`);
    if (node) node.textContent = errors[key] || errors[`commands.0.${key}`] || '';
  }
}

function buildPackageBytes() {
  const draft = readDraft();
  draft.assets = collectPackageAssets(projectObject(), draft.entry.trim() || 'index.html');
  const { ok, fieldErrors } = validatePackageDraft(draft);
  showFieldErrors(fieldErrors);
  if (!ok) return null;
  const manifest = buildCodePackageManifest(draft);
  const map = buildPackageFileMap(projectObject(), manifest);
  if (!zipSync) throw new Error('ZIP support is not loaded.');
  const encoded = {};
  for (const [path, content] of Object.entries(map)) {
    encoded[path] = typeof content === 'string' ? strToU8(content) : content;
  }
  const bytes = zipSync(encoded);
  return { bytes, manifest };
}

el('new-site').addEventListener('click', () => createStarter().catch((err) => showConflict(err.message)));
el('open-folder').addEventListener('click', async () => {
  try {
    await globalThis.Phy.folder.request();
    usingFolder = true;
    files.clear();
    await loadTree('');
    renderTree();
    if (files.has('index.html')) openTab('index.html');
  } catch (err) {
    showConflict(err.message || 'Could not open folder');
  }
});
el('run-preview').addEventListener('click', () => runPreview());
el('reload-preview').addEventListener('click', () => runPreview());
el('clear-console').addEventListener('click', () => clearConsole());
el('export-zip').addEventListener('click', () => exportZip());
el('author-pkg').addEventListener('click', () => el('pkg-dialog').showModal());
el('pkg-cancel').addEventListener('click', () => el('pkg-dialog').close());
el('pkg-bump').addEventListener('click', () => {
  try {
    el('pkg-version').value = bumpSemver(el('pkg-version').value || '1.0.0');
  } catch (err) {
    el('err-version').textContent = err.message;
  }
});
el('pkg-save').addEventListener('click', () => {
  const built = buildPackageBytes();
  if (!built) return;
  downloadBlob(`${built.manifest.id}-${built.manifest.version}.zip`, built.bytes, 'application/zip');
  el('pkg-dialog').close();
});
el('search').addEventListener('input', () => {
  searchQuery = el('search').value;
  renderTree();
});
el('toggle-left').addEventListener('click', () => document.querySelector('.app').classList.toggle('left-on'));
el('new-file').addEventListener('click', async () => {
  const name = window.prompt('File name', 'untitled.js');
  if (!name) return;
  await writePath(name, '');
  openTab(name);
  renderTree();
});
el('new-folder').addEventListener('click', async () => {
  const name = window.prompt('Folder name', 'src');
  if (!name) return;
  if (globalThis.Phy?.fs?.mkdir) await folderOrFs('mkdir', name);
  else await writePath(`${name}/.keep`, '');
  renderTree();
});
el('rename-node').addEventListener('click', async () => {
  if (!selectedPath) return;
  const name = window.prompt('New name', selectedPath.split('/').pop());
  if (!name) return;
  const dest = selectedPath.includes('/') ? `${selectedPath.slice(0, selectedPath.lastIndexOf('/') + 1)}${name}` : name;
  const rec = files.get(selectedPath);
  await writePath(dest, rec.text);
  await folderOrFs('delete', selectedPath);
  files.delete(selectedPath);
  dirty.delete(selectedPath);
  const idx = tabs.indexOf(selectedPath);
  if (idx !== -1) tabs[idx] = dest;
  selectedPath = dest;
  activePath = dest;
  renderTree();
  openTab(dest);
});
el('delete-node').addEventListener('click', async () => {
  if (!selectedPath) return;
  await folderOrFs('delete', selectedPath);
  files.delete(selectedPath);
  closeTab(selectedPath);
  renderTree();
});
el('conflict-reload').addEventListener('click', async () => {
  if (!activePath) return;
  const record = await folderOrFs('read', activePath);
  files.set(activePath, { text: contentOf(record), rev: record.rev || '', mime: record.mime });
  dirty.delete(activePath);
  hideConflict();
  openTab(activePath);
});
window.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 's') {
    event.preventDefault();
    saveActive().catch((err) => showConflict(err.message));
  }
});

globalThis.Phy?.onOpenFile?.((file) => {
  const path = String(file?.name || file?.path || '').split('/').pop();
  if (!path) return;
  files.set(path, { text: contentOf(file), rev: file.rev || '', mime: file.mime });
  openTab(path);
});

globalThis.CodeStudio = {
  files,
  createStarter,
  runPreview,
  exportZip,
  buildPackageBytes,
  getConsole: () => [...consoleEl.querySelectorAll('.line')].map((node) => node.textContent),
  previewSandbox: () => preview.getAttribute('sandbox'),
  activePath: () => activePath,
};

createStarter().catch(() => {
  for (const [path, text] of Object.entries(STARTER_FILES)) files.set(path, { text, rev: '', mime: mimeFor(path) });
  renderTree();
  openTab('index.html');
});
})();
