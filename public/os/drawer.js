/*
 * App drawer for Phygineer Web OS.
 * Lists every subscribed app in alphabetical order with a search bar covering
 * titles, summaries, and categories, plus folders users create and manage.
 * Pure sorting/search helpers do not touch DOM or IndexedDB at import time.
 */
import { getIconSvg, iconLabel } from './catalog.js';
import {
  addAppToFolder,
  createUserFolder,
  removeAppFromFolder,
  renameFolder,
  splitFolder,
} from './desktop.js';
import { togglePin } from './dock.js';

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

/* -------------------------------------------------------------------------- */
/*                                 Drawer DOM                                 */
/* -------------------------------------------------------------------------- */

function createIconNode(iconName, className = 'os-drawer-app-icon') {
  const wrap = document.createElement('span');
  wrap.className = className;
  wrap.setAttribute('aria-hidden', 'true');
  const svgMarkup = getIconSvg(iconName);
  const parsed = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
  const svg = parsed.documentElement;
  if (svg && svg.nodeName.toLowerCase() === 'svg') {
    wrap.append(document.importNode(svg, true));
  }
  return wrap;
}

function createSearchIcon() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS(NS, 'circle');
  circle.setAttribute('cx', '11');
  circle.setAttribute('cy', '11');
  circle.setAttribute('r', '6.5');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', 'M16 16l4 4');
  svg.append(circle, path);
  return svg;
}

/**
 * Create the App Drawer overlay panel.
 */
export function createDrawer({
  root,
  state,
  catalog,
  openApp = null,
  onOpenStore = null,
  onOpenChange = null,
  getWorkArea = null,
} = {}) {
  const host = root || document.getElementById('desktop') || document.body;
  const catalogApps = catalog?.apps ?? [];

  let isOpen = false;
  let searchQuery = '';
  const expandedFolders = new Set();

  const overlay = document.createElement('div');
  overlay.className = 'os-drawer-overlay';
  overlay.hidden = true;
  overlay.setAttribute('aria-hidden', 'true');

  const panel = document.createElement('section');
  panel.className = 'os-drawer';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Apps drawer');

  const header = document.createElement('div');
  header.className = 'os-drawer-header';

  const searchWrap = document.createElement('div');
  searchWrap.className = 'os-search-field os-drawer-search';
  searchWrap.append(createSearchIcon());

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'os-search-input';
  searchInput.placeholder = 'Search your apps by title, summary, or category';
  searchInput.setAttribute('aria-label', 'Search apps');
  searchWrap.append(searchInput);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'os-drawer-close';
  closeBtn.setAttribute('aria-label', 'Close Apps drawer');
  closeBtn.textContent = '×';

  header.append(searchWrap, closeBtn);

  const body = document.createElement('div');
  body.className = 'os-drawer-body';

  const statusLine = document.createElement('div');
  statusLine.className = 'os-sr-only';
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('aria-live', 'polite');

  panel.append(header, body, statusLine);
  overlay.append(panel);
  host.append(overlay);

  function announce(message) {
    statusLine.textContent = '';
    requestAnimationFrame(() => {
      statusLine.textContent = message;
    });
  }

  function setOpen(nextOpen) {
    if (isOpen === nextOpen) return;
    isOpen = nextOpen;
    overlay.hidden = !isOpen;
    overlay.setAttribute('aria-hidden', String(!isOpen));
    overlay.classList.toggle('is-open', isOpen);
    if (typeof onOpenChange === 'function') onOpenChange(isOpen);

    if (isOpen) {
      render();
      requestAnimationFrame(() => {
        searchInput.focus();
      });
    }
  }

  function toggle() {
    setOpen(!isOpen);
  }

  function openAndCloseDrawer(slug) {
    setOpen(false);
    if (typeof openApp === 'function') openApp(slug);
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
      const hint = document.createElement('p');
      hint.className = 'os-drawer-hint';
      hint.textContent = view.query
        ? 'No folders match your search.'
        : 'Create a folder above, or drop one desktop icon onto another.';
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

  function renderAppsSection(view) {
    const section = document.createElement('div');
    section.className = 'os-drawer-section';

    const head = document.createElement('div');
    head.className = 'os-drawer-section-head';

    const title = document.createElement('h3');
    title.textContent = view.query
      ? `Matches (${view.matchCount})`
      : `All apps (${view.totalSubscribed})`;
    head.append(title);
    section.append(head);

    if (view.totalSubscribed === 0) {
      const empty = document.createElement('div');
      empty.className = 'os-empty-state os-drawer-empty';

      const msg = document.createElement('p');
      msg.textContent = 'No apps installed yet. Browse the Store to subscribe to experiments and tools.';

      const storeBtn = document.createElement('button');
      storeBtn.type = 'button';
      storeBtn.className = 'os-btn os-btn-primary';
      storeBtn.textContent = 'Open Store';
      storeBtn.addEventListener('click', () => {
        setOpen(false);
        if (typeof onOpenStore === 'function') onOpenStore();
      });

      empty.append(msg, storeBtn);
      section.append(empty);
      return section;
    }

    if (view.apps.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'os-empty-state';
      empty.textContent = `No subscribed apps match "${view.query}".`;
      section.append(empty);
      return section;
    }

    const grid = document.createElement('div');
    grid.className = 'os-drawer-grid';

    for (const app of view.apps) {
      const tile = document.createElement('div');
      tile.className = 'os-drawer-app';
      tile.dataset.slug = app.slug;

      const launchBtn = document.createElement('button');
      launchBtn.type = 'button';
      launchBtn.className = 'os-drawer-app-btn';
      launchBtn.setAttribute('aria-label', `Open ${app.title}`);

      launchBtn.append(createIconNode(app.icon, 'os-drawer-app-icon'));

      const label = document.createElement('span');
      label.className = 'os-drawer-app-label';
      label.textContent = iconLabel(app);

      const cat = document.createElement('span');
      cat.className = 'os-drawer-app-cat';
      cat.textContent = app.categoryName || app.category;

      launchBtn.append(label, cat);
      launchBtn.addEventListener('click', () => openAndCloseDrawer(app.slug));

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'os-drawer-pin-btn';
      pinBtn.classList.toggle('is-pinned', app.pinned);
      pinBtn.setAttribute('aria-pressed', String(app.pinned));
      pinBtn.setAttribute(
        'aria-label',
        app.pinned ? `Unpin ${app.title} from dock` : `Pin ${app.title} to dock`,
      );
      pinBtn.title = app.pinned ? 'Unpin from dock' : 'Pin to dock';
      pinBtn.textContent = app.pinned ? 'Pinned' : 'Pin';
      pinBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        void state.update((draft) => togglePin(draft, app.slug, { requireSubscribed: true }));
      });

      tile.append(launchBtn, pinBtn);
      grid.append(tile);
    }

    section.append(grid);
    return section;
  }

  function render() {
    const view = getDrawerView(state?.get?.() ?? {}, catalogApps, searchQuery);
    body.replaceChildren(renderAppsSection(view), renderFoldersSection(view));
  }

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    render();
  });

  closeBtn.addEventListener('click', () => setOpen(false));

  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay) setOpen(false);
  });

  const onDocKeyDown = (event) => {
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      setOpen(false);
    }
  };

  document.addEventListener('keydown', onDocKeyDown);

  const unsubscribeState =
    state && typeof state.subscribe === 'function'
      ? state.subscribe(() => {
          if (isOpen) render();
        })
      : null;

  return {
    element: overlay,
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle,
    isOpen: () => isOpen,
    destroy() {
      document.removeEventListener('keydown', onDocKeyDown);
      if (typeof unsubscribeState === 'function') unsubscribeState();
      overlay.remove();
    },
  };
}
