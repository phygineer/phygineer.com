import {
  createAgentBridge,
  createAgentCallRunner,
  createAgentIndicator,
  createMcpAccess,
  createProposalPrompt,
  getOrCreateDesktopId,
  parseConnectRequest,
  refusedByScope,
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
import { createState, initState, loadState } from './state.js';
import { createWindowManager } from './wm.js';
import { openAppWindow } from './app-frame.js';
import { createDiskFolder } from './disk-fs.js';
import { createFs, isWithinPath, watchFs } from './fs.js';
import { createDocStore } from './doc-store.js';
import { openOpfsBlobStore, recoverBlobs } from './opfs-blobs.js';
import { createDocuments, createFileHandlerRegistry, matchFileHandlers } from './documents.js';
import { createRevisions } from './revisions.js';
import { createJobs } from './jobs.js';
import { findWorkflow, registerWorkflows } from './workflows.js';
import { createJobsPane } from './jobs-pane.js';
import { createStoragePane } from './storage-pane.js';
import { openPaneWindow } from './pane-kit.js';
import { reviewChanges, showHistory } from './change-dialogs.js';
import { checkEviction, describeProblem, describeStorageError } from './storage-health.js';
import { captureLayout, createWorkspaces } from './workspaces.js';
import { createIndex } from './search-index.js';
import { extractPdfText } from './pdf-text.js';
import { createDocumentOpener } from './document-opener.js';
import { createDispatcher, createGrants } from './dispatch.js';
import { registerWorkspaceTools } from './workspace-tools.js';
import { createAppRequests } from './app-requests.js';
import { createProposalStore } from './proposals.js';
import { openProjects } from './project-window.js';
import { startShell } from './shell-host.js';
import { createAgentPane } from './workbench.js';
import { createProviderRegistry } from './providers/index.js';
import { createFixtureProvider } from './provider-fixture.js';
import { buildPackageSandboxDocument } from './packages.js';
import { MADE_APP_LIMITS } from './agent-tools.js';
import { createCompanion, createTabProject } from './companion.js';
import { mountCompanionPanel } from './companion-panel.js';
import { createAppPlatform } from './app-platform.js';
import { createLibraryPane } from './app-library.js';
import { askCapability } from './app-library-dialogs.js';
import {
  buildSandboxDocument,
  createKitLoader,
  createUserApps,
  parseUserAppFile,
  serializeUserApp,
} from './user-apps.js';
import { RESTORE_CHANNEL, RESTORE_TAB_ID, exportBackup, getLastBackupInfo, importBackup, recoverRestore } from './backup.js';
import { FILES_WINDOW_ID, createFilesPane, openFilesWindow, showPromptDialog, suggestAppForFile } from './files.js';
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
  applySubscribe,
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

/**
 * The dock is on the page before the desktop has started. Keep the last press made until then, and do it
 * once everything behind the buttons is there. Returns the function to call at that point.
 */
function holdEarlyDockClicks(dockEl) {
  let pressed = null;
  const hold = (event) => {
    const button = event.target.closest?.('[data-dock-action]');
    if (!button) return;
    event.stopPropagation();
    pressed = button;
  };
  dockEl?.addEventListener('click', hold, true);
  return () => {
    dockEl?.removeEventListener('click', hold, true);
    if (pressed?.isConnected) pressed.click();
    pressed = null;
  };
}
const releaseDockClicks = holdEarlyDockClicks(document.querySelector('.os-dock'));

const wantsScriptedAgent = () => {
  try { return localStorage.getItem('phygineer-agent-demo') === '1'; } catch { return false; }
};

let noteTimer = null;
/** A short message over the desktop. It goes away by itself, unless it has to `stay`. */
function setNote(text, { stay = false } = {}) {
  if (!text) return clearNote();
  clearTimeout(noteTimer);
  if (!stay) noteTimer = setTimeout(clearNote, 8000);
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
  setNote(`Opening ${initialRoute.slug}…`, { stay: true });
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
    navigator.serviceWorker.register('/os/sw.js', { scope: '/', type: 'module', updateViaCache: 'none' })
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

  let blobs = null;
  const storageProblems = [];
  try {
    store = await openStorage();
    // Not awaited: Firefox asks the person, and the desktop must not wait for the answer.
    persistencePromise = requestPersistence();
    blobs = navigator.locks ? await openOpfsBlobStore().catch(() => null) : null;
    // Finish or undo a restore that a closed tab left behind, before anything reads saved data.
    const recovered = await recoverRestore({ store, blobs });
    if (recovered) console.info('Interrupted restore:', recovered.action);
    if ((await checkEviction({ store })).evicted) storageProblems.push(describeProblem('evicted'));
    await migrateLegacy({ localStorageLike: window.localStorage, store });
    state = await initState(store);
  } catch (err) {
    /* Storage failures must never stop the shell from showing. */
    storageProblems.push(describeStorageError(err));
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
  const getAppLoader = (slug) => {
    const app = catalog.apps.find((entry) => entry.slug === slug);
    if (app?.packaged) {
      return async () => buildPackageSandboxDocument(await packages.getBundle(app.packageId), await loadKit());
    }
    return userApps.has(slug)
      ? async () => buildSandboxDocument(userApps.require(slug).html, await loadKit())
      : null;
  };
  let wmRef = null;
  let booted = false;
  let shell = null;
  let stayInPane = false;
  let diskTimer = null;
  const history = store ? createRevisions({ store, blobs }) : null;
  const disk = store ? createDiskFolder({ store, base: createFs(store, { blobs, history: history.hooks }), onChange: onDiskChange }) : null;
  // The desktop can be open in more than one browser tab over the same files.
  const otherTabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('phygineer-files') : null;
  const fs = disk ? watchFs(disk.fs, () => {
    notifyFilesChanged();
    otherTabs?.postMessage('changed');
  }) : null;
  otherTabs?.addEventListener('message', () => {
    notifyFilesChanged();
    void shell?.refreshProject();
    wmRef?.getWindow(FILES_WINDOW_ID)?.refresh?.();
  });
  await disk?.load().catch((err) => console.warn('Could not open the folder on disk', err));
  history?.attach(fs);
  const docStore = fs ? createDocStore(fs, { blobs, store }) : null;
  const documents = docStore ? createDocuments({ docStore }) : null;
  const fileHandlers = createFileHandlerRegistry();
  const sharedWorkspaces = await createWorkspaces({ store }).catch(() => createWorkspaces());
  // The stored record has one active project for the whole browser. Here "active" is the one open in this tab.
  const tabProject = createTabProject(sharedWorkspaces);
  const workspaces = { ...sharedWorkspaces, getActive: tabProject.get };
  const searchIndex = docStore ? createIndex({ docStore, storage: store, extractPdfText, workspaces }) : null;
  const documentOpener = documents
    ? createDocumentOpener({
        documents,
        docStore,
        fs,
        fileHandlers,
        workspaces,
        openInApp: async ({ appId, path, mode, placement, page, line, workspaceId }) => {
          if (placement !== 'window' && workspaceId && shell) {
            await shell.showDocument({ workspaceId, path, appId, placement, page, line, mode });
          } else if (!openFileInApp(appId, await fs.stat(path), { writable: mode !== 'read', page, line })) {
            throw new Error(`${appId} is not installed. Look for it in the App Library.`);
          }
        },
      })
    : null;
  if (fs && typeof fs.subscribe === 'function' && documentOpener) {
    fs.subscribe((event) => {
      if (event?.type === 'move' && event.fromPath && event.path) documentOpener.followMove(event.fromPath, event.path);
    });
  }
  /**
   * The one way to open a file. Callers that act for an app or an agent name their project and cannot
   * leave it. Without one, the file opens in the project it belongs to, or in a window.
   */
  async function openDocument(input) {
    if (!documentOpener) throw Object.assign(new Error('Files are unavailable in this browser.'), { code: 'unavailable' });
    const holds = (workspace) => workspace?.roots.some((root) => isWithinPath(input.path, root));
    const active = workspaces.getActive();
    const workspace = input.workspaceId ? { id: input.workspaceId } : holds(active) ? active : workspaces.list().find(holds);
    const opened = await documentOpener.openDocument({ ...input, workspaceId: workspace?.id });
    documents.revoke(opened.sessionId); // The app gets a handle of its own.
    return opened;
  }
  const showFileHistory = history && ((path) => showHistory({ history, fs, path })
    .then((restored) => { if (restored) setNote(`Restored an earlier version of ${restored.name}.`); })
    .catch((err) => setNote(err?.message || 'Could not open earlier versions.')));
  const grants = createGrants();
  const dispatcher = createDispatcher({
    grants,
    confirm: ({ tool, targets, caller, signal }) => showConfirmDialog({
      title: `Allow ${caller.name || 'an agent'} to run ${tool.replace(/^command:/, '')}?`,
      message: targets.length ? `It can change: ${targets.join(', ')}` : 'It can make changes.',
      confirmLabel: 'Allow',
      signal,
    }),
  });
  const proposals = docStore ? createProposalStore({ storage: store, docStore, fs, grants, workspaces, audit: dispatcher.audit }) : null;
  const getGrantedRoots = (caller, ws) => grants.list({ callerId: caller.id, workspaceId: ws.id })
    .map((grant) => grant.root)
    .filter((root) => ws.roots.some((workspaceRoot) => isWithinPath(root, workspaceRoot)));
  registerWorkspaceTools(dispatcher, {
    docStore, workspaces, searchIndex, extractPdfText, getGrantedRoots, proposals, searchContent: searchIndex?.searchContent?.bind(searchIndex),
  });
  if (proposals) {
    void proposals.reconcile().catch((err) => console.warn('Could not check interrupted changes', err));
    createProposalPrompt({
      proposals,
      // The review shows every change; its answer settles the proposal. "Later" leaves it in the Agent's Review tab.
      ask: ({ proposal, signal }) => reviewProposed(proposal.id, { signal }).then(() => undefined),
      onError: (err) => setNote(err?.message || 'The change could not be made.'),
    });
  }
  const agentPane = proposals ? createAgentPane({
    storage: store, dispatcher, workspaces, grants, proposals,
    // The scripted provider is for tests and demos. Nobody meets it by accident.
    providers: createProviderRegistry({ store, extra: wantsScriptedAgent() ? [createFixtureProvider({ stepDelayMs: 300 })] : [] }),
    openDocument,
  }) : null;

  const platform = createAppPlatform({
    store, catalog, documents, docStore, fileHandlers, grants, dispatcher, workspaces,
    suggestApp: suggestAppForFile,
    broadcast: globalThis.BroadcastChannel ? new BroadcastChannel('phygineer-packages') : null,
    shell: {
      // For a command. The window the person was in stays in front.
      openApp(slug) {
        const before = wmRef.getFocusedId();
        stayInPane = true;
        let win;
        try {
          win = wmRef.getWindow(slug) ?? openApp(slug);
        } finally {
          stayInPane = false;
        }
        if (before && before !== slug) wmRef.getWindow(before)?.focus();
        return win;
      },
      getWindow: (slug) => wmRef?.getWindow(slug) ?? null,
      /** Project tabs with this app. Closing asks about unsaved work; the tabs come back with the app's next version. */
      closeTabs: (slug) => shell?.closeAppTabs(slug) ?? true,
      refreshTabs: (slug) => shell?.refreshAppTabs(slug),
      refreshCatalog: () => { if (booted) refreshCatalogViews(); },
      trash: (path) => fs?.remove(path).catch((err) => { if (err?.code !== 'ENOENT') console.warn(err); }),
      ask: askCapability,
    },
  });
  const packages = platform.registry;
  /** A run that no longer exists, such as a job from before a reload, may change its own project once a person approves. */
  const authorizeRun = ({ runId, workspaceId }) => {
    const roots = workspaces.get(workspaceId)?.roots ?? [];
    grants.sync({ callerId: runId, workspaceId, roots, access: 'write' });
  };
  function reviewProposed(id, { signal } = {}) {
    return reviewChanges({
      proposals, id, signal,
      // An outside agent keeps the access it was paired with, and nothing more.
      authorize: (proposal) => { if (proposal.origin?.kind !== 'mcp') authorizeRun(proposal); },
      readText: async (path) => new TextDecoder().decode((await docStore.read(path)).bytes),
    });
  }
  const jobProposals = proposals && {
    list: proposals.list,
    create(input) {
      authorizeRun(input);
      return proposals.create(input);
    },
  };
  const getProposals = () => jobProposals;
  const jobs = fs ? createJobs({ store }) : null;
  if (jobs) registerWorkflows(jobs, { fs, extractPdfText, getProposals, largeFiles: Boolean(blobs) });
  // Cleaning up large files reads the whole file list, so it waits until the desktop is up.
  if (store) {
    (window.requestIdleCallback ?? setTimeout)(async () => {
      try {
        const { damaged } = await recoverBlobs({ store, blobs });
        if (damaged.length) {
          storageProblems.push({
            code: 'damaged', title: 'Some files lost their contents', message: `The browser removed the data of ${damaged.slice(0, 5).join(', ')}${damaged.length > 5 ? ' and others' : ''}.`,
            steps: ['Restore them from a backup.', 'Turn on protection below to prevent this.'],
          });
          setNote('Some files lost their contents. Open Storage and recovery from search.', { stay: true });
        }
        await history.prune();
      } catch (err) {
        console.warn('Could not clean up file storage', err);
      }
    });
  }
  let indexedRootsKey = null;
  function refreshSearchIndex() {
    const listed = [...new Set(workspaces.list().flatMap((workspace) => workspace.roots))].sort();
    const roots = listed.length ? listed : ['/'];
    const key = JSON.stringify(roots);
    if (!searchIndex || key === indexedRootsKey) return;
    indexedRootsKey = key;
    void searchIndex.ready().then(() => searchIndex.rebuild({ roots })).catch(() => { indexedRootsKey = null; });
  }
  workspaces.subscribe(refreshSearchIndex);
  refreshSearchIndex();

  /** The folder on disk was connected, lost, or changed by another program. */
  function onDiskChange() {
    clearTimeout(diskTimer);
    diskTimer = setTimeout(() => {
      for (const win of wmRef?.getWindows() ?? []) wmRef.getWindow(win.id)?.notifyDisk?.();
      shell?.forEachFrame((handle) => handle.notifyDisk());
      void shell?.refreshProject();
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
    shell?.forEachFrame((handle) => handle.notifyFilesChanged());
  }
  let runAgentCall = null;
  let tools = null; // Search, shortcuts and notifications; made once the desktop is.
  const agent = createAgentBridge({
    store,
    onPairRequest(req) {
      const workspace = req.scope ? null : tabProject.get();
      tools?.askOutside(`${req.agent_name || 'An agent'} wants to connect`, 'Open Phygineer to answer.');
      showPairingDialog({
        agentName: req.agent_name,
        workspaceName: workspace?.name,
        appsTitle: req.scope_title ?? null,
        onApprove: ({ code, accessLevel }) => agent.approvePairing({ code, accessLevel, workspace }),
        onDismiss: () => agent.dismissPairRequest(),
      });
    },
    async onToolCall(payload, meta) {
      const refused = refusedByScope(payload, agent.getState(), (slug) => catalog.apps.find((app) => app.slug === slug)?.category);
      if (refused) throw new Error(refused);
      if (mcpAccess.handles(payload)) return mcpAccess.call(payload, meta);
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
  const mcpAccess = createMcpAccess({ grants, workspaces, dispatcher, getState: agent.getState });
  // Runs on every change, so an agent the user removes loses its project access at once.
  const syncAgentAccess = () => void mcpAccess.sync().catch((err) => console.warn('Could not update agent access', err));
  agent.subscribe(syncAgentAccess);
  workspaces.subscribe(syncAgentAccess);
  // An agent signing in lands here with ?connect=<request>. Ask the user, then send the browser
  // back to the agent; this tab never starts a bridge of its own, so an open desktop tab keeps it.
  const connectRequest = parseConnectRequest(window.location.search);
  if (connectRequest) {
    void runConnectFlow({ store, request: connectRequest, workspace: workspaces.getActive(), notify: setNote }).then((leaving) => {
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

  await platform.load().catch((err) => console.warn('Could not load installed apps', err));
  indexCatalog();

  const visitSubs = createVisitSubscriptions();
  let keepBanner = null;
  let keepBannerSlug = null;
  let dock = null;
  let drawer = null;
  let phone = null;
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
    // Home and projects cover the windows, so their apps are not what the address should name.
    const target = resolveWindowRoute(wm?.isShellOverlay() ? [] : windows, catalogSlugs);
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

  let layoutTimer;
  let restoringWorkspace = false;

  function saveWorkspaceSoon() {
    if (!booted || restoringWorkspace) return;
    const workspace = tabProject.get();
    if (!workspace) return;
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      if (tabProject.get()?.id === workspace.id && !restoringWorkspace) {
        void workspaces.update(workspace.id, { layout: currentProjectLayout() }).catch(console.warn);
      }
    }, 120);
  }

  function currentProjectLayout() {
    const layout = wm.captureLayout();
    layout.windows = layout.windows.filter((win) => catalogBySlug.has(win.slug));
    return captureLayout(layout);
  }

  const wm = createWindowManager({
    root: desktopRoot,
    state,
    dockEl,
    getDockTarget: (id) => dock?.getTargetElement(id) ?? null,
    onChange: (windows) => {
      saveWorkspaceSoon();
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

  const openApp = (slug, { fromRoute = false, placement = null } = {}) => {
    const app = catalogBySlug.get(slug);
    if (!app) return null;
    drawer?.close();
    clearNote();

    if (fromRoute && visitSubs.add(app.slug, state.get().subscribed)) {
      showKeepBanner(app);
    }

    historyMode = booted && !handlingPopstate ? 'push' : 'replace';
    revealDesktop();
    return openAppWindow({
      ...appOptions(app),
      wm,
      startMaximized: placement ? undefined : state.get().settings.appearance?.maximizeApps !== false,
      placement,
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

  /** What every app gets, in a window or in a project tab. */
  function appOptions(app, workspaceId = null) {
    return {
      onFilesChanged: () => wm.getWindow(FILES_WINDOW_ID)?.refresh?.(),
      onOpenIn: (slug, record) => openFileInApp(slug, record),
      onShortcut: (id) => tools?.run(id),
      onNotice: (notice) => tools?.appNotice(app.slug, notice),
      onJob: (value, info) => tools?.appJob(app.slug, value, info),
      disk,
      documents: platform.documentsFor(app),
      onChooseOpen: async ({ suggestedName }) => {
        const path = await showPromptDialog({ title: 'Open document', label: 'File path', initialValue: suggestedName || '' });
        return path ? { path } : null;
      },
      onChooseSaveAs: async ({ suggestedName }) => {
        const root = (workspaces.get(workspaceId) ?? workspaces.getActive())?.roots[0] || '/';
        const path = await showPromptDialog({
          title: 'Save document as', label: 'File path',
          initialValue: root.replace(/\/$/, '') + '/' + (suggestedName || 'Untitled.md'),
        });
        if (!path) return null;
        const taken = await fs.stat(path).catch(() => null);
        if (taken && !(await showConfirmDialog({
          title: `Replace ${taken.name}?`, message: `${path} already exists. Its contents will be replaced.`, confirmLabel: 'Replace', danger: true,
        }))) return null;
        return { path };
      },
      /** A built-in app opened in a project works on that project's folder. Any other app has to be allowed to. */
      onChooseFolder: async () => {
        const workspace = workspaceId ? workspaces.get(workspaceId) : null;
        if (workspace) {
          const folder = { path: workspace.roots[0], title: workspace.name, workspaceId: workspace.id };
          if (!getAppLoader(app.slug)) return folder;
          return (await showConfirmDialog({
            title: `Let ${app.title} use the files in ${workspace.name}?`,
            message: `It can read, change and delete everything in ${folder.path}.`,
            confirmLabel: 'Allow',
          })) ? folder : null;
        }
        const path = await showPromptDialog({
          title: `Let ${app.title} use a folder`, label: 'Folder path', initialValue: workspaces.getActive()?.roots[0] || '/Projects',
        });
        if (!path) return null;
        const record = await fs.stat(path).catch(() => null);
        if (record?.type !== 'folder') throw Object.assign(new Error(`There is no folder at ${path}.`), { code: 'not_found' });
        return { path: record.path };
      },
      async onHostRequest(type, data) {
        if (type === 'os.installApp' && !app.packaged && !getAppLoader(app.slug)) {
          if (shell) shell.nav.navigate('library');
          else if (!wm.getWindow(libraryPane.id)) toggleLibrary();
          void libraryPane.install(new File([data.bytes], String(data.name || 'app.zip'), { type: 'application/zip' }));
          return { ok: true };
        }
        // An app someone installed needs the same permission here as for opening a document.
        if (app.packaged) await platform.documentsFor(app).ensure(type === 'os.fileSource' ? 'documents.write' : 'documents.read');
        else if (getAppLoader(app.slug)) throw Object.assign(new Error('This app cannot use project files.'), { code: 'denied' });
        return appRequests(type, data, workspaceId);
      },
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
    };
  }

  const appRequests = createAppRequests({
    fs, workspaces, openDocument,
    insertText: (workspaceId, text) => shell?.insertText(workspaceId, text) || Boolean(wm.getWindow('notes')?.insertText(text) ?? false),
    async addAgentContext(item) {
      if (!agentPane) throw Object.assign(new Error('The agent is not available.'), { code: 'unavailable' });
      await agentPane.addContext(item);
      if (shell?.nav.getPane() === 'project') shell.nav.navigate('project', { workspaceId: item.workspaceId, agent: true });
      return { ok: true };
    },
  });

  const openTabApp = (slug, host, tab) => {
    const app = catalogBySlug.get(slug);
    if (!app) return null;
    const handle = openAppWindow({ ...appOptions(app, tab.workspaceId), wm: host, onDirty: (_id, dirty) => tab.onDirty(dirty) });
    const give = handle.openFile;
    // An installed app may first have to be allowed to read documents, in a tab as in a window.
    handle.openFile = (record, options) => platform.deliverFile(app, { openFile: give }, record, options).catch((err) => setNote(err.message));
    return handle;
  };

  /** Windows live on the desktop, so bring it forward when one opens. Restoring a project does not. */
  function revealDesktop() {
    if (shell && !stayInPane && !restoringWorkspace && shell.nav.getPane() !== 'desktop') shell.nav.navigate('desktop', {}, { quiet: true });
  }

  /** Open a file in an app window on the desktop. */
  const openFileInApp = (appSlug, fileRecord, { writable = false, placement = null, page, line } = {}) => {
    const win = openApp(appSlug, { placement });
    if (win && typeof win.openFile === 'function') {
      const app = catalogBySlug.get(appSlug);
      void platform.deliverFile(app, win, fileRecord, { writable, page, line }).catch((err) => setNote(err.message));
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
    const covered = wm.isShellOverlay();
    revealDesktop();
    const existing = wm.getWindow(FILES_WINDOW_ID);
    if (existing) {
      if (existing.isMinimized()) {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.restore();
      } else if (!covered && wm.getFocusedId() === FILES_WINDOW_ID) {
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
      openDocument,
      fileHandlers,
      searchContent: searchIndex?.searchContent?.bind(searchIndex),
      workspaces,
      onFileHistory: showFileHistory,
      defaultAppFor: platform.defaults.resolve,
    });
  };

  const toggleStore = (category = null) => {
    drawer?.close();
    const covered = wm.isShellOverlay();
    revealDesktop();
    const existing = wm.getWindow(STORE_WINDOW_ID);
    if (existing) {
      if (existing.isMinimized()) {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.restore();
        if (category) existing.setCategory?.(category);
      } else if (!covered && wm.getFocusedId() === STORE_WINDOW_ID && !category) {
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

  /** Read everything again after a restore, in this tab or another one. */
  function afterRestore() {
    void reloadMadeApps();
    void packages.load().then(refreshCatalogViews);
    void workspaces.reload().then(() => {
      tabProject.set(sharedWorkspaces.getActive()?.id);
      return restoreProject(tabProject.get());
    });
    void jobs?.wake();
    applyThemeToDocument(state.get().settings.theme);
    void applyWallpaper(state.get().settings.wallpaper);
    wm.getWindow(FILES_WINDOW_ID)?.refresh?.();
  }
  if (store && typeof BroadcastChannel === 'function') {
    new BroadcastChannel(RESTORE_CHANNEL).addEventListener('message', async ({ data }) => {
      if (data?.from === RESTORE_TAB_ID) return;
      if (data?.mode !== 'full') { void workspaces.reload(); return; } // A project was added. Nothing else changed.
      const restored = await loadState(store);
      await state.update(() => restored); // Or this tab would save its old settings over the restored ones.
      afterRestore();
      setNote('A backup was restored in another tab. Reload this tab before you continue.', { stay: true });
    });
  }

  const jobsPane = jobs && createJobsPane({
    jobs, workspaces, fs, note: setNote, hasProposals: () => Boolean(getProposals()),
    openProposal: reviewProposed,
    openPath: (path, { kind }) => (kind === 'folder' ? show(FILES_WINDOW_ID, toggleFiles)?.reveal(path) : tools.openPath(path)),
  });
  const storagePane = store && createStoragePane({
    store, blobs, state, workspaces, disk, afterRestore, problems: () => storageProblems, getApps: () => [...catalogSlugs],
  });
  jobs?.subscribe(({ reason, job }) => {
    // Only the tab that ran the job tells about it.
    if ((reason !== 'done' && reason !== 'failed') || !tools || wm.getFocusedId() === 'jobs') return;
    const title = findWorkflow(job.type)?.title ?? 'Job';
    tools.add(reason === 'done' ? { title: `${title}: done`, body: 'Open Jobs to see the results.' } : { title: `${title}: failed`, body: job.error.message, kind: 'error' });
  });
  const showJobs = jobsPane && (() => (shell ? shell.nav.navigate('jobs') : openPaneWindow(wm, jobsPane)));
  const showStorage = storagePane && (() => {
    revealDesktop();
    return openPaneWindow(wm, storagePane);
  });

  const toggleSettings = (initialSection = null) => {
    drawer?.close();
    const covered = wm.isShellOverlay();
    revealDesktop();
    const existing = wm.getWindow(SETTINGS_WINDOW_ID);
    if (existing) {
      if (existing.isMinimized()) {
        historyMode = booted && !handlingPopstate ? 'push' : 'replace';
        existing.restore();
        if (initialSection) existing.selectSection?.(initialSection);
      } else if (!covered && wm.getFocusedId() === SETTINGS_WINDOW_ID && !initialSection) {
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
      blobs,
      replayIntro,
      initialSection: initialSection || 'general',
      persistencePromise,
      onAfterImport: afterRestore,
      onOpenRecovery: showStorage,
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
    onToggleFiles: () => (shell && wm.isShellOverlay() ? shell.nav.navigate('files') : toggleFiles()),
    onToggleStore: () => toggleStore(),
    onToggleSettings: () => toggleSettings(),
    onGoToDesktop: (n) => tools?.changeDesktop(n),
    onMoveToDesktop: (id, n) => tools?.sendWindow(n, id),
    onToggleHome: () => shell?.openHome(),
    onToggleProjects: () => { void shell?.openProject(); },
    onToggleAgent: () => shell?.openAgent(),
    onToggleSwitcher: () => shell?.openSwitcher(),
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
  const show = (id, toggle) => (!wm.isShellOverlay() && wm.getFocusedId() === id && !wm.getWindow(id)?.isMinimized() ? wm.getWindow(id) : toggle());
  const setTheme = async (theme) => {
    const next = await state.update((draft) => {
      draft.settings = applyThemeSetting(draft.settings, theme);
    });
    applyThemeToDocument(next.settings.theme);
    return next.settings.theme;
  };
  async function restoreProject(project) {
    if (!project) return;
    restoringWorkspace = true;
    try {
      wm.goToDesktop(project.layout.desktop);
      let focused = null;
      const windows = [...project.layout.windows].sort((left, right) => left.z - right.z);
      for (const entry of windows) {
        if (!catalogBySlug.has(entry.appId)) {
          setNote('Missing app: ' + entry.appId);
          continue;
        }
        const record = entry.path ? await fs?.stat(entry.path).catch(() => null) : null;
        if (entry.path && !record) setNote('Reconnect or locate ' + entry.path);
        const win = record
          ? openFileInApp(entry.appId, record, { writable: true, placement: entry })
          : openApp(entry.appId, { placement: entry });
        if (!win) continue;
        if (entry.minimized) win.minimize();
        if (entry.focused) focused = win.id;
      }
      if (focused) wm.focus(focused);
    } finally {
      restoringWorkspace = false;
    }
  }

  async function activateProject(project) {
    const previous = tabProject.get();
    if (previous?.id === project.id) {
      saveWorkspaceSoon();
      return true;
    }
    clearTimeout(layoutTimer);
    if (previous) await workspaces.update(previous.id, { layout: currentProjectLayout() });
    restoringWorkspace = true;
    try {
      for (const win of wm.getWindows()) {
        if ((catalogBySlug.has(win.slug) || win.id === 'agent-workbench') && !await wm.requestClose(win.id)) return false;
      }
      await workspaces.setActive(project.id);
      await restoreProject(project);
      return true;
    } finally {
      restoringWorkspace = false;
    }
  }

  function openWorkbench(project) {
    if (shell) return shell.nav.navigate('agent', { workspaceId: project.id });
    const id = 'agent-workbench';
    const existing = wm.getWindow(id);
    if (existing) { existing.focus(); return existing; }
    const content = document.createElement('div');
    content.className = 'os-workbench-content';
    const unmount = agentPane.mount(content, { workspaceId: project.id });
    return wm.open({ id, title: 'Agent', icon: 'bolt', content, width: 1000, height: 700, showShare: false, onClose: unmount });
  }

  function pairWorkspace(workspace) {
    return showPairingDialog({
      workspaceName: workspace.name,
      onApprove: ({ code, accessLevel }) => agent.approvePairing({ code, accessLevel, workspace }),
    });
  }

  const desktopId = docStore ? await getOrCreateDesktopId(store) : null;
  const companion = docStore ? createCompanion({
    docStore, workspaces, project: tabProject, desktopId,
    onEvent(event) {
      if (event.type === 'clip.waiting') tools?.add({ title: 'A clip needs a project', body: event.text });
      else setNote(event.text);
    },
  }) : null;
  const libraryPane = createLibraryPane({
    platform, catalog, openApp,
    getWorkspace: tabProject.get,
    companion: companion ? { mount: (el) => mountCompanionPanel(el, companion) } : null,
    favorites: {
      has: (slug) => state.get().pinned.includes(slug),
      toggle: (slug) => state.update((draft) => (draft.pinned.includes(slug) ? unpinApp(draft, slug) : pinApp(applySubscribe(draft, slug), slug))),
      subscribe: (fn) => state.subscribe((event) => { if (event.state.pinned.join() !== event.prevState.pinned.join()) fn(); }),
    },
    files: {
      async list(workspace, slug) {
        const handlers = fileHandlers.list().filter((handler) => handler.appId === slug);
        const files = (await Promise.all(workspace.roots.map((root) => fs.search('/', { dir: root, limit: 500 })))).flat().filter((file) => file.type !== 'folder');
        return files.sort((a, b) => matchFileHandlers(b, handlers).length - matchFileHandlers(a, handlers).length || a.path.localeCompare(b.path)).map((file) => file.path);
      },
      readText: async (path) => new TextDecoder().decode((await docStore.read(path)).bytes),
    },
    onInstalled: (record) => subscribeApp({ state, slug: record.storageSlug }),
    importMadeApp: madeApps.importFile,
  });
  // A pane of the shell. If the shell could not start, it gets a window.
  function toggleLibrary() {
    drawer?.close();
    if (shell) return void shell.nav.navigate(shell.nav.getPane() === 'library' ? 'home' : 'library');
    const existing = wm.getWindow(libraryPane.id);
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      else if (wm.getFocusedId() === libraryPane.id) existing.minimize();
      else existing.focus();
      return existing;
    }
    const content = document.createElement('div');
    content.className = 'os-library-window';
    const unmount = libraryPane.mount(content, {});
    return wm.open({ id: libraryPane.id, title: libraryPane.title, icon: libraryPane.icon, content, width: 940, height: 640, showShare: false, onClose: unmount });
  }
  dockEl.querySelector('[data-dock-action="library"]')?.addEventListener('click', toggleLibrary);

  tools = createDesktopTools({
    wm, state, store, fs, catalog, dockEl, phone, searchIndex, workspaces,
    desktopActions: {
      openApp,
      openFileInApp,
      openDocument,
      showFiles: () => show(FILES_WINDOW_ID, toggleFiles),
      showProjects: docStore ? () => openProjects({
        wm, workspaces, fs, activate: activateProject, openWorkbench, pair: pairWorkspace,
        showFiles: () => show(FILES_WINDOW_ID, toggleFiles), note: setNote,
      }) : null,
      showLibrary: store ? () => show(libraryPane.id, toggleLibrary) : null,
      defaultAppFor: platform.defaults.resolve,
      showJobs,
      showStorage,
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

  let shellHost = document.getElementById('os-shell');
  if (!shellHost) {
    shellHost = document.createElement('section');
    shellHost.id = 'os-shell';
    shellHost.className = 'os-shell';
    desktopRoot.insertAdjacentElement('afterend', shellHost);
  }
  shell = await startShell({
    host: shellHost,
    workspaces,
    fs,
    wm,
    dock,
    note: setNote,
    openDocument,
    openTabApp,
    openSettings: (section) => toggleSettings(section),
    activateProject,
    async inspectPath(path) {
      const record = await fs.stat(path).catch((err) => (err?.code === 'ENOENT' ? null : { offline: true }));
      return { exists: Boolean(record), mounted: !record?.offline };
    },
    getApps: () => [...catalogSlugs],
    panes: {
      files: fs && {
        title: 'Files',
        icon: 'folder',
        mount(el, ctx) {
          const view = createFilesPane({
            fs, catalog, state, fileHandlers, workspaces, openDocument, openFileInApp,
            searchContent: searchIndex?.searchContent?.bind(searchIndex),
            defaultAppFor: platform.defaults.resolve,
            onFileHistory: showFileHistory,
            initialPath: ctx.params.path || workspaces.getActive()?.roots[0] || '/',
          });
          return view.mount(el);
        },
      },
      agent: agentPane && {
        title: agentPane.title,
        icon: agentPane.icon,
        mount(el, ctx) {
          const workspaceId = ctx.workspaceId ?? ctx.params?.workspaceId ?? workspaces.getActive()?.id;
          // What a model cites can only be opened inside its own project.
          return agentPane.mount(el, { ...ctx, workspaceId, openDocument: (input) => openDocument({ ...input, workspaceId }) });
        },
      },
      jobs: jobsPane,
      library: store && {
        title: libraryPane.title,
        icon: libraryPane.icon,
        keep: true, // An install or a search is still there after a look at something else.
        mount: (el, ctx) => {
          el.classList.add('os-library-window');
          const unmount = libraryPane.mount(el, { ...ctx, ...ctx.params });
          return () => { unmount?.(); el.classList.remove('os-library-window'); };
        },
      },
    },
    more: [
      ...(showStorage ? [{ id: 'storage', label: 'Storage and recovery', open: showStorage }] : []),
      { id: 'settings', label: 'Settings', open: () => toggleSettings() },
      { id: 'search', label: 'Search everything', open: () => tools.run('search') },
    ],
    initialRouteName: initialStoreCategory ? 'app' : initialRoute.name,
  }).catch((error) => {
    console.warn('Could not start Home shell', error);
    return null;
  });
  document.querySelector('[data-phone-action="home"]')?.addEventListener('click', (event) => {
    if (!shell) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    shell.openHome();
  }, true);

  if (!connectRequest) await restoreProject(workspaces.getActive()).catch(console.warn);
  if (companion && !connectRequest) void companion.start().catch(console.warn);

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
    callAppTool: async (slug, method, args, { openApp: mayOpen = false } = {}) => {
      const win = wm.getWindow(slug) ?? (mayOpen ? openApp(slug) : null);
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
        if (documentOpener) {
          const opened = await openDocument({ path, appId: slug, mode: 'readwrite', placement: 'window' });
          return { opened: record.path, app: opened.appId, sessionId: opened.sessionId };
        }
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
      'backup.export': async () => exportBackup(requireStore(), { blobs }),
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
  document.documentElement.dataset.started = 'true';
  releaseDockClicks();
  if (storageProblems.length) setNote(`${storageProblems[0].title}. Open Storage and recovery from search.`, { stay: true });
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

boot().catch((err) => {
  releaseDockClicks(); // Some buttons may work even so.
  throw err;
});
