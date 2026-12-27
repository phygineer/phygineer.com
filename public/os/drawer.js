/*
 * The app launcher: the desktop's own apps and those added from the Store, on one screen over the desktop, with search, and the folders
 * people make for the apps on their desktop.
 * Pure sorting/search helpers do not touch DOM or IndexedDB at import time.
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
import { applySubscribe } from './store.js';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

/**
 * Return a new array of apps sorted alphabetically by title (case-insensitive),
 * breaking ties by slug.
 */
export function sortAppsAlphabetically(apps) {
  const safeApps = Array.isArray(apps) ? [...apps] : [];
  safeApps.sort((a, b) => {
    const titleA = cleanText(a?.title || a?.slug);
    const titleB = cleanText(b?.title || b?.slug);
    const cmp = titleA.localeCompare(titleB, undefined, { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return cleanText(a?.slug).localeCompare(cleanText(b?.slug));
  });
  return safeApps;
}

/**
 * Search apps by matching all whitespace-separated query terms across
 * title, summary, category slug, and category name (case-insensitive).
 */
export function searchApps(apps, query = '') {
  const safeApps = Array.isArray(apps) ? apps : [];
  const terms = cleanText(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return safeApps.slice();

  return safeApps.filter((app) => {
    if (!app) return false;
    const haystack = [app.title, iconLabel(app), app.summary, app.category, app.categoryName]
      .filter((part) => typeof part === 'string')
      .join(' ')
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/**
 * Compute the full drawer view model from OS state, catalog apps, and query.
 * Subscribed apps are always sorted alphabetically; user folders are sorted
 * by folder name with their apps sorted alphabetically inside.
 */
export function getDrawerView(state, catalogApps = [], query = '') {
  const subscribed = new Set(Array.isArray(state?.subscribed) ? state.subscribed : []);
  const pinned = new Set(Array.isArray(state?.pinned) ? state.pinned : []);
  const rawFolders = state?.folders && typeof state.folders === 'object' ? state.folders : {};
  const trimmedQuery = cleanText(query);
  const terms = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);

  const subscribedApps = (Array.isArray(catalogApps) ? catalogApps : []).filter(
    (app) => app && app.slug && subscribed.has(app.slug),
  );
  const appsBySlug = new Map(subscribedApps.map((app) => [app.slug, app]));

  const sortedAll = sortAppsAlphabetically(subscribedApps);
  const matchedApps = searchApps(sortedAll, trimmedQuery).map((app) => ({
    ...app,
    pinned: pinned.has(app.slug),
  }));

  const folders = [];
  for (const folderId of Object.keys(rawFolders)) {
    if (!isSafeKey(folderId)) continue;
    const folder = rawFolders[folderId];
    if (!folder || typeof folder !== 'object') continue;

    const folderName = cleanText(folder.name) || folderId;
    const memberApps = sortAppsAlphabetically(
      (Array.isArray(folder.apps) ? folder.apps : [])
        .filter((slug) => appsBySlug.has(slug))
        .map((slug) => appsBySlug.get(slug)),
    );

    if (terms.length === 0) {
      folders.push({
        id: folderId,
        name: folderName,
        apps: memberApps,
      });
      continue;
    }

    const nameMatches = terms.every((term) => folderName.toLowerCase().includes(term));
    const matchingMembers = searchApps(memberApps, trimmedQuery);
    if (nameMatches || matchingMembers.length > 0) {
      folders.push({
        id: folderId,
        name: folderName,
        apps: nameMatches ? memberApps : matchingMembers,
      });
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  return {
    query: trimmedQuery,
    apps: matchedApps,
    folders,
    totalSubscribed: subscribedApps.length,
    matchCount: matchedApps.length,
  };
}

/** The apps the person has, by category in the catalog's order: [{ id, title, apps }]. Empty groups are left out. */
export function groupApps(catalog, query = '', subscribed = []) {
  const mine = new Set(subscribed);
  const apps = searchApps(sortAppsAlphabetically(catalog?.apps).filter((app) => mine.has(app.slug)), query);
  const groups = new Map((catalog?.categories ?? []).map((category) => [category.slug, { id: category.slug, title: category.name, apps: [] }]));
  for (const app of apps) {
    if (!groups.has(app.category)) groups.set(app.category, { id: app.category, title: app.categoryName || app.category || 'More', apps: [] });
    groups.get(app.category).apps.push(app);
  }
  return [...groups.values()].filter((group) => group.apps.length);
}

/* -------------------------------------------------------------------------- */
/*                                Launcher DOM                                */
/* -------------------------------------------------------------------------- */

const createIconNode = createSharedIconNode;

function el(tag, className, props = {}, ...children) {
  const node = document.createElement(tag);
  node.className = className;
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('aria-') || key === 'role') node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children);
  return node;
}

/**
 * systemApps   [{ slug, title, icon, keywords, open }]: the desktop's own apps, shown first
 * openStore    (slug) => shows the Store, at that app when one is named
 */
export function createDrawer({
  root,
  state,
  catalog,
  systemApps = [],
  openApp = null,
  openStore = null,
  onOpenChange = null,
  getWorkArea = null,
} = {}) {
  const host = root || document.getElementById('desktop') || document.body;

  let isOpen = false;
  let searchQuery = '';
  let menu = null;
  let returnTo = null;
  const expandedFolders = new Set();

  const searchInput = el('input', 'os-search-input', { type: 'search', placeholder: 'Search apps', 'aria-label': 'Search apps' });
  const searchWrap = el('div', 'os-search-field os-drawer-search', {}, searchInput);
  const closeBtn = el('button', 'os-drawer-close', { type: 'button', textContent: '×', 'aria-label': 'Close Apps' });
  const header = el('div', 'os-drawer-header', {}, searchWrap, closeBtn);
  const body = el('div', 'os-drawer-body');
  const statusLine = el('div', 'os-sr-only', { role: 'status', 'aria-live': 'polite' });
  const panel = el('section', 'os-drawer', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Apps' }, header, body, statusLine);
  const overlay = el('div', 'os-drawer-overlay', { hidden: true }, panel);
  host.append(overlay);

  function announce(message) {
    statusLine.textContent = '';
    requestAnimationFrame(() => {
      statusLine.textContent = message;
    });
  }

  /** Keep clear of the dock, on whichever side it is. */
  function fit() {
    const area = getWorkArea?.();
    if (!area) return;
    overlay.style.padding = `${area.y}px ${Math.max(0, innerWidth - area.x - area.width)}px ${Math.max(0, innerHeight - area.y - area.height)}px ${area.x}px`;
  }

  function setOpen(nextOpen) {
    if (isOpen === nextOpen) return;
    isOpen = nextOpen;
    closeMenu();
    overlay.hidden = !isOpen;
    onOpenChange?.(isOpen);
    if (isOpen) {
      returnTo = document.activeElement;
      searchQuery = searchInput.value = '';
      fit();
      render();
      body.scrollTop = 0;
      searchInput.focus();
      requestAnimationFrame(() => overlay.classList.toggle('is-open', isOpen));
    } else {
      overlay.classList.remove('is-open');
      if (panel.contains(document.activeElement)) returnTo?.focus?.();
    }
  }

  function openAndCloseDrawer(slug) {
    setOpen(false);
    openApp?.(slug);
  }

  /* A tile's menu: right-click, long press or the menu key */
  function closeMenu() {
    menu?.remove();
    menu = null;
  }
  function openMenu(app, at) {
    closeMenu();
    const { pinned } = state.get();
    const item = (label, change) => {
      const btn = el('button', 'os-context-item', { type: 'button', role: 'menuitem', textContent: label });
      btn.addEventListener('click', () => {
        closeMenu();
        if (change) void state.update(change).then(() => announce(`${label}: ${app.title}`));
        else openAndCloseDrawer(app.slug);
      });
      return btn;
    };
    menu = el('div', 'os-context-menu', { role: 'menu', 'aria-label': `${app.title} actions` },
      item('Open'),
      item(pinned.includes(app.slug) ? 'Unpin from dock' : 'Pin to dock', (draft) => togglePin(applySubscribe(draft, app.slug), app.slug)));
    overlay.append(menu);
    const box = menu.getBoundingClientRect();
    Object.assign(menu.style, {
      position: 'fixed', bottom: 'auto', transform: 'none',
      left: `${Math.max(8, Math.min(at.x, innerWidth - box.width - 8))}px`,
      top: `${Math.max(8, Math.min(at.y, innerHeight - box.height - 8))}px`,
    });
    menu.querySelector('button').focus();
  }

  function appTile(app) {
    const label = iconLabel(app);
    const btn = el('button', 'os-drawer-app', { type: 'button', title: app.summary || app.title, 'aria-label': app.label ?? (app.open ? app.title : `Open ${app.title}`) },
      createTile(app, 'os-drawer-tile'), el('span', 'os-drawer-app-label', { textContent: label }));
    btn.dataset.slug = app.slug;
    btn.addEventListener('click', () => {
      if (!app.open) return openAndCloseDrawer(app.slug);
      setOpen(false);
      return app.open();
    });
    if (!app.open) {
      btn.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        const box = btn.getBoundingClientRect();
        openMenu(app, event.clientX ? { x: event.clientX, y: event.clientY } : { x: box.left + 20, y: box.top + 40 });
      });
    }
    return btn;
  }

  function appSection(title, apps) {
    return el('section', 'os-drawer-section', { 'aria-label': title },
      el('h3', 'os-drawer-title', { textContent: title }),
      el('div', 'os-drawer-grid', {}, ...apps.map(appTile)));
  }

  function renderFoldersSection(view) {
    const section = document.createElement('div');
    section.className = 'os-drawer-section';

    const head = document.createElement('div');
    head.className = 'os-drawer-section-head';

    const title = document.createElement('h3');
    title.textContent = 'Folders';

    const createForm = document.createElement('form');
    createForm.className = 'os-drawer-folder-form';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'os-input-sm';
    nameInput.placeholder = 'New folder name';
    nameInput.setAttribute('aria-label', 'New folder name');

    const createBtn = document.createElement('button');
    createBtn.type = 'submit';
    createBtn.className = 'os-btn os-btn-sm os-btn-soft';
    createBtn.textContent = 'Create';

    createForm.append(nameInput, createBtn);
    createForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const folderName = cleanText(nameInput.value);
      if (!folderName) return;
      nameInput.value = '';
      void state.update((draft) => {
        const next = createUserFolder(draft, folderName);
        for (const id of Object.keys(next.folders)) {
          if (!Object.hasOwn(draft.folders, id)) expandedFolders.add(id);
        }
        return next;
      });
      announce(`Created folder ${folderName}`);
    });

    head.append(title, createForm);
    section.append(head);

    if (view.folders.length === 0) {
      if (view.query) return null;
      const hint = document.createElement('p');
      hint.className = 'os-drawer-hint';
      hint.textContent = 'Folders keep apps together on your desktop. You can also drop one icon onto another.';
      section.append(hint);
      return section;
    }

    const list = document.createElement('div');
    list.className = 'os-drawer-folders';

    for (const folder of view.folders) {
      const expanded = expandedFolders.has(folder.id) || Boolean(view.query);
      const card = document.createElement('div');
      card.className = 'os-drawer-folder-card';
      card.dataset.folderId = folder.id;

      const row = document.createElement('div');
      row.className = 'os-drawer-folder-row';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'os-drawer-folder-toggle';
      toggleBtn.setAttribute('aria-expanded', String(expanded));

      const nameSpan = document.createElement('span');
      nameSpan.className = 'os-drawer-folder-name';
      nameSpan.textContent = folder.name;

      const countSpan = document.createElement('span');
      countSpan.className = 'os-drawer-folder-count';
      countSpan.textContent = `${folder.apps.length}`;

      toggleBtn.append(nameSpan, countSpan);
      toggleBtn.addEventListener('click', () => {
        if (expandedFolders.has(folder.id)) expandedFolders.delete(folder.id);
        else expandedFolders.add(folder.id);
        render();
      });

      const ungroupBtn = document.createElement('button');
      ungroupBtn.type = 'button';
      ungroupBtn.className = 'os-btn os-btn-sm os-btn-ghost';
      ungroupBtn.textContent = 'Split';
      ungroupBtn.setAttribute('aria-label', `Split ${folder.name} folder`);
      ungroupBtn.addEventListener('click', () => {
        const area = typeof getWorkArea === 'function' ? getWorkArea() : null;
        expandedFolders.delete(folder.id);
        void state.update((draft) => splitFolder(draft, folder.id, { workArea: area }));
        announce(`Split folder ${folder.name}`);
      });

      row.append(toggleBtn, ungroupBtn);
      card.append(row);

      if (expanded) {
        const renameRow = document.createElement('div');
        renameRow.className = 'os-drawer-folder-tools';

        const renameInput = document.createElement('input');
        renameInput.type = 'text';
        renameInput.className = 'os-input-sm';
        renameInput.value = folder.name;
        renameInput.setAttribute('aria-label', `Rename ${folder.name}`);
        renameInput.addEventListener('change', () => {
          const nextName = cleanText(renameInput.value);
          if (nextName && nextName !== folder.name) {
            void state.update((draft) => renameFolder(draft, folder.id, nextName));
          } else {
            renameInput.value = folder.name;
          }
        });

        renameRow.append(renameInput);

        const unfolderedApps = view.apps.filter(
          (app) => !folder.apps.some((member) => member.slug === app.slug),
        );
        if (unfolderedApps.length > 0 && !view.query) {
          const addSelect = document.createElement('select');
          addSelect.className = 'os-input-sm';
          addSelect.setAttribute('aria-label', `Add app to ${folder.name}`);

          const placeholder = document.createElement('option');
          placeholder.value = '';
          placeholder.textContent = 'Add app…';
          addSelect.append(placeholder);

          for (const app of unfolderedApps) {
            const opt = document.createElement('option');
            opt.value = app.slug;
            opt.textContent = app.title;
            addSelect.append(opt);
          }

          addSelect.addEventListener('change', () => {
            if (!addSelect.value) return;
            const slug = addSelect.value;
            void state.update((draft) => addAppToFolder(draft, folder.id, slug));
          });

          renameRow.append(addSelect);
        }

        card.append(renameRow);

        const members = document.createElement('div');
        members.className = 'os-drawer-folder-apps';
        if (folder.apps.length === 0) {
          const empty = document.createElement('span');
          empty.className = 'os-drawer-hint';
          empty.textContent = 'Empty folder';
          members.append(empty);
        } else {
          for (const app of folder.apps) {
            const chip = document.createElement('div');
            chip.className = 'os-drawer-chip';

            const openChipBtn = document.createElement('button');
            openChipBtn.type = 'button';
            openChipBtn.className = 'os-drawer-chip-open';
            openChipBtn.append(createIconNode(app.icon, 'os-drawer-chip-icon'));
            const lbl = document.createElement('span');
            lbl.textContent = iconLabel(app);
            openChipBtn.append(lbl);
            openChipBtn.addEventListener('click', () => openAndCloseDrawer(app.slug));

            const outBtn = document.createElement('button');
            outBtn.type = 'button';
            outBtn.className = 'os-drawer-chip-remove';
            outBtn.textContent = '×';
            outBtn.setAttribute('aria-label', `Remove ${app.title} from ${folder.name}`);
            outBtn.addEventListener('click', () => {
              void state.update((draft) =>
                removeAppFromFolder(draft, folder.id, app.slug, { dissolveSingle: false }),
              );
            });

            chip.append(openChipBtn, outBtn);
            members.append(chip);
          }
        }
        card.append(members);
      }

      list.append(card);
    }

    section.append(list);
    return section;
  }

  /** Nothing was added from the Store yet. */
  function renderEmpty() {
    const btn = el('button', 'os-btn os-btn-primary', { type: 'button', textContent: 'Open the Store' });
    btn.addEventListener('click', () => { setOpen(false); openStore?.(); });
    return el('section', 'os-drawer-section os-drawer-empty', { 'aria-label': 'Your apps' },
      el('p', 'os-drawer-hint', { textContent: 'Apps and games you add from the Store appear here.' }), btn);
  }

  function render() {
    closeMenu();
    const slug = document.activeElement?.closest?.('.os-drawer-app')?.dataset.slug;
    const view = getDrawerView(state?.get?.() ?? {}, catalog?.apps, searchQuery);
    const system = searchApps(systemApps.map((app) => ({ ...app, summary: app.keywords })), searchQuery).map((app) => ({ ...app, summary: '' }));
    const subscribed = state?.get?.()?.subscribed ?? [];
    const groups = groupApps(catalog, searchQuery, subscribed);
    // Searching also finds what is not added yet. That opens the Store, not the app.
    const inStore = searchQuery.trim() && openStore ? searchApps(sortAppsAlphabetically(catalog?.apps), searchQuery).filter((app) => !subscribed.includes(app.slug))
      .map((app) => ({ ...app, label: `See ${app.title} in the Store`, open: () => openStore(app.slug) })) : [];
    const folderSection = view.totalSubscribed ? renderFoldersSection(view) : null;
    body.replaceChildren(
      ...(system.length ? [appSection('Phygineer', system)] : []),
      ...groups.map((group) => appSection(group.title, group.apps)),
      ...(!searchQuery.trim() && !groups.length ? [renderEmpty()] : []),
      ...(inStore.length ? [appSection('In the Store', inStore)] : []),
      ...(system.length || groups.length || inStore.length ? [] : [el('p', 'os-drawer-none', { textContent: `No app matches “${searchQuery.trim()}”.` })]),
      ...(folderSection ? [folderSection] : []),
    );
    if (slug) [...body.querySelectorAll('.os-drawer-app')].find((node) => node.dataset.slug === slug)?.focus();
  }

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    render();
    body.scrollTop = 0;
  });

  /** Arrow keys go from tile to tile; Enter in the search opens the first match. */
  panel.addEventListener('keydown', (event) => {
    const tiles = [...body.querySelectorAll('.os-drawer-app')];
    const at = tiles.indexOf(document.activeElement);
    if (at < 0) {
      if (event.target !== searchInput || !tiles.length) return;
      if (event.key === 'Enter') tiles[0].click();
      else if (event.key === 'ArrowDown') tiles[0].focus();
      else return;
      event.preventDefault();
      return;
    }
    const from = tiles[at].getBoundingClientRect();
    let next = null;
    if (event.key === 'ArrowRight') next = tiles[at + 1];
    else if (event.key === 'ArrowLeft') next = tiles[at - 1];
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const down = event.key === 'ArrowDown';
      const rows = tiles.map((node) => ({ node, box: node.getBoundingClientRect() })).filter(({ box }) => (down ? box.top > from.top + 4 : box.top < from.top - 4));
      const top = rows.length ? (down ? Math.min : Math.max)(...rows.map(({ box }) => box.top)) : null;
      next = rows.filter(({ box }) => Math.abs(box.top - top) < 4).sort((a, b) => Math.abs(a.box.left - from.left) - Math.abs(b.box.left - from.left))[0]?.node ?? (down ? null : searchInput);
    } else return;
    event.preventDefault();
    next?.focus();
  });

  closeBtn.addEventListener('click', () => setOpen(false));
  overlay.addEventListener('pointerdown', (event) => {
    if (menu && !menu.contains(event.target)) closeMenu();
  });
  // Empty space between the tiles is the desktop: a click there goes back to it.
  overlay.addEventListener('click', (event) => {
    if (event.target.matches('.os-drawer-overlay, .os-drawer, .os-drawer-header, .os-drawer-body, .os-drawer-section, .os-drawer-grid')) setOpen(false);
  });

  const onDocKeyDown = (event) => {
    if (event.key !== 'Escape' || !isOpen) return;
    event.preventDefault();
    if (menu) closeMenu();
    else setOpen(false);
  };
  // An app that finishes loading behind the launcher may take the focus, and what is typed with it.
  const keepFocus = () => setTimeout(() => {
    if (isOpen && document.activeElement?.tagName === 'IFRAME') searchInput.focus();
  });
  window.addEventListener('blur', keepFocus);
  const onResize = () => { if (isOpen) fit(); };
  document.addEventListener('keydown', onDocKeyDown);
  window.addEventListener('resize', onResize);

  const unsubscribeState = state?.subscribe?.(() => {
    if (isOpen) render();
  });

  return {
    element: overlay,
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!isOpen),
    isOpen: () => isOpen,
    render,
    destroy() {
      document.removeEventListener('keydown', onDocKeyDown);
      window.removeEventListener('blur', keepFocus);
      window.removeEventListener('resize', onResize);
      unsubscribeState?.();
      overlay.remove();
    },
  };
}
