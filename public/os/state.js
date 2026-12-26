/*
 * Central in-memory OS state and change events for Phygineer Web OS.
 * Every mutation goes through update(), which persists changed slices to IndexedDB
 * (desktop and settings stores) and emits a change event to subscribers.
 * Pure module: no DOM or IndexedDB access at import time, safe to import in Node tests.
 */
import { normalizeWidgets } from './widget-model.js';
import { DESKTOP, SETTINGS } from './keys.js';

export const DESKTOP_STATE_KEY = 'desktop:state';
export const USER_SETTINGS_KEY = 'settings:user';

export const THEME_MODES = Object.freeze(['system', 'light', 'dark']);
const THEME_SET = new Set(THEME_MODES);

export const DEFAULT_SETTINGS = Object.freeze({
  theme: 'system',
});

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneValue(value) {
  return structuredClone(value);
}

function uniqueStringList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeIcons(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;

  for (const key of Object.keys(raw)) {
    if (!isSafeKey(key)) continue;
    const entry = raw[key];
    if (!isPlainObject(entry)) continue;
    if (typeof entry.x !== 'number' || !Number.isFinite(entry.x)) continue;
    if (typeof entry.y !== 'number' || !Number.isFinite(entry.y)) continue;
    out[key] = { x: entry.x, y: entry.y };
  }
  return out;
}

function normalizeFolders(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;

  for (const key of Object.keys(raw)) {
    if (!isSafeKey(key)) continue;
    const entry = raw[key];
    if (!isPlainObject(entry)) continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : key;
    if (!isSafeKey(id)) continue;
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : id;
    out[id] = {
      id,
      name,
      apps: uniqueStringList(entry.apps),
    };
  }
  return out;
}

function normalizeWindows(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;

  for (const key of Object.keys(raw)) {
    if (!isSafeKey(key)) continue;
    const entry = raw[key];
    if (!isPlainObject(entry)) continue;
    const cloned = cloneValue(entry);
    if (typeof cloned.appId === 'string') cloned.appId = cloned.appId.trim();
    if (typeof cloned.path === 'string') cloned.path = cloned.path.trim() || null;
    if (typeof cloned.documentPath === 'string' && !cloned.path) {
      cloned.path = cloned.documentPath.trim() || null;
    }
    const desktop = Number(cloned.desktop);
    if (Number.isInteger(desktop) && desktop >= 1 && desktop <= 4) {
      cloned.desktop = desktop;
    } else if ('desktop' in cloned) {
      delete cloned.desktop;
    }
    out[key] = cloned;
  }
  return out;
}

function normalizeSettings(raw) {
  const out = { ...DEFAULT_SETTINGS };
  if (isPlainObject(raw)) {
    for (const key of Object.keys(raw)) {
      if (!isSafeKey(key)) continue;
      const value = raw[key];
      if (value === undefined) continue;
      out[key] = cloneValue(value);
    }
  }
  if (!THEME_SET.has(out.theme)) {
    out.theme = DEFAULT_SETTINGS.theme;
  }
  return out;
}

export function createDefaultState() {
  return {
    subscribed: [],
    pinned: [],
    icons: {},
    folders: {},
    windows: {},
    settings: { ...DEFAULT_SETTINGS },
  };
}

/**
 * Normalize raw state into the canonical plain JSON-serializable shape.
 */
export function normalizeState(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const widgets = normalizeWidgets(src.widgets);
  return {
    ...(widgets.length ? { widgets } : {}),
    subscribed: uniqueStringList(src.subscribed),
    pinned: uniqueStringList(src.pinned),
    icons: normalizeIcons(src.icons),
    folders: normalizeFolders(src.folders),
    windows: normalizeWindows(src.windows),
    settings: normalizeSettings(src.settings),
  };
}

/**
 * Return the exact persisted form stored in IndexedDB (desktop and settings stores).
 */
export function serializeState(state) {
  const normalized = normalizeState(state);
  return {
    desktop: {
      subscribed: normalized.subscribed,
      pinned: normalized.pinned,
      icons: normalized.icons,
      folders: normalized.folders,
      windows: normalized.windows,
      ...(normalized.widgets ? { widgets: normalized.widgets } : {}),
    },
    settings: normalized.settings,
  };
}

/**
 * Load saved desktop state and user settings from storage.
 */
export async function loadState(store) {
  const [desktop, settings] = await Promise.all([
    store.get(DESKTOP, DESKTOP_STATE_KEY),
    store.get(SETTINGS, USER_SETTINGS_KEY),
  ]);
  const base = isPlainObject(desktop) ? desktop : {};
  return normalizeState({
    ...base,
    settings,
  });
}

/**
 * Create the OS state manager around an optional persistence store.
 */
export function createState({ store = null, initialState = null } = {}) {
  let current = normalizeState(initialState);
  const listeners = new Set();
  let saveChain = Promise.resolve();

  function get() {
    return cloneValue(current);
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

  function update(updater) {
    const prev = current;
    let candidate;

    if (typeof updater === 'function') {
      const draft = cloneValue(prev);
      const returned = updater(draft);
      candidate = returned === undefined ? draft : returned;
    } else if (isPlainObject(updater)) {
      candidate = {
        ...cloneValue(prev),
        ...cloneValue(updater),
      };
      if (isPlainObject(updater.settings)) {
        candidate.settings = {
          ...prev.settings,
          ...cloneValue(updater.settings),
        };
      }
    } else {
      throw new TypeError('update() expects a function or plain object');
    }

    const next = normalizeState(candidate);
    const prevSaved = serializeState(prev);
    const nextSaved = serializeState(next);

    const desktopChanged = JSON.stringify(prevSaved.desktop) !== JSON.stringify(nextSaved.desktop);
    const settingsChanged = JSON.stringify(prevSaved.settings) !== JSON.stringify(nextSaved.settings);

    if (!desktopChanged && !settingsChanged) {
      return saveChain.then(() => cloneValue(current));
    }

    current = next;

    const writePromise = saveChain.then(async () => {
      if (!store) return;
      const writes = [];
      if (desktopChanged) {
        writes.push(store.set(DESKTOP, DESKTOP_STATE_KEY, cloneValue(nextSaved.desktop)));
      }
      if (settingsChanged) {
        writes.push(store.set(SETTINGS, USER_SETTINGS_KEY, cloneValue(nextSaved.settings)));
      }
      await Promise.all(writes);
    });

    // Keep future writes working even if one save fails.
    saveChain = writePromise.catch(() => {});

    const event = {
      state: cloneValue(next),
      prevState: cloneValue(prev),
      changed: {
        desktop: desktopChanged,
        settings: settingsChanged,
      },
    };

    for (const listener of [...listeners]) {
      listener(event);
    }

    return writePromise.then(() => cloneValue(current));
  }

  return {
    get,
    update,
    subscribe,
  };
}

/**
 * Load saved state from storage and return a live state manager.
 */
export async function initState(store) {
  const initialState = await loadState(store);
  return createState({ store, initialState });
}
