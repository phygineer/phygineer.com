/*
 * Shell navigation for Phygineer Web OS.
 * Home is the default pane. Project, Files, Library, Agent, Jobs, and Desktop
 * register as panes. Pure registry until attach(); no DOM or IndexedDB at import.
 */

export const SHELL_PANE_IDS = Object.freeze([
  'home',
  'project',
  'files',
  'library',
  'agent',
  'jobs',
  'desktop',
]);

export const DEFAULT_SHELL_PANE = 'home';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

export function isShellPaneId(id) {
  return SHELL_PANE_IDS.includes(id);
}

/**
 * A pane with `keep: true` is mounted once and hidden while another pane shows, so documents and agent
 * runs inside it go on. Its mount() may return { show(ctx), unmount } to hear about later visits.
 *
 * Create a pane registry. `registerPane({id,title,icon,mount})` mounts into a
 * host element. `mount` receives (el, ctx) and must return an unmount function.
 * `ctx` includes active workspaceId, openDocument, and navigate.
 */
export function createShellNav() {
  const panes = new Map();
  const listeners = new Set();
  let currentId = DEFAULT_SHELL_PANE;
  let currentParams = {};
  let quietly = false;
  let host = null;
  let ctx = {};
  let paneRoot = null;
  let activeUnmount = null;
  const kept = new Map(); // pane id -> { element, view }

  function emit() {
    const snapshot = {
      paneId: currentId,
      params: { ...currentParams },
      quiet: quietly,
      panes: listPanes(),
    };
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch {
        /* ignore subscriber errors */
      }
    }
  }

  function listPanes() {
    return SHELL_PANE_IDS.filter((id) => panes.has(id)).map((id) => {
      const pane = panes.get(id);
      return { id: pane.id, title: pane.title, icon: pane.icon };
    });
  }

  function setContext(next) {
    ctx = next && typeof next === 'object' ? { ...ctx, ...next } : ctx;
  }

  function render() {
    if (!host) {
      emit();
      return;
    }
    const pane = panes.get(currentId);
    if (typeof activeUnmount === 'function') {
      try {
        activeUnmount();
      } catch {
        /* previous pane failed to unmount */
      }
      activeUnmount = null;
    }
    for (const entry of kept.values()) entry.element.hidden = true;
    if (!paneRoot) {
      paneRoot = document.createElement('div');
      paneRoot.className = 'os-shell-pane';
      host.append(paneRoot);
    }
    paneRoot.replaceChildren();
    paneRoot.hidden = Boolean(pane?.keep);
    host.hidden = currentId === 'desktop';
    host.setAttribute('data-shell-pane', currentId);
    host.setAttribute('aria-label', pane?.title || 'Shell');
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    if (root) {
      root.dataset.shellPane = currentId;
    }
    if (!pane || typeof pane.mount !== 'function') {
      emit();
      return;
    }
    const mountCtx = {
      ...ctx,
      workspaceId: currentParams.workspaceId || ctx.workspaceId || null,
      params: { ...currentParams },
      navigate,
      openDocument: ctx.openDocument,
    };
    if (pane.keep) {
      const entry = kept.get(currentId);
      if (entry) {
        entry.element.hidden = false;
        entry.view?.show?.(mountCtx);
      } else {
        const element = document.createElement('div');
        element.className = 'os-shell-pane';
        element.dataset.pane = currentId;
        host.append(element);
        const view = pane.mount(element, mountCtx);
        kept.set(currentId, { element, view: typeof view === 'function' ? { unmount: view } : view });
      }
    } else {
      const unmount = pane.mount(paneRoot, mountCtx);
      activeUnmount = typeof unmount === 'function' ? unmount : null;
    }
    emit();
  }

  function registerPane(spec = {}) {
    const id = typeof spec.id === 'string' ? spec.id.trim() : '';
    if (!isShellPaneId(id)) {
      throw new TypeError(`Unknown shell pane: ${String(spec.id)}`);
    }
    if (typeof spec.mount !== 'function') {
      throw new TypeError('registerPane() requires mount(el, ctx)');
    }
    const title = typeof spec.title === 'string' && spec.title.trim() ? spec.title.trim() : id;
    const icon = typeof spec.icon === 'string' && isSafeKey(spec.icon) ? spec.icon : 'app';
    panes.set(id, { id, title, icon, mount: spec.mount, keep: Boolean(spec.keep) });
    if (host && currentId === id) render();
    else emit();
    return () => {
      if (panes.get(id)?.mount === spec.mount) panes.delete(id);
    };
  }

  /** `quiet` shows a pane without making it the one to start in next time. */
  function navigate(paneId, params = {}, { quiet = false } = {}) {
    const id = typeof paneId === 'string' ? paneId.trim() : '';
    if (!isShellPaneId(id)) {
      throw new TypeError(`Unknown shell pane: ${String(paneId)}`);
    }
    currentId = id;
    currentParams = params && typeof params === 'object' ? { ...params } : {};
    if (currentParams.workspaceId && ctx) {
      ctx = { ...ctx, workspaceId: currentParams.workspaceId };
    }
    quietly = quiet;
    render();
    return { paneId: currentId, params: { ...currentParams } };
  }

  function attach(element, context = {}) {
    host = element || null;
    ctx = context && typeof context === 'object' ? { ...context } : {};
    if (host) {
      host.classList.add('os-shell');
      host.setAttribute('role', 'region');
    }
    render();
    return () => {
      if (typeof activeUnmount === 'function') {
        try {
          activeUnmount();
        } catch {
          /* ignore */
        }
      }
      activeUnmount = null;
      for (const { element, view } of kept.values()) {
        view?.unmount?.();
        element.remove();
      }
      kept.clear();
      paneRoot = null;
      host = null;
    };
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe() expects a listener function');
    }
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    registerPane,
    navigate,
    attach,
    setContext,
    subscribe,
    listPanes,
    getPane: () => currentId,
    getParams: () => ({ ...currentParams }),
  };
}
