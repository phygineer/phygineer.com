/*
 * Which app opens a file. Handlers live in the registry of documents.js; this keeps the person's
 * choice per file extension and finds the app for a file. Pure module: no DOM.
 * App ids here are the catalog's slugs, as openDocument() takes them.
 */
import { DESKTOP } from './keys.js';

export const DEFAULT_HANDLERS_KEY = 'desktop:default-handlers';

export function extensionOf(record) {
  const name = String(record?.name || record?.path || '').split('/').pop();
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : '';
}

/** `fileHandlers` is createFileHandlerRegistry(); `suggest` is the desktop's own guess for a file. */
export function createDefaultHandlers({ store = null, fileHandlers, suggest = () => null } = {}) {
  let choices = {};
  const listeners = new Set();
  const forExtension = (extension) => {
    const seen = new Map();
    for (const handler of fileHandlers.list()) if (handler.extensions.includes(extension)) seen.set(handler.appId, { appId: handler.appId, title: handler.title });
    return [...seen.values()];
  };
  async function save() {
    await store?.set(DESKTOP, DEFAULT_HANDLERS_KEY, { ...choices });
    for (const fn of listeners) fn();
  }
  return {
    async load() {
      const raw = await store?.get(DESKTOP, DEFAULT_HANDLERS_KEY);
      choices = Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {})
        .filter(([extension, appId]) => /^\.[a-z0-9]{1,16}$/.test(extension) && typeof appId === 'string'));
    },
    /** The app for a file: the person's choice, then the desktop's guess, then any app that can. */
    resolve(record) {
      const extension = extensionOf(record);
      const chosen = Object.hasOwn(choices, extension) ? choices[extension] : null;
      if (chosen && forExtension(extension).some((app) => app.appId === chosen)) return chosen;
      return suggest(record) ?? fileHandlers.match(record)[0]?.appId ?? null;
    },
    /** Every file type an app can open, for the settings list. */
    types() {
      const extensions = [...new Set(fileHandlers.list().flatMap((handler) => handler.extensions))].sort();
      return extensions.map((extension) => ({ extension, apps: forExtension(extension), appId: this.resolve({ name: `x${extension}` }), chosen: Object.hasOwn(choices, extension) }));
    },
    async set(extension, appId) {
      if (appId === null) delete choices[extension];
      else {
        if (!forExtension(extension).some((app) => app.appId === appId)) throw new Error(`That app cannot open ${extension} files.`);
        choices = { ...choices, [extension]: appId };
      }
      await save();
    },
    /** After an uninstall, or an update that stopped handling a type. */
    async prune() {
      const stale = Object.keys(choices).filter((extension) => !forExtension(extension).some((app) => app.appId === choices[extension]));
      if (!stale.length) return;
      for (const extension of stale) delete choices[extension];
      await save();
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
