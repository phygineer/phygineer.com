/*
 * Wires Home, the project workspace, Files, the App Library, the agent and jobs into one shell above the
 * windowed desktop. A lane's pane is passed in `panes` as { title, icon, mount(el, ctx), keep }.
 */
import { countInboxItems } from './demo-projects.js';
import { mountHome } from './home.js';
import { createShellNav } from './shell-nav.js';
import { createProjectSwitcher } from './switcher.js';
import { mountProjectPane } from './workspace-view.js';

// What Home and projects cover. Sheets and the Apps drawer open above them, so they stay usable.
const COVERED = '.os-windows, .os-desktop-icons, .os-phone-home, .os-phone-bar, .os-phone-switcher, .widget-layer';

const PHONE_PANES = [['home', 'Home'], ['project', 'Project'], ['files', 'Files'], ['agent', 'Agent'], ['desktop', 'Apps']];

export async function startShell({
  host,
  workspaces,
  fs,
  wm,
  dock,
  note,
  openDocument,
  openTabApp,
  openSettings,
  activateProject,
  inspectPath,
  getApps = () => [],
  panes = {},
  more = [],
  initialRouteName = 'home',
} = {}) {
  const nav = createShellNav();
  let view = null;

  /** Make a project active, with its windows on the desktop, and show it. False when the person cancels. */
  async function openProject(project) {
    const id = project?.id || workspaces.getActive()?.id;
    if (!id || !workspaces.get(id)) {
      nav.navigate('home');
      return false;
    }
    if (workspaces.getActive()?.id !== id && !await activateProject(workspaces.get(id))) return false;
    nav.navigate('project', { workspaceId: id });
    return true;
  }

  const switcher = createProjectSwitcher({
    workspaces,
    host: document.body,
    onPick: (project) => void openProject(project).catch((error) => note(error.message)),
  });

  async function createDocument(folder) {
    const names = new Set((await fs.list(folder).catch(() => [])).map((entry) => entry.name));
    let name = 'Untitled.md';
    for (let n = 2; names.has(name); n++) name = `Untitled ${n}.md`;
    return (await fs.writeFile(`${folder.replace(/\/$/, '')}/${name}`, '# Untitled\n', { overwrite: false })).path;
  }

  const ctx = {
    more: [
      ...(panes.jobs ? [{ id: 'jobs', label: 'Jobs', open: () => nav.navigate('jobs') }] : []),
      ...(panes.library ? [{ id: 'library', label: 'App Library', open: () => nav.navigate('library') }] : []),
      ...more,
    ],
    workspaces, fs, wm, note, getApps, openDocument, openTabApp, openSettings, openProject, inspectPath, createDocument,
    getInboxCount: () => (fs ? countInboxItems(fs, workspaces) : 0),
    mountAgent: (el, workspaceId) => panes.agent?.mount(el, { ...ctx, workspaceId, navigate: nav.navigate, params: { workspaceId }, compact: true }),
  };

  const register = (id, title, icon, mount, keep = false) => nav.registerPane({
    id, title, icon, keep, mount: (el, mountCtx) => mount(el, { ...ctx, ...mountCtx }),
  });
  register('home', 'Home', 'home', mountHome);
  register('project', 'Project', 'folder', (el, mountCtx) => (view = mountProjectPane(el, mountCtx)), true);
  register('desktop', 'Desktop', 'desktop', () => () => {});
  for (const [id, pane] of Object.entries(panes)) if (pane) register(id, pane.title, pane.icon, pane.mount, pane.keep);

  const phoneNav = document.createElement('nav');
  phoneNav.className = 'os-shell-nav';
  phoneNav.setAttribute('aria-label', 'Main');
  for (const [id, label] of PHONE_PANES) {
    if (id !== 'home' && id !== 'project' && id !== 'desktop' && !panes[id]) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.pane = id;
    button.textContent = label;
    button.addEventListener('click', () => (id === 'project' ? void openProject() : nav.navigate(id)));
    phoneNav.append(button);
  }

  nav.subscribe(({ paneId, quiet }) => {
    dock?.setShellPane?.(paneId);
    wm?.setShellOverlay?.(paneId !== 'desktop');
    for (const el of document.querySelectorAll(COVERED)) el.inert = paneId !== 'desktop';
    for (const button of phoneNav.children) button.setAttribute('aria-current', button.dataset.pane === paneId ? 'page' : 'false');
    if (!quiet) void workspaces.setShellPane(paneId).catch(() => {});
  });

  const saved = workspaces.getShellPane?.() || 'home';
  const active = workspaces.getActive();
  nav.attach(host, ctx);
  host.append(phoneNav);
  if (initialRouteName === 'app') nav.navigate('desktop', {}, { quiet: true });
  else if (saved === 'project' && active) nav.navigate('project', { workspaceId: active.id });
  else nav.navigate(nav.listPanes().some((pane) => pane.id === saved) && saved !== 'project' ? saved : 'home');

  return {
    nav,
    switcher,
    openProject,
    openHome: () => nav.navigate('home'),
    openDesktop: () => nav.navigate('desktop'),
    openAgent: () => nav.navigate('agent'),
    openSwitcher: () => switcher.open(),
    /** Show a file in its project's tabs, switching project first when needed. */
    async showDocument(request) {
      const project = workspaces.get(request.workspaceId);
      if (!await openProject(project)) return false;
      await view.showDocument(request);
      return true;
    },
    insertText: (workspaceId, text) => view?.insertText(workspaceId, text) ?? false,
    refreshProject: () => view?.refresh(),
    closeAppTabs: (slug) => view?.closeApp(slug) ?? true,
    refreshAppTabs: (slug) => view?.refreshApp(slug),
    forEachFrame: (fn) => view?.forEachFrame(fn),
  };
}
