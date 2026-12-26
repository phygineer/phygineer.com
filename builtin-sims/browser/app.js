'use strict';

// Browser: tabs, loading and the agent tools. Each page is fetched through the desktop, prepared by
// core.js and shown in a sandboxed srcdoc frame of its own, where assets/page.js does the clicking.
// Anything a page says is untrusted: messages count only from the frame of a known tab.
(() => {
  const { $, h, icon, toast, host, tools: serveTools, blobToDataUrl, fmtBytes } = Studio;
  const { toAddress, resolve, Jar, decode, preparePage, surveyPage, loadModules, useStandIn, isRobotCheck, searchWords } = BrowserCore;
  const jar = new Jar();
  const tabs = [];
  // Pages whose own scripts blank them here are shown without them; after two, so is the whole site.
  const wiped = new Map();
  const plainSites = new Set();
  let current = null, tabSeq = 0, callSeq = 0, agentPaused = false, agentCalls = 0, agentTimer = 0;
  let marks = [], marking = false, markNote = null;
  const agentSource = Studio.asset('assets/page.js').then((r) => r.text());
  const random = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const siteOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));

  // ---------- Tabs ----------
  function newTab({ select = true } = {}) {
    if (tabs.length >= 12) throw new Error('12 tabs are open. Close one first.');
    const tab = { id: `t${++tabSeq}`, entries: [], index: -1, title: '', frame: null, key: '', load: null, problem: null, scripts: true, waiting: new Map(), embeds: new Map(), y: 0 };
    tabs.push(tab);
    if (select || !current) current = tab;
    paint();
    return tab;
  }
  function closeTab(tab) {
    const at = tabs.indexOf(tab);
    if (at < 0) return;
    tabs.splice(at, 1);
    tab.load?.stop();
    dropFrame(tab);
    if (current === tab) current = tabs[Math.min(at, tabs.length - 1)] || null;
    if (!tabs.length) newTab(); else paint();
  }
  function selectTab(tab) { current = tab; paint(); }
  function dropFrame(tab) {
    tab.frame?.remove();
    tab.frame = null;
    for (const view of [tab, ...tab.embeds.values()]) {
      for (const entry of view.waiting.values()) entry.reject(new Error('The page changed before it could answer.'));
      view.waiting.clear();
    }
    tab.embeds.clear();
    if (markNote?.tab === tab) markNote = null;
  }
  const entryOf = (tab) => tab.entries[tab.index] || null;
  const urlOf = (tab) => entryOf(tab)?.url || '';
  const titleOf = (tab) => tab.title || siteOf(urlOf(tab)) || 'New tab';

  function paint() {
    $('#tabs').replaceChildren(...tabs.map((tab) => h('div', { class: 'tab-item', 'data-on': tab === current, title: titleOf(tab) },
      h('button', { class: 'pick', type: 'button', role: 'tab', 'aria-selected': String(tab === current), onclick: () => selectTab(tab) }, tab.load ? `Loading ${siteOf(tab.load.url)}…` : titleOf(tab)),
      h('button', { class: 'close', type: 'button', 'aria-label': `Close ${titleOf(tab)}`, onclick: () => closeTab(tab) }, icon('x')))));
    const tab = current, url = urlOf(tab);
    if (document.activeElement !== $('#address')) $('#address').value = tab.load?.url || url;
    $('#back').disabled = tab.index <= 0;
    $('#forward').disabled = tab.index >= tab.entries.length - 1;
    $('#reload').disabled = !url && !tab.load;
    $('#reload').title = tab.load ? 'Stop' : 'Reload';
    $('#reload').setAttribute('aria-label', $('#reload').title);
    $('#reload').replaceChildren(icon(tab.load ? 'x' : 'rotr'));
    const saved = marks.some((m) => m.url === url);
    $('#save').disabled = !url;
    $('#save').setAttribute('aria-pressed', String(saved));
    $('#save').title = saved ? 'Remove from bookmarks' : 'Add to bookmarks';
    $('#outside').disabled = !url;
    $('#mark').disabled = !tab.frame;
    $('#mark').setAttribute('aria-pressed', String(marking));
    $('#mark-bar').hidden = !marking || !tab.frame;
    $('#mark-help').hidden = Boolean(markNote);
    $('#mark-form').hidden = !markNote;
    $('#scripts').disabled = !url;
    $('#scripts span').textContent = tab.scripts ? "Turn off this page's scripts" : "Turn on this page's scripts";
    for (const t of tabs) t.frame?.toggleAttribute('data-on', t === tab && !t.problem);
    $('#start').hidden = Boolean(tab.frame || tab.problem);
    $('#problem').hidden = !tab.problem;
    if (tab.problem) {
      $('#problem-title').textContent = tab.problem.title;
      $('#problem-text').textContent = tab.problem.text;
      $('#problem-actions').replaceChildren(...(tab.problem.actions || []).map((a) => h('button', { type: 'button', class: `btn ${a.main ? 'primary' : ''}`, onclick: a.run }, a.label)));
    }
    Studio.progress(tab.load ? true : null);
    paintAgent();
  }
  function paintMarks() {
    $('#marks').replaceChildren(...marks.map((mark) => h('div', { class: 'mark' },
      h('button', { type: 'button', title: mark.url, onclick: () => open(current, mark.url) }, mark.title || siteOf(mark.url)),
      h('button', { type: 'button', 'aria-label': `Remove ${mark.title}`, onclick: () => { marks = marks.filter((m) => m !== mark); keepMarks(); } }, icon('x')))));
  }
  function keepMarks() { host.keep('bookmarks', JSON.stringify(marks)); paintMarks(); paint(); }

  // ---------- Loading ----------
  // A busy page can ask for hundreds of files, so they wait their turn here.
  let free = 12;
  const queue = [];
  async function fetchThroughHost(req) {
    if (free > 0) free--; else await new Promise((go) => queue.push(go));
    try { return await host.webFetch(req); } finally { const next = queue.shift(); if (next) next(); else free++; }
  }
  // Script files, read so that their uses of `location` can be adapted. These hosts let
  // any page read them, which saves the trip through the extension. Trying others would work too, but
  // Chrome reports each refusal as an error in the console.
  const OPEN_HOSTS = new Set(['cdn.jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com', 'ajax.googleapis.com', 'esm.sh', 'code.jquery.com']);
  const sources = new Map();
  function sourceOf(url, page, cookies) {
    const own = cookies && new URL(url).origin === new URL(page).origin, key = `${own ? 'own' : ''} ${url}`;
    if (!sources.has(key)) {
      if (sources.size > 400) sources.delete(sources.keys().next().value);
      sources.set(key, (async () => {
        if (OPEN_HOSTS.has(siteOf(url))) {
          const direct = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) }).catch(() => null);
          if (direct?.ok) return decode(await direct.arrayBuffer(), direct.headers.get('content-type') || '');
        }
        const reply = await request({ url, from: page, cookies: own });
        if (reply.status >= 400 || /html/.test(reply.headers['content-type'] || '')) throw new Error('Not a script.');
        return decode(reply.body, reply.headers['content-type'] || '');
      })().catch(() => { sources.delete(key); return null; }));
    }
    return sources.get(key);
  }
  const adaptedSource = async (url, page, cookies) => { const text = await sourceOf(url, page, cookies); const out = text == null ? null : useStandIn(text); return out === text ? null : out; };
  /** The script files a page starts with. What is not here within 10 seconds loads by itself, unadapted. */
  async function loadScripts(html, url, cookies) {
    const { classic, modules, imports } = surveyPage(html, { url });
    const files = new Map();
    let found = new Map();
    await Promise.race([wait(10000), Promise.all([
      ...classic.slice(0, 150).map(async (src) => { const code = await adaptedSource(src, url, cookies); if (code != null) files.set(src, code); }),
      modules.length ? loadModules(modules, { imports, read: (src) => sourceOf(src, url, cookies) }).then((out) => { found = out; }) : null,
    ])]);
    return { files: new Map(files), modules: found, imports };
  }
  /** One request with this tab's cookies, following redirects. */
  async function request({ url, method = 'GET', body = null, contentType = null, headers = {}, from = '', cookies = true, live = () => true }) {
    for (let hop = 0; hop < 12; hop++) {
      const cross = from && siteOf(from) !== siteOf(url);
      const all = { ...headers };
      if (contentType && body) all['content-type'] = contentType;
      if (from) { all.referer = new URL(from).origin + '/'; if (method !== 'GET' && method !== 'HEAD') all.origin = new URL(from).origin; }
      const reply = await fetchThroughHost({ url, method, headers: all, body: body || undefined, cookie: cookies ? jar.header(url, { crossSitePost: cross && method !== 'GET' }) : '' });
      if (!live()) return null;
      if (cookies) for (const line of reply.setCookies) jar.set(line, url);
      const next = reply.status >= 300 && reply.status < 400 && reply.headers.location ? resolve(reply.headers.location, url) : null;
      if (!next) return { ...reply, url };
      if (reply.status === 303 || (reply.status < 303 && method === 'POST')) { method = 'GET'; body = null; }
      // Never carry a sign-in header on to a different site.
      if (new URL(next).origin !== new URL(url).origin) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^authorization$/i.test(k)));
      url = next + (next.includes('#') || !url.includes('#') ? '' : '#' + url.split('#')[1]);
    }
    throw new Error('The site keeps redirecting.');
  }

  /**
   * Load an address into a tab. `how`: 'push' adds to its history, 'replace' and 'stay' do not.
   * Resolves when the page is ready to use; problems are shown in the tab, not thrown.
   */
  function open(tab, url, { how = 'push', method = 'GET', body = null, contentType = null, y = 0, refreshes = 0, scripts = null, from = urlOf(tab) } = {}) {
    tab.load?.stop();
    let stopped = false, finish;
    const done = new Promise((r) => { finish = r; });
    const load = tab.load = { url, done, finish, stop() { stopped = true; if (tab.load === load) tab.load = null; finish(); } };
    const live = () => !stopped && tab.load === load;
    tab.problem = null;
    paint();
    const record = (address) => {
      const entry = { url: address, doc: null, state: null, y: 0, post: method === 'POST' };
      if (how === 'push') { tab.entries.splice(tab.index + 1); tab.entries.push(entry); if (tab.entries.length > 60) tab.entries.shift(); tab.index = tab.entries.length - 1; } else tab.entries[Math.max(0, tab.index)] = entry;
      tab.index = Math.max(0, tab.index);
      return entry;
    };
    const fail = (title, text, actions = [], address = url) => {
      record(address);
      dropFrame(tab);
      tab.title = siteOf(address);
      tab.problem = { title, text, actions: [...actions, { label: 'Open in your own browser', run: () => openOutside(address) }] };
      tab.load = null;
      finish();
      paint();
    };
    const old = entryOf(tab);
    if (old && how === 'push') old.y = tab.y;
    (async () => {
      try {
        const reply = await request({ url, method, body, contentType, from: how === 'stay' ? '' : from, live, headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
        if (!reply || !live()) return;
        if (isRobotCheck(reply)) {
          return fail(`${siteOf(reply.url)} wants to check for robots`, 'That check needs more of a browser than this window has, so it cannot be passed here. The page should open in your own browser.', searchInstead(tab, url));
        }
        const type = String(reply.headers['content-type'] || '').toLowerCase();
        const attached = /^\s*attachment/i.test(reply.headers['content-disposition'] || '');
        let html = null;
        if (!attached && (/html/.test(type) || (!type && /^\s*</.test(decode(reply.body.slice(0, 200)))))) html = decode(reply.body, type);
        else if (!attached && /^(text\/|application\/(json|xml|javascript|[\w.+-]*\+(json|xml)))/.test(type)) html = `<title>${BrowserCore.escape(reply.url.split('/').pop() || siteOf(reply.url))}</title><pre style="white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 monospace;margin:16px">${BrowserCore.escape(decode(reply.body, type))}</pre>`;
        else if (!attached && /^image\/(png|jpe?g|gif|webp|avif|svg\+xml|bmp|x-icon)/.test(type)) html = `<title>Picture</title><body style="margin:0;display:grid;place-items:center;min-height:100vh"><img alt="Picture" style="max-width:100%" src="${await blobToDataUrl(new Blob([reply.body], { type: type.split(';')[0] }))}">`;
        if (!live()) return;
        if (html == null) {
          const name = fileName(reply);
          const blob = new Blob([reply.body], { type: type.split(';')[0] });
          tab.file = { url: reply.url, blob, name };
          return fail(name, `This is a file (${fmtBytes(blob.size)}), not a page.`, [{ label: 'Save to Files', main: true, run: () => saveFile(tab).then((r) => toast(`Saved ${r.path}`), (err) => toast(err.message, 'error')) }], reply.url);
        }
        if (reply.status >= 400 && html.trim().length < 40) return fail(`Error ${reply.status}`, `${siteOf(reply.url)} did not send this page.`, [], reply.url);
        const withScripts = scripts ?? !(plainSites.has(siteOf(reply.url)) || wiped.get(siteOf(reply.url))?.has(new URL(reply.url).pathname));
        const loaded = withScripts ? await loadScripts(html, reply.url, true) : null;
        show(tab, { reply, html, loaded, load, live, record, y, refreshes, scripts: withScripts, from, source: await agentSource });
      } catch (err) {
        if (!live()) return;
        if (err.code === 'ENOEXT' || err.code === 'EOLDEXT') {
          const missing = err.code === 'ENOEXT';
          return fail(missing ? 'This needs the Phygineer extension' : 'The Phygineer extension is out of date',
            missing ? 'Websites cannot load each other\'s pages, so a small extension does it on your own computer. In Chrome or Edge: download and unzip it, open chrome://extensions, turn on Developer mode, press Load unpacked and choose the folder. Then reload this whole page.'
              : 'Download it and replace the files in its folder with the new ones. Press the reload button on its card in chrome://extensions, then reload this whole page.',
            [{ label: 'Download the extension', main: true, run: () => openOutside(new URL('/extension.zip', document.baseURI).href) }]);
        }
        fail('This page did not open', err.message || 'Something went wrong.', [{ label: 'Try again', main: true, run: () => reload(tab) }]);
      }
    })();
    return done;
  }

  function show(tab, { reply, html, loaded, load, live, record, y, refreshes, scripts, from, source }) {
    if (!live()) return;
    const url = reply.url, key = random();
    const page = preparePage(html, { url, scripts, loaded, frames: true, agent: source, nonce: random(), config: { key, cookies: jar.header(url, { forScript: true }), referrer: from ? new URL(from).origin + '/' : '' } });
    const refresh = page.refresh || (reply.headers.refresh && BrowserCore.refreshTarget(reply.headers.refresh, url));
    if (refresh && refreshes < 5) { load.finish(); tab.load = null; return void open(tab, refresh, { how: 'push', refreshes: refreshes + 1, from: url }).then(load.finish); }
    dropFrame(tab);
    const entry = record(url);
    entry.doc = key;
    Object.assign(tab, { key, title: page.title, scripts, y: 0, file: null, reply: { status: reply.status, headers: reply.headers } });
    const frame = tab.frame = h('iframe', { title: page.title || siteOf(url), sandbox: 'allow-scripts allow-forms', allow: '', referrerpolicy: 'no-referrer' });
    let settled = false;
    const settle = () => {
      if (settled || tab.frame !== frame) return;
      settled = true;
      if (tab.load === load) tab.load = null;
      if (y) call(tab, 'scrollTo', { y }).catch(() => {});
      if (marking) call(tab, 'marking', { on: true }).catch(() => {});
      for (const { id, url: to } of page.embeds) loadEmbed(tab, id, to);
      load.finish();
      paint();
      if (scripts && page.textLength > 200) setTimeout(checkBlank, 2500);
    };
    // Some sites' scripts find an address they do not expect and wipe the page. Show it without them.
    const checkBlank = async () => {
      if (tab.frame !== frame || tab.load) return;
      const info = await call(tab, 'info', {}, 3000).catch(() => null);
      if (!info || tab.frame !== frame || tab.load || info.textLength > page.textLength * 0.15) return;
      const site = siteOf(url), pages = wiped.get(site) || new Set();
      wiped.set(site, pages.add(new URL(url).pathname));
      if (pages.size > 1) plainSites.add(site);
      toast("This page's scripts don't work here, so it is shown without them");
      const again = tab.load = { url, stop() { if (tab.load === again) tab.load = null; again.finish(); } };
      again.done = new Promise((r) => { again.finish = r; });
      show(tab, { reply, html, loaded: null, load: again, live: () => tab.load === again, record: () => (tab.entries[tab.index] = { ...entry, url }), y: 0, refreshes, scripts: false, from, source });
    };
    tab.onParsed = () => setTimeout(settle, 1500);
    tab.onReady = () => setTimeout(settle, 150);
    tab.onLoaded = settle;
    setTimeout(settle, 12000);
    frame.addEventListener('load', () => { if (tab.frame === frame) checkMoved(tab, frame); });
    frame.srcdoc = page.html;
    $('#pages').append(frame);
    paint();
  }

  /** Load a page embedded in this tab's page into its place there. It gets no cookies, as the page around it could read them. */
  function loadEmbed(tab, id, url, req = {}) {
    const frame = tab.frame;
    if (!frame || (tab.embeds.size >= 12 && !tab.embeds.has(id))) return;
    const old = tab.embeds.get(id);
    for (const entry of old?.waiting.values() || []) entry.reject(new Error('The page changed before it could answer.'));
    const view = { tab, id, url, key: random(), win: null, waiting: new Map(), title: '' };
    tab.embeds.set(id, view);
    const current = () => tab.frame === frame && tab.embeds.get(id) === view;
    const opened = new Promise((ready) => { view.onReady = ready; });
    view.load = (async () => {
      try {
        const reply = await request({ url, from: urlOf(tab), ...req, cookies: false, live: current, headers: { accept: 'text/html,*/*;q=0.8' } });
        if (!reply || !current()) return;
        if (!/html/i.test(reply.headers['content-type'] || '')) throw new Error('Not a page.');
        view.url = reply.url;
        const html = decode(reply.body, reply.headers['content-type']);
        const loaded = tab.scripts ? await loadScripts(html, reply.url, false) : null;
        if (!current()) return;
        const page = preparePage(html, { url: reply.url, scripts: tab.scripts, loaded, agent: await agentSource, nonce: random(), config: { key: view.key, embedded: id, cookies: '', referrer: new URL(urlOf(tab)).origin + '/' } });
        view.title = page.title;
        await call(tab, 'embed', { frame: id, html: page.html });
        await Promise.race([opened, wait(8000)]);
      } catch {
        if (!current()) return;
        tab.embeds.delete(id);
        call(tab, 'embed', { frame: id, link: url }).catch(() => {});
      } finally { view.load = null; }
    })();
  }

  /** A button that repeats a search on the search engine that works here. */
  const searchInstead = (tab, url) => { const words = searchWords(url); return words ? [{ label: 'Search here instead', main: true, run: () => open(tab, toAddress(words), { from: '' }) }] : []; };

  const fileName = (reply) => {
    const header = String(reply.headers['content-disposition'] || '');
    let name = /filename\*=(?:utf-8|iso-8859-1)''([^;]+)/i.exec(header)?.[1] || /filename="?([^";]+)/i.exec(header)?.[1] || new URL(reply.url).pathname.split('/').pop() || 'download';
    try { name = decodeURIComponent(name); } catch { /* keep as sent */ }
    return name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'download';
  };
  async function saveFile(tab) {
    if (!tab.file) throw new Error('This tab is not showing a file.');
    const { blob, name } = tab.file;
    return Studio.saveResult(blob, name);
  }
  const reload = (tab) => (urlOf(tab) ? open(tab, urlOf(tab), { how: 'stay', y: tab.y }) : null);
  function go(tab, n) {
    const target = tab.entries[tab.index + n];
    if (!target || !n) return null;
    const here = entryOf(tab);
    here.y = tab.y;
    tab.index += n;
    // The page moved within itself (pushState or #), so it moves back the same way.
    if (target.doc && target.doc === here.doc && target.doc === tab.key && tab.frame && !tab.problem) {
      call(tab, 'popstate', { url: target.url, state: target.state }).catch(() => {});
      paint();
      return Promise.resolve();
    }
    return open(tab, target.url, { how: 'stay', y: target.y });
  }
  function openOutside(url) {
    const link = h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', hidden: true });
    document.body.append(link);
    link.click();
    link.remove();
  }

  // ---------- Messages from pages ----------
  function call(tab, tool, args = {}, timeout = 25000) {
    const target = tab.win || tab.frame?.contentWindow;
    if (tab.tab && !target) return Promise.reject(new Error('That embedded page is not ready.'));
    if (!target) return Promise.reject(new Error(tab.problem ? `${tab.problem.title}: ${tab.problem.text}` : 'This tab is empty. Use navigate first.'));
    return new Promise((done, reject) => {
      const id = ++callSeq;
      const timer = setTimeout(() => { tab.waiting.delete(id); reject(new Error('The page did not answer in time.')); }, timeout);
      const end = (fn) => (value) => { clearTimeout(timer); fn(value); };
      tab.waiting.set(id, { resolve: end(done), reject: end(reject) });
      target.postMessage({ browserApp: tab.key, id, tool, args }, '*');
    });
  }
  /** A request made by a page. Cookies go only to the page's own address, as another site's would be readable here. */
  async function pageRequest(view, data) {
    const page = view.tab ? view.url : urlOf(view), url = resolve(data.url, page);
    if (!url) throw new Error('That address cannot be loaded.');
    const own = new URL(url).origin === new URL(page).origin;
    const image = data.type === 'image';
    const reply = await request({
      url, from: page, cookies: own && !view.tab && data.credentials !== 'omit',
      ...(image ? { headers: { accept: 'image/*,*/*;q=0.5' } } : { method: String(data.method || 'GET').toUpperCase(), headers: data.headers && typeof data.headers === 'object' ? data.headers : {}, body: data.body instanceof ArrayBuffer ? data.body : null }),
    });
    return { status: reply.status, headers: reply.headers, body: reply.body, url: reply.url };
  }
  addEventListener('message', (event) => {
    const data = event.data;
    let view = tabs.find((t) => t.frame && t.frame.contentWindow === event.source);
    // An embedded page is known by the key it was given, and from then on by its window too.
    if (!view && data?.browser) for (const t of tabs) for (const e of t.embeds.values()) if (e.key === data.browser && (!e.win || e.win === event.source)) { e.win = event.source; view = e; }
    if (!view) return;
    event.stopImmediatePropagation(); // Nothing else in this app listens to pages.
    if (!data || typeof data !== 'object' || data.browser !== view.key) return;
    const tab = view.tab || view, page = view.tab ? view.url : urlOf(tab);
    const webUrl = (value) => (typeof value === 'string' && value.length < 16000 ? resolve(value, page) : null);
    if (view.tab && !['result', 'fetch', 'image', 'script', 'module', 'navigate', 'history', 'ready', 'title', 'password', 'outside'].includes(data.type)) return;
    switch (data.type) {
      case 'result': {
        const entry = view.waiting.get(data.id);
        view.waiting.delete(data.id);
        if (entry) data.error != null ? entry.reject(new Error(String(data.error).slice(0, 2000))) : entry.resolve(data.result);
        break;
      }
      case 'fetch':
      case 'image':
      case 'script':
      case 'module': {
        const { key } = view, { frame } = tab, target = event.source;
        const answer = (msg, transfer = []) => { if (tab.frame === frame && view.key === key) target.postMessage({ browserApp: key, reply: data.id, ...msg }, '*', transfer); };
        const refuse = (err) => answer({ ok: false, error: String(err.message) });
        if (data.type === 'fetch' || data.type === 'image') { pageRequest(view, data).then((result) => answer({ ok: true, result }, [result.body]), refuse); break; }
        const url = webUrl(data.url);
        if (!url) { refuse(new Error('That address cannot be loaded.')); break; }
        if (data.type === 'script') adaptedSource(url, page, !view.tab).then((result) => answer({ ok: true, result }), refuse);
        else loadModules([url], { known: Array.isArray(data.known) ? data.known.map(String) : [], read: (src) => sourceOf(src, page, !view.tab) }).then((out) => answer({ ok: true, result: [...out] }), refuse);
        break;
      }
      case 'embed': { const url = webUrl(data.url); if (url && /^f\d{1,4}$/.test(data.frame)) loadEmbed(tab, data.frame, url); break; }
      case 'marked': if (marking && tab === current) { markNote = { tab, id: String(data.mark) }; $('#mark-text').value = ''; paint(); $('#mark-text').focus(); } break;
      case 'navigate': {
        const url = webUrl(data.url);
        if (!url) break;
        const post = data.method === 'POST' && data.body instanceof ArrayBuffer ? { method: 'POST', body: data.body, contentType: String(data.contentType || 'application/x-www-form-urlencoded') } : {};
        if (view.tab && !data.newTab) { loadEmbed(tab, view.id, url, post); break; }
        try { open(data.newTab ? newTab() : tab, url, { ...post, from: page, how: data.replace ? 'replace' : 'push' }); } catch (err) { toast(err.message, 'error'); }
        break;
      }
      case 'history': {
        if (view.tab) { const to = webUrl(data.url); if (to && new URL(to).origin === new URL(page).origin) view.url = to; break; }
        const url = webUrl(data.url), here = entryOf(tab);
        if (!url || !here || new URL(url).origin !== new URL(here.url).origin) break;
        const entry = { ...here, url, state: data.state ?? null };
        if (data.replace) tab.entries[tab.index] = entry;
        else { tab.entries.splice(tab.index + 1); tab.entries.push(entry); if (tab.entries.length > 60) tab.entries.shift(); tab.index = tab.entries.length - 1; }
        paint();
        break;
      }
      case 'go': go(tab, Math.sign(Number(data.n)) || 0); break;
      case 'reload': reload(tab); break;
      case 'cookie': if (urlOf(tab) && String(data.line).length < 5000) jar.set(String(data.line), urlOf(tab), { fromScript: true }); break;
      case 'title': if (view.tab) { view.title = String(data.title || '').slice(0, 200); break; } tab.title = String(data.title || '').slice(0, 200); paint(); break;
      case 'scrolled': tab.y = Number(data.y) || 0; break;
      case 'parsed': tab.onParsed?.(); break;
      case 'ready': view.onReady?.(); break;
      case 'loaded': tab.onLoaded?.(); break;
      case 'password': tab.notice = 'The form was not sent: it asks for a password, and signing in is not supported here.'; toast('Signing in is not supported here. Use your own browser.', null, { label: 'Open there', run: () => openOutside(page) }); break;
      case 'outside': toast('That link opens another app, which is not supported here'); break;
    }
  }, true);
  // A script loaded from a file set the real location. The frame may not go there, and the browser
  // names only the site, not the whole address, so say what happened and offer what is possible.
  let blockedSite = '';
  document.addEventListener('securitypolicyviolation', (event) => {
    if (event.effectiveDirective === 'frame-src') blockedSite = resolve(event.blockedURI) || '';
  });
  async function checkMoved(tab, frame) {
    if (await call(tab, 'info', {}, 2500).then(() => true, () => false) || tab.frame !== frame) return;
    const site = blockedSite, url = urlOf(tab);
    blockedSite = '';
    dropFrame(tab);
    tab.problem = {
      title: 'This page moved on by itself',
      text: `Its script went to another address${site ? ` on ${siteOf(site)}` : ''}, and pages here cannot do that. You can show it without its scripts.`,
      actions: [
        ...searchInstead(tab, url),
        { label: 'Show without scripts', main: !searchWords(url), run: () => open(tab, url, { how: 'stay', scripts: false }) },
        ...(site ? [{ label: `Go to ${siteOf(site)}`, run: () => open(tab, site) }] : []),
        { label: 'Open in your own browser', run: () => openOutside(url) },
      ],
    };
    tab.load?.stop();
    paint();
  }

  // ---------- Controls ----------
  $('#go').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = $('#address').value;
    if (!text.trim()) return;
    const url = toAddress(text);
    if (!url) return toast('Only web addresses can be opened', 'error');
    $('#address').blur();
    open(current, url, { from: '' });
  });
  $('#address').addEventListener('focus', () => $('#address').select());
  $('#address').addEventListener('blur', () => paint());
  $('#address').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('#address').value = urlOf(current); $('#address').blur(); } });
  $('#new-tab').addEventListener('click', () => { try { newTab(); $('#address').focus(); } catch (err) { toast(err.message, 'error'); } });
  $('#back').addEventListener('click', () => go(current, -1));
  $('#forward').addEventListener('click', () => go(current, 1));
  $('#reload').addEventListener('click', () => { if (current.load) { current.load.stop(); paint(); } else reload(current); });
  $('#save').addEventListener('click', () => {
    const url = urlOf(current);
    marks = marks.some((m) => m.url === url) ? marks.filter((m) => m.url !== url) : [...marks, { url, title: titleOf(current).slice(0, 100) }].slice(-60);
    keepMarks();
  });
  $('#outside').addEventListener('click', () => openOutside(urlOf(current)));
  $('#scripts').addEventListener('click', () => {
    const site = siteOf(urlOf(current));
    if (current.scripts) plainSites.add(site); else { plainSites.delete(site); wiped.delete(site); }
    open(current, urlOf(current), { how: 'stay', scripts: !current.scripts });
  });
  function setMarking(on) {
    marking = on;
    markNote = null;
    for (const t of tabs) if (t.frame) call(t, 'marking', { on }).catch(() => {});
    paint();
  }
  $('#mark').addEventListener('click', () => setMarking(!marking));
  $('#mark-done').addEventListener('click', () => setMarking(false));
  $('#mark-clear').addEventListener('click', () => { markNote = null; call(current, 'unmark').catch((err) => toast(err.message, 'error')); paint(); });
  $('#mark-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const { tab, id } = markNote, text = $('#mark-text').value.trim();
    markNote = null;
    if (text) call(tab, 'annotate', { id, text }).catch((err) => toast(err.message, 'error'));
    paint();
  });
  $('#forget').addEventListener('click', () => { jar.clear(); toast('Cookies forgotten'); });
  addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    if (e.key === 'l') { e.preventDefault(); $('#address').focus(); }
  });

  // ---------- Agent ----------
  function paintAgent() {
    const button = $('#agent');
    button.hidden = !agentCalls && !agentPaused && !agentTimer;
    button.classList.toggle('busy', agentCalls > 0);
    button.setAttribute('aria-pressed', String(agentPaused));
    button.title = agentPaused ? 'Let the agent use the browser again' : 'Stop the agent from using the browser';
    button.replaceChildren(icon(agentPaused ? 'play' : 'robot'), h('span', {}, agentPaused ? 'Agent paused' : 'Pause agent'));
    button.setAttribute('aria-label', button.title);
  }
  $('#agent').addEventListener('click', () => { agentPaused = !agentPaused; if (agentPaused) for (const t of tabs) t.load?.stop(); paint(); });

  const summary = (tab) => ({
    tab: tab.id, url: tab.load?.url || urlOf(tab), title: tab.title, loading: Boolean(tab.load),
    ...(tab.scripts ? {} : { page_scripts: 'off' }),
    ...(tab.problem ? { problem: `${tab.problem.title}: ${tab.problem.text}` } : {}),
    ...(tab.file ? { file: { name: tab.file.name, size: tab.file.blob.size } } : {}),
  });
  function pickTab(id) {
    if (!id) return current;
    const tab = tabs.find((t) => t.id === id);
    if (!tab) throw new Error(`There is no tab ${id}. Open tabs: ${tabs.map((t) => t.id).join(', ')}.`);
    return tab;
  }
  /** The page a tool is for: the tab's own, or one embedded in it, named by frame or by its refs. */
  function pickView({ tab, frame, ref } = {}) {
    const target = pickTab(tab), id = frame || /^\[?(f\d+):/.exec(ref || '')?.[1];
    if (!id) return target;
    const view = target.embeds.get(id);
    if (!view) throw new Error(`There is no embedded page ${id} here. ${target.embeds.size ? `There is ${[...target.embeds.keys()].join(', ')}.` : 'This page has none.'}`);
    return view;
  }
  async function loaded(tab, ms = 25000) {
    if (tab.tab) { await Promise.race([tab.load, wait(ms)]); return; }
    const end = Date.now() + ms;
    while (tab.load && Date.now() < end) await Promise.race([tab.load.done, wait(Math.max(0, end - Date.now()))]);
  }
  /** Do something on a page, then report where that led: the same page, a new one, or a new tab. */
  async function act(view, tool, args) {
    const tab = view.tab || view;
    await loaded(view);
    const before = urlOf(tab), known = new Set(tabs);
    tab.notice = null;
    let result;
    // A click can replace the page before it answers; that is success.
    try { result = await call(view, tool, args); } catch (err) { if (!tab.load && !/page changed/.test(err.message)) throw err; result = {}; }
    if (result?.into) return act(pickView({ tab: tab.id, frame: result.into }), tool, { ...args, x: result.x, y: result.y });
    await wait(250);
    await loaded(tab);
    if (view.tab && tab.embeds.has(view.id)) await loaded(tab.embeds.get(view.id));
    const opened = tabs.find((t) => !known.has(t));
    if (opened) await loaded(opened);
    return { ...result, ...(view.tab ? { frame: view.id, frame_url: tab.embeds.get(view.id)?.url } : {}), ...summary(tab), changed_address: urlOf(tab) !== before, ...(opened ? { opened_tab: summary(opened) } : {}), ...(tab.notice ? { notice: tab.notice } : {}) };
  }
  const readPage = async (view, tool, args) => { await loaded(view); return { tab: (view.tab || view).id, ...(view.tab ? { frame: view.id } : {}), ...await call(view, tool, args) }; };
  /** Run a tool on a page and every page embedded in it that answers. */
  const everywhere = async (tab, tool, args) => {
    await loaded(tab);
    const inside = await Promise.all([...tab.embeds.values()].map((view) => (view.win ? call(view, tool, args, 4000).then((result) => ({ frame: view.id, ...result }), () => null) : null)));
    return [await call(tab, tool, args), ...inside.filter(Boolean)];
  };

  const api = {
    tabs({ action = 'list', tab } = {}) {
      if (action === 'new') newTab();
      else if (action === 'select') selectTab(pickTab(tab));
      else if (action === 'close') closeTab(pickTab(tab));
      else if (action !== 'list') throw new Error('action is list, new, select or close.');
      return { current: current.id, tabs: tabs.map(summary) };
    },
    async navigate({ url, tab, new_tab, page_scripts } = {}) {
      const address = toAddress(url);
      if (!address) throw new Error('Give a web address, or words to search for.');
      const target = new_tab ? newTab() : pickTab(tab);
      selectTab(target);
      open(target, address, { from: '', scripts: page_scripts ?? null });
      await loaded(target, 40000);
      return summary(target);
    },
    async history({ action, tab } = {}) {
      const target = pickTab(tab);
      if (action === 'reload') reload(target);
      else if (!go(target, { back: -1, forward: 1 }[action] || 0)) throw new Error(`There is no page to go ${action} to.`);
      await loaded(target);
      return summary(target);
    },
    snapshot: ({ tab, frame, ...args } = {}) => readPage(pickView({ tab, frame, ref: args.ref }), 'snapshot', args),
    read_text: ({ tab, frame, ...args } = {}) => readPage(pickView({ tab, frame, ref: args.ref }), 'text', args),
    async find({ tab, frame, ...args } = {}) {
      if (frame) return readPage(pickView({ tab, frame }), 'find', args);
      const target = pickTab(tab);
      await loaded(target);
      // Embedded pages come after the page itself. Wait a little, and say which are still missing.
      const loading = () => [...target.embeds.values()].filter((view) => view.load);
      await Promise.race([Promise.all(loading().map((view) => view.load)), wait(5000)]);
      const missing = loading().map((view) => view.id);
      const [main, ...inside] = await everywhere(target, 'find', args);
      return { tab: target.id, ...main, ...(missing.length ? { still_loading: missing } : {}), ...(inside.some((r) => r.total) ? { in_embedded_pages: inside.filter((r) => r.total) } : {}) };
    },
    async screenshot({ tab } = {}) { const target = pickTab(tab); if (target !== current) { selectTab(target); await wait(100); } 
      await loaded(target);
      const views = {};
      await Promise.all([...target.embeds.values()].map(async (view) => { if (view.win) views[view.id] = await call(view, 'screenshot', {}, 9000).then((r) => r.image, () => undefined); }));
      return readPage(target, 'screenshot', { frames: views });
    },
    click: ({ tab, frame, ...args } = {}) => act(pickView({ tab, frame, ref: args.ref }), 'click', args),
    hover: ({ tab, frame, ...args } = {}) => act(pickView({ tab, frame, ref: args.ref }), 'hover', args),
    type: ({ tab, frame, ...args } = {}) => act(pickView({ tab, frame, ref: args.ref }), 'type', args),
    press_key: ({ tab, frame, ...args } = {}) => act(pickView({ tab, frame, ref: args.ref }), 'press', args),
    set_field: ({ tab, frame, ...args } = {}) => act(pickView({ tab, frame, ref: args.ref }), 'choose', args),
    scroll: ({ tab, frame, ...args } = {}) => readPage(pickView({ tab, frame, ref: args.ref }), 'scroll', args),
    async wait_for({ tab, text, ref, gone = false, seconds = 10 } = {}) {
      const target = pickTab(tab), view = pickView({ tab, ref }), end = Date.now() + Math.min(40, Math.max(0, seconds)) * 1000;
      if (!text && !ref) { await wait(Math.max(0, end - Date.now())); await loaded(target); return summary(target); }
      while (Date.now() < end) {
        await loaded(target, end - Date.now());
        if (await call(view, 'has', { text, ref }, 5000).catch(() => gone) !== gone) return { found: !gone, ...summary(target) };
        await wait(300);
      }
      throw new Error(`Still waiting for ${JSON.stringify(text || ref)} to ${gone ? 'go' : 'show'} after ${seconds} seconds.`);
    },
    run_script: ({ tab, frame, code } = {}) => act(pickView({ tab, frame }), 'run', { code: String(code ?? '') }),
    annotate: ({ tab, frame, ...args } = {}) => readPage(pickView({ tab, frame, ref: args.ref }), 'annotate', { ...args, by: 'agent' }),
    async annotations({ tab, frame, action = 'list', id } = {}) {
      if (action !== 'list' && action !== 'clear') throw new Error('action is list or clear.');
      const target = pickTab(tab);
      if (action === 'clear' && (id != null || frame)) return readPage(pickView({ tab, frame }), 'unmark', { id });
      const [main, ...inside] = await everywhere(target, action === 'list' ? 'marks' : 'unmark', {});
      return { tab: target.id, ...main, ...(action === 'list' && inside.some((r) => r.marks.length) ? { in_embedded_pages: inside.filter((r) => r.marks.length) } : {}) };
    },
    console: ({ tab, frame, ...args } = {}) => readPage(pickView({ tab, frame }), 'console', args),
    async network({ tab, frame, ...args } = {}) {
      const view = pickView({ tab, frame }), result = await readPage(view, 'network', args);
      return args.id == null && !view.tab && view.reply ? { page: view.reply, ...result } : result;
    },
    async save_file({ tab } = {}) { return saveFile(pickTab(tab)); },
  };
  serveTools(Object.fromEntries(Object.entries(api).map(([name, fn]) => [name, async (args) => {
    if (agentPaused) throw new Error('The person paused agent control of the Browser. Ask them before trying again.');
    agentCalls++;
    clearTimeout(agentTimer);
    paintAgent();
    try { return await fn(args ?? {}); } finally {
      agentCalls--;
      agentTimer = setTimeout(() => { agentTimer = 0; paintAgent(); }, 60000);
      paintAgent();
    }
  }])));

  newTab();
  host.recall('bookmarks').then((text) => {
    try { marks = JSON.parse(text || '[]').filter((m) => m && resolve(m.url)); } catch { marks = []; }
    paintMarks();
    paint();
  });
})();
