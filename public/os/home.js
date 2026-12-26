/*
 * Home landing view: recent and pinned projects, recent documents, capture
 * inbox, templates, and a route to the windowed desktop.
 */
import {
  createUserProjectFromTemplate,
  resetDemoProjects,
  seedDemoProject,
  seedSampleResearch,
  TEMPLATES,
} from './demo-projects.js';
import { fileNameFromPath, recentDocumentsFromProjects, sortProjectsForHome } from './workspace-session.js';

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else node.setAttribute(key, String(value));
  }
  return node;
}

function button(className, label, attrs = {}) {
  const btn = el('button', className, { type: 'button', ...attrs });
  btn.textContent = label;
  return btn;
}

export function mountHome(root, ctx = {}) {
  const workspaces = ctx.workspaces;
  const fs = ctx.fs;
  const navigate = ctx.navigate;
  const openDocument = ctx.openDocument;
  const note = typeof ctx.note === 'function' ? ctx.note : () => {};

  const wrap = el('section', 'os-home', { 'aria-label': 'Home' });
  const header = el('header', 'os-home-header');
  const title = el('h1', 'os-home-title', { text: 'Home' });
  const lead = el('p', 'os-home-lead', {
    text: 'Open a project, start from a template, or return to the windowed desktop.',
  });
  header.append(title, lead);

  const actions = el('div', 'os-home-actions', { role: 'group', 'aria-label': 'Quick create' });
  const inbox = el('p', 'os-home-inbox', { role: 'status' });
  const projectsHost = el('section', 'os-home-section');
  const docsHost = el('section', 'os-home-section');
  const templatesHost = el('section', 'os-home-section');
  const demoHost = el('section', 'os-home-section os-home-demo');
  const moreHost = el('section', 'os-home-section');

  wrap.append(header, actions, inbox, projectsHost, docsHost, templatesHost, moreHost, demoHost);
  root.replaceChildren(wrap);

  async function run(label, work) {
    try {
      await work();
    } catch (error) {
      note(error?.message || String(error));
    }
  }

  async function openProject(project) {
    if (project) await ctx.openProject(project);
  }

  function renderProjects() {
    const list = sortProjectsForHome(workspaces?.list?.() || []);
    projectsHost.replaceChildren();
    const heading = el('h2', 'os-home-h', { text: 'Projects' });
    const grid = el('div', 'os-home-grid', { role: 'list' });
    projectsHost.append(heading, grid);
    if (!list.length) {
      const empty = el('p', 'os-home-empty', { text: 'No projects yet. Start the sample research project or pick a template.' });
      grid.append(empty);
      return;
    }
    for (const project of list) {
      const card = button('os-home-card', '', {
        role: 'listitem',
        'data-home-action': 'open-project',
        'data-workspace-id': project.id,
        'aria-label': `Open project ${project.name}`,
      });
      const name = el('span', 'os-home-card-title');
      name.textContent = project.name;
      const meta = el('span', 'os-home-card-meta');
      const bits = [];
      if (project.pinned) bits.push('Pinned');
      if (project.demo) bits.push('Demo');
      if (project.template) bits.push(project.template);
      bits.push(project.roots[0] || 'No folder');
      meta.textContent = bits.join(' · ');
      card.append(name, meta);
      card.addEventListener('click', () => void run('open', () => openProject(project)));
      grid.append(card);
    }
  }

  function renderDocs() {
    const docs = recentDocumentsFromProjects(workspaces?.list?.() || [], 8);
    docsHost.replaceChildren();
    const heading = el('h2', 'os-home-h', { text: 'Recent documents' });
    const list = el('div', 'os-home-list', { role: 'list' });
    docsHost.append(heading, list);
    if (!docs.length) {
      list.append(el('p', 'os-home-empty', { text: 'Documents you open will show up here.' }));
      return;
    }
    for (const doc of docs) {
      const row = button('os-home-row', '', {
        role: 'listitem',
        'data-home-action': 'open-document',
        'aria-label': `Open ${fileNameFromPath(doc.path)} in ${doc.workspaceName}`,
      });
      const name = el('span', 'os-home-card-title');
      name.textContent = fileNameFromPath(doc.path);
      const meta = el('span', 'os-home-card-meta');
      meta.textContent = `${doc.workspaceName} · ${doc.path}`;
      row.append(name, meta);
      row.addEventListener('click', () => void run('doc', async () => {
        if (typeof openDocument === 'function') {
          await openDocument({
            workspaceId: doc.workspaceId,
            path: doc.path,
            appId: doc.appId,
            mode: 'readwrite',
            placement: 'tab',
          });
        }
      }));
      list.append(row);
    }
  }

  function renderTemplates() {
    templatesHost.replaceChildren();
    templatesHost.append(el('h2', 'os-home-h', { text: 'Templates' }));
    const grid = el('div', 'os-home-grid', { role: 'list' });
    templatesHost.append(grid);
    for (const template of TEMPLATES) {
      const card = button('os-home-card', '', {
        role: 'listitem',
        'data-home-action': `template-${template.id}`,
        'aria-label': `Create ${template.title} project`,
      });
      const name = el('span', 'os-home-card-title');
      name.textContent = template.title;
      const meta = el('span', 'os-home-card-meta');
      meta.textContent = template.description;
      card.append(name, meta);
      card.addEventListener('click', () => void run('template', async () => {
        const project = await createUserProjectFromTemplate(fs, workspaces, template.id, template.title);
        await openProject(project);
      }));
      grid.append(card);
    }
  }

  /** Everything that has no place in the dock, or on a phone in the bar. */
  function renderMore() {
    const row = el('div', 'os-home-demo-row');
    for (const { id, label, open } of ctx.more ?? []) {
      const btn = button('os-btn os-btn-secondary', label, { 'data-home-action': id });
      btn.addEventListener('click', () => void run(id, async () => { await open(); }));
      row.append(btn);
    }
    moreHost.replaceChildren(...(row.children.length ? [el('h2', 'os-home-h', { text: 'More' }), row] : []));
  }

  function renderDemo() {
    demoHost.replaceChildren();
    demoHost.append(el('h2', 'os-home-h', { text: 'Demo data' }));
    const row = el('div', 'os-home-demo-row');
    const sample = button('os-btn os-btn-primary', 'Start sample research project', {
      'data-home-action': 'sample-research',
    });
    sample.addEventListener('click', () => void run('sample', async () => {
      const project = await seedSampleResearch(fs, workspaces);
      await openProject(project);
    }));
    const data = button('os-btn os-btn-secondary', 'Seed Data demo', {
      'data-home-action': 'sample-data',
    });
    data.addEventListener('click', () => void run('data', async () => {
      const project = await seedDemoProject(fs, workspaces, 'data');
      await openProject(project);
    }));
    const code = button('os-btn os-btn-secondary', 'Seed Code demo', {
      'data-home-action': 'sample-code',
    });
    code.addEventListener('click', () => void run('code', async () => {
      const project = await seedDemoProject(fs, workspaces, 'code');
      await openProject(project);
    }));
    const reset = button('os-btn os-btn-secondary', 'Reset demo project data', {
      'data-home-action': 'reset-demo',
    });
    reset.addEventListener('click', () => void run('reset', async () => {
      await resetDemoProjects(fs, workspaces);
      note('Demo projects were reset. Your other projects were not changed.');
      refresh();
    }));
    const desktop = button('os-btn os-btn-secondary', 'Open windowed desktop', {
      'data-home-action': 'desktop',
    });
    desktop.addEventListener('click', () => navigate('desktop'));
    row.append(sample, data, code, reset, desktop);
    demoHost.append(row);
  }

  function renderActions() {
    actions.replaceChildren();
    const make = (label, kind, action) => {
      const btn = button('os-home-tile', label, {
        'data-home-action': action,
        'aria-label': label,
      });
      btn.addEventListener('click', () => void run(action, async () => {
        const project = await createUserProjectFromTemplate(fs, workspaces, kind, label);
        await openProject(project);
        const main = { research: 'brief.md', data: 'workbook.csv', code: 'index.html' }[kind];
        await openDocument({ workspaceId: project.id, path: `${project.roots[0]}/${main}`, mode: 'readwrite', placement: 'tab' });
      }));
      return btn;
    };
    actions.append(
      make('New document', 'research', 'new-document'),
      make('New workbook', 'data', 'new-workbook'),
      make('New code project', 'code', 'new-code'),
    );
  }

  async function refreshInbox() {
    if (typeof ctx.getInboxCount === 'function') {
      const count = await ctx.getInboxCount();
      inbox.textContent = count
        ? `Capture inbox: ${count} item${count === 1 ? '' : 's'}`
        : 'Capture inbox is empty';
      return;
    }
    inbox.textContent = 'Capture inbox is empty';
  }

  function refresh() {
    renderActions();
    renderProjects();
    renderDocs();
    renderTemplates();
    renderMore();
    renderDemo();
    void refreshInbox();
  }

  const unsub = workspaces?.subscribe ? workspaces.subscribe(({ reason } = {}) => {
    if (reason !== 'shell') refresh();
  }) : null;
  refresh();

  return () => {
    if (typeof unsub === 'function') unsub();
    wrap.remove();
  };
}
