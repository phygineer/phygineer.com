import { openStorage, requestPersistence } from './storage.js';
import { migrateLegacy } from './migrate.js';
import { fetchCatalog } from './catalog.js';
import { createState, initState } from './state.js';
import { createWindowManager } from './wm.js';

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
  note.textContent = `Opening ${requestedSlug}… (coming soon)`;
  document.body.append(note);
}

async function boot() {
  let state = createState();
  const catalogPromise = fetchCatalog().catch(() => null);

  try {
    const store = await openStorage();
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

  if (note && requestedSlug && catalog) {
    const found = catalog.apps.some((app) => app.slug === requestedSlug);
    if (!found) {
      note.textContent = `App not found: ${requestedSlug}`;
    }
  }

  return { state, catalog, wm };
}

boot();
