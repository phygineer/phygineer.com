/*
 * Live preview: Markdown looks finished while you write it, and shows its marks where the cursor is.
 * Live.extension({ resolve, open, embed, tag }) is a CodeMirror extension.
 */
(function () {
  'use strict';
  const { EditorView, ViewPlugin, Decoration, WidgetType, StateField, syntaxTree } = Editor;
  const hide = Decoration.replace({});
  const line = (c, attributes) => Decoration.line({ class: c, attributes });

  class Widget extends WidgetType {
    constructor(key, draw, { block = false, clicks = false } = {}) { super(); this.key = key; this.draw = draw; this.block = block; this.clicks = clicks; }
    eq(o) { return o.key === this.key; }
    toDOM(view) {
      const el = document.createElement(this.block ? 'div' : 'span');
      const done = this.draw(el, view);
      // Pictures and diagrams arrive later: tell the editor its line heights changed.
      if (done?.then) done.then(() => view.requestMeasure(), () => {});
      return el;
    }
    ignoreEvent() { return this.clicks; }
  }
  const widget = (key, draw, o) => Decoration.replace({ widget: new Widget(key, draw, o), block: Boolean(o?.block) });
  const touches = (state, a, b) => state.selection.ranges.some((r) => r.from <= b && r.to >= a);
  const lineTouched = (state, pos) => { const l = state.doc.lineAt(pos); return touches(state, l.from, l.to); };

  function inlineMarks(view, ctx) {
    const { state } = view, out = [], code = [], add = (d, a, b = a) => out.push(d.range(a, b));
    const focused = view.hasFocus, touch = (a, b) => focused && touches(state, a, b), onLine = (p) => focused && lineTouched(state, p);
    const skip = state.field(blocks).ranges, blocked = (a) => skip.some((r) => a >= r[0] && a < r[1]);
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(state).iterate({ from, to, enter(n) {
        const { name, from: a, to: b } = n;
        if (blocked(a)) return name === 'Document';
        if (/^(FencedCode|CodeBlock)$/.test(name)) {
          code.push([a, b]);
          for (let p = a; p <= b;) { const l = state.doc.lineAt(p); add(line(`md-code${p === a ? ' first' : ''}${l.to >= b ? ' last' : ''}`), l.from); p = l.to + 1; }
          return false;
        }
        if (name === 'InlineCode') { code.push([a, b]); add(Decoration.mark({ class: 'md-inline' }), a, b); if (!touch(a, b)) { const m = /^`+/.exec(state.sliceDoc(a, b))[0].length; add(hide, a, a + m); add(hide, b - m, b); } return false; }
        const head = /^ATXHeading(\d)$/.exec(name);
        if (head) { add(line(`md-h md-h${head[1]}`), state.doc.lineAt(a).from); return; }
        if (name === 'HeaderMark' && n.node.parent?.name.startsWith('ATX') && !onLine(a)) { const l = state.doc.lineAt(a); add(hide, a, a === l.from ? Math.min(l.to, b + 1) : b); return; }
        if ((name === 'EmphasisMark' || name === 'StrikethroughMark') && !touch(n.node.parent.from, n.node.parent.to)) { add(hide, a, b); return; }
        if (name === 'HorizontalRule' && !onLine(a)) { add(widget('hr', (el) => { el.className = 'md-hr'; }), a, b); return; }
        if (name === 'Image') { code.push([a, b]); const m = /^!\[([^\]]*)\]\(<?([^\s)>]+)>?/.exec(state.sliceDoc(a, b)); if (m && !touch(a, b)) add(widget(`img${m[2]}|${m[1]}`, (el) => { el.className = 'embed'; if (/^(https?:|data:image)/i.test(m[2])) { const i = new Image(); i.alt = m[1]; i.referrerPolicy = 'no-referrer'; const p = new Promise((ok) => { i.onload = i.onerror = ok; }); i.src = m[2]; el.append(i); return p; } let t = m[2]; try { t = decodeURIComponent(t); } catch { /* used as written */ } return ctx.embed(el, t, '', '', 0); }), a, b); return false; }
        if (name === 'Link') {
          const m = /^\[([^\]]*)\]\(<?([^\s)>]+)>?[^)]*\)$/.exec(state.sliceDoc(a, b));
          if (m) { const t0 = a + 1, t1 = t0 + m[1].length; if (t1 > t0) add(Decoration.mark({ class: 'md-link', attributes: { 'data-url': m[2] } }), t0, t1); if (!touch(a, b) && m[1]) { add(hide, a, t0); add(hide, t1, b); } code.push([a, b]); }
          return;
        }
        if (name === 'URL' && n.node.parent?.name !== 'Link') { add(Decoration.mark({ class: 'md-link', attributes: { 'data-url': state.sliceDoc(a, b) } }), a, b); code.push([a, b]); return; }
        if (name === 'QuoteMark') {
          const l = state.doc.lineAt(a);
          if (!onLine(a)) add(hide, a, Math.min(l.to, b + (state.sliceDoc(b, b + 1) === ' ' ? 1 : 0)));
          return;
        }
        if (name === 'Blockquote') {
          const first = state.doc.lineAt(a), m = /^\s*>\s*\[!([\w-]+)\][+-]?/.exec(first.text), kind = m ? m[1].toLowerCase() : null;
          for (let p = a; p <= b;) { const l = state.doc.lineAt(p); add(line(kind ? `md-callout${l.from === first.from ? ' first' : ''}${l.to >= b ? ' last' : ''}` : 'md-quote', kind ? { 'data-kind': kind } : undefined), l.from); p = l.to + 1; }
          if (m && !onLine(a)) { const s = first.from + m[0].indexOf('[!'); add(first.text.length > m[0].length + 1 ? Decoration.replace({}) : widget(`c${kind}`, (el) => { el.textContent = Render.CALLOUTS[kind] || kind; }), s, first.from + m[0].length); }
          return;
        }
        if (name === 'ListMark' && !onLine(a)) {
          const task = /^[-*+]\s+\[[ xX]\]\s/.test(state.sliceDoc(a, a + 12)), next = state.sliceDoc(b, b + 1) === ' ' ? b + 1 : b;
          if (task) add(hide, a, next); else if (/[-*+]/.test(state.sliceDoc(a, b))) add(widget('bullet', (el) => { el.className = 'md-bullet'; el.textContent = '•'; }), a, b);
          return;
        }
        if (name === 'TaskMarker') {
          const on = /x/i.test(state.sliceDoc(a, b));
          if (on) add(line('md-done'), state.doc.lineAt(a).from);
          if (!touch(a, b)) add(widget(`task${on}`, (el, v) => { const box = document.createElement('input'); box.type = 'checkbox'; box.checked = on; box.setAttribute('aria-label', 'Done'); box.onmousedown = (e) => e.preventDefault(); box.onclick = (e) => { e.preventDefault(); const p = v.posAtDOM(el); v.dispatch({ changes: { from: p + 1, to: p + 2, insert: on ? ' ' : 'x' } }); }; el.className = 'md-task'; el.append(box); }, { clicks: true }), a, b);
        }
      } });
      const text = state.sliceDoc(from, to), free = (a, b) => !blocked(a) && !code.some((c) => a < c[1] && b > c[0]);
      for (const m of text.matchAll(/(!?)\[\[([^[\]\n|#]*)(#[^[\]\n|]*)?(?:\|([^[\]\n]*))?\]\]/g)) {
        const a = from + m.index, b = a + m[0].length, target = m[2].trim(), heading = (m[3] || '').slice(1).trim();
        if (!free(a, b)) continue;
        code.push([a, b]);
        if (m[1] && !touch(a, b)) { add(widget(`embed${m[0]}${ctx.version()}`, (el) => { el.className = 'embed'; return ctx.embed(el, target, heading, m[4] || '', 0); }, { clicks: false }), a, b); continue; }
        const shown = m[4] ? b - 2 - m[4].length : a + m[1].length + 2;
        const mark = Decoration.mark({ class: `md-link wiki${target && !ctx.resolve(target) ? ' missing' : ''}`, attributes: { 'data-note': target, 'data-heading': heading } });
        if (touch(a, b)) add(mark, a, b); else { add(hide, a, shown); if (b - 2 > shown) add(mark, shown, b - 2); add(hide, b - 2, b); }
      }
      for (const m of text.matchAll(/==(?=\S)([^\n]*?\S)==/g)) { const a = from + m.index, b = a + m[0].length; if (!free(a, b)) continue; add(Decoration.mark({ class: 'md-mark' }), a, b); if (!touch(a, b)) { add(hide, a, a + 2); add(hide, b - 2, b); } }
      for (const m of text.matchAll(/(?<![\\$])\$(?![\s$])([^$\n]*?[^\s$\\])\$(?![\d$])/g)) { const a = from + m.index, b = a + m[0].length; if (free(a, b) && !touch(a, b)) { code.push([a, b]); add(widget(`m${m[1]}`, (el) => Render.math(el, m[1], false)), a, b); } }
      for (const m of text.matchAll(/(?<![^\s(,;])#([\p{L}\p{N}_/-]*[\p{L}_][\p{L}\p{N}_/-]*)/gu)) { const a = from + m.index, b = a + m[0].length; if (free(a, b)) add(Decoration.mark({ class: 'md-tag', attributes: { 'data-tag': m[1] } }), a, b); }
    }
    return Decoration.set(out, true);
  }

  // Things that take whole lines: properties, tables, diagrams and display maths.
  function findBlocks(state) {
    const deco = [], ranges = [], text = state.doc.toString(), props = Vault.properties(text);
    const add = (a, b, key, draw, clicks = false) => { ranges.push([a, b]); deco.push(widget(key, draw, { block: true, clicks }).range(a, b)); };
    if (props.end) { const end = state.doc.lineAt(Math.max(0, props.end - 1)).to; ranges.push([0, end]); deco.push(Decoration.replace({ block: true }).range(0, end)); }
    syntaxTree(state).iterate({ from: props.end, enter(n) {
      if (n.name === 'FencedCode') { const src = state.sliceDoc(n.from, n.to), m = /^(`{3,}|~{3,})\s*mermaid[^\n]*\n([\s\S]*?)\n?\1\s*$/i.exec(src), v = /^(`{3,}|~{3,})\s*view[ \t]*\n([\s\S]*?)\n?\1\s*$/i.exec(src);
        if (v && !touches(state, n.from, n.to)) { const ctx = state.facet(context); add(state.doc.lineAt(n.from).from, n.to, `v${ctx.version()}${v[2]}`, (el) => { el.className = 'md-view'; Views.draw(el, v[2], ctx); }, true); return false; }
        if (m && !touches(state, n.from, n.to)) add(state.doc.lineAt(n.from).from, n.to, `d${m[2]}`, (el) => { el.className = 'md-diagram'; return Render.diagram(el, m[2]); }); return false; }
      if (n.name === 'Table' && !touches(state, n.from, n.to)) { const src = state.sliceDoc(n.from, n.to); add(state.doc.lineAt(n.from).from, n.to, `t${src}`, (el) => { el.className = 'md-table preview'; return Render.into(el, src, state.facet(context)); }); return false; }
    } });
    for (const m of text.matchAll(/^\$\$([\s\S]+?)\$\$[ \t]*$/gm)) { const a = m.index, b = a + m[0].length; if (a >= props.end && !touches(state, a, b) && !ranges.some((r) => a < r[1] && b > r[0])) add(a, b, `M${m[1]}`, (el) => { el.className = 'md-math'; return Render.math(el, m[1].trim(), true); }); }
    return { deco: Decoration.set(deco, true), ranges };
  }
  const context = Editor.Facet.define({ combine: (v) => v[0] });
  const blocks = StateField.define({
    create: findBlocks,
    update: (value, tr) => (tr.docChanged || tr.selection || tr.annotation(Editor.Transaction.userEvent) === 'vault' || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? findBlocks(tr.state) : value),
    provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), EditorView.atomicRanges.of((view) => view.state.field(f, false)?.deco || Decoration.none)],
  });
  function extension(ctx) {
    const go = (e, view) => {
      const el = e.target.closest?.('[data-note], [data-url], [data-tag]');
      if (!el || e.button > 1 || !view.contentDOM.contains(el) || (e.target.matches('input'))) return false;
      e.preventDefault();
      if (el.dataset.url && /^(https?|mailto|tel):/i.test(el.dataset.url)) window.open(el.dataset.url, '_blank', 'noopener,noreferrer');
      else if (el.dataset.tag) ctx.tag(el.dataset.tag);
      else { let t = el.dataset.note ?? el.dataset.url, head = el.dataset.heading || ''; if (el.dataset.url) { [t, head = ''] = t.split('#'); try { t = decodeURIComponent(t); } catch { /* used as written */ } } ctx.open(t, head, e.ctrlKey || e.metaKey || e.button === 1); }
      return true;
    };
    return [context.of(ctx), blocks,
      ViewPlugin.fromClass(class {
        constructor(view) { this.decorations = inlineMarks(view, ctx); }
        update(u) { if (u.docChanged || u.selectionSet || u.viewportChanged || u.focusChanged || syntaxTree(u.state) !== syntaxTree(u.startState) || u.transactions.some((t) => t.annotation(Editor.Transaction.userEvent) === 'vault')) this.decorations = inlineMarks(u.view, ctx); }
      }, { decorations: (p) => p.decorations }),
      EditorView.domEventHandlers({ mousedown: go })];
  }
  globalThis.Live = { extension };
})();
