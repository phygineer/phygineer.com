/*
 * Dock for Phygineer Web OS.
 * Always keeps Apps and Store at the bottom; lets users pin, unpin, and reorder
 * apps, and focuses or restores running windows.
 * Pure helpers do not touch DOM or IndexedDB at import time.
 */
import { getIconSvg } from './catalog.js';
import { FILES_WINDOW_ID } from './files.js';
import { SETTINGS_WINDOW_ID } from './settings.js';
import { STORE_WINDOW_ID } from './store.js';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const REORDER_THRESHOLD = 6;

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function cloneState(state) {
  return structuredClone(state || {});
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
 * Pure state transition: pin an app slug to the dock (idempotent).
 * When requireSubscribed is true, ignores slugs not in state.subscribed.
 */
export function pinApp(state, slug, { requireSubscribed = false } = {}) {
  const next = cloneState(state);
  const id = cleanText(slug);
  if (!id || !isSafeKey(id)) return next;

  const subscribed = Array.isArray(next.subscribed) ? next.subscribed : [];
  if (requireSubscribed && !subscribed.includes(id)) return next;

  const pinned = uniqueStrings(next.pinned);
  if (!pinned.includes(id)) {
    pinned.push(id);
  }
  next.pinned = pinned;
  return next;
}

/**
 * Pure state transition: unpin an app slug from the dock.
 */
export function unpinApp(state, slug) {
  const next = cloneState(state);
  const id = cleanText(slug);
  if (!id || !isSafeKey(id)) return next;

  next.pinned = uniqueStrings(next.pinned).filter((item) => item !== id);
  return next;
}

/**
 * Pure state transition: toggle whether an app slug is pinned to the dock.
 */
export function togglePin(state, slug, options = {}) {
  const id = cleanText(slug);
  const pinned = Array.isArray(state?.pinned) ? state.pinned : [];
  return pinned.includes(id) ? unpinApp(state, id) : pinApp(state, id, options);
}

/**
 * Pure state transition: move a pinned app (by slug or current index) to targetIndex.
 */
export function reorderPinned(state, from, targetIndex) {
  const next = cloneState(state);
  const pinned = uniqueStrings(next.pinned);
  if (pinned.length < 2) {
    next.pinned = pinned;
    return next;
  }

  let fromIndex = -1;
  if (typeof from === 'number' && Number.isInteger(from)) {
    fromIndex = from;
  } else if (typeof from === 'string') {
    fromIndex = pinned.indexOf(cleanText(from));
  }
  if (fromIndex < 0 || fromIndex >= pinned.length) {
    next.pinned = pinned;
    return next;
  }

  const rawTarget = Number.isFinite(targetIndex) ? Math.round(targetIndex) : fromIndex;
  const toIndex = Math.max(0, Math.min(pinned.length - 1, rawTarget));
  if (toIndex === fromIndex) {
    next.pinned = pinned;
    return next;
  }

  const [moved] = pinned.splice(fromIndex, 1);
  pinned.splice(toIndex, 0, moved);
  next.pinned = pinned;
  return next;
}

/**
 * Build the ordered dock app list: pinned apps first, followed by running unpinned apps.
 */
export function getDockItems(state, catalogApps = [], openWindows = []) {
  const appsBySlug = new Map(
    (Array.isArray(catalogApps) ? catalogApps : [])
      .filter((app) => app && app.slug)
      .map((app) => [app.slug, app]),
  );
  const openById = new Map(
    (Array.isArray(openWindows) ? openWindows : [])
      .filter((win) => win && win.id)
      .map((win) => [win.id, win]),
  );
  const subscribed = new Set(Array.isArray(state?.subscribed) ? state.subscribed : []);
  const pinnedList = uniqueStrings(state?.pinned);
  const seen = new Set();
  const items = [];

  for (const slug of pinnedList) {
    if (!subscribed.has(slug)) continue;
    const app = appsBySlug.get(slug);
    if (!app) continue;
    const win = openById.get(slug) || null;
    seen.add(slug);
    items.push({
      slug,
      title: app.title,
      icon: app.icon,
      pinned: true,
      running: Boolean(win),
      minimized: Boolean(win?.minimized),
      focused: Boolean(win?.focused),
    });
  }

  for (const win of Array.isArray(openWindows) ? openWindows : []) {
    if (
      !win ||
      !win.id ||
      win.id === STORE_WINDOW_ID ||
      win.id === FILES_WINDOW_ID ||
      win.id === SETTINGS_WINDOW_ID ||
      seen.has(win.id)
    ) {
      continue;
    }
    const app = appsBySlug.get(win.id);
    if (!app) continue;
    seen.add(win.id);
    items.push({
      slug: win.id,
      title: app.title,
      icon: app.icon,
      pinned: false,
      running: true,
      minimized: Boolean(win.minimized),
      focused: Boolean(win.focused),
    });
  }

  return items;
}

/* -------------------------------------------------------------------------- */
/*                                  Dock DOM                                  */
/* -------------------------------------------------------------------------- */

function createIconNode(iconName) {
  const wrap = document.createElement('span');
  wrap.className = 'dock-app-icon';
  wrap.setAttribute('aria-hidden', 'true');
  const svgMarkup = getIconSvg(iconName);
  const parsed = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
  const svg = parsed.documentElement;
  if (svg && svg.nodeName.toLowerCase() === 'svg') {
    wrap.append(document.importNode(svg, true));
  }
  return wrap;
}

/**
 * Enhance the dock navigation element with dynamic pinned/running apps,
 * horizontal drag/keyboard reordering, and pin/unpin context actions.
 */
export function createDock({
  el,
  state,
  catalog,
  wm = null,
  openApp = null,
  onToggleApps = null,
  onToggleFiles = null,
  onToggleStore = null,
  onToggleSettings = null,
} = {}) {
  const dockEl = el || document.querySelector('.os-dock');
  if (!dockEl) {
    throw new TypeError('createDock() requires a dock element');
  }

  const apps = catalog?.apps ?? [];
  const appsBtn = dockEl.querySelector('[data-dock-action="apps"]');
  const filesBtn = dockEl.querySelector('[data-dock-action="files"]');
  const storeBtn = dockEl.querySelector('[data-dock-action="store"]');
  const settingsBtn = dockEl.querySelector('[data-dock-action="settings"]');

  const pinnedHost = document.createElement('div');
  pinnedHost.className = 'dock-apps';
  pinnedHost.setAttribute('role', 'group');
  pinnedHost.setAttribute('aria-label', 'Pinned and running apps');

  const dividerBefore = document.createElement('span');
  dividerBefore.className = 'dock-divider';
  dividerBefore.setAttribute('aria-hidden', 'true');

  const insertAnchor = filesBtn || storeBtn;
  if (insertAnchor) {
    dockEl.insertBefore(dividerBefore, insertAnchor);
    dockEl.insertBefore(pinnedHost, insertAnchor);
  } else {
    dockEl.append(dividerBefore, pinnedHost);
  }

  let contextMenu = null;
  const itemElements = new Map();

  function closeMenu() {
    if (contextMenu) {
      contextMenu.remove();
      contextMenu = null;
    }
  }

  function showMenuForItem(item, anchorBtn) {
    closeMenu();
    const menu = document.createElement('div');
    menu.className = 'os-context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `${item.title} dock actions`);

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'os-context-item';
    openBtn.setAttribute('role', 'menuitem');
    openBtn.textContent = item.running ? 'Focus window' : 'Open';
    openBtn.addEventListener('click', () => {
      closeMenu();
      handleActivate(item);
    });
    menu.append(openBtn);

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'os-context-item';
    pinBtn.setAttribute('role', 'menuitem');
    pinBtn.textContent = item.pinned ? 'Unpin from dock' : 'Pin to dock';
    pinBtn.addEventListener('click', () => {
      closeMenu();
      void state.update((draft) => togglePin(draft, item.slug, { requireSubscribed: true }));
    });
    menu.append(pinBtn);

    if (item.pinned) {
      const pinned = state.get().pinned;
      const idx = pinned.indexOf(item.slug);
      if (idx > 0) {
        const leftBtn = document.createElement('button');
        leftBtn.type = 'button';
        leftBtn.className = 'os-context-item';
        leftBtn.setAttribute('role', 'menuitem');
        leftBtn.textContent = 'Move left';
        leftBtn.addEventListener('click', () => {
          closeMenu();
          void state.update((draft) => reorderPinned(draft, item.slug, idx - 1));
        });
        menu.append(leftBtn);
      }
      if (idx >= 0 && idx < pinned.length - 1) {
        const rightBtn = document.createElement('button');
        rightBtn.type = 'button';
        rightBtn.className = 'os-context-item';
        rightBtn.setAttribute('role', 'menuitem');
        rightBtn.textContent = 'Move right';
        rightBtn.addEventListener('click', () => {
          closeMenu();
          void state.update((draft) => reorderPinned(draft, item.slug, idx + 1));
        });
        menu.append(rightBtn);
      }
    }

    document.body.append(menu);
    const box = anchorBtn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const left = Math.min(
      Math.max(8, box.left + box.width / 2 - menuRect.width / 2),
      Math.max(8, window.innerWidth - menuRect.width - 8),
    );
    const top = Math.max(8, box.top - menuRect.height - 10);
    menu.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    contextMenu = menu;
    openBtn.focus();
  }

  function handleActivate(item) {
    const win = wm?.getWindow?.(item.slug);
    if (win) {
      if (win.isMinimized()) win.restore();
      else win.focus();
      return;
    }
    if (typeof openApp === 'function') openApp(item.slug);
  }

  function attachReorder(btn, item, pinnedItems) {
    if (!item.pinned || pinnedItems.length < 2) return;

    btn.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const startX = event.clientX;
      let dragging = false;
      let dropIndex = pinnedItems.findIndex((p) => p.slug === item.slug);

      btn.setPointerCapture(event.pointerId);

      const onMove = (moveEvent) => {
        const dx = moveEvent.clientX - startX;
        if (!dragging && Math.abs(dx) < REORDER_THRESHOLD) return;
        dragging = true;
        btn.classList.add('is-reordering');
        btn.style.transform = `translate3d(${Math.round(dx)}px, 0, 0) scale(1.04)`;

        // Determine nearest pinned slot by horizontal midpoint.
        let nextIndex = dropIndex;
        for (let i = 0; i < pinnedItems.length; i++) {
          const targetEl = itemElements.get(pinnedItems[i].slug);
          if (!targetEl) continue;
          const rect = targetEl.getBoundingClientRect();
          const mid = rect.left + rect.width / 2;
          if (moveEvent.clientX >= rect.left && moveEvent.clientX <= rect.right) {
            nextIndex = i;
            break;
          }
          if (i === 0 && moveEvent.clientX < mid) nextIndex = 0;
          if (i === pinnedItems.length - 1 && moveEvent.clientX > mid) {
            nextIndex = pinnedItems.length - 1;
          }
        }
        dropIndex = nextIndex;
      };

      const finish = () => {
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
        btn.classList.remove('is-reordering');
        btn.style.transform = '';

        if (!dragging) return;
        btn.dataset.justDragged = 'true';
        requestAnimationFrame(() => {
          delete btn.dataset.justDragged;
        });

        const currentIdx = pinnedItems.findIndex((p) => p.slug === item.slug);
        if (dropIndex !== currentIdx) {
          void state.update((draft) => reorderPinned(draft, item.slug, dropIndex));
        }
      };

      btn.addEventListener('pointermove', onMove);
      btn.addEventListener('pointerup', finish);
      btn.addEventListener('pointercancel', finish);
    });
  }

  function render() {
    const openWindows = wm?.getWindows?.() ?? [];
    const items = getDockItems(state?.get?.() ?? {}, apps, openWindows);
    const pinnedItems = items.filter((item) => item.pinned);

    pinnedHost.replaceChildren();
    itemElements.clear();

    const hasApps = items.length > 0;
    dividerBefore.hidden = !hasApps;
    pinnedHost.hidden = !hasApps;

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dock-item is-app';
      if (item.running) btn.classList.add('is-running');
      if (item.focused) btn.classList.add('is-focused');
      btn.dataset.slug = item.slug;
      btn.dataset.pinned = String(item.pinned);
      btn.title = item.pinned ? `${item.title} (Alt+←/→ to reorder)` : item.title;
      btn.setAttribute(
        'aria-label',
        item.running
          ? `${item.title}${item.minimized ? ' (minimized)' : ' (open)'}`
          : item.title,
      );

      btn.append(createIconNode(item.icon));

      const label = document.createElement('span');
      label.className = 'dock-label';
      label.textContent = item.title;
      btn.append(label);

      if (item.running) {
        const dot = document.createElement('span');
        dot.className = 'dock-running-dot';
        dot.setAttribute('aria-hidden', 'true');
        btn.append(dot);
      }

      btn.addEventListener('click', () => {
        if (btn.dataset.justDragged) return;
        closeMenu();
        handleActivate(item);
      });

      btn.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        showMenuForItem(item, btn);
      });

      btn.addEventListener('keydown', (event) => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          showMenuForItem(item, btn);
          return;
        }
        if (item.pinned && event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault();
          const idx = state.get().pinned.indexOf(item.slug);
          if (idx === -1) return;
          const nextIdx = event.key === 'ArrowLeft' ? idx - 1 : idx + 1;
          if (nextIdx >= 0 && nextIdx < state.get().pinned.length) {
            void state.update((draft) => reorderPinned(draft, item.slug, nextIdx)).then(() => {
              itemElements.get(item.slug)?.focus();
            });
          }
        }
      });

      attachReorder(btn, item, pinnedItems);
      itemElements.set(item.slug, btn);
      pinnedHost.append(btn);
    }

    if (filesBtn) {
      const filesWin = openWindows.find((win) => win.id === FILES_WINDOW_ID);
      filesBtn.classList.toggle('is-running', Boolean(filesWin));
      filesBtn.classList.toggle('is-focused', Boolean(filesWin?.focused));
    }

    if (storeBtn) {
      const storeWin = openWindows.find((win) => win.id === STORE_WINDOW_ID);
      storeBtn.classList.toggle('is-running', Boolean(storeWin));
      storeBtn.classList.toggle('is-focused', Boolean(storeWin?.focused));
    }

    if (settingsBtn) {
      const settingsWin = openWindows.find((win) => win.id === SETTINGS_WINDOW_ID);
      settingsBtn.classList.toggle('is-running', Boolean(settingsWin));
      settingsBtn.classList.toggle('is-focused', Boolean(settingsWin?.focused));
    }
  }

  const onAppsClick = () => {
    closeMenu();
    if (typeof onToggleApps === 'function') onToggleApps();
  };

  const onFilesClick = () => {
    closeMenu();
    if (typeof onToggleFiles === 'function') onToggleFiles();
  };

  const onStoreClick = () => {
    closeMenu();
    if (typeof onToggleStore === 'function') onToggleStore();
  };

  const onSettingsClick = () => {
    closeMenu();
    if (typeof onToggleSettings === 'function') onToggleSettings();
  };

  const onDocPointerDown = (event) => {
    if (contextMenu && !contextMenu.contains(event.target)) {
      closeMenu();
    }
  };

  const onDocKeyDown = (event) => {
    if (event.key === 'Escape' && contextMenu) {
      event.preventDefault();
      closeMenu();
    }
  };

  appsBtn?.addEventListener('click', onAppsClick);
  filesBtn?.addEventListener('click', onFilesClick);
  storeBtn?.addEventListener('click', onStoreClick);
  settingsBtn?.addEventListener('click', onSettingsClick);
  document.addEventListener('pointerdown', onDocPointerDown);
  document.addEventListener('keydown', onDocKeyDown);

  const unsubscribeState =
    state && typeof state.subscribe === 'function' ? state.subscribe(() => render()) : null;

  render();

  return {
    element: dockEl,
    render,
    setAppsExpanded(expanded) {
      if (appsBtn) {
        appsBtn.setAttribute('aria-expanded', String(Boolean(expanded)));
        appsBtn.classList.toggle('is-active', Boolean(expanded));
      }
    },
    getTargetElement(id) {
      if (id === FILES_WINDOW_ID) return filesBtn || dockEl;
      if (id === STORE_WINDOW_ID) return storeBtn || dockEl;
      if (id === SETTINGS_WINDOW_ID) return settingsBtn || dockEl;
      return itemElements.get(id) || appsBtn || dockEl;
    },
    destroy() {
      closeMenu();
      appsBtn?.removeEventListener('click', onAppsClick);
      filesBtn?.removeEventListener('click', onFilesClick);
      storeBtn?.removeEventListener('click', onStoreClick);
      settingsBtn?.removeEventListener('click', onSettingsClick);
      document.removeEventListener('pointerdown', onDocPointerDown);
      document.removeEventListener('keydown', onDocKeyDown);
      if (typeof unsubscribeState === 'function') unsubscribeState();
    },
  };
}
