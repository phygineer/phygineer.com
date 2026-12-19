import { createAgentBridge, showPairingDialog } from './agent.js';
import { openStorage, requestPersistence } from './storage.js';
import { migrateLegacy } from './migrate.js';
import { fetchCatalog } from './catalog.js';
import { createState, initState } from './state.js';
import { createWindowManager } from './wm.js';
import { openAppWindow } from './app-frame.js';
import { createFs } from './fs.js';
import { FILES_WINDOW_ID, openFilesWindow } from './files.js';
import { SETTINGS_WINDOW_ID, applyThemeToDocument, openSettingsWindow } from './settings.js';
import { STORE_WINDOW_ID, openStoreWindow, subscribeApp } from './store.js';
import { createDesktop } from './desktop.js';
import { createDock } from './dock.js';
import { createDrawer } from './drawer.js';
import { maybePlayIntro, replayIntro as playIntroReplay } from './intro.js';
import {
  buildDocumentTitle,
  computeHistoryUpdate,
  createVisitSubscriptions,
  parseRoute,
  resolveWindowRoute,
} from './router.js';

document.documentElement.dataset.ready = 'true';

const initialRoute = parseRoute(window.location.pathname);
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

async function boot() {
  let store = null;
  let state = createState();
  let persistencePromise = null;
  const catalogPromise = fetchCatalog().catch(() => null);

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

  const catalog = (await catalogPromise) ?? { categories: [], apps: [] };
  const fs = store ? createFs(store) : null;
  const agent = createAgentBridge({
    store,
    onPairRequest(req) {
      showPairingDialog({
        agentName: req.agent_name,
        onApprove: ({ code, accessLevel }) => agent.approvePairing({ code, accessLevel }),
        onDismiss: () => agent.dismissPairRequest(),
      });
    },
  });
  void agent.start();
  const catalogBySlug = new Map(catalog.apps.map((app) => [app.slug, app]));
  const catalogSlugs = new Set(catalogBySlug.keys());
  const desktopRoot = document.getElementById('desktop');
  const dockEl = document.querySelector('.os-dock');

  const visitSubs = createVisitSubscriptions();
  let keepBanner = null;
  let keepBannerSlug = null;
  let dock = null;
  let drawer = null;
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
      syncRouteFromWindows(windows);
    },
  });

  state.subscribe((event) => {
    if (event.changed?.settings) {
      applyThemeToDocument(event.state.settings.theme);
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

  const toggleStore = () => {
    drawer?.close();
    const existing = wm.getWindow(STORE_WINDOW_ID);
    if (existing) {
      if (existing.isMinimized()) {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.restore();
      } else if (wm.getFocusedId() === STORE_WINDOW_ID) {
        historyMode = 'replace';
        existing.minimize();
      } else {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.focus();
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
      replayIntro,
      initialSection: initialSection || 'general',
      persistencePromise,
      onAfterImport: () => {
        applyThemeToDocument(state.get().settings.theme);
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
    onToggleStore: toggleStore,
    onToggleSettings: () => toggleSettings(),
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

  const openStoreFromIntro = () => {
    const existing = wm.getWindow(STORE_WINDOW_ID);
    if (existing && !existing.isMinimized()) {
      existing.focus();
      return existing;
    }
    return toggleStore();
  };

  const replayIntro = () =>
    playIntroReplay({
      store,
      apps: catalog.apps,
      onOpenStore: openStoreFromIntro,
    });

  if (initialRoute.name === 'app') {
    const handle = initialRoute.valid ? openApp(initialRoute.slug, { fromRoute: true }) : null;
    if (handle) {
      clearNote();
    } else if (catalog.apps.length > 0 || !initialRoute.valid) {
      setNote(`App not found: ${initialRoute.slug}`);
    }
  }

  booted = true;
  const intro = await maybePlayIntro({
    store,
    apps: catalog.apps,
    routeName: initialRoute.name,
    onOpenStore: openStoreFromIntro,
  });

  return {
    state,
    catalog,
    wm,
    store,
    fs,
    agent,
    desktop,
    dock,
    drawer,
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
