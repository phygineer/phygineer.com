'use strict';

// Passes page requests from the desktop at phygineer.com to background.js and the answers back.
// It runs in the desktop's own window only. Apps live in frames, and their messages have another source.
addEventListener('message', async (event) => {
  const data = event.data;
  if (event.source !== window || event.origin !== location.origin || !data || typeof data.phyWeb !== 'string') return;
  const answer = (reply) => window.postMessage({ phyWeb: 'answer', id: data.id, ...reply }, location.origin);
  if (data.phyWeb === 'ping') return answer({ ok: true, version: chrome.runtime.getManifest().version });
  if (data.phyWeb !== 'fetch') return;
  try {
    answer(await chrome.runtime.sendMessage({ type: 'fetch', request: data.request }));
  } catch {
    // The extension was updated or turned off while this page was open.
    answer({ ok: false, error: 'The Phygineer extension stopped answering. Reload this page.' });
  }
});
