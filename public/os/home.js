/*
 * The Projects window: a sidebar with its views and what can be made, a toolbar with search,
 * and the projects, recent documents or samples.
 */
import { createIconNode, createTile } from './catalog.js';
import {
  createUserProjectFromTemplate,
  resetDemoProjects,
  seedDemoProject,
  seedSampleResearch,
  TEMPLATES,
} from './demo-projects.js';
import { showPromptDialog } from './files.js';
import { showConfirmDialog } from './store.js';
import { fileNameFromPath, recentDocumentsFromProjects, sortProjectsForHome } from './workspace-session.js';

const VIEWS = [
  { id: 'projects', title: 'All projects', icon: 'folder', search: 'Search projects' },
  { id: 'documents', title: 'Recent documents', icon: 'clock', search: 'Search recent documents' },
  { id: 'samples', title: 'Samples', icon: 'flask' },
];
const CREATE = [
  { label: 'New document', kind: 'research', action: 'new-document', icon: 'note', main: 'brief.md' },
  { label: 'New workbook', kind: 'data', action: 'new-workbook', icon: 'chart', main: 'workbook.csv' },
  { label: 'New code project', kind: 'code', action: 'new-code', icon: 'code', main: 'index.html' },
];
// The symbol, and the app whose color the tile takes.
const LOOKS = {
  research: { icon: 'book', slug: 'projects' },
  data: { icon: 'chart', slug: 'library' },
  code: { icon: 'code', slug: 'files' },
  project: { icon: 'folder', slug: 'storage' },
};
const DOCUMENT_ICONS = [
  [/\.(md|txt)$/i, 'note'], [/\.(csv|tsv|xlsx?|ods)$/i, 'chart'], [/\.(png|jpe?g|gif|webp|svg|avif)$/i, 'photo'],
  [/\.(mp3|wav|m4a|ogg|flac)$/i, 'music'], [/\.(mp4|webm|mov)$/i, 'film'], [/\.(html?|css|m?js|json|ts|py)$/i, 'code'], [/\.zip$/i, 'archive'],
];
const documentIcon = (path) => DOCUMENT_ICONS.find(([pattern]) => pattern.test(path))?.[1] ?? 'document';

function el(tag, className, attrs = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else node.setAttribute(key, String(value));
  }
  node.append(...children.filter(Boolean));
  return node;
}

function button(className, attrs, ...children) {
  return el('button', className, { type: 'button', ...attrs }, ...children);
}

/** "Today", "Yesterday", "5 days ago" or a date. */
export function openedWhen(time, now = Date.now()) {
  if (!time) return '';
  const day = (value) => new Date(value).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(time)) / 86_400_000);
  if (days <= 0) return 'Opened today';
  if (days === 1) return 'Opened yesterday';
  if (days < 7) return `Opened ${days} days ago`;
  return `Opened ${new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' })}`;
}

export function mountHome(root, ctx = {}) {
  const { workspaces, fs, openDocument } = ctx;
  const note = typeof ctx.note === 'function' ? ctx.note : () => {};
  let view = 'projects';
  let menu = null;
  let menuButton = null;

  const run = async (work) => {
    try {
      await work();
    } catch (error) {
      note(error?.message || String(error));
    }
  };
  const openProject = (project) => project && ctx.openProject(project);

  /* Sidebar */
  const nav = el('nav', 'os-home-nav', { 'aria-label': 'Views' });
  for (const { id, title, icon } of VIEWS) {
    const btn = button('os-home-nav-btn', { 'data-view': id }, createIconNode(icon, 'os-home-icon'), el('span', '', { text: title }));
    btn.addEventListener('click', () => { view = id; search.value = ''; render(); scroll.scrollTop = 0; });
    nav.append(btn);
  }
  const create = el('div', 'os-home-create', { role: 'group', 'aria-label': 'Create' }, el('h2', 'os-home-side-title', { text: 'Create' }));
  for (const { label, kind, action, icon, main } of CREATE) {
    const btn = button('os-home-nav-btn', { 'data-home-action': action }, createIconNode(icon, 'os-home-icon'), el('span', '', { text: label }));
    btn.addEventListener('click', () => void run(async () => {
      const project = await createUserProjectFromTemplate(fs, workspaces, kind, label);
      await openProject(project);
      await openDocument({ workspaceId: project.id, path: `${project.roots[0]}/${main}`, mode: 'readwrite', placement: 'tab' });
    }));
    create.append(btn);
  }
  const inbox = el('p', 'os-home-inbox', { role: 'status' });
  const side = el('div', 'os-home-side', {}, nav, create, inbox);

  /* Toolbar */
  const title = el('h1', 'os-home-title');
  const search = el('input', 'os-home-search', { type: 'search', autocomplete: 'off', spellcheck: 'false' });
  search.addEventListener('input', renderContent);
  const newProject = button('os-btn os-btn-primary', { 'data-home-action': 'new-project', text: 'New project' });
  newProject.addEventListener('click', () => void run(askNewProject));
  const scroll = el('div', 'os-home-scroll');
  const wrap = el('section', 'os-home', { 'aria-label': 'Projects' }, side,
    el('div', 'os-home-main', {}, el('header', 'os-home-bar', {}, title, search, newProject), scroll));
  root.replaceChildren(wrap);

  async function askNewProject() {
    const name = await showPromptDialog({ title: 'New project', label: 'Project name', confirmLabel: 'Continue' });
    if (!name) return;
    const fallback = `/Projects/${name.replace(/[\\/]/g, ' ').replace(/^\.+$/, 'Project')}`;
    const at = await showPromptDialog({ title: 'Project folder', label: 'Folder path', initialValue: fallback, confirmLabel: 'Create project' });
    if (!at) return;
    const folder = await fs.mkdir(at, { recursive: true });
    await openProject(await workspaces.create({ name, roots: [folder.path] }));
  }

  /* The menu of a project */
  function closeMenu({ refocus = false } = {}) {
    if (!menu) return;
    menu.remove();
    menu = null;
    menuButton?.setAttribute('aria-expanded', 'false');
    if (refocus) menuButton?.focus();
  }
  function openMenu(project, anchor, at = null) {
    closeMenu();
    const inUse = workspaces.getActive()?.id === project.id;
    const item = (label, work, attrs = {}) => {
      const btn = button('os-context-item', { role: 'menuitem', text: label, ...attrs });
      btn.addEventListener('click', () => { closeMenu({ refocus: true }); void run(work); });
      return btn;
    };
    menu = el('div', 'os-context-menu os-home-menu', { role: 'menu', 'aria-label': `${project.name} actions` },
      item('Open', () => openProject(project)),
      project.roots[0] && item('Open folder', () => ctx.showFiles(project.roots[0])),
      item('Work with the Agent', async () => { if (await openProject(project)) ctx.openAgent(project.id); }),
      ctx.pairProject && item('Pair workspace agent', () => ctx.pairProject(project)),
      item(project.pinned ? 'Unpin' : 'Pin to the top', () => workspaces.update(project.id, { pinned: !project.pinned })),
      item('Rename…', async () => {
        const name = await showPromptDialog({ title: 'Rename project', label: 'Project name', initialValue: project.name, confirmLabel: 'Rename' });
        if (name) await workspaces.update(project.id, { name });
      }),
      // The project in use has open documents. Open another one first.
      !inUse && item('Remove from list…', async () => {
        if (await showConfirmDialog({ title: `Remove “${project.name}”?`, message: 'It leaves this list. Its folder and files stay in Files.', confirmLabel: 'Remove' })) await workspaces.remove(project.id);
      }));
    menuButton = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    document.body.append(menu);
    const from = anchor.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    const x = at?.x ?? from.right - box.width;
    const y = at?.y ?? from.bottom + 4;
    Object.assign(menu.style, {
      left: `${Math.max(8, Math.min(x, innerWidth - box.width - 8))}px`,
      top: `${Math.max(8, Math.min(y, innerHeight - box.height - 8))}px`,
    });
    menu.querySelector('button').focus();
  }
  const onPointer = (event) => { if (menu && !menu.contains(event.target) && !menuButton?.contains(event.target)) closeMenu(); };
  const onKey = (event) => {
    if (!menu) return;
    const items = [...menu.querySelectorAll('button')];
    const at = items.indexOf(document.activeElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next !== undefined) items.at(next % items.length).focus();
    else if (event.key === 'Escape') closeMenu({ refocus: true });
    else if (event.key === 'Tab') return closeMenu({ refocus: true });
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', closeMenu);
  scroll.addEventListener('scroll', () => closeMenu());

  /* Content */
  const matches = (...texts) => texts.join(' ').toLowerCase().includes(search.value.trim().toLowerCase());
  const empty = (icon, heading, text, ...actions) => el('div', 'os-home-empty', {},
    createIconNode(icon, 'os-home-empty-icon'), el('h2', '', { text: heading }), el('p', '', { text }), actions.length && el('div', 'os-home-empty-actions', {}, ...actions));
  const nothingFound = () => empty('scope', 'Nothing found', `Nothing here matches “${search.value.trim()}”.`);

  function sampleButton(className = 'os-btn os-btn-primary') {
    const btn = button(className, { 'data-home-action': 'sample-research', text: 'Start sample research project' });
    btn.addEventListener('click', () => void run(async () => openProject(await seedSampleResearch(fs, workspaces))));
    return btn;
  }

  function projectCard(project, inUse) {
    const look = LOOKS[project.template] ?? LOOKS.project;
    const open = button('os-home-card-open', { 'data-home-action': 'open-project', 'data-workspace-id': project.id, 'aria-label': `Open project ${project.name}` },
      createTile(look, 'os-home-tile'),
      el('span', 'os-home-card-text', {},
        el('span', 'os-home-card-title', { text: project.name }),
        el('span', 'os-home-card-meta', { text: project.roots[0] || 'No folder' }),
        el('span', 'os-home-card-meta', { text: openedWhen(project.lastOpenedAt) })));
    open.addEventListener('click', () => void run(() => openProject(project)));
    const more = button('os-home-card-more', { 'aria-label': `More for ${project.name}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', text: '⋯' });
    more.addEventListener('click', () => (menu && menuButton === more ? closeMenu() : openMenu(project, more)));
    const badges = [inUse && 'In use', project.pinned && 'Pinned', project.demo && 'Sample'].filter(Boolean);
    const card = el('li', 'os-home-card', {}, open, more,
      badges.length && el('span', 'os-home-badges', {}, ...badges.map((text) => el('span', 'os-home-badge', { text }))));
    card.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openMenu(project, more, event.clientX ? { x: event.clientX, y: event.clientY } : null);
    });
    return card;
  }

  function projectsView() {
    const all = sortProjectsForHome(workspaces.list());
    if (!all.length) return empty('folder', 'No projects yet', 'A project keeps files, open documents and the agent’s work together. Create one, or look around in a sample.', sampleButton());
    const list = all.filter((project) => matches(project.name, ...project.roots));
    const active = workspaces.getActive()?.id;
    return list.length ? el('ul', 'os-home-grid', { 'aria-label': 'Projects' }, ...list.map((project) => projectCard(project, project.id === active))) : nothingFound();
  }

  function documentsView() {
    const all = recentDocumentsFromProjects(workspaces.list(), 50);
    if (!all.length) return empty('document', 'No documents yet', 'Documents you open in a project show up here.');
    const list = all.filter((doc) => matches(fileNameFromPath(doc.path), doc.workspaceName));
    return list.length ? el('ul', 'os-home-list', { 'aria-label': 'Recent documents' }, ...list.map((doc) => {
      const name = fileNameFromPath(doc.path);
      const row = button('os-home-row', { 'data-home-action': 'open-document', 'aria-label': `Open ${name} in ${doc.workspaceName}`, title: doc.path },
        createIconNode(documentIcon(doc.path), 'os-home-icon'), el('span', 'os-home-card-title', { text: name }), el('span', 'os-home-card-meta', { text: doc.workspaceName }));
      row.addEventListener('click', () => void run(() => openDocument({ workspaceId: doc.workspaceId, path: doc.path, appId: doc.appId, mode: 'readwrite', placement: 'tab' })));
      return el('li', '', {}, row);
    })) : nothingFound();
  }

  function samplesView() {
    const cards = TEMPLATES.map(({ id, title: name, description }) => {
      const start = id === 'research' ? sampleButton('os-btn os-btn-secondary')
        : button('os-btn os-btn-secondary', { 'data-home-action': `sample-${id}`, text: `Start sample ${name.toLowerCase()} project` });
      if (id !== 'research') start.addEventListener('click', () => void run(async () => openProject(await seedDemoProject(fs, workspaces, id))));
      return el('li', 'os-home-card os-home-sample', {}, createTile(LOOKS[id], 'os-home-tile'),
        el('span', 'os-home-card-title', { text: name }), el('span', 'os-home-card-meta', { text: description }), start);
    });
    const reset = button('os-btn os-btn-secondary', { 'data-home-action': 'reset-demo', text: 'Reset samples…' });
    reset.addEventListener('click', () => void run(async () => {
      if (!await showConfirmDialog({ title: 'Reset the samples?', message: 'The sample projects and their files are deleted, with what you changed in them. Then the research sample is made again. Your other projects stay as they are.', confirmLabel: 'Reset' })) return;
      await resetDemoProjects(fs, workspaces);
      note('The samples were reset. Your other projects were not changed.');
    }));
    const content = el('div', '', {}, el('ul', 'os-home-grid', { 'aria-label': 'Samples' }, ...cards));
    if (workspaces.list().some((project) => project.demo)) content.append(el('div', 'os-home-reset', {}, el('p', '', { text: 'Start over with fresh samples. This deletes your changes in them.' }), reset));
    return content;
  }

  function renderContent() {
    closeMenu();
    // Rebuilding the list must not take the keyboard away from the control in use.
    const key = (node) => node && `${node.dataset.homeAction ?? ''}|${node.dataset.workspaceId ?? ''}|${node.getAttribute('aria-label') ?? ''}`;
    const focused = scroll.contains(document.activeElement) ? key(document.activeElement) : null;
    scroll.replaceChildren({ projects: projectsView, documents: documentsView, samples: samplesView }[view]());
    if (focused) [...scroll.querySelectorAll('button')].find((node) => key(node) === focused)?.focus();
  }

  function render() {
    const now = VIEWS.find((item) => item.id === view);
    title.textContent = now.title;
    search.hidden = !now.search;
    search.placeholder = now.search ?? '';
    search.setAttribute('aria-label', now.search ?? 'Search');
    for (const btn of nav.children) btn.toggleAttribute('aria-current', btn.dataset.view === view);
    renderContent();
    void run(async () => {
      const count = await ctx.getInboxCount?.() ?? 0;
      inbox.textContent = count ? `Capture inbox: ${count} item${count === 1 ? '' : 's'}` : '';
    });
  }

  const unsubscribe = workspaces.subscribe(({ reason } = {}) => {
    if (reason !== 'shell') render();
  });
  render();

  return () => {
    unsubscribe?.();
    closeMenu();
    document.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', closeMenu);
    wrap.remove();
  };
}
