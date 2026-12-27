/*
 * Phone layout for Phygineer Web OS.
 * Chosen by screen width (<= PHONE_BREAKPOINT). Shares the exact same OS state,
 * folders, subscriptions, files, and window manager instances as the desktop:
 * - Adaptive home grid of subscribed apps and folders
 * - Strictly one full-screen app at a time
 * - Recent-apps switcher (MRU order)
 * - Smooth transform-only gestures and transitions
 *
 * Pure helpers do not touch DOM or IndexedDB at import time so node:test can import them.
 */
import { iconLabel, createIconNode as createSharedIconNode, createTile } from './catalog.js';
import {
  addAppToFolder,
  createUserFolder,
  removeAppFromFolder,
  renameFolder,
  splitFolder,
} from './desktop.js';
import { togglePin } from './dock.js';
import { searchApps, sortAppsAlphabetically } from './drawer.js';
import { FILES_WINDOW_ID } from './files.js';
import { SETTINGS_WINDOW_ID } from './settings.js';
import { STORE_WINDOW_ID } from './store.js';

export const PHONE_BREAKPOINT = 720;
export const PHONE_MIN_SWIPE_PX = 56;
export const PHONE_RECENTS_SWIPE_PX = 140;
export const PHONE_SWITCH_SWIPE_PX = 48;
export const PHONE_EDGE_PX = 28;
export const PHONE_BOTTOM_ZONE_PX = 96;
export const PHONE_DISMISS_SWIPE_PX = 90;

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SYSTEM_IDS = new Set([STORE_WINDOW_ID, FILES_WINDOW_ID, SETTINGS_WINDOW_ID]);
const LONG_PRESS_MS = 480;
const SVG_NS = 'http://www.w3.org/2000/svg';

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * True when a viewport width should use the phone layout.
 */
export function isPhoneWidth(width, breakpoint = PHONE_BREAKPOINT) {
  const w = Number.isFinite(width) ? width : PHONE_BREAKPOINT + 1;
  const bp = Number.isFinite(breakpoint) && breakpoint > 0 ? breakpoint : PHONE_BREAKPOINT;
  return w <= bp;
}

/**
 * Resolve the layout mode ('phone' or 'desktop') for a given viewport width.
 */
export function resolveLayoutMode(width, { breakpoint = PHONE_BREAKPOINT } = {}) {
  return isPhoneWidth(width, breakpoint) ? 'phone' : 'desktop';
}

/**
 * Adaptive home-grid column count across phone and small-tablet widths.
 */
export function getPhoneGridColumns(width) {
  const w = Number.isFinite(width) ? width : 390;
  if (w < 320) return 3;
  if (w < 480) return 4;
  if (w < 620) return 5;
  return 6;
}

/**
 * Move an open window id to the front of the MRU list (most recent first).
 */
export function recordRecentId(order, id, max = 50) {
  const target = cleanText(id);
  const current = Array.isArray(order) ? order.filter((item) => cleanText(item) && item !== target) : [];
  if (!target) return current.slice(0, max);
  return [target, ...current].slice(0, Math.max(1, max));
}

/**
 * Drop any ids from the MRU order that are no longer open.
 */
export function pruneRecentIds(order, openIds) {
  const allowed = new Set(Array.isArray(openIds) ? openIds : []);
  const seen = new Set();
  const out = [];
  for (const id of Array.isArray(order) ? order : []) {
    if (!allowed.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Build the ordered recent-apps switcher list (most recently used first).
 */
export function getRecentApps(openWindows = [], catalogApps = [], { order = [], activeId = null } = {}) {
  const list = Array.isArray(openWindows) ? openWindows.filter((w) => w && w.id) : [];
  const winById = new Map(list.map((w) => [w.id, w]));
  const appBySlug = new Map(
    (Array.isArray(catalogApps) ? catalogApps : [])
      .filter((app) => app && app.slug)
      .map((app) => [app.slug, app]),
  );

  const orderedIds = [];
  const seen = new Set();

  if (activeId && winById.has(activeId)) {
    orderedIds.push(activeId);
    seen.add(activeId);
  }

  for (const id of Array.isArray(order) ? order : []) {
    if (!winById.has(id) || seen.has(id)) continue;
    orderedIds.push(id);
    seen.add(id);
  }

  // Append any remaining open windows (most recently focused first in z-order).
  for (let i = list.length - 1; i >= 0; i--) {
    const win = list[i];
    if (seen.has(win.id)) continue;
    orderedIds.push(win.id);
    seen.add(win.id);
  }

  return orderedIds.map((id) => {
    const win = winById.get(id);
    const app = appBySlug.get(win.slug || id) || null;
    const isSystem = SYSTEM_IDS.has(id);
    const fallbackIcon =
      id === STORE_WINDOW_ID
        ? 'compass'
        : id === FILES_WINDOW_ID
          ? 'database'
          : id === SETTINGS_WINDOW_ID
            ? 'gear'
            : 'flask';

    return {
      id,
      slug: win.slug || id,
      title: cleanText(win.title) || app?.title || id,
      icon: win.icon || app?.icon || fallbackIcon,
      categoryName: isSystem ? 'System' : app?.categoryName || app?.category || 'App',
      kind: isSystem ? 'system' : 'app',
      focused: Boolean(win.focused),
      minimized: Boolean(win.minimized),
      isActive: activeId ? id === activeId : Boolean(win.focused && !win.minimized),
    };
  });
}

/**
 * Return the adjacent window id when swiping along the bottom bar.
 */
export function getAdjacentAppId(recentIds, currentId, direction = 'next') {
  const ids = Array.isArray(recentIds) ? recentIds.filter(Boolean) : [];
  if (ids.length === 0) return null;
  if (!currentId || !ids.includes(currentId)) {
    return ids[0];
  }
  if (ids.length < 2) return null;
  const idx = ids.indexOf(currentId);
  const delta = direction === 'prev' ? -1 : 1;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= ids.length) return null;
  return ids[nextIdx];
}

/**
 * Decide which window stays visible and which must be minimized so phone mode
 * shows at most one full-screen app at a time.
 */
export function getPhoneWindowPlan(openWindows = [], targetId = null) {
  const visible = (Array.isArray(openWindows) ? openWindows : []).filter(
    (win) => win && win.id && !win.minimized,
  );
  if (visible.length === 0) {
    return { toFocus: null, toMinimize: [] };
  }

  let keepId = null;
  if (targetId && visible.some((win) => win.id === targetId)) {
    keepId = targetId;
  } else {
    const focused = visible.find((win) => win.focused);
    keepId = focused ? focused.id : visible[visible.length - 1].id;
  }

  return {
    toFocus: keepId,
    toMinimize: visible.filter((win) => win.id !== keepId).map((win) => win.id),
  };
}

/**
 * Resolve which top-level screen is active.
 */
export function resolvePhoneScreen({
  layoutMode = 'desktop',
  openWindows = [],
  activeId = null,
  switcherOpen = false,
} = {}) {
  if (layoutMode !== 'phone') return 'desktop';
  if (switcherOpen) return 'switcher';
  const list = Array.isArray(openWindows) ? openWindows : [];
  if (activeId && list.some((win) => win && win.id === activeId && !win.minimized)) {
    return 'app';
  }
  if (list.some((win) => win && !win.minimized && win.focused)) {
    return 'app';
  }
  return 'home';
}

/**
 * Build the phone home-screen view model directly from shared OS state.
 * Folders from desktop appear as folder tiles; standalone subscribed apps appear
 * as individual tiles. While searching, matching subscribed apps are shown flat.
 */
export function getPhoneHomeView(state, catalogApps = [], query = '') {
  const subscribedList = Array.isArray(state?.subscribed) ? state.subscribed : [];
  const subscribedSet = new Set(subscribedList);
  const pinnedSet = new Set(Array.isArray(state?.pinned) ? state.pinned : []);
  const rawFolders = state?.folders && typeof state.folders === 'object' ? state.folders : {};
  const trimmedQuery = cleanText(query);

  const subscribedApps = sortAppsAlphabetically(
    (Array.isArray(catalogApps) ? catalogApps : []).filter(
      (app) => app && app.slug && subscribedSet.has(app.slug),
    ),
  );
  const appsBySlug = new Map(subscribedApps.map((app) => [app.slug, app]));

  const folders = [];
  const folderedSlugs = new Set();
  for (const folderId of Object.keys(rawFolders)) {
    if (!isSafeKey(folderId)) continue;
    const raw = rawFolders[folderId];
    if (!raw || typeof raw !== 'object') continue;
    const members = sortAppsAlphabetically(
      (Array.isArray(raw.apps) ? raw.apps : [])
        .filter((slug) => appsBySlug.has(slug))
        .map((slug) => appsBySlug.get(slug)),
    );
    for (const member of members) {
      folderedSlugs.add(member.slug);
    }
    folders.push({
      id: folderId,
      name: cleanText(raw.name) || folderId,
      apps: members,
      previewApps: members.slice(0, 4),
    });
  }
  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  const decorateApp = (app) => ({
    ...app,
    pinned: pinnedSet.has(app.slug),
  });

  if (trimmedQuery) {
    const matched = searchApps(subscribedApps, trimmedQuery).map(decorateApp);
    return {
      query: trimmedQuery,
      folders,
      apps: matched,
      gridItems: matched.map((app) => ({ type: 'app', id: app.slug, app })),
      totalSubscribed: subscribedApps.length,
      matchCount: matched.length,
      pinned: subscribedApps.filter((app) => pinnedSet.has(app.slug)).map(decorateApp),
    };
  }

  const standaloneApps = subscribedApps
    .filter((app) => !folderedSlugs.has(app.slug))
    .map(decorateApp);

  const gridItems = [
    ...folders.map((folder) => ({ type: 'folder', id: folder.id, folder })),
    ...standaloneApps.map((app) => ({ type: 'app', id: app.slug, app })),
  ];

  return {
    query: '',
    folders,
    apps: subscribedApps.map(decorateApp),
    standaloneApps,
    gridItems,
    totalSubscribed: subscribedApps.length,
    matchCount: subscribedApps.length,
    pinned: subscribedApps.filter((app) => pinnedSet.has(app.slug)).map(decorateApp),
  };
}

/**
 * Classify a touch/pointer swipe gesture for fluid phone navigation.
 */
export function classifySwipeGesture(
  gesture = {},
  {
    minSwipePx = PHONE_MIN_SWIPE_PX,
    recentsSwipePx = PHONE_RECENTS_SWIPE_PX,
    switchSwipePx = PHONE_SWITCH_SWIPE_PX,
    edgePx = PHONE_EDGE_PX,
    bottomZonePx = PHONE_BOTTOM_ZONE_PX,
    dismissSwipePx = PHONE_DISMISS_SWIPE_PX,
  } = {},
) {
  const dx = Number.isFinite(gesture.dx) ? gesture.dx : 0;
  const dy = Number.isFinite(gesture.dy) ? gesture.dy : 0;
  const startX = Number.isFinite(gesture.startX) ? gesture.startX : 0;
  const startY = Number.isFinite(gesture.startY) ? gesture.startY : 0;
  const viewportHeight = Number.isFinite(gesture.viewportHeight) ? gesture.viewportHeight : 800;
  const context = gesture.context || 'app';

  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const horizontal = absX > absY * 1.15;
  const vertical = absY > absX * 1.15;

  if (context === 'switcher') {
    if (vertical && dy < 0) {
      const progress = clamp01(Math.abs(dy) / dismissSwipePx);
      return { action: absY >= dismissSwipePx ? 'dismiss' : 'none', progress };
    }
    return { action: 'none', progress: 0 };
  }

  if (context === 'folder') {
    if (vertical && dy > 0) {
      const progress = clamp01(dy / dismissSwipePx);
      return { action: dy >= dismissSwipePx ? 'close-folder' : 'none', progress };
    }
    return { action: 'none', progress: 0 };
  }

  if (context === 'bar') {
    if (vertical && dy < 0) {
      const progress = clamp01(Math.abs(dy) / recentsSwipePx);
      if (Math.abs(dy) >= recentsSwipePx) return { action: 'recents', progress: 1 };
      if (Math.abs(dy) >= minSwipePx) return { action: 'home', progress };
      return { action: 'none', progress };
    }
    if (horizontal && absX >= switchSwipePx) {
      return {
        action: dx < 0 ? 'next-app' : 'prev-app',
        progress: clamp01(absX / (switchSwipePx * 2)),
      };
    }
    return {
      action: 'none',
      progress: horizontal ? clamp01(absX / switchSwipePx) : 0,
    };
  }

  // Default: context === 'app'
  const fromLeftEdge = startX <= edgePx;
  const fromBottomEdge = startY >= viewportHeight - bottomZonePx;

  if (fromBottomEdge && vertical && dy < 0) {
    const progress = clamp01(Math.abs(dy) / recentsSwipePx);
    if (Math.abs(dy) >= recentsSwipePx) return { action: 'recents', progress: 1 };
    if (Math.abs(dy) >= minSwipePx) return { action: 'home', progress };
    return { action: 'none', progress };
  }

  if (fromLeftEdge && horizontal && dx > 0) {
    const progress = clamp01(dx / minSwipePx);
    return { action: dx >= minSwipePx ? 'back' : 'none', progress };
  }

  return { action: 'none', progress: 0 };
}

/* -------------------------------------------------------------------------- */
/*                                 Phone DOM                                  */
/* -------------------------------------------------------------------------- */

function makeSvg(draw) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  draw(svg);
  return svg;
}

function addPath(svg, d) {
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
}

function addRect(svg, x, y, width, height, rx = 0) {
  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('x', String(x));
  rect.setAttribute('y', String(y));
  rect.setAttribute('width', String(width));
  rect.setAttribute('height', String(height));
  if (rx) rect.setAttribute('rx', String(rx));
  svg.append(rect);
}

function createNavIcon(kind) {
  switch (kind) {
    case 'home':
      return makeSvg((svg) => {
        addRect(svg, 4, 4, 6.5, 6.5, 1.5);
        addRect(svg, 13.5, 4, 6.5, 6.5, 1.5);
        addRect(svg, 4, 13.5, 6.5, 6.5, 1.5);
        addRect(svg, 13.5, 13.5, 6.5, 6.5, 1.5);
      });
    case 'store':
      return makeSvg((svg) => {
        addPath(svg, 'M4 9.5 5.5 4.5h13L20 9.5');
        addPath(svg, 'M4 9.5a2.67 2.67 0 0 0 5.33 0 2.67 2.67 0 0 0 5.34 0 2.67 2.67 0 0 0 5.33 0');
        addPath(svg, 'M5.5 11.75V19a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-7.25');
        addPath(svg, 'M10 20v-4.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1V20');
      });
    case 'files':
      return makeSvg((svg) => {
        addPath(svg, 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z');
      });
    case 'settings':
      return makeSvg((svg) => {
        const circle = document.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('cx', '12');
        circle.setAttribute('cy', '12');
        circle.setAttribute('r', '3');
        svg.append(circle);
        addPath(
          svg,
          'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z',
        );
      });
    case 'alerts':
      return makeSvg((svg) => {
        addPath(svg, 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15Z');
        addPath(svg, 'M10 20.5a2.2 2.2 0 0 0 4 0');
      });
    case 'recents':
      return makeSvg((svg) => {
        addRect(svg, 4.5, 5.5, 11, 13, 2);
        addPath(svg, 'M18.5 7.5v9a2 2 0 0 1-2 2');
      });
    case 'search':
      return makeSvg((svg) => {
        const circle = document.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('cx', '11');
        circle.setAttribute('cy', '11');
        circle.setAttribute('r', '6.5');
        svg.append(circle);
        addPath(svg, 'M16 16l4 4');
      });
    case 'close':
      return makeSvg((svg) => {
        addPath(svg, 'M6.5 6.5 17.5 17.5');
        addPath(svg, 'M17.5 6.5 6.5 17.5');
      });
    case 'plus':
      return makeSvg((svg) => {
        addPath(svg, 'M12 5v14');
        addPath(svg, 'M5 12h14');
      });
    default:
      return makeSvg(() => {});
  }
}

function createAppIconNode(iconName, className = 'os-phone-tile-icon') {
  return createSharedIconNode(iconName, className);
}

/**
 * Create and mount the responsive phone shell layered over the shared OS state
 * and window manager.
 */
export function createPhoneShell({
  root = null,
  state,
  catalog,
  wm,
  openApp = null,
  onToggleStore = null,
  onToggleFiles = null,
  onToggleSettings = null,
  onSearch = null,
  systemApps = [],
  breakpoint = PHONE_BREAKPOINT,
} = {}) {
  const host = root || document.body;
  const catalogApps = catalog?.apps ?? [];
  const docEl = document.documentElement;

  let mode = resolveLayoutMode(window.innerWidth, { breakpoint });
  let switcherOpen = false;
  let searchQuery = '';
  let openFolderId = null;
  let actionSheetSlug = null;
  let recentOrder = [];
  let enforcingSingle = false;
  let destroyed = false;

  const reducedMotionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function prefersReducedMotion() {
    return Boolean(reducedMotionQuery?.matches);
  }

  /* ----------------------------- Live announcer ---------------------------- */
  const announcer = document.createElement('div');
  announcer.className = 'os-sr-only';
  announcer.setAttribute('role', 'status');
  announcer.setAttribute('aria-live', 'polite');

  function announce(text) {
    announcer.textContent = '';
    requestAnimationFrame(() => {
      if (!destroyed) announcer.textContent = text;
    });
  }

  /* ------------------------------ Home screen ------------------------------ */
  const home = document.createElement('section');
  home.className = 'os-phone-home';
  home.setAttribute('aria-label', 'Home screen');

  const homeHeader = document.createElement('header');
  homeHeader.className = 'os-phone-header';

  const brandWrap = document.createElement('div');
  brandWrap.className = 'os-phone-brand-wrap';

  const brand = document.createElement('h1');
  brand.className = 'os-phone-brand';
  brand.textContent = 'Phygineer';

  const countBadge = document.createElement('span');
  countBadge.className = 'os-phone-count';

  brandWrap.append(brand, countBadge);

  const newFolderBtn = document.createElement('button');
  newFolderBtn.type = 'button';
  newFolderBtn.className = 'os-phone-icon-btn';
  newFolderBtn.setAttribute('aria-label', 'New folder');
  newFolderBtn.title = 'New folder';
  newFolderBtn.append(createNavIcon('plus'));

  const alertsBtn = document.createElement('button');
  alertsBtn.type = 'button';
  alertsBtn.className = 'os-phone-icon-btn';
  alertsBtn.title = 'Notifications';
  alertsBtn.setAttribute('aria-label', 'Notifications');
  alertsBtn.append(createNavIcon('alerts'));

  homeHeader.append(brandWrap, alertsBtn, newFolderBtn);

  const searchWrap = document.createElement('div');
  searchWrap.className = 'os-search-field os-phone-search';
  searchWrap.append(createNavIcon('search'));

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'os-search-input';
  searchInput.placeholder = 'Search apps';
  searchInput.setAttribute('aria-label', 'Search subscribed apps');
  searchWrap.append(searchInput);

  if (onSearch) {
    // One search for everything: tapping the box opens it.
    searchInput.readOnly = true;
    searchInput.placeholder = 'Search apps, files and settings';
    searchInput.setAttribute('aria-label', 'Search everything');
    searchInput.addEventListener('click', onSearch);
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') onSearch();
    });
  }

  const gridHost = document.createElement('div');
  gridHost.className = 'os-phone-grid-scroll';

  /** The desktop's own apps, above the person's. */
  const systemGrid = document.createElement('div');
  systemGrid.className = 'os-phone-grid is-system';
  systemGrid.setAttribute('role', 'list');
  for (const app of systemApps) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'os-phone-tile';
    btn.setAttribute('role', 'listitem');
    btn.setAttribute('aria-label', `Open ${app.title}`);
    const label = document.createElement('span');
    label.className = 'os-phone-tile-label';
    label.textContent = app.title;
    btn.append(createTile(app, 'os-phone-tile-icon'), label);
    btn.addEventListener('click', () => {
      closeFolderSheet();
      closeActionSheet();
      closeSwitcher();
      app.open();
    });
    systemGrid.append(btn);
  }

  home.append(homeHeader, searchWrap, gridHost);

  /* -------------------------- In-place folder sheet ------------------------ */
  const folderOverlay = document.createElement('div');
  folderOverlay.className = 'os-phone-sheet-overlay';
  folderOverlay.hidden = true;
  folderOverlay.setAttribute('aria-hidden', 'true');

  const folderSheet = document.createElement('section');
  folderSheet.className = 'os-phone-folder-sheet';
  folderSheet.setAttribute('role', 'dialog');
  folderSheet.setAttribute('aria-modal', 'true');
  folderSheet.setAttribute('aria-label', 'Folder');

  folderOverlay.append(folderSheet);

  /* -------------------------- App action sheet ----------------------------- */
  const actionOverlay = document.createElement('div');
  actionOverlay.className = 'os-phone-sheet-overlay';
  actionOverlay.hidden = true;
  actionOverlay.setAttribute('aria-hidden', 'true');

  const actionSheet = document.createElement('section');
  actionSheet.className = 'os-phone-action-sheet';
  actionSheet.setAttribute('role', 'dialog');
  actionSheet.setAttribute('aria-modal', 'true');
  actionSheet.setAttribute('aria-label', 'App options');

  actionOverlay.append(actionSheet);

  /* ------------------------- Recent-apps switcher -------------------------- */
  const switcherOverlay = document.createElement('section');
  switcherOverlay.className = 'os-phone-switcher';
  switcherOverlay.hidden = true;
  switcherOverlay.setAttribute('role', 'dialog');
  switcherOverlay.setAttribute('aria-modal', 'true');
  switcherOverlay.setAttribute('aria-label', 'Recent apps');

  const switcherHead = document.createElement('div');
  switcherHead.className = 'os-phone-switcher-head';

  const switcherTitle = document.createElement('h2');
  switcherTitle.className = 'os-phone-switcher-title';
  switcherTitle.textContent = 'Recent apps';

  const switcherActions = document.createElement('div');
  switcherActions.className = 'os-phone-switcher-actions';

  const closeAllBtn = document.createElement('button');
  closeAllBtn.type = 'button';
  closeAllBtn.className = 'os-btn os-btn-sm os-btn-ghost';
  closeAllBtn.textContent = 'Close all';

  const closeSwitcherBtn = document.createElement('button');
  closeSwitcherBtn.type = 'button';
  closeSwitcherBtn.className = 'os-phone-icon-btn';
  closeSwitcherBtn.setAttribute('aria-label', 'Close recent apps');
  closeSwitcherBtn.append(createNavIcon('close'));

  switcherActions.append(closeAllBtn, closeSwitcherBtn);
  switcherHead.append(switcherTitle, switcherActions);

  const switcherTrack = document.createElement('div');
  switcherTrack.className = 'os-phone-switcher-track';
  switcherTrack.setAttribute('role', 'list');

  const switcherHint = document.createElement('p');
  switcherHint.className = 'os-phone-switcher-hint';
  switcherHint.textContent = 'Swipe up on a card to close it.';

  switcherOverlay.append(switcherHead, switcherTrack, switcherHint);

  /* ------------------------- Bottom navigation bar ------------------------- */
  const bar = document.createElement('nav');
  bar.className = 'os-phone-bar';
  bar.setAttribute('aria-label', 'Phone navigation');

  const gestureHandle = document.createElement('div');
  gestureHandle.className = 'os-phone-gesture-handle';
  gestureHandle.setAttribute('aria-hidden', 'true');

  const barRow = document.createElement('div');
  barRow.className = 'os-phone-bar-row';

  function makeBarBtn(action, label, iconKind) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'os-phone-bar-btn';
    btn.dataset.phoneAction = action;
    btn.setAttribute('aria-label', label);
    btn.append(createNavIcon(iconKind));
    const text = document.createElement('span');
    text.className = 'os-phone-bar-label';
    text.textContent = label;
    btn.append(text);
    return btn;
  }

  const homeBtn = makeBarBtn('home', 'Home', 'home');
  const storeBtn = makeBarBtn('store', 'Store', 'store');
  const filesBtn = makeBarBtn('files', 'Files', 'files');
  const settingsBtn = makeBarBtn('settings', 'Settings', 'settings');
  const recentsBtn = makeBarBtn('recents', 'Recents', 'recents');

  const recentsBadge = document.createElement('span');
  recentsBadge.className = 'os-phone-recents-badge';
  recentsBadge.hidden = true;
  recentsBadge.setAttribute('aria-hidden', 'true');
  recentsBtn.append(recentsBadge);

  barRow.append(homeBtn, storeBtn, filesBtn, settingsBtn, recentsBtn);
  bar.append(gestureHandle, barRow);

  /* ------------------------- Left edge gesture strip ----------------------- */
  const leftEdge = document.createElement('div');
  leftEdge.className = 'os-phone-edge-back';
  leftEdge.setAttribute('aria-hidden', 'true');

  host.append(home, folderOverlay, actionOverlay, switcherOverlay, leftEdge, bar, announcer);

  /* ----------------------------- State helpers ----------------------------- */
  function getOpenWindows() {
    return wm?.getWindows?.() ?? [];
  }

  function getActiveWindow() {
    const open = getOpenWindows();
    return open.find((w) => w.focused && !w.minimized) || null;
  }

  function getScreen() {
    return resolvePhoneScreen({
      layoutMode: mode,
      openWindows: getOpenWindows(),
      activeId: getActiveWindow()?.id ?? null,
      switcherOpen,
    });
  }

  function updateGridColumns() {
    const cols = getPhoneGridColumns(window.innerWidth);
    home.style.setProperty('--phone-grid-cols', String(cols));
  }

  function syncBodyAttributes() {
    docEl.dataset.layout = mode;
    const screen = getScreen();
    docEl.dataset.phoneScreen = screen;

    const isPhone = mode === 'phone';
    home.hidden = !isPhone;
    home.setAttribute('aria-hidden', String(!isPhone || screen !== 'home'));
    home.classList.toggle('is-background', screen !== 'home');
    home.inert = isPhone && screen !== 'home';

    bar.hidden = !isPhone;
    leftEdge.hidden = !isPhone || screen !== 'app';

    const open = getOpenWindows();
    const active = getActiveWindow();

    homeBtn.classList.toggle('is-active', screen === 'home');
    storeBtn.classList.toggle('is-active', screen === 'app' && active?.id === STORE_WINDOW_ID);
    filesBtn.classList.toggle('is-active', screen === 'app' && active?.id === FILES_WINDOW_ID);
    settingsBtn.classList.toggle('is-active', screen === 'app' && active?.id === SETTINGS_WINDOW_ID);
    recentsBtn.classList.toggle('is-active', screen === 'switcher');
    recentsBtn.setAttribute('aria-expanded', String(switcherOpen));
    recentsBtn.setAttribute(
      'aria-label',
      open.length > 0 ? `Recent apps (${open.length} open)` : 'Recent apps',
    );

    if (open.length > 0) {
      recentsBadge.hidden = false;
      recentsBadge.textContent = String(open.length);
    } else {
      recentsBadge.hidden = true;
      recentsBadge.textContent = '';
    }
  }

  function closeFolderSheet() {
    openFolderId = null;
    folderOverlay.classList.remove('is-open');
    folderOverlay.hidden = true;
    folderOverlay.setAttribute('aria-hidden', 'true');
    folderSheet.style.transform = '';
    folderSheet.replaceChildren();
  }

  function closeActionSheet() {
    actionSheetSlug = null;
    actionOverlay.classList.remove('is-open');
    actionOverlay.hidden = true;
    actionOverlay.setAttribute('aria-hidden', 'true');
    actionSheet.replaceChildren();
  }

  function closeSwitcher() {
    if (!switcherOpen) return;
    switcherOpen = false;
    switcherOverlay.classList.remove('is-open');
    switcherOverlay.setAttribute('aria-hidden', 'true');
    if (prefersReducedMotion()) {
      switcherOverlay.hidden = true;
    } else {
      setTimeout(() => {
        if (!switcherOpen && !destroyed) switcherOverlay.hidden = true;
      }, 220);
    }
    syncBodyAttributes();
  }

  function openSwitcher() {
    if (mode !== 'phone') return;
    closeFolderSheet();
    closeActionSheet();
    switcherOpen = true;
    switcherOverlay.hidden = false;
    switcherOverlay.setAttribute('aria-hidden', 'false');
    renderSwitcher();
    requestAnimationFrame(() => {
      if (!destroyed && switcherOpen) {
        switcherOverlay.classList.add('is-open');
        closeSwitcherBtn.focus();
      }
    });
    syncBodyAttributes();
  }

  function toggleSwitcher() {
    if (switcherOpen) closeSwitcher();
    else openSwitcher();
  }

  function goHome() {
    closeFolderSheet();
    closeActionSheet();
    closeSwitcher();
    if (!wm) return;
    for (const win of getOpenWindows()) {
      if (!win.minimized) {
        wm.minimize(win.id);
      }
    }
    syncBodyAttributes();
    announce('Home screen');
  }

  function switchToApp(id) {
    if (!id || !wm) return null;
    closeFolderSheet();
    closeActionSheet();
    closeSwitcher();
    const target = wm.getWindow(id);
    if (!target) return null;
    enforcingSingle = true;
    try {
      for (const win of getOpenWindows()) {
        if (win.id !== id && !win.minimized) {
          wm.minimize(win.id);
        }
      }
      if (target.isMinimized()) target.restore();
      else target.focus();
    } finally {
      enforcingSingle = false;
    }
    recentOrder = recordRecentId(recentOrder, id);
    syncBodyAttributes();
    return target;
  }

  function launchApp(slug) {
    if (typeof openApp !== 'function') return null;
    closeFolderSheet();
    closeActionSheet();
    closeSwitcher();
    const win = openApp(slug);
    if (win) {
      recentOrder = recordRecentId(recentOrder, win.id);
      enforceSingleWindow(win.id);
    }
    return win;
  }

  function launchSystem(fn, id) {
    if (typeof fn !== 'function') return null;
    closeFolderSheet();
    closeActionSheet();
    closeSwitcher();
    const existing = wm?.getWindow?.(id);
    if (existing) {
      return switchToApp(id);
    }
    const win = fn();
    if (win) {
      recentOrder = recordRecentId(recentOrder, win.id);
      enforceSingleWindow(win.id);
    }
    return win;
  }

  function enforceSingleWindow(preferredId = null) {
    if (mode !== 'phone' || enforcingSingle || !wm) return;
    const plan = getPhoneWindowPlan(getOpenWindows(), preferredId);
    if (plan.toMinimize.length === 0) return;
    enforcingSingle = true;
    try {
      for (const id of plan.toMinimize) {
        wm.minimize(id);
      }
      if (plan.toFocus) {
        const keep = wm.getWindow(plan.toFocus);
        if (keep && !keep.isMinimized()) keep.focus();
      }
    } finally {
      enforcingSingle = false;
    }
  }

  function syncWindows(openWindows = getOpenWindows()) {
    const ids = openWindows.map((win) => win.id);
    recentOrder = pruneRecentIds(recentOrder, ids);
    const active = openWindows.find((win) => win.focused && !win.minimized);
    if (active) {
      recentOrder = recordRecentId(recentOrder, active.id);
    }
    if (mode === 'phone') {
      enforceSingleWindow(active?.id ?? null);
    }
    if (switcherOpen) {
      renderSwitcher();
    }
    syncBodyAttributes();
  }

  /* ------------------------------- Rendering ------------------------------- */
  function attachLongPress(el, handler) {
    let timer = null;
    let fired = false;
    let startX = 0;
    let startY = 0;

    const clear = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      fired = false;
      startX = event.clientX;
      startY = event.clientY;
      clear();
      timer = setTimeout(() => {
        fired = true;
        handler();
      }, LONG_PRESS_MS);
    });

    el.addEventListener('pointermove', (event) => {
      if (!timer) return;
      if (Math.hypot(event.clientX - startX, event.clientY - startY) > 10) {
        clear();
      }
    });

    el.addEventListener('pointerup', clear);
    el.addEventListener('pointercancel', clear);
    el.addEventListener(
      'click',
      (event) => {
        if (fired) {
          event.preventDefault();
          event.stopPropagation();
          fired = false;
        }
      },
      true,
    );
  }

  function openActionSheet(app) {
    if (!app) return;
    actionSheetSlug = app.slug;
    const snap = state?.get?.() ?? {};
    const folders = Object.values(snap.folders || {});
    const isPinned = Array.isArray(snap.pinned) && snap.pinned.includes(app.slug);

    actionSheet.replaceChildren();

    const head = document.createElement('div');
    head.className = 'os-phone-sheet-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'os-phone-sheet-title-wrap';
    titleWrap.append(createAppIconNode(app.icon, 'os-phone-sheet-icon'));

    const title = document.createElement('h2');
    title.className = 'os-phone-sheet-title';
    title.textContent = app.title;
    titleWrap.append(title);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'os-phone-icon-btn';
    closeBtn.setAttribute('aria-label', 'Close options');
    closeBtn.append(createNavIcon('close'));
    closeBtn.addEventListener('click', closeActionSheet);

    head.append(titleWrap, closeBtn);
    actionSheet.append(head);

    const list = document.createElement('div');
    list.className = 'os-phone-action-list';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'os-btn os-btn-primary';
    openBtn.textContent = 'Open app';
    openBtn.addEventListener('click', () => launchApp(app.slug));
    list.append(openBtn);

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'os-btn os-btn-soft';
    pinBtn.textContent = isPinned ? 'Unpin from dock' : 'Pin to dock';
    pinBtn.addEventListener('click', () => {
      closeActionSheet();
      void state.update((draft) => togglePin(draft, app.slug, { requireSubscribed: true }));
    });
    list.append(pinBtn);

    if (folders.length > 0) {
      const folderLabel = document.createElement('span');
      folderLabel.className = 'os-phone-action-label';
      folderLabel.textContent = 'Move to folder';
      list.append(folderLabel);

      for (const folder of folders) {
        const inFolder = Array.isArray(folder.apps) && folder.apps.includes(app.slug);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'os-btn os-btn-ghost os-phone-action-row';
        btn.textContent = inFolder ? `Remove from ${folder.name}` : `Add to ${folder.name}`;
        btn.addEventListener('click', () => {
          closeActionSheet();
          void state.update((draft) =>
            inFolder
              ? removeAppFromFolder(draft, folder.id, app.slug, { dissolveSingle: false })
              : addAppToFolder(draft, folder.id, app.slug),
          );
        });
        list.append(btn);
      }
    }

    actionSheet.append(list);
    actionOverlay.hidden = false;
    actionOverlay.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => {
      actionOverlay.classList.add('is-open');
      openBtn.focus();
    });
  }

  function openFolderSheet(folderId) {
    const view = getPhoneHomeView(state?.get?.() ?? {}, catalogApps, '');
    const folder = view.folders.find((f) => f.id === folderId);
    if (!folder) {
      closeFolderSheet();
      return;
    }

    openFolderId = folder.id;
    folderSheet.replaceChildren();
    folderSheet.setAttribute('aria-label', `${folder.name} folder`);

    const grab = document.createElement('div');
    grab.className = 'os-phone-sheet-grab';
    grab.setAttribute('aria-hidden', 'true');

    const head = document.createElement('div');
    head.className = 'os-phone-sheet-head';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'os-phone-folder-input';
    nameInput.value = folder.name;
    nameInput.setAttribute('aria-label', 'Folder name');
    nameInput.addEventListener('change', () => {
      const nextName = cleanText(nameInput.value);
      if (nextName && nextName !== folder.name) {
        void state.update((draft) => renameFolder(draft, folder.id, nextName));
      } else {
        nameInput.value = folder.name;
      }
    });

    const splitBtn = document.createElement('button');
    splitBtn.type = 'button';
    splitBtn.className = 'os-btn os-btn-sm os-btn-ghost';
    splitBtn.textContent = 'Split';
    splitBtn.setAttribute('aria-label', `Split ${folder.name} folder`);
    splitBtn.addEventListener('click', () => {
      closeFolderSheet();
      void state.update((draft) => splitFolder(draft, folder.id));
      announce(`Split folder ${folder.name}`);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'os-phone-icon-btn';
    closeBtn.setAttribute('aria-label', 'Close folder');
    closeBtn.append(createNavIcon('close'));
    closeBtn.addEventListener('click', closeFolderSheet);

    head.append(nameInput, splitBtn, closeBtn);
    folderSheet.append(grab, head);

    if (folder.apps.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'os-phone-sheet-empty';
      empty.textContent = 'No apps in this folder yet. Long-press an app on the home screen to add it.';
      folderSheet.append(empty);
    } else {
      const grid = document.createElement('div');
      grid.className = 'os-phone-folder-grid';

      for (const app of folder.apps) {
        const cell = document.createElement('div');
        cell.className = 'os-phone-folder-cell';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'os-phone-tile';
        btn.setAttribute('aria-label', `Open ${app.title}`);
        btn.append(createTile(app, 'os-phone-tile-icon'));

        const lbl = document.createElement('span');
        lbl.className = 'os-phone-tile-label';
        lbl.textContent = iconLabel(app);
        btn.append(lbl);

        btn.addEventListener('click', () => launchApp(app.slug));

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'os-phone-tile-remove';
        removeBtn.setAttribute('aria-label', `Remove ${app.title} from ${folder.name}`);
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          void state.update((draft) =>
            removeAppFromFolder(draft, folder.id, app.slug, { dissolveSingle: false }),
          );
        });

        cell.append(btn, removeBtn);
        grid.append(cell);
      }

      folderSheet.append(grid);
    }

    folderOverlay.hidden = false;
    folderOverlay.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => {
      folderOverlay.classList.add('is-open');
      closeBtn.focus();
    });
  }

  function renderHome() {
    updateGridColumns();
    const view = getPhoneHomeView(state?.get?.() ?? {}, catalogApps, searchQuery);

    countBadge.textContent =
      view.totalSubscribed === 1 ? '1 app' : `${view.totalSubscribed} apps`;

    gridHost.replaceChildren(systemGrid);

    if (view.totalSubscribed === 0 && view.folders.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'os-phone-empty';

      const msg = document.createElement('p');
      msg.className = 'os-phone-empty-title';
      msg.textContent = 'Your home screen is ready';

      const sub = document.createElement('p');
      sub.className = 'os-phone-empty-sub';
      sub.textContent = 'Open the Store to add interactive experiments and tools.';

      const cta = document.createElement('button');
      cta.type = 'button';
      cta.className = 'os-btn os-btn-primary';
      cta.textContent = 'Browse Store';
      cta.addEventListener('click', () => launchSystem(onToggleStore, STORE_WINDOW_ID));

      empty.append(msg, sub, cta);
      gridHost.append(empty);
      return;
    }

    if (view.gridItems.length === 0) {
      const noMatch = document.createElement('div');
      noMatch.className = 'os-phone-empty';

      const msg = document.createElement('p');
      msg.className = 'os-phone-empty-sub';
      msg.textContent = `No subscribed apps match "${view.query}".`;

      noMatch.append(msg);
      gridHost.append(noMatch);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'os-phone-grid';
    grid.setAttribute('role', 'list');

    for (const item of view.gridItems) {
      if (item.type === 'folder') {
        const folder = item.folder;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'os-phone-tile is-folder';
        btn.setAttribute('role', 'listitem');
        btn.dataset.folderId = folder.id;
        btn.setAttribute(
          'aria-label',
          `Folder ${folder.name}, ${folder.apps.length} ${folder.apps.length === 1 ? 'app' : 'apps'}`,
        );

        const preview = document.createElement('span');
        preview.className = 'os-phone-folder-preview';
        preview.setAttribute('aria-hidden', 'true');
        for (const member of folder.previewApps) {
          preview.append(createAppIconNode(member.icon, 'os-phone-folder-mini'));
        }

        const label = document.createElement('span');
        label.className = 'os-phone-tile-label';
        label.textContent = folder.name;

        btn.append(preview, label);
        btn.addEventListener('click', () => openFolderSheet(folder.id));
        grid.append(btn);
      } else {
        const app = item.app;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'os-phone-tile';
        btn.setAttribute('role', 'listitem');
        btn.dataset.slug = app.slug;
        btn.setAttribute('aria-label', `Open ${app.title}`);

        btn.append(createTile(app, 'os-phone-tile-icon'));

        const label = document.createElement('span');
        label.className = 'os-phone-tile-label';
        label.textContent = iconLabel(app);
        btn.append(label);

        btn.addEventListener('click', () => launchApp(app.slug));
        btn.addEventListener('contextmenu', (event) => {
          event.preventDefault();
          openActionSheet(app);
        });
        btn.addEventListener('keydown', (event) => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            openActionSheet(app);
          }
        });
        attachLongPress(btn, () => openActionSheet(app));
        grid.append(btn);
      }
    }

    gridHost.append(grid);
  }

  function attachCardSwipeDismiss(card, item) {
    let startX = 0;
    let startY = 0;
    let dragging = false;
    let pointerId = null;

    card.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button')) return;
      startX = event.clientX;
      startY = event.clientY;
      pointerId = event.pointerId;
      dragging = false;
    });

    card.addEventListener('pointermove', (event) => {
      if (pointerId !== event.pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!dragging && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.15 && dy < 0) {
        dragging = true;
        card.classList.add('is-swiping');
        try {
          card.setPointerCapture(pointerId);
        } catch {
          /* Ignore. */
        }
      }
      if (!dragging) return;
      const offsetY = Math.min(0, dy);
      const opacity = Math.max(0.25, 1 + offsetY / 220);
      card.style.transform = `translate3d(0, ${Math.round(offsetY)}px, 0)`;
      card.style.opacity = String(opacity);
    });

    const finish = (event) => {
      if (pointerId !== event.pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      const wasDragging = dragging;
      pointerId = null;
      dragging = false;
      card.classList.remove('is-swiping');

      if (!wasDragging) return;
      const result = classifySwipeGesture({
        dx,
        dy,
        startX,
        startY,
        viewportHeight: window.innerHeight,
        context: 'switcher',
      });
      if (result.action === 'dismiss') {
        card.style.transform = 'translate3d(0, -110%, 0)';
        card.style.opacity = '0';
        card.dataset.justSwiped = 'true';
        setTimeout(() => {
          void wm?.requestClose(item.id);
          announce(`Closed ${item.title}`);
        }, prefersReducedMotion() ? 0 : 120);
      } else {
        card.style.transform = '';
        card.style.opacity = '';
        card.dataset.justSwiped = 'true';
        requestAnimationFrame(() => {
          delete card.dataset.justSwiped;
        });
      }
    };

    card.addEventListener('pointerup', finish);
    card.addEventListener('pointercancel', finish);
  }

  function renderSwitcher() {
    const open = getOpenWindows();
    const active = getActiveWindow();
    const items = getRecentApps(open, catalogApps, {
      order: recentOrder,
      activeId: active?.id ?? null,
    });

    closeAllBtn.hidden = items.length === 0;
    switcherHint.hidden = items.length === 0;
    switcherTrack.replaceChildren();

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'os-phone-switcher-empty';

      const msg = document.createElement('p');
      msg.textContent = 'No open apps right now.';

      const homeCta = document.createElement('button');
      homeCta.type = 'button';
      homeCta.className = 'os-btn os-btn-primary';
      homeCta.textContent = 'Go to Home';
      homeCta.addEventListener('click', () => {
        closeSwitcher();
        syncBodyAttributes();
      });

      empty.append(msg, homeCta);
      switcherTrack.append(empty);
      return;
    }

    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'os-phone-recent-card';
      if (item.isActive) card.classList.add('is-current');
      card.setAttribute('role', 'listitem');
      card.dataset.windowId = item.id;

      const cardHead = document.createElement('div');
      cardHead.className = 'os-phone-recent-head';

      const meta = document.createElement('div');
      meta.className = 'os-phone-recent-meta';
      meta.append(createAppIconNode(item.icon, 'os-phone-recent-icon'));

      const title = document.createElement('span');
      title.className = 'os-phone-recent-title';
      title.textContent = item.title;
      meta.append(title);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'os-phone-recent-close';
      closeBtn.setAttribute('aria-label', `Close ${item.title}`);
      closeBtn.append(createNavIcon('close'));
      closeBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        void wm?.requestClose(item.id);
        announce(`Closed ${item.title}`);
      });

      cardHead.append(meta, closeBtn);

      const preview = document.createElement('button');
      preview.type = 'button';
      preview.className = 'os-phone-recent-preview';
      preview.setAttribute('aria-label', `Switch to ${item.title}`);
      preview.append(createAppIconNode(item.icon, 'os-phone-recent-glyph'));

      const badge = document.createElement('span');
      badge.className = 'os-phone-recent-state';
      badge.textContent = item.isActive ? 'Current' : item.categoryName;
      preview.append(badge);

      preview.addEventListener('click', () => {
        if (card.dataset.justSwiped) return;
        switchToApp(item.id);
      });

      card.append(cardHead, preview);
      attachCardSwipeDismiss(card, item);
      switcherTrack.append(card);
    }
  }

  function render() {
    renderHome();
    if (openFolderId) openFolderSheet(openFolderId);
    if (switcherOpen) renderSwitcher();
    syncBodyAttributes();
  }

  /* -------------------------------- Gestures ------------------------------- */
  function attachBarGestures() {
    let pointerId = null;
    let startX = 0;
    let startY = 0;

    bar.addEventListener('pointerdown', (event) => {
      if (mode !== 'phone' || event.button !== 0) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
    });

    bar.addEventListener('pointerup', (event) => {
      if (pointerId !== event.pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      pointerId = null;

      const result = classifySwipeGesture({
        dx,
        dy,
        startX,
        startY,
        viewportHeight: window.innerHeight,
        context: 'bar',
      });

      if (result.action === 'recents') {
        openSwitcher();
      } else if (result.action === 'home') {
        goHome();
      } else if (result.action === 'next-app' || result.action === 'prev-app') {
        const openIds = getRecentApps(getOpenWindows(), catalogApps, {
          order: recentOrder,
          activeId: getActiveWindow()?.id ?? null,
        }).map((item) => item.id);
        const targetId = getAdjacentAppId(
          openIds,
          getActiveWindow()?.id ?? null,
          result.action === 'next-app' ? 'next' : 'prev',
        );
        if (targetId) switchToApp(targetId);
      }
    });

    bar.addEventListener('pointercancel', () => {
      pointerId = null;
    });
  }

  function attachEdgeBackGesture() {
    let pointerId = null;
    let startX = 0;
    let startY = 0;

    leftEdge.addEventListener('pointerdown', (event) => {
      if (mode !== 'phone' || event.button !== 0) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      try {
        leftEdge.setPointerCapture(pointerId);
      } catch {
        /* Ignore. */
      }
    });

    leftEdge.addEventListener('pointerup', (event) => {
      if (pointerId !== event.pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      pointerId = null;

      const result = classifySwipeGesture({
        dx,
        dy,
        startX,
        startY,
        viewportHeight: window.innerHeight,
        context: 'app',
      });

      if (result.action === 'back') {
        goHome();
      }
    });

    leftEdge.addEventListener('pointercancel', () => {
      pointerId = null;
    });
  }

  function attachFolderDismissGesture() {
    let pointerId = null;
    let startX = 0;
    let startY = 0;

    folderSheet.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button, input')) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
    });

    folderSheet.addEventListener('pointermove', (event) => {
      if (pointerId !== event.pointerId) return;
      const dy = event.clientY - startY;
      if (dy > 0) {
        folderSheet.style.transform = `translate3d(0, ${Math.round(dy)}px, 0)`;
      }
    });

    const finish = (event) => {
      if (pointerId !== event.pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      pointerId = null;

      const result = classifySwipeGesture({
        dx,
        dy,
        startX,
        startY,
        viewportHeight: window.innerHeight,
        context: 'folder',
      });
      if (result.action === 'close-folder') {
        closeFolderSheet();
      } else {
        folderSheet.style.transform = '';
      }
    };

    folderSheet.addEventListener('pointerup', finish);
    folderSheet.addEventListener('pointercancel', finish);
  }

  /* ------------------------------ Layout sync ------------------------------ */
  function handleLayoutChange() {
    const nextMode = resolveLayoutMode(window.innerWidth, { breakpoint });
    const changed = nextMode !== mode;
    mode = nextMode;
    updateGridColumns();

    if (changed) {
      if (mode === 'phone') {
        enforceSingleWindow(getActiveWindow()?.id ?? null);
        render();
      } else {
        closeFolderSheet();
        closeActionSheet();
        closeSwitcher();
      }
      syncBodyAttributes(); // The window manager reads the layout from the page.
      wm?.syncLayout?.();
    }
    syncBodyAttributes();
  }

  /* ----------------------------- Event wiring ------------------------------ */
  newFolderBtn.addEventListener('click', () => {
    const snap = state?.get?.() ?? {};
    const existingCount = Object.keys(snap.folders || {}).length;
    const defaultName = existingCount === 0 ? 'Folder' : `Folder ${existingCount + 1}`;
    void state
      .update((draft) => {
        const next = createUserFolder(draft, defaultName);
        for (const id of Object.keys(next.folders)) {
          if (!Object.hasOwn(draft.folders, id)) {
            openFolderId = id;
          }
        }
        return next;
      })
      .then(() => {
        if (openFolderId) openFolderSheet(openFolderId);
      });
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    renderHome();
  });

  homeBtn.addEventListener('click', goHome);
  storeBtn.addEventListener('click', () => launchSystem(onToggleStore, STORE_WINDOW_ID));
  filesBtn.addEventListener('click', () => launchSystem(onToggleFiles, FILES_WINDOW_ID));
  settingsBtn.addEventListener('click', () => launchSystem(onToggleSettings, SETTINGS_WINDOW_ID));
  recentsBtn.addEventListener('click', toggleSwitcher);

  closeSwitcherBtn.addEventListener('click', closeSwitcher);
  closeAllBtn.addEventListener('click', () => {
    for (const win of getOpenWindows()) {
      void wm?.requestClose(win.id);
    }
    closeSwitcher();
    syncBodyAttributes();
    announce('Closed all apps');
  });

  folderOverlay.addEventListener('pointerdown', (event) => {
    if (event.target === folderOverlay) closeFolderSheet();
  });
  actionOverlay.addEventListener('pointerdown', (event) => {
    if (event.target === actionOverlay) closeActionSheet();
  });
  switcherOverlay.addEventListener('pointerdown', (event) => {
    if (event.target === switcherOverlay) closeSwitcher();
  });

  const onDocKeyDown = (event) => {
    if (mode !== 'phone' || event.key !== 'Escape') return;
    if (actionSheetSlug) {
      event.preventDefault();
      closeActionSheet();
    } else if (openFolderId) {
      event.preventDefault();
      closeFolderSheet();
    } else if (switcherOpen) {
      event.preventDefault();
      closeSwitcher();
    } else if (getActiveWindow()) {
      event.preventDefault();
      goHome();
    }
  };

  window.addEventListener('resize', handleLayoutChange);
  document.addEventListener('keydown', onDocKeyDown);
  attachBarGestures();
  attachEdgeBackGesture();
  attachFolderDismissGesture();

  const unsubscribeState =
    state && typeof state.subscribe === 'function'
      ? state.subscribe(() => {
          renderHome();
          if (openFolderId) {
            const exists = Boolean(state.get()?.folders?.[openFolderId]);
            if (exists) openFolderSheet(openFolderId);
            else closeFolderSheet();
          }
        })
      : null;

  // Initial sync.
  syncWindows(getOpenWindows());
  render();
  if (mode === 'phone') {
    wm?.syncLayout?.();
  }

  return {
    element: home,
    alertsBtn,
    bar,
    switcher: switcherOverlay,
    getMode: () => mode,
    isPhone: () => mode === 'phone',
    getScreen,
    goHome,
    openSwitcher,
    closeSwitcher,
    switchToApp,
    syncWindows,
    handleLayoutChange,
    render,
    destroy() {
      destroyed = true;
      window.removeEventListener('resize', handleLayoutChange);
      document.removeEventListener('keydown', onDocKeyDown);
      if (typeof unsubscribeState === 'function') unsubscribeState();
      home.remove();
      folderOverlay.remove();
      actionOverlay.remove();
      switcherOverlay.remove();
      leftEdge.remove();
      bar.remove();
      announcer.remove();
    },
  };
}
