/*
 * Project workspace: folder sidebar, document tabs, split view, and a detail
 * pane for previews or the agent. Small screens use full-width stages and an
 * agent drawer. Never stores iframe handles.
 */
import {
  closeTabCopy,
  fileNameFromPath,
  planTabRestore,
  restoreTabSession,
  shouldConfirmCloseTab,
} from './workspace-session.js';
import { openDocument as fixtureOpenDocument } from './w01-document-opener.js';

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

function isPhone() {
  return typeof document !== 'undefined' && document.documentElement.dataset.layout === 'phone';
}

export function mountWorkspaceView(root, ctx = {}) {
  const workspaces = ctx.workspaces;
  const fs = ctx.fs;
  const navigate = ctx.navigate;
  const openDocument = ctx.openDocument || fixtureOpenDocument;
  const confirmClose = typeof ctx.confirmClose === 'function'
    ? ctx.confirmClose
    : (message) => (typeof window !== 'undefined' ? window.confirm(message) : true);
  const inspectPath = typeof ctx.inspectPath === 'function'
    ? ctx.inspectPath
    : async (path) => {
      if (!fs?.stat) return { exists: true, mounted: true };
      const record = await fs.stat(path).catch(() => null);
      return { exists: Boolean(record), mounted: true };
    };
  const apps = ctx.apps || [];

  let workspaceId = ctx.workspaceId || ctx.params?.workspaceId || workspaces?.getActive?.()?.id;
  let sessions = new Map();
  const dirty = new Set();
  let mobileStage = 'document';
  let unsub = null;
  let destroyed = false;

  const shell = el('section', 'os-workspace', { 'aria-label': 'Project workspace' });
  const sidebar = el('aside', 'os-ws-sidebar', { 'aria-label': 'Project folders' });
  const main = el('div', 'os-ws-main');
  const tablist = el('div', 'os-ws-tabs', { role: 'tablist', 'aria-label': 'Open documents' });
  const stages = el('div', 'os-ws-stages');
  const primary = el('section', 'os-ws-stage', { 'data-ws-stage': 'primary', tabindex: '0' });
  const secondary = el('section', 'os-ws-stage', { 'data-ws-stage': 'secondary', hidden: true, tabindex: '0' });
  const detail = el('aside', 'os-ws-detail', { 'aria-label': 'Detail' });
  const mobileNav = el('div', 'os-ws-mobile-nav', { role: 'toolbar', 'aria-label': 'Project views' });
  const agentDrawer = el('div', 'os-ws-agent-drawer', { hidden: true, 'aria-label': 'Agent' });
  stages.append(primary, secondary);
  main.append(tablist, stages);
  shell.append(sidebar, main, detail, agentDrawer, mobileNav);
  root.replaceChildren(shell);

  function project() {
    return workspaceId ? workspaces.get(workspaceId) : workspaces.getActive();
  }

  function persist(patch) {
    const current = project();
    if (!current) return Promise.resolve();
    return workspaces.update(current.id, patch);
  }

  function markDirty(tabId, value = true) {
    if (value) dirty.add(tabId);
    else dirty.delete(tabId);
  }

  function placeholderNode(placeholder) {
    const box = el('div', 'os-ws-placeholder');
    const title = el('h3', 'os-ws-placeholder-title');
    title.textContent = placeholder?.message || 'This document cannot be opened.';
    const action = el('button', 'os-btn os-btn-primary', { type: 'button' });
    const kind = placeholder?.kind;
    action.textContent =
      kind === 'missing-app'
        ? 'Open Apps'
        : kind === 'detached-mount'
          ? 'Open Settings'
          : 'Show in Files';
    action.addEventListener('click', () => {
      if (kind === 'missing-app') navigate('library');
      else if (kind === 'detached-mount') navigate('desktop');
      else navigate('files', { path: placeholder?.path });
    });
    box.append(title, action);
    return box;
  }

  function renderStage(host, tab, session) {
    host.replaceChildren();
    host.setAttribute('aria-label', tab ? fileNameFromPath(tab.path) : 'Empty');
    if (!tab) {
      host.append(el('p', 'os-ws-empty', { text: 'Open a file from the sidebar.' }));
      return;
    }
    if (tab.placeholder) {
      host.append(placeholderNode(tab.placeholder));
      return;
    }
    const frame = el('div', 'os-ws-doc');
    const heading = el('h3', 'os-ws-doc-title');
    heading.textContent = fileNameFromPath(tab.path);
    const meta = el('p', 'os-ws-doc-meta');
    meta.textContent = session
      ? `${tab.appId} · revision ${session.revision} · ${session.sessionId}`
      : tab.path;
    const hint = el('p', 'os-ws-doc-meta');
    hint.textContent = tab.path;
    const dirtyBtn = el('button', 'os-btn os-btn-secondary', { type: 'button' });
    dirtyBtn.textContent = dirty.has(tab.id) ? 'Mark saved' : 'Mark unsaved';
    dirtyBtn.addEventListener('click', () => {
      markDirty(tab.id, !dirty.has(tab.id));
      void refresh();
    });
    frame.append(heading, meta, hint, dirtyBtn);
    host.append(frame);
  }

  async function loadTree(dir, depth = 0) {
    const list = el('ul', 'os-ws-tree', { role: depth ? 'group' : 'tree' });
    const entries = await fs.list(dir).catch(() => []);
    for (const entry of entries) {
      const item = el('li', 'os-ws-tree-item', { role: 'treeitem' });
      const btn = el('button', 'os-ws-tree-btn', { type: 'button' });
      btn.style.paddingLeft = `${0.75 + depth * 0.75}rem`;
      btn.textContent = entry.name || fileNameFromPath(entry.path);
      if (entry.type === 'folder') {
        btn.setAttribute('aria-expanded', 'false');
        let child = null;
        btn.addEventListener('click', async () => {
          if (child) {
            child.remove();
            child = null;
            btn.setAttribute('aria-expanded', 'false');
            return;
          }
          child = await loadTree(entry.path, depth + 1);
          item.append(child);
          btn.setAttribute('aria-expanded', 'true');
        });
      } else {
        btn.addEventListener('click', () => void openPath(entry.path));
      }
      item.append(btn);
      list.append(item);
    }
    return list;
  }

  async function renderSidebar(current) {
    sidebar.replaceChildren();
    const head = el('header', 'os-ws-side-head');
    const back = el('button', 'os-btn os-btn-secondary os-ws-back', {
      type: 'button',
      'aria-label': 'Back to Home',
    });
    back.textContent = 'Home';
    back.addEventListener('click', () => navigate('home'));
    const name = el('h2', 'os-ws-project-name');
    name.textContent = current?.name || 'Project';
    head.append(back, name);
    sidebar.append(head);
    if (!current?.roots?.length) {
      sidebar.append(el('p', 'os-ws-empty', { text: 'This project has no folder.' }));
      return;
    }
    for (const root of current.roots) {
      const label = el('p', 'os-ws-root');
      label.textContent = root;
      sidebar.append(label, await loadTree(root));
    }
  }

  function renderMobileNav(current) {
    mobileNav.replaceChildren();
    const mk = (id, label) => {
      const btn = el('button', 'os-ws-mobile-btn', { type: 'button', 'aria-pressed': String(mobileStage === id) });
      btn.textContent = label;
      btn.addEventListener('click', () => {
        mobileStage = id;
        shell.dataset.mobileStage = id;
        if (id === 'agent') {
          agentDrawer.hidden = false;
          current && persist({ detailPane: 'agent' });
        } else {
          agentDrawer.hidden = true;
        }
        renderMobileNav(current);
      });
      return btn;
    };
    mobileNav.append(mk('folders', 'Folders'), mk('document', 'Document'), mk('agent', 'Agent'));
  }

  function renderDetail(current, plan) {
    detail.replaceChildren();
    const tools = el('div', 'os-ws-detail-tools', { role: 'group', 'aria-label': 'Detail pane' });
    const previewBtn = el('button', 'os-btn os-btn-secondary', { type: 'button' });
    previewBtn.textContent = 'Preview';
    previewBtn.addEventListener('click', () => void persist({ detailPane: 'preview' }));
    const agentBtn = el('button', 'os-btn os-btn-secondary', { type: 'button' });
    agentBtn.textContent = 'Agent';
    agentBtn.addEventListener('click', () => {
      if (isPhone()) {
        mobileStage = 'agent';
        agentDrawer.hidden = false;
        shell.dataset.mobileStage = 'agent';
      }
      void persist({ detailPane: 'agent' });
      navigate('agent', { workspaceId: current.id });
    });
    tools.append(previewBtn, agentBtn);
    const body = el('div', 'os-ws-detail-body');
    const pane = current.detailPane || plan.detailPane;
    if (pane === 'agent') {
      body.append(el('p', 'os-ws-empty', { text: 'Agent runs for this project appear here. The Agent lane supplies the live panel.' }));
    } else {
      const active = plan.tabs.find((tab) => tab.id === current.activeTabId) || plan.tabs[0];
      body.append(el('p', 'os-ws-empty', { text: active ? `Preview of ${fileNameFromPath(active.path)}` : 'Select a document to preview.' }));
    }
    detail.append(tools, body);
    agentDrawer.replaceChildren(body.cloneNode(true));
  }

  function renderTabs(current, plan) {
    tablist.replaceChildren();
    for (const tab of plan.tabs) {
      const btn = el('button', 'os-ws-tab', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(tab.id === current.activeTabId),
        'data-tab-id': tab.id,
      });
      const label = el('span', 'os-ws-tab-label');
      label.textContent = fileNameFromPath(tab.path);
      if (dirty.has(tab.id)) {
        const mark = el('span', 'os-ws-dirty', { 'aria-label': 'Unsaved changes' });
        mark.textContent = '●';
        btn.append(mark);
      }
      btn.append(label);
      const close = el('button', 'os-ws-tab-close', {
        type: 'button',
        'aria-label': `Close ${fileNameFromPath(tab.path)}`,
      });
      close.textContent = '×';
      close.addEventListener('click', (event) => {
        event.stopPropagation();
        void closeTab(tab);
      });
      btn.append(close);
      btn.addEventListener('click', () => void persist({ activeTabId: tab.id }));
      tablist.append(btn);
    }
    const splitBtn = el('button', 'os-btn os-btn-secondary os-ws-split-btn', {
      type: 'button',
      'aria-label': 'Split view',
    });
    splitBtn.textContent = current.split?.secondaryId ? 'Unsplit' : 'Split';
    splitBtn.addEventListener('click', () => {
      const tabs = current.tabs || [];
      if (current.split?.secondaryId) {
        void persist({ split: null, tabs: tabs.map((tab) => (tab.placement === 'split' ? { ...tab, placement: 'tab' } : tab)) });
        return;
      }
      const other = tabs.find((tab) => tab.id !== current.activeTabId);
      if (!other || !current.activeTabId) return;
      void persist({
        split: { primaryId: current.activeTabId, secondaryId: other.id, ratio: 0.5 },
        tabs: tabs.map((tab) => (tab.id === other.id ? { ...tab, placement: 'split' } : tab)),
      });
    });
    tablist.append(splitBtn);
  }

  async function closeTab(tab) {
    if (shouldConfirmCloseTab(tab, dirty.has(tab.id))) {
      const ok = await confirmClose(closeTabCopy(tab));
      if (!ok) return;
    }
    dirty.delete(tab.id);
    const current = project();
    const tabs = (current.tabs || []).filter((item) => item.id !== tab.id);
    const split = current.split?.secondaryId === tab.id || current.split?.primaryId === tab.id
      ? null
      : current.split;
    await persist({
      tabs,
      split,
      activeTabId: current.activeTabId === tab.id ? (tabs[0]?.id || null) : current.activeTabId,
    });
  }

  async function openPath(path, appId) {
    const current = project();
    if (!current) return;
    const existing = (current.tabs || []).find((tab) => tab.path === path);
    if (existing) {
      await persist({ activeTabId: existing.id });
      return;
    }
    const session = await openDocument({
      workspaceId: current.id,
      path,
      appId,
      mode: 'readwrite',
      placement: 'tab',
    });
    const tab = {
      id: `tab_${Date.now().toString(36)}`,
      workspaceId: current.id,
      path,
      appId: session.appId,
      placement: 'tab',
      pinned: false,
      view: null,
    };
    const recent = [{ path, appId: session.appId }, ...(current.recent || [])].slice(0, 20);
    await persist({ tabs: [...(current.tabs || []), tab], activeTabId: tab.id, recent });
  }

  async function restoreSessions(current) {
    const inspect = (path) => inspectPath(path);
    const resolvedInspect = async (path) => inspectPath(path);
    const syncInspect = (path) => {
      const cached = sessions.get(`inspect:${path}`);
      return cached || { exists: true, mounted: true };
    };
    for (const tab of current.tabs || []) {
      sessions.set(`inspect:${tab.path}`, await resolvedInspect(tab.path));
    }
    for (const root of current.roots || []) {
      sessions.set(`inspect:${root}`, await resolvedInspect(root));
    }
    const restored = await restoreTabSession(current, {
      apps,
      inspect: (path) => sessions.get(`inspect:${path}`) || syncInspect(path),
      openDocument,
    });
    const next = new Map();
    for (const item of restored.opened) {
      next.set(item.id, item);
    }
    sessions = next;
    return restored;
  }

  async function refresh() {
    if (destroyed) return;
    const current = project();
    shell.classList.toggle('is-phone', isPhone());
    shell.dataset.mobileStage = mobileStage;
    if (!current) {
      sidebar.replaceChildren();
      tablist.replaceChildren();
      primary.replaceChildren(el('p', 'os-ws-empty', { text: 'Select a project from Home.' }));
      return;
    }
    workspaceId = current.id;
    const restored = await restoreSessions(current);
    const plan = planTabRestore(current, {
      apps,
      inspect: (path) => sessions.get(`inspect:${path}`) || { exists: true, mounted: true },
    });
    await renderSidebar(current);
    renderTabs(current, plan);
    const primaryTab = plan.tabs.find((tab) => tab.id === (current.split?.primaryId || current.activeTabId)) || plan.tabs[0];
    const secondaryTab = current.split?.secondaryId
      ? plan.tabs.find((tab) => tab.id === current.split.secondaryId)
      : null;
    secondary.hidden = !secondaryTab;
    stages.classList.toggle('is-split', Boolean(secondaryTab));
    renderStage(primary, primaryTab, sessions.get(primaryTab?.id)?.session);
    if (secondaryTab) renderStage(secondary, secondaryTab, sessions.get(secondaryTab.id)?.session);
    renderDetail(current, plan);
    renderMobileNav(current);
    void restored;
  }

  unsub = workspaces?.subscribe ? workspaces.subscribe(() => { void refresh(); }) : null;
  void refresh();

  return {
    destroy() {
      destroyed = true;
      if (typeof unsub === 'function') unsub();
      shell.remove();
    },
    openPath,
    markDirty,
    refresh,
  };
}

export function mountProjectPane(root, ctx) {
  const view = mountWorkspaceView(root, ctx);
  return () => view.destroy();
}
