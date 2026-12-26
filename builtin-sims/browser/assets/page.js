/*
 * The page agent: the first script in every page shown by the Browser app. It runs in the page's
 * own sandboxed frame, so the page can see it and could lie through it; the app trusts nothing it
 * says beyond "this page reports". It does three jobs:
 *   1. sends links, forms and requests to the app, which loads them
 *   2. stands in for storage, cookies and history, which a sandboxed page does not have
 *   3. carries out the agent tools: outline, click, type, scroll, marks, screenshot…
 * Pages embedded in the page run it too, one level down, and talk to the app directly.
 * The app inserts this file as `(function)(config, adapt)`, so it must stay a single function expression.
 */
function pageAgent(config, adapt) {
  'use strict';
  const app = config.embedded ? window.parent.parent : window.parent;
  const post = app.postMessage.bind(app);
  const tell = (type, data = {}, transfer = []) => post({ ...data, browser: config.key, type }, '*', transfer);
  const safely = (fn) => { try { return fn(); } catch { return undefined; } };
  let url = config.url;
  const absolute = (href) => { try { return new URL(href, document.baseURI).href; } catch { return null; } };
  const isWeb = (href) => /^https?:/i.test(href || '');

  // ---------- What the page logs and loads, for the console and network tools ----------
  const logs = [], calls = [];
  const keep = (list, item, most) => { list.push(item); if (list.length > most) list.shift(); };
  const show = (value) => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return value.stack?.includes(value.message) ? value.stack : `${value.name}: ${value.message}`;
    if (value instanceof Element) return value.cloneNode(false).outerHTML;
    try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
  };
  const log = (level, values) => safely(() => keep(logs, { level, text: values.map(show).join(' ').slice(0, 2000), at: Math.round(performance.now()) }, 300));
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const native = console[level].bind(console);
    console[level] = (...values) => { log(level, values); native(...values); };
  }
  addEventListener('error', (event) => {
    if (event.target !== window && event.target instanceof Element) log('error', [`Could not load ${event.target.localName} ${event.target.getAttribute('data-phy-src') || event.target.src || event.target.href || ''}`]);
    else log('error', [event.error || `${event.message} (${event.filename}:${event.lineno})`]);
  }, true);
  addEventListener('unhandledrejection', (event) => log('error', ['Unhandled rejection:', event.reason]));

  // ---------- Requests through the app ----------
  let seq = 0;
  const waiting = new Map();
  const ask = (type, data, transfer) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    tell(type, { ...data, id }, transfer);
  });
  const nativeFetch = window.fetch.bind(window);
  const NO_BODY = new Set([101, 204, 205, 304]);
  async function relay(request) {
    const body = /^(GET|HEAD)$/.test(request.method) ? undefined : await request.arrayBuffer();
    const call = { id: calls.length ? calls.at(-1).id + 1 : 1, method: request.method, url: request.url, status: 'pending', at: Math.round(performance.now()) };
    if (body?.byteLength) call.sent = safely(() => new TextDecoder('utf-8', { fatal: true }).decode(body.slice(0, 20000))) ?? `(${body.byteLength} bytes)`;
    keep(calls, call, 200);
    let reply;
    try {
      reply = await ask('fetch', { url: request.url, method: request.method, headers: Object.fromEntries(request.headers), body, credentials: request.credentials }, body ? [body] : []);
    } catch (err) { Object.assign(call, { status: 'failed', error: err.message }); throw err; }
    const type = String(reply.headers['content-type'] || '');
    Object.assign(call, { status: reply.status, type, size: reply.body.byteLength, ms: Math.round(performance.now()) - call.at, headers: reply.headers });
    if (/json|text|xml|javascript|urlencoded/.test(type)) call.body = new TextDecoder().decode(reply.body.slice(0, 100000));
    const headers = new Headers();
    for (const [name, value] of Object.entries(reply.headers)) safely(() => headers.set(name, Array.isArray(value) ? value.join(', ') : value));
    const response = new Response(NO_BODY.has(reply.status) || request.method === 'HEAD' ? null : reply.body, { status: reply.status, headers });
    Object.defineProperty(response, 'url', { value: reply.url });
    return response;
  }
  window.fetch = async function fetch(input, init) {
    const request = new Request(typeof input === 'string' || input instanceof URL ? absolute(input) || input : input, init);
    if (!isWeb(request.url)) return nativeFetch(request);
    if (request.signal?.aborted) throw request.signal.reason;
    const stopped = new Promise((_, reject) => request.signal?.addEventListener('abort', () => reject(request.signal.reason)));
    return Promise.race([relay(request).catch((err) => { throw new TypeError(err?.message || 'Failed to fetch'); }), stopped]);
  };

  window.XMLHttpRequest = class XMLHttpRequest extends EventTarget {
    static UNSENT = 0; static OPENED = 1; static HEADERS_RECEIVED = 2; static LOADING = 3; static DONE = 4;
    UNSENT = 0; OPENED = 1; HEADERS_RECEIVED = 2; LOADING = 3; DONE = 4;
    readyState = 0; status = 0; statusText = ''; response = null; responseText = ''; responseURL = ''; responseType = ''; responseXML = null;
    timeout = 0; withCredentials = false; upload = new EventTarget();
    #request = null; #headers = {}; #reply = null; #stop = null;
    open(method, address) { this.#request = { method: String(method).toUpperCase(), address }; this.#headers = {}; this.#state(1); }
    setRequestHeader(name, value) { this.#headers[name] = this.#headers[name] ? `${this.#headers[name]}, ${value}` : String(value); }
    overrideMimeType() {}
    getResponseHeader(name) { return this.#reply?.headers.get(name) ?? null; }
    getAllResponseHeaders() { return this.#reply ? [...this.#reply.headers].map(([k, v]) => `${k}: ${v}\r\n`).join('') : ''; }
    abort() { if (this.#stop) { this.#stop.abort(); this.#fire('abort'); this.#fire('loadend'); } }
    #state(value) { this.readyState = value; this.#fire('readystatechange'); }
    #fire(type) { const event = new ProgressEvent(type); this.dispatchEvent(event); safely(() => this['on' + type]?.call(this, event)); }
    async send(body) {
      const stop = this.#stop = new AbortController();
      const timer = this.timeout ? setTimeout(() => { stop.timedOut = true; stop.abort(); this.#fire('timeout'); this.#fire('loadend'); }, this.timeout) : 0;
      this.#fire('loadstart');
      try {
        const { method, address } = this.#request;
        const reply = this.#reply = await window.fetch(address, { method, headers: this.#headers, body: /^(GET|HEAD)$/.test(method) ? undefined : body, signal: stop.signal });
        const bytes = await reply.arrayBuffer();
        if (stop.signal.aborted) return;
        Object.assign(this, { status: reply.status, statusText: reply.statusText, responseURL: reply.url });
        const text = () => new TextDecoder().decode(bytes);
        if (this.responseType === 'arraybuffer') this.response = bytes;
        else if (this.responseType === 'blob') this.response = new Blob([bytes], { type: reply.headers.get('content-type') || '' });
        else if (this.responseType === 'json') this.response = safely(() => JSON.parse(text())) ?? null;
        else if (this.responseType === 'document') this.response = this.responseXML = new DOMParser().parseFromString(text(), 'text/html');
        else this.response = this.responseText = text();
        this.#state(2); this.#state(3); this.#state(4);
        this.#fire('load');
      } catch {
        if (stop.signal.aborted) return;
        this.#state(4);
        this.#fire('error');
      } finally { clearTimeout(timer); if (this.#stop === stop) this.#stop = null; }
      this.#fire('loadend');
    }
  };
  safely(() => { navigator.sendBeacon = () => true; });

  // ---------- Scripts the page adds later ----------
  // Files are read through the app so their uses of `location` can be adapted. The element goes in
  // at once and gets its address after, which is when the browser runs it.
  const attribute = Element.prototype.getAttribute;
  const nativeSrc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
  const original = (el) => attribute.call(el, 'data-phy-src');
  Object.defineProperty(HTMLScriptElement.prototype, 'src', { ...nativeSrc, get() { return original(this) ?? nativeSrc.get.call(this); } });
  HTMLScriptElement.prototype.getAttribute = function getAttribute(name) { return String(name).toLowerCase() === 'src' ? original(this) ?? attribute.call(this, name) : attribute.call(this, name); };
  const blobUrl = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  const handled = new WeakSet();
  let inOrder = Promise.resolve();
  function adopt(node) {
    if (!(node instanceof Element) && !(node instanceof DocumentFragment)) return;
    for (const el of node instanceof HTMLScriptElement ? [node] : node.querySelectorAll('script')) {
      if (handled.has(el) || el.isConnected || original(el)) continue;
      const classic = /^(|(text|application)\/(java|ecma)script)$/i.test(el.type), module = /^module$/i.test(el.type);
      if (!classic && !module) continue;
      handled.add(el);
      const source = attribute.call(el, 'src') != null ? absolute(attribute.call(el, 'src')) : null;
      if (!source) { if (classic && el.textContent.includes('location')) el.textContent = adapt(el.textContent); continue; }
      if (!isWeb(source)) continue;
      el.setAttribute('data-phy-src', source);
      el.removeAttribute('src');
      el.removeAttribute('integrity');
      el.removeAttribute('crossorigin');
      const code = module ? Promise.resolve(`__phyImport("", ${JSON.stringify(source)}).then(() => {})`) : ask('script', { url: source }).catch(() => null);
      const run = (text) => { if (module) el.type = 'text/javascript'; nativeSrc.set.call(el, text == null ? source : blobUrl(text)); };
      if (el.async) code.then(run); else inOrder = inOrder.then(() => code).then(run, () => {});
    }
  }
  const nativeAppend = Node.prototype.appendChild;
  for (const [proto, names] of [[Node.prototype, ['appendChild', 'insertBefore', 'replaceChild']], [Element.prototype, ['append', 'prepend', 'before', 'after', 'replaceWith', 'replaceChildren']]]) {
    for (const name of names) {
      const native = proto[name];
      proto[name] = function (...nodes) { nodes.forEach(adopt); return native.apply(this, nodes); };
    }
  }
  const modules = new Set(config.modules || []);
  window.__phyImport = async (from, name) => {
    const text = String(name), imports = config.imports || {};
    const target = Object.hasOwn(imports, text) ? imports[text] : /^(?:\.{0,2}\/|https?:)/.test(text) ? safely(() => new URL(text, from || document.baseURI).href) : null;
    if (!isWeb(target)) return import(text);
    if (!modules.has(target)) {
      const files = (await ask('module', { url: target, known: [...modules] })).filter(([key]) => !modules.has(key));
      const map = document.createElement('script');
      map.type = 'importmap';
      map.textContent = JSON.stringify({ imports: Object.fromEntries(files.map(([key, code]) => [key, blobUrl(code)])) });
      for (const [key] of files) modules.add(key);
      nativeAppend.call(document.head || document.documentElement, map);
      map.remove();
    }
    return import(target);
  };

  // ---------- Pages embedded in this one ----------
  // The app loads them and sends their HTML; an address of their own would be refused.
  const frames = new Map();
  let frameSeq = config.frames || 0;
  function placeFrame(el) {
    const source = attribute.call(el, 'src') && absolute(attribute.call(el, 'src'));
    if (!isWeb(source)) return;
    const box = el.getBoundingClientRect();
    if (el.hidden || Number(attribute.call(el, 'width') || 300) < 50 || Number(attribute.call(el, 'height') || 150) < 50 || (box.width && box.width < 50)) return;
    const id = attribute.call(el, 'data-phy-frame') || `f${++frameSeq}`;
    frames.set(id, el);
    el.removeAttribute('src');
    el.setAttribute('data-phy-frame', id);
    el.setAttribute('sandbox', 'allow-scripts allow-forms');
    tell('embed', { frame: id, url: source });
  }
  if (!config.embedded) {
    new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'attributes') { if (change.target.localName === 'iframe') placeFrame(change.target); continue; }
        for (const node of change.addedNodes) if (node instanceof Element) for (const el of node.localName === 'iframe' ? [node] : node.querySelectorAll('iframe')) placeFrame(el);
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  }
  const frameFor = (id) => { if (!frames.get(id)?.isConnected) frames.set(id, document.querySelector(`iframe[data-phy-frame="${CSS.escape(id)}"]`)); return frames.get(id); };

  // ---------- Storage, cookies and history ----------
  function memoryStorage() {
    const data = new Map();
    const api = {
      getItem: (k) => data.get(String(k)) ?? null, setItem: (k, v) => void data.set(String(k), String(v)),
      removeItem: (k) => void data.delete(String(k)), clear: () => data.clear(), key: (i) => [...data.keys()][i] ?? null,
    };
    return new Proxy(api, {
      get: (_, k) => (k === 'length' ? data.size : typeof k === 'string' && !(k in api) ? data.get(k) : api[k]),
      set: (_, k, v) => { data.set(String(k), String(v)); return true; },
      deleteProperty: (_, k) => { data.delete(String(k)); return true; },
      has: (_, k) => k in api || data.has(k), ownKeys: () => [...data.keys()],
      getOwnPropertyDescriptor: (_, k) => (data.has(k) ? { value: data.get(k), writable: true, enumerable: true, configurable: true } : undefined),
    });
  }
  for (const name of ['localStorage', 'sessionStorage']) {
    const store = memoryStorage();
    safely(() => Object.defineProperty(window, name, { get: () => store, configurable: true }));
  }
  const cookies = new Map((config.cookies || '').split('; ').filter(Boolean).map((c) => [c.split('=')[0], c]));
  safely(() => Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => [...cookies.values()].join('; '),
    set(line) {
      const pair = String(line).split(';')[0].trim(), name = pair.split('=')[0];
      if (/max-age=(?:0|-)|expires=[^;]*19[67]\d/i.test(line)) cookies.delete(name); else cookies.set(name, pair);
      tell('cookie', { line: String(line) });
    },
  }));
  safely(() => Object.defineProperty(document, 'URL', { get: () => url, configurable: true }));
  safely(() => Object.defineProperty(document, 'referrer', { value: config.referrer || '', configurable: true }));
  let state = null;
  const record = (replace) => function (next, _title, address) {
    const target = address == null ? url : absolute(address);
    if (!target || new URL(target).origin !== new URL(url).origin) throw new DOMException('Blocked', 'SecurityError');
    state = next;
    url = target;
    tell('history', { url, state: safely(() => structuredClone(next)) ?? null, replace });
  };
  safely(() => {
    history.pushState = record(false);
    history.replaceState = record(true);
    history.go = (n) => { n ? tell('go', { n }) : tell('reload'); };
    history.back = () => tell('go', { n: -1 });
    history.forward = () => tell('go', { n: 1 });
    Object.defineProperty(history, 'state', { get: () => state, configurable: true });
  });
  // The real location says "about:srcdoc" and cannot be replaced, so core.js points the page's
  // inline scripts at this one. Scripts loaded from files still see the real one.
  const place = { toString: () => url, assign: (to) => { place.href = to; }, replace: (to) => { const next = absolute(to); if (isWeb(next)) tell('navigate', { url: next, replace: true }); }, reload: () => tell('reload') };
  for (const part of ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin']) {
    Object.defineProperty(place, part, {
      enumerable: true,
      get: () => new URL(url)[part],
      set(value) {
        const next = new URL(url);
        if (part === 'href') next.href = absolute(value) || url; else next[part] = value;
        if (part === 'hash') { url = next.href; tell('history', { url, state: null, replace: false }); scrollToHash(next.hash); } else if (isWeb(next.href)) tell('navigate', { url: next.href });
      },
    });
  }
  Object.defineProperty(window, '__phyLocation', { value: place });
  window.open = (address) => { const target = address && absolute(address); if (isWeb(target)) tell('navigate', { url: target, newTab: true }); return null; };

  // ---------- Links and forms ----------
  function scrollToHash(hash) {
    const name = safely(() => decodeURIComponent(hash.slice(1))) ?? '';
    const target = name && (document.getElementById(name) || document.getElementsByName(name)[0]);
    if (target) target.scrollIntoView(); else if (!name || name === 'top') scrollTo(0, 0);
  }
  addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button > 1) return;
    const link = event.composedPath().find((el) => el instanceof Element && el.matches('a[href], area[href]'));
    if (!link) return;
    const raw = link.getAttribute('href').trim();
    if (/^javascript:/i.test(raw)) return;
    event.preventDefault();
    const target = absolute(raw.startsWith('#') ? url.split('#')[0] + raw : raw);
    if (!isWeb(target)) return tell('outside', { url: target });
    const newTab = event.metaKey || event.ctrlKey || event.button === 1 || /^_blank$/i.test(link.target);
    if (!newTab && target.includes('#') && target.split('#')[0] === url.split('#')[0]) {
      url = target;
      tell('history', { url, state: null, replace: false });
      return scrollToHash(new URL(target).hash);
    }
    tell('navigate', { url: target, newTab });
  });
  addEventListener('auxclick', (event) => { if (event.button === 1 && event.target.closest?.('a[href]')) { event.preventDefault(); const t = absolute(event.target.closest('a[href]').getAttribute('href')); if (isWeb(t)) tell('navigate', { url: t, newTab: true }); } });

  async function sendForm(form, submitter) {
    if (form.querySelector('input[type="password"]')) return tell('password');
    const method = (submitter?.getAttribute('formmethod') || form.getAttribute('method') || 'get').toLowerCase();
    if (method === 'dialog') return;
    const target = absolute(submitter?.getAttribute('formaction') || form.getAttribute('action') || url);
    if (!isWeb(target)) return;
    const data = new FormData(form);
    if (submitter?.name) data.append(submitter.name, submitter.value);
    const newTab = /^_blank$/i.test(submitter?.getAttribute('formtarget') || form.target);
    if (method !== 'post') {
      const next = new URL(target);
      next.search = new URLSearchParams([...data].map(([k, v]) => [k, typeof v === 'string' ? v : v.name])).toString();
      return tell('navigate', { url: next.href, newTab });
    }
    const multipart = (submitter?.getAttribute('formenctype') || form.enctype) === 'multipart/form-data';
    const body = new Response(multipart ? data : new URLSearchParams([...data].map(([k, v]) => [k, typeof v === 'string' ? v : v.name])));
    const bytes = await body.clone().arrayBuffer();
    tell('navigate', { url: target, method: 'POST', body: bytes, contentType: body.headers.get('content-type'), newTab }, [bytes]);
  }
  addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    sendForm(event.target, event.submitter);
  });
  HTMLFormElement.prototype.submit = function submit() { sendForm(this); };

  // ---------- Looking at the page ----------
  const refs = new Map();
  const refOf = new WeakMap();
  let refSeq = 0;
  let overlay = null, layer = null;
  function ref(el) {
    if (!refOf.has(el)) { refOf.set(el, `${config.embedded ? `${config.embedded}:` : ''}e${++refSeq}`); refs.set(refOf.get(el), new WeakRef(el)); }
    return refOf.get(el);
  }
  function byRef(value) {
    const el = refs.get(String(value).replace(/^\[|\]$/g, ''))?.deref();
    if (!el?.isConnected) throw new Error(`${value} is not on the page any more. Take a new snapshot.`);
    return el;
  }
  const clean = (text, max = 200) => { const t = String(text ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; };
  const visible = (el) => {
    if (el === overlay || el === layer) return false;
    const style = getComputedStyle(el);
    return style.display === 'contents' || (style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0.01);
  };
  const shown = (el) => { for (let n = el; n instanceof Element; n = n.parentElement || n.getRootNode().host) { const s = getComputedStyle(n); if (s.display === 'none' || Number(s.opacity) <= 0.01) return false; } return getComputedStyle(el).visibility === 'visible'; };
  const ROLES = { a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', summary: 'button', nav: 'navigation', main: 'main', header: 'banner', footer: 'contentinfo', form: 'form', table: 'table', ul: 'list', ol: 'list', li: 'listitem', dialog: 'dialog', img: 'image', article: 'article', label: 'label' };
  const INPUT_ROLES = { checkbox: 'checkbox', radio: 'radio', range: 'slider', submit: 'button', button: 'button', reset: 'button', image: 'button', search: 'searchbox', file: 'file input', password: 'password' };
  const role = (el) => {
    const own = el.getAttribute('role');
    if (own) return own.split(' ')[0];
    const tag = el.localName;
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'input') return INPUT_ROLES[el.type] || 'textbox';
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : '';
    return ROLES[tag] || (el.isContentEditable && !el.parentElement?.isContentEditable ? 'textbox' : '');
  };
  const ACTIVE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="textbox"], [contenteditable=""], [contenteditable="true"], [onclick], [tabindex]:not([tabindex="-1"])';
  const isActive = (el) => el.matches(ACTIVE);
  function nameOf(el) {
    const labelled = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => id && document.getElementById(id)?.textContent).filter(Boolean).join(' ');
    const field = el.matches('input, select, textarea');
    return clean(el.getAttribute('aria-label') || labelled || (field && el.labels?.[0]?.innerText) || el.getAttribute('alt') || (field ? '' : el.innerText ?? el.textContent)
      || el.getAttribute('title') || el.getAttribute('placeholder') || (field && /^(submit|button|reset)$/.test(el.type) && el.value) || el.querySelector?.('img[alt]:not([alt=""]), svg title')?.getAttribute?.('alt') || el.querySelector?.('svg title')?.textContent || el.getAttribute('name') || '');
  }
  function describe(el) {
    const kind = role(el) || 'clickable';
    let line = kind;
    if (kind === 'heading') line += ` ${el.localName.slice(1) || el.getAttribute('aria-level') || ''}`;
    const name = nameOf(el);
    if (name) line += ` ${JSON.stringify(name)}`;
    line += ` [${ref(el)}]`;
    if (el.matches('input, textarea, select') && el.type !== 'password') {
      if (/^(checkbox|radio)$/.test(el.type)) line += el.checked ? ' (checked)' : ' (not checked)';
      else if (el.localName === 'select') line += ` (selected: ${JSON.stringify(clean(el.selectedOptions[0]?.label, 80))}; options: ${JSON.stringify([...el.options].slice(0, 30).map((o) => clean(o.label, 60)))})`;
      else if (el.value && !/^(submit|button|reset)$/.test(el.type)) line += ` (value: ${JSON.stringify(clean(el.value))})`;
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') line += ' (disabled)';
    if (el.hasAttribute('aria-expanded')) line += el.getAttribute('aria-expanded') === 'true' ? ' (expanded)' : ' (collapsed)';
    if (el.localName === 'a' && el.hasAttribute('href')) { const to = absolute(el.getAttribute('href')); if (to) line += ` → ${clean(safely(() => (to.includes('#') && to.split('#')[0] === url.split('#')[0] ? to.slice(to.indexOf('#')) : new URL(to).origin === new URL(url).origin ? to.slice(new URL(to).origin.length) : to)) || to, 160)}`; }
    return line;
  }
  const LANDMARK = /^(navigation|main|banner|contentinfo|form|dialog|search|region|article)$/;
  function outline(root, { activeOnly = false, viewportOnly = false } = {}) {
    const lines = [];
    let text = '', textDepth = 0;
    const flush = () => { const t = clean(text, 1200); if (/[\p{L}\p{N}\p{Sc}]/u.test(t) && !activeOnly) lines.push(`${'  '.repeat(textDepth)}- text: ${t}`); text = ''; };
    const push = (depth, line) => { flush(); lines.push(`${'  '.repeat(depth)}- ${line}`); };
    const inView = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
    (function walk(node, depth) {
      if (lines.length > 6000) return;
      if (node.nodeType === Node.TEXT_NODE) {
        if (viewportOnly && node.parentElement && !inView(node.parentElement)) return;
        if (!text) textDepth = depth;
        text += node.data;
        return;
      }
      if (!(node instanceof Element) && !(node instanceof ShadowRoot)) return;
      let next = depth;
      if (node instanceof Element) {
        if (node.matches('script, style, template, noscript, head, link, meta') || !visible(node) || node.getAttribute('aria-hidden') === 'true') return;
        const kind = role(node);
        if (node.localName === 'iframe') { if (attribute.call(node, 'data-phy-frame') && (!viewportOnly || inView(node))) push(depth, `embedded page ${JSON.stringify(nameOf(node))} [frame ${attribute.call(node, 'data-phy-frame')}]`); return; }
        if (isActive(node) && !node.matches('label')) {
          if (!viewportOnly || inView(node)) push(depth, describe(node));
          // A clickable card can hold more links; a plain button or link is complete already.
          if (node.matches('a, button, input, select, textarea, summary') || !node.querySelector(ACTIVE)) return;
          next++;
        } else if (kind === 'heading') {
          if (!viewportOnly || inView(node)) push(depth, describe(node));
          if (!node.querySelector(ACTIVE)) return;
          next++;
        } else if (kind === 'image') {
          const alt = clean(node.getAttribute('alt') || node.getAttribute('aria-label'));
          if (alt && !activeOnly && (!viewportOnly || inView(node))) push(depth, `image ${JSON.stringify(alt)} [${ref(node)}]`);
          return;
        } else if (LANDMARK.test(kind) && !activeOnly) {
          push(depth, kind + (node.getAttribute('aria-label') ? ` ${JSON.stringify(clean(node.getAttribute('aria-label')))}` : ''));
          next++;
        } else if (!/^inline/.test(getComputedStyle(node).display)) flush();
      }
      for (const child of node.shadowRoot ? node.shadowRoot.childNodes : node.localName === 'slot' && node.assignedNodes().length ? node.assignedNodes() : node.childNodes) walk(child, next);
      if (node instanceof Element && (next > depth || !/^inline/.test(getComputedStyle(node).display))) flush();
      else if (node.localName === 'br' || node.localName === 'td') text += ' ';
    })(root, 0);
    flush();
    // A landmark with nothing inside says nothing.
    return lines.filter((line, i) => !/^\s*- (navigation|main|banner|contentinfo|form|region|article|search|dialog)$/.test(line) || (lines[i + 1] && lines[i + 1].search(/\S/) > line.search(/\S/)));
  }
  const page = () => ({ url, title: document.title, scroll: { y: Math.round(scrollY), max_y: Math.max(0, Math.round(document.documentElement.scrollHeight - innerHeight)) }, viewport: { width: innerWidth, height: innerHeight } });

  // ---------- Marks: boxes, arrows and notes drawn over the page ----------
  // One drawing routine serves the window and the screenshot, so both always show the same.
  const COLORS = { red: '#e03131', orange: '#e8590c', yellow: '#f2b705', green: '#2b8a3e', blue: '#1971c2', purple: '#9c36b5' };
  const KINDS = ['box', 'highlight', 'underline', 'arrow', 'note'];
  const marks = [];
  let markSeq = 0, markCanvas = null, markDrawn = '', markLoop = 0, marking = false, draft = null;
  const spot = (m) => {
    const r = m.el?.deref();
    if (r?.isConnected) { const b = r.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; }
    return { left: m.x - scrollX, top: m.y - scrollY, width: m.width, height: m.height };
  };
  function drawMarks(ctx) {
    for (const m of draft ? [...marks, draft] : marks) {
      const r = spot(m), color = COLORS[m.color];
      if (m.el && !r.width && !r.height) continue; // Its element is hidden now.
      ctx.save();
      ctx.lineJoin = ctx.lineCap = 'round';
      let at = { x: r.left, y: r.top };
      if (m.kind === 'highlight') { ctx.globalAlpha = 0.32; ctx.fillStyle = color; ctx.fillRect(r.left - 2, r.top - 2, r.width + 4, r.height + 4); ctx.globalAlpha = 1; }
      const strokes = (path) => { for (const [style, width] of [['#fffc', 6], [color, 3]]) { ctx.strokeStyle = style; ctx.lineWidth = width; ctx.beginPath(); path(); ctx.stroke(); } };
      if (m.kind === 'box') strokes(() => ctx.roundRect(r.left - 4, r.top - 4, r.width + 8, r.height + 8, 6));
      if (m.kind === 'underline') strokes(() => { ctx.moveTo(r.left, r.top + r.height + 3); ctx.lineTo(r.left + r.width, r.top + r.height + 3); });
      if (m.kind === 'arrow') {
        const onElement = Boolean(m.el), room = r.left > 90;
        const to = onElement ? { x: room ? r.left - 4 : r.left + r.width + 4, y: r.top + r.height / 2 } : { x: r.left + m.width, y: r.top + m.height };
        at = onElement ? { x: to.x + (room ? -64 : 64), y: to.y + (to.y > 70 ? -40 : 40) } : { x: r.left, y: r.top };
        const turn = Math.atan2(to.y - at.y, to.x - at.x);
        strokes(() => { ctx.moveTo(at.x, at.y); ctx.lineTo(to.x, to.y); for (const side of [-0.5, 0.5]) { ctx.moveTo(to.x, to.y); ctx.lineTo(to.x - 15 * Math.cos(turn + side), to.y - 15 * Math.sin(turn + side)); } });
      }
      if (m.id) {
        const x = Math.min(innerWidth - 14, Math.max(14, at.x)), y = at.y < 14 && at.y > -14 ? 14 : at.y;
        ctx.textBaseline = 'middle';
        if (m.text) {
          ctx.font = '600 13px system-ui, sans-serif';
          const lines = [];
          for (const word of m.text.split(/\s+/)) { const joined = lines.length ? `${lines.at(-1)} ${word}` : word; if (lines.length && ctx.measureText(joined).width <= 240) lines[lines.length - 1] = joined; else lines.push(word); }
          const width = Math.min(innerWidth - 16, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 38), height = lines.length * 18 + 10;
          const left = Math.max(4, Math.min(x - 13, innerWidth - width - 4));
          const up = y - height + 13 >= 0 ? y - height + 13 : y - 13;
          ctx.fillStyle = color; ctx.strokeStyle = '#fffc'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.roundRect(left, up, width, height, 8); ctx.stroke(); ctx.fill();
          ctx.fillStyle = m.color === 'yellow' ? '#000' : '#fff'; ctx.textAlign = 'left';
          ctx.fillText(m.id, left + 9, up + 14); lines.forEach((l, i) => ctx.fillText(l, left + 28, up + 14 + i * 18, width - 34));
        } else {
          ctx.fillStyle = color; ctx.strokeStyle = '#fffc'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.stroke(); ctx.fill();
          ctx.fillStyle = m.color === 'yellow' ? '#000' : '#fff'; ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(m.id, x, y + 0.5);
        }
      }
      ctx.restore();
    }
  }
  function paintMarks() {
    markLoop = 0;
    if (!marks.length && !draft && !marking) { layer?.remove(); markDrawn = ''; return; }
    if (!layer) {
      layer = document.createElement('phy-marks');
      markCanvas = document.createElement('canvas');
      markCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
      layer.attachShadow({ mode: 'closed' }).append(markCanvas);
      for (const [type, fn] of [['pointerdown', startDraft], ['pointermove', moveDraft], ['pointerup', endDraft]]) markCanvas.addEventListener(type, fn);
      markCanvas.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); });
    }
    if (!layer.isConnected) nativeAppend.call(document.documentElement, layer);
    layer.style.cssText = `all:initial;position:fixed;inset:0;z-index:2147483646;cursor:crosshair;touch-action:none;pointer-events:${marking ? 'auto' : 'none'}`;
    const now = JSON.stringify([innerWidth, innerHeight, devicePixelRatio, [...marks, draft].map((m) => m && [m.id, m.text, m.color, m.kind, spot(m)])]);
    if (now !== markDrawn) {
      markDrawn = now;
      const scale = devicePixelRatio || 1;
      markCanvas.width = innerWidth * scale; markCanvas.height = innerHeight * scale;
      const ctx = markCanvas.getContext('2d');
      ctx.scale(scale, scale);
      drawMarks(ctx);
    }
    markLoop = requestAnimationFrame(paintMarks); // Marks follow their elements as the page moves.
  }
  const marksChanged = () => { if (!markLoop) paintMarks(); };
  function addMark({ kind = 'box', by = 'agent', text = '', color = 'orange', el = null, x = 0, y = 0, width = 0, height = 0 }) {
    if (!KINDS.includes(kind)) throw new Error(`kind is ${KINDS.join(', ')}.`);
    if (!COLORS[color]) throw new Error(`color is ${Object.keys(COLORS).join(', ')}.`);
    if (marks.length >= 100) throw new Error('There are 100 marks already. Clear some first.');
    const box = el ? el.getBoundingClientRect() : { left: x, top: y, width, height };
    const item = { id: String(++markSeq), kind, by, color, text: clean(text, 300), el: el ? new WeakRef(el) : null, x: box.left + scrollX, y: box.top + scrollY, width: box.width, height: box.height };
    marks.push(item);
    marksChanged();
    return item;
  }
  const markInfo = (m) => {
    const el = m.el?.deref(), r = spot(m), round = (n) => Math.round(n);
    return { id: m.id, kind: m.kind, by: m.by, color: m.color, text: m.text, ...(el?.isConnected ? { element: describe(el) } : m.el ? { element: 'no longer on the page' } : {}), x: round(r.left), y: round(r.top), width: round(r.width), height: round(r.height) };
  };
  // The person draws: drag for a box, click for the thing under the pointer.
  function startDraft(event) { draft = { kind: 'box', color: 'blue', x: event.clientX + scrollX, y: event.clientY + scrollY, width: 0, height: 0 }; markCanvas.setPointerCapture(event.pointerId); }
  function moveDraft(event) { if (draft) { draft.width = event.clientX + scrollX - draft.x; draft.height = event.clientY + scrollY - draft.y; } }
  function endDraft(event) {
    if (!draft) return;
    const { x, y, width, height } = draft;
    draft = null;
    let item;
    if (Math.hypot(width, height) > 8) item = addMark({ by: 'person', color: 'blue', x: Math.min(x, x + width) - scrollX, y: Math.min(y, y + height) - scrollY, width: Math.abs(width), height: Math.abs(height) });
    else {
      layer.style.pointerEvents = 'none';
      const under = hitTest(event.clientX, event.clientY);
      layer.style.pointerEvents = 'auto';
      if (!under) return;
      item = addMark({ by: 'person', color: 'blue', el: under.closest(ACTIVE) || under });
    }
    tell('marked', { mark: item.id });
  }

  // ---------- Acting on the page ----------
  function mark(x, y, box) {
    if (!overlay) {
      overlay = document.createElement('phy-agent-mark');
      overlay.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
      overlay.attachShadow({ mode: 'closed' }).append(overlay.ring = document.createElement('div'));
    }
    document.documentElement.append(overlay);
    const b = box || { left: x - 14, top: y - 14, width: 28, height: 28 };
    overlay.ring.style.cssText = `position:absolute;box-sizing:border-box;left:${b.left - 3}px;top:${b.top - 3}px;width:${b.width + 6}px;height:${b.height + 6}px;border:3px solid #e8590c;border-radius:${box ? 8 : 99}px;box-shadow:0 0 0 2px #fff9`;
    overlay.ring.animate([{ opacity: 0, transform: 'scale(1.25)' }, { opacity: 1, transform: 'none', offset: 0.25 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 1100, fill: 'forwards' });
  }
  function hitTest(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
    return el;
  }
  function locate(args) {
    if (args.ref) {
      const el = byRef(args.ref);
      if (!shown(el)) throw new Error(`${args.ref} is hidden right now.`);
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const box = [...el.getClientRects()].find((r) => r.width && r.height) || el.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      const top = hitTest(x, y);
      const covered = top && top !== el && !el.contains(top) && !top.contains(el) && !el.shadowRoot?.contains(top) && top.closest('label')?.control !== el ? top : null;
      return { el, x, y, box, covered };
    }
    if (!Number.isFinite(args.x) || !Number.isFinite(args.y)) throw new Error('Give a ref from the snapshot, or x and y from a screenshot.');
    const el = hitTest(args.x, args.y);
    if (!el) throw new Error('That point is outside the visible page.');
    return { el, x: args.x, y: args.y };
  }
  const mouse = (el, type, x, y, extra = {}) => el.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: !/enter|leave/.test(type), cancelable: true, composed: true, view: window, clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType: 'mouse', ...extra }));
  function point(el, x, y) {
    for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) mouse(el, type, x, y);
  }
  // Browsers ignore focus() in a frame the person has not clicked, so remember where it would be
  // and send the events that menus and suggestion lists wait for.
  let focused = null;
  addEventListener('focusin', (event) => { if (event.isTrusted) focused = null; }, true);
  const focusedElement = () => (focused?.isConnected ? focused : document.activeElement) || document.body;
  function giveFocus(el) {
    const before = focusedElement();
    el?.focus({ preventScroll: true });
    const real = document.activeElement;
    if (before === el || real === el || el?.contains(real) && real !== document.body) { focused = null; return; }
    if (before !== document.body) for (const type of ['blur', 'focusout']) before.dispatchEvent(new FocusEvent(type, { bubbles: type === 'focusout', composed: true, relatedTarget: el }));
    focused = el;
    if (el) for (const type of ['focus', 'focusin']) el.dispatchEvent(new FocusEvent(type, { bubbles: type === 'focusin', composed: true }));
  }
  const focusOn = (el) => giveFocus(el.closest('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable="true"]'));
  function setValue(el, value) {
    const proto = el.localName === 'textarea' ? HTMLTextAreaElement : el.localName === 'select' ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value); // React watches the element's own setter.
  }
  const changed = (el, data) => { el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data, inputType: 'insertText' })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const KEY_CODES = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ' ': 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34, End: 35, Home: 36 };
  function pressKey(key, mods = {}) {
    const el = focusedElement();
    const code = KEY_CODES[key] || key.toUpperCase().charCodeAt(0);
    const init = { key, code: key === ' ' ? 'Space' : key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : key, keyCode: code, which: code, bubbles: true, cancelable: true, composed: true, ctrlKey: mods.ctrl, shiftKey: mods.shift, altKey: mods.alt, metaKey: mods.meta };
    const go = el.dispatchEvent(new KeyboardEvent('keydown', init)) && (key.length > 1 && key !== 'Enter' || el.dispatchEvent(new KeyboardEvent('keypress', init)));
    if (go && !mods.ctrl && !mods.alt && !mods.meta) defaultKey(el, key, mods);
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  }
  const isText = (el) => el.localName === 'textarea' || (el.localName === 'input' && !/^(checkbox|radio|button|submit|reset|range|file|color|image)$/.test(el.type));
  // Made-up key events do nothing by themselves, so do what the browser would.
  function defaultKey(el, key, { shift } = {}) {
    if (key === 'Enter' && el.localName === 'input') return el.form ? (el.form.requestSubmit(el.form.querySelector('[type="submit"], button:not([type])') || undefined)) : undefined;
    if ((key === 'Enter' && el.matches('a, button, summary')) || (key === ' ' && el.matches('button, summary, [type="checkbox"], [type="radio"]'))) return el.click();
    if (key === 'Tab') {
      const all = [...document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter((n) => !n.disabled && n.tabIndex >= 0 && shown(n) && n.getClientRects().length);
      const at = all.indexOf(el);
      return giveFocus(all[(at + (shift ? -1 : 1) + all.length) % all.length] || null);
    }
    if (isText(el) || el.isContentEditable) {
      if (key.length === 1 || (key === 'Enter' && el.localName !== 'input')) insert(el, key === 'Enter' ? '\n' : key);
      else if (key === 'Backspace' && isText(el)) { setValue(el, el.value.slice(0, -1)); changed(el, null); }
      else if (key === 'Backspace' || key === 'Delete') document.execCommand(key === 'Backspace' ? 'delete' : 'forwardDelete');
      return undefined;
    }
    const by = { ArrowDown: 60, ArrowUp: -60, PageDown: innerHeight * 0.9, PageUp: -innerHeight * 0.9, ' ': innerHeight * (shift ? -0.9 : 0.9), Home: -1e7, End: 1e7 }[key];
    if (by) scrollBy({ top: by, behavior: 'instant' });
    return undefined;
  }
  function insert(el, text) {
    if (!el.isContentEditable) { setValue(el, el.value + text); return changed(el, text); }
    const picked = getSelection();
    if (!el.contains(picked.anchorNode)) { picked.selectAllChildren(el); picked.collapseToEnd(); }
    const before = el.textContent;
    if (!document.execCommand('insertText', false, text) || (text && el.textContent === before)) { el.append(text); changed(el, text); }
    return undefined;
  }

  // ---------- Screenshot: draw what is visible onto a canvas ----------
  // A frame cannot photograph itself. This repaints boxes, text and pictures at their real places.
  async function screenshot({ quality = 0.8, frames: views = {} } = {}) {
    const width = innerWidth, height = innerHeight;
    if (!width || !height) throw new Error('The Browser window is not visible.');
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    const jobs = [], pictures = new Map();
    const whole = { left: 0, top: 0, right: width, bottom: height };
    const cut = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
    const empty = (r) => r.right - r.left < 0.5 || r.bottom - r.top < 0.5;
    const clear = (color) => !color || color === 'transparent' || /,\s*0\)$|\/\s*0\)$/.test(color);
    const want = (src) => { if (src && !pictures.has(src) && pictures.size < 40) pictures.set(src, null); return src; };
    let count = 0;
    (function walk(node, clip, z, alpha) {
      if (count > 12000) return;
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.data.trim() || !node.parentElement) return;
        const cs = getComputedStyle(node.parentElement);
        if (cs.visibility !== 'visible' || parseFloat(cs.fontSize) < 2) return;
        const range = document.createRange();
        for (const word of node.data.matchAll(/\S+/g)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          const r = range.getBoundingClientRect();
          if (empty(cut(r, clip))) continue;
          count++;
          const text = cs.textTransform === 'uppercase' ? word[0].toUpperCase() : cs.textTransform === 'lowercase' ? word[0].toLowerCase() : cs.textTransform === 'capitalize' ? word[0][0].toUpperCase() + word[0].slice(1) : word[0];
          jobs.push({ z, alpha, clip, kind: 'text', text, r, cs });
        }
        return;
      }
      if (node instanceof ShadowRoot) { for (const child of node.childNodes) walk(child, clip, z, alpha); return; }
      if (!(node instanceof Element) || node === overlay || node === layer || node.matches('script, style, noscript, template, head')) return;
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || Number(cs.opacity) <= 0.01) return;
      const r = node.getBoundingClientRect();
      const a = alpha * Number(cs.opacity);
      let level = z;
      if (cs.position !== 'static' || cs.zIndex !== 'auto') level = [...z, Number(cs.zIndex) || 0];
      if (cs.position === 'fixed') clip = whole;
      const see = !empty(cut(r, clip)) && cs.visibility === 'visible';
      count++;
      if (see) {
        const image = /url\("(.+?)"\)/.exec(cs.backgroundImage)?.[1];
        const color = clear(cs.backgroundColor) ? /gradient/.test(cs.backgroundImage) ? /(?:rgba?|oklch|lab|color)\([^)]*\)/.exec(cs.backgroundImage)?.[0] : null : cs.backgroundColor;
        const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) > 0;
        const mask = /url\("(.+?)"\)/.exec(cs.maskImage || cs.webkitMaskImage)?.[1];
        if (mask) { if (color) jobs.push({ z: level, alpha: a, clip, kind: 'mask', r, color, image: want(absolute(mask)) }); } else if (color || border || image) jobs.push({ z: level, alpha: a, clip, kind: 'box', r, cs, color, image: want(image && absolute(image)) });
        const view = node.localName === 'iframe' && views[attribute.call(node, 'data-phy-frame')];
        if (view) jobs.push({ z: level, alpha: a, clip, kind: 'image', r, cs, el: node, image: want(view), alt: 'Embedded page' });
        else if (node.localName === 'img') jobs.push({ z: level, alpha: a, clip, kind: 'image', r, cs, el: node, image: want(node.currentSrc || node.src), alt: node.alt });
        else if (node.localName === 'canvas' || node.localName === 'video') jobs.push({ z: level, alpha: a, clip, kind: 'image', r, cs, el: node, live: node.localName === 'canvas', image: want(node.poster), alt: node.localName });
        else if (node.localName === 'svg') {
          const copy = node.cloneNode(true);
          copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
          copy.setAttribute('width', r.width); copy.setAttribute('height', r.height);
          copy.style.color = cs.color;
          if (cs.fill !== 'rgb(0, 0, 0)') copy.style.fill = cs.fill;
          for (const use of copy.querySelectorAll('use')) { const id = use.getAttribute('href') || use.getAttribute('xlink:href'); const from = id?.startsWith('#') && safely(() => document.querySelector(id)); if (from) { const inner = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); if (from.getAttribute('viewBox')) inner.setAttribute('viewBox', from.getAttribute('viewBox')); inner.append(...from.cloneNode(true).childNodes); use.replaceWith(inner); } }
          jobs.push({ z: level, alpha: a, clip, kind: 'image', r, cs, image: want('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy))) });
          return;
        } else if (node.matches('input, textarea, select') && !/^(checkbox|radio|hidden|range|color|image)$/.test(node.type)) {
          const text = node.localName === 'select' ? node.selectedOptions[0]?.label : node.type === 'password' ? '•'.repeat(node.value.length) : node.value || node.placeholder;
          if (text) jobs.push({ z: level, alpha: a * (node.value ? 1 : 0.6), clip: cut(clip, r), kind: 'field', text: clean(text, 300), r, cs, center: /^(submit|button|reset)$/.test(node.type) });
        } else if (/^(checkbox|radio)$/.test(node.type) && node.localName === 'input') jobs.push({ z: level, alpha: a, clip, kind: 'check', r, on: node.checked, round: node.type === 'radio' });
      }
      const inner = /hidden|clip|auto|scroll/.test(cs.overflowX + cs.overflowY) && node !== document.body && node !== document.documentElement ? cut(clip, r) : clip;
      if (empty(inner)) return;
      for (const child of node.shadowRoot ? [node.shadowRoot] : node.localName === 'slot' && node.assignedNodes().length ? node.assignedNodes() : node.childNodes) walk(child, inner, level, a);
    })(document.documentElement, whole, [], 1);

    await Promise.race([
      Promise.all([...pictures.keys()].map(async (src) => {
        try {
          let blob;
          if (/^(data|blob):/.test(src)) blob = null;
          else { const reply = await ask('image', { url: src }); blob = new Blob([reply.body], { type: String(reply.headers['content-type'] || 'image/png').split(';')[0] }); }
          const img = new Image();
          img.src = blob ? URL.createObjectURL(blob) : src;
          await img.decode();
          pictures.set(src, img);
        } catch { /* drawn as an empty box */ }
      })),
      new Promise((resolve) => setTimeout(resolve, 7000)),
    ]);

    const order = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d; } return 0; };
    const paper = [getComputedStyle(document.body || document.documentElement).backgroundColor, getComputedStyle(document.documentElement).backgroundColor].find((c) => !clear(c)) || '#fff';
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, height);
    const picture = (img, r, fit) => {
      const w = img.naturalWidth || img.width || r.width, h = img.naturalHeight || img.height || r.height;
      if (fit !== 'cover' && fit !== 'contain') return ctx.drawImage(img, r.left, r.top, r.width, r.height);
      const s = fit === 'cover' ? Math.max(r.width / w, r.height / h) : Math.min(r.width / w, r.height / h);
      return ctx.drawImage(img, r.left + (r.width - w * s) / 2, r.top + (r.height - h * s) / 2, w * s, h * s);
    };
    const font = (cs) => { ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; ctx.fillStyle = cs.webkitTextFillColor || cs.color; ctx.textBaseline = 'alphabetic'; };
    for (const job of jobs.map((j, i) => ({ ...j, i })).sort((a, b) => order(a.z, b.z) || a.i - b.i)) {
      const { r, cs } = job;
      ctx.save();
      ctx.globalAlpha = job.alpha;
      ctx.beginPath(); ctx.rect(job.clip.left, job.clip.top, job.clip.right - job.clip.left, job.clip.bottom - job.clip.top); ctx.clip();
      try {
        if (job.kind === 'text') {
          font(cs);
          const m = ctx.measureText(job.text);
          const up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent;
          const y = r.top + (r.height - up - down) / 2 + up;
          ctx.fillText(job.text, r.left, y, r.width + 2);
          if (cs.textDecorationLine.includes('underline')) ctx.fillRect(r.left, y + 2, r.width, 1);
        } else if (job.kind === 'mask') {
          // An icon: a coloured box seen through a picture.
          const img = pictures.get(job.image);
          if (img) {
            const layer = new OffscreenCanvas(Math.max(1, Math.ceil(r.width * 2)), Math.max(1, Math.ceil(r.height * 2)));
            const on = layer.getContext('2d');
            const s = Math.min(layer.width / (img.naturalWidth || r.width), layer.height / (img.naturalHeight || r.height));
            const w = (img.naturalWidth || r.width) * s, h = (img.naturalHeight || r.height) * s;
            on.drawImage(img, (layer.width - w) / 2, (layer.height - h) / 2, w, h);
            on.globalCompositeOperation = 'source-in';
            on.fillStyle = job.color;
            on.fillRect(0, 0, layer.width, layer.height);
            ctx.drawImage(layer, r.left, r.top, r.width, r.height);
          }
        } else if (job.kind === 'field') {
          font(cs);
          ctx.textBaseline = 'middle';
          ctx.textAlign = job.center ? 'center' : 'left';
          ctx.fillText(job.text, job.center ? r.left + r.width / 2 : r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), cs.whiteSpace === 'pre-wrap' ? r.top + parseFloat(cs.paddingTop) + parseFloat(cs.fontSize) * 0.7 : r.top + r.height / 2);
        } else if (job.kind === 'check') {
          ctx.strokeStyle = '#555'; ctx.fillStyle = job.on ? '#1a66d6' : '#fff';
          ctx.beginPath(); ctx.roundRect(r.left, r.top, r.width, r.height, job.round ? r.width : 3); ctx.fill(); ctx.stroke();
        } else {
          const radius = Math.min(parseFloat(cs.borderTopLeftRadius) * (cs.borderTopLeftRadius.includes('%') ? r.width / 100 : 1) || 0, r.width / 2, r.height / 2);
          ctx.beginPath(); ctx.roundRect(r.left, r.top, r.width, r.height, radius);
          if (job.color) { ctx.fillStyle = job.color; ctx.fill(); }
          if (radius || job.kind === 'image' || job.image) { ctx.save(); ctx.clip(); }
          const img = job.live ? job.el : pictures.get(job.image);
          if (img) picture(img, r, job.kind === 'box' ? (/cover|contain/.exec(cs.backgroundSize)?.[0] ?? (/no-repeat/.test(cs.backgroundRepeat) ? 'contain' : 'cover')) : cs.objectFit);
          else if (job.kind === 'image' && r.width > 20 && r.height > 12) { ctx.fillStyle = '#8884'; ctx.fillRect(r.left, r.top, r.width, r.height); if (job.alt) { ctx.fillStyle = '#555'; ctx.font = '12px sans-serif'; ctx.fillText(clean(job.alt, 60), r.left + 6, r.top + 16, r.width - 12); } }
          if (radius || job.kind === 'image' || job.image) ctx.restore();
          for (const [side, x, y, w, h] of [['Top', r.left, r.top, r.width, 0], ['Bottom', r.left, r.bottom, r.width, 0], ['Left', r.left, r.top, 0, r.height], ['Right', r.right, r.top, 0, r.height]]) {
            const size = parseFloat(cs[`border${side}Width`]);
            if (!size || cs[`border${side}Style`] === 'none' || clear(cs[`border${side}Color`])) continue;
            ctx.fillStyle = cs[`border${side}Color`];
            if (radius) { ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = size; ctx.beginPath(); ctx.roundRect(r.left + size / 2, r.top + size / 2, r.width - size, r.height - size, radius); ctx.stroke(); break; }
            ctx.fillRect(side === 'Right' ? x - size : x, side === 'Bottom' ? y - size : y, w || size, h || size);
          }
        }
      } catch { /* leave this piece out */ }
      ctx.restore();
    }
    drawMarks(ctx);
    try {
      return { ...page(), image: canvas.toDataURL('image/jpeg', quality) };
    } catch {
      throw new Error('This page has content that cannot be captured. Use snapshot instead.');
    }
  }

  // ---------- Tools ----------
  /** A point on an embedded page is for that page to handle. */
  const inFrame = (el, x, y) => { const id = attribute.call(el, 'data-phy-frame'), r = el.getBoundingClientRect(); return id ? { into: id, x: x - r.left - el.clientLeft, y: y - r.top - el.clientTop } : null; };
  const tools = {
    info: () => ({ ...page(), textLength: clean(document.body?.innerText, 1e9).length }),
    snapshot({ ref: from, interactive_only, viewport_only, max_chars = 20000, offset = 0 } = {}) {
      const lines = outline(from ? byRef(from) : document.body || document.documentElement, { activeOnly: interactive_only, viewportOnly: viewport_only });
      const out = [];
      let size = 0, i = Math.max(0, offset);
      for (; i < lines.length && size + lines[i].length < max_chars; i++) { out.push(lines[i]); size += lines[i].length + 1; }
      return { ...page(), outline: out.join('\n'), ...(i < lines.length ? { next_offset: i, lines_left: lines.length - i } : {}) };
    },
    text({ ref: from, max_chars = 30000, offset = 0 } = {}) {
      const root = from ? byRef(from) : document.querySelector('main, [role="main"], article') || document.body;
      let text = root?.innerText || '';
      if (!from && text.length < 200) text = document.body?.innerText || '';
      const part = text.slice(offset, offset + max_chars);
      return { ...page(), text: part, ...(offset + part.length < text.length ? { next_offset: offset + part.length, length: text.length } : {}) };
    },
    find({ query, limit = 20 }) {
      const words = clean(query).toLowerCase();
      if (!words) throw new Error('Give some text to find.');
      const lines = outline(document.body).map((l) => l.trim().replace(/^- /, '')).filter((l) => l.toLowerCase().includes(words));
      return { url, matches: lines.slice(0, limit), total: lines.length };
    },
    has({ text, ref: target }) {
      if (target) { const el = refs.get(target)?.deref(); return Boolean(el?.isConnected && shown(el)); }
      return (document.body?.innerText || '').toLowerCase().includes(String(text).toLowerCase());
    },
    async click(args) {
      const { el, x, y, box, covered } = locate(args);
      const into = !args.ref && inFrame(el, x, y);
      if (into) return into;
      if (covered && !args.force) throw new Error(`Something else covers it: ${describe(covered.closest(ACTIVE) || covered)}. Deal with that first, or pass force: true.`);
      if (el.disabled) throw new Error('It is disabled.');
      const target = el;
      const what = describe(target.closest(ACTIVE) || target);
      mark(x, y, args.ref ? box : null);
      point(target, x, y);
      const right = args.button === 'right';
      for (let n = 1; n <= (args.double ? 2 : 1); n++) {
        const extra = { button: right ? 2 : 0, detail: n };
        mouse(target, 'pointerdown', x, y, { ...extra, buttons: right ? 2 : 1 });
        if (mouse(target, 'mousedown', x, y, { ...extra, buttons: right ? 2 : 1 })) focusOn(target);
        mouse(target, 'pointerup', x, y, extra);
        mouse(target, 'mouseup', x, y, extra);
        mouse(target, right ? 'contextmenu' : 'click', x, y, { ...extra, ctrlKey: Boolean(args.new_tab) });
      }
      if (args.double) mouse(target, 'dblclick', x, y, { detail: 2 });
      return { clicked: what };
    },
    hover(args) { const { el, x, y } = locate(args); const into = !args.ref && inFrame(el, x, y); if (into) return into; mark(x, y); point(el, x, y); return { over: describe(el.closest(ACTIVE) || el) }; },
    type({ ref: target, text, clear: wipe = true, submit }) {
      let el = target ? byRef(target) : focusedElement();
      if (el && !isText(el) && !el.isContentEditable) el = el.querySelector?.('input:not([type="hidden"]), textarea, [contenteditable=""], [contenteditable="true"]') || el;
      if (!el || !(isText(el) || el.isContentEditable)) throw new Error('That is not a text field.');
      if (el.type === 'password') throw new Error('Passwords cannot be entered here. The person can sign in with their own browser.');
      if (el.disabled || el.readOnly) throw new Error('That field cannot be changed.');
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      mark(0, 0, el.getBoundingClientRect());
      giveFocus(el);
      const value = String(text ?? '');
      if (el.isContentEditable) {
        if (wipe) getSelection().selectAllChildren(el);
        insert(el, value);
      } else {
        setValue(el, wipe ? value : el.value + value);
        changed(el, value);
        for (const type of ['keydown', 'keyup']) el.dispatchEvent(new KeyboardEvent(type, { key: value.at(-1) || 'Backspace', bubbles: true }));
      }
      const done = { typed_in: describe(el) };
      if (submit) pressKey('Enter');
      return done;
    },
    press({ key, ctrl, shift, alt, meta, times = 1 }) {
      const name = { space: ' ', esc: 'Escape', return: 'Enter', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }[String(key).toLowerCase()] || String(key);
      for (let i = 0; i < Math.min(50, times); i++) pressKey(name, { ctrl, shift, alt, meta });
      return { pressed: name, focused: focusedElement() !== document.body ? describe(focusedElement()) : null };
    },
    choose({ ref: target, value, checked }) {
      const el = byRef(target);
      if (el.localName === 'select') {
        const wanted = (Array.isArray(value) ? value : [value]).map((v) => clean(v).toLowerCase());
        const options = [...el.options].filter((o) => wanted.includes(clean(o.label).toLowerCase()) || wanted.includes(o.value.toLowerCase()));
        if (!options.length) throw new Error(`No such option. It has: ${[...el.options].slice(0, 50).map((o) => clean(o.label, 60)).join(', ')}`);
        if (el.multiple) for (const o of el.options) o.selected = options.includes(o); else el.selectedIndex = options[0].index;
        changed(el);
      } else if (/^(checkbox|radio)$/.test(el.type)) {
        if (el.checked !== (checked ?? true)) el.click();
      } else if (el.localName === 'input') { setValue(el, String(value)); changed(el); } else throw new Error('That is not a list, checkbox or slider. Click it instead.');
      mark(0, 0, el.getBoundingClientRect());
      return { set: describe(el) };
    },
    scroll({ ref: target, direction, pages = 0.8, to }) {
      let box = null;
      if (target) {
        const el = byRef(target);
        if (!direction && !to) { el.scrollIntoView({ block: 'center', behavior: 'instant' }); return page(); }
        for (let n = el; n && n !== document.body; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowY + getComputedStyle(n).overflowX) && (n.scrollHeight > n.clientHeight + 2 || n.scrollWidth > n.clientWidth + 2)) { box = n; break; }
      }
      const area = box || document.scrollingElement || document.documentElement;
      const h = box ? box.clientHeight : innerHeight, w = box ? box.clientWidth : innerWidth;
      if (to) area.scrollTo({ top: to === 'top' ? 0 : area.scrollHeight, behavior: 'instant' });
      else area.scrollBy({ top: { up: -h, down: h }[direction ?? 'down'] * pages || 0, left: { left: -w, right: w }[direction] * pages || 0, behavior: 'instant' });
      return { ...page(), ...(box ? { area: { y: Math.round(box.scrollTop), max_y: box.scrollHeight - box.clientHeight } } : {}) };
    },
    async run({ code: given }) {
      const code = adapt(given);
      const make = (body) => (0, eval)(`(async () => { ${body}\n})`);
      let fn;
      try { fn = make(`return (${code}\n);`); } catch { fn = make(code); }
      const value = await Promise.race([fn(), new Promise((_, no) => setTimeout(no, 20000, new Error('The script did not finish within 20 seconds.')))]);
      let text;
      try { text = value instanceof Element ? value.outerHTML : typeof value === 'string' ? value : JSON.stringify(value); } catch { text = String(value); }
      return { result: text === undefined ? null : text.slice(0, 50000), ...(text?.length > 50000 ? { truncated: true } : {}) };
    },
    screenshot,
    annotate({ id, ref: target, x, y, width = 0, height = 0, to_x, to_y, kind, text, color, by }) {
      if (id != null) {
        const item = marks.find((m) => m.id === String(id));
        if (!item) throw new Error(`There is no mark ${id}.`);
        if (kind != null && !KINDS.includes(kind)) throw new Error(`kind is ${KINDS.join(', ')}.`);
        if (color != null && !COLORS[color]) throw new Error(`color is ${Object.keys(COLORS).join(', ')}.`);
        if (kind != null) item.kind = kind;
        if (color != null) item.color = color;
        if (text != null) item.text = clean(text, 300);
        marksChanged();
        return markInfo(item);
      }
      if (target) {
        const el = byRef(target);
        if (!shown(el)) throw new Error(`${target} is hidden right now.`);
        const r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) el.scrollIntoView({ block: 'center', behavior: 'instant' });
        return markInfo(addMark({ kind, text, color, by, el }));
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Give a ref from the snapshot, or x and y from a screenshot.');
      if (Number.isFinite(to_x) && Number.isFinite(to_y)) return markInfo(addMark({ kind: kind || 'arrow', text, color, by, x, y, width: to_x - x, height: to_y - y }));
      if (kind === 'arrow') throw new Error('An arrow needs a ref, or x, y, to_x and to_y.');
      return markInfo(addMark({ kind: kind || (width && height ? 'box' : 'note'), text, color, by, x, y, width, height }));
    },
    marks: () => ({ marks: marks.map(markInfo) }),
    unmark({ id } = {}) {
      const before = marks.length;
      for (let i = marks.length - 1; i >= 0; i--) if (id == null || marks[i].id === String(id)) marks.splice(i, 1);
      if (id != null && before === marks.length) throw new Error(`There is no mark ${id}.`);
      marksChanged();
      return { removed: before - marks.length, left: marks.length };
    },
    marking({ on }) { marking = Boolean(on); draft = null; marksChanged(); return { on: marking }; },
    console({ level, query = '', limit = 50, clear: wipe = false }) {
      const words = String(query).toLowerCase();
      const found = logs.filter((l) => (!level || l.level === level) && l.text.toLowerCase().includes(words));
      const out = { url, messages: found.slice(-limit), total: found.length };
      if (wipe) logs.length = 0;
      return out;
    },
    network({ id, query = '', limit = 50 }) {
      if (id != null) {
        const call = calls.find((c) => c.id === Number(id));
        if (!call) throw new Error(`There is no request ${id}.`);
        return call;
      }
      const words = String(query).toLowerCase(), has = (name) => name.toLowerCase().includes(words);
      const files = performance.getEntriesByType('resource').filter((e) => isWeb(e.name) && has(e.name));
      return {
        url,
        requests: calls.filter((c) => has(c.url)).slice(-limit).map(({ headers, body, sent, ...rest }) => rest),
        files: files.slice(-limit).map((e) => ({ url: e.name, kind: e.initiatorType, ms: Math.round(e.duration), ...(e.responseStatus ? { status: e.responseStatus } : {}) })),
      };
    },
    embed({ frame, html, link }) {
      const el = frameFor(frame);
      if (!el) throw new Error('That embedded page is gone.');
      if (html != null) { el.srcdoc = html; return { ok: true }; }
      const a = document.createElement('a');
      a.href = link;
      a.textContent = `Open embedded page (${new URL(link).hostname})`;
      el.replaceWith(a);
      return { ok: false };
    },
    popstate({ url: next, state: value }) { url = next; state = value; dispatchEvent(new PopStateEvent('popstate', { state: value })); scrollToHash(new URL(next).hash); },
    scrollTo({ y }) { scrollTo(0, y); },
  };
  addEventListener('message', (event) => {
    if (event.source !== app || event.data?.browserApp !== config.key) return;
    event.stopImmediatePropagation();
    const { id, tool, args, reply, error, ok } = event.data;
    if (reply) {
      const entry = waiting.get(reply);
      waiting.delete(reply);
      if (entry) ok ? entry.resolve(event.data.result) : entry.reject(new Error(error));
      return;
    }
    Promise.resolve().then(() => tools[tool](args || {})).then(
      (result) => tell('result', { id, result }),
      (err) => tell('result', { id, error: String(err?.message || err) }));
  }, true);

  let lastTitle = null;
  const sayTitle = () => { if (document.title !== lastTitle) { lastTitle = document.title; tell('title', { title: lastTitle }); } };
  // All of the page is there now, though its own deferred scripts may still be loading.
  document.addEventListener('readystatechange', () => { if (document.readyState === 'interactive') tell('parsed'); });
  addEventListener('DOMContentLoaded', () => {
    sayTitle();
    if (document.head) new MutationObserver(sayTitle).observe(document.head, { childList: true, subtree: true, characterData: true });
    tell('ready');
    const { hash } = new URL(url);
    if (hash) scrollToHash(hash);
  });
  addEventListener('load', () => tell('loaded'));
  addEventListener('scroll', () => tell('scrolled', { y: scrollY }), { passive: true });
}
