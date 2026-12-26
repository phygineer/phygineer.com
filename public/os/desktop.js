/*
 * Desktop icons and folders for Phygineer Web OS.
 * Pure placement and folder helpers do not touch DOM or IndexedDB at import time.
 * The desktop starts empty; subscribed apps get freely movable icons, dropping
 * one icon on another creates a folder, dropping on a folder adds/merges, and
 * folders open in place.
 */
import { iconLabel, createIconNode as createSharedIconNode } from './catalog.js';

export const DESKTOP_PADDING = 24;
export const DESKTOP_ICON_WIDTH = 92;
export const DESKTOP_ICON_HEIGHT = 96;
export const DESKTOP_GRID_GAP = 14;
export const DEFAULT_FOLDER_NAME = 'Folder';
export const DRAG_THRESHOLD = 5;

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function cloneState(state) {
  return structuredClone(state || {});
}

function ensureMaps(next) {
  if (!next.icons || typeof next.icons !== 'object') next.icons = {};
  if (!next.folders || typeof next.folders !== 'object') next.folders = {};
  if (!Array.isArray(next.subscribed)) next.subscribed = [];
  if (!Array.isArray(next.pinned)) next.pinned = [];
}

function uniqueStrings(list) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const id = cleanText(item);
    if (!id || !isSafeKey(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Clamp an icon coordinate inside the desktop work area.
 */
export function clampIconPosition(pos, workArea) {
  const minX = Number.isFinite(workArea?.x) ? workArea.x + DESKTOP_PADDING : DESKTOP_PADDING;
  const minY = Number.isFinite(workArea?.y) ? workArea.y + DESKTOP_PADDING : DESKTOP_PADDING;
  const areaW = Number.isFinite(workArea?.width) ? workArea.width : 1280;
  const areaH = Number.isFinite(workArea?.height) ? workArea.height : 720;

  const maxX = Math.max(minX, (Number.isFinite(workArea?.x) ? workArea.x : 0) + areaW - DESKTOP_ICON_WIDTH - DESKTOP_PADDING);
  const maxY = Math.max(minY, (Number.isFinite(workArea?.y) ? workArea.y : 0) + areaH - DESKTOP_ICON_HEIGHT - DESKTOP_PADDING);

  const rawX = Number.isFinite(pos?.x) ? pos.x : minX;
  const rawY = Number.isFinite(pos?.y) ? pos.y : minY;

  return {
    x: Math.round(Math.min(maxX, Math.max(minX, rawX))),
    y: Math.round(Math.min(maxY, Math.max(minY, rawY))),
  };
}

function overlaps(a, b, pad = 6) {
  return (
    a.x < b.x + DESKTOP_ICON_WIDTH + pad &&
    a.x + DESKTOP_ICON_WIDTH + pad > b.x &&
    a.y < b.y + DESKTOP_ICON_HEIGHT + pad &&
    a.y + DESKTOP_ICON_HEIGHT + pad > b.y
  );
}

/**
 * Find an open grid slot on the desktop without overlapping occupied positions.
 */
export function findNextIconPosition(occupiedPositions = [], workArea = null) {
  const originX = (Number.isFinite(workArea?.x) ? workArea.x : 0) + DESKTOP_PADDING;
  const originY = (Number.isFinite(workArea?.y) ? workArea.y : 0) + DESKTOP_PADDING;
  const areaW = Number.isFinite(workArea?.width) ? workArea.width : 1280;
  const areaH = Number.isFinite(workArea?.height) ? workArea.height : 720;

  const gap = workArea?.iconGap ?? DESKTOP_GRID_GAP;
  const stepX = DESKTOP_ICON_WIDTH + gap;
  const stepY = DESKTOP_ICON_HEIGHT + gap;
  const cols = Math.max(1, Math.floor((areaW - DESKTOP_PADDING * 2 + gap) / stepX));
  const rows = Math.max(1, Math.floor((areaH - DESKTOP_PADDING * 2 + gap) / stepY));

  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < rows; row++) {
      const candidate = { x: originX + col * stepX, y: originY + row * stepY };
      if (!occupiedPositions.some((pos) => overlaps(candidate, pos, Math.min(6, gap)))) {
        return clampIconPosition(candidate, workArea);
      }
    }
  }

  const count = occupiedPositions.length;
  const col = count % cols;
  const row = Math.floor(count / cols) % rows;
  return clampIconPosition(
    { x: originX + col * stepX + 12, y: originY + row * stepY + 12 },
    workArea,
  );
}

/**
 * Generate a safe unique folder ID that does not collide with existing folders or icons.
 */
export function generateFolderId(state, base = 'folder') {
  const folders = state?.folders && typeof state.folders === 'object' ? state.folders : {};
  const icons = state?.icons && typeof state.icons === 'object' ? state.icons : {};
  const slugBase = cleanText(base)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'folder';

  let n = 1;
  while (n < 10000) {
    const candidate = `${slugBase}-${n}`;
    if (isSafeKey(candidate) && !Object.hasOwn(folders, candidate) && !Object.hasOwn(icons, candidate)) {
      return candidate;
    }
    n++;
  }
  return `folder-${Date.now()}`;
}

function findContainingFolderId(state, slug) {
  const folders = state?.folders;
  if (!folders || typeof folders !== 'object') return null;
  for (const folderId of Object.keys(folders)) {
    if (!isSafeKey(folderId)) continue;
    const folder = folders[folderId];
    if (folder && Array.isArray(folder.apps) && folder.apps.includes(slug)) {
      return folderId;
    }
  }
  return null;
}

function detachAppFromOtherFolders(next, slug, exceptFolderId = null) {
  for (const folderId of Object.keys(next.folders)) {
    if (!isSafeKey(folderId) || folderId === exceptFolderId) continue;
    const folder = next.folders[folderId];
    if (!folder || !Array.isArray(folder.apps) || !folder.apps.includes(slug)) continue;

    const remaining = folder.apps.filter((item) => item !== slug);
    if (remaining.length === 0) {
      delete next.folders[folderId];
      delete next.icons[folderId];
    } else if (remaining.length === 1) {
      const lastSlug = remaining[0];
      if (isSafeKey(lastSlug) && next.icons[folderId] && !next.icons[lastSlug]) {
        next.icons[lastSlug] = { ...next.icons[folderId] };
      }
      delete next.folders[folderId];
      delete next.icons[folderId];
    } else {
      folder.apps = remaining;
    }
  }
}

/**
 * Create a folder from two desktop items (apps or folders).
 * If target is already a folder, adds/merges source into it.
 * If source is a folder and target is an app, merges source + target.
 */
export function createFolder(state, sourceId, targetId, options = {}) {
  const next = cloneState(state);
  ensureMaps(next);

  const src = cleanText(sourceId);
  const dst = cleanText(targetId);
  if (!src || !dst || src === dst || !isSafeKey(src) || !isSafeKey(dst)) return next;

  const srcIsFolder = Object.hasOwn(next.folders, src);
  const dstIsFolder = Object.hasOwn(next.folders, dst);

  if (srcIsFolder && dstIsFolder) {
    return mergeFolders(next, src, dst);
  }
  if (!srcIsFolder && dstIsFolder) {
    return addAppToFolder(next, dst, src);
  }
  if (srcIsFolder && !dstIsFolder) {
    const pos = next.icons[dst] ? { ...next.icons[dst] } : next.icons[src] ? { ...next.icons[src] } : null;
    const merged = addAppToFolder(next, src, dst);
    if (pos) merged.icons[src] = pos;
    return merged;
  }

  // Two standalone apps -> create a new folder at the target's position.
  const folderId =
    typeof options.id === 'string' && isSafeKey(options.id)
      ? options.id
      : generateFolderId(next);
  const name = cleanText(options.name) || DEFAULT_FOLDER_NAME;
  const pos = next.icons[dst]
    ? { ...next.icons[dst] }
    : next.icons[src]
      ? { ...next.icons[src] }
      : options.position
        ? { x: options.position.x, y: options.position.y }
        : null;

  detachAppFromOtherFolders(next, src);
  detachAppFromOtherFolders(next, dst);

  delete next.icons[src];
  delete next.icons[dst];

  next.folders[folderId] = {
    id: folderId,
    name,
    apps: uniqueStrings([dst, src]),
  };
  if (pos) {
    next.icons[folderId] = pos;
  }

  return next;
}

/**
 * Create a user-named folder (e.g., from the app drawer).
 * Can start empty or with an initial list of apps (which are moved out of any other folders).
 */
export function createUserFolder(state, name, apps = [], options = {}) {
  const next = cloneState(state);
  ensureMaps(next);

  const folderName = cleanText(name) || DEFAULT_FOLDER_NAME;
  const folderId =
    typeof options.id === 'string' && isSafeKey(options.id)
      ? options.id
      : generateFolderId(next, folderName);

  const appList = uniqueStrings(apps);
  for (const slug of appList) {
    detachAppFromOtherFolders(next, slug, folderId);
    delete next.icons[slug];
  }

  next.folders[folderId] = {
    id: folderId,
    name: folderName,
    apps: appList,
  };
  if (options.position && Number.isFinite(options.position.x) && Number.isFinite(options.position.y)) {
    next.icons[folderId] = { x: Math.round(options.position.x), y: Math.round(options.position.y) };
  }

  return next;
}

/**
 * Add an app slug into an existing folder, detaching it from any other folder
 * and removing its standalone desktop icon.
 */
export function addAppToFolder(state, folderId, slug) {
  const next = cloneState(state);
  ensureMaps(next);

  const fid = cleanText(folderId);
  const appSlug = cleanText(slug);
  if (!fid || !appSlug || !isSafeKey(fid) || !isSafeKey(appSlug)) return next;
  if (!Object.hasOwn(next.folders, fid)) return next;

  detachAppFromOtherFolders(next, appSlug, fid);
  delete next.icons[appSlug];

  const folder = next.folders[fid];
  folder.apps = uniqueStrings([...(folder.apps || []), appSlug]);
  return next;
}

/**
 * Merge sourceFolderId into targetFolderId, keeping unique app order and
 * removing the source folder and its desktop icon.
 */
export function mergeFolders(state, sourceFolderId, targetFolderId, options = {}) {
  const next = cloneState(state);
  ensureMaps(next);

  const srcId = cleanText(sourceFolderId);
  const dstId = cleanText(targetFolderId);
  if (!srcId || !dstId || srcId === dstId || !isSafeKey(srcId) || !isSafeKey(dstId)) return next;
  if (!Object.hasOwn(next.folders, srcId) || !Object.hasOwn(next.folders, dstId)) return next;

  const src = next.folders[srcId];
  const dst = next.folders[dstId];

  dst.apps = uniqueStrings([...(dst.apps || []), ...(src.apps || [])]);
  if (cleanText(options.name)) {
    dst.name = cleanText(options.name);
  }

  delete next.folders[srcId];
  delete next.icons[srcId];
  return next;
}

/**
 * Remove one app from a folder and place it back on the desktop.
 * When dissolveSingle is true (default), a folder left with 1 app dissolves and
 * that remaining app becomes a standalone icon at the folder's position; an empty
 * folder is deleted.
 */
export function removeAppFromFolder(state, folderId, slug, options = {}) {
  const next = cloneState(state);
  ensureMaps(next);

  const fid = cleanText(folderId);
  const appSlug = cleanText(slug);
  const dissolveSingle = options.dissolveSingle !== false;

  if (!fid || !appSlug || !isSafeKey(fid) || !isSafeKey(appSlug)) return next;
  if (!Object.hasOwn(next.folders, fid)) return next;

  const folder = next.folders[fid];
  if (!Array.isArray(folder.apps) || !folder.apps.includes(appSlug)) return next;

  const remaining = folder.apps.filter((item) => item !== appSlug);
  const folderPos = next.icons[fid] ? { ...next.icons[fid] } : null;

  if (options.position && Number.isFinite(options.position.x) && Number.isFinite(options.position.y)) {
    next.icons[appSlug] = {
      x: Math.round(options.position.x),
      y: Math.round(options.position.y),
    };
  } else if (folderPos && !next.icons[appSlug]) {
    next.icons[appSlug] = {
      x: folderPos.x + DESKTOP_ICON_WIDTH + DESKTOP_GRID_GAP,
      y: folderPos.y,
    };
  }

  if (dissolveSingle && remaining.length === 0) {
    delete next.folders[fid];
    delete next.icons[fid];
  } else if (dissolveSingle && remaining.length === 1) {
    const lastSlug = remaining[0];
    if (isSafeKey(lastSlug) && folderPos && !next.icons[lastSlug]) {
      next.icons[lastSlug] = folderPos;
    }
    delete next.folders[fid];
    delete next.icons[fid];
  } else {
    folder.apps = remaining;
  }

  return next;
}

/**
 * Split an entire folder back into individual standalone desktop icons.
 */
export function splitFolder(state, folderId, options = {}) {
  const next = cloneState(state);
  ensureMaps(next);

  const fid = cleanText(folderId);
  if (!fid || !isSafeKey(fid) || !Object.hasOwn(next.folders, fid)) return next;

  const folder = next.folders[fid];
  const apps = uniqueStrings(folder.apps);
  const basePos = next.icons[fid] ? { ...next.icons[fid] } : null;
  const positions = options.positions && typeof options.positions === 'object' ? options.positions : null;
  const workArea = options.workArea || null;

  delete next.folders[fid];
  delete next.icons[fid];

  const occupied = Object.values(next.icons).filter(
    (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y),
  );

  apps.forEach((slug, index) => {
    const provided = positions && Object.hasOwn(positions, slug) ? positions[slug] : null;
    if (provided && Number.isFinite(provided.x) && Number.isFinite(provided.y)) {
      const pos = workArea ? clampIconPosition(provided, workArea) : { x: Math.round(provided.x), y: Math.round(provided.y) };
      next.icons[slug] = pos;
      occupied.push(pos);
      return;
    }
    if (index === 0 && basePos) {
      const pos = workArea ? clampIconPosition(basePos, workArea) : basePos;
      next.icons[slug] = pos;
      occupied.push(pos);
      return;
    }
    const pos = findNextIconPosition(occupied, workArea);
    next.icons[slug] = pos;
    occupied.push(pos);
  });

  return next;
}

/**
 * Rename a folder safely. Empty names keep the existing name.
 */
export function renameFolder(state, folderId, name) {
  const next = cloneState(state);
  ensureMaps(next);

  const fid = cleanText(folderId);
  const nextName = cleanText(name);
  if (!fid || !nextName || !isSafeKey(fid) || !Object.hasOwn(next.folders, fid)) return next;

  next.folders[fid].name = nextName;
  return next;
}

/**
 * Work area for icon layout. Phone and desktop share the same state; only the
 * rectangle changes. Workspace project pins are file paths and are not dock pins.
 */
export function desktopWorkAreaForLayout(layoutMode, viewport = {}) {
  const phone = layoutMode === 'phone';
  return {
    x: Number.isFinite(viewport.x) ? viewport.x : 0,
    y: Number.isFinite(viewport.y) ? viewport.y : 0,
    width: Number.isFinite(viewport.width) ? viewport.width : phone ? 390 : 1280,
    height: Number.isFinite(viewport.height) ? viewport.height : phone ? 700 : 720,
  };
}

/**
 * Build desktop icon entries for phone or desktop from the same persisted state.
 */
export function getDesktopEntriesForLayout(state, catalogApps = [], { layoutMode = 'desktop', viewport = null } = {}) {
  return getDesktopEntries(state, catalogApps, desktopWorkAreaForLayout(layoutMode, viewport || {}));
}

/**
 * Build the list of visible desktop entries (standalone subscribed apps and non-empty folders)
 * with guaranteed non-overlapping positions.
 */
export function getDesktopEntries(state, catalogApps = [], workArea = null) {
  const subscribed = new Set(Array.isArray(state?.subscribed) ? state.subscribed : []);
  const appsBySlug = new Map(
    (Array.isArray(catalogApps) ? catalogApps : [])
      .filter((app) => app && app.slug && subscribed.has(app.slug))
      .map((app) => [app.slug, app]),
  );
  const icons = state?.icons && typeof state.icons === 'object' ? state.icons : {};
  const folders = state?.folders && typeof state.folders === 'object' ? state.folders : {};

  const inFolder = new Set();
  const folderEntries = [];

  for (const folderId of Object.keys(folders)) {
    if (!isSafeKey(folderId)) continue;
    const folder = folders[folderId];
    if (!folder || !Array.isArray(folder.apps)) continue;
    const folderApps = folder.apps
      .filter((slug) => appsBySlug.has(slug))
      .map((slug) => {
        inFolder.add(slug);
        return appsBySlug.get(slug);
      });
    if (folderApps.length === 0) continue;

    const savedPos = icons[folderId];
    const hasSavedPos =
      savedPos && Number.isFinite(savedPos.x) && Number.isFinite(savedPos.y);
    folderEntries.push({
      kind: 'folder',
      id: folderId,
      folder: { ...folder, apps: folderApps.map((app) => app.slug) },
      apps: folderApps,
      position: hasSavedPos ? clampIconPosition(savedPos, workArea) : null,
    });
  }

  const appEntries = [];
  for (const slug of subscribed) {
    if (inFolder.has(slug)) continue;
    const app = appsBySlug.get(slug);
    if (!app) continue;
    const savedPos = icons[slug];
    const hasSavedPos =
      savedPos && Number.isFinite(savedPos.x) && Number.isFinite(savedPos.y);
    appEntries.push({
      kind: 'app',
      id: slug,
      app,
      position: hasSavedPos ? clampIconPosition(savedPos, workArea) : null,
    });
  }

  const entries = [...folderEntries, ...appEntries];
  const occupied = entries.filter((e) => e.position).map((e) => e.position);

  for (const entry of entries) {
    if (!entry.position) {
      entry.position = findNextIconPosition(occupied, workArea);
      occupied.push(entry.position);
    }
  }

  return entries;
}

/**
 * Hit-test a dragged item's center point against other desktop entries.
 * Returns the target entry or null.
 */
export function hitTestDropTarget(entries, draggedId, centerX, centerY) {
  if (!Array.isArray(entries) || !Number.isFinite(centerX) || !Number.isFinite(centerY)) {
    return null;
  }
  for (const entry of entries) {
    if (!entry || entry.id === draggedId || !entry.position) continue;
    const { x, y } = entry.position;
    if (
      centerX >= x &&
      centerX <= x + DESKTOP_ICON_WIDTH &&
      centerY >= y &&
      centerY <= y + DESKTOP_ICON_HEIGHT
    ) {
      return entry;
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*                                Desktop DOM                                 */
/* -------------------------------------------------------------------------- */

function createIconNode(iconName, className = 'os-desktop-glyph') {
  return createSharedIconNode(iconName, className);
}

function setIconTransform(el, x, y) {
  el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

/**
 * Mount the interactive desktop layer inside root.
 * Starts empty and updates whenever state changes.
 */
export function createDesktop({
  root,
  state,
  catalog,
  openApp = null,
  getWorkArea = null,
} = {}) {
  const host = root || document.getElementById('desktop') || document.body;
  const apps = catalog?.apps ?? [];

  const layer = document.createElement('div');
  layer.className = 'os-desktop-icons';
  layer.setAttribute('aria-label', 'Desktop apps');
  host.append(layer);

  let openFolderId = null;
  let folderPopover = null;
  let currentEntries = [];
  const itemElements = new Map();

  function workArea() {
    if (typeof getWorkArea === 'function') return getWorkArea();
    return { x: 0, y: 0, width: window.innerWidth, height: Math.max(200, window.innerHeight - 96) };
  }

  function closeFolder() {
    openFolderId = null;
    if (folderPopover) {
      folderPopover.remove();
      folderPopover = null;
    }
    for (const el of itemElements.values()) {
      if (el.dataset.kind === 'folder') {
        el.setAttribute('aria-expanded', 'false');
      }
    }
  }

  function clearDropHighlights() {
    for (const el of itemElements.values()) {
      el.classList.remove('is-drop-target');
    }
  }

  function renderFolderPopover(entry) {
    if (folderPopover) {
      folderPopover.remove();
      folderPopover = null;
    }

    const popover = document.createElement('div');
    popover.className = 'os-folder-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', `${entry.folder.name} folder`);
    popover.dataset.folderId = entry.id;

    const head = document.createElement('div');
    head.className = 'os-folder-head';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'os-folder-name-input';
    nameInput.value = entry.folder.name;
    nameInput.setAttribute('aria-label', 'Folder name');
    nameInput.addEventListener('change', () => {
      const val = cleanText(nameInput.value);
      if (val && val !== entry.folder.name) {
        void state.update((draft) => renameFolder(draft, entry.id, val));
      } else {
        nameInput.value = entry.folder.name;
      }
    });
    nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        nameInput.blur();
      }
    });

    const splitBtn = document.createElement('button');
    splitBtn.type = 'button';
    splitBtn.className = 'os-btn os-btn-sm os-btn-ghost';
    splitBtn.textContent = 'Ungroup';
    splitBtn.setAttribute('aria-label', `Ungroup ${entry.folder.name} folder`);
    splitBtn.addEventListener('click', () => {
      const area = workArea();
      closeFolder();
      void state.update((draft) => splitFolder(draft, entry.id, { workArea: area }));
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'os-folder-close';
    closeBtn.setAttribute('aria-label', 'Close folder');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', closeFolder);

    head.append(nameInput, splitBtn, closeBtn);

    const grid = document.createElement('div');
    grid.className = 'os-folder-grid';

    for (const app of entry.apps) {
      const tile = document.createElement('div');
      tile.className = 'os-folder-app';

      const launchBtn = document.createElement('button');
      launchBtn.type = 'button';
      launchBtn.className = 'os-folder-app-btn';
      launchBtn.setAttribute('aria-label', `Open ${app.title}`);
      launchBtn.append(createIconNode(app.icon, 'os-folder-app-icon'));
      const label = document.createElement('span');
      label.className = 'os-folder-app-label';
      label.textContent = iconLabel(app);
      launchBtn.append(label);
      launchBtn.addEventListener('click', () => {
        closeFolder();
        if (typeof openApp === 'function') openApp(app.slug);
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'os-folder-app-remove';
      removeBtn.title = `Move ${app.title} out of folder`;
      removeBtn.setAttribute('aria-label', `Move ${app.title} out of ${entry.folder.name}`);
      removeBtn.textContent = '↗';
      removeBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        const area = workArea();
        const occupied = currentEntries.map((item) => item.position);
        const pos = findNextIconPosition(occupied, area);
        void state.update((draft) => removeAppFromFolder(draft, entry.id, app.slug, { position: pos }));
      });

      tile.append(launchBtn, removeBtn);
      grid.append(tile);
    }

    popover.append(head, grid);

    // Anchor in place near the folder's coordinates, clamped to the viewport.
    const popW = 280;
    const popH = Math.min(340, 120 + Math.ceil(entry.apps.length / 3) * 96);
    const area = workArea();
    const px = Math.min(
      Math.max(16, entry.position.x),
      Math.max(16, area.width - popW - 16),
    );
    const py = Math.min(
      Math.max(16, entry.position.y),
      Math.max(16, area.height - popH - 16),
    );
    setIconTransform(popover, px, py);

    host.append(popover);
    folderPopover = popover;
  }

  function attachPointerDrag(btn, entry) {
    btn.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;

      const startX = event.clientX;
      const startY = event.clientY;
      const originX = entry.position.x;
      const originY = entry.position.y;
      let dragging = false;
      let dropTarget = null;

      btn.setPointerCapture(event.pointerId);

      const onMove = (moveEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;

        dragging = true;
        btn.classList.add('is-dragging');
        const nextPos = clampIconPosition({ x: originX + dx, y: originY + dy }, workArea());
        setIconTransform(btn, nextPos.x, nextPos.y);

        const centerX = nextPos.x + DESKTOP_ICON_WIDTH / 2;
        const centerY = nextPos.y + DESKTOP_ICON_HEIGHT / 2;
        dropTarget = hitTestDropTarget(currentEntries, entry.id, centerX, centerY);
        clearDropHighlights();
        if (dropTarget) {
          itemElements.get(dropTarget.id)?.classList.add('is-drop-target');
        }
      };

      const finish = (endEvent) => {
        btn.removeEventListener('pointermove', onMove);
        btn.removeEventListener('pointerup', finish);
        btn.removeEventListener('pointercancel', finish);
        try {
          if (btn.hasPointerCapture(event.pointerId)) {
            btn.releasePointerCapture(event.pointerId);
          }
        } catch {
          /* Ignore already released capture. */
        }
        btn.classList.remove('is-dragging');
        clearDropHighlights();

        if (!dragging) return;
        btn.dataset.justDragged = 'true';
        requestAnimationFrame(() => {
          delete btn.dataset.justDragged;
        });

        if (dropTarget) {
          closeFolder();
          void state.update((draft) => createFolder(draft, entry.id, dropTarget.id));
          return;
        }

        const dx = endEvent.clientX - startX;
        const dy = endEvent.clientY - startY;
        const nextPos = clampIconPosition({ x: originX + dx, y: originY + dy }, workArea());
        void state.update((draft) => {
          draft.icons[entry.id] = nextPos;
        });
      };

      btn.addEventListener('pointermove', onMove);
      btn.addEventListener('pointerup', finish);
      btn.addEventListener('pointercancel', finish);
    });
  }

  function render() {
    const area = { ...workArea(), iconGap: state?.get?.().settings?.appearance?.spacing };
    currentEntries = getDesktopEntries(state?.get?.() ?? {}, apps, area);

    layer.replaceChildren();
    itemElements.clear();

    for (const entry of currentEntries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = entry.kind === 'folder' ? 'os-desktop-icon is-folder' : 'os-desktop-icon';
      btn.dataset.id = entry.id;
      btn.dataset.kind = entry.kind;

      if (entry.kind === 'folder') {
        btn.setAttribute('aria-label', `${entry.folder.name} folder, ${entry.apps.length} apps`);
        btn.setAttribute('aria-expanded', String(openFolderId === entry.id));

        const preview = document.createElement('span');
        preview.className = 'os-desktop-folder-tile';
        preview.setAttribute('aria-hidden', 'true');
        for (const subApp of entry.apps.slice(0, 4)) {
          preview.append(createIconNode(subApp.icon, 'os-desktop-folder-mini'));
        }

        const label = document.createElement('span');
        label.className = 'os-desktop-label';
        label.textContent = entry.folder.name;

        btn.append(preview, label);
        btn.addEventListener('click', () => {
          if (btn.dataset.justDragged) return;
          if (openFolderId === entry.id) {
            closeFolder();
          } else {
            openFolderId = entry.id;
            btn.setAttribute('aria-expanded', 'true');
            renderFolderPopover(entry);
          }
        });
      } else {
        btn.setAttribute('aria-label', entry.app.title);
        const tile = document.createElement('span');
        tile.className = 'os-desktop-tile';
        tile.append(createIconNode(entry.app.icon));

        const label = document.createElement('span');
        label.className = 'os-desktop-label';
        label.textContent = iconLabel(entry.app);
        btn.title = entry.app.title;

        btn.append(tile, label);
        btn.addEventListener('click', () => {
          if (btn.dataset.justDragged) return;
          closeFolder();
          if (typeof openApp === 'function') openApp(entry.app.slug);
        });
      }

      setIconTransform(btn, entry.position.x, entry.position.y);
      attachPointerDrag(btn, entry);
      itemElements.set(entry.id, btn);
      layer.append(btn);
    }

    if (openFolderId) {
      const activeFolder = currentEntries.find((e) => e.kind === 'folder' && e.id === openFolderId);
      if (activeFolder) {
        renderFolderPopover(activeFolder);
      } else {
        closeFolder();
      }
    }
  }

  const onDocPointerDown = (event) => {
    if (!openFolderId || !folderPopover) return;
    if (folderPopover.contains(event.target)) return;
    const folderBtn = itemElements.get(openFolderId);
    if (folderBtn && folderBtn.contains(event.target)) return;
    closeFolder();
  };

  const onDocKeyDown = (event) => {
    if (event.key === 'Escape' && openFolderId) {
      event.preventDefault();
      closeFolder();
    }
  };

  document.addEventListener('pointerdown', onDocPointerDown);
  document.addEventListener('keydown', onDocKeyDown);
  window.addEventListener('resize', render);

  const unsubscribeState =
    state && typeof state.subscribe === 'function' ? state.subscribe(() => render()) : null;

  render();

  return {
    element: layer,
    render,
    closeFolder,
    destroy() {
      closeFolder();
      document.removeEventListener('pointerdown', onDocPointerDown);
      document.removeEventListener('keydown', onDocKeyDown);
      window.removeEventListener('resize', render);
      if (typeof unsubscribeState === 'function') unsubscribeState();
      layer.remove();
    },
  };
}
