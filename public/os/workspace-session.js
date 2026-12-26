/*
 * Saved document tabs and project-session restore for the workspace UI.
 * Tabs identify a document by workspace + path, never by iframe handles.
 * Pure module: no DOM or IndexedDB access at import time.
 */
import { isWithinPath, normalizePath } from './fs.js';

export const TAB_PLACEMENTS = Object.freeze(['tab', 'split', 'window']);

const PLACEHOLDER_MISSING_APP = 'missing-app';
const PLACEHOLDER_MOVED_FILE = 'moved-file';
const PLACEHOLDER_DETACHED_MOUNT = 'detached-mount';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function canonicalizePath(rawPath) {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  try {
    return normalizePath(trimmed);
  } catch {
    return null;
  }
}

function randomTabId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `tab_${globalThis.crypto.randomUUID()}`;
  }
  return `tab_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cleanView(raw) {
  if (!isPlainObject(raw)) return null;
  const view = {};
  if (Number.isFinite(Number(raw.page))) view.page = Math.max(1, Math.round(Number(raw.page)));
  if (Number.isFinite(Number(raw.line))) view.line = Math.max(1, Math.round(Number(raw.line)));
  if (typeof raw.mode === 'string' && (raw.mode === 'read' || raw.mode === 'readwrite')) {
    view.mode = raw.mode;
  }
  if (Number.isFinite(Number(raw.scroll))) view.scroll = Number(raw.scroll);
  return Object.keys(view).length ? view : null;
}

/**
 * Normalize one saved tab. Invalid records return null.
 * Shape: {id, workspaceId, path, appId, placement, pinned, view}
 */
export function normalizeSavedTab(raw, workspaceId) {
  if (!isPlainObject(raw)) return null;
  const path = canonicalizePath(raw.path);
  const appId = typeof raw.appId === 'string' ? raw.appId.trim() : '';
  if (!path || !appId || !isSafeKey(appId)) return null;
  const id =
    typeof raw.id === 'string' && isSafeKey(raw.id.trim()) ? raw.id.trim() : randomTabId();
  const ws =
    typeof raw.workspaceId === 'string' && isSafeKey(raw.workspaceId.trim())
      ? raw.workspaceId.trim()
      : workspaceId;
  if (!ws || !isSafeKey(ws)) return null;
  const placement = TAB_PLACEMENTS.includes(raw.placement) ? raw.placement : 'tab';
  return {
    id,
    workspaceId: ws,
    path,
    appId,
    placement,
    pinned: Boolean(raw.pinned),
    view: cleanView(raw.view),
  };
}

export function normalizeTabList(raw, workspaceId) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const tab = normalizeSavedTab(item, workspaceId);
    if (!tab || seen.has(tab.id)) continue;
    seen.add(tab.id);
    out.push(tab);
  }
  return out;
}

export function tabsFromLayoutWindows(windows, workspaceId) {
  const list = Array.isArray(windows) ? windows : [];
  return normalizeTabList(
    list.map((win, index) => ({
      id: typeof win?.id === 'string' ? win.id : `legacy-${index}`,
      workspaceId,
      path: win?.path,
      appId: win?.appId,
      placement: 'window',
      pinned: false,
      view: null,
    })),
    workspaceId,
  );
}

export function normalizeSplit(raw, tabIds = []) {
  if (!isPlainObject(raw)) return null;
  const ids = new Set(tabIds);
  const primaryId = typeof raw.primaryId === 'string' ? raw.primaryId : null;
  const secondaryId = typeof raw.secondaryId === 'string' ? raw.secondaryId : null;
  if (!primaryId || !ids.has(primaryId)) return null;
  const ratio = Number(raw.ratio);
  return {
    primaryId,
    secondaryId: secondaryId && ids.has(secondaryId) ? secondaryId : null,
    ratio: Number.isFinite(ratio) ? Math.min(0.8, Math.max(0.2, ratio)) : 0.5,
  };
}

/**
 * Fill session fields on a workspace record. Old records without tabs gain
 * tabs derived from the restorable window layout.
 */
export function migrateWorkspaceSession(record) {
  if (!record || typeof record !== 'object') return record;
  // An empty list means the person closed every tab; only records without the field are old.
  const tabs = Array.isArray(record.tabs)
    ? normalizeTabList(record.tabs, record.id)
    : tabsFromLayoutWindows(record.layout?.windows, record.id);
  const tabIds = tabs.map((tab) => tab.id);
  const activeTabId =
    typeof record.activeTabId === 'string' && tabIds.includes(record.activeTabId)
      ? record.activeTabId
      : tabIds[0] || null;
  const split = normalizeSplit(record.split, tabIds);
  const detailPane = record.detailPane === 'preview' || record.detailPane === 'agent'
    ? record.detailPane
    : null;
  const lastOpenedAt = Number.isFinite(Number(record.lastOpenedAt))
    ? Math.max(0, Math.round(Number(record.lastOpenedAt)))
    : 0;
  const template =
    typeof record.template === 'string' && ['research', 'data', 'code'].includes(record.template)
      ? record.template
      : null;
  return {
    ...record,
    tabs,
    activeTabId,
    split,
    detailPane,
    lastOpenedAt,
    pinned: Boolean(record.pinned),
    template,
    demo: Boolean(record.demo),
  };
}

/**
 * Rewrite saved tab paths after a known move. Unrelated tabs are unchanged.
 */
export function applyKnownPathMove(tabs, fromPath, toPath) {
  const from = canonicalizePath(fromPath);
  const to = canonicalizePath(toPath);
  if (!from || !to) return Array.isArray(tabs) ? tabs.slice() : [];
  return (Array.isArray(tabs) ? tabs : []).map((tab) => {
    if (!tab) return tab;
    if (tab.path === from) return { ...tab, path: to };
    if (tab.path.startsWith(`${from}/`)) {
      return { ...tab, path: to + tab.path.slice(from.length) };
    }
    return tab;
  });
}

function placeholderForTab(tab, { inspect, apps, detachedRoots }) {
  const appSet = apps instanceof Set ? apps : new Set(Array.isArray(apps) ? apps : []);
  if (appSet.size && !appSet.has(tab.appId)) {
    return {
      kind: PLACEHOLDER_MISSING_APP,
      action: 'install-or-replace-app',
      message: `“${tab.appId}” is not installed.`,
      path: tab.path,
      appId: tab.appId,
    };
  }
  if (tab.path) {
    for (const root of detachedRoots || []) {
      try {
        if (isWithinPath(tab.path, root)) {
          return {
            kind: PLACEHOLDER_DETACHED_MOUNT,
            action: 'reconnect-mount',
            message: `Folder ${root} is disconnected.`,
            path: tab.path,
            appId: tab.appId,
            root,
          };
        }
      } catch {
        /* skip */
      }
    }
  }
  const info = typeof inspect === 'function' && tab.path ? inspect(tab.path) || {} : { exists: true, mounted: true };
  if (info.mounted === false) {
    return {
      kind: PLACEHOLDER_DETACHED_MOUNT,
      action: 'reconnect-mount',
      message: 'A disk folder for this project is disconnected.',
      path: tab.path,
      appId: tab.appId,
    };
  }
  if (info.exists === false) {
    return {
      kind: PLACEHOLDER_MOVED_FILE,
      action: 'locate-file',
      message: `“${tab.path}” moved or is missing.`,
      path: tab.path,
      appId: tab.appId,
    };
  }
  return null;
}

function detachedRootsFrom(workspace, inspect) {
  const roots = Array.isArray(workspace?.roots) ? workspace.roots : [];
  if (typeof inspect !== 'function') return [];
  const detached = [];
  for (const root of roots) {
    const info = inspect(root) || {};
    if (info.mounted === false) detached.push(root);
  }
  return detached;
}

/**
 * Plan how to restore tabs. Does not open documents or persist handles.
 */
export function planTabRestore(workspace, options = {}) {
  const session = migrateWorkspaceSession(workspace || {});
  const detachedRoots = detachedRootsFrom(session, options.inspect);
  const tabs = session.tabs.map((tab) => {
    const placeholder = placeholderForTab(tab, {
      inspect: options.inspect,
      apps: options.apps,
      detachedRoots,
    });
    return {
      ...tab,
      placeholder,
      action: placeholder ? 'placeholder' : 'open',
    };
  });
  return {
    workspaceId: session.id,
    tabs,
    activeTabId: session.activeTabId,
    split: session.split,
    detailPane: session.detailPane,
  };
}

/**
 * Reopen documents through `openDocument`. Fresh handles only; never stored ones.
 */
export async function restoreTabSession(workspace, options = {}) {
  const plan = planTabRestore(workspace, options);
  const openDocument = options.openDocument;
  const opened = [];
  if (typeof openDocument !== 'function') {
    return { ...plan, opened };
  }
  for (const tab of plan.tabs) {
    if (tab.action === 'placeholder') {
      opened.push({
        id: tab.id,
        path: tab.path,
        appId: tab.appId,
        session: null,
        placeholder: tab.placeholder,
      });
      continue;
    }
    const session = await openDocument({
      workspaceId: plan.workspaceId,
      path: tab.path,
      appId: tab.appId,
      page: tab.view?.page,
      line: tab.view?.line,
      mode: tab.view?.mode || 'readwrite',
      placement: tab.placement === 'window' ? 'window' : tab.placement === 'split' ? 'split' : 'tab',
    });
    opened.push({
      id: tab.id,
      path: tab.path,
      appId: session?.appId || tab.appId,
      session: session || null,
      placeholder: null,
    });
  }
  return { ...plan, opened };
}

export function shouldConfirmCloseTab(tab, dirty) {
  return Boolean(tab) && Boolean(dirty);
}

export function closeTabCopy(tab) {
  const path = typeof tab?.path === 'string' ? tab.path : '';
  const name = path.split('/').filter(Boolean).pop() || 'This document';
  return `${name} has unsaved changes. Close it anyway?`;
}

export function sortProjectsForHome(projects) {
  const list = Array.isArray(projects) ? projects.slice() : [];
  list.sort((a, b) => {
    const pin = Number(Boolean(b?.pinned)) - Number(Boolean(a?.pinned));
    if (pin) return pin;
    const opened = (Number(b?.lastOpenedAt) || 0) - (Number(a?.lastOpenedAt) || 0);
    if (opened) return opened;
    const an = typeof a?.name === 'string' ? a.name : '';
    const bn = typeof b?.name === 'string' ? b.name : '';
    return an.localeCompare(bn) || String(a?.id || '').localeCompare(String(b?.id || ''));
  });
  return list;
}

export function recentDocumentsFromProjects(projects, limit = 12) {
  const seen = new Set();
  const out = [];
  for (const project of sortProjectsForHome(projects)) {
    for (const item of Array.isArray(project?.recent) ? project.recent : []) {
      const key = `${project.id}\0${item.path}\0${item.appId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        workspaceId: project.id,
        workspaceName: project.name,
        path: item.path,
        appId: item.appId,
      });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function fileNameFromPath(path) {
  const clean = typeof path === 'string' ? path : '';
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || clean || 'Untitled';
}
