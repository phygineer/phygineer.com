// Notes: Markdown notes saved as .md files in Files (apps/notes), edited with CodeMirror.
(() => {
  'use strict';
  const { $, $$, h, toast, pick, onDrop, download, host, baseName } = Studio;
  const { EditorView, basicSetup, EditorState, keymap, indentWithTab, markdown, markdownLanguage, marked, DOMPurify, HighlightStyle, syntaxHighlighting, tags: t } = Editor;

  // ---------- Storage: Files on the desktop, or memory in a plain browser tab ----------
  let useFiles = false;
  const memory = new Map();
  const store = {
    async list() {
      if (!useFiles) return [...memory.values()].map(({ name, updatedAt }) => ({ name, updatedAt }));
      const entries = await host.list('');
      return entries.filter((e) => e.type === 'file' && /\.(md|markdown|txt)$/i.test(e.name)).map((e) => ({ name: e.name, updatedAt: e.updatedAt }));
    },
    async read(name) {
      if (!useFiles) return memory.get(name)?.text ?? '';
      const rec = await host.read(name);
      return rec.encoding === 'base64' ? new TextDecoder().decode(Studio.b64ToBytes(rec.content)) : rec.content || '';
    },
    async write(name, text) {
      if (!useFiles) { memory.set(name, { name, text, updatedAt: Date.now() }); return; }
      await host.write(name, text, { mime: 'text/markdown', overwrite: true });
    },
    async remove(name) {
      if (!useFiles) { memory.delete(name); return; }
      await host.remove(name);
    },
  };

  // ---------- State ----------
  let notes = [];           // [{ name, title, text, updatedAt, loaded }]
  let current = null;
  const states = new Map(); // name -> EditorState (keeps undo history per note)
  let saveTimer = 0;
  let view;

  const titleOf = (text) => {
    const line = String(text).split('\n').find((l) => l.trim()) || '';
    return line.replace(/^#+\s*/, '').replace(/[*_`~[\]]/g, '').trim().slice(0, 80) || 'Untitled';
  };
  const snippetOf = (text) => String(text).split('\n').filter((l) => l.trim()).slice(1).join(' ').replace(/[#*_`>[\]-]/g, '').trim().slice(0, 90);
  const fileFor = (title) => (title.replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Untitled') + '.md';
  function uniqueName(base, except) {
    const stem = base.replace(/\.md$/i, '');
    let name = base;
    for (let n = 2; notes.some((x) => x.name.toLowerCase() === name.toLowerCase() && x !== except); n++) name = `${stem} ${n}.md`;
    return name;
  }

  // ---------- Editor ----------
  const highlight = HighlightStyle.define([
    { tag: t.heading1, fontSize: '1.55em', fontWeight: '700' },
    { tag: t.heading2, fontSize: '1.3em', fontWeight: '700' },
    { tag: t.heading3, fontSize: '1.12em', fontWeight: '700' },
    { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '700' },
    { tag: t.strong, fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: [t.link, t.url], color: 'var(--accent)' },
    { tag: t.monospace, color: 'var(--accent)', fontFamily: 'var(--mono)', fontSize: '.92em' },
    { tag: [t.processingInstruction, t.meta, t.punctuation, t.contentSeparator], color: 'var(--muted)' },
    { tag: t.quote, color: 'var(--muted)', fontStyle: 'italic' },
  ]);
  const theme = EditorView.theme({
    '&': { color: 'var(--text)', backgroundColor: 'var(--surface)' },
    '.cm-content': { caretColor: 'var(--action)' },
    '.cm-cursor': { borderLeftColor: 'var(--action)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-soft) !important' },
    '.cm-activeLine': { backgroundColor: 'transparent' },
    '.cm-searchMatch': { backgroundColor: 'var(--hl)' },
    '.cm-panels': { backgroundColor: 'var(--surface-2)', color: 'var(--text)' },
  });
  // Continue lists and tasks with Enter is part of the markdown keymap.
  const extensions = [
    basicSetup,
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(highlight),
    theme,
    EditorView.lineWrapping,
    keymap.of([
      indentWithTab,
      { key: 'Mod-b', run: (v) => wrap(v, '**') },
      { key: 'Mod-i', run: (v) => wrap(v, '*') },
      { key: 'Mod-s', run: () => { flush(); toast('Saved'); return true; } },
    ]),
    EditorView.updateListener.of((u) => { if (u.docChanged) onEdit(u.state.doc.toString()); }),
  ];
  function wrap(v, mark) {
    const { from, to } = v.state.selection.main;
    const text = v.state.sliceDoc(from, to);
    v.dispatch({ changes: { from, to, insert: mark + text + mark }, selection: { anchor: from + mark.length, head: to + mark.length } });
    return true;
  }
  const stateFor = (note) => {
    if (!states.has(note.name)) states.set(note.name, EditorState.create({ doc: note.text, extensions }));
    return states.get(note.name);
  };

  // ---------- Notes ----------
  async function refresh() {
    const list = await store.list();
    const byName = new Map(notes.map((n) => [n.name, n]));
    notes = list.map((e) => byName.get(e.name) || { name: e.name, title: e.name.replace(/\.(md|markdown|txt)$/i, ''), text: '', updatedAt: e.updatedAt, loaded: false });
    // Load text for previews and search (notes are small).
    await Promise.all(notes.filter((n) => !n.loaded).map(async (n) => { n.text = await store.read(n.name); n.title = titleOf(n.text); n.loaded = true; }));
    sortNotes();
  }
  const sortNotes = () => notes.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  async function open(note) {
    flush();
    current = note;
    if (!note.loaded) { note.text = await store.read(note.name); note.loaded = true; }
    view.setState(stateFor(note));
    renderList();
    renderPreview();
    status();
    if (mode.get() !== 'read' && document.hasFocus()) view.focus();
    if (matchMedia('(max-width: 760px)').matches) $('#notes').classList.add('hide-list');
  }
  async function create(text = '# \n', { focus = true, name } = {}) {
    flush();
    const note = { name: uniqueName(name || fileFor(titleOf(text) === 'Untitled' ? 'Untitled' : titleOf(text))), text, title: titleOf(text), updatedAt: Date.now(), loaded: true };
    notes.unshift(note);
    await store.write(note.name, text);
    if (focus) {
      await open(note);
      view.dispatch({ selection: { anchor: text.startsWith('# ') ? 2 : text.length } });
    }
    return note;
  }
  function onEdit(text) {
    if (!current) return;
    current.text = text;
    current.title = titleOf(text);
    current.updatedAt = Date.now();
    current.dirty = true;
    states.set(current.name, view.state);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 600);
    renderPreview();
    renderList();
    status();
  }
  // Write the current note; its file name follows its title.
  async function flush() {
    clearTimeout(saveTimer);
    const note = current;
    if (!note?.dirty) return;
    note.dirty = false;
    try {
      const wanted = uniqueName(fileFor(note.title), note);
      if (wanted !== note.name) {
        const old = note.name;
        await store.write(wanted, note.text);
        states.set(wanted, states.get(old));
        states.delete(old);
        note.name = wanted;
        await store.remove(old).catch(() => {});
      } else {
        await store.write(note.name, note.text);
      }
      status();
    } catch (err) {
      note.dirty = true;
      toast('Could not save: ' + err.message, 'error');
    }
  }
  async function trash(note = current) {
    if (!note) return;
    clearTimeout(saveTimer);
    await store.remove(note.name).catch(() => {});
    states.delete(note.name);
    notes = notes.filter((n) => n !== note);
    toast(useFiles ? 'Moved to Trash' : 'Deleted');
    current = null;
    if (notes.length) await open(notes[0]); else await create();
  }

  // ---------- Rendering ----------
  function renderList() {
    const q = $('#search').value.trim().toLowerCase();
    const shown = q ? notes.filter((n) => n.text.toLowerCase().includes(q) || n.name.toLowerCase().includes(q)) : notes;
    const mark = (s) => {
      if (!q) return [s];
      const i = s.toLowerCase().indexOf(q);
      return i < 0 ? [s] : [s.slice(0, i), h('mark', { text: s.slice(i, i + q.length) }), s.slice(i + q.length)];
    };
    $('#items').replaceChildren(...shown.map((n) => h('button', { class: 'item', 'aria-current': String(n === current), onclick: () => open(n) },
      h('b', {}, ...mark(n.title)),
      h('span', {}, relTime(n.updatedAt), ' · ', ...mark(snippetOf(n.text) || 'No more text')))));
    if (!shown.length) $('#items').append(h('p', { class: 'where', text: q ? 'No notes match.' : 'No notes yet.' }));
  }
  function relTime(ms) {
    if (!ms) return '';
    const s = (Date.now() - ms) / 1000;
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + ' min';
    if (s < 86400) return Math.floor(s / 3600) + ' h';
    return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }
  const md = (text) => DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false }), { ADD_ATTR: ['target'] });
  let previewRaf = 0;
  function renderPreview() {
    if (mode.get() === 'edit') return;
    cancelAnimationFrame(previewRaf);
    previewRaf = requestAnimationFrame(() => {
      const p = $('#preview');
      const text = current?.text || '';
      p.innerHTML = text.trim() ? md(text) : '<p class="blank">Nothing written yet.</p>';
      for (const a of p.querySelectorAll('a[href]')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      p.querySelectorAll('input[type="checkbox"]').forEach((box, i) => { box.disabled = false; box.dataset.task = i; });
    });
  }
  // Tick a task in the preview and update the Markdown.
  $('#preview').addEventListener('change', (e) => {
    const box = e.target.closest('input[data-task]');
    if (!box || !current) return;
    const re = /^(\s*(?:[-*+]|\d+[.)])\s+\[)( |x|X)(\])/gm;
    let i = 0, m;
    const doc = view.state.doc.toString();
    while ((m = re.exec(doc))) {
      if (i++ === +box.dataset.task) {
        const at = m.index + m[1].length;
        view.dispatch({ changes: { from: at, to: at + 1, insert: box.checked ? 'x' : ' ' } });
        break;
      }
    }
  });
  function status() {
    const text = current?.text || '';
    const words = (text.match(/[\p{L}\p{N}’'-]+/gu) || []).length;
    const mins = Math.max(1, Math.round(words / 220));
    $('#status').textContent = current ? `${words.toLocaleString()} words · ${mins} min read${current.dirty ? ' · saving…' : ''}` : '';
  }

  // ---------- View modes ----------
  const mode = Studio.seg($('#view'), (v) => {
    $('#editor-wrap').className = 'editor-wrap ' + v;
    renderPreview();
    if (v !== 'read' && document.hasFocus()) view?.focus();
  });

  // ---------- Export / import ----------
  const fileBase = () => baseName(current?.name || 'note');
  $('#export-md').onclick = () => current && download(new Blob([current.text], { type: 'text/markdown' }), fileBase() + '.md');
  $('#export-html').onclick = () => {
    if (!current) return;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${current.title.replace(/</g, '&lt;')}</title>
<style>body{font:16px/1.7 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#222}pre,code{font-family:ui-monospace,monospace;background:#f4f4f2;border-radius:6px}pre{padding:14px;overflow:auto}code{padding:.1em .3em}pre code{padding:0}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:16px;color:#555}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 12px}img{max-width:100%}</style></head><body>${md(current.text)}</body></html>`;
    download(new Blob([html], { type: 'text/html' }), fileBase() + '.html');
  };
  $('#print').onclick = () => { if (mode.get() === 'edit') mode.set('split'); setTimeout(() => print(), 50); };
  async function importFiles(files) {
    let last;
    for (const f of files) last = await create(await f.text(), { focus: false, name: f.name.replace(/\.(txt|markdown)$/i, '.md') });
    if (last) { await open(last); toast(files.length > 1 ? `Imported ${files.length} notes` : 'Imported'); }
  }
  $('#import').onclick = async () => importFiles(await pick({ accept: '.md,.markdown,.txt,text/plain,text/markdown', multiple: true }));
  $('#delete').onclick = () => trash();
  onDrop(importFiles, { accept: '.md,.markdown,.txt,text/plain,text/markdown', label: 'Drop Markdown or text files to import' });
  host.onOpen(async (file, path) => {
    // A note from this app's folder opens in place; other files are imported as copies.
    const name = path.split('/').pop();
    if (path.startsWith('/apps/notes/')) {
      await refresh();
      const note = notes.find((n) => n.name === name);
      if (note) return open(note);
    }
    importFiles([file]);
  });

  // ---------- Toolbar ----------
  $('#new').onclick = () => create();
  $('#search').addEventListener('input', renderList);
  $('#toggle-list').onclick = () => $('#notes').classList.toggle('hide-list');
  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); create(); }
  });
  addEventListener('beforeunload', () => flush());
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

  // ---------- Start ----------
  (async () => {
    view = new EditorView({ parent: $('#editor'), state: EditorState.create({ doc: '', extensions }) });
    try { await host.list(''); useFiles = true; } catch { useFiles = false; }
    $('#where').textContent = useFiles ? 'Saved automatically in Files › apps › notes' : 'Open on the Phygineer desktop to keep notes. Here they last until you close the page.';
    await refresh();
    if (notes.length) await open(notes[0]);
    else await create('# Welcome to Notes\n\nNotes save automatically as Markdown files in **Files › apps › notes**.\n\n- [ ] Tick tasks in the *Read* view\n- [ ] Press **Ctrl+B** for bold, **Ctrl+I** for italic\n- [ ] Use **Split** to see the formatted page while you write\n', { name: 'Welcome to Notes.md' });
  })();

  // ---------- Agent tools (see mcp.json) ----------
  const find = (name) => {
    const key = String(name || '').toLowerCase().replace(/\.md$/, '');
    const n = notes.find((x) => x.name.toLowerCase().replace(/\.md$/, '') === key) || notes.find((x) => x.title.toLowerCase() === key);
    if (!n) throw new Error(`No note called "${name}". Use list_notes.`);
    return n;
  };
  async function replaceText(note, text) {
    if (note === current) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    else { note.text = text; note.title = titleOf(text); note.updatedAt = Date.now(); states.delete(note.name); await store.write(note.name, text); }
    await flush();
    renderList();
  }
  Studio.tools({
    async list_notes() {
      await flush(); await refresh(); renderList();
      return { saved_in: useFiles ? '/apps/notes' : 'memory (page only)', notes: notes.map((n) => ({ name: n.name, title: n.title, words: (n.text.match(/\S+/g) || []).length, updated: n.updatedAt ? new Date(n.updatedAt).toISOString() : null })) };
    },
    async read_note({ name }) { await flush(); const n = find(name); return { name: n.name, text: n.text }; },
    async open_note({ name }) { await open(find(name)); return { name: current.name }; },
    async create_note({ text }) {
      const note = await create(String(text ?? ''), { focus: true });
      return { name: note.name, title: note.title };
    },
    async update_note({ name, text, append }) {
      const n = find(name);
      if (text == null && append == null) throw new Error('Give text (replace) or append');
      await replaceText(n, text != null ? String(text) : n.text.replace(/\s*$/, '\n\n') + String(append));
      return { name: n.name, title: n.title };
    },
    async search_notes({ query }) {
      await refresh();
      const q = String(query || '').toLowerCase();
      return { matches: notes.filter((n) => n.text.toLowerCase().includes(q)).map((n) => {
        const i = n.text.toLowerCase().indexOf(q);
        return { name: n.name, title: n.title, excerpt: n.text.slice(Math.max(0, i - 80), i + q.length + 80) };
      }) };
    },
    async delete_note({ name }) { const n = find(name); await trash(n); return { deleted: n.name, where: useFiles ? 'Trash' : 'gone' }; },
  });
})();
