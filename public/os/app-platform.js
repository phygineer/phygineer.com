/*
 * Joins installed apps to the desktop: their grants, documents, commands and windows. The registry
 * (packages.js) decides; this carries it out. boot.js makes one. No DOM: the shell passes in what
 * it takes to open windows and ask questions.
 */
import { createDefaultHandlers } from './app-handlers.js';
import { createPackageRegistry } from './packages.js';

const GRANT_MS = 10 * 60 * 1000; // One command run. The next one asks for fresh grants.

const CAPABILITIES = {
  'documents.read': ['Read documents', 'Files you open with it, and files in the project that you point a command at.'],
  'documents.write': ['Change documents', 'Save files you open with it, and propose file changes that you review first.'],
};
export function describeCapability(id) {
  const [title, detail] = CAPABILITIES[id] ?? [id, 'This desktop does not offer this. Allowing it gives the app nothing.'];
  return { id, title, detail, supported: Object.hasOwn(CAPABILITIES, id) };
}

const denied = (title, id) => Object.assign(new Error(`${title} is not allowed to: ${describeCapability(id).title.toLowerCase()}. You can change this in App Library.`), { code: 'denied' });

/**
 * The document service as one installed app sees it: every call checks its capabilities as they are
 * now. `ask` runs once for a capability nobody has answered yet; a "no" is remembered.
 */
export function createGatedDocuments({ documents, registry, appId, ask = async () => false }) {
  const title = () => registry.get(appId)?.activeManifest.title ?? 'This app';
  async function need(permission) {
    const state = registry.permissionState(appId, permission);
    if (state === 'granted') return;
    if (state === 'undecided') {
      const allowed = await ask({ appId, title: title(), capability: describeCapability(permission) });
      await registry.setPermission(appId, permission, allowed === true);
      if (allowed === true) return;
    }
    throw denied(title(), permission);
  }
  const require = (permission) => { if (registry.permissionState(appId, permission) !== 'granted') throw denied(title(), permission); };
  return {
    ...documents,
    async open(instanceId, path, mode) {
      await need('documents.read');
      // Without the right to write, the file still opens, for reading.
      const writable = mode === 'readwrite' && registry.permissionState(appId, 'documents.write') === 'granted';
      return documents.open(instanceId, path, writable ? 'readwrite' : 'read');
    },
    async read(instanceId, handle) { require('documents.read'); return documents.read(instanceId, handle); },
    async save(instanceId, handle, data, options) { require('documents.write'); return documents.save(instanceId, handle, data, options); },
    async saveAs(instanceId, data, options) { await need('documents.write'); return documents.saveAs(instanceId, data, options); },
    ensure: need,
  };
}

/**
 * shell: { openApp(slug), getWindow(slug), refreshCatalog(), trash(path), ask({ appId, title, capability }) }
 */
export function createAppPlatform({ store, catalog, documents, docStore, fileHandlers, grants, dispatcher, workspaces, suggestApp, shell, broadcast = null, now = () => Date.now() }) {
  const gates = new Map();
  const packageHandlers = new Map();
  let recovered = [];

  const registry = createPackageRegistry({
    store, catalog, dispatch: dispatcher, broadcast, nowMs: now,
    documents: {
      registerFileHandler({ appId, slug, title, mime, extensions, command }) {
        const handlers = [...(packageHandlers.get(appId) ?? []), { appId: slug, title, mimeTypes: [mime], extensions, command }];
        packageHandlers.set(appId, handlers);
        fileHandlers.register(appId, handlers);
      },
      unregisterFileHandlers(appId) {
        packageHandlers.delete(appId);
        fileHandlers.unregister(appId);
      },
    },
    getGrants: (appId) => grants.list({ callerId: appId }),
    /** Turn what the person allowed into grants on this project's folders, and nothing wider. */
    async prepareGrants({ appId, workspaceId }) {
      grants.revoke({ callerId: appId, workspaceId });
      const record = registry.get(appId);
      const workspace = workspaces.get(workspaceId);
      if (!record || !workspace) return;
      const write = record.grantedPermissions.includes('documents.write');
      if (!write && !record.grantedPermissions.includes('documents.read')) return;
      for (const root of workspace.roots) grants.grant({ callerId: appId, workspaceId, root, access: write ? 'write' : 'read', expiresAt: now() + GRANT_MS });
    },
    readRevision: async (path) => {
      try {
        return (await docStore.stat(path))?.rev ?? null;
      } catch (err) {
        if (err?.code === 'not_found') return null;
        throw err;
      }
    },
    async onExecuteCommand({ slug, command, effect, args, paths, workspaceId }) {
      const win = shell.openApp(slug);
      if (!win?.callSim) throw Object.assign(new Error('The app could not be opened.'), { code: 'unavailable' });
      // The app gets handles, never the right to read by path. Commands only ever read.
      const opened = [];
      for (const path of paths) opened.push(await documents.open(win.appInstanceId, path, 'read'));
      return win.callSim(command, [args, { command, effect, workspaceId, documents: opened, document: opened[0] ?? null }]);
    },
  });
  const defaults = createDefaultHandlers({ store, fileHandlers, suggest: suggestApp });

  registry.subscribe((event) => {
    if (event.type === 'loaded') { shell.refreshCatalog(); return; }
    // Take the grants away first, then the window that may still hold a document.
    if (event.lost?.length || event.type !== 'permissions') grants.revoke({ callerId: event.id });
    const win = shell.getWindow(event.slug);
    if (event.type === 'uninstalled') {
      gates.delete(event.id);
      win?.close();
      if (event.removeData) void shell.trash(`/apps/${event.slug}`);
      void defaults.prune();
    } else if (event.type === 'updated' || event.type === 'rolled-back') {
      win?.close(); // Its next window runs the current version.
      void defaults.prune();
    } else if (event.lost?.length) void win?.reloadApp?.(); // Closes its handles and forgets what it read.
    shell.refreshCatalog();
    if (event.lost?.length || event.type !== 'permissions') shell.refreshTabs?.(event.slug);
  });

  const platform = {
    registry,
    defaults,
    proposals: registry.proposals,
    listCommands: registry.listCommands,
    invokeCommand: registry.invokeCommand,
    get recovered() { return recovered; },
    async load() {
      await defaults.load().catch(() => {});
      ({ recovered } = await registry.load());
      for (const item of recovered) if (item.action === 'completed_uninstall' && item.removeData) void shell.trash(`/apps/${item.slug}`);
      return recovered;
    },
    /** The document service to give an app's window: gated for installed apps, plain for the rest. */
    documentsFor(app) {
      if (!app?.packaged || !documents) return documents;
      if (!gates.has(app.packageId)) gates.set(app.packageId, createGatedDocuments({ documents, registry, appId: app.packageId, ask: shell.ask }));
      return gates.get(app.packageId);
    },
    /** Hand a file to an app. An installed app may first have to be allowed to read documents. */
    async deliverFile(app, win, record, { writable = false, ...at } = {}) {
      if (!app?.packaged) return win.openFile(record, { writable, ...at });
      await platform.documentsFor(app).ensure('documents.read');
      return win.openFile(record, { writable: writable && registry.permissionState(app.packageId, 'documents.write') === 'granted', ...at });
    },
    /** An app that is about to change must not be in the middle of someone's work. */
    async closeForChange(slug) {
      const win = shell.getWindow(slug);
      if (win && !await win.requestClose()) return false;
      if (!await (shell.closeTabs?.(slug) ?? true)) return false;
      // Closing is animated. The old version should be gone before the new one opens.
      for (let i = 0; i < 40 && win?.element?.isConnected; i++) await new Promise((resolve) => setTimeout(resolve, 50));
      return true;
    },
  };
  return platform;
}
