// Notes: a workspace over a folder of Markdown files (apps/notes on the desktop).
// vault.js knows what notes mean, live.js formats while writing, render.js draws the reading view.
(() => {
  'use strict';
  const { $, $$, h, icon, toast, task, pick, onDrop, download, host } = Studio;
  const { EditorView, basicSetup, EditorState, Compartment, Transaction, Annotation, keymap, indentWithTab, markdown, markdownLanguage, HighlightStyle, syntaxHighlighting, autocompletion, startCompletion, openSearchPanel, placeholder, MiniSearch, tags: t } = Editor;
  const { nameOf, folderOf, stem, NOTE } = Vault;
  const DAILY = 'Daily', TEMPLATES = 'Templates', OLD = '_versions';
  const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i, SOUND = /\.(mp3|wav|m4a|ogg|flac|aac)$/i, FILM = /\.(mp4|webm|mov|m4v)$/i;

  // ---------- Storage: Files on the desktop, or memory in a plain browser tab ----------
  let useFiles = false, root = '/apps/notes';
  const memory = new Map(); // path -> { content, updatedAt }
  const rel = (path) => (path.startsWith(root + '/') ? path.slice(root.length + 1) : path.replace(/^\/+/, ''));
  const store = {
    async walk() {
      if (!useFiles) return { files: [...memory].map(([path, f]) => ({ path, updatedAt: f.updatedAt })), folders: [] };
      const files = [], folders = [];
      let wave = [''];
      while (wave.length) {
        const lists = await Promise.all(wave.map((d) => host.list(d)));
        wave = [];
        for (const e of lists.flat()) {
          const path = rel(e.path);
          if (path === OLD || path.startsWith(OLD + '/')) continue;
          if (e.type === 'folder') { folders.push(path); wave.push(path); } else files.push({ path, updatedAt: e.updatedAt });
        }
      }
      return { files, folders };
    },
    async text(path) { if (!useFiles) return memory.get(path)?.content ?? ''; return (await host.readFile(path)).text(); },
    async file(path) { if (!useFiles) { const f = memory.get(path); if (!f) throw new Error('Not found'); return new File([f.content], nameOf(path)); } return host.readFile(path); },
    async write(path, content) {
      if (!useFiles) return void memory.set(path, { content, updatedAt: Date.now() });
      if (typeof content === 'string') return host.write(path, content, { mime: 'text/markdown', overwrite: true });
      return host.write(path, content, { encoding: 'blob', mime: content.type || 'application/octet-stream', overwrite: true });
    },
    async move(from, to) { if (!useFiles) { memory.set(to, memory.get(from)); memory.delete(from); return; } await host.move(from, to); },
    async remove(path) { if (!useFiles) { for (const k of [...memory.keys()]) if (k === path || k.startsWith(path + '/')) memory.delete(k); return; } await host.remove(path); },
    async mkdir(path) { if (useFiles) await host.mkdir(path); },
  };

  // ---------- Shared document handles (A02 phy.documents, with vault fallback) ----------
  const docs = () => (typeof NoteDocuments !== 'undefined' ? NoteDocuments.api() : null);
  const shared = new Map(); // path -> session
  let sharedPath = null;
  const conflictBox = $('#doc-conflict');
  const conflictView = $('#conflict-view');
  const draftBox = $('#doc-draft');
  let draftsMap = {};
  let pendingDraft = null;
  function setSaveState(label) {
    const el = $('#save-state');
    if (el) el.textContent = label;
  }
  function showConflict(session) {
    if (!conflictBox) return;
    const on = Boolean(session?.conflict);
    conflictBox.hidden = !on;
    if (conflictView) conflictView.hidden = !on;
    if (on) {
      const c = session.conflict;
      $('#doc-conflict-text').textContent = c.message || 'This file changed in another window.';
      document.documentElement.dataset.docConflict = '1';
      const mine = vault.notes.get(sharedPath)?.text || '';
      const theirs = c.remoteText || '';
      if ($('#conflict-mine')) $('#conflict-mine').textContent = mine;
      if ($('#conflict-theirs')) $('#conflict-theirs').textContent = theirs;
    } else {
      delete document.documentElement.dataset.docConflict;
      if ($('#conflict-mine')) $('#conflict-mine').textContent = '';
      if ($('#conflict-theirs')) $('#conflict-theirs').textContent = '';
    }
  }
  function showDraftBanner(on, message) {
    if (!draftBox) return;
    draftBox.hidden = !on;
    if (on && message) $('#doc-draft-text').textContent = message;
  }
  async function persistDrafts() {
    try { await Phy.store.set(NoteDrafts.STORE_KEY, JSON.stringify(draftsMap)); } catch { /* quota */ }
  }
  function rememberDraft(path) {
    const session = shared.get(path) || { path, name: path };
    const id = NoteDrafts.draftId(session);
    const n = vault.notes.get(path);
    if (!id || !n) return;
    draftsMap = NoteDrafts.putDraft(draftsMap, id, { text: n.text, rev: session.rev, path, name: session.name });
    persistDrafts();
  }
  async function loadDrafts() {
    try { draftsMap = NoteDrafts.parseDrafts(await Phy.store.get(NoteDrafts.STORE_KEY)); } catch { draftsMap = {}; }
  }
  function setSharedDirty(path, on) {
    const session = shared.get(path);
    if (!session) { Studio.unsaved(dirty.size > 0); return; }
    session.dirty = on;
    docs()?.setDirty?.(on);
    Studio.unsaved(on || dirty.size > 0);
  }
  function rememberShared(path, opened) {
    const session = NoteDocuments.bind(shared.get(path) || NoteDocuments.emptySession(), opened);
    shared.set(path, session);
    sharedPath = path;
    showConflict(session);
    return session;
  }
  async function loadOpenedDocument(opened) {
    let payload = opened;
    const api = docs();
    if (api && opened?.handle && !(await NoteDocuments.payloadText(opened))) {
      try { payload = { ...opened, ...(await api.read(opened.handle)) }; } catch { /* keep metadata-only open */ }
    }
    const text = await NoteDocuments.payloadText(payload);
    const rawName = opened?.name || 'Untitled.md';
    const name = NOTE.test(rawName) ? rawName : `${Vault.fileName(rawName)}.md`;
    const path = free(name);
    put(path, text || '');
    times.set(path, Date.now());
    rememberShared(path, { ...opened, name });
    setSharedDirty(path, false);
    if (mode === 'read') { mode = 'live'; view.set('live'); }
    open(path, { focus: true });
    return path;
  }
  async function saveShared(path, asCopy = false, { quiet = false } = {}) {
    const api = docs();
    const session = shared.get(path);
    const n = vault.notes.get(path);
    if (!n) return false;
    if (!api) return false;
    if (asCopy || !session?.handle) {
      const result = await api.saveAs(n.text, { suggestedName: session?.name || nameOf(path) });
      rememberShared(path, result && typeof result === 'object' ? result : { handle: result, name: session?.name || nameOf(path) });
      NoteDocuments.applySaved(shared.get(path), result);
      setSharedDirty(path, false);
      showConflict(shared.get(path));
      if (!quiet) toast('Saved');
      return true;
    }
    try {
      await NoteDocuments.saveWith(api, session, n.text);
      setSharedDirty(path, false);
      showConflict(session);
      if (!quiet) toast('Saved');
      return true;
    } catch (err) {
      if (NoteDocuments.isConflict(err)) {
        try {
          const remote = typeof api.read === 'function' ? await api.read(session.handle) : null;
          const remoteText = await NoteDocuments.payloadText(remote);
          session.conflict = session.conflict || {};
          session.conflict.remoteText = remoteText;
          if (remote?.rev) session.conflict.actual = remote.rev;
        } catch { /* still show the banner */ }
        showConflict(session);
        setSaveState('Conflict');
        toast('Could not save: this file changed in another window', 'error');
        return false;
      }
      throw err;
    }
  }
  async function reloadShared() {
    const api = docs();
    const path = sharedPath;
    const session = shared.get(path);
    if (!api || !session?.handle) return;
    const next = typeof api.read === 'function' ? await api.read(session.handle) : await api.open();
    const text = await NoteDocuments.payloadText(next);
    rememberShared(path, next && typeof next === 'object' ? next : session);
    if (text != null && text !== '') { put(path, text); syncViews(path, text); dirty.delete(path); }
    setSharedDirty(path, false);
    showConflict(shared.get(path));
    toast('Reloaded');
  }

  // ---------- The vault ----------
  const vault = new Vault(), times = new Map(), dirty = new Set();
  let folders = new Set(), stamp = 0;
  const index = new MiniSearch({ idField: 'path', fields: ['name', 'text'], storeFields: ['path'], searchOptions: { boost: { name: 4 }, prefix: true, fuzzy: (w) => (w.length > 4 ? 0.2 : false), combineWith: 'AND' } });
  const doc = (n) => ({ path: n.path, name: [stem(n.path), ...n.aliases, ...n.headings.map((x) => x.text)].join(' '), text: n.text });
  function put(path, text) { const n = vault.set(path, text); if (index.has(path)) index.replace(doc(n)); else index.add(doc(n)); stamp++; return n; }
  function drop(path) { vault.delete(path); if (index.has(path)) index.discard(path); times.delete(path); dirty.delete(path); stamp++; }
  async function reload() {
    const { files, folders: found } = await store.walk(), now = new Set(files.map((f) => f.path));
    if ([...folders].sort().join('\n') !== [...found].sort().join('\n')) stamp++;
    folders = new Set(found);
    for (const p of [...vault.notes.keys(), ...vault.files]) if (!now.has(p) && !dirty.has(p) && !shared.has(p)) { drop(p); closePath(p); } // A project document is not in the vault.
    const changed = files.filter((f) => NOTE.test(f.path) && !dirty.has(f.path) && (!vault.notes.has(f.path) || times.get(f.path) !== f.updatedAt));
    for (const f of files) if (!NOTE.test(f.path) && !vault.files.has(f.path)) { vault.addFile(f.path); stamp++; }
    for (let i = 0; i < changed.length; i += 40) await Promise.all(changed.slice(i, i + 40).map(async (f) => {
      const text = await store.text(f.path);
      if (dirty.has(f.path)) return;
      times.set(f.path, f.updatedAt);
      if (vault.notes.get(f.path)?.text !== text) { put(f.path, text); syncViews(f.path, text); }
    }));
  }
  const taken = (path) => { const k = path.toLowerCase(); return [...vault.notes.keys(), ...vault.files].some((p) => p.toLowerCase() === k); };
  function free(path) { if (!taken(path)) return path; const dot = path.lastIndexOf('.'), a = path.slice(0, dot).replace(/ \d+$/, ''), b = path.slice(dot); for (let n = 2; ; n++) if (!taken(`${a} ${n}${b}`)) return `${a} ${n}${b}`; }
  const join = (dir, name) => (dir ? `${dir}/${name}` : name);

  // Saving waits for a short pause in typing. Each note is written once at a time, newest text last.
  let timer = 0, writing = Promise.resolve();
  const kept = new Map(); // path -> when its last earlier version was kept
  async function keepVersion(path, text) {
    if (!useFiles || !text.trim() || Date.now() - (kept.get(path) || 0) < 600000) return;
    kept.set(path, Date.now());
    const dir = `${OLD}/${path}`, name = `${Vault.date(new Date(), 'YYYY-MM-DD HH.mm.ss')}.md`;
    try { await store.write(`${dir}/${name}`, text); const all = (await host.list(dir)).map((e) => e.name).sort(); for (const old of all.slice(0, -30)) await host.remove(`${dir}/${old}`); } catch { /* Earlier versions are extra: the note itself still saves. */ }
  }
  const before = new Map(); // path -> text as it was before this round of edits
  function changed(path, text) {
    if (!before.has(path)) before.set(path, vault.notes.get(path)?.text ?? '');
    put(path, text); dirty.add(path);
    setSharedDirty(path, true);
    setSaveState('Unsaved');
    rememberDraft(path);
    clearTimeout(timer); timer = setTimeout(flush, 600);
    later();
  }
  function flush() {
    clearTimeout(timer);
    for (const p of panes) p.saveBoard?.();
    writing = writing.then(async () => {
      for (const path of [...dirty]) {
        const n = vault.notes.get(path);
        dirty.delete(path);
        if (!n) continue;
        try {
          const old = before.get(path); before.delete(path); if (old) await keepVersion(path, old);
          if (shared.has(path) && docs()) {
            const ok = await saveShared(path, false, { quiet: true });
            if (!ok) { dirty.add(path); continue; }
          } else {
            await store.write(path, n.text);
          }
          if (!dirty.has(path)) {
            times.set(path, Date.now());
            const session = shared.get(path) || { path, name: path };
            const id = typeof NoteDrafts !== 'undefined' ? NoteDrafts.draftId(session) : null;
            if (id) { draftsMap = NoteDrafts.clearDraft(draftsMap, id); persistDrafts(); }
            setSaveState('Saved');
          }
        } catch (err) { if (vault.notes.has(path)) dirty.add(path); toast(`Could not save ${stem(path)}: ${err.message}`, 'error'); }
      }
      status();
    });
    return writing;
  }

  // ---------- Panes and tabs ----------
  const GRAPH = ':graph', CANVAS = /\.canvas$/i, isCanvas = (p) => CANVAS.test(p || ''), label = (p) => (isCanvas(p) ? nameOf(p).replace(CANVAS, '') : stem(p));
  let panes = [], active = null, mode = 'live';
  const Sync = Annotation.define();
  const current = () => (active?.path && active.path !== GRAPH && vault.notes.has(active.path) ? vault.notes.get(active.path) : null);
  const highlight = HighlightStyle.define([
    { tag: t.strong, fontWeight: '700' }, { tag: t.emphasis, fontStyle: 'italic' }, { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: [t.link, t.url], color: 'var(--accent)' }, { tag: t.monospace, fontFamily: 'var(--mono)', fontSize: '.92em' },
    { tag: [t.processingInstruction, t.meta, t.punctuation, t.contentSeparator], color: 'var(--muted)' },
  ]);
  const theme = EditorView.theme({
    '&': { color: 'var(--text)', backgroundColor: 'transparent' }, '.cm-content': { caretColor: 'var(--action)' }, '.cm-cursor': { borderLeftColor: 'var(--action)', borderLeftWidth: '2px' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-soft) !important' },
    '.cm-activeLine': { backgroundColor: 'transparent' }, '.cm-searchMatch': { backgroundColor: 'var(--hl)' }, '.cm-panels': { backgroundColor: 'var(--surface-2)', color: 'var(--text)' },
    '.cm-tooltip': { backgroundColor: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '10px', overflow: 'hidden' }, '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
  });
  function wrap(v, mark) {
    const { from, to } = v.state.selection.main, text = v.state.sliceDoc(from, to), n = mark.length, on = v.state.sliceDoc(from - n, from) === mark && v.state.sliceDoc(to, to + n) === mark;
    v.dispatch(on ? { changes: [{ from: from - n, to: from }, { from: to, to: to + n }], selection: { anchor: from - n, head: to - n } } : { changes: { from, to, insert: mark + text + mark }, selection: { anchor: from + n, head: to + n } });
    return true;
  }
  const put2 = (text, cursor = text.length) => (v, _c, from, to) => v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + cursor }, userEvent: 'input' });
  const SLASH = [
    ['Heading 1', '# '], ['Heading 2', '## '], ['Heading 3', '### '], ['Bullet list', '- '], ['Numbered list', '1. '], ['Task', '- [ ] '], ['Quote', '> '], ['Callout', '> [!note] Title\n> ', 17], ['Warning', '> [!warning] '],
    ['Table', '| Name | Value |\n| --- | --- |\n|  |  |\n', 34], ['Code', '```\n\n```', 4], ['Diagram', '```mermaid\ngraph LR\n  A --> B\n```'], ['Maths', '$$\n\n$$', 3], ['Table of notes', '```view\ntype: table\nfrom: \nsort: name\n```\n', 26], ['Board of notes', '```view\ntype: board\nfrom: \ngroup: status\ncolumns: To do, Doing, Done\n```\n', 26], ['Line', '---\n'], ['Link to a note', '[[]]', 2], ['Embed a note or file', '![[]]', 3],
  ];
  /** Menus while typing: / for blocks, [[ for notes, # for tags. */
  function complete(ctx) {
    const line = ctx.state.doc.lineAt(ctx.pos), text = line.text.slice(0, ctx.pos - line.from);
    let m = /(!?)\[\[([^[\]|]*)$/.exec(text);
    if (m) {
      const [target, head] = m[2].split('#'), at = ctx.pos - m[2].length, end = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === ']]';
      const fill = (value) => (v, _c, from, to) => v.dispatch({ changes: { from, to, insert: value + (end ? '' : ']]') }, selection: { anchor: from + value.length + 2 }, userEvent: 'input' });
      if (head !== undefined) { const path = vault.resolve(target, active?.path), n = vault.notes.get(path); return n ? { from: at + target.length + 1, options: n.headings.map((x) => ({ label: x.text, apply: fill(x.text) })) } : null; }
      return { from: at, options: [...[...vault.notes.values()].flatMap((n) => [{ label: stem(n.path), detail: folderOf(n.path), apply: fill(vault.linkTo(n.path)) }, ...n.aliases.map((a) => ({ label: a, detail: stem(n.path), apply: fill(`${vault.linkTo(n.path)}|${a}`) }))]), ...[...vault.files].map((f) => ({ label: nameOf(f), detail: folderOf(f), apply: fill(vault.linkTo(f)), boost: m[1] ? 1 : -1 }))] };
    }
    m = /^\s*\/([\w ]*)$/.exec(text);
    if (m) return { from: ctx.pos - m[1].length - 1, filter: true, options: [...SLASH.map(([label, insert, c], i) => ({ label: `/${label}`, displayLabel: label, apply: put2(insert, c), boost: -i / 10 })), { label: '/Today', displayLabel: "Today's date", apply: (v, c, a, b) => put2(Vault.date(new Date()))(v, c, a, b), boost: -3 }] };
    m = /(?:^|[\s(,;])#([\p{L}\p{N}_/-]*)$/u.exec(text);
    if (m && (m[1] || ctx.explicit)) return { from: ctx.pos - m[1].length, options: vault.tags().map((x) => ({ label: x.tag, detail: String(x.count) })) };
    return null;
  }
  const liveContext = (path) => ({
    version: () => stamp,
    path,
    find: (q) => search(q, 500).map((r) => vault.notes.get(r.path)),
    goto: (p) => open(p),
    setProp: (p, k, v) => task('Could not change it', () => { const n = vault.notes.get(p), props = { ...n.props }, key = Object.keys(props).find((x) => x.toLowerCase() === k.toLowerCase()) || k; if (v === '') delete props[key]; else props[key] = v; replace(p, Vault.setProperties(n.text, props)); }),
    add: (w, group) => { const tag = /#([\p{L}\p{N}_/-]+)/u.exec(w.from)?.[1], dir = /path:"?([^"\s]+)/.exec(w.from)?.[1], props = {}; if (group) props[w.group] = group; if (tag) props.tags = [tag]; create({ dir: dir && folders.has(dir) ? dir : undefined, text: Object.keys(props).length ? Vault.setProperties('', props) : '' }); },
    resolve: (target) => vault.resolve(target, path()) || (shared.has(path()) && FILE.test(target) ? target : null), // A project's files are not known here.
    open: (target, heading, beside) => follow(target, heading, path(), beside),
    tag: (tag) => searchFor(`#${tag}`),
    embed: (el, target, heading, size, depth) => embed(el, target, heading, size, depth, path()),
  });
  const urls = new Map(); // path -> object URL of a picture, sound or video
  async function embed(el, target, heading, size, depth, from) {
    const path = vault.resolve(target, from);
    if (!path) { el.classList.add('missing'); el.textContent = `${target} was not found`; return; }
    if (vault.notes.has(path)) {
      if (depth > 3) { el.textContent = stem(path); return; }
      const n = vault.notes.get(path), part = heading ? Vault.section(n.text, heading) : null, box = h('div', { class: 'embed-note' }, h('a', { class: 'wiki embed-from', 'data-note': vault.linkTo(path), 'data-heading': heading }, stem(path), heading ? ` › ${heading}` : '')), body = h('div', { class: 'preview' });
      box.append(body); el.replaceChildren(box);
      return Render.into(body, part ? n.text.slice(part.from, part.to) : heading ? 'That heading was not found.' : n.text, liveContext(() => path), depth + 1);
    }
    try {
      if (!urls.has(path)) { const file = await store.file(path), type = file.type || (PICTURE.test(path) ? `image/${path.split('.').pop().toLowerCase().replace('jpg', 'jpeg').replace('svg', 'svg+xml')}` : ''); urls.set(path, URL.createObjectURL(new Blob([file], { type }))); }
      const src = urls.get(path), w = /^\d+/.exec(size || '')?.[0];
      if (PICTURE.test(path)) { const img = h('img', { alt: nameOf(path) }); if (w) img.width = +w; const seen = new Promise((ok) => { img.onload = img.onerror = ok; }); img.src = src; el.replaceChildren(img); return await seen; }
      if (SOUND.test(path)) return void el.replaceChildren(h('audio', { controls: '', src }));
      if (FILM.test(path)) return void el.replaceChildren(h('video', { controls: '', src }));
      el.replaceChildren(h('a', { class: 'wiki', href: src, download: nameOf(path) }, nameOf(path)));
    } catch (err) { el.textContent = `Could not open ${nameOf(path)}: ${err.message}`; }
  }

  function makePane() {
    const p = { tabs: [], path: null, states: new Map(), look: new Compartment(), back: [], ahead: [] };
    p.bar = h('div', { class: 'tab-bar', role: 'tablist' });
    p.title = h('input', { class: 'title', 'aria-label': 'Note name', spellcheck: 'false' });
    p.props = h('div', { class: 'props' });
    p.edit = h('div', { class: 'edit' });
    p.read = h('article', { class: 'preview read' });
    p.map = h('div', { class: 'map', hidden: '' });
    p.head = h('div', { class: 'head' }, p.title, p.props);
    p.body = h('div', { class: 'page' }, p.head, p.edit, p.read);
    p.el = h('section', { class: 'pane' }, p.bar, p.body, p.map);
    p.ctx = liveContext(() => p.path);
    p.view = new EditorView({ parent: p.edit, state: EditorState.create({ doc: '' }) });
    p.el.addEventListener('pointerdown', () => focusPane(p), true);
    p.el.addEventListener('focusin', () => focusPane(p));
    p.title.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); p.title.blur(); p.view.focus(); } if (e.key === 'Escape') { p.title.value = stem(p.path); p.view.focus(); } });
    p.title.addEventListener('blur', () => { const name = Vault.fileName(p.title.value); if (p.path && p.path !== GRAPH && name !== stem(p.path)) task('Could not rename the note', () => rename(p.path, join(folderOf(p.path), `${name}.md`))).then(() => { if (p.path) p.title.value = stem(p.path); }); });
    p.read.addEventListener('click', (e) => clickRead(e, p));
    p.read.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('a.wiki, a.tag, a.phy-doc')) clickRead(e, p); });
    p.read.addEventListener('change', (e) => { const i = e.target.dataset?.task, n = vault.notes.get(p.path); if (i === undefined || !n?.tasks[i]) return; replace(p.path, n.text.slice(0, n.tasks[i].at) + (e.target.checked ? 'x' : ' ') + n.text.slice(n.tasks[i].at + 1)); });
    panes.push(p); $('#panes').append(p.el);
    return p;
  }
  async function openPhyDoc(href) {
    try {
      const { parsePhyDocHref, citationToOpenDocument } = globalThis.PhyDoc;
      const parsed = parsePhyDocHref(href);
      if (!parsed) return;
      const session = shared.get(sharedPath);
      const req = citationToOpenDocument(parsed, { workspaceId: session?.workspaceId, placement: 'split' });
      if (typeof Phy?.openDocument === 'function') await Phy.openDocument(req);
      else parent.postMessage({ phy: 'os.openDocument', ...req }, '*');
    } catch (err) { toast(err.message || 'Could not open the citation', 'error'); }
  }
  function clickRead(e, p) {
    const cite = e.target.closest('a.phy-doc');
    if (cite) { e.preventDefault(); openPhyDoc(cite.dataset.phyDoc || cite.getAttribute('href')); return; }
    const a = e.target.closest('a.wiki, a.tag');
    if (!a || a.download) return;
    e.preventDefault();
    if (a.dataset.tag) searchFor(`#${a.dataset.tag}`); else follow(a.dataset.note, a.dataset.heading, p.path, e.ctrlKey || e.metaKey);
  }
  function focusPane(p) { if (active === p) return; active = p; for (const q of panes) q.el.classList.toggle('active', q === p); drawTree(); drawFacts(); status(); }
  const looks = () => (mode === 'source' ? [EditorView.editorAttributes.of({ class: 'source' })] : null);
  function stateFor(p, path) {
    if (!p.states.has(path)) p.states.set(path, EditorState.create({ doc: vault.notes.get(path).text, extensions: [
      keymap.of([
        { key: 'Mod-b', run: (v) => wrap(v, '**') }, { key: 'Mod-i', run: (v) => wrap(v, '*') }, { key: 'Mod-Shift-h', run: (v) => wrap(v, '==') }, { key: 'Mod-e', run: (v) => wrap(v, '`') },
        { key: 'Mod-k', run: (v) => { const { from, to } = v.state.selection.main, s = v.state.sliceDoc(from, to); v.dispatch({ changes: { from, to, insert: `[[${s}]]` }, selection: { anchor: from + 2 + s.length } }); startCompletion(v); return true; } },
      ]),
      basicSetup, keymap.of([indentWithTab]), markdown({ base: markdownLanguage }), syntaxHighlighting(highlight), theme, EditorView.lineWrapping, placeholder('Write, or press / for blocks'),
      autocompletion({ override: [complete], icons: false }), p.look.of(looks() || Live.extension(p.ctx)),
      EditorView.contentAttributes.of({ spellcheck: 'true', 'aria-label': 'Note text' }),
      EditorView.domEventHandlers({ paste: (e, v) => addPasted([...(e.clipboardData?.files || [])], v), drop: (e) => { if (e.dataTransfer?.files.length) return true; return false; } }),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return;
        const text = u.state.doc.toString();
        for (const q of panes) if (q !== p) { if (q.path === p.path && !u.transactions.some((x) => x.annotation(Sync))) q.view.dispatch({ changes: u.changes, annotations: [Sync.of(true), Transaction.addToHistory.of(false)] }); else if (q.path !== p.path) q.states.delete(p.path); }
        if (!u.transactions.some((x) => x.annotation(Sync))) { changed(p.path, text); setSharedDirty(p.path, true); drawProps(p); if (mode === 'split') drawRead(p); }
      }),
    ] }));
    return p.states.get(path);
  }
  /** Shows text that changed somewhere else (an agent, a rename, another window) in every open editor. */
  function syncViews(path, text) {
    for (const p of panes) {
      if (p.path !== path) { p.states.delete(path); continue; }
      const old = p.view.state.doc.toString();
      if (old === text) continue;
      let a = 0, b = 0;
      while (a < old.length && a < text.length && old[a] === text[a]) a++;
      while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
      p.view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) }, annotations: Sync.of(true) });
      drawProps(p); if (mode === 'read') drawRead(p);
    }
  }
  /** Changes a note from outside its editor. */
  function replace(path, text) { changed(path, text); syncViews(path, text); later(); }

  function show(p, path, { heading = '', at = null, focus = false, history = true } = {}) {
    if (p.path && vault.notes.has(p.path)) p.states.set(p.path, p.view.state);
    if (history && p.path && p.path !== path) { p.back.push(p.path); p.ahead = []; if (p.back.length > 60) p.back.shift(); }
    p.path = path;
    if (path && !p.tabs.includes(path)) p.tabs.push(path);
    focusPane(p);
    const map = path === GRAPH, board = isCanvas(path);
    closeBoard(p);
    p.body.hidden = map || board || !path; p.map.hidden = !map && !board;
    if (map) drawGraph(p); else stopGraph(p);
    if (board) openBoard(p);
    if (path && !map && !board) {
      p.view.setState(stateFor(p, path));
      p.view.dispatch({ effects: p.look.reconfigure(looks() || Live.extension(p.ctx)) });
      p.title.value = stem(path); drawProps(p); p.body.scrollTop = 0;
      if (mode === 'read' || mode === 'split') drawRead(p).then(() => { if (heading) [...p.read.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((x) => x.textContent.trim().toLowerCase() === heading.toLowerCase())?.scrollIntoView(); });
      else {
        const n = vault.notes.get(path), pos = at ?? (heading ? Vault.section(n.text, heading)?.from : null);
        if (pos != null) p.view.dispatch({ selection: { anchor: Math.min(pos, n.text.length) }, effects: EditorView.scrollIntoView(Math.min(pos, n.text.length), { y: 'start', yMargin: 60 }) });
        if (focus) p.view.focus();
      }
    }
    if (innerWidth <= 760) $('#work').classList.remove('left-on', 'right-on');
    if (shared.has(path)) { sharedPath = path; showConflict(shared.get(path)); } else showConflict(null);
    drawTabs(p); drawTree(); drawFacts(); status(); remember();
  }
  function closeTab(p, path) {
    const i = p.tabs.indexOf(path);
    if (i < 0) return;
    p.tabs.splice(i, 1); p.states.delete(path);
    if (!p.tabs.length && panes.length > 1) { stopGraph(p); p.view.destroy(); p.el.remove(); panes = panes.filter((q) => q !== p); if (active === p) { active = null; focusPane(panes[0]); } remember(); return; }
    if (p.path === path) { p.path = null; show(p, p.tabs[Math.min(i, p.tabs.length - 1)] || null, { history: false }); } else drawTabs(p);
    remember();
  }
  const closePath = (path) => { for (const p of [...panes]) { p.back = p.back.filter((x) => x !== path); closeTab(p, path); } };
  function drawTabs(p) {
    const tab = (path) => {
      const name = path === GRAPH ? 'Map' : label(path);
      return h('div', { class: 'tab', role: 'tab', 'aria-selected': String(path === p.path), title: path === GRAPH ? '' : path, onclick: () => show(p, path), onauxclick: (e) => e.button === 1 && closeTab(p, path) }, path === GRAPH ? icon('graph') : isCanvas(path) ? icon('square') : null, h('span', {}, name), h('button', { title: `Close ${name}`, onclick: (e) => { e.stopPropagation(); closeTab(p, path); } }, icon('x')));
    };
    p.bar.replaceChildren(...p.tabs.map(tab), h('button', { class: 'tab-new', title: 'New note', onclick: () => { focusPane(p); create(); } }, icon('plus')));
    p.bar.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function drawRead(p) { const n = vault.notes.get(p.path); if (n) await Render.into(p.read, n.text, p.ctx); }
  function setMode(m) {
    mode = m; $('#work').dataset.mode = m;
    for (const p of panes) if (p.path && p.path !== GRAPH && !isCanvas(p.path)) {
      p.view.dispatch({ effects: p.look.reconfigure(looks() || Live.extension(p.ctx)) });
      if (m === 'read' || m === 'split') drawRead(p);
    }
    remember();
  }
  function beside(path = active?.path) { if (panes.length > 2) return toast('Three notes side by side is the most'); const p = makePane(); show(p, path || null); }
  const open = (path, o) => { if (o?.beside) beside(path); else show(active || panes[0], path, o); };
  const FILE = /\.(pdf|canvas|csv|tsv|xlsx?|docx?|json|zip|html?|png|jpe?g|gif|webp|avif|svg|bmp|mp3|wav|m4a|ogg|flac|mp4|webm|mov)$/i; // A link to one of these never makes a note.
  /** Open a file of the project beside this note. False when the project has no such file. */
  async function openInProject(target) {
    if (!target || typeof Phy?.openDocument !== 'function') return false;
    for (const path of NOTE.test(target) || FILE.test(target) ? [target] : [`${target}.md`, target]) {
      try { await Phy.openDocument({ path, mode: 'readwrite', placement: 'split' }); return true; } catch (err) {
        if (!['not_found', 'not-found', 'unavailable'].includes(err.code)) { toast(err.message || `Could not open ${nameOf(target)}`, 'error'); return true; }
      }
    }
    return false;
  }
  async function follow(target, heading, from, side) {
    // A note opened from a project links to that project's files. Those come first: Notes' own folder may hold a namesake.
    if (shared.has(from) && await openInProject(target)) return;
    let path = vault.resolve(target, from);
    if (!path && FILE.test(target)) return toast(`${nameOf(target)} was not found`, 'error');
    if (isCanvas(path)) return open(path, { beside: side });
    if (path && !vault.notes.has(path)) { const file = await store.file(path); return download(file, nameOf(path)); }
    if (!path) path = await make(join(target.includes('/') ? folderOf(target) : folderOf(from || ''), `${Vault.fileName(nameOf(target).replace(NOTE, ''))}.md`), '');
    open(path, { heading, beside: side });
  }

  // ---------- Making, renaming, removing ----------
  async function make(path, text) { path = free(path); put(path, text); times.set(path, Date.now()); for (let d = folderOf(path); d; d = folderOf(d)) folders.add(d); await store.write(path, text); later(); return path; }
  async function create({ name = 'Untitled', text = '', dir } = {}) {
    const path = await make(join(dir ?? (current() ? folderOf(active.path) : ''), `${Vault.fileName(name)}.md`), text);
    if (mode === 'read') { mode = 'live'; view.set('live'); }
    open(path);
    if (name === 'Untitled') { active.title.focus(); active.title.select(); } else active.view.focus();
    return path;
  }
  async function rename(old, path) {
    if (old === path) return;
    await flush();
    const clash = taken(path) && old.toLowerCase() !== path.toLowerCase();
    if (clash) throw new Error('There is already a note with that name');
    await store.move(old, path);
    const isNote = vault.notes.has(old), mended = vault.rename(old, path);
    if (isNote) { if (index.has(old)) index.discard(old); times.set(path, times.get(old)); times.delete(old); }
    for (const p of panes) { p.tabs = p.tabs.map((x) => (x === old ? path : x)); p.back = p.back.map((x) => (x === old ? path : x)); if (p.states.has(old)) { p.states.set(path, p.states.get(old)); p.states.delete(old); } if (p.path === old) { p.path = path; p.boardPath = path; p.title.value = stem(path); } drawTabs(p); }
    if (urls.has(old)) { urls.set(path, urls.get(old)); urls.delete(old); }
    if (isNote) put(path, vault.notes.get(path).text);
    for (const m of mended) { const { text } = vault.notes.get(m); put(m, text); dirty.add(m); syncViews(m, text); }
    await flush(); later(); remember();
    if (mended.filter((m) => m !== path).length) toast(`Links updated in ${mended.length} ${mended.length === 1 ? 'note' : 'notes'}`);
  }
  async function moveFolder(old, path) {
    if (path === old || path.startsWith(old + '/')) return;
    const inside = [...vault.notes.keys(), ...vault.files].filter((p) => p.startsWith(old + '/'));
    for (const p of inside) await rename(p, free(path + p.slice(old.length)));
    await store.remove(old).catch(() => {});
    folders = new Set([...folders].map((f) => (f === old || f.startsWith(old + '/') ? path + f.slice(old.length) : f))); later();
  }
  async function trash(path) {
    await flush();
    await store.remove(path);
    if (vault.notes.has(path) || vault.files.has(path)) { closePath(path); drop(path); } else { for (const p of [...vault.notes.keys(), ...vault.files]) if (p.startsWith(path + '/')) { closePath(p); drop(p); } folders = new Set([...folders].filter((f) => f !== path && !f.startsWith(path + '/'))); }
    toast(useFiles ? `${stem(path)} is in the Trash` : `${stem(path)} deleted`); later();
  }
  async function daily(d = new Date()) {
    const path = `${DAILY}/${Vault.date(d)}.md`;
    if (vault.notes.has(path)) return path;
    const tpl = vault.notes.get(`${TEMPLATES}/Daily.md`);
    return make(path, tpl ? Vault.fill(tpl.text, { title: Vault.date(d), now: d }) : `# ${Vault.date(d, 'dddd, D MMMM YYYY')}\n\n- [ ] \n`);
  }
  async function addFiles(files, dir = folderOf(active?.path || '')) {
    const out = [];
    for (const f of files) out.push(NOTE.test(f.name) ? await make(join(dir, `${Vault.fileName(f.name.replace(NOTE, ''))}.md`), await f.text()) : await (async () => { const path = free(join('Files', f.name.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').trim() || 'file')); await store.write(path, f); folders.add('Files'); vault.addFile(path); return path; })());
    stamp++; later(); return out;
  }
  function addPasted(files, v) {
    if (!files.length) return false;
    task('Could not add the file', async () => { const named = files.map((f) => (/^image\.\w+$/.test(f.name) ? new File([f], `Pasted ${Vault.date(new Date(), 'YYYY-MM-DD HH.mm.ss')}.${f.name.split('.').pop()}`, { type: f.type }) : f)), paths = await addFiles(named); v.dispatch(v.state.replaceSelection(paths.map((p) => `![[${vault.linkTo(p)}]]`).join('\n'))); });
    return true;
  }

  // ---------- Files on the left ----------
  const closed = new Set();
  let drag = null, treeSeen = '';
  function searchFor(q) { $('#work').classList.add('left-on'); $('#work').classList.remove('left-off'); $('#search').value = q; drawTree(); }
  /** Results for words, "exact phrases", #tag, path:folder and [property:value]. */
  function search(q, limit = 60) {
    let words = q;
    const tests = [], take = (re, fn) => { words = words.replace(re, (...m) => { tests.push(fn(...m)); return ' '; }); };
    take(/\[([^\]:]+)(?::([^\]]*))?\]/g, (_, k, v) => (n) => { const x = Object.entries(n.props).find(([p]) => p.toLowerCase() === k.trim().toLowerCase())?.[1]; return x !== undefined && (v === undefined || [x].flat().some((y) => String(y).toLowerCase() === v.trim().toLowerCase())); });
    take(/(?:tag:)?#([\p{L}\p{N}_/-]+)/gu, (_, x) => (n) => n.tags.some((y) => y.toLowerCase() === x.toLowerCase() || y.toLowerCase().startsWith(`${x.toLowerCase()}/`)));
    take(/path:("[^"]+"|\S+)/g, (_, x) => (n) => n.path.toLowerCase().includes(x.replace(/"/g, '').toLowerCase()));
    take(/"([^"]+)"/g, (_, x) => (n) => n.text.toLowerCase().includes(x.toLowerCase()));
    words = words.trim();
    const from = words ? index.search(words).map((r) => vault.notes.get(r.id)).filter(Boolean) : [...vault.notes.values()].sort((a, b) => (times.get(b.path) || 0) - (times.get(a.path) || 0));
    return from.filter((n) => tests.every((f) => f(n))).slice(0, limit).map((n) => { const first = (/"([^"]+)"/.exec(q)?.[1] || words.split(/\s+/)[0] || '').toLowerCase(), i = first ? n.text.toLowerCase().indexOf(first, n.bodyAt) : -1; return { path: n.path, at: i < 0 ? null : i, length: first.length, text: (i < 0 ? n.text.slice(n.bodyAt, n.bodyAt + 120) : n.text.slice(Math.max(0, i - 40), i + 90)).replace(/\s+/g, ' ').trim(), word: first }; });
  }
  function drawTree() {
    const box = $('#tree'), q = $('#search').value.trim(), key = `${stamp}|${q}|${active?.path}|${[...closed]}|${[...folders].length}`;
    if (key === treeSeen || drag) return; // Redrawing would cancel a drag.
    treeSeen = key;
    if (q) {
      const found = search(q), lit = (s, w) => { const i = w ? s.toLowerCase().indexOf(w) : -1; return i < 0 ? [s] : [s.slice(0, i), h('mark', {}, s.slice(i, i + w.length)), s.slice(i + w.length)]; };
      box.replaceChildren(h('p', { class: 'hint' }, found.length ? `${found.length} ${found.length === 1 ? 'note' : 'notes'}` : 'Nothing found. Try #tag, "exact words" or path:folder.'), ...found.map((r) => h('button', { class: 'hit', 'aria-current': String(r.path === active?.path), onclick: () => open(r.path, { at: r.at }) }, h('b', {}, ...lit(stem(r.path), r.word)), h('span', {}, ...lit(r.text, r.word)))));
      return;
    }
    const kids = new Map([['', []]]);
    for (const f of [...folders].sort()) { kids.set(f, kids.get(f) || []); }
    for (const f of folders) { const up = folderOf(f); (kids.get(up) || kids.set(up, []).get(up)).push({ path: f, dir: true }); }
    for (const p of [...vault.notes.keys(), ...vault.files]) { const up = folderOf(p); (kids.get(up) || kids.get('')).push({ path: p }); }
    const out = [];
    const walk = (dir, depth) => {
      const list = kids.get(dir).sort((a, b) => Boolean(b.dir) - Boolean(a.dir) || a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
      for (const e of list) { out.push(row(e, depth)); if (e.dir && !closed.has(e.path)) walk(e.path, depth + 1); }
    };
    walk('', 0);
    box.replaceChildren(...(out.length ? out : [h('p', { class: 'hint' }, 'No notes yet.')]));
  }
  function row(e, depth) {
    const act = () => { if (e.dir) { closed.has(e.path) ? closed.delete(e.path) : closed.add(e.path); drawTree(); remember(); } else if (vault.notes.has(e.path) || isCanvas(e.path)) open(e.path); else follow(e.path); };
    const el = h('div', { class: `row${e.dir ? ' dir' : ''}`, role: 'button', tabindex: '0', draggable: 'true', 'aria-current': String(e.path === active?.path), style: `padding-left:${8 + depth * 14}px`, title: e.path }, icon(e.dir ? (closed.has(e.path) ? 'plus' : 'folder') : vault.notes.has(e.path) ? 'note' : isCanvas(e.path) ? 'square' : PICTURE.test(e.path) ? 'image' : SOUND.test(e.path) ? 'music' : 'file'), h('span', {}, e.dir ? nameOf(e.path) : vault.notes.has(e.path) ? stem(e.path) : nameOf(e.path)), h('button', { class: 'dots', title: 'More' }, icon('more')));
    el.onclick = (ev) => (ev.target.closest('.dots') ? menuFor(e, ev.target.closest('.dots')) : ev.ctrlKey || ev.metaKey ? (vault.notes.has(e.path) ? beside(e.path) : act()) : act());
    el.onkeydown = (ev) => { if (ev.target === el && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); act(); } if (ev.key === 'F2') askRename(e); if (ev.key === 'Delete' && ev.target === el) askTrash(e); };
    el.oncontextmenu = (ev) => { ev.preventDefault(); menuFor(e, el); };
    el.ondragstart = (ev) => { drag = e; ev.dataTransfer.setData('text/plain', vault.notes.has(e.path) ? `[[${vault.linkTo(e.path)}]]` : `![[${nameOf(e.path)}]]`); };
    el.ondragend = () => { drag = null; drawTree(); };
    const into = e.dir ? e.path : folderOf(e.path);
    el.ondragover = (ev) => { if (drag && drag !== e && folderOf(drag.path) !== into) { ev.preventDefault(); el.classList.add('over'); } };
    el.ondragleave = () => el.classList.remove('over');
    el.ondrop = (ev) => { el.classList.remove('over'); if (!drag) return; ev.preventDefault(); ev.stopPropagation(); const held = drag; drag = null; moveInto(held, into); };
    return el;
  }
  const moveInto = (e, dir) => task('Could not move it', () => (e.dir ? moveFolder(e.path, join(dir, nameOf(e.path))) : rename(e.path, free(join(dir, nameOf(e.path))))));
  function menuFor(e, at) {
    $('.float')?.remove();
    const item = (label, name, run, danger) => h('button', { class: danger ? 'danger' : '', onclick: () => { box.remove(); run(); } }, icon(name), label), r = at.getBoundingClientRect();
    const box = h('div', { class: 'pop float' }, e.dir ? item('New note here', 'plus', () => create({ dir: e.path })) : null, vault.notes.has(e.path) ? item('Open beside', 'split', () => beside(e.path)) : null, item('Rename', 'edit', () => askRename(e)), item('Move to…', 'folder', () => choose('Move to which folder?', [{ label: 'Top level', value: '' }, ...[...folders].sort().map((f) => ({ label: f, value: f }))], (dir) => moveInto(e, dir))), item('Move to Trash', 'trash', () => askTrash(e), true));
    document.body.append(box);
    box.style.left = `${Math.min(r.left, innerWidth - box.offsetWidth - 8)}px`; box.style.top = `${Math.min(r.bottom + 2, innerHeight - box.offsetHeight - 8)}px`;
    setTimeout(() => addEventListener('pointerdown', (ev) => !box.contains(ev.target) && box.remove(), { once: true, capture: true }));
  }
  const askRename = (e) => ask(e.dir ? 'Folder name' : 'Name', e.dir ? nameOf(e.path) : vault.notes.has(e.path) ? stem(e.path) : nameOf(e.path), (v) => task('Could not rename it', () => { const name = Vault.fileName(v); return e.dir ? moveFolder(e.path, join(folderOf(e.path), name)) : rename(e.path, join(folderOf(e.path), vault.notes.has(e.path) ? `${name}.md` : name)); }));
  const askTrash = (e) => task('Could not remove it', () => trash(e.path));

  // ---------- Choosing from a list: notes, commands, folders ----------
  function choose(hint, options, done, { make: makeNew = null, start = '' } = {}) {
    $('.chooser')?.close();
    let list = [], on = 0;
    const input = h('input', { class: 'input', placeholder: hint, 'aria-label': hint, value: start }), box = h('div', { class: 'choices', role: 'listbox' }), dlg = h('dialog', { class: 'chooser' }, input, box);
    const score = (label, q) => { const s = label.toLowerCase(); if (!q) return 1; const i = s.indexOf(q); if (i >= 0) return 1000 - i - s.length / 100; let at = -1, gaps = 0; for (const c of q) { const next = s.indexOf(c, at + 1); if (next < 0) return 0; gaps += next - at - 1; at = next; } return Math.max(0.01, 300 - gaps * 4); };
    const take = (o) => { dlg.close(); if (o) o.make ? makeNew(input.value.trim()) : done(o.value, o); };
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      list = options.map((o) => ({ o, s: score(o.label, q) || score(`${o.label} ${o.detail || ''}`, q) / 2 })).filter((x) => x.s).sort((a, b) => (q ? b.s - a.s : 0)).slice(0, 80).map((x) => x.o);
      if (makeNew && q && !options.some((o) => o.label.toLowerCase() === q)) list.push({ label: `Make “${input.value.trim()}”`, make: true });
      on = Math.min(on, Math.max(0, list.length - 1));
      box.replaceChildren(...list.map((o, i) => h('button', { role: 'option', 'aria-selected': String(i === on), onclick: () => take(o) }, h('span', {}, o.label), o.detail ? h('small', {}, o.detail) : null)));
      if (!list.length) box.append(h('p', { class: 'hint' }, 'Nothing matches.'));
      box.children[on]?.scrollIntoView({ block: 'nearest' });
    };
    input.oninput = () => { on = 0; draw(); };
    dlg.onkeydown = (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % (list.length || 1); draw(); } if (e.key === 'Enter') { e.preventDefault(); take(list[on]); } };
    dlg.onclick = (e) => e.target === dlg && dlg.close(); dlg.onclose = () => dlg.remove();
    document.body.append(dlg); dlg.showModal(); draw(); input.select();
  }
  function ask(label, value, done) {
    const input = h('input', { class: 'input', value, 'aria-label': label }), dlg = h('dialog', { class: 'ask' }, h('form', { method: 'dialog', onsubmit: () => { if (input.value.trim()) done(input.value.trim()); } }, h('label', {}, label, input), h('div', { class: 'pair' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel'), h('button', { class: 'btn primary' }, 'OK'))));
    dlg.onclose = () => dlg.remove(); document.body.append(dlg); dlg.showModal(); input.select();
  }
  const switcher = () => choose('Find or make a note', [...vault.notes.values()].sort((a, b) => (times.get(b.path) || 0) - (times.get(a.path) || 0)).flatMap((n) => [{ label: stem(n.path), detail: folderOf(n.path), value: n.path }, ...n.aliases.map((a) => ({ label: a, detail: stem(n.path), value: n.path }))]), (path) => open(path, { focus: true }), { make: (name) => create({ name }) });
  const insertTemplate = () => {
    const list = [...vault.notes.values()].filter((n) => n.path.startsWith(`${TEMPLATES}/`));
    if (!list.length) return toast(`Put notes in a folder called ${TEMPLATES} to use them here`);
    if (!current()) return toast('Open a note first');
    choose('Insert which template?', list.map((n) => ({ label: stem(n.path), value: n.path })), (path) => { const text = Vault.fill(vault.notes.get(path).text, { title: stem(active.path) }), v = active.view; v.dispatch(v.state.replaceSelection(text)); v.focus(); });
  };
  const COMMANDS = [
    ['New note', 'Ctrl+Alt+N', () => create()], ["Open today's note", '', async () => open(await daily())], ['Find or make a note', 'Ctrl+O', switcher], ['Search all notes', 'Ctrl+Shift+F', () => { searchFor($('#search').value); $('#search').focus(); }], ['Find and replace in this note', 'Ctrl+F', () => { if (current()) { active.view.focus(); openSearchPanel(active.view); } }], ['Replace in all notes', '', () => replaceAll()],
    ['New canvas', '', () => newCanvas()], ['Map of notes', '', () => open(GRAPH)], ['Open beside', '', () => beside()], ['Go back', 'Alt+Left', () => go('back', 'ahead')], ['Go forward', 'Alt+Right', () => go('ahead', 'back')], ['Insert template', '', insertTemplate], ['Earlier versions', '', () => versions()], ['Add a property', '', () => addProp(active)], ['Rename this note', '', () => { if (current()) { active.title.focus(); active.title.select(); } }], ['New folder', '', () => newFolder()], ['Close this tab', '', () => active?.path && closeTab(active, active.path)],
    ['Write with live preview', '', () => view.set('live')], ['Write Markdown', '', () => view.set('source')], ['Split preview', '', () => view.set('split')], ['Read', '', () => view.set('read')], ['Download all notes', '', () => $('#export-all').click()], ['Print or save as PDF', '', () => $('#print').click()], ['Move this note to Trash', '', () => current() && askTrash({ path: active.path })],
  ];
  const palette = () => choose('Type a command', COMMANDS.map(([label, detail, value]) => ({ label, detail, value })), (run) => run());
  function go(a, b) { const p = active; let path; while ((path = p[a].pop()) && path !== GRAPH && !vault.notes.has(path) && !vault.files.has(path)); if (!path) return; if (p.path) p[b].push(p.path); show(p, path, { history: false }); }
  const newFolder = () => ask('Folder name', 'New folder', (v) => task('Could not make the folder', async () => { const path = Vault.fileName(v); await store.mkdir(path); folders.add(path); later(); }));
  function replaceAll() {
    ask('Find in all notes', '', (find) => ask(`Replace “${find}” with`, '', (to) => {
      const hits = [...vault.notes.values()].filter((n) => n.text.includes(find));
      choose(`Replace in ${hits.length} ${hits.length === 1 ? 'note' : 'notes'}?`, [{ label: 'Replace', value: true }, { label: 'Cancel', value: false }], (yes) => { if (!yes) return; for (const n of hits) replace(n.path, n.text.replaceAll(find, () => to)); toast(`Changed ${hits.length} ${hits.length === 1 ? 'note' : 'notes'}`); });
    }));
  }

  // ---------- Properties ----------
  function drawProps(p) {
    const n = vault.notes.get(p.path);
    if (!n) return;
    // A note that opens with its own name as a heading does not need it twice.
    p.head.classList.toggle('same', n.headings[0]?.level === 1 && n.headings[0].text === stem(p.path) && !n.text.slice(n.bodyAt, n.headings[0].at).trim());
    const key = JSON.stringify([p.path, n.props, mode]);
    if (p.propsKey === key || p.props.contains(document.activeElement)) return;
    p.propsKey = key;
    const simple = Vault.properties(n.text).simple, set = (props) => { replace(p.path, Vault.setProperties(vault.notes.get(p.path).text, props)); p.propsKey = ''; };
    p.props.replaceChildren(...Object.entries(n.props).map(([k, v]) => {
      const kind = typeof v === 'boolean' ? 'checkbox' : typeof v === 'number' ? 'number' : /^\d{4}-\d\d-\d\d$/.test(v) ? 'date' : 'text', input = h('input', { type: kind, value: Array.isArray(v) ? v.join(', ') : String(v), 'aria-label': k, disabled: simple ? null : '' });
      if (kind === 'checkbox') input.checked = v;
      input.onchange = () => { const x = kind === 'checkbox' ? input.checked : Array.isArray(v) ? input.value.split(',').map((s) => s.trim()).filter(Boolean) : kind === 'number' && input.value !== '' ? Number(input.value) : input.value; input.blur(); set({ ...vault.notes.get(p.path).props, [k]: x }); drawProps(p); };
      return h('div', { class: 'prop' }, h('span', {}, k), input, simple ? h('button', { title: `Remove ${k}`, onclick: () => { const { [k]: _, ...rest } = vault.notes.get(p.path).props; set(rest); drawProps(p); } }, icon('x')) : null);
    }), Object.keys(n.props).length && simple ? h('button', { class: 'btn ghost sm', onclick: () => addProp(p) }, icon('plus'), 'Property') : '');
  }
  const addProp = (p) => { if (!current()) return; ask('Property name', '', (k) => { const n = vault.notes.get(p.path); task('Could not add it', () => { replace(p.path, Vault.setProperties(n.text, { ...n.props, [k.replace(/:/g, ' ').trim()]: '' })); p.propsKey = ''; drawProps(p); [...p.props.querySelectorAll('input')].at(-1)?.focus(); }); }); };

  // ---------- About this note, on the right ----------
  let fact = 'links', month = new Date(), queued = 0;
  function drawFacts() {
    if ($('#work').classList.contains('right-off')) return;
    const box = $('#fact'), n = current();
    const group = (title, count, ...kids) => [h('h3', {}, title, h('span', {}, String(count))), ...kids];
    const place = (path, hits, extra) => h('div', { class: 'ref' }, h('button', { class: 'ref-name', onclick: () => open(path, { at: hits[0]?.at }) }, stem(path)), ...hits.slice(0, 5).map((x) => h('button', { class: 'ref-line', onclick: () => open(path, { at: x.at }) }, x.line)), extra);
    if (fact === 'tags') return void box.replaceChildren(...group('Tags', vault.tags().length, ...vault.tags().map((x) => h('button', { class: 'tag-row', style: `padding-left:${8 + (x.tag.split('/').length - 1) * 14}px`, onclick: () => searchFor(`#${x.tag}`) }, h('span', {}, `#${x.tag}`), h('small', {}, String(x.count))))), vault.tags().length ? '' : h('p', { class: 'hint' }, 'Write #anything in a note to group it.'));
    if (fact === 'days') return void drawDays(box);
    if (!n) return void box.replaceChildren(h('p', { class: 'hint' }, 'Open a note to see this.'));
    if (fact === 'outline') return void box.replaceChildren(...(n.headings.length ? n.headings.map((x) => h('button', { class: 'line', style: `padding-left:${8 + (x.level - 1) * 14}px`, onclick: () => open(n.path, mode === 'read' ? { heading: x.text } : { at: x.at }) }, x.text)) : [h('p', { class: 'hint' }, 'Headings in this note appear here.')]));
    const back = vault.backlinks(n.path), said = vault.mentions(n.path), out = [...new Map(n.links.filter((l) => l.target).map((l) => [vault.resolve(l.target, n.path) || `?${l.target}`, l])).entries()];
    box.replaceChildren(...group('Linked from', back.length, ...back.map((b) => place(b.path, b.hits))), ...group('Links to', out.length, ...out.map(([path, l]) => h('button', { class: `line${path[0] === '?' ? ' missing' : ''}`, onclick: () => follow(l.target, l.heading, n.path) }, path[0] === '?' ? l.target : vault.notes.has(path) ? stem(path) : nameOf(path)))), ...group('Mentioned in', said.length, ...said.slice(0, 20).map((b) => place(b.path, b.hits, h('button', { class: 'btn ghost sm', onclick: () => { const o = vault.notes.get(b.path), x = b.hits[0], words = o.text.slice(x.at, x.at + x.length), to = vault.linkTo(n.path); replace(b.path, `${o.text.slice(0, x.at)}[[${to === words ? words : `${to}|${words}`}]]${o.text.slice(x.at + x.length)}`); drawFacts(); } }, 'Link it')))));
  }
  function drawDays(box) {
    const y = month.getFullYear(), m = month.getMonth(), first = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate(), today = Vault.date(new Date());
    const step = (n) => { month = new Date(y, m + n, 1); drawDays(box); };
    box.replaceChildren(h('div', { class: 'month' }, h('button', { class: 'btn ghost sm', 'aria-label': 'Previous month', onclick: () => step(-1) }, '‹'), h('b', {}, Vault.date(month, 'MMMM YYYY')), h('button', { class: 'btn ghost sm', 'aria-label': 'Next month', onclick: () => step(1) }, '›')),
      h('div', { class: 'cal' }, ...'MTWTFSS'.split('').map((d) => h('small', {}, d)), ...Array.from({ length: first }, () => h('i')), ...Array.from({ length: days }, (_, i) => { const d = new Date(y, m, i + 1), k = Vault.date(d), path = `${DAILY}/${k}.md`; return h('button', { class: `${vault.notes.has(path) ? 'has' : ''}${k === today ? ' today' : ''}`, 'aria-current': String(active?.path === path), onclick: () => task('Could not open the day', async () => open(await daily(d))) }, String(i + 1)); })),
      h('p', { class: 'hint' }, `Each day has its own note in ${DAILY}. A note called Daily in ${TEMPLATES} is used to start new ones.`));
  }
  function later() { status(); clearTimeout(queued); queued = setTimeout(() => { drawTree(); drawFacts(); for (const p of panes) { if (mode === 'read') drawRead(p); else if (vault.notes.has(p.path) && /^(`{3,}|~{3,})\s*view/m.test(vault.notes.get(p.path).text)) p.view.dispatch({ annotations: Transaction.userEvent.of('vault') }); } }, 250); }
  function status() {
    const n = current(), text = n ? n.text.slice(n.bodyAt) : '', words = (text.match(/[\p{L}\p{N}’'-]+/gu) || []).length;
    const session = shared.get(active?.path);
    const conflict = session?.conflict ? ' · conflict' : '';
    const dirtyLabel = session?.dirty || dirty.size ? (session?.conflict ? 'unsaved' : 'saving…') : 'saved';
    $('#where').textContent = !useFiles && !session ? 'Open on the Phygineer desktop to keep notes' : n ? `${words.toLocaleString()} words · ${dirtyLabel}${conflict}` : `${vault.notes.size} notes`;
  }

  // ---------- Map of notes ----------
  function stopGraph(p) { p.graph?._destructor(); p.graph = null; p.watch?.disconnect(); p.map.replaceChildren(); }
  async function drawGraph(p) {
    stopGraph(p);
    try { await Render.library('force-graph'); } catch (err) { p.map.textContent = err.message; return; }
    if (p.path !== GRAPH || p.graph) return;
    const css = getComputedStyle(document.documentElement), probe = h('i', { style: 'color:var(--action)' }); p.map.append(probe);
    const color = (v) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; }, C = { text: color('--text'), muted: color('--muted'), dot: color('--action'), line: color('--border'), font: css.fontFamily }; probe.remove();
    const data = vault.graph(), near = new Map(data.nodes.map((n) => [n.id, new Set([n.id])]));
    for (const l of data.links) { near.get(l.source).add(l.target); near.get(l.target).add(l.source); }
    let over = null;
    const box = h('div', { class: 'map-in' }), size = (n) => 3 + Math.sqrt(n.links) * 1.6; p.map.append(box);
    p.graph = ForceGraph.default()(box).graphData(data).nodeId('id').width(p.map.clientWidth).height(p.map.clientHeight).nodeLabel(() => '')
      .linkColor((l) => (over && l.source.id !== over && l.target.id !== over ? 'transparent' : C.line)).linkWidth((l) => (over && (l.source.id === over || l.target.id === over) ? 2 : 1))
      .nodeCanvasObject((n, ctx, zoom) => {
        const dim = over && !near.get(over).has(n.id), r = size(n);
        ctx.globalAlpha = dim ? 0.15 : n.missing ? 0.45 : 1; ctx.fillStyle = n.missing ? C.muted : C.dot; ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 7); ctx.fill();
        if (zoom > 1.1 || n.links > 5 || n.id === over || data.nodes.length < 40) { ctx.font = `${12 / zoom}px ${C.font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = C.text; ctx.fillText(n.name, n.x, n.y + r + 2 / zoom); }
        ctx.globalAlpha = 1;
      }).nodePointerAreaPaint((n, c, ctx) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(n.x, n.y, size(n) + 3, 0, 7); ctx.fill(); })
      .onNodeHover((n) => { over = n?.id || null; box.style.cursor = n ? 'pointer' : ''; }).onNodeClick((n, e) => (n.missing ? follow(n.name, '', '') : open(n.id, { beside: e.ctrlKey || e.metaKey }))).cooldownTime(4000).onEngineStop(() => { if (!p.fitted) { p.fitted = true; p.graph?.zoomToFit(300, 60); } });
    p.fitted = false; p.graph.d3Force('charge').strength(-90);
    p.watch = new ResizeObserver(() => p.graph?.width(p.map.clientWidth).height(p.map.clientHeight)); p.watch.observe(p.map);
  }

  // ---------- Canvas ----------
  function closeBoard(p) { p.board?.destroy(); p.saveBoard?.(); p.board = p.saveBoard = null; }
  async function openBoard(p) {
    const path = p.path;
    let text;
    try { text = await store.text(path); } catch (err) { p.map.textContent = `Could not open it: ${err.message}`; return; }
    if (p.path !== path || p.board) return;
    let unsaved = null, wait = 0;
    p.saveBoard = () => { clearTimeout(wait); if (unsaved === null) return; const t2 = unsaved, to = p.boardPath; unsaved = null; writing = writing.then(() => store.write(to, new Blob([t2], { type: 'application/json' }))).catch((err) => toast(`Could not save the canvas: ${err.message}`, 'error')); };
    p.boardPath = path;
    const ctx = liveContext(() => p.boardPath);
    p.board = Boards.open(p.map, text, {
      save: (t2) => { unsaved = t2; clearTimeout(wait); wait = setTimeout(p.saveBoard, 500); }, say: toast, ask, goto: (f) => follow(f, '', p.boardPath),
      text: (el, t2) => Render.into(el, t2, ctx, 1), file: (el, f, head) => embed(el, f, head, '', 1, p.boardPath),
      pick: (done) => choose('Add which note or file?', [...vault.notes.keys(), ...vault.files].filter((x) => x !== p.boardPath).map((x) => ({ label: vault.notes.has(x) ? stem(x) : nameOf(x), detail: folderOf(x), value: x })), done),
    });
  }
  async function newCanvas(name = 'Canvas', text = '{}', dir = current() ? folderOf(active.path) : '') { const path = free(join(dir, `${Vault.fileName(name)}.canvas`)); await store.write(path, new Blob([text], { type: 'application/json' })); vault.addFile(path); stamp++; open(path); later(); return path; }

  // ---------- Earlier versions ----------
  async function versions() {
    const n = current();
    if (!n) return toast('Open a note first');
    const list = useFiles ? (await host.list(`${OLD}/${n.path}`).catch(() => [])).sort((a, b) => b.name.localeCompare(a.name)) : [];
    if (!list.length) return toast('No earlier versions yet. One is kept every ten minutes while you change a note.');
    const body = h('div', { class: 'preview' }), side = h('div', { class: 'choices' }), dlg = h('dialog', { class: 'old' }, h('div', { class: 'old-in' }, side, body), h('div', { class: 'pair' }, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Close'), h('button', { class: 'btn primary', onclick: () => { if (text !== null) { kept.delete(n.path); replace(n.path, text); dlg.close(); toast('Put back. The newer text is kept as a version.'); } } }, 'Put this version back')));
    let text = null;
    const look = async (e) => { text = await store.text(rel(e.path)); for (const b of side.children) b.setAttribute('aria-selected', String(b.dataset.p === e.path)); await Render.into(body, text, liveContext(() => n.path)); };
    side.append(...list.map((e) => h('button', { 'data-p': e.path, onclick: () => look(e) }, e.name.replace(/\.md$/, '').replace(/\./g, ':'))));
    dlg.onclose = () => dlg.remove(); document.body.append(dlg); dlg.showModal(); await look(list[0]);
  }

  // ---------- In and out ----------
  async function page(n) {
    const box = h('div'); await Render.into(box, n.text, liveContext(() => n.path));
    for (const el of box.querySelectorAll('img[src^="blob:"]')) el.src = await Studio.blobToDataUrl(await (await fetch(el.src)).blob());
    for (const a of box.querySelectorAll('a.wiki, a.tag')) a.replaceWith(...a.childNodes);
    const maths = box.querySelector('.katex') ? await (await Studio.asset('assets/katex.css')).text() : '';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${Render.esc(stem(n.path))}</title>\n<style>${maths}body{font:16px/1.7 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#222}pre,code{font-family:ui-monospace,monospace;background:#f4f4f2;border-radius:6px}pre{padding:14px;overflow:auto}code{padding:.1em .3em}pre code{padding:0}blockquote,.callout{border-left:3px solid #ccc;margin:1em 0;padding:2px 16px;color:#555}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 12px}img,svg{max-width:100%}mark{background:#ffe58a}</style></head><body><h1>${Render.esc(stem(n.path))}</h1>${box.innerHTML}</body></html>`;
  }
  $('#export-md').onclick = () => { const n = current(); if (n) download(new Blob([n.text], { type: 'text/markdown' }), nameOf(n.path)); };
  $('#export-html').onclick = () => current() && task('Could not make the page', async () => download(new Blob([await page(current())], { type: 'text/html' }), `${stem(active.path)}.html`));
  $('#export-all').onclick = () => task('Could not make the ZIP', async () => { await flush(); const files = [...[...vault.notes.values()].map((n) => ({ name: n.path, blob: new Blob([n.text]) }))]; for (const f of vault.files) files.push({ name: f, blob: await store.file(f) }); download(await Studio.zip(files), 'Notes.zip'); });
  $('#print').onclick = async () => { if (!current()) return; await drawRead(active); $('#work').classList.add('printing'); print(); $('#work').classList.remove('printing'); };
  $('#import').onclick = async () => { const f = await pick({ multiple: true }); if (f.length) task('Could not import', async () => { const paths = await addFiles(f), note = paths.find((p) => vault.notes.has(p)); if (note) open(note); toast(`Added ${paths.length}`); }); };
  /** A folder of notes, such as an Obsidian vault, with its folders kept. Its settings folder is skipped. */
  $('#import-folder').onclick = async () => {
    const input = h('input', { type: 'file', webkitdirectory: '', multiple: '' });
    input.onchange = () => task('Could not open the folder', async (progress) => {
      const files = [...input.files].filter((f) => !f.webkitRelativePath.split('/').some((s) => s.startsWith('.')));
      let done = 0, big = 0;
      for (const f of files) {
        const parts = f.webkitRelativePath.split('/').slice(1), path = parts.join('/');
        if (f.size > 16 * 1048576) big++; else if (NOTE.test(path)) { const to = free(path); put(to, await f.text()); await store.write(to, vault.notes.get(to).text); times.set(to, Date.now()); } else if (/\.(png|jpe?g|gif|webp|avif|svg|bmp|mp3|wav|m4a|ogg|flac|mp4|webm|mov|pdf|canvas|csv|json)$/i.test(path) && !taken(path)) { await store.write(path, f); vault.addFile(path); }
        progress(++done / files.length);
      }
      await reload(); later(); toast(`Added ${done - big} files${big ? `. ${big} were too big (over 16 MB)` : ''}`);
    });
    input.click();
  };
  onDrop((files) => task('Could not add the files', async () => { const paths = await addFiles(files), notes = paths.filter((p) => vault.notes.has(p)), rest = paths.filter((p) => !vault.notes.has(p)); if (notes.length) open(notes[0]); if (rest.length && current() && mode !== 'read') { const v = active.view; v.dispatch(v.state.replaceSelection(rest.map((p) => `![[${vault.linkTo(p)}]]`).join('\n'))); } }), { label: 'Drop notes, pictures or other files' });
  host.onOpen(async (file, path) => { await ready; if (path.startsWith(`${root}/`)) { await reload(); const p = rel(path); if (vault.notes.has(p)) return open(p); } const [p] = await addFiles([file], ''); if (vault.notes.has(p)) open(p); });
  /** Show what another window or an approved agent change saved, unless there are edits here to keep. */
  // It takes its turn behind saves: a save in progress is no longer marked as an edit, and must not be replaced.
  const refreshShared = () => (writing = writing.then(takeOutsideChanges).catch(() => {}));
  async function takeOutsideChanges() {
    const api = docs();
    for (const [path, session] of shared) {
      if (!session.handle || dirty.has(path) || session.conflict) continue;
      const next = await api.read(session.handle).catch(() => null);
      if (!next || next.rev === session.rev || dirty.has(path)) continue;
      const text = await NoteDocuments.payloadText(next);
      session.rev = next.rev;
      if (text === vault.notes.get(path)?.text) continue;
      put(path, text);
      syncViews(path, text);
    }
  }
  globalThis.Phy?.onInsertText?.((text) => {
    const note = current();
    if (!note) return toast('Open a note first');
    const at = (mode !== 'read' && active.view.state.selection.main.to) || note.text.length; // no cursor placed yet: at the end
    const lead = note.text.slice(0, at);
    replace(active.path, `${lead}${/\n\n$|^$/.test(lead) ? '' : '\n\n'}${text}\n${note.text.slice(at)}`);
  });
  const wireDocuments = () => {
    const api = docs();
    if (!api) return;
    let soon = 0;
    addEventListener('message', (e) => {
      if (e.source !== parent || e.data?.phy !== 'fs.changed') return;
      clearTimeout(soon);
      soon = setTimeout(refreshShared, 150);
    });
    api.onOpen?.(async (opened) => {
      await ready;
      try { await loadOpenedDocument(opened); } catch (err) { toast(`Could not open the document: ${err.message}`, 'error'); }
    });
  };
  $('#open-doc').onclick = () => task('Could not open the document', async () => {
    const api = docs();
    if (!api) return $('#import').click();
    const opened = await api.open();
    if (opened) await loadOpenedDocument(opened);
  });
  $('#save-doc').onclick = () => task('Could not save', async () => { await flush(); if (current() && shared.has(active.path)) await saveShared(active.path); });
  $('#save-doc-as').onclick = () => task('Could not save', async () => { if (current()) await saveShared(active.path, true); else toast('Open a note first'); });
  async function resolveConflict(choice) {
    const path = sharedPath;
    const session = shared.get(path);
    if (!session?.conflict) return;
    const mine = vault.notes.get(path)?.text || '';
    const theirs = session.conflict.remoteText || '';
    const base = session.conflict.baseText || '';
    if (choice === 'theirs') {
      replace(path, theirs);
      session.rev = session.conflict.actual ?? session.rev;
      session.conflict = null;
      dirty.delete(path);
      setSharedDirty(path, false);
      showConflict(null);
      setSaveState('Saved');
      toast('Kept the other version');
      return;
    }
    if (choice === 'merge') {
      const merged = NoteDrafts.mergeTexts({ local: mine, remote: theirs, base });
      session.rev = session.conflict.actual ?? session.rev;
      replace(path, merged.text);
      session.conflict = null;
      showConflict(null);
      setSaveState('Unsaved');
      toast(merged.ok ? 'Merged' : 'Merged with conflict markers — review the note');
      return;
    }
    session.rev = session.conflict.actual ?? session.rev; // The person has seen the other version.
    session.conflict = null;
    showConflict(null);
    setSaveState('Unsaved');
    await saveShared(path, false);
  }
  $('#doc-conflict-mine').onclick = () => task('Could not keep your version', () => resolveConflict('mine'));
  $('#doc-conflict-theirs').onclick = () => task('Could not keep their version', () => resolveConflict('theirs'));
  $('#doc-conflict-merge').onclick = () => task('Could not merge', () => resolveConflict('merge'));
  $('#doc-conflict-reload').onclick = () => task('Could not reload', reloadShared);
  $('#doc-conflict-as').onclick = () => $('#save-doc-as').click();
  $('#doc-draft-keep').onclick = () => {
    if (!pendingDraft) return;
    replace(pendingDraft.path, pendingDraft.text);
    pendingDraft = null;
    showDraftBanner(false);
    toast('Draft restored');
  };
  $('#doc-draft-discard').onclick = () => {
    if (pendingDraft?.id) { draftsMap = NoteDrafts.clearDraft(draftsMap, pendingDraft.id); persistDrafts(); }
    pendingDraft = null;
    showDraftBanner(false);
  };

  // ---------- Buttons and keys ----------
  const view = Studio.seg($('#view'), setMode);
  $('#new').onclick = () => create(); $('#find').onclick = switcher; $('#palette').onclick = palette; $('#split').onclick = () => beside(); $('#template').onclick = insertTemplate; $('#history').onclick = () => task('Could not read the versions', versions);
  $('#graph').onclick = () => open(GRAPH); $('#today').onclick = () => task('Could not open the day', async () => open(await daily())); $('#new-folder').onclick = newFolder; $('#new-canvas').onclick = () => newCanvas(); $('#delete').onclick = () => current() && askTrash({ path: active.path });
  const side = (name) => { const w = $('#work'); if (innerWidth <= 760) { w.classList.remove(name === 'left' ? 'right-on' : 'left-on'); w.classList.toggle(`${name}-on`); } else w.classList.toggle(`${name}-off`); drawFacts(); remember(); };
  // The edges of the side panes: drag to resize, far in to fold away, double-click for the usual width.
  const USUAL = { left: 250, right: 260 }, wide = { ...USUAL };
  function widen(name, px, keep = true) {
    const other = name === 'left' ? 'right' : 'left', work = $('#work');
    const room = work.clientWidth - (work.classList.contains(`${other}-off`) ? 0 : wide[other]) - 280;
    wide[name] = Math.round(Math.max(170, Math.min(Math.max(170, room), px))); work.style.setProperty(`--${name}`, `${wide[name]}px`);
    if (keep) remember();
  }
  for (const edge of $$('.edge')) {
    const name = edge.dataset.side, out = name === 'left' ? 1 : -1; let from = null;
    edge.onpointerdown = (e) => { if (e.button) return; e.preventDefault(); edge.setPointerCapture(e.pointerId); from = { x: e.clientX, w: wide[name], now: wide[name] }; edge.classList.add('drag'); };
    edge.onpointermove = (e) => { if (from) { from.now = from.w + (e.clientX - from.x) * out; widen(name, from.now, false); } };
    edge.onpointerup = edge.onpointercancel = () => { if (!from) return; const { w, now } = from; from = null; edge.classList.remove('drag'); if (now < 85) { widen(name, w); side(name); } else remember(); };
    edge.ondblclick = () => widen(name, USUAL[name]);
    edge.onkeydown = (e) => { const d = { ArrowRight: 16, ArrowLeft: -16 }[e.key]; if (d) widen(name, wide[name] + d * out); else if (e.key === 'Enter') side(name); else return; e.preventDefault(); e.stopPropagation(); };
  }
  $('#toggle-left').onclick = () => side('left'); $('#toggle-right').onclick = () => side('right');
  for (const b of $$('#facts button')) b.onclick = () => { fact = b.dataset.f; for (const x of $$('#facts button')) x.setAttribute('aria-pressed', String(x === b)); drawFacts(); };
  $('#search').oninput = drawTree; $('#search').onkeydown = (e) => { if (e.key === 'Escape') { e.target.value = ''; drawTree(); } if (e.key === 'Enter') $('#tree .hit')?.click(); };
  $('#tree').ondragover = (e) => { if (drag) e.preventDefault(); }; $('#tree').ondrop = (e) => { if (drag && e.target === $('#tree')) { e.preventDefault(); const held = drag; drag = null; moveInto(held, ''); } };
  addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey, run = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
    if ($('dialog[open]')) return;
    if (mod && e.altKey && (k === 'n' || e.code === 'KeyN')) run(() => create()); else if (mod && e.shiftKey && k === 'f') run(COMMANDS[3][2]); else if (mod && !e.shiftKey && !e.altKey && k === 'o') run(switcher); else if (mod && !e.altKey && k === 'p') run(palette); else if (mod && k === 's') run(async () => { await flush(); toast('Saved'); }); else if (e.altKey && !mod && e.key === 'ArrowLeft') run(() => go('back', 'ahead')); else if (e.altKey && !mod && e.key === 'ArrowRight') run(() => go('ahead', 'back'));
  }, true);
  addEventListener('beforeunload', () => flush());
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  let refreshing = 0;
  addEventListener('message', (e) => { if (e.source === parent && e.data?.phy === 'fs.changed') { clearTimeout(refreshing); refreshing = setTimeout(() => reload().then(later, () => {}), 400); } });

  // What was open is remembered by the desktop.
  let saving = 0;
  const setup = () => JSON.stringify({ panes: panes.map((p) => ({ tabs: p.tabs, path: p.path })), mode, closed: [...closed], wide, off: ['left', 'right'].filter((s) => $('#work').classList.contains(`${s}-off`)) });
  function remember() { if (!started) return; clearTimeout(saving); saving = setTimeout(() => parent !== window && parent.postMessage({ phy: 'store-set', key: 'workspace', value: setup() }, '*'), 400); }
  const recall = () => new Promise((ok) => { if (parent === window) return ok(null); const id = 'workspace', on = (e) => { if (e.source === parent && e.data?.phy === 'store-value' && e.data.id === id) { removeEventListener('message', on); try { ok(JSON.parse(e.data.value)); } catch { ok(null); } } }; addEventListener('message', on); parent.postMessage({ phy: 'store-get', id, key: 'workspace' }, '*'); setTimeout(() => ok(null), 1500); });
  let started = false;
  const WELCOME = '# Welcome to Notes\n\nNotes are plain Markdown files in **Files › apps › notes**, and save as you write.\n\n- [ ] Press **/** on an empty line for headings, lists, tables and more\n- [ ] Type `[[` to link to another note, like [[Ideas]]\n- [ ] Group notes with a #tag\n- [ ] Press **Ctrl+O** to find or make a note, **Ctrl+P** for every command\n\n> [!tip] Links work both ways\n> Open **Links** on the right to see every note that points here.\n';
  const ready = (async () => {
    makePane(); focusPane(panes[0]);
    try { const first = await host.list(''); useFiles = true; if (first[0]) root = folderOf(first[0].path); } catch { useFiles = false; }
    await reload();
    if (!vault.notes.size) await make('Welcome to Notes.md', WELCOME);
    const was = await recall();
    if (was) { for (const f of was.closed || []) closed.add(f); for (const s of was.off || []) $('#work').classList.add(`${s}-off`); for (const s of ['left', 'right']) if (Number.isFinite(was.wide?.[s])) widen(s, was.wide[s], false); }
    await loadDrafts();
    if (['live', 'source', 'read', 'split'].includes(was?.mode) && was.mode !== 'live') view.set(was.mode); else setMode('live');
    const good = (x) => x === GRAPH || vault.notes.has(x) || (isCanvas(x) && vault.files.has(x)), left = (was?.panes || []).slice(0, 3).map((p) => ({ tabs: (p.tabs || []).filter(good), path: p.path })).filter((p) => p.tabs.length);
    if (left.length) left.forEach((w, i) => { const p = panes[i] || makePane(); p.tabs = w.tabs; show(p, good(w.path) ? w.path : w.tabs[0], { history: false }); });
    else show(panes[0], [...vault.notes.keys()].sort((a, b) => (times.get(b) || 0) - (times.get(a) || 0))[0], { history: false });
    started = true; status();
    const openPath = panes[0]?.path;
    if (openPath && vault.notes.has(openPath)) {
      const session = shared.get(openPath) || { path: openPath, name: openPath };
      const id = NoteDrafts.draftId(session);
      const draft = id ? draftsMap[id] : null;
      if (NoteDrafts.shouldRecover(draft, vault.notes.get(openPath).text)) {
        pendingDraft = { id, path: openPath, text: draft.text };
        showDraftBanner(true, 'A draft from before this page reloaded is ready.');
      }
    }
  })();
  wireDocuments(); // now, not after loading: the desktop may already be handing over a file

  // ---------- Agent tools (see mcp.json) ----------
  const find = (name) => { const s = String(name || ''), p = vault.notes.has(s) ? s : vault.resolve(s); if (!vault.notes.has(p)) throw new Error(`No note called "${name}". Use list_notes.`); return vault.notes.get(p); };
  const info = (n) => ({ name: n.path, title: stem(n.path), words: (n.text.match(/\S+/g) || []).length, tags: n.tags, updated: times.get(n.path) ? new Date(times.get(n.path)).toISOString() : null });
  const tool = (fn) => async (a = {}) => { await ready; return fn(a); };
  Studio.tools({
    list_notes: tool(async ({ folder }) => { await flush(); await reload(); later(); return { saved_in: useFiles ? root : 'memory (page only)', folders: [...folders], notes: [...vault.notes.values()].filter((n) => !folder || n.path.startsWith(`${folder}/`)).map(info) }; }),
    read_note: tool(async ({ name }) => { const n = find(name); return { name: n.path, text: n.text, properties: n.props, tags: n.tags, headings: n.headings.map((x) => x.text), tasks: n.tasks.map(({ done, text }) => ({ done, text })), links_to: n.links.filter((l) => l.target).map((l) => vault.resolve(l.target, n.path) || `${l.target} (missing)`), linked_from: vault.backlinks(n.path).map((b) => b.path) }; }),
    open_note: tool(async ({ name, heading, beside: side2 }) => { const n = find(name); open(n.path, { heading, beside: side2 }); return { name: n.path }; }),
    search_notes: tool(async ({ query }) => { await reload(); return { matches: search(String(query || '')).map((r) => ({ name: r.path, title: stem(r.path), excerpt: r.text })) }; }),
    create_note: tool(async ({ text = '', name, folder }) => { const body = String(text), title = name || (body.slice(Vault.properties(body).end).split('\n').find((l) => l.trim()) || '').replace(/^#+\s*/, '').replace(/[*_`~[\]]/g, '').trim(), path = await make(join(folder || (name?.includes('/') ? folderOf(name) : ''), `${Vault.fileName(nameOf(title).replace(NOTE, ''))}.md`), body); open(path); return { name: path, title: stem(path) }; }),
    update_note: tool(async ({ name, text, append, find: from, replace: to, properties }) => {
      const n = find(name);
      if (text == null && append == null && from == null && !properties) throw new Error('Give text, append, find with replace, or properties');
      let next = text != null ? String(text) : n.text;
      if (from != null) { if (!next.includes(from)) throw new Error('The text to find is not in this note'); next = next.replace(from, () => String(to ?? '')); }
      if (append != null) next = next.replace(/\s*$/, '\n\n') + String(append);
      if (properties) { const all = { ...Vault.properties(next).props, ...properties }; for (const k in all) if (all[k] === null) delete all[k]; next = Vault.setProperties(next, all); }
      replace(n.path, next); await flush(); return info(vault.notes.get(n.path));
    }),
    rename_note: tool(async ({ name, to }) => { const n = find(name), parts = String(to).replace(NOTE, '').split('/').map(Vault.fileName), path = `${parts.length > 1 ? parts.join('/') : join(folderOf(n.path), parts[0])}.md`; await rename(n.path, path); return { name: path }; }),
    delete_note: tool(async ({ name }) => { const n = find(name); await trash(n.path); return { deleted: n.path, where: useFiles ? 'Trash' : 'gone' }; }),
    daily_note: tool(async ({ date, append }) => { const d = date ? new Date(`${date}T12:00:00`) : new Date(); if (Number.isNaN(+d)) throw new Error('date must look like 2026-01-31'); const path = await daily(d); if (append) { replace(path, `${vault.notes.get(path).text.replace(/\s*$/, '\n')}${append}\n`); await flush(); } open(path); return { name: path, text: vault.notes.get(path).text }; }),
    canvas: tool(async ({ name, content }) => {
      const path = [...vault.files].find((f) => isCanvas(f) && (f === name || f.replace(CANVAS, '').toLowerCase() === String(name).replace(CANVAS, '').toLowerCase()));
      if (!content) { if (!path) throw new Error(`No canvas called "${name}"`); await flush(); await writing; return { name: path, content: JSON.parse(await store.text(path) || '{}') }; }
      const text = Boards.write(Boards.read(JSON.stringify(content)));
      if (!path) return { name: await newCanvas(nameOf(String(name)).replace(CANVAS, ''), text, folderOf(String(name))) };
      for (const p of panes) if (p.path === path) p.saveBoard?.();
      await writing; await store.write(path, new Blob([text], { type: 'application/json' })); for (const p of panes) if (p.path === path) p.board?.load(text); open(path); return { name: path };
    }),
    note_map: tool(async () => { const g = vault.graph(); return { notes: g.nodes.filter((n) => !n.missing).map((n) => ({ name: n.id, links: n.links })), links: g.links.map((l) => [l.source, l.target.replace(/^\?/, 'missing: ')]), tags: vault.tags() }; }),
    export_markdown: tool(async ({ name } = {}) => {
      const n = name ? find(name) : current();
      if (!n) throw new Error('Open a note first');
      return { name: n.path, markdown: n.text };
    }),
    insert_citation: tool(async ({ label, path, page } = {}) => {
      const { formatCitation } = globalThis.PhyDoc;
      const n = current();
      if (!n) throw new Error('Open a note first');
      const snippet = formatCitation(label || path, path, page);
      const v = active.view;
      v.dispatch(v.state.replaceSelection(snippet));
      return { citation: snippet };
    }),
    recover_draft: tool(async () => {
      const path = active?.path;
      const session = shared.get(path) || { path, name: path };
      const id = NoteDrafts.draftId(session);
      const draft = id ? draftsMap[id] : null;
      if (!NoteDrafts.shouldRecover(draft, vault.notes.get(path)?.text)) return { recovered: false };
      replace(path, draft.text);
      return { recovered: true, name: path };
    }),
  });
  globalThis.NotesWorkspace = {
    current: () => current()?.path,
    text: () => current()?.text,
    setMode,
    exportMarkdown: () => current()?.text ?? '',
    showConflictForTest: (remoteText, err) => {
      const path = active?.path;
      const session = shared.get(path) || rememberShared(path, { handle: 'test', name: path, rev: '1' });
      NoteDocuments.applyConflict(session, err || { code: 'conflict', expected: '1', actual: '2', path });
      session.conflict.remoteText = remoteText;
      shared.set(path, session);
      sharedPath = path;
      showConflict(session);
    },
    applyDraftForTest: (text) => {
      const path = active?.path;
      pendingDraft = { id: 'test', path, text };
      showDraftBanner(true);
    },
  };
})();
