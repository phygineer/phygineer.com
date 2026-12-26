/*
 * Answers the desktop at phygineer.com. Each feature is a file in features/ and a line in METHODS.
 * The desktop asks for the list first (`hello`), so it knows what an older copy cannot do.
 */
import { webFetch } from './features/web-fetch.js';

const METHODS = {
  hello: () => ({ version: chrome.runtime.getManifest().version, methods: Object.keys(METHODS) }),
  'web.fetch': webFetch,
};

const allowed = chrome.runtime.getManifest().content_scripts[0].matches.map((match) => new URL(match.replace('*', '')).origin);
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  // Only the desktop's own window, never a frame inside it.
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !allowed.includes(sender.origin)) return false;
  if (!Object.hasOwn(METHODS, message?.method)) { reply({ ok: false, error: 'This version of the extension cannot do that.' }); return false; }
  Promise.resolve().then(() => METHODS[message.method](message.params))
    .then((result) => reply({ ok: true, result }), (err) => reply({ ok: false, error: err?.message || 'That did not work.' }));
  return true;
});
