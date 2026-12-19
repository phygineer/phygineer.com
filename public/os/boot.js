import { openStorage, requestPersistence } from './storage.js';
import { migrateLegacy } from './migrate.js';

document.documentElement.dataset.ready = 'true';

const match = window.location.pathname.match(/^\/apps\/([^/]+)\/?$/);
if (match) {
  let slug = match[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    /* keep raw segment */
  }
  const note = document.createElement('div');
  note.className = 'os-note';
  note.setAttribute('role', 'status');
  note.setAttribute('aria-live', 'polite');
  note.textContent = `Opening ${slug}… (coming soon)`;
  document.body.append(note);
}

async function initStorage() {
  try {
    const store = await openStorage();
    const persistence = requestPersistence();
    await migrateLegacy({ localStorageLike: window.localStorage, store });
    await persistence;
  } catch {
    /* Storage failures must never stop the shell from showing. */
  }
}

initStorage();
