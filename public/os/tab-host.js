/*
 * Runs real apps inside project tabs. openAppWindow() only needs something that acts like the window
 * manager, so a tab gets the same frame, sandbox and file rules as a window.
 *
 * A frame that moves in the page starts again and loses unsaved work, so each tab keeps one element for
 * its whole life. Showing, hiding and splitting only change attributes on it.
 */

/** A window manager for a single app that fills `element`. */
export function createSingleHost(element, { onPath = null, onExpand = null } = {}) {
  let spec = null;
  let handle = null;

  function close() {
    if (!spec) return false;
    const { onClose } = spec;
    spec = null;
    onClose?.(handle);
    element.replaceChildren();
    return true;
  }

  return {
    getWindow: () => null,
    setDocumentPath: (_id, path) => onPath?.(path),
    open(next) {
      spec = next;
      const titlebar = document.createElement('header');
      titlebar.className = 'os-tab-tools';
      const toolSlot = document.createElement('div');
      toolSlot.className = 'os-win-tools';
      titlebar.append(toolSlot);
      const body = document.createElement('div');
      body.className = 'os-tab-body';
      body.append(next.content);
      element.replaceChildren(titlebar, body);
      let expanded = false;
      const expand = (on) => {
        expanded = on;
        onExpand?.(on);
        next.onMaximize?.(on, handle);
      };
      handle = {
        id: next.id,
        slug: next.slug,
        title: next.title,
        element,
        titlebar,
        body,
        toolSlot,
        focus: () => next.content.focus(),
        maximize: () => expand(true),
        unmaximize: () => expand(false),
        getSnap: () => (expanded ? 'maximize' : null),
        setDocumentPath: (path) => onPath?.(path),
        isMinimized: () => false,
        close,
        requestClose: async () => ((await next.beforeClose?.(handle)) === false ? false : close()),
      };
      return handle;
    },
  };
}

/**
 * `openApp(appId, host, tab)` opens an app through `host` and returns its handle.
 * `layer` is the element that holds every tab, for every project.
 */
export function createTabHost({ layer, openApp, onPath = null, onDirty = null }) {
  const tabs = new Map();

  function show({ primary = null, secondary = null, ratio = 0.5 } = {}) {
    layer.classList.toggle('is-split', Boolean(primary && secondary));
    layer.style.setProperty('--split', `${ratio * 100}%`);
    for (const [id, entry] of tabs) {
      const side = id === primary ? 'primary' : id === secondary ? 'secondary' : null;
      entry.element.hidden = !side;
      if (side) entry.element.dataset.side = side;
      else delete entry.element.dataset.side;
    }
  }

  return {
    show,
    has: (id) => tabs.has(id),
    get: (id) => tabs.get(id)?.handle ?? null,
    ids: () => [...tabs.keys()],
    isDirty: (id) => Boolean(tabs.get(id)?.dirty),
    /** Open `record` in the tab, or hand it to the app already there. */
    open(tab, record, { writable = true, ...at } = {}) {
      let entry = tabs.get(tab.id);
      if (!entry) {
        const element = document.createElement('section');
        element.className = 'os-tab-frame';
        element.hidden = true;
        element.setAttribute('aria-label', record.name);
        layer.append(element);
        entry = { element, dirty: false, handle: null };
        tabs.set(tab.id, entry);
        const host = createSingleHost(element, {
          onPath: (path) => onPath?.(tab.id, path),
          onExpand: (on) => layer.classList.toggle('is-expanded', on),
        });
        entry.handle = openApp(tab.appId, host, {
          ...tab,
          onDirty(dirty) {
            entry.dirty = Boolean(dirty);
            onDirty?.(tab.id, entry.dirty);
          },
        });
        if (!entry.handle) {
          element.remove();
          tabs.delete(tab.id);
          return null;
        }
      }
      entry.handle.openFile(record, { writable, ...at });
      return entry.handle;
    },
    close(id) {
      const entry = tabs.get(id);
      if (!entry) return false;
      tabs.delete(id);
      entry.handle?.close();
      entry.element.remove();
      return true;
    },
    /** Close after the app agrees. Resolves to false when the person keeps it open. */
    async requestClose(id) {
      const entry = tabs.get(id);
      if (!entry) return true;
      if ((await entry.handle.requestClose()) === false) return false;
      tabs.delete(id);
      entry.element.remove();
      return true;
    },
    forEach: (fn) => { for (const [id, { handle }] of tabs) fn(handle, id); },
  };
}
