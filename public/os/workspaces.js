/*
 * Project workspaces for Phygineer Web OS.
 * Independent of the four virtual desktops: a workspace is a project with roots,
 * recent documents, pins, and a restorable window layout. Window geometry still
 * lives in the window manager; this module stores document paths, not handles.
 * Pure module: no DOM or IndexedDB access at import time.
 */
import { DESKTOP } from './keys.js';
import { isWithinPath, normalizePath } from './fs.js';
import { DESKTOP_COUNT, isDesktopNumber } from './wm.js';
import { getPhoneWindowPlan } from './phone.js';
import { migrateWorkspaceSession } from './workspace-session.js';

export const WORKSPACE_SCHEMA = 1;
export const LAYOUT_SCHEMA = 1;
export const WORKSPACES_KEY = 'desktop:workspaces';
export const WORKSPACES_CHANNEL = 'phygineer-workspaces';

export const PLACEHOLDER_MISSING_APP = 'missing-app';
export const PLACEHOLDER_MOVED_FILE = 'moved-file';
export const PLACEHOLDER_DETACHED_MOUNT = 'detached-mount';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_NAME = 120;
const MAX_RETRY = 12;
const storeLocks = new WeakMap();
const memoryLock = { chain: Promise.resolve() };

function enqueueOnStore(store, work) {
  const slot = store && typeof store === 'object' ? store : memoryLock;
  const prev = storeLocks.get(slot) || Promise.resolve();
  const next = prev.then(work, work);
  storeLocks.set(slot, next.catch(() => {}));
  return next;
}

export class WorkspaceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'WorkspaceError';
    this.code = code;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function cloneValue(value) {
  return structuredClone(value);
}

function randomId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `ws_${globalThis.crypto.randomUUID()}`;
  }
  return `ws_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Canonicalize a workspace file path. Invalid paths return null (they grant no access).
 */
export function canonicalizePath(rawPath) {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  try {
    return normalizePath(trimmed);
  } catch {
    return null;
  }
}

function uniquePaths(list) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const path = canonicalizePath(item);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

function normalizeRecent(raw) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!isPlainObject(item)) continue;
    const path = canonicalizePath(item.path);
    const appId = typeof item.appId === 'string' ? item.appId.trim() : '';
    if (!path || !appId || !isSafeKey(appId) || seen.has(`${appId}\0${path}`)) continue;
    seen.add(`${appId}\0${path}`);
    out.push({ path, appId });
  }
  return out;
}

function clampDesktopIndex(value, fallback = 1) {
  const n = Number(value);
  return isDesktopNumber(n) ? n : fallback;
}

function normalizeGeometry(raw) {
  if (!isPlainObject(raw)) return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  const width = Number(raw.width);
  const height = Number(raw.height);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  const snap = typeof raw.snap === 'string' && raw.snap.trim() ? raw.snap.trim() : null;
  let restoreRect = null;
  if (isPlainObject(raw.restoreRect)) {
    const rx = Number(raw.restoreRect.x);
    const ry = Number(raw.restoreRect.y);
    const rw = Number(raw.restoreRect.width);
    const rh = Number(raw.restoreRect.height);
    if ([rx, ry, rw, rh].every(Number.isFinite)) {
      restoreRect = { x: Math.round(rx), y: Math.round(ry), width: Math.round(rw), height: Math.round(rh) };
    }
  }
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    snap,
    restoreRect,
    minimized: Boolean(raw.minimized),
  };
}

function normalizeLayoutWindow(raw, index) {
  if (!isPlainObject(raw)) return null;
  const geometry = normalizeGeometry(raw);
  if (!geometry) return null;
  const appId = typeof raw.appId === 'string' ? raw.appId.trim() : '';
  if (!appId || !isSafeKey(appId)) return null;
  const id =
    typeof raw.id === 'string' && isSafeKey(raw.id.trim()) ? raw.id.trim() : `${appId}:${index}`;
  const path = canonicalizePath(raw.path ?? raw.documentPath ?? '');
  const z = Number.isFinite(Number(raw.z)) ? Math.round(Number(raw.z)) : index;
  return {
    id,
    desktop: clampDesktopIndex(raw.desktop, 1),
    ...geometry,
    z,
    focused: Boolean(raw.focused),
    appId,
    path,
  };
}

/**
 * Normalize a layout snapshot. Virtual-desktop index is recorded per window;
 * workspaces do not replace the four existing desktops.
 */
export function normalizeLayout(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const windows = [];
  const list = Array.isArray(src.windows) ? src.windows : [];
  for (let i = 0; i < list.length; i++) {
    const entry = normalizeLayoutWindow(list[i], i);
    if (entry) windows.push(entry);
  }
  windows.sort((a, b) => a.z - b.z);
  windows.forEach((win, i) => {
    win.z = i;
  });
  const focused = [...windows].reverse().find((win) => win.focused && !win.minimized);
  for (const win of windows) {
    win.focused = Boolean(focused && win.id === focused.id);
  }
  return {
    schema: LAYOUT_SCHEMA,
    desktop: clampDesktopIndex(src.desktop, 1),
    windows,
  };
}

export function normalizeWorkspace(raw, fallbackId) {
  const src = isPlainObject(raw) ? raw : {};
  const id =
    typeof src.id === 'string' && isSafeKey(src.id.trim()) ? src.id.trim() : fallbackId;
  if (!id || !isSafeKey(id)) return null;
  const nameRaw = typeof src.name === 'string' ? src.name.trim() : '';
  const name = nameRaw.slice(0, MAX_NAME) || 'Untitled project';
  const rev = Number.isFinite(Number(src.rev)) ? Math.max(0, Math.round(Number(src.rev))) : 0;
  return migrateWorkspaceSession({
    id,
    schema: WORKSPACE_SCHEMA,
    name,
    roots: uniquePaths(src.roots),
    recent: normalizeRecent(src.recent),
    pins: uniquePaths(src.pins),
    layout: normalizeLayout(src.layout),
    rev,
    tabs: src.tabs,
    activeTabId: src.activeTabId,
    split: src.split,
    detailPane: src.detailPane,
    lastOpenedAt: src.lastOpenedAt,
    pinned: src.pinned,
    template: src.template,
    demo: src.demo,
  });
}

function emptyEnvelope() {
  return {
    schema: WORKSPACE_SCHEMA,
    rev: 0,
    activeId: null,
    items: {},
    tombstones: {},
    writeId: null,
    shellPane: 'home',
  };
}

export function normalizeEnvelope(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const items = {};
  if (isPlainObject(src.items)) {
    for (const key of Object.keys(src.items)) {
      if (!isSafeKey(key)) continue;
      const record = normalizeWorkspace(src.items[key], key);
      if (record) items[record.id] = record;
    }
  }
  const tombstones = {};
  if (isPlainObject(src.tombstones)) {
    for (const key of Object.keys(src.tombstones)) {
      if (!isSafeKey(key)) continue;
      const n = Number(src.tombstones[key]);
      if (Number.isFinite(n) && n >= 0) tombstones[key] = Math.round(n);
    }
  }
  for (const id of Object.keys(tombstones)) {
    const item = items[id];
    if (item && item.rev <= tombstones[id]) delete items[id];
  }
  const activeId =
    typeof src.activeId === 'string' && Object.hasOwn(items, src.activeId) ? src.activeId : null;
  const rev = Number.isFinite(Number(src.rev)) ? Math.max(0, Math.round(Number(src.rev))) : 0;
  const writeId = typeof src.writeId === 'string' && src.writeId.trim() ? src.writeId.trim() : null;
  const shellPane = typeof src.shellPane === 'string' && src.shellPane.trim() ? src.shellPane.trim() : 'home';
  return { schema: WORKSPACE_SCHEMA, rev, activeId, items, tombstones, writeId, shellPane };
}

/**
 * Merge two envelopes so concurrent tabs do not clobber independent workspace edits.
 * Higher per-record rev wins; tombstones hide older records.
 */
export function mergeEnvelopes(base, incoming) {
  const a = normalizeEnvelope(base);
  const b = normalizeEnvelope(incoming);
  const ids = new Set([...Object.keys(a.items), ...Object.keys(b.items), ...Object.keys(a.tombstones), ...Object.keys(b.tombstones)]);
  const items = {};
  const tombstones = {};
  for (const id of ids) {
    const tomb = Math.max(a.tombstones[id] ?? -1, b.tombstones[id] ?? -1);
    const recA = a.items[id];
    const recB = b.items[id];
    let rec = null;
    if (recA && recB) rec = recA.rev >= recB.rev ? recA : recB;
    else rec = recA || recB;
    if (rec && rec.rev > tomb) items[id] = rec;
    else if (tomb >= 0) tombstones[id] = tomb;
  }
  const rev = Math.max(a.rev, b.rev);
  let activeId = b.rev >= a.rev ? b.activeId : a.activeId;
  if (activeId && !Object.hasOwn(items, activeId)) activeId = null;
  const writeId = b.rev >= a.rev ? b.writeId : a.writeId;
  const shellPane = b.rev >= a.rev ? b.shellPane : a.shellPane;
  return { schema: WORKSPACE_SCHEMA, rev, activeId, items, tombstones, writeId, shellPane };
}

/**
 * Convert legacy desktop state.windows (placement by window id) into a layout.
 * Old saved desktop state remains loadable; this only projects it into the new shape.
 */
export function layoutFromLegacyWindows(windowsMap, { desktop = 1, focusedId = null } = {}) {
  const src = isPlainObject(windowsMap) ? windowsMap : {};
  const windows = [];
  for (const key of Object.keys(src)) {
    if (!isSafeKey(key)) continue;
    const entry = src[key];
    if (!isPlainObject(entry)) continue;
    const appId = typeof entry.appId === 'string' && entry.appId.trim() ? entry.appId.trim() : key;
    const z = Number.isFinite(Number(entry.z)) ? Number(entry.z) : windows.length;
    windows.push({
      id: key,
      desktop: clampDesktopIndex(entry.desktop, desktop),
      x: entry.x,
      y: entry.y,
      width: entry.width ?? entry.w,
      height: entry.height ?? entry.h,
      snap: entry.snap ?? null,
      restoreRect: entry.restoreRect ?? null,
      minimized: Boolean(entry.minimized),
      z,
      focused: focusedId ? key === focusedId : Boolean(entry.focused),
      appId,
      path: entry.path ?? entry.documentPath ?? null,
    });
  }
  return normalizeLayout({ schema: LAYOUT_SCHEMA, desktop: clampDesktopIndex(desktop, 1), windows });
}

/**
 * Snapshot the live window manager into a workspace layout.
 * `windows` should include geometry, desktop, appId/slug, path, z, focused, minimized.
 */
export function captureLayout({ windows = [], desktop = 1 } = {}) {
  return normalizeLayout({
    schema: LAYOUT_SCHEMA,
    desktop,
    windows: (Array.isArray(windows) ? windows : []).map((win, index) => ({
      id: win.id,
      desktop: win.desktop,
      x: win.x ?? win.rect?.x,
      y: win.y ?? win.rect?.y,
      width: win.width ?? win.rect?.width,
      height: win.height ?? win.rect?.height,
      snap: win.snap ?? null,
      restoreRect: win.restoreRect ?? null,
      minimized: Boolean(win.minimized),
      z: win.z ?? index,
      focused: Boolean(win.focused),
      appId: win.appId ?? win.slug,
      path: win.path ?? win.documentPath ?? null,
    })),
  });
}

function pathUnderDetachedRoot(path, detachedRoots) {
  if (!path) return null;
  for (const root of detachedRoots) {
    try {
      if (isWithinPath(path, root)) return root;
    } catch {
      /* Invalid comparison; skip. */
    }
  }
  return null;
}

function placeholderFor(kind, { path = null, appId = null, root = null } = {}) {
  const actions = {
    [PLACEHOLDER_MISSING_APP]: {
      action: 'install-or-replace-app',
      message: appId ? `“${appId}” is not installed.` : 'This app is not installed.',
    },
    [PLACEHOLDER_MOVED_FILE]: {
      action: 'locate-file',
      message: path ? `“${path}” moved or is missing.` : 'This document moved or is missing.',
    },
    [PLACEHOLDER_DETACHED_MOUNT]: {
      action: 'reconnect-mount',
      message: root
        ? `Folder ${root} is disconnected.`
        : 'A disk folder for this project is disconnected.',
    },
  };
  const info = actions[kind] || { action: 'dismiss', message: 'This window cannot be restored.' };
  return { kind, action: info.action, message: info.message, path, appId, root };
}

/**
 * Inspect workspace roots, pins, recents, and layout windows.
 * `inspect(path)` may be sync or async and should return
 * `{ exists?: boolean, mounted?: boolean }` (mounted false = detached disk folder).
 * `apps` is a Set or array of installed app ids.
 */
export function inspectWorkspace(workspace, { inspect = null, apps = [] } = {}) {
  const record = normalizeWorkspace(workspace, workspace?.id);
  if (!record) {
    throw new WorkspaceError('EINVAL', 'Invalid workspace');
  }
  const appSet = apps instanceof Set ? apps : new Set(Array.isArray(apps) ? apps : []);
  const notes = [];

  function look(path) {
    if (!inspect || !path) return { exists: true, mounted: true };
    return inspect(path) || { exists: true, mounted: true };
  }

  const roots = record.roots.map((path) => {
    const info = look(path);
    const detached = info.mounted === false;
    const missing = info.exists === false && info.mounted !== false;
    const placeholder = detached
      ? placeholderFor(PLACEHOLDER_DETACHED_MOUNT, { path, root: path })
      : missing
        ? placeholderFor(PLACEHOLDER_MOVED_FILE, { path })
        : null;
    if (placeholder) notes.push(placeholder);
    return { path, placeholder };
  });

  const detachedRoots = roots.filter((r) => r.placeholder?.kind === PLACEHOLDER_DETACHED_MOUNT).map((r) => r.path);

  function filePlaceholder(path, appId = null) {
    if (!path) return null;
    const detached = pathUnderDetachedRoot(path, detachedRoots);
    if (detached) return placeholderFor(PLACEHOLDER_DETACHED_MOUNT, { path, appId, root: detached });
    const info = look(path);
    if (info.mounted === false) {
      return placeholderFor(PLACEHOLDER_DETACHED_MOUNT, { path, appId, root: path });
    }
    if (info.exists === false) return placeholderFor(PLACEHOLDER_MOVED_FILE, { path, appId });
    return null;
  }

  const pins = record.pins.map((path) => {
    const placeholder = filePlaceholder(path);
    if (placeholder) notes.push(placeholder);
    return { path, placeholder };
  });

  const recent = record.recent.map((item) => {
    const missingApp = appSet.size && !appSet.has(item.appId);
    const filePh = filePlaceholder(item.path, item.appId);
    const placeholder = missingApp
      ? placeholderFor(PLACEHOLDER_MISSING_APP, { path: item.path, appId: item.appId })
      : filePh;
    if (placeholder) notes.push(placeholder);
    return { ...item, placeholder };
  });

  const windows = record.layout.windows.map((win) => {
    const missingApp = appSet.size && !appSet.has(win.appId);
    const filePh = filePlaceholder(win.path, win.appId);
    const placeholder = missingApp
      ? placeholderFor(PLACEHOLDER_MISSING_APP, { path: win.path, appId: win.appId })
      : filePh;
    if (placeholder) notes.push(placeholder);
    return { ...win, placeholder };
  });

  const tabs = (record.tabs || []).map((tab) => {
    const missingApp = appSet.size && !appSet.has(tab.appId);
    const filePh = filePlaceholder(tab.path, tab.appId);
    const placeholder = missingApp
      ? placeholderFor(PLACEHOLDER_MISSING_APP, { path: tab.path, appId: tab.appId })
      : filePh;
    if (placeholder) notes.push(placeholder);
    return { ...tab, placeholder };
  });

  return {
    workspace: record,
    roots,
    pins,
    recent,
    windows,
    tabs,
    placeholders: notes,
  };
}

/**
 * Plan how to reopen a workspace after reload. Does not open windows.
 * Phone layout uses the same records: only one window stays focused.
 */
export function planWorkspaceRestore(workspace, options = {}) {
  const layoutMode = options.layoutMode === 'phone' ? 'phone' : 'desktop';
  const inspected = inspectWorkspace(workspace, options);
  const layout = {
    schema: LAYOUT_SCHEMA,
    desktop: inspected.workspace.layout.desktop,
    windows: inspected.windows,
  };

  if (layoutMode === 'phone') {
    const plan = getPhoneWindowPlan(
      layout.windows.map((win) => ({
        id: win.id,
        minimized: win.minimized,
        focused: win.focused,
      })),
    );
    for (const win of layout.windows) {
      if (plan.toFocus && win.id === plan.toFocus) {
        win.focused = true;
        win.minimized = false;
      } else if (plan.toMinimize.includes(win.id)) {
        win.focused = false;
        win.minimized = true;
      }
    }
  }

  const focus = layout.windows.find((win) => win.focused && !win.minimized) || null;
  return {
    layoutMode,
    desktop: layout.desktop,
    focusId: focus?.id || null,
    windows: layout.windows.map((win) => ({
      ...win,
      action: win.placeholder ? 'placeholder' : 'open',
    })),
  };
}

/**
 * Reopen windows through an injected opener. Restores by document path, never by handle.
 * `opener({ appId, path, windowId, placement, placeholder })` should open or show a placeholder.
 */
export async function restoreWorkspaceSession(workspace, options = {}) {
  const plan = planWorkspaceRestore(workspace, options);
  const opener = options.opener;
  const opened = [];
  if (typeof opener !== 'function') {
    return { ...plan, opened };
  }
  const ordered = [...plan.windows].sort((a, b) => a.z - b.z);
  for (const win of ordered) {
    const result = await opener({
      appId: win.appId,
      path: win.path,
      windowId: win.id,
      placement: {
        x: win.x,
        y: win.y,
        width: win.width,
        height: win.height,
        snap: win.snap,
        restoreRect: win.restoreRect,
        minimized: win.minimized,
        desktop: win.desktop,
        focused: win.focused,
      },
      placeholder: win.placeholder || null,
    });
    opened.push({ id: win.id, result: result ?? null, action: win.action });
  }
  return { ...plan, opened };
}

function listRecords(envelope) {
  return Object.values(envelope.items).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/**
 * Create the workspace store. Mutations persist through `store` (desktop IDB store)
 * with per-record revisions so two open tabs cannot corrupt the catalog.
 */
export async function createWorkspaces({
  store = null,
  makeId = randomId,
  broadcast = undefined,
} = {}) {
  let envelope = emptyEnvelope();
  const listeners = new Set();
  let saveChain = Promise.resolve();
  let channel = broadcast;

  function emit(reason) {
    const event = {
      reason,
      workspaces: list(),
      activeId: envelope.activeId,
    };
    for (const listener of [...listeners]) {
      listener(event);
    }
  }

  function list() {
    return listRecords(envelope).map((item) => cloneValue(item));
  }

  function get(id) {
    if (typeof id !== 'string' || !Object.hasOwn(envelope.items, id)) return null;
    return cloneValue(envelope.items[id]);
  }

  function getActive() {
    return envelope.activeId ? get(envelope.activeId) : null;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe() expects a listener function');
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  async function readStored() {
    if (!store || typeof store.get !== 'function') return cloneValue(envelope);
    const raw = await store.get(DESKTOP, WORKSPACES_KEY);
    return normalizeEnvelope(raw);
  }

  async function writeStored(next) {
    if (!store || typeof store.set !== 'function') return;
    await store.set(DESKTOP, WORKSPACES_KEY, cloneValue(next));
  }

  async function reload() {
    envelope = await readStored();
    emit('reload');
    return list();
  }

  async function mutate(reason, mutator) {
    const run = saveChain.then(() =>
      enqueueOnStore(store, async () => {
        let lastError = null;
        for (let attempt = 0; attempt < MAX_RETRY; attempt++) {
          const remote = await readStored();
          envelope = mergeEnvelopes(envelope, remote);
          const baseRev = envelope.rev;
          const draft = cloneValue(envelope);
          const result = mutator(draft);
          draft.rev = baseRev + 1;
          draft.writeId = makeId();
          const next = normalizeEnvelope(draft);
          next.writeId = draft.writeId;
          const latest = await readStored();
          if (latest.rev !== baseRev) {
            envelope = mergeEnvelopes(draft, latest);
            lastError = new WorkspaceError('ECONFLICT', 'Workspace catalog changed in another tab');
            continue;
          }
          await writeStored(next);
          const confirm = store ? await readStored() : next;
          if (store && confirm.writeId && confirm.writeId !== next.writeId) {
            envelope = mergeEnvelopes(next, confirm);
            lastError = new WorkspaceError('ECONFLICT', 'Workspace catalog changed in another tab');
            continue;
          }
          envelope = confirm;
          emit(reason);
          if (channel && typeof channel.postMessage === 'function') {
            try {
              channel.postMessage({ type: 'workspaces-changed', rev: envelope.rev, reason });
            } catch {
              /* Channel closed. */
            }
          }
          return result === undefined ? getActive() : result;
        }
        throw lastError || new WorkspaceError('ECONFLICT', 'Could not update workspaces');
      }),
    );
    saveChain = run.catch(() => {});
    return run;
  }

  async function create(input = {}) {
    const name = typeof input.name === 'string' ? input.name : '';
    const roots = Array.isArray(input.roots) ? input.roots : [];
    return mutate('create', (draft) => {
      let id = typeof input.id === 'string' && isSafeKey(input.id) ? input.id : makeId();
      if (typeof input.id === 'string' && isSafeKey(input.id) && Object.hasOwn(draft.tombstones, input.id)) {
        delete draft.tombstones[input.id];
      }
      let n = 0;
      while (!isSafeKey(id) || Object.hasOwn(draft.items, id) || Object.hasOwn(draft.tombstones, id)) {
        n += 1;
        id = n > 8 ? randomId() : `${makeId()}-${n}`;
      }
      const record = normalizeWorkspace(
        {
          id,
          schema: WORKSPACE_SCHEMA,
          name,
          roots,
          recent: input.recent ?? [],
          pins: [],
          layout: input.layout || { schema: LAYOUT_SCHEMA, desktop: 1, windows: [] },
          tabs: input.tabs,
          activeTabId: input.activeTabId,
          split: input.split,
          detailPane: input.detailPane,
          lastOpenedAt: Date.now(),
          pinned: Boolean(input.pinned),
          template: input.template,
          demo: Boolean(input.demo),
          rev: 1,
        },
        id,
      );
      if (!record) throw new WorkspaceError('EINVAL', 'Could not create workspace');
      record.rev = 1;
      draft.items[record.id] = record;
      if (!draft.activeId || !Object.hasOwn(draft.items, draft.activeId)) {
        draft.activeId = record.id;
      }
      return cloneValue(record);
    });
  }

  async function update(id, patch = {}) {
    if (typeof id !== 'string' || !id) {
      throw new WorkspaceError('EINVAL', 'Workspace id is required');
    }
    if (!isPlainObject(patch)) {
      throw new WorkspaceError('EINVAL', 'Workspace patch must be an object');
    }
    return mutate('update', (draft) => {
      const current = draft.items[id];
      if (!current) throw new WorkspaceError('ENOTFOUND', `Unknown workspace: ${id}`);
      const next = normalizeWorkspace(
        {
          ...current,
          ...patch,
          id: current.id,
          schema: WORKSPACE_SCHEMA,
          roots: patch.roots !== undefined ? patch.roots : current.roots,
          recent: patch.recent !== undefined ? patch.recent : current.recent,
          pins: patch.pins !== undefined ? patch.pins : current.pins,
          layout: patch.layout !== undefined ? patch.layout : current.layout,
          tabs: patch.tabs !== undefined ? patch.tabs : current.tabs,
          activeTabId: patch.activeTabId !== undefined ? patch.activeTabId : current.activeTabId,
          split: patch.split !== undefined ? patch.split : current.split,
          detailPane: patch.detailPane !== undefined ? patch.detailPane : current.detailPane,
          lastOpenedAt: patch.lastOpenedAt !== undefined ? patch.lastOpenedAt : current.lastOpenedAt,
          pinned: patch.pinned !== undefined ? patch.pinned : current.pinned,
          template: patch.template !== undefined ? patch.template : current.template,
          demo: patch.demo !== undefined ? patch.demo : current.demo,
          rev: current.rev + 1,
        },
        current.id,
      );
      draft.items[id] = next;
      return cloneValue(next);
    });
  }

  async function setActive(id) {
    if (id != null && typeof id !== 'string') {
      throw new WorkspaceError('EINVAL', 'Workspace id is required');
    }
    return mutate('setActive', (draft) => {
      if (id == null || id === '') {
        draft.activeId = null;
        return null;
      }
      if (!Object.hasOwn(draft.items, id)) {
        throw new WorkspaceError('ENOTFOUND', `Unknown workspace: ${id}`);
      }
      const current = draft.items[id];
      current.lastOpenedAt = Date.now();
      current.rev = (Number(current.rev) || 0) + 1;
      draft.activeId = id;
      return cloneValue(draft.items[id]);
    });
  }

  async function remove(id) {
    if (typeof id !== 'string' || !id) {
      throw new WorkspaceError('EINVAL', 'Workspace id is required');
    }
    return mutate('remove', (draft) => {
      const current = draft.items[id];
      if (!current) return false;
      const tombRev = Math.max(current.rev, draft.tombstones[id] ?? 0) + 1;
      delete draft.items[id];
      draft.tombstones[id] = tombRev;
      if (draft.activeId === id) {
        const remaining = Object.keys(draft.items);
        draft.activeId = remaining[0] || null;
      }
      return true;
    });
  }

  if (broadcast === undefined && typeof window !== 'undefined' && typeof globalThis.BroadcastChannel === 'function') {
    try {
      channel = new globalThis.BroadcastChannel(WORKSPACES_CHANNEL);
    } catch {
      channel = null;
    }
  }

  if (channel && typeof channel.addEventListener === 'function') {
    channel.addEventListener('message', () => {
      void reload();
    });
  }

  envelope = store ? await readStored() : emptyEnvelope();

  return {
    list,
    get,
    getActive,
    create,
    update,
    setActive,
    remove,
    subscribe,
    reload,
    captureLayout,
    planRestore: (workspace, options) => planWorkspaceRestore(workspace || getActive(), options),
    restore: (workspace, options) => restoreWorkspaceSession(workspace || getActive(), options),
    getShellPane: () => envelope.shellPane || 'home',
    async setShellPane(paneId) {
      return mutate('shell', (draft) => {
        draft.shellPane = typeof paneId === 'string' && paneId.trim() ? paneId.trim() : 'home';
        return draft.shellPane;
      });
    },
  };
}
