/*
 * The system windows for work on projects: Projects (the list), the open project with its tabs, and the Agent.
 * They are windows like any app's. This file opens them and keeps them on the right project.
 */
import { countInboxItems } from './demo-projects.js';
import { mountHome } from './home.js';
import { mountProjectPane } from './workspace-view.js';

export const PROJECTS_WINDOW_ID = 'projects';
export const PROJECT_WINDOW_ID = 'project';
export const AGENT_WINDOW_ID = 'agent-workbench';

// Saved while the project window is open, so that it comes back after a reload. Earlier releases saved
// the names of full-page views here ('home', 'project'…). Those now start on the desktop.
const PROJECT_OPEN = 'project-window';
const DESKTOP = 'desktop';

/**
 * agentPane   { mount(el, ctx) } or null
 * showFiles   (path) => show a folder in Files
 */
export function createShell({
  wm, workspaces, fs, note, openDocument, openTabApp, openSettings, showFiles, showLibrary, pairProject = null,
  activateProject, inspectPath, agentPane = null, startMaximized = () => true, getApps = () => [],
}) {
  let view = null; // The mounted project, while its window is open.
  let shownId = null; // The project in it.
  let projectsEl = null; // The content of the Projects window.
  let agent = null; // { workspaceId, content, unmount }, while the Agent's window is open.

  const content = (className) => Object.assign(document.createElement('div'), { className: `os-pane-window ${className}` });
  /** Bring a window that is open to the front. */
  function show(id) {
    const win = wm.getWindow(id);
    if (win?.isMinimized()) win.restore();
    else win?.focus();
    return win;
  }

  async function createDocument(folder) {
    const names = new Set((await fs.list(folder).catch(() => [])).map((entry) => entry.name));
    let name = 'Untitled.md';
    for (let n = 2; names.has(name); n++) name = `Untitled ${n}.md`;
    return (await fs.writeFile(`${folder.replace(/\/$/, '')}/${name}`, '# Untitled\n', { overwrite: false })).path;
  }

  const ctx = {
    workspaces, fs, note, getApps, openDocument, openTabApp, openSettings, inspectPath, createDocument,
    openProject, openProjects, openAgent, showFiles, showLibrary, pairProject,
    getInboxCount: () => (fs ? countInboxItems(fs, workspaces) : 0),
    mountAgent: (el, workspaceId) => agentPane?.mount(el, { workspaceId, openProjects, openSettings, compact: true, openDocument: (input) => openDocument({ ...input, workspaceId }) }),
  };

  /* Projects */
  function openProjects() {
    const open = wm.getWindow(PROJECTS_WINDOW_ID);
    if (open) {
      projectsEl.querySelector('[data-view="projects"]').click(); // It may still show the samples.
      return show(PROJECTS_WINDOW_ID);
    }
    const el = content('is-projects');
    projectsEl = el;
    const unmount = mountHome(el, ctx);
    return wm.open({ id: PROJECTS_WINDOW_ID, title: 'Projects', icon: 'folder', content: el, width: 980, height: 700, showShare: false, onClose: unmount });
  }

  /* The open project */
  function showProjectWindow(workspaceId) {
    const { name } = workspaces.get(workspaceId);
    shownId = workspaceId;
    if (view) {
      view.show(workspaceId);
      wm.setTitle(PROJECT_WINDOW_ID, name);
      return show(PROJECT_WINDOW_ID);
    }
    const el = content('is-project');
    const mounted = mountProjectPane(el, { ...ctx, workspaceId });
    view = mounted;
    return wm.open({
      id: PROJECT_WINDOW_ID, title: name, icon: 'folder', content: el, width: 1180, height: 760, showShare: false,
      startMaximized: startMaximized() || undefined,
      beforeClose: () => mounted.closeAll(),
      onClose() {
        mounted.unmount();
        if (view === mounted) view = null;
        agentPane?.startOver?.(shownId); // Its chat ends with it. History keeps it.
      },
    });
  }

  /** Make a project active, with its windows on the desktop, and show it. False when the person cancels. */
  async function openProject(project) {
    const id = project?.id || workspaces.getActive()?.id;
    if (!id || !workspaces.get(id)) {
      openProjects();
      return false;
    }
    if (workspaces.getActive()?.id !== id && !await activateProject(workspaces.get(id))) return false;
    showProjectWindow(id);
    if (agent && agent.workspaceId !== id) mountAgent(id);
    return true;
  }

  /* The Agent */
  function mountAgent(workspaceId) {
    agent.unmount?.();
    agent.workspaceId = workspaceId;
    // What a model cites can only be opened inside its own project.
    agent.unmount = agentPane.mount(agent.content, { ...ctx, workspaceId, openDocument: (input) => openDocument({ ...input, workspaceId }) });
  }
  function openAgent(workspaceId = workspaces.getActive()?.id ?? null) {
    if (!agentPane) return note('The Agent is not available in this browser.');
    if (agent) {
      if (agent.workspaceId !== workspaceId) mountAgent(workspaceId);
      return show(AGENT_WINDOW_ID);
    }
    const opened = { content: content('is-agent') };
    agent = opened;
    mountAgent(workspaceId);
    return wm.open({
      id: AGENT_WINDOW_ID, title: 'Agent', icon: 'sparkles', content: opened.content, width: 860, height: 720, showShare: false,
      onClose() {
        opened.unmount?.();
        if (agent === opened) agent = null;
      },
    });
  }

  let saved = workspaces.getShellPane?.() === PROJECT_OPEN ? PROJECT_OPEN : DESKTOP;
  /** Remember whether the project is open. Called whenever a window changes. */
  function sync() {
    const win = wm.getWindow(PROJECT_WINDOW_ID);
    const now = win && !win.isMinimized() ? PROJECT_OPEN : DESKTOP;
    if (now === saved) return;
    saved = now;
    void workspaces.setShellPane(now).catch(() => {});
  }
  workspaces.subscribe(() => {
    const id = workspaces.getActive()?.id;
    if (view) wm.setTitle(PROJECT_WINDOW_ID, workspaces.get(shownId)?.name);
    if (shownId) agentPane?.refreshOpen?.(shownId);
    if (agent && !agent.workspaceId && id) mountAgent(id); // It was waiting for a project.
  });

  return {
    openProjects,
    openProject,
    openAgent,
    sync,
    /** Bring back the project window that was open at the last visit. */
    restore() {
      const active = workspaces.getActive();
      return saved === PROJECT_OPEN && active ? showProjectWindow(active.id) : null;
    },
    /** Show a file in its project's tabs, switching project first when needed. */
    async showDocument(request) {
      if (!await openProject(workspaces.get(request.workspaceId))) return false;
      await view.showDocument(request);
      return true;
    },
    /** Open the agent beside the project's documents. */
    showProjectAgent: () => view?.showAgent(),
    insertText: (workspaceId, text) => view?.insertText(workspaceId, text) ?? false,
    /** The documents on the person's screen, for the agent. */
    openPaths: (workspaceId) => (view && shownId === workspaceId && !wm.getWindow(PROJECT_WINDOW_ID)?.isMinimized() ? view.openPaths() : []),
    refreshProject: () => view?.refresh(),
    closeAppTabs: (slug) => view?.closeApp(slug) ?? true,
    refreshAppTabs: (slug) => view?.refreshApp(slug),
    forEachFrame: (fn) => view?.forEachFrame(fn),
  };
}
