/*
 * Project workspace: a folder sidebar, tabs and a split view that run the real apps, and the agent beside
 * them. On a phone each of these fills the screen and the agent slides up.
 *
 * It stays mounted while its window is open (see shell-host.js), so unsaved work survives minimizing it and
 * switching projects. Saved tabs name a file and an app, never a frame.
 */
import { createIconNode } from './catalog.js';
import { importFiles } from './files.js';
import { isWithinPath, parentPath } from './fs.js';
import { createDivider } from './pane-divider.js';
import { createTabHost } from './tab-host.js';
import { applyKnownPathMove, fileNameFromPath, planTabRestore } from './workspace-session.js';

const RECENT_MAX = 20;
const PANES_KEY = 'phygineer:project-panes'; // How wide the panes are and whether the files are folded away, on this device.
const USUAL = { files: 240, agent: 384 };
const NARROWEST = { files: 160, agent: 288 };
const ROOM = 320; // What the documents keep.

function savedPanes() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(PANES_KEY)); } catch { /* None, or not readable. */ }
  const width = (id) => (Number.isFinite(saved?.[id]) ? Math.max(NARROWEST[id], saved[id]) : USUAL[id]);
  return { files: width('files'), agent: width('agent'), filesOff: saved?.filesOff === true };
}

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || (value === false && !key.startsWith('aria-'))) continue;
    if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value === true && !/^(aria|data)-/.test(key) ? '' : String(value));
  }
  return node;
}

function button(className, text, onClick, attrs = {}) {
  const node = el('button', className, { type: 'button', text, ...attrs });
  node.addEventListener('click', onClick);
  return node;
}

/** Replace what is inside `node` only when it would look different: a button replaced mid-click is never clicked. */
function renderInto(node, ...children) {
  const next = document.createElement('div');
  next.append(...children);
  if (next.innerHTML === node.innerHTML) return false;
  node.replaceChildren(...next.childNodes);
  return true;
}

const isPhone = () => document.documentElement.dataset.layout === 'phone';

const newTabId = () => `tab_${globalThis.crypto.randomUUID()}`;

/**
 * ctx: { workspaces, fs, note, getApps(), openTabApp(appId, host, tab), createDocument(folder),
 *        inspectPath(path), mountAgent(el, workspaceId), openProjects(), showFiles(path), showLibrary() }
 */
export function mountProjectPane(root, ctx) {
  const { workspaces, fs, note = () => {} } = ctx;
  let workspaceId = ctx.workspaceId || workspaces.getActive()?.id || null;
  let stage = 'document';
  let agentOpen = false;
  let agentUnmount = null;
  let queue = Promise.resolve();
  let destroyed = false;
  const expanded = new Set();

  const shell = el('section', 'os-workspace', { 'aria-label': 'Project workspace' });
  const sidebar = el('aside', 'os-ws-sidebar', { 'aria-label': 'Project files' });
  const main = el('div', 'os-ws-main');
  const tabBar = el('div', 'os-ws-tabbar');
  const tablist = el('div', 'os-ws-tabs', { role: 'tablist', 'aria-label': 'Open documents' });
  const tabTools = el('div', 'os-ws-tab-tools');
  const layer = el('div', 'os-ws-stages');
  const detail = el('aside', 'os-ws-detail', { 'aria-label': 'Agent', hidden: true });
  const mobileNav = el('div', 'os-ws-mobile-nav', { role: 'toolbar', 'aria-label': 'Project views' });
  const filesBtn = button('os-ws-files-btn', '', () => foldFiles(!panes.filesOff));
  filesBtn.append(createIconNode('sidebar', 'os-ws-files-icon'));
  tabBar.append(filesBtn, tablist, tabTools);
  main.append(tabBar, layer);

  /* The panes at the sides: drag their edge, or fold them away */
  const panes = savedPanes();
  const keepPanes = () => { try { localStorage.setItem(PANES_KEY, JSON.stringify(panes)); } catch { /* It lasts until the window closes. */ } };
  function sizePanes() {
    shell.style.setProperty('--files', `${panes.files}px`);
    shell.style.setProperty('--agent', `${panes.agent}px`);
    shell.classList.toggle('files-off', panes.filesOff);
    const label = panes.filesOff ? 'Show files' : 'Hide files';
    filesBtn.title = label;
    filesBtn.setAttribute('aria-label', label);
    filesBtn.setAttribute('aria-expanded', String(!panes.filesOff));
  }
  function foldFiles(off) {
    panes.filesOff = off;
    sizePanes();
    keepPanes();
    if (off && shell.contains(document.activeElement)) filesBtn.focus();
  }
  const divider = (id, side, label, pane, fold) => createDivider({
    side, label, fold,
    get: () => pane.getBoundingClientRect().width,
    set(width, done) { panes[id] = width; sizePanes(); if (done) keepPanes(); },
    limits() {
      const over = getComputedStyle(pane).position === 'absolute'; // In a small window the agent lies over the documents.
      const other = over ? 0 : id === 'files' ? (agentOpen && getComputedStyle(detail).position !== 'absolute' ? detail.offsetWidth : 0) : panes.filesOff ? 0 : sidebar.offsetWidth;
      return [NARROWEST[id], Math.max(NARROWEST[id], shell.clientWidth - other - (over ? 24 : ROOM))];
    },
    reset() { panes[id] = USUAL[id]; sizePanes(); keepPanes(); },
  });
  const filesEdge = divider('files', 'left', 'Width of the file list', sidebar, () => foldFiles(true));
  const agentEdge = divider('agent', 'right', 'Width of the agent', detail, () => showAgent(false));
  shell.append(sidebar, filesEdge, main, agentEdge, detail, mobileNav);
  sizePanes();
  root.replaceChildren(shell);

  const project = (id = workspaceId) => (id ? workspaces.get(id) : null);
  /** Change a project's saved tabs. One at a time, so two quick clicks cannot undo each other. */
  let edits = Promise.resolve();
  function edit(id, change) {
    const done = edits.then(async () => {
      const current = project(id);
      const patch = current && change(current);
      if (patch) await workspaces.update(id, patch);
    });
    edits = done.catch(() => {});
    return done;
  }
  const run = (work) => Promise.resolve().then(work).catch((error) => note(error?.message || String(error)));

  /* Frames are keyed by project and tab: migrated tabs can have the same id in two projects. */
  const keyOf = (id, tab) => `${id}\n${tab.id}`;
  const splitKey = (key) => key.split('\n');
  const host = createTabHost({
    layer,
    openApp: ctx.openTabApp,
    onDirty: () => renderTabs(),
    onPath(key, path) {
      const [id, tabId] = splitKey(key);
      void edit(id, ({ tabs }) => tabs.some((tab) => tab.id === tabId && tab.path !== path)
        && { tabs: tabs.map((tab) => (tab.id === tabId ? { ...tab, path } : tab)) });
    },
  });

  /* Sidebar */
  let tree = null;
  let treeFor = null;
  let treeTurn = 0;
  async function renderTree() {
    const current = project();
    if (!tree || !current) return;
    const turn = ++treeTurn;
    const build = async (dir, depth) => {
      const list = el('ul', 'os-ws-tree', { role: 'group' });
      const entries = await fs.list(dir).catch(() => null);
      if (!entries) return el('p', 'os-ws-empty', { text: 'This folder is not available. Reconnect it in Settings.' });
      if (!entries.length && !depth) list.append(el('li', 'os-ws-empty', { text: 'No files yet. Add files or drop them here.' }));
      for (const entry of entries) {
        const item = el('li', 'os-ws-tree-item');
        const folder = entry.type === 'folder';
        const open = folder && expanded.has(entry.path);
        const row = button('os-ws-tree-btn', entry.name || fileNameFromPath(entry.path), () => {
          if (!folder) {
            stage = 'document';
            return run(() => showDocument({ workspaceId, path: entry.path }));
          }
          if (!expanded.delete(entry.path)) expanded.add(entry.path);
          return renderTree();
        }, { 'data-path': entry.path, 'data-kind': folder ? 'folder' : 'file', 'aria-expanded': folder ? open : null });
        row.style.paddingLeft = `${0.6 + depth * 0.9}rem`;
        item.append(row);
        if (open) item.append(await build(entry.path, depth + 1));
        list.append(item);
      }
      return list;
    };
    const focused = document.activeElement?.closest?.('.os-ws-tree-btn')?.dataset.path;
    const lists = [];
    for (const dir of current.roots) {
      if (current.roots.length > 1) lists.push(el('p', 'os-ws-root', { text: dir }));
      lists.push(await build(dir, 0));
    }
    if (destroyed || turn !== treeTurn) return; // A newer one is on its way.
    if (renderInto(tree, ...lists) && focused) [...tree.querySelectorAll('.os-ws-tree-btn')].find((node) => node.dataset.path === focused)?.focus();
  }

  async function addFiles(files, folder) {
    const { imported, failed } = await importFiles(fs, files, folder);
    if (failed.length) note(`${failed[0].name}: ${failed[0].message}`);
    else note(`Added ${imported.length} ${imported.length === 1 ? 'file' : 'files'}.`);
  }

  function renderSidebar(current) {
    if (treeFor === current.id) {
      sidebar.querySelector('.os-ws-project-name').textContent = current.name;
      return;
    }
    treeFor = current.id;
    const folder = current.roots[0];
    const input = el('input', '', { type: 'file', multiple: true, hidden: true, 'aria-label': 'Add files to this project' });
    input.addEventListener('change', () => {
      const files = [...input.files];
      input.value = '';
      void run(() => addFiles(files, folder));
    });
    const actions = el('div', 'os-ws-side-actions');
    actions.append(
      button('os-btn os-btn-sm os-btn-secondary', 'Add files', () => input.click()),
      button('os-btn os-btn-sm os-btn-secondary', 'New document', () => run(async () => {
        const path = await ctx.createDocument(folder);
        if (path) await showDocument({ workspaceId: current.id, path });
      })),
      input,
    );
    tree = el('div', 'os-ws-files');
    sidebar.replaceChildren(
      button('os-ws-all', 'All projects', () => ctx.openProjects()),
      el('h2', 'os-ws-project-name', { text: current.name }), actions, tree,
    );
    void renderTree();
  }

  /** The folder under the pointer, for a drop on the sidebar. */
  const dropFolder = (event) => {
    const row = event.target.closest?.('.os-ws-tree-btn');
    if (!row) return project()?.roots[0];
    return row.dataset.kind === 'folder' ? row.dataset.path : parentPath(row.dataset.path);
  };
  sidebar.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    sidebar.classList.add('is-drop');
  });
  sidebar.addEventListener('dragleave', () => sidebar.classList.remove('is-drop'));
  sidebar.addEventListener('drop', (event) => {
    sidebar.classList.remove('is-drop');
    const files = [...(event.dataTransfer?.files ?? [])];
    const folder = dropFolder(event);
    if (!files.length || !folder) return;
    event.preventDefault();
    void run(() => addFiles(files, folder));
  });

  /* Tabs */
  function renderTabs() {
    const current = project();
    if (!current) return;
    const focused = document.activeElement?.closest?.('.os-ws-tab')?.dataset.tabId;
    const changed = renderInto(tablist, ...current.tabs.map((tab) => {
      const name = fileNameFromPath(tab.path);
      const selected = tab.id === current.activeTabId;
      const dirty = host.isDirty(keyOf(current.id, tab));
      const item = el('div', 'os-ws-tab-item', { 'data-selected': selected, role: 'presentation' });
      const select = button('os-ws-tab', name, () => run(() => selectTab(tab.id)), {
        role: 'tab', 'aria-selected': selected, tabindex: selected ? 0 : -1, 'data-tab-id': tab.id, title: tab.path,
        'aria-label': dirty ? `${name}, unsaved changes` : null,
      });
      if (dirty) select.prepend(el('span', 'os-ws-dirty', { text: '● ', 'aria-hidden': 'true' }));
      item.append(select, button('os-ws-tab-close', '×', () => run(() => closeTab(tab.id)), { 'aria-label': `Close ${name}` }));
      return item;
    }));
    if (changed && focused) [...tablist.querySelectorAll('.os-ws-tab')].find((node) => node.dataset.tabId === focused)?.focus();

    const split = Boolean(current.split?.secondaryId);
    renderInto(tabTools,
      button('os-btn os-btn-sm os-btn-secondary os-ws-split-btn', split ? 'Unsplit' : 'Split view', () => run(toggleSplit), {
        disabled: !split && current.tabs.length < 2,
      }),
      button('os-btn os-btn-sm os-btn-secondary os-ws-agent-btn', agentOpen ? 'Hide agent' : 'Agent', () => showAgent(!agentOpen)),
    );
  }

  tablist.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const tabs = [...tablist.querySelectorAll('.os-ws-tab')];
    const at = tabs.indexOf(document.activeElement);
    if (!step || at < 0) return;
    event.preventDefault();
    const next = tabs[(at + step + tabs.length) % tabs.length];
    next.focus();
    void run(() => selectTab(next.dataset.tabId));
  });

  const selectTab = (tabId) => edit(workspaceId, ({ split }) => ({
    activeTabId: tabId,
    split: split?.secondaryId && tabId !== split.secondaryId ? { ...split, primaryId: tabId } : split,
  }));

  const toggleSplit = () => edit(workspaceId, ({ split, tabs, activeTabId }) => {
    if (split?.secondaryId) return { split: null, activeTabId: split.primaryId };
    const other = tabs.find((tab) => tab.id !== activeTabId);
    return other && { split: { primaryId: activeTabId, secondaryId: other.id, ratio: 0.5 } };
  });

  async function closeTab(tabId) {
    const id = workspaceId;
    if (!await host.requestClose(keyOf(id, { id: tabId }))) return;
    await edit(id, (current) => {
      const tabs = current.tabs.filter((tab) => tab.id !== tabId);
      const sides = [current.split?.primaryId, current.split?.secondaryId];
      const left = tabs.find((tab) => sides.includes(tab.id)) ?? tabs.at(-1);
      return {
        tabs,
        split: sides.includes(tabId) ? null : current.split,
        activeTabId: current.activeTabId === tabId ? left?.id ?? null : current.activeTabId,
      };
    });
  }

  /** Show a file in a tab. Resolves once its app has the file. */
  async function showDocument({ workspaceId: id = workspaceId, path, appId, placement = 'tab', page, line, mode }) {
    if (!appId) return ctx.openDocument({ workspaceId: id, path, mode: 'readwrite', placement });
    if (!project(id)) throw new Error('That project is no longer here.');
    let tab;
    let wasOpen = false;
    await edit(id, (current) => {
      tab = current.tabs.find((item) => item.path === path && item.appId === appId);
      const view = page || line || mode === 'read' ? { page, line, mode } : tab?.view ?? null;
      wasOpen = Boolean(tab) && host.has(keyOf(id, tab));
      const known = Boolean(tab);
      tab = { ...(tab ?? { id: newTabId(), workspaceId: id, path, appId, placement, pinned: false }), view };
      const tabs = known ? current.tabs.map((item) => (item.id === tab.id ? tab : item)) : [...current.tabs, tab];
      const beside = current.tabs.find((item) => item.id === current.activeTabId && item.id !== tab.id)
        ?? current.tabs.find((item) => item.id !== tab.id);
      let { split } = current;
      if (placement === 'split' && beside) split = { primaryId: beside.id, secondaryId: tab.id, ratio: split?.ratio ?? 0.5 };
      else if (split?.secondaryId && split.secondaryId !== tab.id) split = { ...split, primaryId: tab.id };
      const recent = [{ path, appId }, ...current.recent.filter((item) => item.path !== path)].slice(0, RECENT_MAX);
      return { tabs, activeTabId: tab.id, split, recent };
    });
    workspaceId = id;
    stage = 'document';
    await refresh();
    // The app already has the file. Only a place in it is news, and sending it again must not drop edits.
    if (wasOpen && (page || line)) host.get(keyOf(id, tab))?.goTo?.({ page, line });
    return undefined;
  }

  /* Agent */
  function showAgent(on) {
    agentOpen = on;
    detail.hidden = !on;
    shell.classList.toggle('has-agent', on);
    if (on && !agentUnmount) agentUnmount = ctx.mountAgent?.(detail, workspaceId) ?? (() => {});
    renderTabs();
    renderMobileNav();
  }

  function renderMobileNav() {
    const view = (id, label) => button('os-ws-mobile-btn', label, () => {
      stage = id;
      showAgent(id === 'agent');
      shell.dataset.mobileStage = stage;
    }, { 'aria-pressed': stage === id });
    renderInto(mobileNav, view('folders', 'Files in project'), view('document', 'Document'), view('agent', 'Agent'));
    shell.dataset.mobileStage = stage;
  }

  /* What is on screen */
  function placeholderNode(tab, side) {
    const { kind, message } = tab.placeholder;
    const box = el('section', 'os-tab-frame os-ws-placeholder', { 'data-side': side, 'data-placeholder': kind });
    const actions = el('div', 'os-ws-side-actions');
    const fix = {
      'missing-app': ['Open App Library', () => ctx.showLibrary()],
      'detached-mount': ['Open Settings', () => ctx.openSettings?.('files')],
    }[kind] ?? ['Look in Files', () => ctx.showFiles(parentPath(tab.path))];
    actions.append(
      button('os-btn os-btn-primary', fix[0], fix[1]),
      button('os-btn os-btn-secondary', 'Try again', () => void refresh()),
      button('os-btn os-btn-secondary', 'Close tab', () => run(() => closeTab(tab.id))),
    );
    box.append(el('h3', '', { text: message }), actions);
    return box;
  }

  async function showTabs(current) {
    const split = isPhone() ? null : current.split; // A phone has room for the tab in use.
    const wanted = [split?.primaryId ?? current.activeTabId, split?.secondaryId].filter(Boolean);
    const checked = new Map();
    for (const path of new Set([...current.roots, ...current.tabs.filter((tab) => wanted.includes(tab.id)).map((tab) => tab.path)])) {
      checked.set(path, await ctx.inspectPath(path));
    }
    const plan = planTabRestore(current, { apps: ctx.getApps(), inspect: (path) => checked.get(path) ?? { exists: true, mounted: true } });
    for (const node of layer.querySelectorAll('.os-ws-placeholder, .os-ws-start')) node.remove();
    const shown = {};
    for (const [index, side] of ['primary', 'secondary'].entries()) {
      const tab = plan.tabs.find((item) => item.id === wanted[index]);
      if (!tab) continue;
      const key = keyOf(current.id, tab);
      if (!host.has(key)) {
        if (!tab.placeholder) {
          const record = await fs.stat(tab.path);
          const dir = current.roots.find((folder) => isWithinPath(tab.path, folder));
          const relPath = dir ? tab.path.slice(dir === '/' ? 1 : dir.length + 1) : undefined;
          host.open({ ...tab, id: key, workspaceId: current.id }, { ...record, relPath, workspaceId: current.id }, {
            writable: tab.view?.mode !== 'read', page: tab.view?.page, line: tab.view?.line,
          });
        } else layer.append(placeholderNode(tab, side));
      }
      shown[side] = key;
    }
    host.show({ ...shown, ratio: current.split?.ratio });
    layer.classList.toggle('is-split', Boolean(shown.primary && shown.secondary));
    if (!current.tabs.length) {
      const empty = el('div', 'os-ws-start');
      empty.append(el('p', '', { text: 'Choose a file to open it here.' }));
      layer.append(empty);
    }
  }

  function refresh() {
    queue = queue.then(async () => {
      if (destroyed) return;
      // Closed in another browser tab, or its project was removed.
      for (const key of host.ids()) {
        const [id, tabId] = splitKey(key);
        if (!project(id)?.tabs.some((tab) => tab.id === tabId) && !host.isDirty(key)) host.close(key);
      }
      const current = project();
      main.hidden = !current;
      if (!current) {
        treeFor = null;
        sidebar.replaceChildren(
          el('p', 'os-ws-empty', { text: 'No project is open.' }),
          button('os-btn os-btn-primary', 'Choose a project', () => ctx.openProjects()),
        );
        return;
      }
      renderSidebar(current);
      renderTabs();
      await showTabs(current);
      renderMobileNav();
    }).catch((error) => note(error?.message || String(error)));
    return queue;
  }

  const unsubscribeProjects = workspaces.subscribe(({ reason } = {}) => {
    if (reason !== 'shell') void refresh();
  });
  let treeTimer = null;
  const unsubscribeFiles = fs?.subscribe?.((event) => {
    if (event?.type === 'move' && event.fromPath) {
      for (const { id } of workspaces.list()) {
        void edit(id, (item) => {
          const tabs = applyKnownPathMove(item.tabs, event.fromPath, event.path);
          return tabs.some((tab, i) => tab.path !== item.tabs[i].path) && { tabs };
        });
      }
    }
    clearTimeout(treeTimer);
    treeTimer = setTimeout(() => void renderTree(), 60);
  });
  let wasPhone = isPhone();
  const onResize = () => {
    if (isPhone() === wasPhone) return;
    wasPhone = !wasPhone;
    void refresh();
  };
  window.addEventListener('resize', onResize);
  void refresh();

  return {
    show(id) {
      if (agentUnmount && id !== workspaceId) {
        agentUnmount();
        agentUnmount = null;
      }
      workspaceId = id;
      void refresh();
      if (agentOpen) showAgent(true);
    },
    showAgent: () => showAgent(true),
    showDocument,
    /** After a change made outside this view, in another browser tab for example: the list of files too. */
    refresh: () => { void renderTree(); return refresh(); },
    /** Put text in the project's document, the one on screen when there are several. False when none is open. */
    insertText(id, text) {
      const current = project(id);
      const notes = (current?.tabs ?? []).filter((tab) => tab.appId === 'notes' && host.has(keyOf(id, tab)));
      const shown = [current?.split?.primaryId, current?.split?.secondaryId, current?.activeTabId];
      const tab = notes.find((item) => shown.includes(item.id)) ?? notes.at(-1);
      if (!tab) return false;
      host.get(keyOf(id, tab)).insertText(text);
      return true;
    },
    /** The documents on the screen, the one in use first. */
    openPaths() {
      const current = project();
      const split = isPhone() ? null : current?.split;
      const ids = [...new Set([current?.activeTabId, split?.primaryId, split?.secondaryId].filter(Boolean))];
      return ids.map((id) => current.tabs.find((tab) => tab.id === id)?.path).filter(Boolean);
    },
    forEachFrame: host.forEach,
    /** Close every document, asking about unsaved work. The project keeps its tabs. */
    async closeAll() {
      for (const key of host.ids()) if (!await host.requestClose(key)) return false;
      return true;
    },
    /** Stop an app in every tab, asking about unsaved work. The tabs stay. False when the person keeps one open. */
    async closeApp(slug) {
      for (const key of host.ids()) if (host.get(key)?.slug === slug && !await host.requestClose(key)) return false;
      return true;
    },
    /** The app changed or is gone: its tabs start again with what is installed now. */
    refreshApp(slug) {
      for (const key of host.ids()) if (host.get(key)?.slug === slug) host.close(key);
      return refresh();
    },
    unmount() {
      destroyed = true;
      clearTimeout(treeTimer);
      window.removeEventListener('resize', onResize);
      unsubscribeProjects?.();
      unsubscribeFiles?.();
      agentUnmount?.();
      for (const key of host.ids()) host.close(key);
      shell.remove();
    },
  };
}
