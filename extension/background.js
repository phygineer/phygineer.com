/*
 * Answers the desktop at phygineer.com. Each feature is a file in features/ and a line in METHODS.
 * The desktop asks for the list first (`hello`), so it knows what an older copy cannot do.
 */
import { checkTarget } from './features/address.js';
import {
  ALLOWED_IMAGE_MIMES,
  CLIP_VERSION,
  MAX_IMAGE_BYTES,
  ackPendingClips,
  deliverable,
  enqueuePendingClip,
  filterPendingClips,
  normalizeClip,
} from './features/clip.js';
import { announce, chooseDestination, destinations, forgetDesktop, registerDesktop, sitePatterns } from './features/desktops.js';
import { openProjects } from './features/destination.js';
import { dropFiles, getDownload, keepFile, readFile } from './features/download.js';
import { restoreTabs, setTabSets, tabSetsOn, windowTabs } from './features/tab-sets.js';
import { webFetch } from './features/web-fetch.js';

const PENDING_KEY = 'pendingClips';

async function getPendingQueue() {
  const stored = await chrome.storage.local.get(PENDING_KEY);
  return Array.isArray(stored[PENDING_KEY]) ? stored[PENDING_KEY] : [];
}

let pendingQueueWrite = Promise.resolve();

function updatePendingQueue(update) {
  const write = pendingQueueWrite.then(async () => {
    const queue = await getPendingQueue();
    await chrome.storage.local.set({ [PENDING_KEY]: update(queue) });
  });
  pendingQueueWrite = write.catch(() => {});
  return write;
}

const toBase64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

async function fetchClipImage(imageUrl) {
  if (typeof imageUrl !== 'string' || !imageUrl) return undefined;
  try {
    const parsed = checkTarget(imageUrl);
    const response = await fetch(parsed.href, { credentials: 'omit', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return undefined;
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) return undefined;
    const buf = new Uint8Array(await response.arrayBuffer());
    if (!buf.byteLength || buf.byteLength > MAX_IMAGE_BYTES) return undefined;
    return { mime, base64: toBase64(buf) };
  } catch {
    return undefined;
  }
}

const METHODS = {
  hello: () => ({ v: 1, version: chrome.runtime.getManifest().version, methods: Object.keys(METHODS) }),
  'web.fetch': webFetch,
  'clip.list': async (params) => {
    const queue = await getPendingQueue();
    return { v: CLIP_VERSION, clips: filterPendingClips(queue, { desktopId: params?.desktopId, kinds: params?.kinds }) };
  },
  'clip.ack': async (params) => {
    const ids = (Array.isArray(params?.ids) ? params.ids : []).map(String);
    await updatePendingQueue((queue) => ackPendingClips(queue, ids));
    await dropFiles(ids);
    return { v: CLIP_VERSION, ok: true };
  },
  // Older desktops send only this. Newer ones go on with desktop.projects.
  'desktop.register': async (params, sender) => {
    await registerDesktop(sender.tab, params, { projects: false });
    return { v: 1, ok: true };
  },
  'desktop.projects': async (params, sender) => {
    await registerDesktop(sender.tab, params, { projects: true });
    return { v: 1, ok: true };
  },
  'clip.file': async (params) => {
    const queue = await getPendingQueue();
    if (!queue.some((entry) => entry?.clip?.id === params?.id && entry.clip.file)) throw new Error('No such file is waiting.');
    return readFile(params.id);
  },
  'tabs.restore': restoreTabs,
};

chrome.tabs.onRemoved.addListener((tabId) => { void forgetDesktop(tabId); });
// Chrome may close the popup while it asks for the permission, so the answer is taken here.
chrome.permissions.onAdded.addListener(({ permissions }) => { if (permissions?.includes('tabs')) void setTabSets(true); });
chrome.permissions.onRemoved.addListener(({ permissions }) => { if (permissions?.includes('tabs')) void setTabSets(false); });

const allowed = sitePatterns().map((match) => new URL(match.replace('*', '')).origin);
const popupUrl = chrome.runtime.getURL('popup.html');

/** Read what the person picked. Only downloads and tab sets need more than the popup already has. */
async function readDraft({ kind, draft = {}, downloadId, windowId }) {
  if (kind === 'download') return getDownload(downloadId);
  if (kind === 'tabs') {
    const tabs = await windowTabs(windowId);
    if (!tabs.length) throw new Error('This window has no web pages to save.');
    return { draft: { kind, title: draft.title, url: tabs[0].url, tabs } };
  }
  return { draft: { ...draft, kind, image: kind === 'selection' ? await fetchClipImage(draft.imageUrl) : undefined } };
}

async function capture(message) {
  const { draft, bytes = null } = await readDraft(message);
  const clip = normalizeClip(draft);
  // Looked up again: the project may have been deleted, or its tab closed, while the popup was open.
  const target = message.destination === 'later' ? null : (await destinations()).options.find((option) => option.key === message.destination);
  if (!target && message.destination !== 'later') throw Object.assign(new Error('That project is not there any more. Choose another one.'), { code: 'EGONE' });
  if (target?.kind === 'tab' && (clip.file || clip.tabs)) throw new Error('Reload the Phygineer tab first. The version open there cannot take this.');
  const entry = { clip, targetDesktopId: target?.desktopId ?? null };
  if (target?.kind === 'project') Object.assign(entry, { workspaceId: target.workspaceId, workspaceName: target.name });
  if (!target) entry.needsDestination = true;
  if (bytes) await keepFile(clip.id, bytes);
  try {
    await updatePendingQueue((queue) => enqueuePendingClip(queue, entry));
  } catch (err) {
    if (bytes) await dropFiles([clip.id]);
    throw err;
  }
  const delivered = await announce({ v: CLIP_VERSION, clip: deliverable(entry), targetDesktopId: entry.targetDesktopId }, { tabIds: target?.tabIds, desktopId: entry.targetDesktopId });
  return { clipId: clip.id, delivered, name: target?.kind === 'project' ? target.name : null };
}

const POPUP = {
  destinations: async () => ({ ...(await destinations()), tabSets: await tabSetsOn(), waiting: (await getPendingQueue()).length }),
  'destination.choose': async ({ key }) => {
    const { options } = await destinations();
    const option = options.find((item) => item.key === key);
    // A tab of an old desktop is only there for now, so it is not remembered.
    await chooseDestination(option?.kind === 'project' ? { desktopId: option.desktopId, workspaceId: option.workspaceId, open: openProjects(options) } : null);
  },
  'clip.capture': capture,
  'tabsets.set': async ({ on }) => setTabSets(on),
};

async function handlePopupAction(message) {
  if (!Object.hasOwn(POPUP, message.popupAction)) return { ok: false, error: 'Unknown popup action.' };
  return { ok: true, ...(await POPUP[message.popupAction](message)) };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message?.popupAction && sender.url?.startsWith(popupUrl)) {
    Promise.resolve().then(() => handlePopupAction(message))
      .then((res) => reply(res), (err) => reply({ ok: false, error: err?.message || 'Clip failed.', code: err?.code }));
    return true;
  }
  // Only the desktop's own window, never a frame inside it.
  if (sender.frameId !== 0 || !allowed.includes(sender.origin)) return false;
  if (message?.pageLoaded === true) { void forgetDesktop(sender.tab.id); return false; }
  if (!Object.hasOwn(METHODS, message?.method)) { reply({ ok: false, error: 'This version of the extension cannot do that.' }); return false; }
  Promise.resolve().then(() => METHODS[message.method](message.params, sender))
    .then((result) => reply({ ok: true, result }), (err) => reply({ ok: false, error: err?.message || 'That did not work.' }));
  return true;
});
