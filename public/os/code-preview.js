/*
 * Code Studio preview: resolve local HTML/CSS/JS/image files into an opaque-origin
 * srcdoc document. Pure module: no DOM. Network stays off via CSP; the preview
 * document never receives parent handles, storage, or project file APIs.
 */
export const PREVIEW_SANDBOX = 'allow-scripts';
export const PREVIEW_CHANNEL = 'preview-console';
export const PREVIEW_BASE = 'https://code-studio.preview/';

export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob: data:",
  "style-src 'unsafe-inline' blob: data:",
  'img-src blob: data:',
  'font-src blob: data:',
  'media-src blob: data:',
  'connect-src blob: data:',
  'worker-src blob: data:',
  "frame-src 'none'",
  "child-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const MIME_BY_EXT = Object.freeze({
  html: 'text/html;charset=utf-8',
  htm: 'text/html;charset=utf-8',
  css: 'text/css;charset=utf-8',
  js: 'text/javascript;charset=utf-8',
  mjs: 'text/javascript;charset=utf-8',
  json: 'application/json;charset=utf-8',
  md: 'text/markdown;charset=utf-8',
  txt: 'text/plain;charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
});

export class PreviewError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PreviewError';
    this.code = code;
  }
}

export function mimeForPreviewPath(filePath) {
  const name = String(filePath || '');
  const dot = name.lastIndexOf('.');
  if (dot === -1 || dot === name.length - 1) return 'application/octet-stream';
  return MIME_BY_EXT[name.slice(dot + 1).toLowerCase()] || 'application/octet-stream';
}

function splitDir(fromPath) {
  const value = String(fromPath || '').replace(/^\/+/, '');
  const slash = value.lastIndexOf('/');
  return slash === -1 ? '' : value.slice(0, slash + 1);
}

/**
 * Resolve a preview URL against the virtual project tree.
 * Local paths stay inside the tree. Traversal past the root, absolute filesystem
 * paths, and backslashes are rejected. External http(s) URLs are tagged so the
 * runtime can refuse them.
 */
export function resolvePreviewPath(rawHref, { from = 'index.html' } = {}) {
  if (typeof rawHref !== 'string' || !rawHref.trim()) {
    throw new PreviewError('invalid_args', 'Preview path is required.');
  }
  const href = rawHref.trim();
  if (CONTROL_CHAR_RE.test(href) || href.includes('\\')) {
    throw new PreviewError('invalid_args', `Unsafe preview path: ${href}`);
  }
  if (href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) {
    return { kind: 'skip', path: href };
  }
  if (href.startsWith('data:') || href.startsWith('blob:')) {
    return { kind: 'inline', path: href };
  }
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(href);
  if (scheme) {
    return { kind: 'external', path: href, protocol: scheme[1].toLowerCase() };
  }
  if (href.startsWith('//') || href.startsWith('/') || /^[a-zA-Z]:/.test(href)) {
    throw new PreviewError('invalid_args', `Absolute preview path is not allowed: ${href}`);
  }

  const combined = splitDir(from) + href;
  const parts = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) {
        throw new PreviewError('invalid_args', `Path traversal is not allowed: ${href}`);
      }
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return { kind: 'local', path: parts.join('/') };
}

export function lookupPreviewFile(files, href, { from = 'index.html' } = {}) {
  const resolved = resolvePreviewPath(href, { from });
  if (resolved.kind !== 'local') return { ...resolved, file: null };
  const record = files?.[resolved.path] ?? files?.['/' + resolved.path] ?? null;
  if (!record) {
    return { ...resolved, file: null, missing: true };
  }
  return { ...resolved, file: record, missing: false };
}

function toUint8(content) {
  if (content instanceof Uint8Array) return content;
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  if (ArrayBuffer.isView(content)) {
    return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  }
  if (typeof content === 'string') return new TextEncoder().encode(content);
  if (content && typeof content.text === 'string') return new TextEncoder().encode(content.text);
  if (content && content.bytes) return toUint8(content.bytes);
  throw new PreviewError('invalid_args', 'Unsupported preview file content.');
}

export function fileToDataUrl(filePath, content) {
  const mime = (content && content.mime) || mimeForPreviewPath(filePath);
  const bytes = toUint8(content?.content ?? content?.text ?? content);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return `data:${mime};base64,${b64}`;
}

export function buildPreviewFileMap(filesInput) {
  const entries = filesInput instanceof Map ? [...filesInput.entries()] : Object.entries(filesInput || {});
  const map = {};
  for (const [rawPath, content] of entries) {
    const resolved = resolvePreviewPath(String(rawPath).replace(/^\/+/, ''), { from: '' });
    if (resolved.kind !== 'local' || !resolved.path) {
      throw new PreviewError('invalid_args', `Invalid project path: ${rawPath}`);
    }
    map[resolved.path] = fileToDataUrl(resolved.path, content);
  }
  return map;
}

function jsString(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function rewriteLocalRefs(html, fileMap, fromPath) {
  return String(html).replace(/\b(src|href)\s*=\s*(["'])([^"']+)\2/gi, (all, attr, quote, href) => {
    let resolved;
    try {
      resolved = resolvePreviewPath(href, { from: fromPath });
    } catch {
      return all;
    }
    if (resolved.kind !== 'local') return all;
    const dataUrl = fileMap[resolved.path];
    if (!dataUrl) return all;
    return `${attr}=${quote}${dataUrl}${quote}`;
  });
}

function consoleBootstrap(fileMap, entry) {
  return `<script>
(() => {
  const files = ${jsString(fileMap)};
  const entry = ${jsString(entry)};
  const base = ${jsString(PREVIEW_BASE)};
  const channel = ${jsString(PREVIEW_CHANNEL)};
  const show = (value) => {
    try {
      if (value instanceof Error) return value.message;
      if (typeof value === 'string') return value;
      return JSON.stringify(value);
    } catch {
      return '[unreadable]';
    }
  };
  const post = (level, args, extra) => {
    const payload = {
      phy: channel,
      level,
      args: (args || []).map(show).slice(0, 20),
      file: extra?.file || '',
      line: Number.isInteger(extra?.line) ? extra.line : 0,
    };
    try { parent.postMessage(payload, '*'); } catch { /* parent is unreachable by design */ }
  };
  const resolveLocal = (href, from) => {
    try {
      if (typeof href !== 'string') href = String(href?.url || href || '');
      if (!href || href.startsWith('data:') || href.startsWith('blob:')) return href;
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith('//')) return null;
      const url = new URL(href, base + (from || entry));
      if (url.origin !== new URL(base).origin) return null;
      const path = decodeURIComponent(url.pathname).replace(/^\\/+/, '');
      return Object.prototype.hasOwnProperty.call(files, path) ? files[path] : null;
    } catch {
      return null;
    }
  };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const href = typeof input === 'string' ? input : input && input.url;
    const mapped = resolveLocal(href, entry);
    if (mapped) return nativeFetch(mapped, init);
    return Promise.reject(new TypeError('Network is disabled in Code Studio preview'));
  };
  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const open = XHR.prototype.open;
    XHR.prototype.open = function (method, url, ...rest) {
      const mapped = resolveLocal(url, entry);
      if (mapped) return open.call(this, method, mapped, ...rest);
      throw new TypeError('Network is disabled in Code Studio preview');
    };
  }
  for (const level of ['log', 'warn', 'error', 'info']) {
    const original = console[level] ? console[level].bind(console) : () => {};
    console[level] = (...args) => {
      post(level === 'info' ? 'log' : level, args, {});
      original(...args);
    };
  }
  addEventListener('error', (event) => {
    if (event.message) post('error', [event.message], { file: event.filename || '', line: event.lineno || 0 });
  });
  addEventListener('unhandledrejection', (event) => {
    post('error', ['Unhandled rejection: ' + show(event.reason)], {});
  });
  addEventListener('securitypolicyviolation', (event) => {
    post('error', ['Blocked by preview CSP (' + event.effectiveDirective + '): ' + event.blockedURI], {});
  });
  try {
    if (parent.Phy || parent.document.getElementById) post('error', ['parent-reachable']);
  } catch {
    post('log', ['parent-unreachable']);
  }
  fetch('https://example.invalid').then(() => post('error', ['fetch-ok'])).catch(() => post('log', ['fetch-blocked']));
})();
</script>`;
}

/**
 * Build a srcdoc document for the sandboxed preview iframe.
 * `files` is a map of relative project paths to string / bytes / { content, mime }.
 */
export function buildPreviewDocument(filesInput, { entry = 'index.html' } = {}) {
  const fileMap = buildPreviewFileMap(filesInput);
  const resolvedEntry = resolvePreviewPath(entry, { from: '' });
  if (resolvedEntry.kind !== 'local') {
    throw new PreviewError('invalid_args', 'Preview entry must be a local HTML file.');
  }
  const dataUrl = fileMap[resolvedEntry.path];
  if (!dataUrl) {
    throw new PreviewError('not_found', `Preview entry "${resolvedEntry.path}" is missing.`);
  }
  let html = '';
  const source = filesInput instanceof Map ? filesInput.get(resolvedEntry.path) : filesInput[resolvedEntry.path];
  if (typeof source === 'string') html = source;
  else if (source?.text) html = source.text;
  else if (source?.content && typeof source.content === 'string') html = source.content;
  else {
    const bytes = toUint8(source?.content ?? source);
    html = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  const rewritten = rewriteLocalRefs(html, fileMap, resolvedEntry.path);
  const bootstrap = consoleBootstrap(fileMap, resolvedEntry.path);
  const csp = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  if (/<head>/i.test(rewritten)) {
    return rewritten.replace(/<head>/i, `<head>${csp}${bootstrap}`);
  }
  return `<!doctype html><head>${csp}${bootstrap}</head>${rewritten}`;
}

export function isPreviewSandboxSafe(sandbox) {
  const tokens = String(sandbox || '')
    .split(/\s+/)
    .filter(Boolean);
  return tokens.includes('allow-scripts') && !tokens.includes('allow-same-origin');
}

export function normalizePreviewConsoleMessage(data) {
  if (!data || data.phy !== PREVIEW_CHANNEL) return null;
  const level = data.level === 'warn' || data.level === 'error' ? data.level : 'log';
  const args = Array.isArray(data.args) ? data.args.map((item) => String(item).slice(0, 2000)).slice(0, 20) : [];
  const file = typeof data.file === 'string' ? data.file.slice(0, 240) : '';
  const line = Number.isInteger(data.line) && data.line > 0 ? data.line : 0;
  return { level, args, file, line, text: args.join(' ') };
}
