/*
 * The open Phygineer tabs and the projects each one has. Chrome stops the background script when it is
 * idle, so this is kept in session storage, which is emptied when the browser closes. The names of the
 * last projects are also kept on this computer, to choose one while no desktop is open.
 */
import { cleanDesktop, resolveDestination } from './destination.js';

const OPEN = 'desktops', KNOWN = 'knownProjects', CHOICE = 'destination';
const KNOWN_DESKTOPS_MAX = 5;
export const sitePatterns = () => chrome.runtime.getManifest().content_scripts[0].matches;

let turn = Promise.resolve();
const inTurn = (work) => {
  const mine = turn.then(work);
  turn = mine.catch(() => {});
  return mine;
};
const read = async (area, key) => (await chrome.storage[area].get(key))[key];

export const registerDesktop = (tab, params, { projects }) => inTurn(async () => {
  if (tab?.id == null) return;
  const open = (await read('session', OPEN)) ?? {};
  const said = cleanDesktop(params);
  // `desktop.register` is all that older desktops send. From a new one it comes first and says less.
  open[tab.id] = projects ? said : { ...open[tab.id], desktopId: said.desktopId, label: said.label, projects: open[tab.id]?.projects ?? null, workspaceId: open[tab.id]?.workspaceId ?? null };
  await chrome.storage.session.set({ [OPEN]: open });
  if (!projects || !said.desktopId || tab.incognito) return;
  const { [said.desktopId]: _, ...others } = (await read('local', KNOWN)) ?? {};
  await chrome.storage.local.set({ [KNOWN]: Object.fromEntries([[said.desktopId, said.projects], ...Object.entries(others)].slice(0, KNOWN_DESKTOPS_MAX)) });
});

export const forgetDesktop = (tabId) => inTurn(async () => {
  const open = (await read('session', OPEN)) ?? {};
  if (!(tabId in open)) return;
  delete open[tabId];
  await chrome.storage.session.set({ [OPEN]: open });
});

/** Open desktops. `silent` counts Phygineer tabs that were there before the extension and need a reload. */
export async function openDesktops() {
  await turn;
  const [tabs, open] = await Promise.all([chrome.tabs.query({ url: sitePatterns() }), read('session', OPEN)]);
  const desktops = tabs.filter((tab) => open?.[tab.id]).map((tab) => ({ ...open[tab.id], tabId: tab.id, title: tab.title || 'Phygineer' }));
  return { desktops, silent: tabs.length - desktops.length };
}

export async function destinations() {
  const [{ desktops, silent }, known, remembered] = await Promise.all([openDesktops(), read('local', KNOWN), read('local', CHOICE)]);
  return { ...resolveDestination({ desktops, known: known ?? {}, remembered }), silent };
}

export const chooseDestination = (choice) => chrome.storage.local.set({ [CHOICE]: choice });

/** Tell one desktop that a clip is there. False when none could be reached: the clip waits. */
export async function announce(payload, { tabIds = [], desktopId = null } = {}) {
  const { desktops } = await openDesktops();
  const others = desktops.filter((desktop) => desktop.projects && (!desktopId || desktop.desktopId === desktopId)).map((desktop) => desktop.tabId);
  for (const tabId of new Set([...tabIds, ...others])) {
    try {
      await chrome.tabs.sendMessage(tabId, { phyExtEvent: true, event: 'clip.added', payload }, { frameId: 0 });
      return true;
    } catch { /* That tab is closing, or has to be reloaded. */ }
  }
  return false;
}
