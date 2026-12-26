/*
 * Markdown to a safe page piece: links between notes, embeds, callouts, highlights, maths and diagrams.
 * Everything passes DOMPurify. Maths and diagrams load their libraries the first time one is needed.
 */
(function () {
  'use strict';
  const { marked, DOMPurify } = Editor;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  // Arrows such as --> look like the end of a comment, which the cleaner removes, so they travel encoded.
  const pack = (s) => esc(encodeURIComponent(s.toWellFormed()));
  const CALLOUTS = { note: 'Note', info: 'Info', todo: 'To do', tip: 'Tip', success: 'Success', question: 'Question', warning: 'Warning', failure: 'Failure', danger: 'Danger', bug: 'Bug', example: 'Example', quote: 'Quote', abstract: 'Summary' };
  const inline = (name, start, re, make) => ({ name, level: 'inline', start: (s) => { const i = s.search(start); return i < 0 ? undefined : i; }, tokenizer(src) { const m = re.exec(src); return m ? make.call(this, m) : undefined; } });
  marked.use({
    extensions: [
      { ...inline('wiki', /!?\[\[/, /^(!?)\[\[([^[\]\n|#]*)(#[^[\]\n|]*)?(?:\|([^[\]\n]*))?\]\]/, (m) => ({ type: 'wiki', raw: m[0], embed: m[1], target: m[2].trim(), heading: (m[3] || '').slice(1).trim(), alias: (m[4] || '').trim() })),
        renderer: (t) => (t.embed ? `<span class="embed" data-embed="${esc(t.target)}" data-heading="${esc(t.heading)}" data-size="${esc(t.alias)}"></span>` : `<a class="wiki" data-note="${esc(t.target)}" data-heading="${esc(t.heading)}">${esc(t.alias || (t.target ? t.target + (t.heading ? ` › ${t.heading}` : '') : t.heading))}</a>`) },
      { ...inline('mark', /==/, /^==(?=\S)([^\n]*?\S)==/, function (m) { return { type: 'mark', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) }; }), renderer(t) { return `<mark>${this.parser.parseInline(t.tokens)}</mark>`; } },
      { ...inline('math', /\$/, /^\$(?![\s$])([^$\n]*?[^\s$\\])\$(?!\d)/, (m) => ({ type: 'math', raw: m[0], text: m[1] })), renderer: (t) => `<span data-math="${pack(t.text)}"></span>` },
      { ...inline('tag', /(?<![^\s(,;])#[\p{L}\p{N}_/-]/u, /^#([\p{L}\p{N}_/-]*[\p{L}_][\p{L}\p{N}_/-]*)/u, (m) => ({ type: 'tag', raw: m[0], text: m[1] })), renderer: (t) => `<a class="tag" data-tag="${esc(t.text)}">#${esc(t.text)}</a>` },
      { name: 'mathblock', level: 'block', start: (s) => { const i = s.search(/^\$\$/m); return i < 0 ? undefined : i; }, tokenizer(src) { const m = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src); return m ? { type: 'mathblock', raw: m[0], text: m[1].trim() } : undefined; }, renderer: (t) => `<div data-math="${pack(t.text)}" data-block="1"></div>` },
    ],
    renderer: {
      code(t) { const lang = (t.lang || '').trim().toLowerCase(); if (lang === 'view') return `<div data-view="${pack(t.text)}"></div>`; return lang === 'mermaid' ? `<div data-diagram="${pack(t.text)}"></div>` : false; },
      blockquote(t) {
        const m = /^\s*\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)\n?/.exec(t.text);
        if (!m) return false;
        const kind = m[1].toLowerCase(), title = m[3].trim() || CALLOUTS[kind] || m[1], body = marked.parse(t.text.slice(m[0].length));
        return m[2] ? `<details class="callout" data-kind="${esc(kind)}"${m[2] === '+' ? ' open' : ''}><summary>${esc(title)}</summary>${body}</details>` : `<div class="callout" data-kind="${esc(kind)}"><b>${esc(title)}</b>${body}</div>`;
      },
    },
  });
  // DOMPurify's own list of safe addresses, plus citations of project documents.
  const SAFE_URI = /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|phy-doc):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;
  const clean = (html) => DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: SAFE_URI, ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'iframe'], FORBID_ATTR: ['style'] });

  // ---------- Libraries fetched when first needed ----------
  const loads = {};
  function library(name) {
    return (loads[name] ||= (async () => {
      const url = URL.createObjectURL(new Blob([await (await Studio.asset(`assets/${name}.js`)).text()], { type: 'text/javascript' }));
      try { await new Promise((ok, no) => { const s = document.createElement('script'); s.src = url; s.onload = ok; s.onerror = () => no(new Error(`Could not load ${name}`)); document.head.append(s); }); } finally { URL.revokeObjectURL(url); }
      if (name === 'katex') { const css = document.createElement('style'); css.textContent = await (await Studio.asset('assets/katex.css')).text(); document.head.append(css); }
    })().catch((err) => { delete loads[name]; throw err; }));
  }
  async function math(el, text, block) {
    try { await library('katex'); Katex.default.render(text, el, { displayMode: Boolean(block), throwOnError: false, trust: false, maxExpand: 500, maxSize: 40 }); } catch { el.textContent = text; }
  }
  let count = 0, drawing = Promise.resolve();
  const drawn = new Map();
  /** One at a time: Mermaid keeps shared state while it draws. */
  function diagram(el, text) {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches && getComputedStyle(document.documentElement).colorScheme !== 'light', key = `${dark}${text}`;
    const show = (svg) => { el.innerHTML = svg; };
    if (drawn.has(key)) { show(drawn.get(key)); return Promise.resolve(); }
    el.textContent = 'Drawing…';
    return (drawing = drawing.then(async () => {
      try {
        await library('mermaid');
        Mermaid.default.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', htmlLabels: false, flowchart: { htmlLabels: false } });
        const { svg } = await Mermaid.default.render(`diagram-${++count}`, text);
        const safe = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ['style'] });
        if (drawn.size > 60) drawn.clear();
        drawn.set(key, safe); show(safe);
      } catch (err) { document.getElementById(`ddiagram-${count}`)?.remove(); el.textContent = `This diagram has a mistake: ${String(err.message || err).split('\n')[0]}`; el.classList.add('bad'); }
    }));
  }

  /**
   * Draws a note into `el`. ctx: { path, resolve(target), embed(target, heading, size, depth), missing(target) }.
   * Resolves when embeds, maths and diagrams are in.
   */
  async function into(el, text, ctx, depth = 0) {
    el.innerHTML = clean(marked.parse(text.slice(Vault.properties(text).end), { gfm: true }));
    for (const a of el.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (/^(https?|mailto|tel):/i.test(href)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      else if (/^phy-doc:/i.test(href)) { a.classList.add('phy-doc'); a.dataset.phyDoc = href; a.setAttribute('role', 'link'); a.tabIndex = 0; }
      else { const [t, head = ''] = href.split('#'); try { a.dataset.note = decodeURIComponent(t); a.dataset.heading = decodeURIComponent(head); } catch { a.dataset.note = t; } a.removeAttribute('href'); a.classList.add('wiki'); }
    }
    for (const a of el.querySelectorAll('a.wiki')) { a.tabIndex = 0; a.setAttribute('role', 'link'); if (a.dataset.note && !ctx.resolve(a.dataset.note)) a.classList.add('missing'); }
    el.querySelectorAll('input[type="checkbox"]').forEach((box, i) => { box.disabled = depth > 0; if (!depth) box.dataset.task = i; });
    const jobs = [];
    for (const m of el.querySelectorAll('[data-math]')) jobs.push(math(m, decodeURIComponent(m.dataset.math), m.dataset.block));
    for (const d of el.querySelectorAll('[data-diagram]')) jobs.push(diagram(d, decodeURIComponent(d.dataset.diagram)));
    for (const v of el.querySelectorAll('[data-view]')) Views.draw(v, decodeURIComponent(v.dataset.view), ctx);
    for (const img of el.querySelectorAll('img[src]')) { const src = img.getAttribute('src'); if (!/^(https?:|data:|blob:)/i.test(src)) { const box = document.createElement('span'); box.className = 'embed'; img.replaceWith(box); let t = src; try { t = decodeURIComponent(src); } catch { /* used as written */ } jobs.push(ctx.embed(box, t, '', '', depth)); } }
    for (const e of el.querySelectorAll('[data-embed]')) jobs.push(ctx.embed(e, e.dataset.embed, e.dataset.heading, e.dataset.size, depth));
    await Promise.allSettled(jobs);
  }
  globalThis.Render = { into, math, diagram, library, clean, esc, CALLOUTS };
})();
