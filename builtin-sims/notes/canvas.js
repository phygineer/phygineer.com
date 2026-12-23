/*
 * A board of cards and arrows, saved in the open JSON Canvas format (jsoncanvas.org), as Obsidian does.
 * Boards.read, write, side and curve are plain logic. Boards.open(el, text, ctx) is the editor.
 */
(function () {
  'use strict';
  const COLORS = { 1: '#e0505c', 2: '#e58a2e', 3: '#d9b325', 4: '#2fa86a', 5: '#2ea6b8', 6: '#9a6cf0' };
  const num = (v, d) => (Number.isFinite(v) ? v : d), id = () => Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 10);
  function read(text) {
    const d = text.trim() ? JSON.parse(text) : {}, seen = new Set();
    // Unknown fields are kept as they are, so other apps lose nothing.
    const nodes = (Array.isArray(d.nodes) ? d.nodes : []).filter((n) => n && typeof n.id === 'string' && !seen.has(n.id) && seen.add(n.id)).map((n) => ({ ...n, x: num(n.x, 0), y: num(n.y, 0), width: Math.max(40, num(n.width, 260)), height: Math.max(30, num(n.height, 120)) }));
    return { ...d, nodes, edges: (Array.isArray(d.edges) ? d.edges : []).filter((e) => e && seen.has(e.fromNode) && seen.has(e.toNode)).map((e) => ({ ...e, id: e.id || id() })) };
  }
  const write = (d) => JSON.stringify({ ...d, nodes: d.nodes.map((n) => ({ ...n, x: Math.round(n.x), y: Math.round(n.y), width: Math.round(n.width), height: Math.round(n.height) })) }, null, '\t');
  const point = (n, s) => ({ left: [n.x, n.y + n.height / 2], right: [n.x + n.width, n.y + n.height / 2], top: [n.x + n.width / 2, n.y], bottom: [n.x + n.width / 2, n.y + n.height] })[s];
  /** The side of `a` that faces `b`. */
  function side(a, b) { const dx = b.x + b.width / 2 - a.x - a.width / 2, dy = b.y + b.height / 2 - a.y - a.height / 2; return Math.abs(dx) / (a.width + b.width) > Math.abs(dy) / (a.height + b.height) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top'; }
  const OUT = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
  function curve(p, s, q, t) { const k = Math.max(40, Math.hypot(q[0] - p[0], q[1] - p[1]) / 2.5), a = OUT[s], b = OUT[t]; return `M${p[0]} ${p[1]}C${p[0] + a[0] * k} ${p[1] + a[1] * k} ${q[0] + b[0] * k} ${q[1] + b[1] * k} ${q[0]} ${q[1]}`; }
  const color = (c) => COLORS[c] || (/^#[\da-f]{3,8}$/i.test(c || '') ? c : '');

  function open(el, text, ctx) {
    const { h, icon } = Studio, NS = 'http://www.w3.org/2000/svg', s = (t, a) => { const x = document.createElementNS(NS, t); for (const k in a) x.setAttribute(k, a[k]); return x; };
    let d, past = [], next = [], sel = new Set(), edge = null, view = { x: 0, y: 0, k: 1 }, editing = null;
    const svg = s('svg', { class: 'wires' }), world = h('div', { class: 'world' }), stage = h('div', { class: 'stage', tabindex: '0', 'aria-label': 'Board' }, world);
    const btn = (title, ic, run) => h('button', { class: 'btn ghost icon', title, onclick: run }, icon(ic));
    const paint = h('div', { class: 'paint' }, ...[['', 'No colour'], ...Object.keys(COLORS).map((c) => [c, `Colour ${c}`])].map(([c, t]) => h('button', { title: t, style: c ? `background:${COLORS[c]}` : '', onclick: () => change(() => { for (const n of picked()) if (c) n.color = c; else delete n.color; const e = d.edges.find((x) => x.id === edge); if (e) if (c) e.color = c; else delete e.color; }) })));
    const tools = h('div', { class: 'board-tools' }, btn('Add a card', 'text', () => addNode({ type: 'text', text: '' }, true)), btn('Add a note or file', 'note', () => ctx.pick((file) => addNode({ type: 'file', file, width: 340, height: 260 }))), btn('Add a web address', 'link', () => ctx.ask('Web address', 'https://', (url) => /^https?:\/\//i.test(url) && addNode({ type: 'link', url, width: 300, height: 90 }))), btn('Group what is selected', 'square', group), h('span', { class: 'sep' }), btn('Delete', 'trash', remove), btn('Undo', 'undo', () => travel(past, next)), btn('Redo', 'redo', () => travel(next, past)), btn('Show everything', 'grid', fit));
    el.replaceChildren(stage, tools, paint);
    try { d = read(text); } catch { el.replaceChildren(h('p', { class: 'hint' }, 'This canvas file is damaged and was left as it is.')); return { load() {}, destroy() {}, fit() {} }; }
    let last = write(d);
    const picked = () => d.nodes.filter((n) => sel.has(n.id)), at = (e) => { const r = stage.getBoundingClientRect(); return [(e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k]; };
    function change(fn) { fn(); const now = write(d); if (now !== last) { past.push(last); if (past.length > 100) past.shift(); next = []; last = now; ctx.save(now); } draw(); }
    function travel(from, to) { if (!from.length) return; to.push(last); last = from.pop(); d = read(last); sel = new Set([...sel].filter((x) => d.nodes.some((n) => n.id === x))); edge = null; ctx.save(last); draw(true); }
    function addNode(n, edit) { const r = stage.getBoundingClientRect(), w = n.width || 260, hh = n.height || 120, node = { id: id(), x: (r.width / 2 - view.x) / view.k - w / 2, y: (r.height / 2 - view.y) / view.k - hh / 2, width: w, height: hh, ...n }; while (d.nodes.some((o) => Math.abs(o.x - node.x) < 20 && Math.abs(o.y - node.y) < 20)) { node.x += 30; node.y += 30; } sel = new Set([node.id]); change(() => d.nodes.push(node)); if (edit) write2(node); return node; }
    function group() { const p = picked(); if (!p.length) return ctx.say('Select some cards first'); const x = Math.min(...p.map((n) => n.x)) - 24, y = Math.min(...p.map((n) => n.y)) - 24; ctx.ask('Group name', 'Group', (label) => change(() => d.nodes.unshift({ id: id(), type: 'group', label, x, y, width: Math.max(...p.map((n) => n.x + n.width)) - x + 24, height: Math.max(...p.map((n) => n.y + n.height)) - y + 24 }))); }
    function remove() { change(() => { d.nodes = d.nodes.filter((n) => !sel.has(n.id)); d.edges = d.edges.filter((e) => e.id !== edge && !sel.has(e.fromNode) && !sel.has(e.toNode)); sel.clear(); edge = null; }); }
    function fit() { if (!d.nodes.length) { view = { x: stage.clientWidth / 2, y: stage.clientHeight / 2, k: 1 }; return place(); } const x = Math.min(...d.nodes.map((n) => n.x)), y = Math.min(...d.nodes.map((n) => n.y)), w = Math.max(...d.nodes.map((n) => n.x + n.width)) - x, hh = Math.max(...d.nodes.map((n) => n.y + n.height)) - y, k = Math.min(1.2, Math.max(0.1, Math.min((stage.clientWidth - 80) / w, (stage.clientHeight - 120) / hh))); view = { k, x: (stage.clientWidth - w * k) / 2 - x * k, y: (stage.clientHeight - hh * k) / 2 - y * k }; place(); }
    const place = () => { world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`; stage.style.backgroundPosition = `${view.x}px ${view.y}px`; stage.style.backgroundSize = `${24 * view.k}px ${24 * view.k}px`; };
    const els = new Map();
    function draw(fresh = false) {
      if (fresh) els.clear();
      const list = [...d.nodes.filter((n) => n.type === 'group'), ...d.nodes.filter((n) => n.type !== 'group')].map((n) => {
        const key = JSON.stringify([n.type, n.text, n.file, n.subpath, n.url, n.label]);
        let e = els.get(n.id);
        if (!e || e.key !== key) {
          const body = h('div', { class: 'card-in preview' });
          e = { key, el: h('div', { class: `bc bc-${n.type}`, 'data-id': n.id }, n.type === 'group' ? h('b', {}, n.label || '') : body, ...(n.type === 'group' ? [] : Object.keys(OUT).map((x) => h('i', { class: `dot ${x}`, 'data-side': x }))), h('i', { class: 'grip' })) };
          els.set(n.id, e);
          if (n.type === 'text') ctx.text(body, n.text || ''); else if (n.type === 'file') ctx.file(body, n.file, (n.subpath || '').replace(/^#/, '')); else if (n.type === 'link') { const ok = /^https?:\/\//i.test(n.url || ''); body.append(h('a', ok ? { href: n.url, target: '_blank', rel: 'noopener noreferrer' } : {}, String(n.url || ''))); }
        }
        Object.assign(e.el.style, { left: `${n.x}px`, top: `${n.y}px`, width: `${n.width}px`, height: `${n.height}px` }); e.el.style.setProperty('--c', color(n.color) || 'var(--border)'); e.el.classList.toggle('on', sel.has(n.id)); e.el.classList.toggle('tinted', Boolean(color(n.color)));
        return e.el;
      });
      for (const k of [...els.keys()]) if (!d.nodes.some((n) => n.id === k)) els.delete(k);
      wires(); const want = [svg, ...list]; if (want.length !== world.children.length || want.some((x, i) => world.children[i] !== x)) world.replaceChildren(...want);
      paint.hidden = !sel.size && !edge;
    }
    function wires(extra) {
      const by = new Map(d.nodes.map((n) => [n.id, n])), out = [s('defs', {})];
      out[0].innerHTML = '<marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="context-stroke"/></marker>';
      for (const e of d.edges) {
        const a = by.get(e.fromNode), b = by.get(e.toNode); if (!a || !b) continue;
        const sa = OUT[e.fromSide] ? e.fromSide : side(a, b), sb = OUT[e.toSide] ? e.toSide : side(b, a), p = point(a, sa), q = point(b, sb), path = curve(p, sa, q, sb), c = color(e.color) || 'var(--muted)';
        const line = s('path', { d: path, class: `wire${e.id === edge ? ' on' : ''}` }), hit = s('path', { d: path, class: 'wire-hit', 'data-edge': e.id }); line.style.stroke = c;
        if (e.toEnd !== 'none') line.setAttribute('marker-end', 'url(#tip)'); if (e.fromEnd === 'arrow') line.setAttribute('marker-start', 'url(#tip)');
        out.push(line, hit); if (e.label) { const t = s('text', { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2 - 6, class: 'wire-label' }); t.textContent = e.label; out.push(t); }
      }
      if (extra) out.push(s('path', { d: extra, class: 'wire on' }));
      svg.replaceChildren(...out);
    }
    function write2(n) {
      const e = els.get(n.id)?.el; if (!e || n.type !== 'text') return;
      const area = h('textarea', { 'aria-label': 'Card text' }); area.value = n.text || ''; editing = area; e.append(area); area.focus();
      const done = () => { if (editing !== area) return; editing = null; const v = area.value; area.remove(); change(() => { const now = d.nodes.find((x) => x.id === n.id); if (now) now.text = v; }); };
      area.onblur = done; area.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Escape' || (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey))) { ev.preventDefault(); done(); stage.focus(); } };
    }
    const fingers = new Map();
    stage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('textarea, a, input, button, audio, video')) return;
      fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size > 1) return;
      editing?.blur(); stage.focus({ preventScroll: true });
      const card = e.target.closest('.bc'), n = card && d.nodes.find((x) => x.id === card.dataset.id), p0 = at(e), dot = e.target.closest('.dot'), grip = e.target.closest('.grip'), wire = e.target.dataset?.edge;
      const x0 = e.clientX, y0 = e.clientY, v0 = { ...view }; let moved = false, end = null;
      if (wire) { edge = wire; sel.clear(); draw(); } else if (n && !dot) { edge = null; if (!sel.has(n.id)) { if (!e.shiftKey) sel.clear(); sel.add(n.id); } else if (e.shiftKey) sel.delete(n.id); draw(); } else if (!n) { edge = null; if (!e.shiftKey) sel.clear(); draw(); }
      const inside = new Set(picked().flatMap((g) => (g.type === 'group' ? d.nodes.filter((o) => o.x >= g.x && o.y >= g.y && o.x + o.width <= g.x + g.width && o.y + o.height <= g.y + g.height).map((o) => o.id) : [g.id]))), start = new Map(d.nodes.map((o) => [o.id, { ...o }]));
      const move = (ev) => {
        if (ev.pointerId !== e.pointerId || fingers.size > 1) return;
        const p = at(ev), dx = p[0] - p0[0], dy = p[1] - p0[1]; if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 3) moved = true; if (!moved) return;
        if (dot) { end = document.elementsFromPoint(ev.clientX, ev.clientY).map((x) => x.closest?.('.bc')).find((x) => x && x !== card && !x.classList.contains('bc-group')); wires(curve(point(n, dot.dataset.side), dot.dataset.side, p, side({ x: p[0], y: p[1], width: 1, height: 1 }, n))); } else if (grip) { const o = start.get(n.id); n.width = Math.max(60, o.width + dx); n.height = Math.max(40, o.height + dy); draw(); } else if (n) { for (const o of d.nodes) if (inside.has(o.id)) { const b = start.get(o.id), snap = ev.altKey ? 1 : 10; o.x = Math.round((b.x + dx) / snap) * snap; o.y = Math.round((b.y + dy) / snap) * snap; } draw(); } else if (!wire) { view.x = v0.x + ev.clientX - x0; view.y = v0.y + ev.clientY - y0; place(); }
      };
      const up = (ev) => {
        if (ev.pointerId !== e.pointerId) return; removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
        if (dot && moved) { const p = at(ev); change(() => { let to = end?.dataset.id; if (!to) { const c = { id: id(), type: 'text', text: '', x: p[0] - 20, y: p[1] - 50, width: 240, height: 100 }; d.nodes.push(c); to = c.id; sel = new Set([to]); } d.edges.push({ id: id(), fromNode: n.id, fromSide: dot.dataset.side, toNode: to, toSide: side(d.nodes.find((x) => x.id === to), n) }); }); if (!end) write2(d.nodes.at(-1)); } else if (n && moved) change(() => {});
      };
      addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    });
    // Two fingers zoom and move the board.
    const pinch = (e) => { if (!fingers.has(e.pointerId)) return; const old = [...fingers.values()]; fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size !== 2) return; const now = [...fingers.values()], gap = (f) => Math.hypot(f[0][0] - f[1][0], f[0][1] - f[1][1]) || 1, mid = (f) => [(f[0][0] + f[1][0]) / 2, (f[0][1] + f[1][1]) / 2], a = mid(old), b = mid(now); zoom(gap(now) / gap(old), b[0], b[1]); view.x += b[0] - a[0]; view.y += b[1] - a[1]; place(); }, lift = (e) => fingers.delete(e.pointerId);
    addEventListener('pointermove', pinch); addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
    function zoom(f, cx, cy) { const r = stage.getBoundingClientRect(), k = Math.min(3, Math.max(0.1, view.k * f)), x = cx - r.left, y = cy - r.top; view.x = x - ((x - view.x) * k) / view.k; view.y = y - ((y - view.y) * k) / view.k; view.k = k; place(); }
    stage.addEventListener('wheel', (e) => { if (e.target.closest('textarea')) return; e.preventDefault(); if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY / 200), e.clientX, e.clientY); else { view.x -= e.deltaX; view.y -= e.deltaY; place(); } }, { passive: false });
    stage.addEventListener('dblclick', (e) => { const card = e.target.closest('.bc'), n = card && d.nodes.find((x) => x.id === card.dataset.id), w = e.target.dataset?.edge; if (w) { const x = d.edges.find((y) => y.id === w); return ctx.ask('Words on the arrow', x.label || '', (v) => change(() => { x.label = v; })); } if (!n) { const p = at(e); return addNode({ type: 'text', text: '', x: p[0] - 130, y: p[1] - 40 }, true); } if (n.type === 'text') write2(n); else if (n.type === 'file') ctx.goto(n.file); else if (n.type === 'group') ctx.ask('Group name', n.label || '', (v) => change(() => { n.label = v; })); });
    stage.addEventListener('keydown', (e) => { if (e.target !== stage) return; const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(); if (k === 'delete' || k === 'backspace') remove(); else if (mod && k === 'z') e.shiftKey ? travel(next, past) : travel(past, next); else if (mod && k === 'y') travel(next, past); else if (mod && k === 'a') { sel = new Set(d.nodes.map((n) => n.id)); draw(); } else if (k === 'enter' && sel.size === 1) write2(picked()[0]); else return; e.preventDefault(); e.stopPropagation(); });
    draw(); requestAnimationFrame(fit);
    return { fit, load(t) { if (t === last || editing) return; try { d = read(t); last = write(d); draw(true); } catch { /* keep what is shown */ } }, destroy() { editing?.blur(); removeEventListener('pointermove', pinch); removeEventListener('pointerup', lift); removeEventListener('pointercancel', lift); el.replaceChildren(); } };
  }
  globalThis.Boards = { read, write, side, curve, point, open, id };
})();
