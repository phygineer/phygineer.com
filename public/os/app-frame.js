/*
 * Sandboxed app iframe builder and postMessage bridge for Phygineer Web OS.
 * Pure message logic lives in createAppMessageHandler() so node:test can import
 * this module without a DOM or IndexedDB.
 */
import { APP_VALUE_MAX, isValidAppKey, isValidSlug } from './keys.js';

// Never include allow-same-origin: apps run in an opaque origin.
export const APP_SANDBOX =
  'allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads';
export const APP_ALLOW = 'fullscreen; accelerometer; gyroscope';

const HANDLED_MESSAGES = new Set(['hello', 'store-get', 'store-set', 'fullscreen']);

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
  getFrameWindow,
  isMaximized = () => false,
  setMaximized = () => {},
  isPaused = () => false,
  onHello = null,
} = {}) {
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

    return false;
  };
}

/**
 * Create the sandboxed iframe element for an app.
 */
export function createAppFrameElement({ slug, title, doc = globalThis.document } = {}) {
  const src = buildAppUrl(slug);
  const frame = doc.createElement('iframe');
  frame.className = 'os-app-frame';
  frame.title = `${String(title || slug)} app`;
  frame.src = src;
  frame.setAttribute('sandbox', APP_SANDBOX);
  frame.allow = APP_ALLOW;
  frame.allowFullscreen = true;
  return frame;
}

/**
 * Open an app inside a window managed by wm and connect its postMessage bridge.
 * If the app is already open, focus/restore the existing window.
 */
export function openAppWindow({
  wm,
  app,
  store = null,
  windowTarget = globalThis.window,
  width,
  height,
  onClose,
  onFocus,
  onMinimize,
  onMaximize,
  onShare,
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
  const frame = createAppFrameElement({ slug, title });

  let handle = null;
  let inFullscreenMsg = false;

  const getFrameWindow = () => (handle ? frame.contentWindow : null);
  const isMaximized = () => Boolean(handle && handle.getSnap() === 'maximize');
  const isPaused = () => Boolean(handle && handle.element?.dataset?.paused === 'true');

  const messageHandler = createAppMessageHandler({
    slug,
    store,
    getFrameWindow,
    isMaximized,
    isPaused,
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
    onHello() {
      frame.dataset.phyKit = 'true';
    },
  });

  const onMessage = (event) => {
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
    onClose(winHandle) {
      handle = null;
      if (windowTarget && typeof windowTarget.removeEventListener === 'function') {
        windowTarget.removeEventListener('message', onMessage);
      }
      if (typeof onClose === 'function') onClose(winHandle);
    },
  });

  return handle;
}
