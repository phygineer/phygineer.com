/*
 * Dock for Phygineer Web OS.
 * Always keeps Apps and Store at the bottom; lets users pin, unpin, and reorder
 * apps, and focuses or restores running windows.
 * Pure helpers do not touch DOM or IndexedDB at import time.
 */
import { createIconNode as createSharedIconNode } from './catalog.js';
import { FILES_WINDOW_ID } from './files.js';
import { SETTINGS_WINDOW_ID } from './settings.js';
import { STORE_WINDOW_ID } from './store.js';
import { DESKTOP_COUNT } from './wm.js';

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
  return createSharedIconNode(iconName, 'dock-app-icon');
}

/**
 * Enhance the dock navigation element with dynamic pinned/running apps,
 * horizontal drag/keyboard reordering, and pin/unpin context actions.
 */
function ensureDockButton(dockEl, action, label, svgPaths) {
  let btn = dockEl.querySelector(`[data-dock-action="${action}"]`);
  if (btn) return btn;
  btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dock-item';
  btn.dataset.dockAction = action;
  btn.title = label;
  btn.setAttribute('aria-label', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'dock-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of svgPaths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  const text = document.createElement('span');
  text.className = 'dock-label';
  text.textContent = label;
  btn.append(svg, text);
  return btn;
}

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
  onGoToDesktop = null,
  onMoveToDesktop = null,
  onToggleHome = null,
  onToggleProjects = null,
  onToggleAgent = null,
  onToggleSwitcher = null,
} = {}) {
  const dockEl = el || document.querySelector('.os-dock');
  if (!dockEl) {
    throw new TypeError('createDock() requires a dock element');
  }

  const apps = catalog?.apps ?? [];
  const homeBtn = ensureDockButton(dockEl, 'home', 'Home', [
    'M4 11.5 12 4l8 7.5',
    'M6 10.5V20h12v-9.5',
  ]);
  const projectsBtn = ensureDockButton(dockEl, 'projects', 'Projects', [
    'M4 7h6l2 2h8v10H4Z',
  ]);
  const switcherBtn = ensureDockButton(dockEl, 'project-switcher', 'Project switcher', [
    'M5 7h14',
    'M5 12h14',
    'M5 17h10',
  ]);
  const agentBtn = ensureDockButton(dockEl, 'agent', 'Agent', [
    'M12 4v3',
    'M8 8h8v10H8Z',
    'M10 21h4',
  ]);
  const appsBtn = dockEl.querySelector('[data-dock-action="apps"]');
  const filesBtn = dockEl.querySelector('[data-dock-action="files"]');
  const storeBtn = dockEl.querySelector('[data-dock-action="store"]');
  const settingsBtn = dockEl.querySelector('[data-dock-action="settings"]');
  if (appsBtn) appsBtn.setAttribute('aria-label', 'Apps');
  if (filesBtn) filesBtn.setAttribute('aria-label', 'Files');
  const searchBtn = dockEl.querySelector('[data-dock-action="search"]');
  const shellAnchor = searchBtn || appsBtn || dockEl.firstChild;
  for (const btn of [homeBtn, projectsBtn, switcherBtn, agentBtn]) {
    if (btn.parentNode !== dockEl) dockEl.insertBefore(btn, shellAnchor);
  }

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

  const pager = document.createElement('div');
  pager.className = 'dock-desktops';
  pager.setAttribute('role', 'group');
  pager.setAttribute('aria-label', 'Desktops');
  const desktopBtns = wm?.goToDesktop ? Array.from({ length: DESKTOP_COUNT }, (_, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = String(i + 1);
    btn.addEventListener('click', () => { closeMenu(); onGoToDesktop?.(i + 1); });
    return btn;
  }) : [];
  pager.append(...desktopBtns);
  if (desktopBtns.length) dockEl.append(pager);

  function renderDesktops(openWindows) {
    desktopBtns.forEach((btn, i) => {
      const count = openWindows.filter((win) => win.desktop === i + 1).length;
      const words = `Desktop ${i + 1}${count ? `, ${count} window${count === 1 ? '' : 's'}` : ', empty'}`;
      btn.title = words;
      btn.setAttribute('aria-label', words);
      btn.setAttribute('aria-pressed', String(wm.getDesktop() === i + 1));
      btn.classList.toggle('has-windows', count > 0);
    });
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

    const openWin = wm?.getWindows?.().find((win) => win.id === item.slug);
    for (let n = 1; openWin && desktopBtns.length && n <= DESKTOP_COUNT; n++) {
      if (n === openWin.desktop) continue;
      const moveBtn = document.createElement('button');
      moveBtn.type = 'button';
      moveBtn.className = 'os-context-item';
      moveBtn.setAttribute('role', 'menuitem');
      moveBtn.textContent = `Move to desktop ${n}`;
      moveBtn.addEventListener('click', () => {
        closeMenu();
        onMoveToDesktop?.(item.slug, n);
      });
      menu.append(moveBtn);
    }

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
      const vertical = getComputedStyle(dockEl).flexDirection === 'column';
      const axis = vertical ? 'clientY' : 'clientX';
      const start = event[axis];
      const centers = pinnedItems.map(p => {
        const box = itemElements.get(p.slug).getBoundingClientRect();
        return vertical ? box.top + box.height / 2 : box.left + box.width / 2;
      });
      let dragging = false;
      let dropIndex = pinnedItems.findIndex((p) => p.slug === item.slug);

      btn.setPointerCapture(event.pointerId);

      const onMove = (moveEvent) => {
        const delta = Math.round(moveEvent[axis] - start);
        if (!dragging && Math.abs(delta) < REORDER_THRESHOLD) return;
        dragging = true;
        btn.classList.add('is-reordering');
        btn.style.transform = vertical ? `translateY(${delta}px) scale(1.04)` : `translateX(${delta}px) scale(1.04)`;
        const distance = i => Math.abs(centers[i] - moveEvent[axis]);
        dropIndex = centers.reduce((best, _, index) => distance(index) < distance(best) ? index : best, 0);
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
    renderDesktops(openWindows);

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

  const onHomeClick = () => {
    closeMenu();
    if (typeof onToggleHome === 'function') onToggleHome();
  };
  const onProjectsClick = () => {
    closeMenu();
    if (typeof onToggleProjects === 'function') onToggleProjects();
  };
  const onSwitcherClick = () => {
    closeMenu();
    if (typeof onToggleSwitcher === 'function') onToggleSwitcher();
  };
  const onAgentClick = () => {
    closeMenu();
    if (typeof onToggleAgent === 'function') onToggleAgent();
  };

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

  homeBtn?.addEventListener('click', onHomeClick);
  projectsBtn?.addEventListener('click', onProjectsClick);
  switcherBtn?.addEventListener('click', onSwitcherClick);
  agentBtn?.addEventListener('click', onAgentClick);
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
      if (id === 'home') return homeBtn || dockEl;
      if (id === 'projects') return projectsBtn || dockEl;
      if (id === 'agent') return agentBtn || dockEl;
      return itemElements.get(id) || appsBtn || dockEl;
    },
    setShellPane(paneId) {
      const map = [
        [homeBtn, 'home'],
        [projectsBtn, 'project'],
        [agentBtn, 'agent'],
        [filesBtn, 'files'],
        [storeBtn, 'library'],
      ];
      for (const [btn, id] of map) {
        if (!btn) continue;
        const on = paneId === id;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-current', on ? 'page' : 'false');
      }
    },
    destroy() {
      closeMenu();
      homeBtn?.removeEventListener('click', onHomeClick);
      projectsBtn?.removeEventListener('click', onProjectsClick);
      switcherBtn?.removeEventListener('click', onSwitcherClick);
      agentBtn?.removeEventListener('click', onAgentClick);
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
