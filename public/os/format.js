/*
 * Empty this browser of everything Phygineer keeps in it, on a page of its own: no part of the desktop
 * runs here, so nothing can be saved again while it is being deleted.
 *
 * Only Settings can start it: it leaves a mark in this tab first. A link to this page does nothing.
 */
import { DB_NAME } from './keys.js';

export const FORMAT_MARK = 'phygineer:format';
export const FORMAT_CHANNEL = 'phygineer-format';
export const FORMAT_PAGE = '/os/format.html';

/** Leave the desktop, in every tab, and delete everything. Called by Settings after the person confirmed. */
export function startFormat() {
  sessionStorage.setItem(FORMAT_MARK, '1');
  new BroadcastChannel(FORMAT_CHANNEL).postMessage('format');
  location.replace(FORMAT_PAGE);
}

/** Other tabs step aside, or they would keep the data open and save it again. */
export function leaveOnFormat() {
  const channel = new BroadcastChannel(FORMAT_CHANNEL);
  channel.onmessage = ({ data }) => { if (data === 'format') location.replace(FORMAT_PAGE); };
}

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    const timer = setTimeout(() => reject(new Error('Another Phygineer tab is still open. Close it, then try again.')), 10_000);
    request.onsuccess = () => { clearTimeout(timer); resolve(); };
    request.onerror = () => { clearTimeout(timer); reject(request.error); };
    // While blocked, the request waits for other tabs to close and then succeeds by itself.
  });
}

const STEPS = [
  ['files and settings', async () => {
    const names = new Set([DB_NAME, ...((await indexedDB.databases?.()) ?? []).map(({ name }) => name)]);
    for (const name of names) if (name) await deleteDatabase(name);
  }],
  ['large files', async () => {
    const root = await navigator.storage?.getDirectory?.().catch(() => null);
    if (!root) return;
    const names = [];
    for await (const name of root.keys()) names.push(name);
    for (const name of names) await root.removeEntry(name, { recursive: true });
  }],
  ['the offline copy', async () => {
    for (const registration of await navigator.serviceWorker?.getRegistrations() ?? []) await registration.unregister();
    if (globalThis.caches) for (const name of await caches.keys()) await caches.delete(name);
  }],
  ['saved values', () => {
    localStorage.clear();
    for (const cookie of document.cookie.split(';')) {
      const name = cookie.split('=')[0].trim();
      if (name) document.cookie = `${name}=; Max-Age=0; path=/`;
    }
  }],
  // Asks the browser to drop its own cache of this site too. Offline, or in Safari, that part is left out.
  ['the browser cache', () => fetch('/rest/clear-browser-cache', { method: 'POST', headers: { 'x-phygineer-format': '1' } }).catch(() => {})],
];

async function run() {
  const at = (id) => document.getElementById(id);
  const show = (title, text, link) => {
    at('title').textContent = title;
    at('text').textContent = text;
    at('next').hidden = !link;
    if (link) at('next').textContent = link;
  };
  if (sessionStorage.getItem(FORMAT_MARK) !== '1') {
    show('Nothing was deleted here', 'If you started formatting in another tab, wait until it is finished there. To format, open Settings, then Backup.', 'Open Phygineer');
    return;
  }
  const bar = at('bar');
  bar.max = STEPS.length;
  bar.hidden = false;
  const failed = [];
  for (const [i, [name, work]] of STEPS.entries()) {
    show('Formatting…', `Deleting ${name}. Keep this page open.`);
    try { await work(); } catch (err) { failed.push(`${name} (${err?.message || 'the browser refused'})`); }
    bar.value = i + 1;
  }
  bar.hidden = true;
  if (failed.length) {
    show('Not everything could be deleted', `Still there: ${failed.join(', ')}. Close other Phygineer tabs and reload this page to try again.`, 'Open Phygineer');
    return;
  }
  sessionStorage.clear();
  show('Phygineer is empty', 'Everything it kept in this browser is deleted. You can start fresh.', 'Start fresh');
}

if (globalThis.location?.pathname === FORMAT_PAGE) void run();
