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
import { createDiskFolder } from './disk-fs.js';
import { createFs, watchFs } from './fs.js';
import { MADE_APP_LIMITS } from './agent-tools.js';
import {
  buildSandboxDocument,
  createKitLoader,
  createUserApps,
  parseUserAppFile,
  serializeUserApp,
} from './user-apps.js';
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
  removeAppSavedData,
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
import { createDesktopTools } from './desktop-tools.js';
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
  if (!text) return clearNote();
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
  const userApps = createUserApps({ store, catalog });
  await userApps.load().catch(() => {}); // The desktop still works without them.
  const loadKit = createKitLoader();
  // Opens the current source each time, so a reload picks up an update.
  const getAppLoader = (slug) =>
    userApps.has(slug)
      ? async () => buildSandboxDocument(userApps.require(slug).html, await loadKit())
      : null;
  let wmRef = null;
  let diskTimer = null;
  const disk = store ? createDiskFolder({ store, base: createFs(store), onChange: onDiskChange }) : null;
  const fs = disk ? watchFs(disk.fs, notifyFilesChanged) : null;
  await disk?.load().catch((err) => console.warn('Could not open the folder on disk', err));
  /** The folder on disk was connected, lost, or changed by another program. */
  function onDiskChange() {
    clearTimeout(diskTimer);
    diskTimer = setTimeout(() => {
      for (const win of wmRef?.getWindows() ?? []) wmRef.getWindow(win.id)?.notifyDisk?.();
      notifyFilesChanged();
      wmRef?.getWindow(FILES_WINDOW_ID)?.refresh?.();
      wmRef?.getWindow(SETTINGS_WINDOW_ID)?.refresh?.();
    }, 200);
  }
  // Without change notices from the browser, look again when the person comes back to the tab.
  window.addEventListener('focus', () => {
    if (disk?.status().state === 'on') onDiskChange();
  });
  /** Any change to files, from any window or agent, refreshes the lists inside open apps. */
  function notifyFilesChanged() {
    for (const win of wmRef?.getWindows() ?? []) wmRef.getWindow(win.id)?.notifyFilesChanged?.();
  }
  let runAgentCall = null;
  let tools = null; // Search, shortcuts and notifications; made once the desktop is.
  const agent = createAgentBridge({
    store,
    onPairRequest(req) {
      tools?.askOutside(`${req.agent_name || 'An agent'} wants to connect`, 'Open Phygineer to answer.');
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
  const catalogBySlug = new Map();
  const catalogSlugs = new Set();
  function indexCatalog() {
    catalogBySlug.clear();
    catalogSlugs.clear();
    for (const app of catalog.apps) {
      catalogBySlug.set(app.slug, app);
      catalogSlugs.add(app.slug);
    }
  }
  indexCatalog();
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
      onOpenIn: (slug, record) => openFileInApp(slug, record),
      onShortcut: (id) => tools?.run(id),
      onNotice: (notice) => tools?.appNotice(app.slug, notice),
      onJob: (value, info) => tools?.appJob(app.slug, value, info),
      disk,
      confirmDiscard: (title) => showConfirmDialog({
        title: `Close ${title}?`,
        message: 'You have changes that are not saved. They will be lost.',
        confirmLabel: 'Close without saving',
        danger: true,
      }),
      app,
      loadUserApp: getAppLoader(app.slug),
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

  /** Show a change to the made apps everywhere. Views read catalog.apps, which is already updated. */
  function refreshCatalogViews() {
    indexCatalog();
    desktop?.render();
    dock?.render();
    phone?.render();
    if (drawer?.isOpen()) drawer.render();
    wm.getWindow(STORE_WINDOW_ID)?.refresh?.();
  }

  async function installMadeApp(raw, { pin = false } = {}) {
    const record = await userApps.create(raw);
    refreshCatalogViews();
    await subscribeApp({ state, slug: record.slug });
    if (pin) await state.update((draft) => pinApp(draft, record.slug, { requireSubscribed: true }));
    return record;
  }

  async function deleteMadeApp(slug) {
    const { title } = userApps.require(slug);
    wm.getWindow(slug)?.close();
    await removeAppSavedData(store, slug);
    // Move its files to Trash too, so a later app with the same name cannot read them.
    await fs?.remove(`/apps/${slug}`).catch((err) => {
      if (err?.code !== 'ENOENT') throw err;
    });
    await userApps.remove(slug);
    await unsubscribeApp({ state, store, slug, confirmed: true });
    refreshCatalogViews();
    wm.getWindow(FILES_WINDOW_ID)?.refresh?.();
    return title;
  }

  /** After a backup is restored: close apps it removed or replaced, then read the restored ones. */
  async function reloadMadeApps() {
    for (const win of wm.getWindows()) {
      if (userApps.has(win.slug)) wm.close(win.id);
    }
    await userApps.load();
    refreshCatalogViews();
  }

  /** Startup result for an agent: did the app start, and what went wrong. */
  async function startMadeApp(slug) {
    const win = wm.getWindow(slug) ?? openApp(slug);
    const started = await win.whenStarted();
    return { open: true, started, errors: win.getLogs() };
  }

  const madeApps = {
    async importFile(file) {
      if (file.size > 4 * 1024 * 1024) throw new Error('This file is too large to be a Phygineer app.');
      const app = userApps.checkCreate(parseUserAppFile(await file.text()));
      const ok = await showConfirmDialog({
        title: `Install ${app.title}?`,
        message: `Only install apps from people you trust. ${MADE_APP_LIMITS}`,
        confirmLabel: 'Install app',
      });
      if (!ok) return '';
      await installMadeApp(app);
      return `Installed ${app.title}.`;
    },
    exportFile(slug) {
      const record = userApps.require(slug);
      const url = URL.createObjectURL(new Blob([serializeUserApp(record)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${slug.slice(3)}.phygineer-app.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return `Exported ${record.title}. The file holds the app, not your saved data.`;
    },
    async confirmDelete(slug) {
      const { title } = userApps.require(slug);
      if (getConfirmationSettings(state.get().settings).confirmPermanentDeletes) {
        const ok = await showConfirmDialog({
          title: `Delete ${title}?`,
          message: 'The app and its saved data will be permanently deleted. Its folder in Files moves to Trash.',
          confirmLabel: 'Delete app',
          danger: true,
        });
        if (!ok) return '';
      }
      await deleteMadeApp(slug);
      return `Deleted ${title}.`;
    },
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
      madeApps,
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
      disk,
      replayIntro,
      initialSection: initialSection || 'general',
      persistencePromise,
      onAfterImport: () => {
        void reloadMadeApps();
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
    onGoToDesktop: (n) => tools?.changeDesktop(n),
    onMoveToDesktop: (id, n) => tools?.sendWindow(n, id),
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
    onSearch: () => tools?.run('search'),
  });

  const widgetHandlers = createWidgets({
    root: desktopRoot, state, catalog, store, wm, openApp,
    personalize: () => toggleSettings('personalization'),
    getAppLoader,
  });

  /** Bring a system window to the front. The dock's buttons also put it away again. */
  const show = (id, toggle) => (wm.getFocusedId() === id && !wm.getWindow(id)?.isMinimized() ? wm.getWindow(id) : toggle());
  const setTheme = async (theme) => {
    const next = await state.update((draft) => {
      draft.settings = applyThemeSetting(draft.settings, theme);
    });
    applyThemeToDocument(next.settings.theme);
    return next.settings.theme;
  };
  tools = createDesktopTools({
    wm, state, store, fs, catalog, dockEl, phone,
    desktopActions: {
      openApp,
      openFileInApp,
      showFiles: () => show(FILES_WINDOW_ID, toggleFiles),
      showStore: () => show(STORE_WINDOW_ID, toggleStore),
      showSettings: (section) => (section ? toggleSettings(section) : show(SETTINGS_WINDOW_ID, toggleSettings)),
      setTheme,
      addWidget: () => dockEl.querySelector('.widget-add')?.click(),
      goToDesktop: (n) => {
        historyMode = 'replace';
        wm.goToDesktop(n);
      },
      note: setNote,
    },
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
          if (!win.minimized && !win.away && catalogSlugs.has(win.slug)) {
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
    confirmFn: async ({ title, message, confirmLabel, danger, signal }) => {
      tools.askOutside(title, message);
      const allowed = await showConfirmDialog({ title, message, confirmLabel, danger, signal });
      if (!signal?.aborted) tools.add({ title, body: allowed ? 'You allowed this.' : 'You did not allow this.', kind: 'agent' }, true);
      return allowed;
    },
    // Don't ask about calls that would change nothing: their handler fails or does nothing.
    skipConfirmation: (toolName, input) => {
      if (toolName === 'store.unsubscribe') return !state.get().subscribed.includes(String(input?.slug ?? ''));
      if (toolName === 'apps.delete') return !userApps.has(input?.slug);
      if (toolName === 'apps.create') {
        try {
          userApps.checkCreate(input);
        } catch {
          return true;
        }
      }
      return false;
    },
    callAppTool: async (slug, method, args) => {
      const win = wm.getWindow(slug);
      if (!win || typeof win.callSim !== 'function') {
        throw new Error(`App "${slug}" is not open or does not support live agent calls.`);
      }
      return win.callSim(method, args);
    },
    handlers: {
      ...widgetHandlers,
      ...tools.handlers,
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

      'windows.list': () => ({ desktop: wm.getDesktop(), windows: wm.getWindows().map(({ away, ...win }) => win) }),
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
      'windows.move_to_desktop': ({ id, desktop }) => {
        const targetId = resolveWindowId(id);
        if (!wm.getWindow(targetId)) throw new Error(`Window "${id}" is not open.`);
        if (!wm.moveToDesktop(targetId, desktop)) throw new Error('There is no such desktop here. The phone layout has none.');
        return { id: targetId, desktop };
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

      'apps.create': async ({ title, summary, icon, html, pin = true }) => {
        const { slug } = await installMadeApp({ title, summary, icon, html }, { pin: pin !== false });
        return { slug, ...(await startMadeApp(slug)) };
      },
      'apps.update': async ({ slug, title, summary, icon, html, edits }) => {
        const before = userApps.require(slug);
        const after = await userApps.update(slug, { title, summary, icon, html, edits });
        refreshCatalogViews();
        const win = wm.getWindow(slug);
        // The title bar is built once per window.
        if (win && (before.title !== after.title || before.icon !== after.icon)) win.close();
        else if (win) await win.reloadApp();
        return { slug, title: after.title, ...(await startMadeApp(slug)) };
      },
      'apps.read_source': ({ slug }) => userApps.require(slug),
      'apps.errors': ({ slug }) => {
        userApps.require(slug);
        const win = wm.getWindow(slug);
        if (!win) throw new Error(`"${slug}" is not open. Open it with apps.open first.`);
        return { slug, errors: win.getLogs() };
      },
      'apps.delete': async ({ slug }) => {
        await deleteMadeApp(slug);
        return { deleted: slug };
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
      'settings.set_theme': async ({ theme }) => ({ theme: await setTheme(theme) }),

      'backup.info': async () => getLastBackupInfo(requireStore()),
      'backup.export': async () => exportBackup(requireStore()),
      'backup.import': async ({ backup }) => {
        const result = await importBackup(requireStore(), backup, {
          state,
          confirmed: true,
        });
        await reloadMadeApps();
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
