(() => {
  'use strict';
  const { $, $$, h, icon, toast, host, unsaved } = Studio;
  const { params, example, search, fileName, toFile, fromFile, cleanTitle } = DocsCore;
  const { marked, DOMPurify } = Markdown;
  const { sections, tools } = DOCS;
  const LEVEL = { view: 'View only', use_apps: 'Use apps', full: 'Full control' };
  const main = $('#main');
  let own = []; // Pages of the person
  let current = 'welcome';
  let editing = null; // { id } while a page is written; id is null for a new one
  let dirty = false;
  let filter = { text: '', level: 'all' };

  const pages = () => [...DOCS.pages, ...own];
  const pageById = (id) => pages().find((page) => page.id === id);
  const sectionOf = (id) => sections.find((section) => `tools/${section.id}` === id);
  const toolsIn = (id) => tools.filter((tool) => tool.section === id);

  // ---------- Own pages, one Markdown file each in this app's folder ----------
  async function loadOwn() {
    if (!host.embedded) return;
    const files = (await host.list()).filter((file) => file.type !== 'folder' && /\.md$/i.test(file.name));
    own = (await Promise.all(files.map(async (file) => {
      const record = await host.read(file.name).catch(() => null); // Deleted in the meantime.
      return record && { ...fromFile(file.name, record.content), file: file.name, rev: record.rev };
    }))).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title));
  }
  function ownPage(id) {
    const page = own.find((item) => item.id === id);
    if (page) return page;
    throw new Error(DOCS.pages.some((item) => item.id === id) ? 'Pages that come with the desktop cannot be changed. Make a page of your own with create_page.' : `There is no page "${id}"`);
  }
  async function createPage(title, markdown) {
    await loadOwn();
    const base = fileName(title);
    const taken = new Set(own.map((page) => page.file.toLowerCase()));
    let name = `${base}.md`;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}-${i}.md`;
    await host.write(name, toFile(title, markdown), { mime: 'text/markdown', overwrite: false });
    await loadOwn();
    return `my/${name.slice(0, -3)}`;
  }
  async function savePage(page, title, markdown) {
    await host.write(page.file, toFile(title, markdown), { mime: 'text/markdown', overwrite: true, ...(page.rev === undefined ? {} : { expectedRev: page.rev }) });
    await loadOwn();
  }

  // ---------- Contents ----------
  function drawTree() {
    const link = (id, title, count) => h('a', { href: `#${id}`, 'aria-current': id === current && 'page' }, title, count && ' ', count && h('small', { text: String(count) }));
    const groups = [...new Set(DOCS.pages.map((page) => page.group))];
    const list = (group) => DOCS.pages.filter((page) => page.group === group).map((page) => link(page.id, page.title));
    const sectionLinks = (kind) => sections.filter((section) => section.kind === kind).map((section) => link(`tools/${section.id}`, section.title, toolsIn(section.id).length));
    const [first, second, ...rest] = groups;
    $('#tree').replaceChildren(
      h('h2', { text: 'Your pages' }), ...(own.length ? own.map((page) => link(page.id, page.title)) : [h('p', { text: 'Choose New page to write one.' })]),
      h('h2', { text: first }), ...list(first),
      h('h2', { text: second }), ...list(second),
      h('h2', { text: 'MCP tools' }), link('tools', 'All MCP tools', tools.length), ...sectionLinks('desktop'), ...sectionLinks('workspace'),
      h('h2', { text: 'Tools of apps' }), ...sectionLinks('app'),
      ...rest.flatMap((group) => [h('h2', { text: group }), ...list(group)]),
    );
  }
  function showNav(open) {
    $('#nav').classList.toggle('open', open);
    $('#scrim').hidden = !open;
    $('#menu').setAttribute('aria-expanded', String(open));
    if (open) $('#query').focus();
  }

  // ---------- Reading ----------
  function codeBlock(text) {
    const button = h('button', { class: 'btn sm', type: 'button', text: 'Copy', onclick: () => copy(text, button) });
    return h('div', { class: 'code' }, h('pre', {}, h('code', { text })), button);
  }
  async function copy(text, button) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      // The sandbox may not use the clipboard directly.
      const area = h('textarea', { style: { position: 'fixed', opacity: '0' } });
      area.value = text;
      document.body.append(area);
      area.select();
      ok = document.execCommand('copy');
      area.remove();
    }
    if (!ok) return toast('Could not copy. Select the text instead.', 'error');
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = 'Copy'; }, 1500);
  }
  function renderMarkdown(markdown) {
    const box = h('div');
    box.append(DOMPurify.sanitize(marked.parse(markdown, { gfm: true }), {
      RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'audio', 'video', 'svg', 'math'], FORBID_ATTR: ['style', 'id', 'name', 'class', 'srcset'],
    }));
    // A picture from the internet would tell its server that the page was read.
    for (const img of $$('img', box)) if (!/^data:image\//i.test(img.getAttribute('src') || '')) img.replaceWith(img.alt);
    for (const pre of $$('pre', box)) pre.replaceWith(codeBlock(pre.textContent.replace(/\n$/, '')));
    for (const table of $$('table', box)) { const wrap = h('div', { class: 'scroll' }); table.replaceWith(wrap); wrap.append(table); }
    for (const a of $$('a[href]', box)) if (!a.getAttribute('href').startsWith('#')) Object.assign(a, { target: '_blank', rel: 'noopener noreferrer' });
    return box;
  }
  const heading = (title, lead) => [h('h1', { text: title }), lead ? h('p', { class: 'lead', text: lead }) : h('div', { style: { height: '22px' } })];

  function findBox(value, placeholder, onInput, cls = '') {
    const input = h('input', { type: 'search', placeholder, 'aria-label': placeholder, autocomplete: 'off', spellcheck: 'false', value });
    input.addEventListener('input', () => onInput(input.value));
    return h('label', { class: `find ${cls}` }, icon('search'), input);
  }

  function drawPage(page) {
    const actions = page.own && h('div', { class: 'page-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => edit(page) }, icon('edit'), 'Edit'),
      h('button', { class: 'btn danger', type: 'button', onclick: () => removePage(page) }, icon('trash'), 'Delete'));
    const hero = page.id === 'welcome' && findBox('', 'Search pages and MCP tools', (text) => {
      $('#query').value = text;
      if (text.trim()) drawResults(text); else draw();
      const field = $('.hero-find input');
      if (field) { field.focus(); field.setSelectionRange(text.length, text.length); }
    }, 'hero-find');
    return h('article', { class: 'page' }, ...heading(page.title, page.summary), actions, hero, ...renderMarkdown(page.markdown).childNodes);
  }

  function toolCard(tool, open = false) {
    const card = h('details', { class: 'tool', 'data-tool': tool.name });
    card.append(h('summary', {}, h('code', { text: tool.name }), h('div', { class: 'level', text: LEVEL[tool.access] || 'Always' }), h('span', { text: tool.title === tool.name ? tool.description : tool.title })));
    card.addEventListener('toggle', () => { if (card.open && card.childElementCount === 1) card.append(toolBody(tool)); });
    if (open) { card.append(toolBody(tool)); card.open = true; }
    return card;
  }
  function toolBody(tool) {
    const rows = params(tool.schema);
    return h('div', { class: 'tool-body' },
      h('p', { text: tool.description }),
      h('ul', { class: 'facts' },
        h('li', { text: tool.access ? `Access: ${LEVEL[tool.access]}` : 'Works before pairing' }),
        h('li', { text: tool.readOnly ? 'Changes nothing' : 'Can change something' }),
        tool.asks && h('li', { text: `Asks the person first: ${tool.asks.toLowerCase()}` })),
      h('h4', { text: rows.length ? 'Parameters' : 'No parameters' }),
      rows.length > 0 && h('div', { class: 'scroll params' }, h('table', {},
        h('thead', {}, h('tr', {}, ...['Name', 'Type', 'Description'].map((text) => h('th', { text })))),
        h('tbody', {}, ...rows.map((row) => h('tr', {},
          h('td', {}, h('code', { text: row.name }), row.required && h('div', { class: 'need', text: 'required' })),
          h('td', { text: row.type }),
          h('td', {}, row.description, row.values.length > 0 && h('div', {}, ...row.values.flatMap((value, i) => [i ? ', ' : '', h('code', { text: String(value) })])),
            row.limits.length > 0 && h('div', { class: 'muted', text: row.limits.join(', ') }))))))),
      h('h4', { text: 'Example call' }), codeBlock(JSON.stringify(example(tool), null, 2)));
  }

  function drawTools(id, openTool) {
    const only = sectionOf(id);
    const list = h('div');
    const fill = () => {
      const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
      const fits = (tool) => (filter.level === 'all' || tool.access === filter.level || !tool.access)
        && words.every((word) => `${tool.name} ${tool.title} ${tool.description}`.toLowerCase().includes(word));
      const shown = (only ? [only] : sections).map((section) => [section, toolsIn(section.id).filter(fits)]).filter(([, found]) => found.length);
      list.replaceChildren(...shown.flatMap(([section, found]) => [
        !only && h('div', { class: 'group-head' }, h('h2', { text: section.title }), h('a', { href: `#tools/${section.id}`, text: 'Open' })),
        ...found.map((tool) => toolCard(tool, tool.name === openTool)),
      ].filter(Boolean)));
      if (!shown.length) list.append(h('p', { class: 'nothing', text: 'No tool matches. Try fewer words or another access level.' }));
    };
    const level = h('div', { class: 'seg', role: 'group', 'aria-label': 'Access level' }, ...[['all', 'All'], ['view', 'View only'], ['use_apps', 'Use apps'], ['full', 'Full control']].map(([value, text]) =>
      h('button', { type: 'button', 'aria-pressed': String(filter.level === value), text, onclick(event) {
        filter.level = value;
        for (const button of event.currentTarget.parentElement.children) button.setAttribute('aria-pressed', String(button === event.currentTarget));
        fill();
      } })));
    fill();
    return h('article', { class: 'page' },
      ...heading(only ? `${only.title} tools` : 'All MCP tools', only ? only.summary : `${tools.length} tools a connected agent can use, each with its parameters and an example.`),
      only?.kind === 'app' && h('p', {}, 'Available while the app is open. Call them through ', h('code', { text: 'apps.call' }), ', as in ', h('a', { href: '#using-tools', text: 'How tools work' }), '.'),
      only?.kind === 'workspace' && h('p', {}, 'See ', h('a', { href: '#workspace', text: 'Work in one project' }), ' for how to set this up.'),
      only?.instructions && h('p', { text: only.instructions }),
      h('div', { class: 'filters' }, findBox(filter.text, 'Filter tools', (text) => { filter.text = text; fill(); }), !(only?.kind === 'app') && level), list);
  }

  function drawResults(query) {
    const hits = search(query, { pages: pages(), tools }, 40);
    const box = h('article', { class: 'page' }, h('h1', { text: 'Search' }), h('p', { class: 'lead', role: 'status', text: hits.length === 40 ? 'The 40 best matches' : hits.length === 1 ? '1 match' : `${hits.length} matches` }),
      ...hits.map((hit) => h('a', { class: 'hit', href: `#${hit.id}`, onclick(event) { event.preventDefault(); go(hit.id, { tool: hit.name }); } },
        h('b', { text: hit.name || hit.title }), h('small', { text: hit.kind === 'page' ? 'Page' : hit.app ? sectionOf(hit.id).title : 'MCP tool' }), h('p', { text: hit.text }))),
      !hits.length && h('p', { class: 'nothing', text: 'Nothing matches every word. Try fewer words.' }));
    // Keep the search field of the welcome page while someone types in it.
    if (document.activeElement?.closest('.hero-find')) box.children[1].after(document.activeElement.closest('.hero-find'));
    main.replaceChildren(box);
    main.scrollTop = 0;
    $('#toc').replaceChildren();
    $('#where').textContent = 'Search';
  }

  function drawToc() {
    const items = $$('.page h2', main);
    $('#toc').replaceChildren(...(items.length > 1 ? [h('b', { text: 'On this page' }), ...items.map((item) => h('a', { href: '#', text: item.textContent, onclick(event) { event.preventDefault(); item.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); } }))] : []));
  }

  function draw({ tool } = {}) {
    const page = pageById(current);
    main.replaceChildren(page ? drawPage(page) : drawTools(current, tool));
    drawTree();
    drawToc();
    $('#where').textContent = page?.title || (sectionOf(current) ? `${sectionOf(current).title} tools` : 'All MCP tools');
    main.scrollTop = 0;
    if (tool) $(`[data-tool="${CSS.escape(tool)}"]`, main)?.scrollIntoView({ block: 'start' });
  }
  const exists = (id) => id === 'tools' || Boolean(pageById(id) || sectionOf(id));
  /** Leave what is open for another page. Returns false when the person keeps writing. */
  function go(id, options = {}) {
    if (!exists(id)) { toast('That page does not exist', 'error'); return false; }
    if (dirty && !options.force && !confirm('Leave without saving your changes?')) return false;
    stopEditing();
    filter = { text: '', level: 'all' };
    current = id;
    $('#query').value = '';
    showNav(false);
    draw(options);
    host.keep('page', id);
    if (options.focus !== false) main.focus({ preventScroll: true });
    return true;
  }

  // ---------- Writing ----------
  function setDirty(on) { dirty = on; unsaved(on); }
  function stopEditing() { editing = null; setDirty(false); }
  function edit(page = null) {
    if (!host.embedded) return toast('Open Docs on the Phygineer desktop to write pages', 'error');
    if (dirty && !confirm('Leave without saving your changes?')) return;
    showNav(false);
    editing = { page };
    setDirty(false);
    const title = h('input', { class: 'title', 'aria-label': 'Title', placeholder: 'Title', maxlength: '100', value: page?.title || '' });
    const text = h('textarea', { 'aria-label': 'Text in Markdown', placeholder: 'Write in Markdown. Use ## for a heading, - for a list and ``` around code.', spellcheck: 'true' });
    text.value = page?.markdown || '';
    const preview = h('div', { class: 'page', hidden: true, style: { margin: '0', maxWidth: 'none' } });
    const show = (writing) => (event) => {
      text.hidden = !writing;
      preview.hidden = writing;
      if (!writing) preview.replaceChildren(...renderMarkdown(text.value).childNodes);
      for (const button of event.currentTarget.parentElement.children) button.setAttribute('aria-pressed', String(button === event.currentTarget));
    };
    const save = h('button', { class: 'btn primary', type: 'button' }, icon('save'), 'Save');
    editing.save = async () => {
      if (save.disabled) return;
      save.disabled = true;
      try {
        cleanTitle(title.value);
        let id = page?.id;
        if (page) await savePage(page, title.value, text.value); else id = await createPage(title.value, text.value);
        go(id, { force: true });
        toast('Page saved');
      } catch (err) {
        toast(err.code === 'EREV' || err.code === 'ECONFLICT' ? 'This page was changed somewhere else. Copy your text, then open it again.' : err.message, 'error');
        if (!title.value.trim()) title.focus();
      } finally { save.disabled = false; }
    };
    save.addEventListener('click', editing.save);
    for (const field of [title, text]) field.addEventListener('input', () => setDirty(true));
    main.replaceChildren(h('div', { class: 'page editor' }, title,
      h('div', { class: 'row' }, h('div', { class: 'seg' }, h('button', { type: 'button', 'aria-pressed': 'true', text: 'Write', onclick: show(true) }), h('button', { type: 'button', 'aria-pressed': 'false', text: 'Preview', onclick: show(false) })),
        h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: () => go(current) }), save), text, preview));
    $('#toc').replaceChildren();
    $('#where').textContent = page ? 'Edit page' : 'New page';
    (page ? text : title).focus();
  }
  async function deletePage(page) {
    const removed = await host.remove(page.file);
    await loadOwn();
    if (current === page.id) go('welcome', { force: true, focus: false }); else drawTree();
    return removed;
  }
  async function removePage(page) {
    try {
      const removed = await deletePage(page);
      const trashId = removed?.trashId || removed?.id;
      toast('Moved to Trash', null, trashId && { label: 'Undo', run: async () => { await host.restore(trashId); await loadOwn(); go(page.id); } });
    } catch (err) { toast(err.message, 'error'); }
  }

  // ---------- Events ----------
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href^="#"]');
    if (!link || event.defaultPrevented) return;
    event.preventDefault();
    const id = decodeURIComponent(link.getAttribute('href').slice(1));
    if (id) go(id);
  });
  $('#new-page').addEventListener('click', () => edit());
  $('#menu').addEventListener('click', () => showNav(true));
  $('#scrim').addEventListener('click', () => showNav(false));
  $('#query').addEventListener('input', (event) => {
    if (dirty) { event.target.value = ''; return toast('Save or cancel your page first', 'error'); }
    const query = event.target.value.trim();
    stopEditing();
    if (query) drawResults(query); else draw();
  });
  $('#query').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && $('.hit', main)) { showNav(false); $('.hit', main).focus(); }
  });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && $('#nav').classList.contains('open')) { showNav(false); $('#menu').focus(); }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && editing) { event.preventDefault(); void editing.save(); }
    if (event.key === '/' && !event.target.closest('input, textarea') && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); if (innerWidth <= 760) showNav(true); $('#query').focus(); }
  });

  // ---------- For agents ----------
  const summary = (page) => ({ id: page.id, group: page.group, title: page.title, ...(page.summary ? { summary: page.summary } : {}), editable: Boolean(page.own) });
  const refresh = () => { if (!editing && !$('#query').value) draw(); else drawTree(); };
  const guard = (page) => { if (dirty && editing?.page?.id === page.id) throw new Error('The person is editing this page now. Try again when they have finished.'); };
  Studio.tools({
    async list_pages() { await loadOwn(); return { pages: pages().map(summary) }; },
    async read_page({ id }) {
      await loadOwn();
      const page = pageById(id);
      if (!page) throw new Error(`There is no page "${id}". Call list_pages.`);
      return { ...summary(page), markdown: page.markdown };
    },
    async search({ query, limit = 20 }) {
      await loadOwn();
      if (!String(query || '').trim()) throw new Error('Give words to search for');
      return { results: search(query, { pages: pages(), tools }, Math.min(50, Math.max(1, Number(limit) || 20))) };
    },
    list_tools({ section } = {}) {
      if (section && !sections.some((item) => item.id === section)) throw new Error(`There is no section "${section}". Sections: ${sections.map((item) => item.id).join(', ')}`);
      return {
        sections: sections.map((item) => ({ id: item.id, title: item.title, tools: toolsIn(item.id).length })),
        tools: tools.filter((tool) => !section || tool.section === section).map(({ name, title, app, section: at, access }) => ({ name, title, section: at, access, ...(app ? { app } : {}) })),
      };
    },
    get_tool({ name, app }) {
      const full = /^apps\.([a-z0-9-]+)\.([a-z0-9_]+)$/.exec(String(name || ''));
      let found = tools.filter((tool) => tool.name === name && (!app || tool.app === app));
      if (!found.length && full) found = tools.filter((tool) => tool.app === full[1] && tool.name === full[2]);
      if (!found.length) throw new Error(`There is no tool "${name}"${app ? ` in ${app}` : ''}. Call search or list_tools.`);
      if (found.length > 1) throw new Error(`Several apps have "${name}". Give app: ${found.map((tool) => tool.app).join(', ')}`);
      const { schema, asks, section, ...tool } = found[0];
      return { ...tool, section, asksPerson: asks || false, inputSchema: schema, example: example(found[0]) };
    },
    async open_page({ id }) {
      await loadOwn();
      if (!exists(id)) throw new Error(`There is no page "${id}". Call list_pages.`);
      if (dirty) throw new Error('The person is writing a page now. Try again when they have finished.');
      go(id, { focus: false });
      return { opened: id };
    },
    async create_page({ title, markdown }) {
      const id = await createPage(title, markdown);
      refresh();
      return { id, title: ownPage(id).title };
    },
    async update_page({ id, title, markdown }) {
      await loadOwn();
      const page = ownPage(id);
      guard(page);
      if (title === undefined && markdown === undefined) throw new Error('Give a title or markdown');
      await savePage(page, title ?? page.title, markdown ?? page.markdown);
      refresh();
      return { id, title: ownPage(id).title };
    },
    async delete_page({ id }) {
      await loadOwn();
      const page = ownPage(id);
      guard(page);
      await deletePage(page);
      return { deleted: id, note: 'It is in Trash and can be restored with files.restore.' };
    },
  });

  (async () => {
    draw();
    const [last] = await Promise.all([host.recall('page'), loadOwn().catch((err) => toast(`Could not load your pages: ${err.message}`, 'error'))]);
    if (editing || $('#query').value) return drawTree();
    if (last && exists(last) && current === 'welcome') current = last;
    draw();
  })();
})();
