/*
 * Notes as a table or a board. A view is a few lines in a note, so it stays plain text:
 *   ```view
 *   type: board        table, board or list
 *   from: #work        any search
 *   group: status      the property that makes the columns of a board
 *   show: due, owner   properties to show
 *   sort: due          -due for the other way round
 *   ```
 */
(function () {
  'use strict';
  const LIST = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  function read(text) {
    const o = {};
    for (const line of text.split('\n')) { const m = /^\s*(\w+)\s*:\s*(.*?)\s*$/.exec(line); if (m) o[m[1].toLowerCase()] = m[2]; }
    return { type: ['table', 'board', 'list'].includes(o.type) ? o.type : 'table', from: o.from || '', group: o.group || 'status', show: LIST(o.show), sort: o.sort || '', columns: LIST(o.columns) };
  }
  const value = (n, key) => (key === 'name' ? Vault.stem(n.path) : key === 'folder' ? Vault.folderOf(n.path) : key === 'tags' ? n.tags : key === 'tasks' ? (n.tasks.length ? `${n.tasks.filter((t) => t.done).length}/${n.tasks.length}` : '') : Object.entries(n.props).find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1]);
  const shown = (v) => (v === undefined || v === '' ? '' : Array.isArray(v) ? v.join(', ') : v === true ? 'Yes' : v === false ? 'No' : String(v));
  /** Empty values go last whichever way the list is sorted. */
  function sort(notes, by) {
    if (!by) return notes;
    const down = by[0] === '-', key = by.replace(/^-/, '');
    return [...notes].sort((a, b) => {
      const x = value(a, key), y = value(b, key), ex = shown(x) === '', ey = shown(y) === '';
      if (ex || ey) return ex - ey;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : shown(x).localeCompare(shown(y), undefined, { numeric: true, sensitivity: 'base' })) * (down ? -1 : 1);
    });
  }
  /** Columns of a board: the ones asked for first, then every other value in use, then notes without one. */
  function columns(notes, view) {
    const cols = new Map(view.columns.map((c) => [c.toLowerCase(), { name: c, notes: [] }])), none = [];
    for (const n of notes) { const v = shown(value(n, view.group)); if (!v) { none.push(n); continue; } const k = v.toLowerCase(); if (!cols.has(k)) cols.set(k, { name: v, notes: [] }); cols.get(k).notes.push(n); }
    return [...(none.length || !cols.size ? [{ name: '', notes: none }] : []), ...cols.values()];
  }
  /** The properties worth showing when none are named: the ones used most. */
  function common(notes, most = 4) { const c = new Map(); for (const n of notes) for (const k of Object.keys(n.props)) if (!/^(tags?|alias(es)?|cssclass(es)?)$/i.test(k)) c.set(k, (c.get(k) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1]).slice(0, most).map(([k]) => k); }

  /** Draws a view. ctx.find(query), ctx.path(), ctx.goto(path), ctx.setProp(path, key, value), ctx.add(view, group). */
  function draw(el, text, ctx) {
    const { h, icon } = Studio, view = read(text), here = ctx.path?.(), notes = sort(ctx.find(view.from).filter((n) => n.path !== here), view.sort), keys = view.show.length ? view.show : common(notes);
    const name = (n) => h('a', { class: 'view-name', tabindex: '0', role: 'link', onclick: (e) => { e.preventDefault(); e.stopPropagation(); ctx.goto(n.path); }, onkeydown: (e) => e.key === 'Enter' && ctx.goto(n.path) }, Vault.stem(n.path));
    const cell = (n, k) => {
      const v = value(n, k);
      if (['folder', 'tags', 'tasks', 'name'].includes(k)) return h('span', {}, shown(v));
      const kind = typeof v === 'boolean' ? 'checkbox' : /^\d{4}-\d\d-\d\d$/.test(v) ? 'date' : 'text', input = h('input', { type: kind, value: shown(v), 'aria-label': `${k} of ${Vault.stem(n.path)}` });
      if (kind === 'checkbox') input.checked = v;
      input.onchange = () => ctx.setProp(n.path, k, kind === 'checkbox' ? input.checked : Array.isArray(v) ? LIST(input.value) : typeof v === 'number' && input.value.trim() && !Number.isNaN(+input.value) ? +input.value : input.value);
      return input;
    };
    el.classList.add('view');
    const add = (group) => h('button', { class: 'btn ghost sm', onclick: () => ctx.add(view, group) }, icon('plus'), 'New');
    if (view.type === 'board') {
      let held = null;
      el.replaceChildren(h('div', { class: 'board' }, ...columns(notes, view).map((c) => {
        const col = h('div', { class: 'col' }, h('b', {}, c.name || `No ${view.group}`, h('small', {}, String(c.notes.length))), ...c.notes.map((n) => {
          const card = h('div', { class: 'card', draggable: 'true' }, name(n), ...keys.filter((k) => k !== view.group && shown(value(n, k))).map((k) => h('small', {}, `${k}: ${shown(value(n, k))}`)));
          card.ondragstart = (e) => { held = n; e.stopPropagation(); e.dataTransfer.setData('text/plain', Vault.stem(n.path)); e.dataTransfer.effectAllowed = 'move'; };
          card.ondragend = () => { held = null; };
          return card;
        }), add(c.name));
        col.ondragover = (e) => { if (held) { e.preventDefault(); e.stopPropagation(); col.classList.add('over'); } };
        col.ondragleave = (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); };
        col.ondrop = (e) => { col.classList.remove('over'); if (!held) return; e.preventDefault(); e.stopPropagation(); if (shown(value(held, view.group)) !== c.name) ctx.setProp(held.path, view.group, c.name); };
        return col;
      })));
    } else if (view.type === 'list') el.replaceChildren(h('ul', {}, ...notes.map((n) => h('li', {}, name(n)))), add());
    else el.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Name'), ...keys.map((k) => h('th', {}, k)))), h('tbody', {}, ...notes.map((n) => h('tr', {}, h('td', {}, name(n)), ...keys.map((k) => h('td', {}, cell(n, k))))))), add());
    if (!notes.length && view.type !== 'board') el.prepend(h('p', { class: 'hint' }, view.from ? `No notes match ${view.from}` : 'No notes yet'));
  }
  globalThis.Views = { read, sort, columns, common, value, draw };
})();
