import {
  createAgentBridge,
  createAgentCallRunner,
  createAgentIndicator,
  parseConnectRequest,
  runConnectFlow,
  setWindowAgentBadge,
  showPairingDialog,
} from './agent.js';
import { openStorage, requestPersistence } from './storage.js';
import { migrateLegacy } from './migrate.js';
import { applyAppearance, appearanceOptions } from './personalization.js';
import { createWidgets } from './widgets.js';
import { createWallpaperController } from './wallpaper.js';
import { createCatalogFetch, offlineReady } from './cache.js';
import { fetchCatalog } from './catalog.js';
import { createState, initState } from './state.js';
import { createWindowManager } from './wm.js';
import { openAppWindow } from './app-frame.js';
import { createFs } from './fs.js';
import { exportBackup, getLastBackupInfo, importBackup } from './backup.js';
import { FILES_WINDOW_ID, openFilesWindow } from './files.js';
import {
  SETTINGS_WINDOW_ID,
  applyThemeSetting,
  applyThemeToDocument,
  getConfirmationSettings,
  isStandaloneMode,
  openSettingsWindow,
} from './settings.js';
import {
  STORE_WINDOW_ID,
  filterStoreApps,
  openStoreWindow,
  showConfirmDialog,
  subscribeApp,
  unsubscribeApp,
} from './store.js';
import {
  addAppToFolder,
  clampIconPosition,
  createDesktop,
  createUserFolder,
  removeAppFromFolder,
  renameFolder,
  splitFolder,
} from './desktop.js';
import {
  createDock,
  getDockItems,
  pinApp,
  reorderPinned,
  unpinApp,
} from './dock.js';
import { createDrawer } from './drawer.js';
import { createPhoneShell, resolveLayoutMode } from './phone.js';
import { maybePlayIntro, replayIntro as playIntroReplay } from './intro.js';
import {
  buildDocumentTitle,
  computeHistoryUpdate,
  createVisitSubscriptions,
  parseRoute,
  parseStoreCategory,
  resolveWindowRoute,
} from './router.js';

document.documentElement.dataset.layout = resolveLayoutMode(window.innerWidth);
document.documentElement.dataset.ready = 'true';

const initialRoute = parseRoute(window.location.pathname);
const initialStoreCategory = parseStoreCategory(window.location.search);
let note = null;

function setNote(text) {
  if (!note) {
    note = document.createElement('div');
    note.className = 'os-note';
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    document.body.append(note);
  }
  note.textContent = text;
}

function clearNote() {
  if (note) {
    note.remove();
    note = null;
  }
}

if (initialRoute.name === 'app') {
  setNote(`Opening ${initialRoute.slug}…`);
}

function createPwaController() {
  let deferredPrompt = null;
  const listeners = new Set();

  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* ignore subscriber errors */
      }
    }
  };

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });

  let offlineStatus = 'Offline setup needs a supported browser and a secure connection.';
  if (navigator.serviceWorker && window.isSecureContext) {
    offlineStatus = 'Saving your desktop and apps for offline use…';
    async function checkOffline() {
      try {
        if (navigator.serviceWorker.controller && await offlineReady(window.caches)) {
          offlineStatus = 'Ready offline. Your desktop and all built-in apps are saved in this browser.';
        } else {
          offlineStatus = 'Offline setup incomplete. Reconnect and reload to try again.';
        }
      } catch {
        offlineStatus = 'Offline storage unavailable. Check your browser’s site permissions.';
      }
      notify();
    }
    navigator.serviceWorker.addEventListener('controllerchange', checkOffline);
    navigator.serviceWorker.register('/os/sw.js', { scope: '/', type: 'module' })
      .then(registration => {
        const worker = registration.installing || registration.waiting;
        if (!worker) return checkOffline();
        const checkState = () => {
          if (worker.state === 'activated' || worker.state === 'redundant') void checkOffline();
        };
        worker.addEventListener('statechange', checkState);
        checkState();
      })
      .catch(checkOffline);
  }

  return {
    offlineStatus: () => offlineStatus,
    isStandalone: () => isStandaloneMode(),
    canInstall: () => Boolean(deferredPrompt),
    async promptInstall() {
      if (!deferredPrompt) return null;
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      notify();
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        return choice?.outcome || null;
      } catch {
        return null;
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

async function boot() {
  const pwa = createPwaController();
  let store = null;
  let state = createState();
  let persistencePromise = null;
  const fetchImpl = navigator.serviceWorker && !navigator.serviceWorker.controller
    ? createCatalogFetch(globalThis.caches)
    : globalThis.fetch;
  const catalogPromise = fetchCatalog({ fetchImpl }).catch(() => null);

  try {
    store = await openStorage();
    persistencePromise = requestPersistence();
    await migrateLegacy({ localStorageLike: window.localStorage, store });
    state = await initState(store);
    await persistencePromise;
  } catch {
    /* Storage failures must never stop the shell from showing. */
  }

  applyThemeToDocument(state.get().settings.theme);
  applyAppearance(state.get().settings.appearance);
  const applyWallpaper = createWallpaperController(store);
  void applyWallpaper(state.get().settings.wallpaper);

  const catalog = (await catalogPromise) ?? { categories: [], apps: [] };
  const fs = store ? createFs(store) : null;
  let runAgentCall = null;
  let wmRef = null;
  const agent = createAgentBridge({
    store,
    onPairRequest(req) {
      showPairingDialog({
        agentName: req.agent_name,
        onApprove: ({ code, accessLevel }) => agent.approvePairing({ code, accessLevel }),
        onDismiss: () => agent.dismissPairRequest(),
      });
    },
    onToolCall(payload, meta) {
      if (typeof runAgentCall !== 'function') {
        throw new Error('Desktop is still starting up.');
      }
      return runAgentCall(payload, meta);
    },
    onWindowActivity(windowId, activity) {
      const win = wmRef?.getWindow(windowId);
      if (win?.agentSlot) {
        setWindowAgentBadge(win.agentSlot, activity);
      }
    },
  });
  // An agent signing in lands here with ?connect=<request>. Ask the user, then send the browser
  // back to the agent; this tab never starts a bridge of its own, so an open desktop tab keeps it.
  const connectRequest = parseConnectRequest(window.location.search);
  if (connectRequest) {
    void runConnectFlow({ store, request: connectRequest, notify: setNote }).then((leaving) => {
      if (leaving) return;
      const url = new URL(window.location.href);
      url.searchParams.delete('connect');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      void agent.start();
    });
  } else {
    void agent.start();
  }
  const catalogBySlug = new Map(catalog.apps.map((app) => [app.slug, app]));
  const catalogSlugs = new Set(catalogBySlug.keys());
  const desktopRoot = document.getElementById('desktop');
  const dockEl = document.querySelector('.os-dock');

  const visitSubs = createVisitSubscriptions();
  let keepBanner = null;
  let keepBannerSlug = null;
  let dock = null;
  let drawer = null;
  let phone = null;
  let booted = false;
  let handlingPopstate = false;
  let historyMode = 'replace';

  function dismissKeepBanner() {
    if (keepBanner) {
      keepBanner.remove();
      keepBanner = null;
    }
    keepBannerSlug = null;
  }

  function showKeepBanner(app) {
    dismissKeepBanner();
    keepBannerSlug = app.slug;

    const banner = document.createElement('div');
    banner.className = 'os-keep-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', `Keep ${app.title}`);

    const text = document.createElement('span');
    text.className = 'os-keep-text';
    text.setAttribute('role', 'status');
    text.setAttribute('aria-live', 'polite');
    text.textContent = `${app.title} is open for this visit.`;

    const actions = document.createElement('div');
    actions.className = 'os-keep-actions';

    const keepBtn = document.createElement('button');
    keepBtn.type = 'button';
    keepBtn.className = 'os-btn os-btn-sm os-btn-primary';
    keepBtn.textContent = 'Keep';
    keepBtn.addEventListener('click', async () => {
      await subscribeApp({ state, slug: app.slug });
      visitSubs.remove(app.slug);
      dismissKeepBanner();
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'os-btn os-btn-sm os-btn-ghost';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.setAttribute('aria-label', `Dismiss keep prompt for ${app.title}`);
    dismissBtn.addEventListener('click', () => {
      dismissKeepBanner();
    });

    actions.append(keepBtn, dismissBtn);
    banner.append(text, actions);
    document.body.append(banner);
    keepBanner = banner;
  }

  function syncRouteFromWindows(windows) {
    const target = resolveWindowRoute(windows, catalogSlugs);
    document.title = target.title;

    const decision = computeHistoryUpdate({
      currentPathname: window.location.pathname,
      targetPath: target.path,
      mode: booted ? historyMode : 'replace',
      fromPopstate: handlingPopstate,
    });
    historyMode = 'replace';

    if (decision.action === 'push') {
      window.history.pushState({ slug: target.slug }, '', decision.path);
    } else if (decision.action === 'replace') {
      window.history.replaceState({ slug: target.slug }, '', decision.path);
    }
  }

  const wm = createWindowManager({
    root: desktopRoot,
    state,
    dockEl,
    getDockTarget: (id) => dock?.getTargetElement(id) ?? null,
    onChange: (windows) => {
      dock?.render();
      phone?.syncWindows(windows);
      syncRouteFromWindows(windows);
      void agent.syncOpenApps(
        windows.map((w) => w.slug).filter((slug) => catalogSlugs.has(slug)),
      );
    },
  });
  wmRef = wm;

  state.subscribe((event) => {
    if (event.changed?.settings) {
      applyThemeToDocument(event.state.settings.theme);
      applyAppearance(event.state.settings.appearance);
      if (JSON.stringify(event.state.settings.appearance) !== JSON.stringify(event.prevState.settings.appearance)) {
        wm.syncLayout();
      }
      if (event.state.settings.wallpaper !== event.prevState.settings.wallpaper ||
          event.state.settings.wallpaperUpdatedAt !== event.prevState.settings.wallpaperUpdatedAt) {
        void applyWallpaper(event.state.settings.wallpaper);
      }
    }
    const pruned = visitSubs.syncWithSubscribed(event.state.subscribed);
    if (keepBannerSlug && pruned.includes(keepBannerSlug)) {
      dismissKeepBanner();
    }
  });

  const openApp = (slug, { fromRoute = false } = {}) => {
    const app = catalogBySlug.get(slug);
    if (!app) return null;
    drawer?.close();
    clearNote();

    if (fromRoute && visitSubs.add(app.slug, state.get().subscribed)) {
      showKeepBanner(app);
    }

    historyMode = booted && !handlingPopstate ? 'push' : 'replace';
    return openAppWindow({
      wm,
      startMaximized: state.get().settings.appearance?.maximizeApps !== false,
      onFilesChanged: () => wm.getWindow(FILES_WINDOW_ID)?.refresh?.(),
      app,
      store,
      fs,
      onFocus: () => {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
      },
      onMinimize: () => {
        historyMode = 'replace';
      },
      onClose: () => {
        historyMode = 'replace';
        if (visitSubs.remove(app.slug) && keepBannerSlug === app.slug) {
          dismissKeepBanner();
        }
      },
    });
  };

  const openFileInApp = (appSlug, fileRecord, { writable = false } = {}) => {
    const win = openApp(appSlug);
    if (win && typeof win.openFile === 'function') {
      win.openFile(fileRecord, { writable });
    }
    return win;
  };

  const toggleFiles = () => {
    drawer?.close();
    const existing = wm.getWindow(FILES_WINDOW_ID);
    if (existing) {
      if (existing.isMinimized()) {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.restore();
      } else if (wm.getFocusedId() === FILES_WINDOW_ID) {
        historyMode = 'replace';
        existing.minimize();
      } else {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.focus();
      }
      return existing;
    }
    if (!fs) {
      setNote('File system is unavailable in this browser.');
      return null;
    }
    historyMode = booted && !handlingPopstate ? 'push' : 'replace';
    return openFilesWindow({
      wm,
      fs,
      catalog,
      state,
      openFileInApp,
    });
  };

  const toggleStore = (category = null) => {
    drawer?.close();
    const existing = wm.getWindow(STORE_WINDOW_ID);
    if (existing) {
      if (existing.isMinimized()) {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.restore();
        if (category) existing.setCategory?.(category);
      } else if (wm.getFocusedId() === STORE_WINDOW_ID && !category) {
        historyMode = 'replace';
        existing.minimize();
      } else {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.focus();
        if (category) existing.setCategory?.(category);
      }
      return existing;
    }
    historyMode = booted && !handlingPopstate ? 'push' : 'replace';
    return openStoreWindow({
      wm,
      catalog,
      state,
      store,
      openApp,
      initialCategory: category || 'all',
      onUnsubscribe: (slug) => {
        const win = wm.getWindow(slug);
        if (win) win.close();
      },
    });
  };

  const toggleSettings = (initialSection = null) => {
    drawer?.close();
    const existing = wm.getWindow(SETTINGS_WINDOW_ID);
    if (existing) {
      if (existing.isMinimized()) {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.restore();
        if (initialSection) existing.selectSection?.(initialSection);
      } else if (wm.getFocusedId() === SETTINGS_WINDOW_ID && !initialSection) {
        historyMode = 'replace';
        existing.minimize();
      } else {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.focus();
        if (initialSection) existing.selectSection?.(initialSection);
      }
      return existing;
    }
    historyMode = booted && !handlingPopstate ? 'push' : 'replace';
    return openSettingsWindow({
      wm,
      state,
      store,
      agent,
      pwa,
      replayIntro,
      initialSection: initialSection || 'general',
      persistencePromise,
      onAfterImport: () => {
        applyThemeToDocument(state.get().settings.theme);
        void applyWallpaper(state.get().settings.wallpaper);
        const filesWin = wm.getWindow(FILES_WINDOW_ID);
        filesWin?.refresh?.();
      },
    });
  };

  drawer = createDrawer({
    root: desktopRoot,
    state,
    catalog,
    openApp,
    onOpenStore: toggleStore,
    onOpenChange: (open) => dock?.setAppsExpanded(open),
    getWorkArea: () => wm.getWorkArea(),
  });

  const desktop = createDesktop({
    root: desktopRoot,
    state,
    catalog,
    openApp,
    getWorkArea: () => wm.getWorkArea(),
  });

  dock = createDock({
    el: dockEl,
    state,
    catalog,
    wm,
    openApp,
    onToggleApps: () => drawer.toggle(),
    onToggleFiles: toggleFiles,
    onToggleStore: () => toggleStore(),
    onToggleSettings: () => toggleSettings(),
  });

  phone = createPhoneShell({
    root: desktopRoot,
    state,
    catalog,
    wm,
    openApp,
    onToggleStore: () => toggleStore(),
    onToggleFiles: toggleFiles,
    onToggleSettings: () => toggleSettings(),
  });

  const widgetHandlers = createWidgets({
    root: desktopRoot, state, catalog, store, wm, openApp,
    personalize: () => toggleSettings('personalization'),
  });

  const onPopState = () => {
    const route = parseRoute(window.location.pathname);
    handlingPopstate = true;
    try {
      if (route.name === 'app') {
        if (route.valid && catalogSlugs.has(route.slug)) {
          openApp(route.slug, { fromRoute: true });
        } else {
          setNote(`App not found: ${route.slug}`);
          document.title = buildDocumentTitle('');
        }
      } else if (route.name === 'home') {
        clearNote();
        for (const win of wm.getWindows()) {
          if (!win.minimized && catalogSlugs.has(win.slug)) {
            wm.minimize(win.id);
          }
        }
        document.title = buildDocumentTitle('');
      }
    } finally {
      handlingPopstate = false;
    }
  };

  window.addEventListener('popstate', onPopState);

  const replayIntro = () =>
    playIntroReplay({
      store,
      apps: catalog.apps,
      pwa,
    });

  let openedStoreFromRoute = false;
  if (initialRoute.name === 'app') {
    const handle = initialRoute.valid ? openApp(initialRoute.slug, { fromRoute: true }) : null;
    if (handle) {
      clearNote();
    } else if (catalog.apps.length > 0 || !initialRoute.valid) {
      setNote(`App not found: ${initialRoute.slug}`);
    }
  } else if (initialRoute.name === 'home' && initialStoreCategory) {
    const matchedCategory = catalog.categories.some((c) => c.slug === initialStoreCategory)
      ? initialStoreCategory
      : 'all';
    toggleStore(matchedCategory);
    openedStoreFromRoute = true;
    window.history.replaceState({ store: matchedCategory }, '', '/');
  }

  const resolveWindowId = (id) => {
    if (id === 'store') return STORE_WINDOW_ID;
    if (id === 'files') return FILES_WINDOW_ID;
    if (id === 'settings') return SETTINGS_WINDOW_ID;
    return String(id ?? '').trim();
  };

  const openWindowBySlug = (slug) => {
    const key = String(slug ?? '').trim();
    if (key === 'store') return toggleStore();
    if (key === 'files') return toggleFiles();
    if (key === 'settings') return toggleSettings();
    return openApp(key);
  };

  const requireFs = () => {
    if (!fs) throw new Error('File system is unavailable in this browser.');
    return fs;
  };

  const requireStore = () => {
    if (!store) throw new Error('Storage is unavailable in this browser.');
    return store;
  };

  runAgentCall = createAgentCallRunner({
    getSettings: () => state.get().settings,
    confirmFn: ({ title, message, confirmLabel, danger, signal }) =>
      showConfirmDialog({ title, message, confirmLabel, danger, signal }),
    skipConfirmation: (toolName, input) =>
      toolName === 'store.unsubscribe' && !state.get().subscribed.includes(String(input?.slug ?? '')),
    callAppTool: async (slug, method, args) => {
      const win = wm.getWindow(slug);
      if (!win || typeof win.callSim !== 'function') {
        throw new Error(`App "${slug}" is not open or does not support live agent calls.`);
      }
      return win.callSim(method, args);
    },
    handlers: {
      ...widgetHandlers,
      'desktop.get': () => {
        const s = state.get();
        return { icons: s.icons, folders: s.folders, subscribed: s.subscribed };
      },
      'desktop.move_icon': async ({ id, x, y }) => {
        const pos = clampIconPosition({ x, y }, wm.getWorkArea());
        await state.update((draft) => {
          draft.icons[id] = pos;
        });
        return { id, ...pos };
      },
      'desktop.create_folder': async ({ name, apps = [] }) => {
        const next = await state.update((draft) =>
          createUserFolder(draft, name, Array.isArray(apps) ? apps : []),
        );
        return { folders: next.folders };
      },
      'desktop.rename_folder': async ({ id, name }) => {
        const next = await state.update((draft) => renameFolder(draft, id, name));
        return { folder: next.folders[id] || null };
      },
      'desktop.add_to_folder': async ({ folder_id, slug }) => {
        const next = await state.update((draft) => addAppToFolder(draft, folder_id, slug));
        return { folder: next.folders[folder_id] || null };
      },
      'desktop.remove_from_folder': async ({ folder_id, slug }) => {
        const next = await state.update((draft) => removeAppFromFolder(draft, folder_id, slug));
        return { folders: next.folders };
      },
      'desktop.split_folder': async ({ id }) => {
        const next = await state.update((draft) => splitFolder(draft, id));
        return { folders: next.folders };
      },

      'dock.list': () => ({
        items: getDockItems(state.get(), catalog.apps, wm.getWindows()),
      }),
      'dock.pin': async ({ slug }) => {
        const next = await state.update((draft) => pinApp(draft, slug, { requireSubscribed: true }));
        return { pinned: next.pinned };
      },
      'dock.unpin': async ({ slug }) => {
        const next = await state.update((draft) => unpinApp(draft, slug));
        return { pinned: next.pinned };
      },
      'dock.reorder': async ({ slug, index }) => {
        const next = await state.update((draft) => reorderPinned(draft, slug, index));
        return { pinned: next.pinned };
      },

      'windows.list': () => ({ windows: wm.getWindows() }),
      'windows.open': ({ slug }) => {
        const win = openWindowBySlug(slug);
        if (!win) throw new Error(`Unknown window or app "${slug}".`);
        return { id: win.id, slug: win.slug, title: win.title };
      },
      'windows.focus': ({ id }) => {
        const ok = wm.focus(resolveWindowId(id));
        if (!ok) throw new Error(`Window "${id}" is not open.`);
        return { focused: resolveWindowId(id) };
      },
      'windows.minimize': ({ id }) => {
        const ok = wm.minimize(resolveWindowId(id));
        if (!ok) throw new Error(`Window "${id}" is not open or already minimized.`);
        return { minimized: resolveWindowId(id) };
      },
      'windows.maximize': ({ id }) => {
        const ok = wm.snap(resolveWindowId(id), 'maximize');
        if (!ok) throw new Error(`Window "${id}" is not open.`);
        return { maximized: resolveWindowId(id) };
      },
      'windows.snap': ({ id, zone }) => {
        const targetId = resolveWindowId(id);
        const ok = zone === 'none' ? wm.unsnap(targetId) : wm.snap(targetId, zone);
        if (!ok) throw new Error(`Window "${id}" is not open.`);
        return { id: targetId, zone };
      },
      'windows.close': ({ id }) => {
        const ok = wm.close(resolveWindowId(id));
        if (!ok) throw new Error(`Window "${id}" is not open.`);
        return { closed: resolveWindowId(id) };
      },

      'store.list_categories': () => ({ categories: catalog.categories }),
      'store.search': ({ category = 'all', query = '' }) => {
        const subscribed = new Set(state.get().subscribed);
        const items = filterStoreApps(catalog.apps, { category, query }).map((app) => ({
          ...app,
          subscribed: subscribed.has(app.slug),
        }));
        return { items };
      },
      'store.subscribe': async ({ slug }) => {
        if (!catalogBySlug.has(slug)) throw new Error(`App "${slug}" not found.`);
        const next = await subscribeApp({ state, slug });
        return { slug, subscribed: next.subscribed.includes(slug) };
      },
      'store.unsubscribe': async ({ slug }) => {
        if (!catalogBySlug.has(slug)) throw new Error(`App "${slug}" not found.`);
        // User confirmation (or toggle override) was already checked by createAgentCallRunner.
        const result = await unsubscribeApp({
          state,
          store,
          slug,
          confirmed: true,
        });
        const win = wm.getWindow(slug);
        if (win) win.close();
        return result;
      },

      'apps.list': () => {
        const subscribed = new Set(state.get().subscribed);
        const openSlugs = new Set(wm.getWindows().map((w) => w.slug));
        return {
          apps: catalog.apps.map((app) => ({
            ...app,
            subscribed: subscribed.has(app.slug),
            open: openSlugs.has(app.slug),
          })),
        };
      },
      'apps.get': ({ slug }) => {
        const app = catalogBySlug.get(slug);
        if (!app) throw new Error(`App "${slug}" not found.`);
        const subscribed = state.get().subscribed.includes(slug);
        const open = Boolean(wm.getWindow(slug));
        return { ...app, subscribed, open };
      },
      'apps.open': ({ slug }) => {
        const win = openApp(slug);
        if (!win) throw new Error(`App "${slug}" not found.`);
        return { id: win.id, slug: win.slug, title: win.title };
      },

      'files.list': async ({ path = '/' }) => ({
        path,
        entries: await requireFs().list(path),
      }),
      'files.search': async ({ query, dir = '/' }) => ({
        query,
        entries: await requireFs().search(query, { dir }),
      }),
      'files.open_in_app': async ({ path, slug }) => {
        const record = await requireFs().stat(path);
        if (record.type === 'folder') throw new Error(`"${path}" is a folder.`);
        const win = openFileInApp(slug, record);
        if (!win) throw new Error(`Unknown app "${slug}".`);
        return { opened: record.path, app: slug };
      },
      'files.read': async ({ path }) => requireFs().readFile(path),
      'files.write': async ({ path, content, mime, encoding }) =>
        requireFs().writeFile(path, content, {
          createParents: true,
          ...(mime ? { mime } : {}),
          ...(encoding ? { encoding } : {}),
        }),
      'files.mkdir': async ({ path }) => requireFs().mkdir(path, { recursive: true }),
      'files.move': async ({ from, to, overwrite = false }) =>
        requireFs().move(from, to, { overwrite, createParents: true }),
      'files.trash': async ({ path }) => requireFs().remove(path),
      'files.list_trash': async () => ({ items: await requireFs().listTrash() }),
      'files.restore': async ({ id }) => requireFs().restoreTrash(id, { onConflict: 'rename' }),
      'files.empty_trash': async () => requireFs().emptyTrash(),

      'settings.get': () => {
        const s = state.get().settings;
        return {
          theme: s.theme,
          appearance: appearanceOptions(s.appearance),
          confirmations: getConfirmationSettings(s),
        };
      },
      'settings.set_appearance': async patch => {
        const appearance = appearanceOptions({ ...state.get().settings.appearance, ...patch });
        await state.update({ settings: { appearance } });
        return appearance;
      },
      'settings.set_theme': async ({ theme }) => {
        const next = await state.update((draft) => {
          draft.settings = applyThemeSetting(draft.settings, theme);
        });
        applyThemeToDocument(next.settings.theme);
        return { theme: next.settings.theme };
      },

      'backup.info': async () => getLastBackupInfo(requireStore()),
      'backup.export': async () => exportBackup(requireStore()),
      'backup.import': async ({ backup }) => {
        const result = await importBackup(requireStore(), backup, {
          state,
          confirmed: true,
        });
        applyThemeToDocument(state.get().settings.theme);
        void applyWallpaper(state.get().settings.wallpaper);
        const filesWin = wm.getWindow(FILES_WINDOW_ID);
        filesWin?.refresh?.();
        return result;
      },
    },
  });

  const agentIndicator = createAgentIndicator({
    agent,
    root: document.body,
    onOpenSettings: (section) => toggleSettings(section),
  });

  booted = true;
  const intro = await maybePlayIntro({
    store,
    apps: catalog.apps,
    routeName: connectRequest ? 'connect' : openedStoreFromRoute ? 'store' : initialRoute.name,
    pwa,
  });

  return {
    state,
    catalog,
    wm,
    store,
    fs,
    agent,
    agentIndicator,
    desktop,
    dock,
    drawer,
    phone,
    visitSubs,
    intro,
    openApp,
    openFileInApp,
    toggleFiles,
    toggleStore,
    toggleSettings,
    replayIntro,
    dismissKeepBanner,
  };
}

boot();
