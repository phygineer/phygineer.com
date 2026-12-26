/*
 * Wire Home, project workspace, and shell panes into the desktop host.
 * Lead-owned boot.js should call startShell() once the dock and workspaces exist.
 */
import { countInboxItems } from './demo-projects.js';
import { mountHome } from './home.js';
import { createShellNav } from './shell-nav.js';
import { createProjectSwitcher } from './switcher.js';
import { mountProjectPane } from './workspace-view.js';
import { resolveOpenDocument } from './w01-document-opener.js';

function paneStub(title, message, actionLabel, action) {
  return (el) => {
    const wrap = document.createElement('section');
    wrap.className = 'os-home';
    const heading = document.createElement('h1');
    heading.className = 'os-home-title';
    heading.textContent = title;
    const text = document.createElement('p');
    text.className = 'os-home-lead';
    text.textContent = message;
    wrap.append(heading, text);
    if (actionLabel && action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'os-btn os-btn-primary';
      btn.textContent = actionLabel;
      btn.addEventListener('click', action);
      wrap.append(btn);
    }
    el.replaceChildren(wrap);
    return () => wrap.remove();
  };
}

export async function startShell({
  host,
  workspaces,
  fs,
  wm,
  dock,
  note,
  openFiles,
  openStore,
  openWorkbench,
  openDocument: injectedOpen,
  apps = [],
  initialRouteName = 'home',
  preferDesktop = false,
} = {}) {
  const nav = createShellNav();
  const openDocument = injectedOpen || await resolveOpenDocument();
  const switcher = createProjectSwitcher({
    workspaces,
    host: typeof document !== 'undefined' ? document.body : host,
    onPick: (project) => {
      void workspaces.setActive(project.id).then(() => nav.navigate('project', { workspaceId: project.id }));
    },
  });

  const ctx = {
    workspaces,
    fs,
    wm,
    note,
    apps,
    openDocument,
    async getInboxCount() {
      if (!fs || !workspaces) return 0;
      return countInboxItems(fs, workspaces);
    },
  };

  nav.registerPane({
    id: 'home',
    title: 'Home',
    icon: 'home',
    mount: (el, mountCtx) => mountHome(el, { ...ctx, ...mountCtx }),
  });
  nav.registerPane({
    id: 'project',
    title: 'Project',
    icon: 'folder',
    mount: (el, mountCtx) => mountProjectPane(el, { ...ctx, ...mountCtx }),
  });
  nav.registerPane({
    id: 'files',
    title: 'Files',
    icon: 'folder',
    mount: paneStub('Files', 'The Files app opens in a window. Use the dock Files button anytime.', 'Open Files', () => openFiles?.()),
  });
  nav.registerPane({
    id: 'library',
    title: 'Apps',
    icon: 'grid',
    mount: paneStub('Apps', 'The App Library opens in the Store window until that lane lands.', 'Open Apps', () => openStore?.()),
  });
  nav.registerPane({
    id: 'agent',
    title: 'Agent',
    icon: 'bolt',
    mount: (el, mountCtx) => paneStub(
      'Agent',
      'Ask a model to work in the active project. Live provider UI comes from the Agent lane.',
      'Open Agent workbench demo',
      () => {
        const project = workspaces.getActive();
        if (project) openWorkbench?.(project);
        else mountCtx.navigate('home');
      },
    )(el),
  });
  nav.registerPane({
    id: 'jobs',
    title: 'Jobs',
    icon: 'clock',
    mount: paneStub('Jobs', 'The job center will list PDF indexing and exports once that lane lands.'),
  });
  nav.registerPane({
    id: 'desktop',
    title: 'Desktop',
    icon: 'desktop',
    mount: () => () => {},
  });

  nav.subscribe(({ paneId }) => {
    dock?.setShellPane?.(paneId);
    wm?.setShellOverlay?.(paneId !== 'desktop' && paneId !== 'files' && paneId !== 'library');
    void workspaces?.setShellPane?.(paneId).catch(() => {});
    if (paneId === 'files') openFiles?.();
    if (paneId === 'library') openStore?.();
  });

  nav.attach(host, ctx);

  const startPane = (preferDesktop || initialRouteName === 'app')
    ? 'desktop'
    : (workspaces?.getShellPane?.() || 'home');
  const active = workspaces?.getActive?.();
  if (startPane === 'project' && active) {
    nav.navigate('project', { workspaceId: active.id });
  } else if (startPane === 'desktop' || startPane === 'files' || startPane === 'library') {
    nav.navigate(startPane);
  } else {
    nav.navigate('home');
  }

  return {
    nav,
    switcher,
    openHome: () => nav.navigate('home'),
    openProject: (project) => {
      const id = project?.id || workspaces.getActive()?.id;
      if (!id) return nav.navigate('home');
      return workspaces.setActive(id).then(() => nav.navigate('project', { workspaceId: id }));
    },
    openDesktop: () => nav.navigate('desktop'),
    openAgent: () => nav.navigate('agent'),
    openSwitcher: () => switcher.open(),
  };
}
