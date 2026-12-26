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
  enqueuePendingClip,
  filterPendingClips,
  normalizeClip,
} from './features/clip.js';
import { webFetch } from './features/web-fetch.js';

const PENDING_KEY = 'pendingClips';
const registeredDesktops = new Map();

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
    return { v: CLIP_VERSION, clips: filterPendingClips(queue, { desktopId: params?.desktopId }) };
  },
  'clip.ack': async (params) => {
    await updatePendingQueue((queue) => ackPendingClips(queue, params?.ids));
    return { v: CLIP_VERSION, ok: true };
  },
  'desktop.register': (params, sender) => {
    if (sender?.tab?.id != null) {
      registeredDesktops.set(sender.tab.id, {
        desktopId: typeof params?.desktopId === 'string' ? params.desktopId.slice(0, 64) : null,
        label: typeof params?.label === 'string' ? params.label.slice(0, 120) : null,
      });
    }
    return { v: 1, ok: true };
  },
};

chrome.tabs.onRemoved.addListener((tabId) => {
  registeredDesktops.delete(tabId);
});

const allowed = chrome.runtime.getManifest().content_scripts[0].matches.map((match) => new URL(match.replace('*', '')).origin);
const popupUrl = chrome.runtime.getURL('popup.html');

async function handlePopupAction(message) {
  if (message.popupAction === 'desktops.list') {
    const tabs = await chrome.tabs.query({ url: 'https://phygineer.com/*' });
    const desktops = tabs.map((tab) => {
      const reg = registeredDesktops.get(tab.id);
      return {
        tabId: tab.id,
        title: tab.title || 'Phygineer',
        desktopId: reg?.desktopId || null,
        label: reg?.label || tab.title || `Phygineer Tab #${tab.id}`,
      };
    });
    return { ok: true, desktops };
  }
  if (message.popupAction === 'clip.capture') {
    const draft = message.draft || {};
    const image = await fetchClipImage(draft.imageUrl);
    const clip = normalizeClip({ ...draft, image });
    const targetDesktopId = typeof message.targetDesktopId === 'string' ? message.targetDesktopId : null;
    await updatePendingQueue((queue) => enqueuePendingClip(queue, { clip, targetDesktopId }));
    if (typeof message.targetTabId === 'number') {
      chrome.tabs.sendMessage(message.targetTabId, {
        phyExtEvent: true,
        event: 'clip.added',
        payload: { v: CLIP_VERSION, clip, targetDesktopId },
      }).catch(() => {});
    }
    return { ok: true, clipId: clip.id };
  }
  return { ok: false, error: 'Unknown popup action.' };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message?.popupAction && sender.url?.startsWith(popupUrl)) {
    Promise.resolve().then(() => handlePopupAction(message))
      .then((res) => reply(res), (err) => reply({ ok: false, error: err?.message || 'Clip failed.' }));
    return true;
  }
  // Only the desktop's own window, never a frame inside it.
  if (sender.frameId !== 0 || !allowed.includes(sender.origin)) return false;
  if (!Object.hasOwn(METHODS, message?.method)) { reply({ ok: false, error: 'This version of the extension cannot do that.' }); return false; }
  Promise.resolve().then(() => METHODS[message.method](message.params, sender))
    .then((result) => reply({ ok: true, result }), (err) => reply({ ok: false, error: err?.message || 'That did not work.' }));
  return true;
});
