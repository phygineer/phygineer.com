import { openStorage, requestPersistence } from './storage.js';
import { migrateLegacy } from './migrate.js';
import { fetchCatalog } from './catalog.js';
import { createState, initState } from './state.js';
import { createWindowManager } from './wm.js';
import { openAppWindow } from './app-frame.js';
import { STORE_WINDOW_ID, openStoreWindow } from './store.js';
import { createDesktop } from './desktop.js';
import { createDock } from './dock.js';
import { createDrawer } from './drawer.js';

document.documentElement.dataset.ready = 'true';

const match = window.location.pathname.match(/^\/apps\/([^/]+)\/?$/);
let note = null;
let requestedSlug = null;

if (match) {
  requestedSlug = match[1];
  try {
    requestedSlug = decodeURIComponent(requestedSlug);
  } catch {
    /* keep raw segment */
  }
  note = document.createElement('div');
  note.className = 'os-note';
  note.setAttribute('role', 'status');
  note.setAttribute('aria-live', 'polite');
  note.textContent = `Opening ${requestedSlug}…`;
  document.body.append(note);
}

async function boot() {
  let store = null;
  let state = createState();
  const catalogPromise = fetchCatalog().catch(() => null);

  try {
    store = await openStorage();
    const persistence = requestPersistence();
    await migrateLegacy({ localStorageLike: window.localStorage, store });
    state = await initState(store);
    await persistence;
  } catch {
    /* Storage failures must never stop the shell from showing. */
  }

  const catalog = (await catalogPromise) ?? { categories: [], apps: [] };
  const desktopRoot = document.getElementById('desktop');
  const dockEl = document.querySelector('.os-dock');

  let dock = null;
  let drawer = null;

  const wm = createWindowManager({
    root: desktopRoot,
    state,
    dockEl,
    getDockTarget: (id) => dock?.getTargetElement(id) ?? null,
    onChange: () => dock?.render(),
  });

  const openApp = (slug) => {
    const app = catalog.apps.find((item) => item.slug === slug);
    if (!app) return null;
    drawer?.close();
    return openAppWindow({ wm, app, store });
  };

  const toggleStore = () => {
    drawer?.close();
    const existing = wm.getWindow(STORE_WINDOW_ID);
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      else if (wm.getFocusedId() === STORE_WINDOW_ID) existing.minimize();
      else existing.focus();
      return existing;
    }
    return openStoreWindow({
      wm,
      catalog,
      state,
      store,
      openApp,
      onUnsubscribe: (slug) => {
        const win = wm.getWindow(slug);
        if (win) win.close();
      },
    });
  };

  drawer = createDrawer({
    root: desktopRoot,
    state,
    catalog,
    openApp,
    onOpenStore: toggleStore,
    onOpenChange: (open) => dock?.setAppsExpanded(open),
    getWorkArea: () => wm.getWorkArea(),
  });

  const desktop = createDesktop({
    root: desktopRoot,
    state,
    catalog,
    openApp,
    getWorkArea: () => wm.getWorkArea(),
  });

  dock = createDock({
    el: dockEl,
    state,
    catalog,
    wm,
    openApp,
    onToggleApps: () => drawer.toggle(),
    onToggleStore: toggleStore,
  });

  if (requestedSlug && catalog.apps.length > 0) {
    const handle = openApp(requestedSlug);
    if (handle) {
      note?.remove();
      note = null;
    } else if (note) {
      note.textContent = `App not found: ${requestedSlug}`;
    }
  }

  return { state, catalog, wm, store, desktop, dock, drawer, openApp, toggleStore };
}

boot();
