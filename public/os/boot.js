import { openStorage, requestPersistence } from './storage.js';
import { migrateLegacy } from './migrate.js';
import { fetchCatalog } from './catalog.js';
import { createState, initState } from './state.js';
import { createWindowManager } from './wm.js';
import { openAppWindow } from './app-frame.js';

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

  const catalog = await catalogPromise;

  const wm = createWindowManager({
    root: document.getElementById('desktop'),
    state,
    dockEl: document.querySelector('.os-dock'),
  });

  const openApp = (slug) => {
    const app = catalog?.apps.find((item) => item.slug === slug);
    if (!app) return null;
    return openAppWindow({ wm, app, store });
  };

  if (requestedSlug && catalog) {
    const handle = openApp(requestedSlug);
    if (handle) {
      note?.remove();
      note = null;
    } else if (note) {
      note.textContent = `App not found: ${requestedSlug}`;
    }
  }

  return { state, catalog, wm, store, openApp };
}

boot();
