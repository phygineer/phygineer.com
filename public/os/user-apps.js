/*
 * App Studio: apps made on this desktop (by a paired agent, or imported from a file).
 * Records live in the desktop store of IndexedDB under app:<slug>, so backups include them.
 * User-made app code is untrusted. It runs in a nested sandbox (see buildSandboxDocument).
 * Pure module: no DOM or IndexedDB access at import time, safe to import in Node tests.
 */
import { resolveIconName } from './catalog.js';
import { DESKTOP, isValidSlug } from './keys.js';

export const USER_APP_KEY_PREFIX = 'app:';
// Built-in apps can never use this prefix (src/catalog.js), so the two never collide.
export const USER_APP_SLUG_PREFIX = 'my-';
export const USER_APP_FORMAT = 'phygineer-app@1';
export const USER_APP_HTML_MAX = 512 * 1024;
export const USER_APP_TITLE_MAX = 60;
export const USER_APP_SUMMARY_MAX = 300;
export const USER_APPS_MAX = 100;
export const USER_APP_CATEGORY = Object.freeze({
  slug: 'made-by-you',
  name: 'Made by you',
  title: 'Made by you',
  description: 'Apps made on this desktop. They run without internet access and are saved in this browser.',
  icon: 'sparkles',
  accent: null,
  sortOrder: 1000,
});

const DEFAULT_ICON = 'sparkles';
const LOG_LEVELS = new Set(['error', 'warn']);
export const APP_LOG_MAX = 50;
export const APP_LOG_TEXT_MAX = 500;

/* -------------------------------------------------------------------------- */
/*                                  Sandbox                                   */
/* -------------------------------------------------------------------------- */

// No allow-same-origin (storage, cookies, the shell), no allow-popups or allow-downloads (both can
// carry data out in a URL). Files are saved through Phy.fs instead.
export const USER_APP_SANDBOX = 'allow-scripts allow-forms allow-modals allow-pointer-lock';
// No camera or microphone.
export const USER_APP_ALLOW = 'fullscreen; accelerometer; gyroscope; clipboard-write';

export const USER_APP_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'unsafe-inline' blob: data:",
  'img-src blob: data:',
  'media-src blob: data:',
  'font-src blob: data:',
  'connect-src blob: data:',
  'worker-src blob:',
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "webrtc 'block'",
  "require-trusted-types-for 'script'",
  'trusted-types default',
].join('; ');

const jsString = (value) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const inlineScript = (code) => `<script>${String(code).replace(/<(?=\/script|!--)/gi, '\\x3c')}</script>`;
const inlineStyle = (css) => `<style>${String(css).replace(/<(?=\/style)/gi, '\\3c ')}</style>`;

// WebRTC ignores connect-src, and not every browser enforces the policy's webrtc directive, so its
// constructors are removed. A nested page would get fresh ones, so nested pages are refused: Trusted
// Types covers every way to turn a string into HTML, document.write could split a tag across calls,
// and XHR and XSLT could build a page without passing through Trusted Types.
const LOCKDOWN_SCRIPT = `for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'XMLHttpRequest', 'XSLTProcessor'])
  Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
globalThis.trustedTypes?.createPolicy('default', {
  createHTML(html, _type, sink) {
    if (/srcdoc|write/i.test(sink) || /<i?frame/i.test(html)) throw new TypeError('Frames and document.write are not available in apps.');
    return html;
  },
  createScript: (code) => code,
  createScriptURL: (url) => url,
});`;

// Reports problems to the OS so the agent that wrote the app can fix them.
function logScript(lineOffset) {
  return `(() => {
const send = (level, message, line) => parent.postMessage({ phy: 'app-log', level, message: String(message).slice(0, ${APP_LOG_TEXT_MAX}), line }, '*');
const show = (v) => { try { return v instanceof Error ? v.message : typeof v === 'object' ? JSON.stringify(v) : String(v); } catch { return '[value]'; } };
addEventListener('error', (e) => {
  if (e.message) send('error', e.message, e.lineno - ${lineOffset});
  else if (e.target?.tagName) send('error', 'Could not load <' + e.target.tagName.toLowerCase() + '> ' + (e.target.src || e.target.href || ''));
}, true);
addEventListener('unhandledrejection', (e) => send('error', 'Unhandled rejection: ' + show(e.reason)));
document.addEventListener('securitypolicyviolation', (e) => send('error', 'Blocked by the sandbox (' + e.effectiveDirective + '): ' + e.blockedURI));
for (const level of ['error', 'warn']) {
  const original = console[level].bind(console);
  console[level] = (...args) => { original(...args); send(level, args.map(show).join(' ')); };
}
})();`;
}

/** The app's own page: error reporting and the lab kit first, then the author's HTML unchanged. */
export function buildAppPage(html, { phyJs = '', appearanceJs = '', appCss = '' } = {}) {
  // The kit's fonts are remote files; apps fall back to the installed or system font.
  // Keep the CSS on one line so reported line numbers match the author's source.
  const css = String(appCss).replace(/@font-face\s*\{[^}]*\}\s*/g, '').replace(/\s*\n\s*/g, ' ');
  const body = String(html)
    .replace(/<script\b[^>]*\bsrc=["']?\/kit\/(?:phy|titlebar|appearance)\.js["']?[^>]*>\s*<\/script>/gi, '')
    .replace(/<link\b[^>]*\bhref=["']?\/kit\/app\.css["']?[^>]*>/gi, () => inlineStyle(css));
  const prelude = (offset) =>
    `<!doctype html><meta charset="utf-8">${inlineScript(LOCKDOWN_SCRIPT)}${inlineScript(logScript(offset))}${inlineScript(appearanceJs)}${inlineScript(phyJs)}`;
  const lines = prelude(0).split('\n').length - 1;
  return prelude(lines) + body;
}

/**
 * Wrap an app page for the OS iframe. Two layers, because a policy inside a page cannot stop that
 * page from navigating itself to https://elsewhere/?data=...: the outer page carries the policy and
 * only relays messages, and its frame-src blocks every navigation of the inner frame, which also
 * inherits the whole policy. The inner frame has its own opaque origin and cannot reach the outer.
 */
export function buildSandboxDocument(html, kit) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${USER_APP_CSP}">
<style>html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%}</style>
<body><script>
globalThis.trustedTypes?.createPolicy('default', { createHTML: (html) => html });
const frame = document.createElement('iframe');
frame.title = 'App';
frame.setAttribute('sandbox', ${jsString(USER_APP_SANDBOX)});
frame.allow = ${jsString(USER_APP_ALLOW)};
addEventListener('message', (event) => {
  if (event.source === parent) frame.contentWindow.postMessage(event.data, '*');
  else if (event.source === frame.contentWindow) parent.postMessage(event.data, '*');
});
frame.srcdoc = ${jsString(buildAppPage(html, kit))};
document.body.append(frame);
</script>`;
}

/** Load the kit files that are inlined into every user-made app. Failures are not remembered. */
export function createKitLoader(fetchImpl = (...args) => globalThis.fetch(...args)) {
  let pending = null;
  const text = async (url) => {
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`Could not load ${url}`);
    return res.text();
  };
  return () => {
    pending ??= Promise.all(['/kit/phy.js', '/kit/titlebar.js', '/kit/appearance.js', '/kit/app.css'].map(text)).then(
      ([phyJs, titlebarJs, appearanceJs, appCss]) => ({ phyJs: `${phyJs}\n${titlebarJs}`, appearanceJs, appCss }),
      (err) => {
        pending = null;
        throw err;
      },
    );
    return pending;
  };
}

/** Clean one app-log message from a frame. The text is written by the app, so never trust it. */
export function normalizeLogEntry(data) {
  const entry = {
    level: LOG_LEVELS.has(data?.level) ? data.level : 'error',
    message: String(data?.message ?? '').slice(0, APP_LOG_TEXT_MAX),
  };
  if (Number.isInteger(data?.line) && data.line > 0) entry.line = data.line;
  return entry;
}

/* -------------------------------------------------------------------------- */
/*                                  Records                                   */
/* -------------------------------------------------------------------------- */

export function isUserAppSlug(slug) {
  return isValidSlug(slug) && slug.startsWith(USER_APP_SLUG_PREFIX) && slug.length > USER_APP_SLUG_PREFIX.length;
}

const cleanLine = (value) =>
  typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : '';

/** Validate the parts of an app an author provides. Throws with a message naming the problem. */
export function normalizeUserApp(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('App must be an object.');
  const title = cleanLine(raw.title);
  if (!title) throw new Error('App title is required.');
  if (title.length > USER_APP_TITLE_MAX) throw new Error(`App title can be at most ${USER_APP_TITLE_MAX} characters.`);
  const summary = cleanLine(raw.summary);
  if (summary.length > USER_APP_SUMMARY_MAX) {
    throw new Error(`App summary can be at most ${USER_APP_SUMMARY_MAX} characters.`);
  }
  if (typeof raw.html !== 'string' || !raw.html.trim()) throw new Error('App html is required.');
  if (/<i?frame/i.test(raw.html)) throw new Error('Apps cannot contain frames (<iframe>).');
  if (raw.html.length > USER_APP_HTML_MAX) {
    throw new Error(`App html can be at most ${USER_APP_HTML_MAX / 1024} KB.`);
  }
  return { title, summary, icon: resolveIconName(raw.icon, DEFAULT_ICON), html: raw.html };
}

export function createUserAppSlug(title, taken = () => false) {
  const base = String(title)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '');
  const stem = USER_APP_SLUG_PREFIX + (base || 'app');
  for (let n = 1; ; n++) {
    const slug = n === 1 ? stem : `${stem}-${n}`;
    if (!taken(slug)) return slug;
  }
}

/** Replace exact pieces of the source. Each old_text must occur exactly once when it is applied. */
export function applySourceEdits(html, edits) {
  if (!Array.isArray(edits) || edits.length === 0) throw new Error('edits must be a non-empty array.');
  return edits.reduce((source, edit, i) => {
    const from = edit?.old_text;
    const to = edit?.new_text;
    if (typeof from !== 'string' || !from || typeof to !== 'string') {
      throw new Error(`edits[${i}] needs old_text and new_text.`);
    }
    const at = source.indexOf(from);
    if (at === -1) throw new Error(`edits[${i}].old_text was not found. Nothing was changed.`);
    if (source.indexOf(from, at + 1) !== -1) {
      throw new Error(`edits[${i}].old_text occurs more than once. Nothing was changed.`);
    }
    return source.slice(0, at) + to + source.slice(at + from.length);
  }, html);
}

export function serializeUserApp({ title, summary, icon, html }) {
  return JSON.stringify({ format: USER_APP_FORMAT, title, summary, icon, html }, null, 2);
}

export function parseUserAppFile(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file is not a Phygineer app.');
  }
  if (raw?.format !== USER_APP_FORMAT) throw new Error('This file is not a Phygineer app.');
  return normalizeUserApp(raw);
}

function toCatalogApp({ slug, title, summary, icon }) {
  return {
    slug,
    title,
    icon,
    category: USER_APP_CATEGORY.slug,
    categoryName: USER_APP_CATEGORY.name,
    categoryAccent: null,
    summary,
    hasMcpTools: false,
    userMade: true,
  };
}

/**
 * Keep user-made apps in storage and in the live catalog. The catalog's arrays are changed in
 * place because every shell view holds a reference to them.
 */
export function createUserApps({ store = null, catalog, now = () => new Date().toISOString() } = {}) {
  const records = new Map();

  function requireStore() {
    if (!store) throw new Error('Storage is unavailable in this browser.');
    return store;
  }

  function syncCatalog() {
    const builtin = catalog.apps.filter((app) => !app.userMade);
    const mine = [...records.values()].map(toCatalogApp).sort((a, b) => a.title.localeCompare(b.title));
    catalog.apps.splice(0, catalog.apps.length, ...builtin, ...mine);
    const at = catalog.categories.findIndex((c) => c.slug === USER_APP_CATEGORY.slug);
    if (mine.length && at === -1) catalog.categories.push({ ...USER_APP_CATEGORY });
    else if (!mine.length && at !== -1) catalog.categories.splice(at, 1);
  }

  /** Read every record from storage, for example at startup or after restoring a backup. */
  async function load() {
    const next = new Map();
    if (store) {
      for (const key of await store.keys(DESKTOP, USER_APP_KEY_PREFIX)) {
        const slug = key.slice(USER_APP_KEY_PREFIX.length);
        if (!isUserAppSlug(slug)) continue;
        try {
          const raw = await store.get(DESKTOP, key);
          next.set(slug, {
            slug,
            ...normalizeUserApp(raw),
            createdAt: cleanLine(raw.createdAt),
            updatedAt: cleanLine(raw.updatedAt),
          });
        } catch {
          /* A damaged record must not stop the desktop from starting. */
        }
      }
    }
    records.clear();
    for (const [slug, record] of next) records.set(slug, record);
    syncCatalog();
  }

  function get(slug) {
    const record = records.get(slug);
    return record ? { ...record } : null;
  }

  function require(slug) {
    const record = get(slug);
    if (!record) throw new Error(`"${slug}" is not an app made on this desktop.`);
    return record;
  }

  async function save(record) {
    await requireStore().set(DESKTOP, USER_APP_KEY_PREFIX + record.slug, record);
    records.set(record.slug, record);
    syncCatalog();
    return { ...record };
  }

  function checkCreate(raw) {
    requireStore();
    if (records.size >= USER_APPS_MAX) throw new Error(`This desktop can hold at most ${USER_APPS_MAX} made apps.`);
    return normalizeUserApp(raw);
  }

  async function create(raw) {
    const app = checkCreate(raw);
    const slug = createUserAppSlug(app.title, (s) => records.has(s));
    const time = now();
    return save({ slug, ...app, createdAt: time, updatedAt: time });
  }

  async function update(slug, { title, summary, icon, html, edits } = {}) {
    const current = require(slug);
    if (html !== undefined && edits !== undefined) throw new Error('Pass html or edits, not both.');
    const next = normalizeUserApp({
      title: title ?? current.title,
      summary: summary ?? current.summary,
      icon: icon ?? current.icon,
      html: edits !== undefined ? applySourceEdits(current.html, edits) : (html ?? current.html),
    });
    return save({ ...current, ...next, updatedAt: now() });
  }

  async function remove(slug) {
    require(slug);
    await requireStore().delete(DESKTOP, USER_APP_KEY_PREFIX + slug);
    records.delete(slug);
    syncCatalog();
  }

  return { load, get, require, has: (slug) => records.has(slug), checkCreate, create, update, remove };
}
