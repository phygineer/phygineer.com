'use strict';

// Passes requests from the desktop at phygineer.com to background.js and the answers back.
// It runs in the desktop's own window only. Apps live in frames, and their messages have another source.
addEventListener('message', async (event) => {
  const data = event.data;
  if (event.source !== window || event.origin !== location.origin || data?.phyExt !== 'ask' || typeof data.method !== 'string') return;
  let reply;
  try {
    reply = await chrome.runtime.sendMessage({ method: data.method, params: data.params });
  } catch {
    // The extension was updated or turned off while this page was open.
    reply = { ok: false, error: 'The Phygineer extension stopped answering. Reload this page.' };
  }
  window.postMessage({ phyExt: 'answer', id: data.id, ...reply }, location.origin);
});
