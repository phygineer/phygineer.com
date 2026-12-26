/*
 * Phygineer lab kit behaviour. Load with <script src="/kit/phy.js" defer></script>.
 *
 * - Range inputs get a filled track (--fill).
 * - [data-phy-fullscreen] buttons toggle full screen. Inside the experiment page they ask the
 *   page (postMessage), which hides its own header and, where the browser allows, goes truly
 *   full screen; opened on its own, the sim uses the Fullscreen API directly.
 * - [data-phy-tabs] groups: buttons with aria-controls show one panel at a time.
 * - window.Phy.fitSquare(el, box): keep el the largest square that fits in box.
 * - window.Phy.store: get(key) → Promise<string|null>, set(key, value). Sandboxed sims have no
 *   storage of their own, so inside the experiment page the page keeps small values for them.
 * - window.Phy.onPause(fn) / onResume(fn) / isPaused(): optional hooks called when the Web OS
 *   pauses or resumes an unfocused window. Apps that ignore them keep running.
 * - window.Phy.fs: read(path), write(path, content, opts), list(path), mkdir(path), move(path, to),
 *   delete(path). Write accepts expectedRev. Inside the Web OS each app sees only its own folder
 *   unless the user opens a file into it.
 * - window.Phy.folder: request() asks the host to grant one project folder, then list/read/write
 *   (with expectedRev), create, rename and delete stay inside that folder. The host enforces scope.
 * - window.Phy.openDocument({workspaceId,path,appId,line,mode,placement}): Worker 2's opener.
 * - window.Phy.onOpenFile(fn): optional hook called when the user opens a file from Files into the app.
 * - window.Phy.documents: host-issued handles. open() and saveAs() go through a host chooser;
 *   save(handle, data) writes the authorized file; raw paths grant nothing. onOpen(fn) receives
 *   { handle, name, mime, size, rev, mode }. setDirty(boolean) tells the desktop about unsaved work.
 * - window.Phy.commands.register(id, fn): answer a command from the app's package manifest.
 *   fn(params, { document, documents, effect, workspaceId }) returns the result, or for a command with
 *   effect "write" { changes: [{ path, content }], summary }, which the person reviews first.
 * - window.Phy.notify(title, { body }): leave a message in the desktop's notifications.
 */
(function () {
  const embedded = window.parent !== window;

  function paintRange(input) {
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const pct = max > min ? ((Number(input.value) - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--fill', `${pct}%`);
  }

  function initRanges(root) {
    for (const input of root.querySelectorAll('input[type="range"]')) paintRange(input);
  }

  document.addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'range') paintRange(event.target);
  });

  /* Full screen ------------------------------------------------------------------------- */
  let fullscreen = false;
  const listeners = new Set();
  // The page itself (<html>) also carries data-phy-fullscreen while full screen is on, so
  // buttons are matched with :not(html); otherwise every tap would count as the button.
  const FS_BUTTON = '[data-phy-fullscreen]:not(html)';

  function setState(on) {
    fullscreen = Boolean(on);
    document.documentElement.toggleAttribute('data-phy-fullscreen', fullscreen);
    for (const btn of document.querySelectorAll(FS_BUTTON)) {
      btn.setAttribute('aria-pressed', String(fullscreen));
      btn.setAttribute('aria-label', fullscreen ? 'Exit full screen' : 'Full screen');
      btn.title = fullscreen ? 'Exit full screen' : 'Full screen';
    }
    for (const fn of listeners) fn(fullscreen);
  }

  async function toggleFullscreen() {
    if (embedded) {
      window.parent.postMessage({ phy: 'fullscreen', on: !fullscreen }, '*');
      return;
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      /* not allowed here */
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source === window.parent && event.data && event.data.phy === 'fullscreen-state') setState(event.data.on);
  });
  document.addEventListener('fullscreenchange', () => {
    if (!embedded) setState(Boolean(document.fullscreenElement));
  });

  document.addEventListener('click', (event) => {
    const btn = event.target.closest(FS_BUTTON);
    if (btn) toggleFullscreen();
  });

  const ICON_EXPAND =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  const ICON_SHRINK =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';

  function paintFullscreenIcons(on) {
    for (const btn of document.querySelectorAll(FS_BUTTON + '[data-phy-icon]')) {
      btn.innerHTML = on ? ICON_SHRINK : ICON_EXPAND;
    }
  }
  listeners.add(paintFullscreenIcons);

  /* Tabs -------------------------------------------------------------------------------- */
  function initTabs(root) {
    for (const group of root.querySelectorAll('[data-phy-tabs]')) {
      const tabs = [...group.querySelectorAll('button[aria-controls]')];
      const select = (tab) => {
        for (const t of tabs) {
          const on = t === tab;
          t.setAttribute('aria-selected', String(on));
          const panel = document.getElementById(t.getAttribute('aria-controls'));
          if (panel) panel.hidden = !on;
        }
        group.dispatchEvent(new CustomEvent('phy-tab', { detail: tab.getAttribute('aria-controls') }));
      };
      group.setAttribute('role', 'tablist');
      for (const t of tabs) {
        t.setAttribute('role', 'tab');
        t.type = 'button';
        t.addEventListener('click', () => select(t));
      }
      select(tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0]);
    }
  }

  /* Square fitting ---------------------------------------------------------------------- */
  function fitSquare(el, box = el.parentElement, onFit) {
    const fit = () => {
      const cs = getComputedStyle(box);
      const w = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const size = Math.max(80, Math.floor(Math.min(w, h)));
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      if (onFit) onFit(size);
    };
    new ResizeObserver(fit).observe(box);
    fit();
    return fit;
  }

  /* Storage ----------------------------------------------------------------------------- */
  const pendingGets = new Map();
  let getSeq = 0;
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || !event.data || event.data.phy !== 'store-value') return;
    const resolve = pendingGets.get(event.data.id);
    if (!resolve) return;
    pendingGets.delete(event.data.id);
    resolve(typeof event.data.value === 'string' ? event.data.value : null);
  });
  function localStore() {
    try {
      return window.localStorage;
    } catch {
      return null; // sandboxed without same-origin
    }
  }
  const store = {
    get(key) {
      if (!embedded) {
        const ls = localStore();
        return Promise.resolve(ls ? ls.getItem('phy-sim:' + location.pathname + ':' + key) : null);
      }
      return new Promise((resolve) => {
        const id = ++getSeq;
        pendingGets.set(id, resolve);
        window.parent.postMessage({ phy: 'store-get', id, key }, '*');
        // An older page, or one that is not the experiment page, never answers.
        setTimeout(() => {
          if (pendingGets.delete(id)) resolve(null);
        }, 1500);
      });
    },
    set(key, value) {
      if (!embedded) {
        const ls = localStore();
        try {
          if (ls) ls.setItem('phy-sim:' + location.pathname + ':' + key, String(value));
        } catch {
          /* full or blocked */
        }
        return;
      }
      window.parent.postMessage({ phy: 'store-set', key, value: String(value) }, '*');
    },
  };

  /* File system ------------------------------------------------------------------------- */
  const pendingFs = new Map();
  let fsSeq = 0;
  let documentDirty = false;
  const openFileListeners = new Set();
  const openDocumentListeners = new Set();
  const goToListeners = new Set();
  const insertTextListeners = new Set();
  // The desktop answers as soon as this file runs, before the app's own scripts have added a listener.
  const loaded = new Promise((resolve) => {
    if (typeof document === 'undefined' || document.readyState === 'complete') resolve();
    else window.addEventListener('load', () => resolve(), { once: true });
  });
  const early = [];
  const tell = (listeners, value) => {
    if (!listeners.size) return early.push([listeners, value]);
    for (const fn of listeners) {
      try {
        fn(value);
      } catch {
        /* A listener error should not break other hooks or the app itself. */
      }
    }
  };
  const listen = (listeners, fn) => {
    listeners.add(fn);
    for (let i = 0; i < early.length; ) {
      if (early[i][0] !== listeners) i += 1;
      else {
        const [[, value]] = early.splice(i, 1);
        queueMicrotask(() => tell(listeners, value));
      }
    }
    return () => listeners.delete(fn);
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || !event.data || typeof event.data !== 'object') return;
    if (event.data.phy === 'fs.result') {
      const pending = pendingFs.get(event.data.id);
      if (!pending) return;
      pendingFs.delete(event.data.id);
      clearTimeout(pending.timer);
      if (event.data.ok) {
        pending.resolve(event.data.data);
      } else {
        const errInfo = event.data.error || {};
        const err = new Error(errInfo.message || 'File system error');
        if (errInfo.code) err.code = errInfo.code;
        if (errInfo.current) err.current = errInfo.current;
        if (errInfo.path) err.path = errInfo.path;
        if (errInfo.expected !== undefined) err.expected = errInfo.expected;
        if (errInfo.actual !== undefined) err.actual = errInfo.actual;
        pending.reject(err);
      }
      return;
    }
    if (event.data.phy === 'insert-text') tell(insertTextListeners, String(event.data.text ?? ''));
    if (event.data.phy === 'document-goto') tell(goToListeners, { page: event.data.page, line: event.data.line });
    if (event.data.phy === 'file-open' && event.data.file) {
      const { file } = event.data;
      const deliver = () => {
        for (const fn of openFileListeners) {
          try {
            fn(file);
          } catch {
            /* A listener error should not break other hooks or the app itself. */
          }
        }
      };
      // The same file also comes as a document. An app that takes documents must not open it twice.
      if (file.hasDocument) documents.takesOpens().then((takes) => takes || deliver());
      else deliver();
    }
    if (event.data.phy === 'document-open' && event.data.document) tell(openDocumentListeners, event.data.document);
  });

  function sendFsRequest(type, payload, timeoutMs = 5000) {
    if (!embedded) {
      return Promise.reject(new Error('File system is only available inside Phygineer Web OS'));
    }
    return new Promise((resolve, reject) => {
      const id = ++fsSeq;
      const timer = setTimeout(() => {
        if (pendingFs.delete(id)) {
          reject(new Error('File system request timed out'));
        }
      }, timeoutMs);
      pendingFs.set(id, { resolve, reject, timer });
      window.parent.postMessage({ ...payload, phy: type, id }, '*');
    });
  }

  const documents = {
    open() {
      return sendFsRequest('documents.open', {}, 120000);
    },
    read(handle) {
      return sendFsRequest('documents.read', { handle });
    },
    save(handle, data, options = {}) {
      const payload = { handle, data };
      if (options && options.expectedRev !== undefined) payload.expectedRev = options.expectedRev;
      else if (options && options.expected !== undefined) payload.expectedRev = options.expected;
      return sendFsRequest('documents.save', payload, 15000);
    },
    saveAs(data, options = {}) {
      const payload = { data };
      if (options && typeof options.suggestedName === 'string') payload.suggestedName = options.suggestedName;
      if (options && typeof options.mime === 'string') payload.mime = options.mime;
      return sendFsRequest('documents.saveAs', payload, 120000);
    },
    onOpen(fn) {
      if (typeof fn !== 'function') return () => {};
      return listen(openDocumentListeners, fn);
    },
    /** Whether this app listens for documents, once its scripts have run. */
    takesOpens: () => loaded.then(() => openDocumentListeners.size > 0),
    /** `fn({ page, line })` runs when the person follows a link into the file that is already open. */
    onGoTo(fn) {
      return listen(goToListeners, fn);
    },
    setDirty(value) {
      documentDirty = Boolean(value);
      if (!embedded) return documentDirty;
      window.parent.postMessage({ phy: 'documents.setDirty', dirty: documentDirty }, '*');
      return documentDirty;
    },
    isDirty() {
      return documentDirty;
    },
  };

  const hostPending = new Map();
  let hostSeq = 0;
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || !event.data || typeof event.data !== 'object') return;
    if (event.data.phy === 'os.result') {
      const pending = hostPending.get(event.data.id);
      if (!pending) return;
      hostPending.delete(event.data.id);
      clearTimeout(pending.timer);
      if (event.data.ok) pending.resolve(event.data.data);
      else {
        const info = event.data.error || {};
        const err = new Error(info.message || 'Host request failed');
        if (info.code) err.code = info.code;
        pending.reject(err);
      }
    }
  });
  function sendHost(type, payload, timeoutMs = 15000) {
    if (!embedded) {
      return Promise.reject(new Error('Host APIs are only available inside Phygineer Web OS'));
    }
    return new Promise((resolve, reject) => {
      const id = ++hostSeq;
      const timer = setTimeout(() => {
        if (hostPending.delete(id)) reject(new Error('Host request timed out'));
      }, timeoutMs);
      hostPending.set(id, { resolve, reject, timer });
      window.parent.postMessage({ ...payload, phy: type, id }, '*');
    });
  }

  const fs = {
    read(path) {
      return sendFsRequest('fs.read', { path });
    },
    write(path, content, options = {}) {
      const payload = { path, content };
      if (options && typeof options === 'object') {
        if (typeof options.mime === 'string') payload.mime = options.mime;
        if (typeof options.encoding === 'string') payload.encoding = options.encoding;
        if (typeof options.overwrite === 'boolean') payload.overwrite = options.overwrite;
        if (options.expectedRev !== undefined) payload.expectedRev = options.expectedRev;
      }
      return sendFsRequest('fs.write', payload);
    },
    list(path = '') {
      return sendFsRequest('fs.list', { path });
    },
    mkdir(path) {
      return sendFsRequest('fs.mkdir', { path });
    },
    move(path, to) {
      return sendFsRequest('fs.move', { path, to });
    },
    delete(path) {
      return sendFsRequest('fs.delete', { path });
    },
  };

  const folder = {
    request() {
      return sendFsRequest('folder.request', {}, 120000);
    },
    list(path = '') {
      return sendFsRequest('folder.list', { path });
    },
    read(path) {
      return sendFsRequest('folder.read', { path });
    },
    write(path, content, options = {}) {
      const payload = { path, content };
      if (options && typeof options === 'object') {
        if (typeof options.mime === 'string') payload.mime = options.mime;
        if (typeof options.encoding === 'string') payload.encoding = options.encoding;
        if (typeof options.overwrite === 'boolean') payload.overwrite = options.overwrite;
        if (options.expectedRev !== undefined) payload.expectedRev = options.expectedRev;
      }
      return sendFsRequest('folder.write', payload);
    },
    create(path, options = {}) {
      return sendFsRequest('folder.create', {
        path,
        type: options.type === 'folder' ? 'folder' : 'file',
        content: options.content,
        mime: options.mime,
      });
    },
    rename(path, to) {
      return sendFsRequest('folder.rename', { path, to });
    },
    delete(path) {
      return sendFsRequest('folder.delete', { path });
    },
  };

  /* Commands ---------------------------------------------------------------------------- */
  const commandHandlers = new Map();
  window.addEventListener('message', async (event) => {
    // An app that never registers a command may be answering these calls itself.
    if (event.source !== window.parent || !commandHandlers.size) return;
    const call = event.data;
    if (!call || typeof call !== 'object' || call.sim_call == null) return;
    const reply = (answer) => window.parent.postMessage({ sim_result: call.sim_call, ...answer }, '*');
    if (call.method === '__phygineer_ping') return reply({ result: true });
    const run = commandHandlers.get(call.method);
    if (!run) return reply({ error: 'This app has no command "' + call.method + '".' });
    try {
      const args = Array.isArray(call.args) ? call.args : [];
      reply({ result: await run(args[0] || {}, args[1] || {}) });
    } catch (error) {
      reply({ error: error?.message || String(error) });
    }
  });
  const commands = {
    register(id, fn) {
      if (typeof fn !== 'function') throw new TypeError('commands.register() needs a function');
      commandHandlers.set(String(id), fn);
      return () => commandHandlers.delete(String(id));
    },
  };

  /* Pause / resume ---------------------------------------------------------------------- */
  let paused = false;
  const pauseListeners = new Set();
  const resumeListeners = new Set();

  function setPaused(next) {
    const flag = Boolean(next);
    if (flag === paused) return;
    paused = flag;
    document.documentElement.toggleAttribute('data-phy-paused', paused);
    const list = paused ? pauseListeners : resumeListeners;
    for (const fn of list) {
      try {
        fn();
      } catch {
        /* A listener error should not break other hooks or the app itself. */
      }
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || !event.data || typeof event.data !== 'object') return;
    if (event.data.phy === 'pause') setPaused(true);
    else if (event.data.phy === 'resume') setPaused(false);
  });

  // The simulator owns the recording blob. Its opaque URL can only be read
  // inside this frame, so pass bytes to the OS through the normal file bridge.
  function initVideoExport() {
    const link = document.querySelector('#clip-download[download]');
    const note = document.getElementById('clip-note');
    const record = document.getElementById('tool-record');
    const menu = document.querySelector('.menu-list #export');
    const panel = link?.closest('#clip-panel');
    const details = menu?.closest('details');
    if (!panel || !note || !record || !details) return;

    const save = document.createElement('button');
    save.type = 'button';
    save.className = link.className;
    save.id = 'clip-export';
    link.before(save);
    // Keep the original link as the recorder's source of URL and filename.
    link.style.display = 'none';
    const action = document.createElement('button');
    action.type = 'button';
    action.setAttribute('role', 'menuitem');
    action.id = 'export-video';
    menu.before(action);
    note.setAttribute('role', 'status');

    let saving = false;
    let lastUrl = '';
    let savedPath = '';
    function sync() {
      const ready = !link.hidden && !panel.hidden && link.protocol === 'blob:';
      const recording = record.getAttribute('aria-pressed') === 'true';
      if (ready && lastUrl !== link.href) {
        lastUrl = link.href;
        link.style.display = 'none';
        savedPath = '';
        note.textContent = 'Export this recording to your app folder in Web OS Files.';
      }
      save.hidden = !ready;
      save.disabled = action.disabled = saving || (ready && Boolean(savedPath));
      save.textContent = saving ? 'Saving…' : savedPath ? 'Saved to Files' : 'Export video';
      action.textContent = ready ? save.textContent : recording ? 'Stop recording' : 'Record video';
    }

    async function exportClip() {
      if (saving || save.hidden || savedPath) return;
      const url = link.href;
      const name = link.download;
      saving = true;
      sync();
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error('Recording unavailable.');
        const blob = await response.blob();
        if (!blob.size) throw new Error('The clip is empty.');
        const mime = blob.type.split(';')[0];
        const file = await fs.write(name, await blob.arrayBuffer(), { mime, overwrite: false });
        if (url === link.href) {
          savedPath = file.path;
          note.textContent = 'Saved in Files: ' + savedPath;
        }
      } catch (error) {
        if (url === link.href) {
          note.textContent = error.code === 'EFBIG'
            ? 'This clip exceeds the 16 MB Files limit. Record a shorter clip or download it to your computer.'
            : 'Could not export video: ' + error.message;
          // Offer an explicit fallback without starting a browser download.
          link.textContent = 'Download to computer';
          link.style.display = '';
        }
      } finally {
        saving = false;
        sync();
      }
    }
    save.addEventListener('click', exportClip);
    action.addEventListener('click', () => {
      details.open = false;
      if (save.hidden) record.click();
      else void exportClip();
    });
    const observer = new MutationObserver(sync);
    for (const element of [link, record, panel]) {
      observer.observe(element, { attributeFilter: ['hidden', 'href', 'aria-pressed'] });
    }
    sync();
  }

  function init() {
    document.body.classList.add('phy');
    initRanges(document);
    initTabs(document);
    paintFullscreenIcons(false);
    if (embedded) {
      initVideoExport();
      window.parent.postMessage({ phy: 'hello' }, '*');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.Phy = {
    fitSquare,
    initRanges,
    initTabs,
    paintRange,
    isFullscreen: () => fullscreen,
    onFullscreen: (fn) => listeners.add(fn),
    toggleFullscreen,
    isPaused: () => paused,
    onPause: (fn) => {
      if (typeof fn !== 'function') return () => {};
      pauseListeners.add(fn);
      return () => pauseListeners.delete(fn);
    },
    onResume: (fn) => {
      if (typeof fn !== 'function') return () => {};
      resumeListeners.add(fn);
      return () => resumeListeners.delete(fn);
    },
    store,
    fs,
    folder,
    documents,
    openDocument(opts = {}) {
      return sendHost('os.openDocument', {
        workspaceId: opts.workspaceId,
        path: opts.path,
        appId: opts.appId,
        page: opts.page,
        line: opts.line,
        mode: opts.mode || 'read',
        placement: opts.placement || 'tab',
      });
    },
    /** Put Markdown into the document open in the same project. Rejects when none is. */
    insertIntoDocument: (text) => sendHost('os.insertText', { text }),
    onInsertText(fn) {
      insertTextListeners.add(fn);
      return () => insertTextListeners.delete(fn);
    },
    /** Built-in apps only: take a package to the App Library, which asks the person before installing it. */
    installApp: (name, bytes) => sendHost('os.installApp', { name, bytes }),
    /** Clips and PDFs waiting in the project's Inbox: [{ kind, title, url, capturedAt, path }]. */
    listSources: () => sendHost('os.sources', {}),
    fileSource: (from, to) => sendHost('os.fileSource', { from, to }),
    addAgentContext(item) {
      return sendHost('os.agentContext', { item });
    },
    commands,
    notify(title, { body = '' } = {}) {
      if (embedded) window.parent.postMessage({ phy: 'notify', title: String(title), body: String(body) }, '*');
    },
    onOpenFile: (fn) => {
      if (typeof fn !== 'function') return () => {};
      openFileListeners.add(fn);
      return () => openFileListeners.delete(fn);
    },
  };
})();
