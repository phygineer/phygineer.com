'use strict';

// Passes requests from the desktop at phygineer.com to background.js and the answers back.
// It runs in the desktop's own window only. Apps live in frames, and their messages have another source.
// A new page: whatever this tab said about its projects before does not hold any more.
chrome.runtime.sendMessage({ pageLoaded: true }).catch(() => {});
addEventListener('message', async (event) => {
  const data = event.data;
  if (event.source !== window || event.origin !== location.origin || data?.phyExt !== 'ask' || typeof data.method !== 'string') return;
  let reply;
  try {
    reply = await chrome.runtime.sendMessage({ v: data.v || 1, method: data.method, params: data.params });
  } catch {
    // The extension was updated or turned off while this page was open.
    reply = { ok: false, error: 'The Phygineer extension stopped answering. Reload this page.' };
  }
  window.postMessage({ phyExt: 'answer', v: 1, id: data.id, ...reply }, location.origin);
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.phyExtEvent && typeof message.event === 'string') {
    window.postMessage({ phyExt: 'event', v: 1, event: message.event, payload: message.payload }, location.origin);
  }
});
