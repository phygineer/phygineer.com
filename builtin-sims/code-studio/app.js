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

// path -> { text, rev, mime }. A file that is not text has `binary: true` instead of text, and is read when needed.
const files = new Map();
const dirty = new Set();
const tabs = [];
let activePath = '';
let selectedPath = '';
let editorView = null;
let home = null; // where the files are: see folderHome, ownHome and singleHome
let loading = 0; // a newer load wins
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

let conflictPath = '';
function showConflict(message, path = '') {
  conflictPath = path;
  el('conflict').hidden = false;
  for (const id of ['conflict-reload', 'conflict-mine', 'conflict-copy']) el(id).hidden = !path;
  el('conflict-text').textContent = message;
}
const report = (err) => { if (!err?.shown) showConflict(err?.message || String(err)); };

function hideConflict() {
  conflictPath = '';
  el('conflict').hidden = true;
}

function isConflict(err) {
  return String(err?.code || '').toLowerCase() === 'conflict';
}

const TEXT = /\.(html?|css|m?js|jsx?|tsx?|json|md|markdown|txt|svg|csv|tsv|xml|ya?ml|toml|py|sh|gitignore|keep)$/i;
const MAX_TEXT = 1024 * 1024;
const MAX_FILES = 2000;

/** The folder this app was given: the project's, or one the person chose. */
async function folderHome() {
  const granted = await globalThis.Phy.folder.request();
  return { kind: 'folder', root: granted.path, title: granted.title, workspaceId: granted.workspaceId, api: globalThis.Phy.folder };
}
/** This app's own folder, for a site that is in no project. */
function ownHome() {
  const { fs } = globalThis.Phy;
  return {
    kind: 'own',
    root: '/apps/code-studio',
    api: {
      list: (path) => fs.list(path),
      read: (path) => fs.read(path),
      write: (path, content, options) => fs.write(path, content, options),
      rename: (path, to) => fs.move(path, to),
      delete: (path) => fs.delete(path),
      create: (path, options) => (options?.type === 'folder' ? fs.mkdir(path) : fs.write(path, options?.content ?? '', { expectedRev: null })),
    },
  };
}
/** One file opened by itself, outside a project. It can be edited and saved, nothing else. */
function singleHome(opened) {
  const { documents } = globalThis.Phy;
  const only = () => Promise.reject(new Error('Only this file is open. Choose Open folder to work with more.'));
  return {
    kind: 'single',
    root: '',
    api: {
      list: async () => [],
      read: () => documents.read(opened.handle),
      write: (path, content, options = {}) => (path === opened.name ? documents.save(opened.handle, content, { expectedRev: options.expectedRev }) : only()),
      rename: only, delete: only, create: only,
    },
  };
}

async function contentOf(record) {
  const value = record?.content ?? record?.text ?? record?.data ?? record?.bytes ?? '';
  if (typeof value === 'string') return record.encoding === 'base64' ? new TextDecoder().decode(Uint8Array.from(atob(value), (char) => char.charCodeAt(0))) : value;
  if (value instanceof Blob) return value.text();
  return new TextDecoder().decode(value);
}

const relative = (path) => String(path).startsWith(`${home.root}/`) ? String(path).slice(home.root.length + 1) : String(path).replace(/^\/+/, '');
const isText = (item) => TEXT.test(item.path || item.name) && (item.size ?? 0) <= MAX_TEXT;

/** Every file under the home folder: [{ path, rev, size, mime }]. */
async function walk(dir = '', found = []) {
  const items = await home.api.list(dir);
  for (const item of items) {
    if (found.length >= MAX_FILES) return found;
    const path = relative(item.path || item.name);
    if (item.type === 'folder') await walk(path, found);
    else found.push({ path, rev: item.rev || '', size: item.size, mime: item.mime || mimeFor(path) });
  }
  return found;
}

async function readInto(item) {
  if (!isText(item)) return void files.set(item.path, { binary: true, rev: item.rev, mime: item.mime });
  const record = await home.api.read(item.path);
  files.set(item.path, { text: await contentOf(record), rev: record.rev || item.rev, mime: item.mime });
}

/** Show the files of `next`. Resolves to false when another load started meanwhile. */
async function openHome(next) {
  const turn = ++loading;
  home = next;
  files.clear();
  dirty.clear();
  tabs.length = 0;
  activePath = selectedPath = '';
  editorEl.replaceChildren();
  hideConflict();
  for (const item of await walk()) {
    if (turn !== loading) return false;
    await readInto(item);
  }
  if (turn !== loading) return false;
  showDirty();
  renderTree();
  renderTabs();
  return true;
}

/** Take in files that another window, app or agent changed, except those being edited here. */
let outside = 0;
async function takeOutsideChanges() {
  if (!home || home.kind === 'single') return;
  const turn = loading;
  const before = new Map(files);
  const now = new Map((await walk()).map((item) => [item.path, item]));
  if (turn !== loading) return;
  for (const path of [...files.keys()]) {
    // A file saved here while the folder was being listed can be missing from that list.
    if (now.has(path) || dirty.has(path) || files.get(path) !== before.get(path)) continue;
    files.delete(path);
    if (tabs.includes(path)) await closeTab(path);
  }
  for (const item of now.values()) {
    if (dirty.has(item.path) || files.get(item.path)?.rev === item.rev) continue;
    await readInto(item);
    if (turn !== loading) return;
    if (item.path === activePath) setEditorText(files.get(item.path).text, item.path);
  }
  renderTree();
}
window.addEventListener('message', (event) => {
  if (event.source !== window.parent || event.data?.phy !== 'fs.changed') return;
  clearTimeout(outside);
  outside = setTimeout(() => void takeOutsideChanges().catch(() => {}), 200);
});

function showDirty() {
  globalThis.Phy?.documents?.setDirty?.(dirty.size > 0);
}

/** `expectedRev` is the version the edit started from; null means the file must not exist yet. */
async function writePath(path, text, expectedRev) {
  const turn = loading;
  try {
    const record = await home.api.write(path, text, { mime: mimeFor(path), encoding: 'utf8', expectedRev });
    if (turn !== loading) return record; // Another folder was opened meanwhile; this file is not part of it.
    const typedMeanwhile = files.get(path) && files.get(path).text !== text && dirty.has(path);
    files.set(path, { ...(typedMeanwhile ? files.get(path) : { text }), rev: record?.rev || '', mime: mimeFor(path) });
    if (!typedMeanwhile) dirty.delete(path);
    showDirty();
    hideConflict();
    return record;
  } catch (err) {
    if (!isConflict(err) && err?.code !== 'ECONFLICT') throw err;
    if (expectedRev === null) throw new Error(`${path} already exists.`);
    showConflict(`${path} changed somewhere else while you were editing it. Your version is still here and not saved.`, path);
    throw Object.assign(err, { shown: true });
  }
}

/** Add the starter files that are not there yet. Files the person has are never replaced. */
async function createStarter() {
  const turn = loading;
  // The page comes last: a starter cut off halfway, by closing the tab for example, has no page yet.
  for (const [path, text] of Object.entries(STARTER_FILES).reverse()) {
    if (turn !== loading) return; // A project was opened: its folder must not get starter files.
    if (!files.has(path)) await writePath(path, text, null);
  }
  if (turn !== loading) return;
  renderTree();
  openTab('index.html');
}

function renderTree() {
  const q = searchQuery.trim().toLowerCase();
  treeEl.replaceChildren();
  const names = [...files.keys()].sort();
  for (const path of names) {
    if (q && !path.toLowerCase().includes(q) && !(files.get(path).text ?? '').toLowerCase().includes(q)) continue;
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

// Colors follow the desktop's light or dark theme (style.css), unlike CodeMirror's own, which are for white pages.
const colors = CM?.HighlightStyle && CM.syntaxHighlighting(CM.HighlightStyle.define([
  { tag: [CM.tags.keyword, CM.tags.operatorKeyword, CM.tags.modifier, CM.tags.tagName], color: 'var(--code-keyword)' },
  { tag: [CM.tags.string, CM.tags.regexp, CM.tags.attributeValue], color: 'var(--code-string)' },
  { tag: [CM.tags.number, CM.tags.bool, CM.tags.null, CM.tags.unit, CM.tags.color], color: 'var(--code-number)' },
  { tag: [CM.tags.attributeName, CM.tags.propertyName, CM.tags.className, CM.tags.definition(CM.tags.variableName)], color: 'var(--code-name)' },
  { tag: [CM.tags.comment, CM.tags.meta], color: 'var(--muted)', fontStyle: 'italic' },
  { tag: CM.tags.heading, fontWeight: 'bold' },
]));

function setEditorText(text, path) {
  editorEl.replaceChildren();
  if (CM?.EditorView) {
    const lang = languageFor(path);
    const extensions = [CM.basicSetup, CM.EditorView.lineWrapping];
    if (colors) extensions.push(colors);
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
          showDirty();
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
      showDirty();
      renderTabs();
    });
    editorEl.append(area);
    editorView = { state: { doc: { toString: () => area.value } } };
  }
}

function showFile(path) {
  if (!files.get(path).binary) return setEditorText(files.get(path).text, path);
  const note = document.createElement('p');
  note.className = 'not-text';
  note.textContent = 'This file is not text, so it cannot be edited here. It is still part of the preview and the package.';
  editorEl.replaceChildren(note);
}

function openTab(path) {
  if (!files.has(path)) return;
  if (!tabs.includes(path)) tabs.push(path);
  activePath = path;
  selectedPath = path;
  showFile(path);
  renderTabs();
  renderTree();
}

async function closeTab(path) {
  if (dirty.has(path)) {
    if (!window.confirm(`Close ${path} without saving?`)) return;
    const item = { path, rev: files.get(path).rev, mime: files.get(path).mime };
    await readInto(item).catch(() => files.delete(path));
  }
  const idx = tabs.indexOf(path);
  if (idx !== -1) tabs.splice(idx, 1);
  if (activePath === path) activePath = tabs[idx] || tabs[idx - 1] || '';
  dirty.delete(path);
  showDirty();
  if (activePath) showFile(activePath);
  else editorEl.replaceChildren();
  renderTabs();
}

async function saveAll() {
  if (activePath && !files.get(activePath)?.binary) dirty.add(activePath);
  for (const path of [...dirty]) {
    const rec = files.get(path);
    if (rec) await writePath(path, rec.text, rec.rev || null);
  }
  renderTabs();
}

const consoleLog = [];
function appendConsole(entry) {
  consoleLog.push(entry);
  if (consoleLog.length > 500) consoleLog.shift();
  const line = document.createElement('div');
  line.className = `line ${entry.level}`;
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = entry.line ? `${entry.level} ${entry.file ? `${entry.file}:` : 'line '}${entry.line}` : entry.level;
  const body = document.createElement('span');
  body.textContent = entry.text || entry.args?.join(' ') || '';
  line.append(meta, body);
  consoleEl.append(line);
  consoleEl.scrollTop = consoleEl.scrollHeight;
}

function clearConsole() {
  consoleLog.length = 0;
  consoleEl.replaceChildren();
}

/** Files a web page can use. Notes, sheets and other project files stay out of the preview and the package. */
const WEB = /\.(html?|css|m?js|json|svg|png|jpe?g|gif|webp|avif|ico|woff2?|mp3|wav|ogg|m4a|mp4|webm|txt)$/i;
async function siteFiles(entry = 'index.html') {
  const dir = entry.includes('/') ? entry.slice(0, entry.lastIndexOf('/') + 1) : '';
  const out = {};
  for (const [path, rec] of files) {
    if (!path.startsWith(dir) || !WEB.test(path) || path.endsWith('.board.json')) continue;
    if (rec.binary && !rec.content) {
      const { content, encoding } = await home.api.read(path);
      // The desktop hands a binary file over as base64 text.
      rec.content = typeof content === 'string' && encoding === 'base64' ? Uint8Array.from(atob(content), (char) => char.charCodeAt(0)) : content;
    }
    out[path] = rec.binary ? rec.content : rec.text;
    if (out[path] instanceof Blob) out[path] = rec.content = new Uint8Array(await out[path].arrayBuffer());
  }
  return out;
}

const previewEntry = () => (/\.html?$/i.test(activePath) ? activePath : files.has('index.html') ? 'index.html' : [...files.keys()].find((path) => /\.html?$/i.test(path)));

async function runPreview(entry = previewEntry()) {
  if (!entry) throw new Error('There is no HTML file to preview.');
  previewCol.hidden = false;
  work.classList.add('preview-on');
  el('run-preview').setAttribute('aria-pressed', 'true');
  preview.setAttribute('sandbox', PREVIEW_SANDBOX);
  clearConsole();
  preview.srcdoc = buildPreviewDocument(await siteFiles(entry), { entry });
  return entry;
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

const toBytes = (content) => (typeof content === 'string' ? strToU8(content) : new Uint8Array(content));

async function siteZip() {
  if (!zipSync) throw new Error('ZIP support is not loaded.');
  const payload = {};
  for (const [path, content] of Object.entries(await siteFiles())) payload[path] = toBytes(content);
  return { bytes: zipSync(payload), names: Object.keys(payload) };
}
async function exportZip() {
  const { bytes } = await siteZip();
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

async function buildPackageBytes() {
  const draft = readDraft();
  const entry = draft.entry.trim() || 'index.html';
  const site = await siteFiles(entry);
  draft.assets = collectPackageAssets(site, entry);
  const { ok, fieldErrors } = validatePackageDraft(draft);
  showFieldErrors(fieldErrors);
  if (!ok) return null;
  const manifest = buildCodePackageManifest(draft);
  const map = buildPackageFileMap(site, manifest);
  if (!zipSync) throw new Error('ZIP support is not loaded.');
  const encoded = {};
  for (const [path, content] of Object.entries(map)) encoded[path] = toBytes(content);
  return { bytes: zipSync(encoded), manifest };
}

/** Say what goes into the package before it is built. */
async function listPackageFiles() {
  const names = Object.keys(await siteFiles(el('pkg-entry').value.trim() || 'index.html'));
  el('pkg-files').textContent = names.length ? `Files in the package: ${names.join(', ')}` : 'There are no web files here yet.';
}
el('pkg-entry').addEventListener('change', () => void listPackageFiles().catch(() => {}));

el('new-site').addEventListener('click', () => createStarter().catch(report));
el('save-files').addEventListener('click', () => saveAll().catch(report));
el('open-folder').addEventListener('click', async () => {
  if (dirty.size && !window.confirm('Open another folder without saving your changes?')) return;
  try {
    if (await openHome(await folderHome())) openTab(files.has('index.html') ? 'index.html' : files.keys().next().value);
  } catch (err) {
    if (err?.code !== 'denied') report(err);
  }
});
el('run-preview').addEventListener('click', () => runPreview().catch(report));
el('reload-preview').addEventListener('click', () => runPreview().catch(report));
el('clear-console').addEventListener('click', () => clearConsole());
el('export-zip').addEventListener('click', () => exportZip().catch(report));
el('author-pkg').addEventListener('click', () => {
  el('pkg-dialog').showModal();
  void listPackageFiles().catch(() => {});
});
el('pkg-cancel').addEventListener('click', () => el('pkg-dialog').close());
el('pkg-bump').addEventListener('click', () => {
  try {
    el('pkg-version').value = bumpSemver(el('pkg-version').value || '1.0.0');
  } catch (err) {
    el('err-version').textContent = err.message;
  }
});
const packageName = (manifest) => `${manifest.id}-${manifest.version}.zip`;
el('pkg-save').addEventListener('click', async () => {
  try {
    const built = await buildPackageBytes();
    if (!built) return;
    downloadBlob(packageName(built.manifest), built.bytes, 'application/zip');
    el('pkg-dialog').close();
  } catch (err) {
    el('err-form').textContent = err.message;
  }
});
el('pkg-install').addEventListener('click', async () => {
  try {
    const built = await buildPackageBytes();
    if (!built) return;
    await globalThis.Phy.installApp(packageName(built.manifest), built.bytes);
    el('pkg-dialog').close();
  } catch (err) {
    el('err-form').textContent = err.message;
  }
});
el('pkg-files-save').addEventListener('click', async () => {
  try {
    const built = await buildPackageBytes();
    if (!built) return;
    await home.api.write(packageName(built.manifest), built.bytes, { mime: 'application/zip', expectedRev: null });
    el('pkg-dialog').close();
    globalThis.Studio?.toast?.(`Saved ${packageName(built.manifest)} beside the site.`);
  } catch (err) {
    el('err-form').textContent = isConflict(err) || err?.code === 'ECONFLICT' ? 'That version is already saved here. Choose Bump version first.' : err.message;
  }
});
el('search').addEventListener('input', () => {
  searchQuery = el('search').value;
  renderTree();
});
el('toggle-left').addEventListener('click', () => document.querySelector('.app').classList.toggle('left-on'));
el('new-file').addEventListener('click', async () => {
  const name = window.prompt('File name', 'untitled.js')?.trim();
  if (!name) return;
  try {
    await writePath(name, '', null);
    openTab(name);
  } catch (err) {
    report(err);
  }
});
el('new-folder').addEventListener('click', async () => {
  const name = window.prompt('Folder name', 'src')?.trim();
  if (!name) return;
  await home.api.create(name, { type: 'folder' }).then(() => globalThis.Studio?.toast?.(`Made the folder ${name}. Use it in a file name, like ${name}/page.html.`), report);
});
async function renamePath(from, dest) {
  if (files.has(dest)) throw new Error(`${dest} already exists.`);
  const moved = await home.api.rename(from, dest);
  files.set(dest, { ...files.get(from), rev: moved?.rev || files.get(from).rev, mime: mimeFor(dest) });
  files.delete(from);
  if (dirty.delete(from)) dirty.add(dest);
  const at = tabs.indexOf(from);
  if (at !== -1) tabs[at] = dest;
  if (activePath === from) activePath = dest;
  selectedPath = dest;
  openTab(dest);
}
async function deletePath(path) {
  await home.api.delete(path);
  dirty.delete(path);
  await closeTab(path);
  files.delete(path);
  if (selectedPath === path) selectedPath = '';
  renderTree();
}
el('rename-node').addEventListener('click', async () => {
  const from = selectedPath;
  if (!from) return;
  const name = window.prompt('New name', from.split('/').pop())?.trim();
  if (!name || name === from.split('/').pop()) return;
  const dest = from.includes('/') ? `${from.slice(0, from.lastIndexOf('/') + 1)}${name}` : name;
  try {
    await renamePath(from, dest);
  } catch (err) {
    report(err);
  }
});
el('delete-node').addEventListener('click', async () => {
  const path = selectedPath;
  if (!path || !window.confirm(`Move ${path} to Trash?`)) return;
  try {
    await deletePath(path);
  } catch (err) {
    report(err);
  }
});
const latest = async (path) => (await home.api.read(path)).rev;
el('conflict-reload').addEventListener('click', async () => {
  const path = conflictPath;
  dirty.delete(path);
  await readInto({ path, rev: '', mime: mimeFor(path) }).then(() => { hideConflict(); showDirty(); openTab(path); }, report);
});
el('conflict-mine').addEventListener('click', async () => {
  const path = conflictPath;
  try {
    await writePath(path, files.get(path).text, await latest(path));
    renderTabs();
  } catch (err) {
    report(err);
  }
});
el('conflict-copy').addEventListener('click', async () => {
  const path = conflictPath;
  const dot = path.lastIndexOf('.');
  for (let n = 1; ; n += 1) {
    const copy = `${path.slice(0, dot)} (mine${n > 1 ? ` ${n}` : ''})${path.slice(dot)}`;
    if (files.has(copy)) continue;
    try {
      await writePath(copy, files.get(path).text, null);
      dirty.delete(path);
      await readInto({ path, rev: '', mime: mimeFor(path) });
      showDirty();
      openTab(path);
    } catch (err) {
      report(err);
    }
    return;
  }
});
window.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 's') {
    event.preventDefault();
    saveAll().catch(report);
  }
});

/** A file handed over by the desktop: with its project's folder, or by itself. */
let settled = Promise.resolve(); // the folder or file being opened; tools wait for it
globalThis.Phy?.documents?.onOpen?.((opened) => { settled = openDocument(opened); });
async function openDocument(opened) {
  try {
    if (opened.workspaceId && opened.relPath) {
      if (home?.kind !== 'folder' || home.workspaceId !== opened.workspaceId) {
        loading += 1; // Drop a load of this app's own folder that is still running.
        if (!(await openHome(await folderHome()))) return;
      } else if (!files.has(opened.relPath)) await takeOutsideChanges();
      if (files.has(opened.relPath)) return openTab(opened.relPath);
    }
    const next = singleHome(opened);
    if (!(await openHome(next))) return;
    const record = await next.api.read();
    files.set(opened.name, { text: await contentOf(record), rev: record.rev || opened.rev || '', mime: mimeFor(opened.name) });
    openTab(opened.name);
  } catch (err) {
    report(err);
  }
}

globalThis.CodeStudio = {
  files,
  createStarter,
  saveAll,
  runPreview,
  exportZip,
  buildPackageBytes,
  home: () => home,
  getConsole: () => [...consoleEl.querySelectorAll('.line')].map((node) => node.textContent),
  previewSandbox: () => preview.getAttribute('sandbox'),
  activePath: () => activePath,
};

// Opened by itself: carry on with this app's own site, or start one.
const start = async () => {
  const turn = loading;
  await new Promise((done) => setTimeout(done, 0));
  if (turn !== loading) return;
  if (!(await openHome(ownHome()))) return;
  const cutOff = !files.has('index.html') && [...files].every(([path, file]) => STARTER_FILES[path] === file.text);
  if (files.size && !cutOff) openTab(files.has('index.html') ? 'index.html' : files.keys().next().value);
  else await createStarter();
};
settled = start().catch(report);

/* ---------- For agents ---------- */
const pathArg = (value) => {
  const path = relative(String(value ?? '').trim());
  if (!path || path.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Give a file path inside the site, such as css/main.css.');
  return path;
};
const fileArg = (value) => {
  const path = pathArg(value);
  if (!files.has(path)) throw new Error(`There is no file "${path}". Call list_files.`);
  return path;
};
const notBeingEdited = (path) => { if (dirty.has(path)) throw new Error(`The person has unsaved edits in ${path}. Ask them to save first.`); };
const textOf = (path) => {
  if (files.get(path).binary) throw new Error(`${path} is not a text file, so it cannot be read or edited here.`);
  return files.get(path).text;
};
const fileView = (path) => ({ path, ...(files.get(path).binary ? { text: false } : { text: true, lines: files.get(path).text.split('\n').length }), unsaved: dirty.has(path) });
async function agentWrite(path, text) {
  notBeingEdited(path);
  if (!TEXT.test(path)) throw new Error('Only text files can be written: HTML, CSS, JavaScript, JSON, SVG, Markdown and the like.');
  if (text.length > MAX_TEXT) throw new Error('A file can have up to 1 MB of text.');
  const isNew = !files.has(path);
  try {
    await writePath(path, text, files.get(path)?.rev || null);
  } catch (err) {
    if (!err?.shown) throw err;
    hideConflict();
    await takeOutsideChanges();
    throw new Error(`${path} changed somewhere else, so nothing was written. Read it again.`);
  }
  if (path === activePath) setEditorText(text, path);
  else openTab(path); // The person sees what is being worked on.
  renderTree();
  renderTabs();
  return { ...fileView(path), created: isNew };
}
const consoleView = () => consoleLog.map(({ level, text, file, line }) => ({ level, text, ...(file ? { file } : {}), ...(line ? { line } : {}) }));
async function saveBeside(name, bytes) {
  const taken = new Set((await walk()).map((item) => item.path));
  const dot = name.lastIndexOf('.');
  let path = name;
  for (let n = 2; taken.has(path); n += 1) path = `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
  await home.api.write(path, bytes, { mime: 'application/zip', expectedRev: null });
  return path;
}
const tools = {
  list_files: () => ({ folder: home.title || home.root || 'one file', open: activePath || null, files: [...files.keys()].sort().map(fileView) }),
  read_file({ path, from_line = 1, to_line }) {
    const name = fileArg(path);
    const lines = textOf(name).split('\n');
    const first = Math.max(1, Math.trunc(from_line) || 1);
    const last = Math.min(lines.length, Math.trunc(to_line) || lines.length);
    return { ...fileView(name), from_line: first, to_line: last, content: lines.slice(first - 1, last).join('\n') };
  },
  search({ query }) {
    const text = String(query ?? '').toLowerCase();
    if (!text) throw new Error('Give text to search for.');
    const matches = [];
    for (const [path, file] of files) for (const [i, line] of (file.text ?? '').split('\n').entries()) if (matches.length < 200 && line.toLowerCase().includes(text)) matches.push({ path, line: i + 1, text: line.trim().slice(0, 300) });
    return { matches };
  },
  write_file({ path, content }) {
    if (typeof content !== 'string') throw new Error('Give the content as text.');
    return agentWrite(pathArg(path), content);
  },
  edit_file({ path, edits }) {
    const name = fileArg(path);
    if (!edits?.length) throw new Error('Give at least one edit.');
    let text = textOf(name);
    for (const [i, { old_text: from, new_text: to = '' }] of edits.entries()) {
      const count = from ? text.split(from).length - 1 : 0;
      if (count !== 1) throw new Error(`edits[${i}]: old_text was found ${count} times in ${name}; it must be there exactly once. Nothing was changed.`);
      text = text.replace(from, () => to);
    }
    return agentWrite(name, text);
  },
  async rename_file({ path, to }) {
    const from = fileArg(path);
    notBeingEdited(from);
    const dest = pathArg(to);
    await renamePath(from, dest);
    return fileView(dest);
  },
  async delete_file({ path }) {
    const name = fileArg(path);
    notBeingEdited(name);
    await deletePath(name);
    return { deleted: name, note: 'It is in Trash.' };
  },
  open_file({ path }) {
    const name = fileArg(path);
    openTab(name);
    return { opened: name };
  },
  async run_preview({ entry, wait_ms = 1500 } = {}) {
    const page = entry === undefined ? undefined : fileArg(entry);
    const shown = await runPreview(page);
    await new Promise((done) => setTimeout(done, Math.max(200, Math.min(10000, Number(wait_ms) || 1500))));
    const lines = consoleView();
    return { entry: shown, errors: lines.filter((line) => line.level === 'error').length, console: lines };
  },
  read_console: () => ({ running: !previewCol.hidden, console: consoleView() }),
  async export_zip({ name = 'site.zip' } = {}) {
    const { bytes, names } = await siteZip();
    if (!names.length) throw new Error('There are no web files here yet.');
    return { path: await saveBeside(pathArg(/\.zip$/i.test(name) ? name : `${name}.zip`), bytes), files: names };
  },
  async make_package({ id, version, title, summary, icon, entry, install = false }) {
    for (const [field, value] of Object.entries({ id, version, 'title-input': title, summary, icon, entry })) if (value !== undefined) el(`pkg-${field}`).value = value;
    const built = await buildPackageBytes();
    if (!built) throw new Error([...document.querySelectorAll('#pkg-dialog .err')].map((node) => node.textContent).filter(Boolean).join(' ') || 'The package details are not valid.');
    const path = await saveBeside(packageName(built.manifest), built.bytes);
    // The desktop shows the person what the app may do. They answer in their own time.
    if (install) globalThis.Phy.installApp(packageName(built.manifest), built.bytes).catch(() => {});
    return { path, id: built.manifest.id, version: built.manifest.version, ...(install ? { install: 'The person is asked to install it now.' } : {}) };
  },
};
const CHANGES = new Set(['write_file', 'edit_file', 'rename_file', 'delete_file']);
let queue = Promise.resolve(); // Changes take turns, so each starts from the files the last one left.
Studio.tools(Object.fromEntries(Object.entries(tools).map(([name, run]) => [name, async (input) => {
  let last;
  do { last = settled; await last; } while (last !== settled);
  const work = async () => { await takeOutsideChanges(); return run(input ?? {}); };
  if (!CHANGES.has(name)) return work();
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}])));
})();
