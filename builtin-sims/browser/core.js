'use strict';

// Browser: addresses, cookies and page preparation. No network and no state besides the jar.
(() => {
  // The big search engines answer this app with a robot check or with useless results.
  const SEARCH = 'https://marginalia-search.com/search?query=';

  /** What a person typed, as an address: a URL, a bare domain, or words to search for. */
  function toAddress(text) {
    const value = String(text ?? '').trim();
    if (!value) return null;
    if (/^https?:\/\//i.test(value)) { try { return new URL(value).href; } catch { return null; } }
    // "localhost:3000" is an address, "note: buy milk" is not.
    const looksLikeHost = /^(?:localhost|\[[\da-f:]+\]|[^\s/?#:@]+\.[^\s/?#:@.]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#]\S*)?$/i;
    if (looksLikeHost.test(value)) { try { return new URL('https://' + value).href; } catch { /* a search */ } }
    if (/^[a-z][a-z\d+.-]*:\S/i.test(value) && /^(?:javascript|data|file|blob|about|ftp|mailto|tel|view-source|chrome):/i.test(value)) return null;
    return SEARCH + encodeURIComponent(value);
  }

  /** Absolute http(s) address of a link on a page, or null. */
  function resolve(href, base) {
    try {
      const url = new URL(href, base);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
    } catch { return null; }
  }
  const sameDocument = (a, b) => a.split('#')[0] === b.split('#')[0];

  // ---------- Cookies: kept in memory while the app is open, per site ----------
  const SHARED_SUFFIX = /^(?:(?:co|com|net|org|gov|edu|ac|or|ne|go)\.[a-z]{2}|github\.io|gitlab\.io|pages\.dev|workers\.dev|vercel\.app|netlify\.app|web\.app|blogspot\.com|herokuapp\.com)$/;
  const within = (host, domain) => host === domain || (host.endsWith('.' + domain) && !/^[\d.]+$/.test(host));

  class Jar {
    constructor(now = () => Date.now()) { this.items = new Map(); this.now = now; }

    set(line, address, { fromScript = false } = {}) {
      const url = new URL(address);
      const [pair, ...attributes] = String(line).split(';');
      const at = pair.indexOf('=');
      const name = pair.slice(0, at).trim(), value = pair.slice(at + 1).trim();
      if (at < 1 || !name || pair.length > 4096) return false;
      const cookie = { name, value, domain: url.hostname, hostOnly: true, path: url.pathname.replace(/\/[^/]*$/, '') || '/', expires: Infinity, secure: false, httpOnly: false, sameSite: 'lax' };
      let maxAge = null;
      for (const part of attributes) {
        const [key, ...rest] = part.split('=');
        const text = rest.join('=').trim();
        switch (key.trim().toLowerCase()) {
          case 'domain': {
            const domain = text.replace(/^\./, '').toLowerCase();
            if (!domain || domain === url.hostname) { cookie.hostOnly = !domain; break; }
            if (!domain.includes('.') || SHARED_SUFFIX.test(domain) || !within(url.hostname, domain)) return false;
            Object.assign(cookie, { domain, hostOnly: false });
            break;
          }
          case 'path': if (text.startsWith('/')) cookie.path = text; break;
          case 'max-age': if (/^-?\d+$/.test(text)) maxAge = Number(text); break;
          case 'expires': { const time = Date.parse(text); if (!Number.isNaN(time)) cookie.expires = time; break; }
          case 'secure': cookie.secure = true; break;
          case 'httponly': cookie.httpOnly = true; break;
          case 'samesite': cookie.sameSite = text.toLowerCase(); break;
        }
      }
      if (maxAge != null) cookie.expires = this.now() + maxAge * 1000;
      if (cookie.secure && url.protocol !== 'https:') return false;
      const key = [cookie.domain, cookie.path, name].join('\n');
      if (fromScript && (cookie.httpOnly || this.items.get(key)?.httpOnly)) return false;
      this.items.delete(key);
      if (cookie.expires > this.now()) this.items.set(key, cookie);
      if (this.items.size > 3000) this.items.delete(this.items.keys().next().value);
      return true;
    }

    /** The Cookie header for an address. `crossSitePost` leaves out cookies meant for same-site use. */
    header(address, { forScript = false, crossSitePost = false } = {}) {
      const url = new URL(address);
      const out = [];
      for (const [key, c] of this.items) {
        if (c.expires <= this.now()) { this.items.delete(key); continue; }
        if (c.hostOnly ? url.hostname !== c.domain : !within(url.hostname, c.domain)) continue;
        if (url.pathname !== c.path && !url.pathname.startsWith(c.path.endsWith('/') ? c.path : c.path + '/')) continue;
        if ((c.secure && url.protocol !== 'https:') || (forScript && c.httpOnly) || (crossSitePost && c.sameSite !== 'none')) continue;
        out.push(c);
      }
      return out.sort((a, b) => b.path.length - a.path.length).map((c) => `${c.name}=${c.value}`).join('; ');
    }
    clear() { this.items.clear(); }
    get size() { return this.items.size; }
  }

  /**
   * Whether a site answered with a check for robots. Those cannot be passed here: they need
   * parts of a browser that a sandboxed page does not have.
   */
  function isRobotCheck({ url, status, headers = {} }) {
    const { hostname, pathname } = new URL(url);
    return /challenge/i.test(headers['cf-mitigated'] || '')
      || (/(?:^|\.)google(?:\.[a-z]{2,3}){1,2}$/.test(hostname) && pathname.startsWith('/sorry/'))
      || (/(?:^|\.)duckduckgo\.com$/.test(hostname) && status === 202);
  }
  /** The words of a search on a big search engine, or null. */
  function searchWords(address) {
    const { hostname, pathname, searchParams } = new URL(address);
    return /(?:^|\.)(?:google(?:\.[a-z]{2,3}){1,2}|duckduckgo\.com|bing\.com)$/.test(hostname) && !/^\/(?:maps|sorry)/.test(pathname) ? searchParams.get('q') || null : null;
  }

  /** Decode page bytes with the charset from the header, a byte order mark or the page itself. */
  function decode(buffer, contentType = '') {
    const bytes = new Uint8Array(buffer);
    let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) charset = 'utf-8';
    charset ||= /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 2048)))?.[1];
    try { return new TextDecoder(charset || 'utf-8').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
  }

  /** Address in a <meta http-equiv="refresh"> or Refresh header, when it moves on within 10 seconds. */
  function refreshTarget(content, base) {
    const match = /^\s*(\d+)(?:\.\d*)?\s*[;,]\s*(?:url\s*=\s*)?["']?([^"']+)/i.exec(content || '');
    if (!match || Number(match[1]) > 10) return null;
    const target = resolve(match[2].trim(), base);
    return target && target !== base ? target : null;
  }

  /**
   * Point a script's uses of `location` at the page agent's stand-in (see assets/page.js).
   * It must need nothing from outside: its source also goes into the page, for scripts added later.
   */
  function useStandIn(code) {
    if (!code.includes('location')) return code;
    const put = (_, assigned) => (assigned ? '__phyLocation.href =' : '__phyLocation');
    const out = code.replace(/(?<![\w$.'"`-])(?:(?:window|document|globalThis)\s*\.\s*)(?:(?:window|document|self|top|parent)\s*\.\s*)*location\b(\s*=(?![=>]))?/g, put);
    // A plain `location` can be the script's own variable, as in routers.
    if (/\b(?:var|let|const)\s+location\b|\((?:[\w$\s,]{0,200},)?\s*location\s*(?:,[\w$\s,]{0,200})?\)\s*(?:\{|=>)|\{[^{}()]{0,200}\blocation\s*[,}][^{}()]{0,200}\}?\s*(?:=[^=]|\)\s*(?:\{|=>))/.test(out)) return out;
    return out.replace(/(?<![\w$.'"`-])(?:(?:self|top|parent)\s*\.\s*)*location(?=\s*(?:\.\s*(?:href|assign|replace|reload|protocol|host|hostname|port|pathname|search|hash|origin)\b|=(?![=>])))(\s*=)?/g, put);
  }

  // ---------- Modules: a sandboxed page may not load them itself unless the site allows everyone ----------
  /** Where a module's import points: through the page's import map, or an address. */
  function resolveImport(name, base, imports = {}) {
    if (Object.hasOwn(imports, name)) return imports[name];
    const prefix = Object.keys(imports).filter((k) => k.endsWith('/') && name.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    if (prefix) return resolve(name.slice(prefix.length), imports[prefix]);
    return /^(?:\.{0,2}\/|https?:)/.test(name) ? resolve(name, base) : null;
  }
  /** A module with full addresses in its imports, and the list of what it imports. */
  function adaptModule(code, url, imports) {
    const needs = new Set();
    const out = useStandIn(code)
      .replace(/(?<![\w$.'"`])((?:import|export)\b[\w\s{},*$]*?\bfrom\s*|import\s*)(["'])([^"'\n]+)\2/g, (all, start, quote, name) => {
        const target = resolveImport(name, url, imports);
        if (!target) return all;
        needs.add(target);
        return start + JSON.stringify(target);
      })
      .replace(/(?<![\w$.'"`])import\s*\((?!\s*\))/g, () => `__phyImport(${JSON.stringify(url)},`)
      .replace(/(?<![\w$.'"`])import\s*\.\s*meta\s*\.\s*url\b/g, () => JSON.stringify(url));
    return { code: out, needs: [...needs] };
  }
  /** Fetch modules and all they import. `read(url)` gives the text or null; `known` are skipped. */
  async function loadModules(roots, { read, imports, known = [], most = 200 }) {
    const seen = new Set(known), out = new Map();
    const visit = async (url) => {
      if (seen.has(url) || seen.size - known.length >= most) return;
      seen.add(url);
      const text = await read(url);
      if (text == null) return;
      const { code, needs } = adaptModule(text, url, imports);
      out.set(url, code);
      await Promise.all(needs.map(visit));
    };
    await Promise.all(roots.map(visit));
    return out;
  }

  const isClassic = (el) => /^(|(text|application)\/(java|ecma)script)$/i.test(el.type);
  const baseOf = (doc, url) => { const own = doc.querySelector('base[href]')?.getAttribute('href'); return (own && resolve(own, url)) || url; };
  /** The script files a page starts with, before it is shown. */
  function surveyPage(html, { url, parser = new DOMParser() }) {
    const doc = parser.parseFromString(html, 'text/html');
    const base = baseOf(doc, url);
    const imports = {};
    for (const el of doc.querySelectorAll('script[type="importmap" i]')) {
      try { for (const [name, to] of Object.entries(JSON.parse(el.textContent).imports || {})) { const full = resolve(to, base); if (full) imports[/^\.{0,2}\//.test(name) ? resolve(name, base) : name] = full; } } catch { /* the page's own mistake */ }
    }
    const from = (list) => [...new Set([...list].map((el) => resolve(el.getAttribute('src'), base)).filter(Boolean))];
    const modules = [...doc.querySelectorAll('script[type="module" i]')];
    return {
      imports,
      classic: from([...doc.querySelectorAll('script[src]:not([nomodule])')].filter(isClassic)),
      modules: [...new Set([...from(modules.filter((el) => el.hasAttribute('src'))), ...modules.filter((el) => !el.hasAttribute('src')).flatMap((el) => adaptModule(el.textContent, base, imports).needs)])],
    };
  }
  const scriptUrl = (code) => {
    const bytes = new TextEncoder().encode(code);
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:text/javascript;charset=utf-8;base64,${btoa(text)}`;
  };

  const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  // Data inside a <script>: "</script" and "<!--" must not end it early.
  const scriptJson = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');

  /**
   * Turn a fetched page into the document shown in its own sandboxed frame, with the page agent
   * first in it. `scripts: false` turns the page's own scripts off with a policy. `loaded` has the
   * script files that were changed for this page. `frames` keeps places for embedded pages, which
   * the app fills in the same way; without it they become links.
   */
  function preparePage(html, { url, scripts, agent, config, nonce, loaded = null, frames = false, parser = new DOMParser() }) {
    const doc = parser.parseFromString(html, 'text/html');
    const base = baseOf(doc, url);
    const embeds = [];
    let refresh = null;
    for (const meta of doc.querySelectorAll('meta[http-equiv]')) {
      const kind = meta.httpEquiv.toLowerCase();
      if (kind === 'refresh' && !meta.closest('noscript')) refresh ||= refreshTarget(meta.content, base);
      if (kind !== 'content-type') meta.remove();
    }
    for (const el of doc.querySelectorAll('base, meta[name="referrer" i], link[rel~="preconnect" i], link[rel~="dns-prefetch" i], link[rel~="manifest" i]')) el.remove();
    // Integrity and CORS modes need permission the site gives to its own address, not to this frame.
    for (const el of doc.querySelectorAll('[integrity], [crossorigin]')) { el.removeAttribute('integrity'); el.removeAttribute('crossorigin'); }
    for (const frame of doc.querySelectorAll('iframe, frame, object, embed')) {
      const source = resolve(frame.getAttribute('src') || frame.getAttribute('data') || '', base);
      const hidden = Number(frame.getAttribute('width') || 300) < 50 || Number(frame.getAttribute('height') || 150) < 50 || frame.hidden || /display:\s*none/i.test(frame.getAttribute('style') || '');
      if (frames && source && source !== url && !hidden && frame.localName === 'iframe' && embeds.length < 12) {
        const id = `f${embeds.length + 1}`;
        embeds.push({ id, url: source });
        for (const name of ['src', 'srcdoc', 'allow', 'loading', 'name']) frame.removeAttribute(name);
        frame.setAttribute('sandbox', 'allow-scripts allow-forms');
        frame.setAttribute('data-phy-frame', id);
      } else if (source && source !== url && !hidden) {
        const link = doc.createElement('a');
        link.href = source;
        link.textContent = `Open embedded page (${new URL(source).hostname})`;
        frame.replaceWith(link);
      } else frame.remove();
    }
    let importMap = '';
    if (scripts) {
      const { files = new Map(), modules = new Map(), imports = {} } = loaded || {};
      for (const el of doc.querySelectorAll('script')) {
        const source = el.hasAttribute('src') ? resolve(el.getAttribute('src'), base) : null;
        if (isClassic(el)) {
          if (!el.hasAttribute('src')) el.textContent = useStandIn(el.textContent);
          else if (files.has(source)) { el.setAttribute('data-phy-src', source); el.setAttribute('src', scriptUrl(files.get(source))); }
        } else if (/^module$/i.test(el.type)) {
          if (!el.hasAttribute('src')) el.textContent = adaptModule(el.textContent, base, imports).code;
          else if (modules.has(source)) { el.removeAttribute('src'); el.setAttribute('data-phy-src', source); el.textContent = `import ${JSON.stringify(source)};`; }
        } else if (/^importmap$/i.test(el.type)) el.remove();
      }
      if (modules.size) {
        for (const el of doc.querySelectorAll('link[rel~="modulepreload" i]')) el.remove();
        importMap = `<script type="importmap">${scriptJson({ imports: Object.fromEntries([...modules].map(([name, code]) => [name, scriptUrl(code)])) })}</` + 'script>';
      }
      config = { ...config, imports, modules: [...modules.keys()] };
      for (const el of doc.querySelectorAll('[onclick], [onchange], [onload], [onsubmit]')) for (const name of ['onclick', 'onchange', 'onload', 'onsubmit']) if (el.hasAttribute(name)) el.setAttribute(name, useStandIn(el.getAttribute(name)));
      for (const el of doc.querySelectorAll('a[href^="javascript:" i]')) el.setAttribute('href', useStandIn(el.getAttribute('href')));
    }
    if (!scripts) for (const el of doc.querySelectorAll('noscript')) el.replaceWith(...el.childNodes);
    const text = doc.body ? doc.body.cloneNode(true) : null;
    text?.querySelectorAll('script, style, template, noscript').forEach((el) => el.remove());
    const policy = scripts ? '' : `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${nonce}' 'unsafe-eval'; object-src 'none'">`;
    const head = `<meta charset="utf-8">${policy}<meta name="referrer" content="no-referrer"><base href="${escape(base)}">` +
      `<script nonce="${nonce}">(${agent})(${scriptJson({ ...config, url, base, frames: embeds.length })}, ${useStandIn});document.currentScript.remove()</` + 'script>' + importMap;
    doc.head.insertAdjacentHTML('afterbegin', '<meta name="phy-browser-head">');
    const page = '<!doctype html>\n' + doc.documentElement.outerHTML;
    return {
      html: page.replace('<meta name="phy-browser-head">', () => head),
      title: doc.title.trim(),
      textLength: (text?.textContent || '').replace(/\s+/g, ' ').trim().length,
      refresh,
      embeds,
    };
  }

  globalThis.BrowserCore = { SEARCH, toAddress, resolve, sameDocument, isRobotCheck, searchWords, Jar, decode, refreshTarget, useStandIn, adaptModule, loadModules, surveyPage, escape, preparePage };
})();
