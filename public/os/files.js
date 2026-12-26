/*
 * Files app for Phygineer Web OS (first-party window, not sandboxed).
 * Pure helpers are exported at the top so node:test can import this module
 * without a DOM or IndexedDB.
 */
import { bytesToBase64, guessMime, joinPath, normalizePath, parentPath } from './fs.js';
import { matchFileHandlers } from './documents.js';
import { showConfirmDialog } from './store.js';
import {
  bulkMove,
  createOpenWithMemory,
  defaultAppForFile,
  nextAvailableName,
  summarizeBulkResult,
} from './files-ops.js';

export const FILES_WINDOW_ID = 'os-files';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TEXT_MIME_PREFIXES = ['text/'];
const TEXT_MIME_EXACT = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
  'image/svg+xml',
]);
const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'csv',
  'tsv',
  'js',
  'mjs',
  'css',
  'html',
  'htm',
  'xml',
  'svg',
]);

/* -------------------------------------------------------------------------- */
/*                                Pure helpers                                */
/* -------------------------------------------------------------------------- */

/**
 * Format a byte count into a short human-readable string.
 */
export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/**
 * Build clickable breadcrumb segments for an absolute virtual path.
 */
export function getBreadcrumbSegments(dirPath) {
  const norm = normalizePath(dirPath || '/');
  const segments = [{ name: 'All Files', path: '/' }];
  if (norm === '/') return segments;

  const parts = norm.slice(1).split('/');
  let acc = '';
  for (const part of parts) {
    acc += `/${part}`;
    segments.push({ name: part, path: acc });
  }
  return segments;
}

/**
 * Return true when a file should be treated as UTF-8 text rather than binary.
 */
export function isTextMime(mime, fileName = '') {
  const clean = typeof mime === 'string' ? mime.split(';')[0].trim().toLowerCase() : '';
  if (clean && TEXT_MIME_PREFIXES.some((prefix) => clean.startsWith(prefix))) return true;
  if (clean && TEXT_MIME_EXACT.has(clean)) return true;
  const dot = typeof fileName === 'string' ? fileName.lastIndexOf('.') : -1;
  if (dot !== -1 && dot < fileName.length - 1) {
    return TEXT_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
  }
  return false;
}

/** Save files from the computer in `folder`. A name that is taken gets a number; nothing is replaced. */
export async function importFiles(fs, files, folder) {
  const taken = new Set((await fs.list(folder).catch(() => [])).map((entry) => entry.name));
  const imported = [];
  const failed = [];
  for (const file of files) {
    const name = nextAvailableName(file.name, taken);
    taken.add(name);
    try {
      const mime = file.type || guessMime(name);
      const text = isTextMime(mime, name);
      const meta = await fs.writeFile(joinPath(folder, name), text ? await file.text() : new Uint8Array(await file.arrayBuffer()), {
        mime, createParents: true, overwrite: false, ...(text ? { encoding: 'utf8' } : {}),
      });
      imported.push(meta.path);
    } catch (error) {
      failed.push({ name: file.name, message: error?.message || 'Could not save the file' });
    }
  }
  return { imported, failed };
}

/**
 * Build a data URL for downloading or dragging a file record out to the computer.
 */
export function buildDataUrl(record) {
  if (!record || record.type === 'folder') return '';
  const mime = record.mime || guessMime(record.name || record.path) || 'application/octet-stream';
  if (record.encoding === 'base64') {
    return `data:${mime};base64,${record.content || ''}`;
  }
  const encoded = bytesToBase64(new TextEncoder().encode(String(record.content ?? '')));
  return `data:${mime};base64,${encoded}`;
}

/**
 * If a path lies inside /apps/<slug>/..., return that slug so Files can highlight it.
 */
export function detectAppOwnerSlug(filePath) {
  try {
    const norm = normalizePath(filePath);
    const match = norm.match(/^\/apps\/([a-z0-9-]{1,80})(?:\/|$)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** Built-in app that usually opens a file of this type, for "Open with…". */
export function suggestAppForFile(record) {
  return defaultAppForFile(record);
}

/**
 * Rank Open With candidates: registered handlers that match, then the built-in
 * suggestion, then remaining catalog apps. Packaged apps register through
 * createFileHandlerRegistry() (see documents.js).
 */
export function listOpenWithCandidates(record, { catalogApps = [], extraHandlers = [] } = {}) {
  const matched = matchFileHandlers(record, extraHandlers);
  const suggested = suggestAppForFile(record);
  const catalog = Array.isArray(catalogApps) ? catalogApps : [];
  const bySlug = new Map();

  function remember(app, { handler = false, suggestedApp = false } = {}) {
    const slug = app?.slug || app?.appId;
    if (!slug) return;
    const prev = bySlug.get(slug);
    const next = {
      slug,
      title: app.title || prev?.title || slug,
      categoryName: app.categoryName || prev?.categoryName || '',
      handler: Boolean(handler || prev?.handler),
      suggested: Boolean(suggestedApp || prev?.suggested || slug === suggested),
    };
    bySlug.set(slug, next);
  }

  for (const handler of matched) {
    remember(
      { slug: handler.appId, title: handler.title, categoryName: 'Handler' },
      { handler: true, suggestedApp: handler.appId === suggested },
    );
  }
  if (suggested) {
    const fromCatalog = catalog.find((app) => app.slug === suggested);
    remember(fromCatalog || { slug: suggested, title: suggested }, { suggestedApp: true });
  }
  for (const app of catalog) remember(app);

  return [...bySlug.values()].sort((a, b) => {
    if (a.handler !== b.handler) return a.handler ? -1 : 1;
    if (a.suggested !== b.suggested) return a.suggested ? -1 : 1;
    return String(a.title || a.slug).localeCompare(String(b.title || b.slug));
  });
}

/* -------------------------------------------------------------------------- */
/*                                 Icon helper                                */
/* -------------------------------------------------------------------------- */

function makeSvgIcon(draw, className = 'os-files-icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  draw(svg);
  return svg;
}

function svgPath(svg, d) {
  const el = document.createElementNS(SVG_NS, 'path');
  el.setAttribute('d', d);
  svg.append(el);
}

function svgRect(svg, x, y, w, h, rx = 0) {
  const el = document.createElementNS(SVG_NS, 'rect');
  el.setAttribute('x', String(x));
  el.setAttribute('y', String(y));
  el.setAttribute('width', String(w));
  el.setAttribute('height', String(h));
  if (rx) el.setAttribute('rx', String(rx));
  svg.append(el);
}

function svgCircle(svg, cx, cy, r) {
  const el = document.createElementNS(SVG_NS, 'circle');
  el.setAttribute('cx', String(cx));
  el.setAttribute('cy', String(cy));
  el.setAttribute('r', String(r));
  svg.append(el);
}

function createFilesIcon(kind) {
  switch (kind) {
    case 'folder':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z');
      });
    case 'file':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z');
        svgPath(svg, 'M14 3v5h5');
      });
    case 'image':
      return makeSvgIcon((svg) => {
        svgRect(svg, 3, 5, 18, 14, 2);
        svgCircle(svg, 8.5, 10, 1.5);
        svgPath(svg, 'm21 15-4.5-4.5L7 19');
      });
    case 'trash':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M4 7h16');
        svgPath(svg, 'M10 11v6M14 11v6');
        svgPath(svg, 'M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12');
        svgPath(svg, 'M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3');
      });
    case 'apps':
      return makeSvgIcon((svg) => {
        svgRect(svg, 4, 4, 6.5, 6.5, 1.5);
        svgRect(svg, 13.5, 4, 6.5, 6.5, 1.5);
        svgRect(svg, 4, 13.5, 6.5, 6.5, 1.5);
        svgRect(svg, 13.5, 13.5, 6.5, 6.5, 1.5);
      });
    case 'search':
      return makeSvgIcon((svg) => {
        svgCircle(svg, 11, 11, 6.5);
        svgPath(svg, 'M16 16l4 4');
      });
    case 'upload':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M12 15V4');
        svgPath(svg, 'm7 9 5-5 5 5');
        svgPath(svg, 'M5 19h14');
      });
    case 'download':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M12 4v11');
        svgPath(svg, 'm7 10 5 5 5-5');
        svgPath(svg, 'M5 19h14');
      });
    case 'plus':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M12 5v14M5 12h14');
      });
    case 'restore':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M4 12a8 8 0 1 0 2.3-5.6L4 9');
        svgPath(svg, 'M4 4v5h5');
      });
    case 'close':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5');
      });
    default:
      return createFilesIcon('file');
  }
}

/* -------------------------------------------------------------------------- */
/*                               Modal helpers                                */
/* -------------------------------------------------------------------------- */

export function showPromptDialog({
  title,
  label,
  initialValue = '',
  confirmLabel = 'Save',
  placeholder = '',
  host = document.body,
} = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;

    const backdrop = document.createElement('div');
    backdrop.className = 'os-modal-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const dialog = document.createElement('form');
    dialog.className = 'os-modal';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const headingId = `os-prompt-title-${Math.random().toString(36).slice(2, 8)}`;
    dialog.setAttribute('aria-labelledby', headingId);

    const heading = document.createElement('h2');
    heading.id = headingId;
    heading.className = 'os-modal-title';
    heading.textContent = title || 'Enter name';

    const fieldLabel = document.createElement('label');
    fieldLabel.className = 'os-files-modal-label';
    fieldLabel.textContent = label || 'Name';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'os-files-modal-input';
    input.value = initialValue;
    input.placeholder = placeholder;
    fieldLabel.append(input);

    const actions = document.createElement('div');
    actions.className = 'os-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'os-btn os-btn-secondary';
    cancelBtn.textContent = 'Cancel';

    const okBtn = document.createElement('button');
    okBtn.type = 'submit';
    okBtn.className = 'os-btn os-btn-primary';
    okBtn.textContent = confirmLabel;

    actions.append(cancelBtn, okBtn);
    dialog.append(heading, fieldLabel, actions);
    backdrop.append(dialog);
    host.append(backdrop);

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
      resolve(value);
    };

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      }
    };

    dialog.addEventListener('submit', (event) => {
      event.preventDefault();
      finish(input.value.trim() || null);
    });
    cancelBtn.addEventListener('click', () => finish(null));
    backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === backdrop) finish(null);
    });
    document.addEventListener('keydown', onKeyDown, true);

    input.focus();
    input.select();
  });
}

function showAppPickerDialog({ file, apps, suggestedSlug = null, host = document.body } = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;

    const backdrop = document.createElement('div');
    backdrop.className = 'os-modal-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const dialog = document.createElement('div');
    dialog.className = 'os-modal os-files-app-picker';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const headingId = `os-picker-title-${Math.random().toString(36).slice(2, 8)}`;
    dialog.setAttribute('aria-labelledby', headingId);

    const heading = document.createElement('h2');
    heading.id = headingId;
    heading.className = 'os-modal-title';
    heading.textContent = `Open “${file.name}” with app`;

    const desc = document.createElement('p');
    desc.className = 'os-modal-desc';
    desc.textContent =
      'The selected app will be granted read access to this specific file.';

    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.className = 'os-search-input os-files-picker-search';
    filterInput.placeholder = 'Filter apps…';
    filterInput.setAttribute('aria-label', 'Filter apps');

    const listEl = document.createElement('div');
    listEl.className = 'os-files-picker-list';
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-label', 'Apps');

    const actions = document.createElement('div');
    actions.className = 'os-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'os-btn os-btn-secondary';
    cancelBtn.textContent = 'Cancel';

    actions.append(cancelBtn);
    dialog.append(heading, desc, filterInput, listEl, actions);
    backdrop.append(dialog);
    host.append(backdrop);

    let settled = false;
    const finish = (slug) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
      resolve(slug);
    };

    const sortedApps = [...(Array.isArray(apps) ? apps : [])].sort((a, b) => {
      if (a.slug === suggestedSlug) return -1;
      if (b.slug === suggestedSlug) return 1;
      return String(a.title || a.slug).localeCompare(String(b.title || b.slug));
    });

    function renderList() {
      const q = filterInput.value.trim().toLowerCase();
      const filtered = q
        ? sortedApps.filter(
            (app) =>
              String(app.title || '').toLowerCase().includes(q) ||
              String(app.slug || '').toLowerCase().includes(q),
          )
        : sortedApps;

      listEl.replaceChildren();
      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'os-files-picker-empty';
        empty.textContent = 'No matching apps.';
        listEl.append(empty);
        return;
      }

      for (const app of filtered) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'os-files-picker-item';
        btn.setAttribute('role', 'option');
        if (app.slug === suggestedSlug || app.suggested) btn.classList.add('is-suggested');

        const titleSpan = document.createElement('span');
        titleSpan.className = 'os-files-picker-name';
        titleSpan.textContent = app.title || app.slug;

        const metaSpan = document.createElement('span');
        metaSpan.className = 'os-files-picker-meta';
        metaSpan.textContent =
          app.slug === suggestedSlug
            ? detectAppOwnerSlug(file?.path) === app.slug
              ? 'Folder owner'
              : 'Suggested'
            : app.handler
              ? 'File handler'
              : app.categoryName || app.slug;

        btn.append(titleSpan, metaSpan);
        btn.addEventListener('click', () => finish(app.slug));
        listEl.append(btn);
      }
    }

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      }
    };

    filterInput.addEventListener('input', renderList);
    cancelBtn.addEventListener('click', () => finish(null));
    backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === backdrop) finish(null);
    });
    document.addEventListener('keydown', onKeyDown, true);

    renderList();
    filterInput.focus();
  });
}

function triggerDownload(record) {
  const url = buildDataUrl(record);
  if (!url) return;
  const link = document.createElement('a');
  link.href = url;
  link.download = record.name;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
}

function formatDate(timestamp) {
  if (!timestamp || !Number.isFinite(timestamp)) return '';
  try {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

/* -------------------------------------------------------------------------- */
/*                               Files DOM view                               */
/* -------------------------------------------------------------------------- */

/**
 * Create the interactive Files app view and controller.
 */
export function createFilesView({
  fs,
  catalog = null,
  state = null,
  openFileInApp = null,
  openDocument = null,
  fileHandlers = null,
  searchContent = null,
  workspaces = null,
  onFileHistory = null,
  onProjectDrop = null,
  openWithMemory = null,
  defaultAppFor = null,
  initialPath = '/',
} = {}) {
  if (!fs) {
    throw new TypeError('createFilesView() requires an fs instance');
  }

  let currentPath = normalizePath(initialPath || '/');
  let viewMode = 'browse'; // 'browse' | 'trash'
  let layoutMode = 'list'; // 'list' | 'tree'
  let searchQuery = '';
  let selectedPath = null;
  const selectedPaths = new Set();
  let lastClickedPath = null;
  let previewRecord = null;
  let dragDepth = 0;
  let draggingInternalPath = null;
  let draggingPaths = [];
  let destroyed = false;
  const remembered = openWithMemory || createOpenWithMemory();

  const root = document.createElement('div');
  root.className = 'os-files';

  /* Toolbar */
  const toolbar = document.createElement('div');
  toolbar.className = 'os-files-toolbar';

  const searchWrap = document.createElement('div');
  searchWrap.className = 'os-search-field os-files-search';
  searchWrap.append(createFilesIcon('search'));

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'os-search-input';
  searchInput.placeholder = 'Search files and folders';
  searchInput.setAttribute('aria-label', 'Search files');
  searchWrap.append(searchInput);

  const toolbarActions = document.createElement('div');
  toolbarActions.className = 'os-files-toolbar-actions';

  const newFolderBtn = document.createElement('button');
  newFolderBtn.type = 'button';
  newFolderBtn.className = 'os-btn os-btn-sm os-btn-secondary';
  newFolderBtn.append(createFilesIcon('plus'), document.createTextNode('New folder'));

  const uploadBtn = document.createElement('button');
  uploadBtn.type = 'button';
  uploadBtn.className = 'os-btn os-btn-sm os-btn-primary';
  uploadBtn.append(createFilesIcon('upload'), document.createTextNode('Upload'));

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileInput.setAttribute('aria-hidden', 'true');

  const emptyTrashBtn = document.createElement('button');
  emptyTrashBtn.type = 'button';
  emptyTrashBtn.className = 'os-btn os-btn-sm os-btn-danger';
  emptyTrashBtn.append(createFilesIcon('trash'), document.createTextNode('Empty Trash'));
  emptyTrashBtn.hidden = true;

  const listViewBtn = document.createElement('button');
  listViewBtn.type = 'button';
  listViewBtn.className = 'os-btn os-btn-sm os-btn-ghost';
  listViewBtn.textContent = 'List';
  listViewBtn.setAttribute('aria-pressed', 'true');

  const treeViewBtn = document.createElement('button');
  treeViewBtn.type = 'button';
  treeViewBtn.className = 'os-btn os-btn-sm os-btn-ghost';
  treeViewBtn.textContent = 'Tree';
  treeViewBtn.setAttribute('aria-pressed', 'false');

  const bulkMoveBtn = document.createElement('button');
  bulkMoveBtn.type = 'button';
  bulkMoveBtn.className = 'os-btn os-btn-sm os-btn-secondary';
  bulkMoveBtn.textContent = 'Move';
  bulkMoveBtn.hidden = true;

  const bulkTrashBtn = document.createElement('button');
  bulkTrashBtn.type = 'button';
  bulkTrashBtn.className = 'os-btn os-btn-sm os-btn-danger';
  bulkTrashBtn.textContent = 'Trash selected';
  bulkTrashBtn.hidden = true;

  toolbarActions.append(
    listViewBtn,
    treeViewBtn,
    newFolderBtn,
    uploadBtn,
    bulkMoveBtn,
    bulkTrashBtn,
    emptyTrashBtn,
    fileInput,
  );
  toolbar.append(searchWrap, toolbarActions);

  /* Body layout */
  const layout = document.createElement('div');
  layout.className = 'os-files-layout';

  const sidebar = document.createElement('nav');
  sidebar.className = 'os-files-sidebar';
  sidebar.setAttribute('aria-label', 'File locations');

  const navAll = document.createElement('button');
  navAll.type = 'button';
  navAll.className = 'os-files-nav-btn';
  navAll.append(createFilesIcon('folder'), document.createTextNode('All Files'));

  const navApps = document.createElement('button');
  navApps.type = 'button';
  navApps.className = 'os-files-nav-btn';
  navApps.append(createFilesIcon('apps'), document.createTextNode('Apps'));

  const navTrash = document.createElement('button');
  navTrash.type = 'button';
  navTrash.className = 'os-files-nav-btn';
  const trashLabel = document.createElement('span');
  trashLabel.className = 'os-files-nav-label';
  trashLabel.textContent = 'Trash';
  const trashCount = document.createElement('span');
  trashCount.className = 'os-files-nav-badge';
  trashCount.hidden = true;
  navTrash.append(createFilesIcon('trash'), trashLabel, trashCount);

  const treeEl = document.createElement('div');
  treeEl.className = 'os-files-tree';
  treeEl.setAttribute('aria-label', 'Folder tree');
  treeEl.hidden = true;
  sidebar.append(navAll, navApps, navTrash, treeEl);

  /* Main content pane */
  const main = document.createElement('div');
  main.className = 'os-files-main';

  const breadcrumbs = document.createElement('nav');
  breadcrumbs.className = 'os-files-breadcrumbs';
  breadcrumbs.setAttribute('aria-label', 'Current folder path');

  const listWrap = document.createElement('div');
  listWrap.className = 'os-files-list-wrap';

  const listEl = document.createElement('div');
  listEl.className = 'os-files-list';
  listEl.setAttribute('role', 'list');

  const dropOverlay = document.createElement('div');
  dropOverlay.className = 'os-files-drop-overlay';
  dropOverlay.setAttribute('aria-hidden', 'true');
  dropOverlay.textContent = 'Drop files to upload here';

  listWrap.append(listEl, dropOverlay);

  const statusBar = document.createElement('div');
  statusBar.className = 'os-files-status';
  statusBar.setAttribute('role', 'status');
  statusBar.setAttribute('aria-live', 'polite');

  main.append(breadcrumbs, listWrap, statusBar);

  /* Preview / editor pane */
  const preview = document.createElement('aside');
  preview.className = 'os-files-preview';
  preview.hidden = true;
  preview.setAttribute('aria-label', 'File preview');

  layout.append(sidebar, main, preview);
  root.append(toolbar, layout);

  function setStatus(msg, { isError = false } = {}) {
    statusBar.textContent = msg;
    statusBar.classList.toggle('is-error', isError);
  }

  function closePreview() {
    previewRecord = null;
    preview.hidden = true;
    preview.replaceChildren();
  }

  function renderPreview(record) {
    previewRecord = record;
    preview.hidden = false;
    preview.replaceChildren();

    const head = document.createElement('div');
    head.className = 'os-files-preview-head';

    const title = document.createElement('h3');
    title.className = 'os-files-preview-title';
    title.textContent = record.name;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'os-btn os-btn-sm os-btn-ghost';
    closeBtn.setAttribute('aria-label', 'Close preview');
    closeBtn.append(createFilesIcon('close'));
    closeBtn.addEventListener('click', closePreview);

    head.append(title, closeBtn);

    const meta = document.createElement('div');
    meta.className = 'os-files-preview-meta';
    meta.textContent = `${record.mime || 'file'} · ${formatFileSize(record.size)}`;

    const body = document.createElement('div');
    body.className = 'os-files-preview-body';

    const isImage = typeof record.mime === 'string' && record.mime.startsWith('image/');
    const isText = record.encoding !== 'base64' && isTextMime(record.mime, record.name);

    let editor = null;
    if (isImage) {
      const img = document.createElement('img');
      img.className = 'os-files-preview-img';
      img.alt = record.name;
      img.src = buildDataUrl(record);
      body.append(img);
    } else if (record.mime === 'video/mp4' || record.mime === 'video/webm') {
      const video = document.createElement('video');
      video.className = 'os-files-preview-img';
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.setAttribute('aria-label', record.name);
      video.src = buildDataUrl(record);
      body.append(video);
    } else if (isText) {
      editor = document.createElement('textarea');
      editor.className = 'os-files-preview-editor';
      editor.value = String(record.content ?? '');
      editor.setAttribute('aria-label', `Edit ${record.name}`);
      body.append(editor);
    } else {
      const info = document.createElement('p');
      info.className = 'os-files-preview-binary';
      info.textContent = 'Binary file preview is unavailable. You can download it or open it in an app.';
      body.append(info);
    }

    const actions = document.createElement('div');
    actions.className = 'os-files-preview-actions';

    if (editor) {
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'os-btn os-btn-sm os-btn-primary';
      saveBtn.textContent = 'Save';
      saveBtn.addEventListener('click', async () => {
        try {
          const updated = await fs.writeFile(record.path, editor.value, { mime: record.mime, expectedRev: record.rev });
          record.rev = updated.rev;
          record.size = updated.size;
          record.content = editor.value;
          meta.textContent = `${record.mime || 'file'} · ${formatFileSize(record.size)}`;
          setStatus(`Saved ${record.name}`);
          await refresh();
        } catch (err) {
          setStatus(err?.message || 'Could not save file', { isError: true });
        }
      });
      actions.append(saveBtn);
    }

    const extraHandlers = typeof fileHandlers?.list === 'function' ? fileHandlers.list() : [];
    const openWithApps = listOpenWithCandidates(record, {
      catalogApps: catalog?.apps || [],
      extraHandlers,
    });
    if ((typeof openFileInApp === 'function' || typeof openDocument === 'function') && openWithApps.length) {
      const openWithBtn = document.createElement('button');
      openWithBtn.type = 'button';
      openWithBtn.className = 'os-btn os-btn-sm os-btn-soft';
      openWithBtn.textContent = 'Open with…';
      openWithBtn.addEventListener('click', async () => {
        const chosen = await showAppPickerDialog({
          file: record,
          apps: openWithApps,
          suggestedSlug:
            remembered.recall(record) ||
            detectAppOwnerSlug(record.path) ||
            defaultAppFor?.(record) ||
            openWithApps.find((app) => app.suggested)?.slug ||
            suggestAppForFile(record),
        });
        if (!chosen) return;
        try {
          remembered.remember(record, chosen);
          if (typeof openDocument === 'function') {
            await openDocument({
              path: record.path,
              appId: chosen,
              mode: 'readwrite',
              placement: 'tab',
            });
          } else {
            openFileInApp(chosen, record, { writable: true });
          }
          setStatus(`Opened ${record.name} in ${chosen}`);
        } catch (err) {
          setStatus(err?.message || 'Could not open file in app', { isError: true });
        }
      });
      actions.append(openWithBtn);
    }

    if (typeof onFileHistory === 'function') {
      const historyBtn = document.createElement('button');
      historyBtn.type = 'button';
      historyBtn.className = 'os-btn os-btn-sm os-btn-ghost';
      historyBtn.textContent = 'History';
      historyBtn.addEventListener('click', () => onFileHistory(record.path));
      actions.append(historyBtn);
    }

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'os-btn os-btn-sm os-btn-secondary';
    downloadBtn.append(createFilesIcon('download'), document.createTextNode('Download'));
    downloadBtn.addEventListener('click', () => triggerDownload(record));
    actions.append(downloadBtn);

    preview.append(head, meta, body, actions);
  }

  function renderBreadcrumbs() {
    breadcrumbs.replaceChildren();
    if (viewMode === 'trash') {
      const span = document.createElement('span');
      span.className = 'os-files-crumb is-current';
      span.textContent = 'Trash';
      breadcrumbs.append(span);
      return;
    }

    if (searchQuery) {
      const span = document.createElement('span');
      span.className = 'os-files-crumb is-current';
      span.textContent = `Search: “${searchQuery}”`;
      breadcrumbs.append(span);
      return;
    }

    const segments = getBreadcrumbSegments(currentPath);
    segments.forEach((seg, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'os-files-crumb-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '/';
        breadcrumbs.append(sep);
      }
      const isLast = idx === segments.length - 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'os-files-crumb';
      if (isLast) {
        btn.classList.add('is-current');
        btn.setAttribute('aria-current', 'location');
      }
      btn.textContent = seg.name;
      btn.addEventListener('click', () => {
        if (!isLast) {
          currentPath = seg.path;
          selectedPath = null;
          void refresh();
        }
      });

      btn.addEventListener('dragover', (event) => {
        if (!draggingInternalPath || draggingInternalPath === seg.path) return;
        event.preventDefault();
        btn.classList.add('is-drop-target');
      });
      btn.addEventListener('dragleave', () => btn.classList.remove('is-drop-target'));
      btn.addEventListener('drop', async (event) => {
        btn.classList.remove('is-drop-target');
        const src = draggingInternalPath;
        draggingInternalPath = null;
        if (!src) return;
        event.preventDefault();
        event.stopPropagation();
        await handleMoveInto(src, seg.path);
      });

      breadcrumbs.append(btn);
    });
  }

  async function handleMoveInto(srcPath, targetFolderPath) {
    const paths = draggingPaths.length ? draggingPaths : [srcPath];
    draggingPaths = [];
    try {
      const result = await bulkMove(fs, paths, targetFolderPath, { onCollision: 'rename' });
      if (previewRecord && paths.includes(previewRecord.path)) closePreview();
      selectedPaths.clear();
      setStatus(summarizeBulkResult(result), { isError: Boolean(result.failed.length) });
      await refresh();
    } catch (err) {
      setStatus(err?.message || 'Could not move item', { isError: true });
    }
  }

  async function handleOpenDocument(record, { appId, placement = 'tab' } = {}) {
    if (typeof openDocument === 'function') {
      return openDocument({
        path: record.path,
        appId,
        mode: 'readwrite',
        placement,
      });
    }
    if (typeof openFileInApp === 'function' && appId) {
      return openFileInApp(appId, record, { writable: true, placement });
    }
    return null;
  }

  async function handleOpenEntry(entry) {
    if (entry.type === 'folder') {
      viewMode = 'browse';
      searchQuery = '';
      searchInput.value = '';
      currentPath = entry.path;
      selectedPath = null;
      closePreview();
      await refresh();
      return;
    }

    try {
      const record = await fs.readFile(entry.path);
      if (record.encoding === 'base64' && isTextMime(record.mime, record.name)) {
        record.content = await (await fs.readFile(entry.path, { as: 'blob' })).content.text();
      }
      selectedPath = entry.path;
      renderPreview(record);
    } catch (err) {
      setStatus(err?.message || 'Could not read file', { isError: true });
    }
  }

  async function handleRenameEntry(entry) {
    const nextName = await showPromptDialog({
      title: `Rename ${entry.type}`,
      label: 'New name',
      initialValue: entry.name,
      confirmLabel: 'Rename',
    });
    if (!nextName || nextName === entry.name) return;
    try {
      const updated = await fs.rename(entry.path, nextName);
      if (previewRecord?.path === entry.path) {
        const record = await fs.readFile(updated.path);
        renderPreview(record);
      }
      setStatus(`Renamed to ${updated.name}`);
      await refresh();
    } catch (err) {
      setStatus(err?.message || 'Could not rename item', { isError: true });
    }
  }

  async function handleTrashEntry(entry) {
    try {
      await fs.remove(entry.path);
      if (previewRecord && (previewRecord.path === entry.path || previewRecord.path.startsWith(`${entry.path}/`))) {
        closePreview();
      }
      if (selectedPath === entry.path) selectedPath = null;
      setStatus(`Moved “${entry.name}” to Trash`);
      await refresh();
    } catch (err) {
      setStatus(err?.message || 'Could not move item to Trash', { isError: true });
    }
  }

  async function handleImportFiles(fileList) {
    const files = [...(fileList || [])];
    if (files.length === 0) return;

    const { imported, failed } = await importFiles(fs, files, viewMode === 'browse' ? currentPath : '/');
    const done = `Uploaded ${imported.length} ${imported.length === 1 ? 'file' : 'files'}`;
    if (failed.length) setStatus(`${done}. ${failed[0].name}: ${failed[0].message}`, { isError: true });
    else setStatus(done);
    await refresh();
  }

  function syncBulkButtons() {
    const count = selectedPaths.size;
    bulkMoveBtn.hidden = count === 0 || viewMode === 'trash';
    bulkTrashBtn.hidden = count === 0 || viewMode === 'trash';
    bulkMoveBtn.textContent = count > 1 ? `Move ${count}` : 'Move';
    bulkTrashBtn.textContent = count > 1 ? `Trash ${count}` : 'Trash selected';
  }

  function selectRange(entries, fromPath, toPath) {
    const paths = entries.map((item) => item.path);
    const a = paths.indexOf(fromPath);
    const b = paths.indexOf(toPath);
    if (a === -1 || b === -1) {
      selectedPaths.add(toPath);
      return;
    }
    const [start, end] = a < b ? [a, b] : [b, a];
    for (let i = start; i <= end; i += 1) selectedPaths.add(paths[i]);
  }

  function renderBrowseRow(entry, entries) {
    const row = document.createElement('div');
    row.className = 'os-files-row';
    row.setAttribute('role', 'listitem');
    row.draggable = true;
    if (selectedPath === entry.path) row.classList.add('is-selected');
    if (selectedPaths.has(entry.path)) row.classList.add('is-multi-selected');

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'os-files-row-check';
    check.checked = selectedPaths.has(entry.path);
    check.setAttribute('aria-label', `Select ${entry.name}`);
    check.addEventListener('click', (event) => event.stopPropagation());
    check.addEventListener('change', () => {
      if (check.checked) selectedPaths.add(entry.path);
      else selectedPaths.delete(entry.path);
      lastClickedPath = entry.path;
      syncBulkButtons();
      row.classList.toggle('is-multi-selected', check.checked);
    });

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'os-files-row-main';
    const iconKind =
      entry.type === 'folder'
        ? 'folder'
        : typeof entry.mime === 'string' && entry.mime.startsWith('image/')
          ? 'image'
          : 'file';
    mainBtn.append(createFilesIcon(iconKind));

    const nameSpan = document.createElement('span');
    nameSpan.className = 'os-files-row-name';
    nameSpan.textContent = entry.name;
    mainBtn.append(nameSpan);

    if (searchQuery && entry.parent) {
      const loc = document.createElement('span');
      loc.className = 'os-files-row-loc';
      loc.textContent = entry.parent;
      mainBtn.append(loc);
    }

    mainBtn.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey) {
        if (selectedPaths.has(entry.path)) selectedPaths.delete(entry.path);
        else selectedPaths.add(entry.path);
        lastClickedPath = entry.path;
        selectedPath = entry.path;
        syncBulkButtons();
        void refresh();
        return;
      }
      if (event.shiftKey && lastClickedPath) {
        selectRange(entries, lastClickedPath, entry.path);
        selectedPath = entry.path;
        syncBulkButtons();
        void refresh();
        return;
      }
      selectedPath = entry.path;
      lastClickedPath = entry.path;
      if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
        selectedPaths.clear();
        selectedPaths.add(entry.path);
      }
      syncBulkButtons();
      void handleOpenEntry(entry);
    });
    mainBtn.addEventListener('dblclick', async (event) => {
      event.preventDefault();
      if (entry.type !== 'file') return;
      try {
        const record = await fs.readFile(entry.path);
        const appId = remembered.recall(record) || suggestAppForFile(record);
        await handleOpenDocument(record, { appId, placement: 'tab' });
      } catch (err) {
        setStatus(err?.message || 'Could not open file', { isError: true });
      }
    });

    const sizeSpan = document.createElement('span');
    sizeSpan.className = 'os-files-row-size';
    sizeSpan.textContent = entry.type === 'folder' ? 'Folder' : formatFileSize(entry.size);

    const dateSpan = document.createElement('span');
    dateSpan.className = 'os-files-row-date';
    dateSpan.textContent = formatDate(entry.updatedAt);

    const actions = document.createElement('div');
    actions.className = 'os-files-row-actions';

    if (entry.type === 'file') {
      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'os-btn os-btn-sm os-btn-ghost';
      dlBtn.textContent = 'Save';
      dlBtn.title = `Download ${entry.name}`;
      dlBtn.setAttribute('aria-label', `Download ${entry.name}`);
      dlBtn.addEventListener('click', async () => {
        try {
          triggerDownload(await fs.readFile(entry.path));
        } catch (err) {
          setStatus(err?.message || 'Download failed', { isError: true });
        }
      });
      actions.append(dlBtn);
    }

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'os-btn os-btn-sm os-btn-ghost';
    renameBtn.textContent = 'Rename';
    renameBtn.setAttribute('aria-label', `Rename ${entry.name}`);
    renameBtn.addEventListener('click', () => void handleRenameEntry(entry));

    const trashBtn = document.createElement('button');
    trashBtn.type = 'button';
    trashBtn.className = 'os-btn os-btn-sm os-btn-danger-ghost';
    trashBtn.textContent = 'Trash';
    trashBtn.setAttribute('aria-label', `Move ${entry.name} to Trash`);
    trashBtn.addEventListener('click', () => void handleTrashEntry(entry));

    actions.append(renameBtn, trashBtn);

    row.append(check, mainBtn, sizeSpan, dateSpan, actions);

    // Drag out to computer or internally into a folder.
    row.addEventListener('dragstart', (event) => {
      draggingInternalPath = entry.path;
      draggingPaths = selectedPaths.has(entry.path) && selectedPaths.size ? [...selectedPaths] : [entry.path];
      event.dataTransfer.effectAllowed = 'copyMove';
      event.dataTransfer.setData('text/plain', draggingPaths.join('\n'));
      event.dataTransfer.setData('application/x-phygineer-paths', JSON.stringify(draggingPaths));
      if (entry.type === 'file') {
        void fs
          .readFile(entry.path)
          .then((record) => {
            try {
              const url = buildDataUrl(record);
              if (url) {
                event.dataTransfer.setData(
                  'DownloadURL',
                  `${record.mime || 'application/octet-stream'}:${record.name}:${url}`,
                );
              }
            } catch {
              /* Browser denied async dataTransfer write. */
            }
          })
          .catch(() => {});
      }
    });

    row.addEventListener('dragend', () => {
      draggingInternalPath = null;
      draggingPaths = [];
    });

    if (entry.type === 'folder') {
      row.addEventListener('dragover', (event) => {
        if (!draggingInternalPath || draggingInternalPath === entry.path) return;
        event.preventDefault();
        row.classList.add('is-drop-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
      row.addEventListener('drop', async (event) => {
        row.classList.remove('is-drop-target');
        const src = draggingInternalPath;
        draggingInternalPath = null;
        if (!src) return;
        event.preventDefault();
        event.stopPropagation();
        await handleMoveInto(src, entry.path);
      });
    }

    return row;
  }

  function renderTrashRow(record) {
    const row = document.createElement('div');
    row.className = 'os-files-row is-trashed';
    row.setAttribute('role', 'listitem');

    const mainInfo = document.createElement('div');
    mainInfo.className = 'os-files-row-main is-static';
    mainInfo.append(createFilesIcon(record.type === 'folder' ? 'folder' : 'file'));

    const nameSpan = document.createElement('span');
    nameSpan.className = 'os-files-row-name';
    nameSpan.textContent = record.name;

    const origSpan = document.createElement('span');
    origSpan.className = 'os-files-row-loc';
    origSpan.textContent = record.originalPath;

    mainInfo.append(nameSpan, origSpan);

    const sizeSpan = document.createElement('span');
    sizeSpan.className = 'os-files-row-size';
    sizeSpan.textContent =
      record.type === 'folder' ? `${record.itemCount} item(s)` : formatFileSize(record.size);

    const dateSpan = document.createElement('span');
    dateSpan.className = 'os-files-row-date';
    dateSpan.textContent = formatDate(record.trashedAt);

    const actions = document.createElement('div');
    actions.className = 'os-files-row-actions';

    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'os-btn os-btn-sm os-btn-soft';
    restoreBtn.append(createFilesIcon('restore'), document.createTextNode('Restore'));
    restoreBtn.setAttribute('aria-label', `Restore ${record.name}`);
    restoreBtn.addEventListener('click', async () => {
      try {
        const result = await fs.restoreTrash(record.id, { onConflict: 'error' });
        setStatus(`Restored to ${result.path}`);
        await refresh();
      } catch (err) {
        if (err?.code === 'EEXIST') {
          const ok = await showConfirmDialog({
            title: 'Restore with a new name?',
            message: `${record.originalPath} already exists. Restore “${record.name}” next to it with “(restored)” in the name?`,
            confirmLabel: 'Restore copy',
          });
          if (!ok) return;
          try {
            const result = await fs.restoreTrash(record.id, { onConflict: 'rename' });
            setStatus(`Restored to ${result.path}`);
            await refresh();
          } catch (retryErr) {
            setStatus(retryErr?.message || 'Could not restore item', { isError: true });
          }
        } else {
          setStatus(err?.message || 'Could not restore item', { isError: true });
        }
      }
    });

    actions.append(restoreBtn);
    row.append(mainInfo, sizeSpan, dateSpan, actions);
    return row;
  }

  let turn = 0;
  async function refresh() {
    if (destroyed) return;
    const mine = ++turn; // A slower, older refresh must not add its rows to this one's.

    navAll.classList.toggle('is-active', viewMode === 'browse' && currentPath === '/' && !searchQuery);
    navApps.classList.toggle(
      'is-active',
      viewMode === 'browse' && (currentPath === '/apps' || currentPath.startsWith('/apps/')) && !searchQuery,
    );
    navTrash.classList.toggle('is-active', viewMode === 'trash');

    newFolderBtn.hidden = viewMode === 'trash';
    uploadBtn.hidden = viewMode === 'trash';
    emptyTrashBtn.hidden = viewMode !== 'trash';

    renderBreadcrumbs();

    let trashItems = [];
    try {
      trashItems = await fs.listTrash();
    } catch {
      trashItems = [];
    }
    if (mine !== turn) return;
    trashCount.textContent = String(trashItems.length);
    trashCount.hidden = trashItems.length === 0;
    emptyTrashBtn.disabled = trashItems.length === 0;

    if (viewMode === 'trash') {
      selectedPaths.clear();
      syncBulkButtons();
      listEl.replaceChildren();
      if (trashItems.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'os-files-empty';
        empty.textContent = 'Trash is empty. Deleted files stay here until you empty the Trash.';
        listEl.append(empty);
        return;
      }
      for (const item of trashItems) {
        listEl.append(renderTrashRow(item));
      }
      return;
    }

    let entries = [];
    try {
      if (searchQuery) {
        entries = await fs.search(searchQuery, { dir: '/' });
      } else {
        entries = await fs.list(currentPath);
      }
    } catch (err) {
      if (err?.code === 'ENOENT' && currentPath === '/apps') {
        entries = [];
      } else {
        setStatus(err?.message || 'Could not load folder', { isError: true });
        entries = [];
      }
    }
    if (mine !== turn) return;
    listEl.replaceChildren();
    // "Move 3" and "Trash 3" act on what the list shows, never on something chosen in another folder.
    const listed = new Set(entries.map((entry) => entry.path));
    for (const path of selectedPaths) if (!listed.has(path)) selectedPaths.delete(path);
    syncBulkButtons();

    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'os-files-empty';
      empty.textContent = searchQuery
        ? `No files match “${searchQuery}”.`
        : 'This folder is empty. Create a folder or drag files here from your computer.';
      listEl.append(empty);
      return;
    }

    for (const entry of entries) {
      listEl.append(renderBrowseRow(entry, entries));
    }
    await renderTree();
  }

  async function renderTree() {
    treeEl.hidden = layoutMode !== 'tree';
    layout.classList.toggle('is-tree', layoutMode === 'tree');
    listViewBtn.setAttribute('aria-pressed', String(layoutMode === 'list'));
    treeViewBtn.setAttribute('aria-pressed', String(layoutMode === 'tree'));
    if (layoutMode !== 'tree') return;
    treeEl.replaceChildren();
    async function walk(dir, depth) {
      let items = [];
      try {
        items = await fs.list(dir);
      } catch {
        return;
      }
      for (const item of items.filter((entry) => entry.type === 'folder')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'os-files-tree-item';
        btn.style.paddingLeft = `${8 + depth * 12}px`;
        if (item.path === currentPath) btn.classList.add('is-active');
        btn.append(createFilesIcon('folder'));
        const label = document.createElement('span');
        label.textContent = item.name;
        btn.append(label);
        btn.addEventListener('click', () => {
          viewMode = 'browse';
          currentPath = item.path;
          void refresh();
        });
        btn.addEventListener('dragover', (event) => {
          if (!draggingInternalPath) return;
          event.preventDefault();
          btn.classList.add('is-drop-target');
        });
        btn.addEventListener('drop', async (event) => {
          event.preventDefault();
          const src = draggingInternalPath;
          if (!src) return;
          await handleMoveInto(src, item.path);
        });
        treeEl.append(btn);
        if (currentPath === item.path || currentPath.startsWith(`${item.path}/`)) {
          await walk(item.path, depth + 1);
        }
      }
    }
    await walk('/', 0);
  }

  /* Event wiring */
  navAll.addEventListener('click', () => {
    viewMode = 'browse';
    currentPath = '/';
    searchQuery = '';
    searchInput.value = '';
    closePreview();
    void refresh();
  });

  navApps.addEventListener('click', () => {
    viewMode = 'browse';
    currentPath = '/apps';
    searchQuery = '';
    searchInput.value = '';
    closePreview();
    void refresh();
  });

  navTrash.addEventListener('click', () => {
    viewMode = 'trash';
    searchQuery = '';
    searchInput.value = '';
    closePreview();
    void refresh();
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value.trim();
    if (searchQuery && viewMode === 'trash') viewMode = 'browse';
    void refresh();
  });
  searchInput.addEventListener('keydown', async (event) => {
    if (event.key !== 'Enter' || !searchQuery || typeof searchContent !== 'function') return;
    const workspaceId = workspaces?.getActive?.()?.id;
    const hits = await searchContent({ query: searchQuery, workspaceId, limit: 40 }).catch(() => []);
    if (!hits.length) return;
    listEl.replaceChildren();
    for (const hit of hits) {
      listEl.append(
        renderBrowseRow(
          {
            path: hit.path,
            name: hit.title,
            type: 'file',
            parent: hit.path.slice(0, hit.path.lastIndexOf('/') || 1),
            mime: hit.type,
            size: 0,
          },
          hits,
        ),
      );
    }
    setStatus(`${hits.length} indexed matches`);
  });

  newFolderBtn.addEventListener('click', async () => {
    const name = await showPromptDialog({
      title: 'New folder',
      label: 'Folder name',
      placeholder: 'Untitled folder',
      confirmLabel: 'Create',
    });
    if (!name) return;
    try {
      await fs.mkdir(joinPath(currentPath, name), { recursive: true });
      setStatus(`Created folder “${name}”`);
      await refresh();
    } catch (err) {
      setStatus(err?.message || 'Could not create folder', { isError: true });
    }
  });

  listViewBtn.addEventListener('click', () => {
    layoutMode = 'list';
    void refresh();
  });
  treeViewBtn.addEventListener('click', () => {
    layoutMode = 'tree';
    void refresh();
  });

  bulkMoveBtn.addEventListener('click', async () => {
    const dest = await showPromptDialog({
      title: 'Move selected items',
      label: 'Destination folder',
      initialValue: currentPath,
      confirmLabel: 'Move',
    });
    if (!dest) return;
    const result = await bulkMove(fs, [...selectedPaths], dest, { onCollision: 'rename' });
    selectedPaths.clear();
    setStatus(summarizeBulkResult(result), { isError: Boolean(result.failed.length) });
    await refresh();
  });

  bulkTrashBtn.addEventListener('click', async () => {
    const paths = [...selectedPaths];
    let moved = 0;
    let lastError = null;
    for (const path of paths) {
      try {
        await fs.remove(path);
        moved += 1;
      } catch (err) {
        lastError = err;
      }
    }
    selectedPaths.clear();
    closePreview();
    setStatus(
      lastError
        ? `Moved ${moved} to Trash; one failed: ${lastError.message}`
        : `Moved ${moved} ${moved === 1 ? 'item' : 'items'} to Trash`,
      { isError: Boolean(lastError) },
    );
    await refresh();
  });

  uploadBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    void handleImportFiles(fileInput.files);
    fileInput.value = '';
  });

  emptyTrashBtn.addEventListener('click', async () => {
    const trashItems = await fs.listTrash();
    if (trashItems.length === 0) return;
    const settings = state && typeof state.get === 'function' ? state.get().settings : null;
    const needsConfirm = settings?.confirmPermanentDeletes !== false;
    if (needsConfirm) {
      const confirmed = await showConfirmDialog({
        title: 'Empty Trash?',
        message: `This permanently deletes ${trashItems.length} ${trashItems.length === 1 ? 'item' : 'items'}. This cannot be undone.`,
        confirmLabel: 'Empty Trash',
        danger: true,
      });
      if (!confirmed) return;
    }
    try {
      const result = await fs.emptyTrash();
      setStatus(`Permanently deleted ${result.deleted} ${result.deleted === 1 ? 'item' : 'items'}`);
      await refresh();
    } catch (err) {
      setStatus(err?.message || 'Could not empty Trash', { isError: true });
    }
  });

  // Drag and drop from the computer onto the Files view.
  const hasExternalFiles = (event) => {
    const types = event.dataTransfer?.types;
    return Boolean(types && [...types].includes('Files') && !draggingInternalPath);
  };

  listWrap.addEventListener('dragenter', (event) => {
    if (!hasExternalFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    listWrap.classList.add('is-drag-over');
  });

  listWrap.addEventListener('dragover', (event) => {
    if (!hasExternalFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    listWrap.classList.add('is-drag-over');
  });

  listWrap.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) listWrap.classList.remove('is-drag-over');
  });

  listWrap.addEventListener('drop', (event) => {
    dragDepth = 0;
    listWrap.classList.remove('is-drag-over');
    if (!event.dataTransfer?.files?.length || draggingInternalPath) return;
    event.preventDefault();
    if (viewMode === 'trash') {
      viewMode = 'browse';
      currentPath = '/';
    }
    const projectId = event.dataTransfer.getData('application/x-phygineer-project');
    if (projectId && typeof onProjectDrop === 'function') {
      onProjectDrop({ projectId, files: [...event.dataTransfer.files] });
    }
    void handleImportFiles(event.dataTransfer.files);
  });

  void refresh();

  /** Go to a folder, or to a file's folder with the file open. */
  async function reveal(path) {
    const entry = await fs.stat(path).catch(() => null);
    if (!entry) return setStatus('That file is no longer there', { isError: true });
    await handleOpenEntry(entry.type === 'folder' ? entry : { type: 'folder', path: parentPath(entry.path) || '/' });
    if (entry.type !== 'folder') {
      await handleOpenEntry(entry);
      await refresh();
    }
  }

  return {
    element: root,
    refresh,
    reveal,
    selectedPaths,
    destroy() {
      destroyed = true;
    },
  };
}

export const FILES_PANE = Object.freeze({
  id: 'files',
  title: 'Files',
  icon: 'database',
});

export function createFilesPane(deps = {}) {
  return {
    ...FILES_PANE,
    mount(el, ctx = {}) {
      const view = createFilesView({ ...deps, initialPath: ctx.path || deps.initialPath || '/' });
      el.append(view.element);
      return () => {
        view.destroy();
        view.element.remove();
      };
    },
  };
}

/**
 * Open (or focus) the first-party Files window in the window manager.
 */
export function openFilesWindow({
  wm,
  fs,
  catalog = null,
  state = null,
  openFileInApp = null,
  openDocument = null,
  fileHandlers = null,
  searchContent = null,
  workspaces = null,
  onFileHistory = null,
  onProjectDrop = null,
  defaultAppFor = null,
  initialPath = '/',
  onClose = null,
} = {}) {
  if (!wm || typeof wm.open !== 'function') {
    throw new TypeError('openFilesWindow() requires a window manager');
  }

  const existing = typeof wm.getWindow === 'function' ? wm.getWindow(FILES_WINDOW_ID) : null;
  if (existing) {
    existing.focus();
    return existing;
  }

  const view = createFilesView({
    fs,
    catalog,
    state,
    openFileInApp,
    openDocument,
    fileHandlers,
    searchContent,
    workspaces,
    onFileHistory,
    onProjectDrop,
    defaultAppFor,
    initialPath,
  });

  const handle = wm.open({
    id: FILES_WINDOW_ID,
    slug: FILES_WINDOW_ID,
    title: 'Files',
    icon: 'database',
    content: view.element,
    width: 820,
    height: 540,
    showShare: false,
    onClose(winHandle) {
      view.destroy();
      if (typeof onClose === 'function') onClose(winHandle);
    },
  });

  handle.refresh = () => view.refresh();
  handle.reveal = (path) => view.reveal(path);
  return handle;
}
