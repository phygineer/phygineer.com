/*
 * Sandboxed app iframe builder and postMessage bridge for Phygineer Web OS.
 * Pure message logic lives in createAppMessageHandler() so node:test can import
 * this module without a DOM or IndexedDB.
 */
import { sendAppAppearance } from './personalization.js';
import { APPS_CACHE, openCache, packageUrl } from './cache.js';
import { APP_VALUE_MAX, isValidAppKey, isValidSlug } from './keys.js';
import { createAppFileGrants, createFs, resolveAppAccess } from './fs.js';
import { createFolderGrantState, mapFolderWriteConflict } from './project-folder.js';
import { DISK_APPS } from './disk-fs.js';
import { createTitlebarView } from './titlebar.js';
import { createCapture } from './capture.js';
import { createSpeech, SPEECH_APPS } from './speech.js';
import { cleanNotice } from './notifications.js';
import { isShortcutId } from './shortcuts.js';
import { WEB_APPS, webFetch } from './web-fetch.js';
import { APP_LOG_MAX, USER_APP_ALLOW, USER_APP_SANDBOX, normalizeLogEntry } from './user-apps.js';

// Never include allow-same-origin: apps run in an opaque origin.
export const APP_SANDBOX =
  'allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads';
// Camera and microphone still ask the person first (QR scanning, audio recording).
// focus-without-user-activation: a guide that opens by itself still takes the keyboard.
export const APP_ALLOW = 'fullscreen; accelerometer; gyroscope; camera; microphone; clipboard-write; web-share; gamepad; focus-without-user-activation';
const SIM_PROBE_METHOD = '__phygineer_ping';

const HANDLED_MESSAGES = new Set([
  'hello',
  'store-get',
  'store-set',
  'fullscreen',
  'fs.read',
  'fs.write',
  'fs.list',
  'fs.delete',
  'fs.move',
  'fs.mkdir',
  'fs.restore',
  'fs.open-in',
  'brand',
  'capture.start',
  'capture.ack',
  'capture.stop',
  'speech',
  'app-log',
  'titlebar',
  'disk-connect',
  'shortcut',
  'notify',
  'job',
  'web.fetch',
  'documents.open',
  'documents.read',
  'documents.save',
  'documents.saveAs',
  'documents.setDirty',
  'os.openDocument',
  'os.agentContext',
  'os.insertText',
  'os.sources',
  'os.fileSource',
  'os.installApp',
  'folder.request',
  'folder.list',
  'folder.read',
  'folder.write',
  'folder.create',
  'folder.rename',
  'folder.delete',
]);

const BRAND_APPS = new Set(['image-studio', 'pdf-studio', 'video-studio', 'audio-studio']);
const BRAND_FILE = '/Brand/watermarks.json';
const BRAND_MAX = 8_000_000;

/**
 * Create a caller that invokes simulation methods in one sandboxed iframe via
 * the existing sim_call / sim_result postMessage protocol (matching public/session-bridge.js).
 * Strictly verifies event.source === frameWindow and only resolves calls this OS initiated.
 * App messages can never invoke OS tools through this caller.
 */
export function createSimCaller({
  getFrameWindow,
  windowTarget = null,
  timeoutMs = 55_000,
  probeTimeoutMs = 500,
  readyTimeoutMs = 60_000,
  now = () => Date.now(),
} = {}) {
  let seq = 0;
  let readyPromise = null;
  let disposed = false;
  const waiting = new Map();

  function rejectAll(message) {
    for (const [id, entry] of waiting) {
      waiting.delete(id);
      clearTimeout(entry.timer);
      entry.reject(new Error(message));
    }
  }

  function handleMessage(event) {
    if (disposed) return false;
    const frameWindow = typeof getFrameWindow === 'function' ? getFrameWindow() : null;
    if (!frameWindow || !event || event.source !== frameWindow) return false;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.sim_result == null) {
      return false;
    }
    const entry = waiting.get(msg.sim_result);
    if (!entry) return false;
    waiting.delete(msg.sim_result);
    clearTimeout(entry.timer);
    if ('error' in msg) entry.reject(new Error(String(msg.error)));
    else entry.resolve(msg.result);
    return true;
  }

  if (windowTarget && typeof windowTarget.addEventListener === 'function') {
    windowTarget.addEventListener('message', handleMessage);
  }

  function send(method, args, callTimeoutMs) {
    if (disposed) {
      return Promise.reject(new Error('App window is closed.'));
    }
    const frameWindow = typeof getFrameWindow === 'function' ? getFrameWindow() : null;
    if (!frameWindow || typeof frameWindow.postMessage !== 'function') {
      return Promise.reject(new Error('App window is not available.'));
    }
    const id = `os-sim-${++seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        const err = new Error(`The app did not answer "${method}" in time.`);
        err.code = 'SIM_TIMEOUT';
        reject(err);
      }, callTimeoutMs);
      waiting.set(id, { resolve, reject, timer });
      try {
        frameWindow.postMessage({ sim_call: id, method, args }, '*');
      } catch (err) {
        waiting.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  function whenReady() {
    readyPromise ??= (async () => {
      const deadline = now() + readyTimeoutMs;
      while (!disposed && now() < deadline) {
        try {
          await send(SIM_PROBE_METHOD, [], probeTimeoutMs);
          return;
        } catch (err) {
          if (err?.code !== 'SIM_TIMEOUT') return; // Any reply confirms the listener is up.
        }
      }
      readyPromise = null;
      throw new Error('The app is still loading or does not support live agent calls.');
    })();
    return readyPromise;
  }

  function resetReady() {
    readyPromise = null;
  }

  function dispose() {
    disposed = true;
    readyPromise = null;
    rejectAll('App window was closed.');
    if (windowTarget && typeof windowTarget.removeEventListener === 'function') {
      windowTarget.removeEventListener('message', handleMessage);
    }
  }

  async function call(method, args = [], opts = {}) {
    if (typeof method !== 'string' || !method.trim()) {
      throw new TypeError('callSim() requires a method name');
    }
    if (opts.skipProbe !== true) {
      await whenReady();
    }
    return send(method, Array.isArray(args) ? args : [], opts.timeoutMs ?? timeoutMs);
  }

  return {
    call,
    handleMessage,
    resetReady,
    dispose,
  };
}

export function buildAppUrl(slug) {
  if (!isValidSlug(slug)) {
    throw new TypeError(`Invalid app slug: ${String(slug)}`);
  }
  return `/experiments/${encodeURIComponent(slug)}/sim/index.html`;
}

function postToFrame(target, message) {
  if (!target || typeof target.postMessage !== 'function') return;
  try {
    target.postMessage(message, '*');
  } catch {
    /* Detached or closed iframe. */
  }
}

/**
 * Create a pure postMessage handler for one sandboxed app window.
 * Accepts messages only when event.source strictly equals the window's iframe contentWindow,
 * and replies with '*' because sandboxed iframes have an opaque origin.
 *
 * Returns an async function(event) -> boolean (true if the message was recognized and handled).
 */
export function createAppMessageHandler({
  slug,
  store = null,
  fs = null,
  fileGrants = null,
  getFrameWindow,
  isMaximized = () => false,
  setMaximized = () => {},
  isPaused = () => false,
  onHello = null,
  onLog = null,
  onTitlebar = null,
  onDiskConnect = null,
  onFilesChanged = null,
  onOpenIn = null,
  onShortcut = null,
  onNotice = null,
  onJob = null,
  capture = null,
  speech = null,
  web = null,
  documents = null,
  appInstanceId = null,
  onChooseOpen = null,
  onChooseSaveAs = null,
  onChooseFolder = null,
  onDocumentPath = null,
  onDirty = null,
  onHostRequest = null,
} = {}) {
  const activeFs = fs || (store && typeof store.keys === 'function' ? createFs(store) : null);
  const folderGrant = createFolderGrantState();

  function replyFsError(frameWindow, id, code, message, extra = {}) {
    if (getFrameWindow() === frameWindow) {
      postToFrame(frameWindow, {
        phy: 'fs.result',
        id,
        ok: false,
        error: { code, message, ...extra },
      });
    }
  }

  return async function handleAppMessage(event) {
    const frameWindow = typeof getFrameWindow === 'function' ? getFrameWindow() : null;
    if (!frameWindow || !event || event.source !== frameWindow) return false;

    const data = event.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;

    const type = data.phy;
    if (!HANDLED_MESSAGES.has(type)) return false;

    if (type === 'hello') {
      if (typeof onHello === 'function') onHello();
      postToFrame(frameWindow, { phy: 'fullscreen-state', on: Boolean(isMaximized()) });
      if (typeof isPaused === 'function' && isPaused()) {
        postToFrame(frameWindow, { phy: 'pause' });
      }
      return true;
    }

    if (type === 'app-log') {
      if (typeof onLog === 'function') onLog(normalizeLogEntry(data));
      return true;
    }

    if (type === 'titlebar') {
      if (typeof onTitlebar === 'function' && onTitlebar(data) !== false) postToFrame(frameWindow, { phy: 'titlebar-on' });
      return true;
    }

    if (type === 'shortcut') {
      // Only the app in front can be where the keys were pressed.
      if (isShortcutId(data.id) && !isPaused()) onShortcut?.(data.id);
      return true;
    }

    if (type === 'notify') {
      const notice = cleanNotice(data);
      if (!notice) return true;
      if (notice.path) {
        try {
          notice.path = resolveAppAccess(slug, notice.path, null, { operation: 'read' }).path;
        } catch {
          notice.path = ''; // Not one of this app's own files.
        }
      }
      onNotice?.(notice);
      return true;
    }

    if (type === 'job') {
      onJob?.(data.value ?? null);
      return true;
    }

    if (type === 'disk-connect') {
      // The browser asks the person itself, and only right after they clicked something.
      onDiskConnect?.();
      return true;
    }

    if (type === 'store-get') {
      let value = null;
      if (store && typeof store.appGet === 'function' && isValidSlug(slug) && isValidAppKey(data.key)) {
        try {
          const raw = await store.appGet(slug, data.key);
          value = typeof raw === 'string' ? raw : null;
        } catch {
          value = null;
        }
      }
      // Drop the reply if the frame was closed or replaced while storage was resolving.
      if (getFrameWindow() === frameWindow) {
        postToFrame(frameWindow, { phy: 'store-value', id: data.id, value });
      }
      return true;
    }

    if (type === 'store-set') {
      if (
        store &&
        typeof store.appSet === 'function' &&
        isValidSlug(slug) &&
        isValidAppKey(data.key) &&
        typeof data.value === 'string' &&
        data.value.length <= APP_VALUE_MAX
      ) {
        try {
          await store.appSet(slug, data.key, data.value);
        } catch {
          /* Storage full or blocked: the app simply forgets. */
        }
      }
      return true;
    }

    if (type === 'fullscreen') {
      const current = Boolean(isMaximized());
      const next = data.on == null ? !current : Boolean(data.on);
      setMaximized(next);
      postToFrame(frameWindow, { phy: 'fullscreen-state', on: Boolean(isMaximized()) });
      return true;
    }

    if (type.startsWith('capture.')) {
      if (type === 'capture.ack') capture?.ack(data.capture);
      else if (type === 'capture.stop') capture?.stopById(data.capture);
      else if (!capture) replyFsError(frameWindow, data.id, 'EACCES', 'This app cannot use the camera, microphone or screen');
      else {
        try {
          const result = await capture.start({ id: data.id, kind: data.kind, facing: data.facing, withMic: data.withMic });
          if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
        } catch (err) {
          const refused = err?.name === 'NotAllowedError' || err?.name === 'AbortError';
          replyFsError(frameWindow, data.id, refused ? 'EACCES' : err?.code || 'EIO', err?.message || 'Not available');
        }
      }
      return true;
    }

    // Speech recognition models, for the studios that come with the desktop and no other app.
    if (type === 'speech') {
      if (!speech || !SPEECH_APPS.has(slug)) {
        replyFsError(frameWindow, data.id, 'EACCES', 'This app cannot use speech recognition');
        return true;
      }
      try {
        const run = { state: () => speech.state(), remove: () => speech.remove(), load: () => speech.load(data.model, { download: data.download === true, onProgress: (value) => getFrameWindow() === frameWindow && postToFrame(frameWindow, { phy: 'speech.progress', id: data.id, value }) }) }[data.action];
        if (!run) throw Object.assign(new Error('Unknown request'), { code: 'EINVAL' });
        const result = await run();
        if (getFrameWindow() === frameWindow) frameWindow.postMessage({ phy: 'fs.result', id: data.id, ok: true, data: result ?? null }, '*', data.action === 'load' ? [result.worker, result.wasm, ...Object.values(result.files)] : []);
      } catch (err) {
        replyFsError(frameWindow, data.id, err?.code || 'EIO', err?.message || 'Speech recognition is not available');
      }
      return true;
    }

    // Public web pages, for the Browser app and no other.
    if (type === 'web.fetch') {
      if (!web || !WEB_APPS.has(slug)) {
        replyFsError(frameWindow, data.id, 'EACCES', 'This app cannot load web pages');
        return true;
      }
      try {
        const result = await web(data.request);
        if (getFrameWindow() === frameWindow) frameWindow.postMessage({ phy: 'fs.result', id: data.id, ok: true, data: result }, '*', [result.body]);
      } catch (err) {
        replyFsError(frameWindow, data.id, err?.code || 'EIO', err?.message || 'The page could not be loaded');
      }
      return true;
    }

    // Saved watermarks, shared by the studios that come with the desktop and by no other app.
    if (type === 'brand') {
      if (!activeFs || !BRAND_APPS.has(slug)) {
        replyFsError(frameWindow, data.id, 'EACCES', 'This app cannot use saved watermarks');
        return true;
      }
      try {
        let result = null;
        if (data.value === undefined) {
          const file = await activeFs.readFile(BRAND_FILE).catch((err) => { if (err?.code === 'ENOENT') return null; throw err; });
          try { result = file ? JSON.parse(file.content) : null; } catch { result = null; }
        } else {
          const text = JSON.stringify(data.value);
          if (text.length > BRAND_MAX) throw Object.assign(new Error('Too many saved watermarks'), { code: 'EFBIG' });
          await activeFs.writeFile(BRAND_FILE, text, { createParents: true, mime: 'application/json' });
          onFilesChanged?.();
        }
        if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
      } catch (err) {
        replyFsError(frameWindow, data.id, err?.code || 'EIO', err?.message || 'Could not read the saved watermarks');
      }
      return true;
    }

    if (typeof type === 'string' && type.startsWith('os.')) {
      const reply = (answer) => { if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'os.result', id: data.id, ...answer }); };
      try {
        if (!onHostRequest) throw Object.assign(new Error('Open this app in a project first.'), { code: 'unavailable' });
        reply({ ok: true, data: await onHostRequest(type, data) });
      } catch (err) {
        reply({ ok: false, error: { code: err?.code || 'unavailable', message: err?.message || 'That did not work.' } });
      }
      return true;
    }

    if (typeof type === 'string' && type.startsWith('documents.')) {
      const instanceId = appInstanceId || slug;
      function replyDoc(id, ok, payload) {
        if (getFrameWindow() !== frameWindow) return;
        if (ok) postToFrame(frameWindow, { phy: 'fs.result', id, ok: true, data: payload });
        else {
          postToFrame(frameWindow, {
            phy: 'fs.result',
            id,
            ok: false,
            error: {
              code: payload?.code || 'unavailable',
              message: payload?.message || 'Document error',
              current: payload?.current,
              path: payload?.path,
              expected: payload?.expected,
              actual: payload?.actual,
            },
          });
        }
      }

      if (!documents) {
        replyDoc(data.id, false, { code: 'unavailable', message: 'Document services are unavailable' });
        return true;
      }

      try {
        if (type === 'documents.setDirty') {
          const flag = documents.setDirty(instanceId, data.dirty);
          onDirty?.(instanceId, flag);
          return true;
        }

        if (type === 'documents.open') {
          // Raw paths from app code confer no access. The host chooser decides.
          const choice = typeof onChooseOpen === 'function' ? await onChooseOpen({ suggestedName: data.suggestedName }) : null;
          if (!choice?.path) {
            replyDoc(data.id, false, { code: 'denied', message: 'Open was cancelled' });
            return true;
          }
          const mode = choice.mode === 'read' ? 'read' : 'readwrite';
          const record = await documents.open(instanceId, choice.path, mode);
          onDocumentPath?.(documents.inspect(instanceId, record.handle).path); // apps are not told where a file is
          replyDoc(data.id, true, record);
          return true;
        }

        if (type === 'documents.read') {
          const record = await documents.read(instanceId, data.handle);
          replyDoc(data.id, true, record);
          return true;
        }

        if (type === 'documents.save') {
          const record = await documents.save(instanceId, data.handle, data.data, {
            expectedRev: data.expectedRev ?? data.expected,
          });
          onFilesChanged?.();
          replyDoc(data.id, true, record);
          return true;
        }

        if (type === 'documents.saveAs') {
          const choice =
            typeof onChooseSaveAs === 'function'
              ? await onChooseSaveAs({
                  suggestedName: data.suggestedName,
                  mime: data.mime,
                })
              : null;
          if (!choice?.path) {
            replyDoc(data.id, false, { code: 'denied', message: 'Save As was cancelled' });
            return true;
          }
          const record = await documents.saveAs(instanceId, data.data, {
            path: choice.path,
            mime: choice.mime || data.mime,
          });
          onDocumentPath?.(documents.inspect(instanceId, record.handle).path); // apps are not told where a file is
          onFilesChanged?.();
          replyDoc(data.id, true, record);
          return true;
        }
      } catch (err) {
        replyDoc(data.id, false, err);
      }
      return true;
    }

    if (typeof type === 'string' && type.startsWith('folder.')) {
      if (!activeFs) {
        replyFsError(frameWindow, data.id, 'unavailable', 'File system is unavailable');
        return true;
      }
      try {
        if (type === 'folder.request') {
          const choice = typeof onChooseFolder === 'function' ? await onChooseFolder({ suggestedName: data.suggestedName }) : null;
          if (!choice?.path) {
            replyFsError(frameWindow, data.id, 'denied', 'Folder access was cancelled');
            return true;
          }
          const root = folderGrant.grant(choice.path);
          if (getFrameWindow() === frameWindow) {
            postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: { path: root, title: choice.title || root.split('/').pop(), workspaceId: choice.workspaceId ?? null } });
          }
          return true;
        }

        const op = type.slice('folder.'.length);
        if (op === 'list') {
          const access = folderGrant.resolve(data.path, 'list');
          let result;
          try {
            result = await activeFs.list(access.path);
          } catch (err) {
            if (err?.code === 'ENOENT') result = [];
            else throw err;
          }
          if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
          return true;
        }
        if (op === 'read') {
          const access = folderGrant.resolve(data.path, 'read');
          const result = await activeFs.readFile(access.path);
          if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
          return true;
        }
        if (op === 'write') {
          const access = folderGrant.resolve(data.path, 'write');
          const options = { createParents: true };
          if (typeof data.mime === 'string') options.mime = data.mime;
          if (typeof data.encoding === 'string') options.encoding = data.encoding;
          if (typeof data.overwrite === 'boolean') options.overwrite = data.overwrite;
          if (data.expectedRev !== undefined) options.expectedRev = data.expectedRev;
          try {
            const result = await activeFs.writeFile(access.path, data.content, options);
            onFilesChanged?.();
            if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
          } catch (err) {
            const mapped = mapFolderWriteConflict(err, { path: access.path, expected: data.expectedRev });
            replyFsError(frameWindow, data.id, mapped.code || 'EIO', mapped.message, {
              path: mapped.path || access.path,
              expected: mapped.expected,
              actual: mapped.actual,
            });
          }
          return true;
        }
        if (op === 'create') {
          const access = folderGrant.resolve(data.path, 'create');
          let result;
          if (data.type === 'folder') result = await activeFs.mkdir(access.path);
          else {
            result = await activeFs.writeFile(access.path, data.content ?? '', {
              createParents: true,
              mime: data.mime,
              expectedRev: null,
            });
          }
          onFilesChanged?.();
          if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
          return true;
        }
        if (op === 'rename') {
          const from = folderGrant.resolve(data.path, 'rename');
          const to = folderGrant.resolve(data.to, 'create');
          const result = await activeFs.move(from.path, to.path, { createParents: true });
          onFilesChanged?.();
          if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
          return true;
        }
        if (op === 'delete') {
          const access = folderGrant.resolve(data.path, 'delete');
          const result = await activeFs.remove(access.path);
          onFilesChanged?.();
          if (getFrameWindow() === frameWindow) postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
          return true;
        }
        replyFsError(frameWindow, data.id, 'invalid_args', `Unknown folder operation ${op}`);
      } catch (err) {
        const mapped = mapFolderWriteConflict(err, { path: data.path, expected: data.expectedRev });
        replyFsError(frameWindow, data.id, mapped.code || err?.code || 'EIO', mapped.message || err?.message, {
          path: mapped.path || data.path,
          expected: mapped.expected,
          actual: mapped.actual,
        });
      }
      return true;
    }

    if (type.startsWith('fs.')) {
      if (!activeFs) {
        replyFsError(frameWindow, data.id, 'ENOTSUP', 'File system is unavailable');
        return true;
      }
      if (!isValidSlug(slug)) {
        replyFsError(frameWindow, data.id, 'EACCES', 'Invalid app slug');
        return true;
      }

      try {
        let result;
        if (type === 'fs.read') {
          const access = resolveAppAccess(slug, data.path, fileGrants, { operation: 'read' });
          result = await activeFs.readFile(access.path, { as: data.as === 'blob' ? 'blob' : undefined });
        } else if (type === 'fs.write') {
          const access = resolveAppAccess(slug, data.path, fileGrants, { operation: 'write' });
          const options = { createParents: true };
          if (typeof data.mime === 'string') options.mime = data.mime;
          if (typeof data.encoding === 'string') options.encoding = data.encoding;
          if (typeof data.overwrite === 'boolean') options.overwrite = data.overwrite;
          if (data.expectedRev !== undefined) options.expectedRev = data.expectedRev;
          try {
            result = await activeFs.writeFile(access.path, data.content, options);
          } catch (err) {
            if (err?.code === 'ECONFLICT' || err?.code === 'conflict') {
              throw Object.assign(err, {
                code: 'conflict',
                path: access.path,
                expected: data.expectedRev,
                actual: err.current?.rev ?? err.actual ?? null,
              });
            }
            throw err;
          }
        } else if (type === 'fs.list') {
          const access = resolveAppAccess(slug, data.path, fileGrants, { operation: 'list' });
          try {
            result = await activeFs.list(access.path);
          } catch (err) {
            if (err?.code === 'ENOENT' && access.path === access.root) {
              result = [];
            } else {
              throw err;
            }
          }
        } else if (type === 'fs.move') {
          // Both ends must be in the app's own folder; a granted file cannot be moved away.
          const from = resolveAppAccess(slug, data.path, null, { operation: 'delete' });
          const to = resolveAppAccess(slug, data.to, null, { operation: 'write' });
          result = await activeFs.move(from.path, to.path, { createParents: true });
        } else if (type === 'fs.open-in') {
          // Hand over one of the app's own files, such as a finished clip to Video Studio.
          const access = resolveAppAccess(slug, data.path, null, { operation: 'read' });
          const record = await activeFs.stat(access.path);
          if (record.type === 'folder' || !isValidSlug(data.app) || !onOpenIn?.(data.app, record)) throw Object.assign(new Error('That app could not be opened'), { code: 'EINVAL' });
          result = { opened: record.path };
        } else if (type === 'fs.mkdir') {
          const access = resolveAppAccess(slug, data.path, null, { operation: 'write' });
          result = await activeFs.mkdir(access.path);
        } else if (type === 'fs.restore') {
          // Undo a delete, but only of something that came from this app's folder.
          const record = (await activeFs.listTrash()).find((item) => item.id === data.trashId);
          if (!record) throw Object.assign(new Error('That item is no longer in Trash'), { code: 'ENOENT' });
          resolveAppAccess(slug, record.originalPath, null, { operation: 'delete' });
          result = await activeFs.restoreTrash(record.id, { onConflict: 'rename' });
        } else {
          const access = resolveAppAccess(slug, data.path, fileGrants, { operation: 'delete' });
          result = await activeFs.remove(access.path);
        }

        if (getFrameWindow() === frameWindow) {
          postToFrame(frameWindow, { phy: 'fs.result', id: data.id, ok: true, data: result });
        }
        if (type !== 'fs.read' && type !== 'fs.list' && type !== 'fs.open-in') onFilesChanged?.();
      } catch (err) {
        replyFsError(
          frameWindow,
          data.id,
          err?.code || 'EIO',
          err?.message || 'File system error',
          { path: err?.path, expected: err?.expected, actual: err?.actual, current: err?.current },
        );
      }
      return true;
    }

    return false;
  };
}

export async function loadFrameSource(frame, slug, src, storage) {
  try {
    const cache = await openCache(storage, APPS_CACHE);
    const response = await cache?.match(packageUrl(slug));
    const bundle = await response?.json();
    if (bundle?.slug === slug && typeof bundle.html === 'string' && bundle.html) {
      frame.srcdoc = bundle.html;
      return;
    }
  } catch {
    // The original simulation route remains usable during installation.
  }
  frame.src = src;
}

/** Load a user-made app's sandbox document into its frame. */
export async function loadUserAppFrame(frame, loadUserApp) {
  try {
    frame.srcdoc = await loadUserApp();
  } catch {
    frame.srcdoc = '<!doctype html><p style="font:16px system-ui;padding:24px">This app could not be loaded. Close it and try again.</p>';
  }
}

/**
 * Create the sandboxed iframe element for an app. For an app made on this desktop pass
 * `loadUserApp`, which resolves to its buildSandboxDocument() page; it gets a stricter sandbox.
 */
export function createAppFrameElement({ slug, title, loadUserApp = null, doc = globalThis.document } = {}) {
  const src = buildAppUrl(slug);
  const frame = doc.createElement('iframe');
  frame.className = 'os-app-frame';
  frame.title = `${String(title || slug)} app`;
  frame.setAttribute('sandbox', loadUserApp ? USER_APP_SANDBOX : APP_SANDBOX);
  frame.allow = loadUserApp ? USER_APP_ALLOW : APP_ALLOW;
  frame.addEventListener?.('load', () => sendAppAppearance(frame, doc.documentElement));
  if (loadUserApp) {
    void loadUserAppFrame(frame, loadUserApp);
  } else if (globalThis.caches) {
    // Set the sandbox before loading either source. An opaque iframe cannot
    // fetch the parent's cache itself, so hand it the self-contained document.
    void loadFrameSource(frame, slug, src, globalThis.caches);
  } else {
    frame.src = src;
  }
  return frame;
}

/**
 * Open an app inside a window managed by wm and connect its postMessage bridge.
 * If the app is already open, focus/restore the existing window.
 */
export function openAppWindow({
  wm,
  app,
  loadUserApp = null,
  store = null,
  fs = null,
  windowTarget = globalThis.window,
  startMaximized = true,
  placement = null,
  width,
  height,
  onClose,
  onFocus,
  onMinimize,
  onMaximize,
  onShare,
  onFilesChanged,
  onOpenIn = null,
  onShortcut = null,
  onNotice = null,
  onJob = null,
  confirmDiscard = null,
  disk = null,
  documents = null,
  appInstanceId = null,
  onChooseOpen = null,
  onChooseSaveAs = null,
  onChooseFolder = null,
  onDirty = null,
  onHostRequest = null,
} = {}) {
  if (!wm || typeof wm.open !== 'function') {
    throw new TypeError('openAppWindow() requires a window manager');
  }
  const slug = app?.slug;
  if (!isValidSlug(slug)) {
    throw new TypeError(`Invalid app slug: ${String(slug)}`);
  }

  const existing = typeof wm.getWindow === 'function' ? wm.getWindow(slug) : null;
  if (existing) {
    existing.focus();
    return existing;
  }

  const title = app.title || slug;
  const instanceId = appInstanceId || globalThis.crypto?.randomUUID?.() || slug;
  const frame = createAppFrameElement({ slug, title, loadUserApp });
  const fileGrants = createAppFileGrants();
  const pendingOpenFiles = [];
  const pendingOpenDocuments = [];
  const logs = [];
  let kitReady = false;

  let handle = null;
  let titlebarView = null;
  let inFullscreenMsg = false;

  const getFrameWindow = () => (handle ? frame.contentWindow : null);
  const usesDisk = Boolean(disk) && !loadUserApp && Object.hasOwn(DISK_APPS, slug);
  const sendDisk = () => {
    if (usesDisk) postToFrame(getFrameWindow(), { phy: 'disk-state', ...disk.status() });
  };
  const isMaximized = () => Boolean(handle && handle.getSnap() === 'maximize');
  const isPaused = () => Boolean(handle && handle.element?.dataset?.paused === 'true');

  function sendOpenFile(fileRecord) {
    const target = getFrameWindow();
    if (kitReady && target) {
      postToFrame(target, { phy: 'file-open', file: fileRecord });
    } else {
      pendingOpenFiles.push(fileRecord);
    }
  }

  function sendOpenDocument(record) {
    if (!record) return;
    const payload = {
      handle: record.handle,
      name: record.name,
      mime: record.mime,
      size: record.size,
      rev: record.rev,
      mode: record.mode,
    };
    if (record.relPath) payload.relPath = record.relPath;
    if (record.workspaceId) payload.workspaceId = record.workspaceId;
    if (record.page) payload.page = record.page;
    if (record.line) payload.line = record.line;
    const target = getFrameWindow();
    if (kitReady && target) {
      postToFrame(target, { phy: 'document-open', document: payload });
    } else {
      pendingOpenDocuments.push(payload);
    }
  }

  // Never for apps people make themselves, nor for apps shown as widgets.
  const capture = loadUserApp || !globalThis.document?.body ? null : createCapture({ title, getFrameWindow });

  const messageHandler = createAppMessageHandler({
    slug,
    capture,
    speech: loadUserApp ? null : createSpeech(),
    web: loadUserApp ? null : webFetch,
    store,
    fs,
    fileGrants,
    onFilesChanged,
    onOpenIn,
    onShortcut,
    onNotice,
    onJob,
    documents,
    appInstanceId: instanceId,
    onChooseOpen,
    onChooseSaveAs,
    onHostRequest,
    onChooseFolder,
    onDocumentPath: (path) => handle?.setDocumentPath?.(path),
    onDirty,
    getFrameWindow,
    isMaximized,
    isPaused,
    onLog(entry) {
      if (loadUserApp && logs.length < APP_LOG_MAX) logs.push(entry);
    },
    onTitlebar(data) {
      if (!handle?.toolSlot) return false;
      titlebarView ??= createTitlebarView({
        slot: handle.toolSlot,
        titlebar: handle.titlebar,
        send: (message) => postToFrame(getFrameWindow(), message),
      });
      titlebarView.update(data);
      return true;
    },
    setMaximized(on) {
      if (!handle) return;
      inFullscreenMsg = true;
      try {
        if (on) handle.maximize();
        else handle.unmaximize();
      } finally {
        inFullscreenMsg = false;
      }
    },
    async onDiskConnect() {
      if (!usesDisk) return;
      try {
        await disk.connect();
      } catch (err) {
        postToFrame(getFrameWindow(), { phy: 'disk-state', ...disk.status(), error: err.message });
      }
    },
    onHello() {
      kitReady = true;
      sendDisk();
      frame.dataset.phyKit = 'true';
      const target = getFrameWindow();
      if (target) {
        while (pendingOpenFiles.length > 0) {
          postToFrame(target, { phy: 'file-open', file: pendingOpenFiles.shift() });
        }
        while (pendingOpenDocuments.length > 0) {
          postToFrame(target, { phy: 'document-open', document: pendingOpenDocuments.shift() });
        }
      }
    },
  });

  const simCaller = createSimCaller({
    getFrameWindow,
    windowTarget: null,
  });

  const onFrameLoad = () => {
    onJob?.(null, { stopped: true });
    capture?.stop();
    simCaller.resetReady();
  };
  if (typeof frame.addEventListener === 'function') {
    frame.addEventListener('load', onFrameLoad);
  }

  const onMessage = (event) => {
    if (simCaller.handleMessage(event)) return;
    void messageHandler(event);
  };

  if (windowTarget && typeof windowTarget.addEventListener === 'function') {
    windowTarget.addEventListener('message', onMessage);
  }

  handle = wm.open({
    id: slug,
    slug,
    title,
    icon: app.icon,
    content: frame,
    startMaximized: placement ? undefined : startMaximized,
    placement,
    desktop: placement?.desktop,
    showShare: !loadUserApp, // The link would open nothing on another computer.
    frame,
    getFrameWindow: () => frame.contentWindow,
    width,
    height,
    onFocus,
    onMinimize,
    onShare,
    onMaximize(maximized, winHandle) {
      if (!inFullscreenMsg) {
        postToFrame(frame.contentWindow, { phy: 'fullscreen-state', on: Boolean(maximized) });
      }
      if (typeof onMaximize === 'function') onMaximize(maximized, winHandle);
    },
    beforeClose: () => (titlebarView?.isUnsaved() && confirmDiscard ? confirmDiscard(title) : true),
    onClose(winHandle) {
      onJob?.(null, { stopped: true });
      capture?.stop();
      handle = null;
      titlebarView?.destroy();
      fileGrants.clear();
      pendingOpenFiles.length = 0;
      pendingOpenDocuments.length = 0;
      try {
        documents?.revoke(instanceId);
      } catch {
        /* instance may already have been revoked */
      }
      simCaller.dispose();
      if (typeof frame.removeEventListener === 'function') {
        frame.removeEventListener('load', onFrameLoad);
      }
      if (windowTarget && typeof windowTarget.removeEventListener === 'function') {
        windowTarget.removeEventListener('message', onMessage);
      }
      if (typeof onClose === 'function') onClose(winHandle);
    },
  });

  handle.callSim = (method, args, opts) => simCaller.call(method, args, opts);
  if (loadUserApp) {
    handle.getLogs = () => logs.map((entry) => ({ ...entry }));
    /** Run the app's current source again. New code starts without the files the old code was given. */
    handle.reloadApp = () => {
      logs.length = 0;
      titlebarView?.clear();
      kitReady = false;
      fileGrants.clear();
      pendingOpenFiles.length = 0;
      pendingOpenDocuments.length = 0;
      try {
        documents?.revoke(instanceId);
      } catch {
        /* ignore */
      }
      return loadUserAppFrame(frame, loadUserApp);
    };
    /** Resolve once the app has started and had a moment to report startup errors. */
    handle.whenStarted = async ({ timeoutMs = 5000, settleMs = 800 } = {}) => {
      const deadline = Date.now() + timeoutMs;
      while (handle && !kitReady && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      await new Promise((r) => setTimeout(r, settleMs));
      return kitReady;
    };
  }
  handle.appInstanceId = instanceId;
  handle.notifyDisk = sendDisk;
  /** Tell the app that files changed elsewhere, so it can refresh its list. */
  handle.notifyFilesChanged = () => postToFrame(getFrameWindow(), { phy: 'fs.changed' });
  handle.grantFile = (filePath, perms) => fileGrants.grant(filePath, perms);
  /**
   * Give the app a file. Apps that use documents get a handle to the file itself; the older message, which
   * hands over a copy, says when a handle came too so nothing is opened twice.
   */
  handle.openFile = async (fileRecord, { writable = false, page = fileRecord?.page, line } = {}) => {
    if (!fileRecord || typeof fileRecord.path !== 'string') return;
    fileGrants.grant(fileRecord.path, { read: true, write: Boolean(writable) });
    wm.setDocumentPath?.(handle.id, fileRecord.path);
    const record = documents ? await documents.open(instanceId, fileRecord.path, writable ? 'readwrite' : 'read').catch(() => null) : null;
    if (!handle) return;
    sendOpenFile(record ? { ...fileRecord, hasDocument: true } : fileRecord);
    if (record) sendOpenDocument({ ...record, relPath: fileRecord.relPath, workspaceId: fileRecord.workspaceId, page, line });
  };
  /** Move to a page or line of the file the app has open, without opening it again. */
  handle.goTo = (place) => postToFrame(getFrameWindow(), { phy: 'document-goto', page: place.page, line: place.line });
  handle.insertText = (text) => postToFrame(getFrameWindow(), { phy: 'insert-text', text });

  return handle;
}
