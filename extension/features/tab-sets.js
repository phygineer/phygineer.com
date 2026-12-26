/* Tab sets: save the tabs of a window to a project, and open them again. Off until turned on in the popup. */
import { cleanTabs } from './clip.js';
import { sitePatterns } from './desktops.js';

const KEY = 'tabSets';
export const tabSetsOn = async () => (await chrome.storage.local.get(KEY))[KEY] === true && chrome.permissions.contains({ permissions: ['tabs'] });
export const setTabSets = (on) => chrome.storage.local.set({ [KEY]: on === true });

async function requireOn() {
  if (!await tabSetsOn()) throw new Error('Tab sets are off. Turn them on in the Phygineer extension popup, under Tabs.');
}

/** The web pages open in a window, without Phygineer itself. */
export async function windowTabs(windowId) {
  await requireOn();
  const site = sitePatterns().map((pattern) => new URL(pattern.replace('*', '')).origin);
  return cleanTabs((await chrome.tabs.query({ windowId })).filter((tab) => /^https?:/i.test(tab.url ?? '') && !site.includes(new URL(tab.url).origin)));
}

export async function restoreTabs(params) {
  await requireOn();
  const tabs = cleanTabs(params?.tabs);
  if (!tabs.length) throw new Error('This tab set has no web pages.');
  await chrome.windows.create({ url: tabs.map((tab) => tab.url) });
  return { v: 1, opened: tabs.length };
}
