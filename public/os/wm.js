/*
 * Window manager for Phygineer Web OS.
 * Pure geometry lives in geometry.js; this module handles DOM rendering,
 * pointer drag/resize/snap interactions, z-order focus, inert + pause/resume
 * messages, share-link copy, and transform-only fluid motion.
 */
import { getIconSvg } from './catalog.js';
import {
  applySnap,
  launchPlacement,
  clampRect,
  createWorkArea,
  getSnapRect,
  getSnapZone,
  resizeRect,
  serializeWindowPlacement,
  unsnap,
  unsnapForDrag,
} from './geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SHARE_ORIGIN = 'https://phygineer.com';
const DRAG_UNSNAP_THRESHOLD = 4;
const ANIM_FALLBACK_MS = 340;
const COPY_FEEDBACK_MS = 1600;
const RESIZE_DIRS = Object.freeze(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);
const DEFAULT_BASE_Z = 10;
/** Every window is on one of these desktops. They last as long as the windows do: until a reload. */
export const DESKTOP_COUNT = 4;
export const isDesktopNumber = (n) => Number.isInteger(n) && n >= 1 && n <= DESKTOP_COUNT;

export function buildShareUrl(slug) {
  return `${SHARE_ORIGIN}/apps/${encodeURIComponent(String(slug ?? ''))}`;
}

function makeSvgIcon(draw) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  draw(svg);
  return svg;
}

function addPath(svg, d) {
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
}

function addRect(svg, x, y, width, height, rx = 0) {
  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('x', String(x));
  rect.setAttribute('y', String(y));
  rect.setAttribute('width', String(width));
  rect.setAttribute('height', String(height));
  if (rx) rect.setAttribute('rx', String(rx));
  svg.append(rect);
}

function createControlIcon(kind) {
  switch (kind) {
    case 'share':
      return makeSvgIcon((svg) => {
        addPath(svg, 'M10 13.5a4 4 0 0 0 5.66 0l2.83-2.83a4 4 0 0 0-5.66-5.66l-1.42 1.42');
        addPath(svg, 'M14 10.5a4 4 0 0 0-5.66 0L5.51 13.33a4 4 0 0 0 5.66 5.66l1.42-1.42');
      });
    case 'check':
      return makeSvgIcon((svg) => {
        addPath(svg, 'M5 12.5 9.5 17 19 7');
      });
    case 'minimize':
      return makeSvgIcon((svg) => {
        addPath(svg, 'M6 12h12');
      });
    case 'maximize':
      return makeSvgIcon((svg) => {
        addRect(svg, 5.5, 5.5, 13, 13, 2);
      });
    case 'restore':
      return makeSvgIcon((svg) => {
        addRect(svg, 5, 8.5, 10.5, 10.5, 1.8);
        addPath(svg, 'M9 8.5V6.8A1.8 1.8 0 0 1 10.8 5h6.4A1.8 1.8 0 0 1 19 6.8v6.4a1.8 1.8 0 0 1-1.8 1.8H15.5');
      });
    case 'close':
      return makeSvgIcon((svg) => {
        addPath(svg, 'M6.5 6.5 17.5 17.5');
        addPath(svg, 'M17.5 6.5 6.5 17.5');
      });
    default:
      return makeSvgIcon(() => {});
  }
}

function createAppIconElement(iconName) {
  const wrapper = document.createElement('span');
  wrapper.className = 'os-win-icon';
  wrapper.setAttribute('aria-hidden', 'true');
  const svgMarkup = getIconSvg(iconName);
  const parsed = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
  const svg = parsed.documentElement;
  if (svg && svg.nodeName.toLowerCase() === 'svg') {
    wrapper.append(document.importNode(svg, true));
  }
  return wrapper;
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* Fall back to hidden textarea copy. */
    }
  }
  try {
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.opacity = '0';
    input.style.pointerEvents = 'none';
    document.body.append(input);
    input.select();
    const ok = document.execCommand('copy');
    input.remove();
    return ok;
  } catch {
    return false;
  }
}

function setWindowTransform(el, x, y, sx = 1, sy = 1) {
  if (sx === 1 && sy === 1) {
    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  } else {
    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(${sx}, ${sy})`;
  }
}

function setWindowSize(el, width, height) {
  el.style.width = `${Math.round(width)}px`;
  el.style.height = `${Math.round(height)}px`;
}

function isSameRect(a, b) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function sendFrameMessage(win, type) {
  const target =
    typeof win.getFrameWindow === 'function'
      ? win.getFrameWindow()
      : win.frame?.contentWindow || null;
  if (!target || typeof target.postMessage !== 'function') return;
  try {
    target.postMessage({ phy: type }, '*');
  } catch {
    /* Detached or closed iframe. */
  }
}

/**
 * Create the Phygineer Web OS window manager attached to the desktop container.
 */
export function createWindowManager({
  root = null,
  state = null,
  dockEl = null,
  getDockTarget = null,
  onChange = null,
  onShare = null,
  baseZ = DEFAULT_BASE_Z,
} = {}) {
  const host = root || document.getElementById('desktop') || document.body;

  const layer = document.createElement('div');
  layer.className = 'os-windows';
  host.append(layer);

  const snapPreview = document.createElement('div');
  snapPreview.className = 'os-snap-preview';
  snapPreview.setAttribute('aria-hidden', 'true');
  snapPreview.hidden = true;
  layer.append(snapPreview);

  const liveRegion = document.createElement('div');
  liveRegion.className = 'os-sr-only';
  liveRegion.setAttribute('role', 'status');
  liveRegion.setAttribute('aria-live', 'polite');
  layer.append(liveRegion);

  const windows = new Map();
  let zOrder = [];
  let focusedId = null;
  let destroyed = false;
  let desktop = 1;

  /** On a desktop that is not the one shown. A phone shows one app at a time, so it has no desktops. */
  const isAway = (win) => !isPhoneLayout() && win.desktop !== desktop;

  const reducedMotionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function prefersReducedMotion() {
    return Boolean(reducedMotionQuery?.matches);
  }

  function isPhoneLayout() {
    return typeof document !== 'undefined' && document.documentElement?.dataset?.layout === 'phone';
  }

  function clearInlineRect(el) {
    el.style.width = '';
    el.style.height = '';
    el.style.transform = '';
  }

  function announce(message) {
    liveRegion.textContent = '';
    // Re-assign on next frame so screen readers announce repeated messages.
    requestAnimationFrame(() => {
      if (!destroyed) liveRegion.textContent = message;
    });
  }

  function getWorkArea() {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const insets = {};
    const dock = dockEl || document.querySelector('.os-dock');
    if (dock && typeof dock.getBoundingClientRect === 'function') {
      const box = dock.getBoundingClientRect();
      if (box.height > 0 && box.width > 0) {
        const side = document.documentElement.dataset.dock || 'bottom';
        const hidden = document.documentElement.dataset.hideDock === 'true' && window.matchMedia('(hover: hover)').matches;
        insets[side] = hidden ? 8 : (['left', 'right'].includes(side) ? box.width : box.height) + 28;
      }
    }
    return createWorkArea(viewport, insets);
  }

  function getDockAnchor(id) {
    const custom = typeof getDockTarget === 'function' ? getDockTarget(id) : null;
    const el = custom || dockEl || document.querySelector('.os-dock');
    if (el && typeof el.getBoundingClientRect === 'function') {
      const box = el.getBoundingClientRect();
      if (box.width > 0 || box.height > 0) {
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      }
    }
    return { x: window.innerWidth / 2, y: window.innerHeight - 24 };
  }

  function sessionFields(win, overrides = {}) {
    const minimized = overrides.minimized ?? win.minimized;
    const focused =
      overrides.focused ??
      (win.id === focusedId && !minimized && !isAway(win) && !win.closing);
    return {
      desktop: isDesktopNumber(win.desktop) ? win.desktop : 1,
      appId: win.slug,
      path: win.documentPath || null,
      z: zOrder.indexOf(win.id),
      focused,
    };
  }

  function savePlacement(win, overrides = {}) {
    if (!state || typeof state.update !== 'function') return;
    const serialized = serializeWindowPlacement({
      rect: win.rect,
      snap: win.snap,
      restoreRect: win.restoreRect,
      minimized: win.minimized,
      ...overrides,
    });
    state.update((draft) => {
      draft.windows[win.id] = {
        ...serialized,
        ...sessionFields(win, overrides),
      };
    });
  }

  function saveSession() {
    if (!state || typeof state.update !== 'function') return;
    state.update((draft) => {
      for (const win of windows.values()) {
        if (win.closing) continue;
        const prev = isPlainWindow(draft.windows[win.id]) ? draft.windows[win.id] : {};
        const serialized = serializeWindowPlacement({
          rect: win.rect,
          snap: win.snap,
          restoreRect: win.restoreRect,
          minimized: win.minimized,
        });
        draft.windows[win.id] = { ...prev, ...serialized, ...sessionFields(win) };
      }
    });
  }

  function isPlainWindow(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function emitChange() {
    if (typeof onChange === 'function') {
      onChange(getWindows());
    }
  }

  function clearAnimTimer(win) {
    if (win.animTimer) {
      clearTimeout(win.animTimer);
      win.animTimer = null;
    }
    if (win.animHandler) {
      win.el.removeEventListener('transitionend', win.animHandler);
      win.animHandler = null;
    }
  }

  function runTransition(win, onDone) {
    clearAnimTimer(win);
    if (prefersReducedMotion()) {
      win.el.classList.remove('is-animating');
      if (onDone) onDone();
      return;
    }
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearAnimTimer(win);
      win.el.classList.remove('is-animating');
      if (onDone) onDone();
    };
    win.animHandler = (event) => {
      if (event.target === win.el && (event.propertyName === 'transform' || event.propertyName === 'opacity')) {
        finish();
      }
    };
    win.el.addEventListener('transitionend', win.animHandler);
    win.animTimer = setTimeout(finish, ANIM_FALLBACK_MS);
  }

  function applyRectInstant(win, rect) {
    win.rect = rect;
    setWindowSize(win.el, rect.width, rect.height);
    setWindowTransform(win.el, rect.x, rect.y);
  }

  function applyRectFlip(win, nextRect) {
    const prev = win.rect;
    win.rect = nextRect;
    if (prefersReducedMotion() || isSameRect(prev, nextRect) || nextRect.width <= 0 || nextRect.height <= 0) {
      win.el.classList.remove('is-animating');
      setWindowSize(win.el, nextRect.width, nextRect.height);
      setWindowTransform(win.el, nextRect.x, nextRect.y);
      return;
    }

    const sx = prev.width / nextRect.width;
    const sy = prev.height / nextRect.height;

    clearAnimTimer(win);
    win.el.classList.remove('is-animating');
    setWindowSize(win.el, nextRect.width, nextRect.height);
    setWindowTransform(win.el, prev.x, prev.y, sx, sy);
    // Commit inverted transform before animating to the final rect.
    void win.el.offsetWidth;
    win.el.classList.add('is-animating');
    setWindowTransform(win.el, nextRect.x, nextRect.y, 1, 1);
    runTransition(win);
  }

  function syncWindowChrome(win) {
    const maximized = win.snap === 'maximize';
    win.el.classList.toggle('is-maximized', maximized);
    win.el.dataset.snap = win.snap || '';
    win.maxBtn.setAttribute('aria-pressed', String(maximized));
    const maxLabel = maximized ? `Restore ${win.title}` : `Maximize ${win.title}`;
    win.maxBtn.setAttribute('aria-label', maxLabel);
    win.maxBtn.title = maximized ? 'Restore' : 'Maximize';
    win.maxBtn.replaceChildren(createControlIcon(maximized ? 'restore' : 'maximize'));
  }

  function updateSnapPreview(zone, workArea) {
    if (!zone) {
      snapPreview.classList.remove('is-visible');
      snapPreview.hidden = true;
      return;
    }
    const rect = getSnapRect(zone, workArea);
    if (!rect) return;
    snapPreview.hidden = false;
    setWindowSize(snapPreview, rect.width, rect.height);
    setWindowTransform(snapPreview, rect.x, rect.y);
    void snapPreview.offsetWidth;
    snapPreview.classList.add('is-visible');
  }

  /** Show this desktop's windows. The others stay laid out behind it, so work in them goes on. */
  function applyDesktop(from = 0) {
    for (const win of windows.values()) {
      const away = isAway(win);
      const arrives = win.el.classList.contains('is-away') && !away;
      win.el.classList.toggle('is-away', away);
      win.el.inert = away;
      if (arrives && from && !win.minimized && !prefersReducedMotion()) {
        win.el.animate?.([{ translate: `${from * 48}px 0`, opacity: 0 }, {}], { duration: 180, easing: 'ease-out' });
      }
    }
  }

  function switchDesktop(n) {
    const from = Math.sign(n - desktop);
    desktop = n;
    applyDesktop(from);
  }

  function goToDesktop(n) {
    if (!isDesktopNumber(n) || isPhoneLayout()) return false;
    if (n === desktop) return true;
    switchDesktop(n);
    focusTopAvailable();
    announce(`Desktop ${n}`);
    saveSession();
    emitChange();
    return true;
  }

  /** Put a window on another desktop. The desktop on screen stays the same. */
  function moveToDesktop(id, n) {
    const win = windows.get(id);
    if (!win || win.closing || !isDesktopNumber(n) || isPhoneLayout()) return false;
    if (win.desktop === n) return true;
    win.desktop = n;
    applyDesktop();
    focusTopAvailable();
    announce(`${win.title} is on desktop ${n}`);
    savePlacement(win);
    saveSession();
    emitChange();
    return true;
  }

  function applyFocusState() {
    zOrder.forEach((id, index) => {
      const win = windows.get(id);
      if (!win) return;
      win.el.style.zIndex = String(baseZ + index);

      const isFocused = !win.minimized && !win.closing && !isAway(win) && id === focusedId;
      const shouldBePaused = !isFocused;

      win.el.classList.toggle('is-focused', isFocused);
      win.el.dataset.focused = String(isFocused);
      win.el.dataset.paused = String(shouldBePaused);
      win.body.inert = shouldBePaused;

      if (win.paused !== shouldBePaused) {
        win.paused = shouldBePaused;
        sendFrameMessage(win, shouldBePaused ? 'pause' : 'resume');
      }
    });
  }

  function focusTopAvailable() {
    for (let i = zOrder.length - 1; i >= 0; i--) {
      const id = zOrder[i];
      const win = windows.get(id);
      if (win && !win.minimized && !win.closing && !isAway(win)) {
        focusedId = id;
        applyFocusState();
        return id;
      }
    }
    focusedId = null;
    applyFocusState();
    return null;
  }

  function focus(id) {
    const win = windows.get(id);
    if (!win || win.closing) return false;
    if (win.minimized) {
      return restore(id);
    }
    if (isAway(win)) switchDesktop(win.desktop);
    zOrder = zOrder.filter((item) => item !== id);
    zOrder.push(id);
    focusedId = id;
    applyFocusState();
    if (typeof win.onFocus === 'function') win.onFocus(win.handle);
    saveSession();
    emitChange();
    return true;
  }

  function setSnap(id, zone) {
    const win = windows.get(id);
    if (!win || win.closing) return false;
    const workArea = getWorkArea();
    const next = applySnap(
      { rect: win.rect, snap: win.snap, restoreRect: win.restoreRect },
      zone,
      workArea,
    );
    win.snap = next.snap;
    win.restoreRect = next.restoreRect;
    syncWindowChrome(win);
    if (isPhoneLayout()) {
      win.rect = next.rect;
      clearInlineRect(win.el);
    } else {
      applyRectFlip(win, next.rect);
    }
    savePlacement(win);
    if (typeof win.onMaximize === 'function') {
      win.onMaximize(win.snap === 'maximize', win.handle);
    }
    emitChange();
    return true;
  }

  function clearSnap(id) {
    const win = windows.get(id);
    if (!win || win.closing) return false;
    const workArea = getWorkArea();
    const next = unsnap(
      { rect: win.rect, snap: win.snap, restoreRect: win.restoreRect },
      workArea,
    );
    win.snap = null;
    win.restoreRect = null;
    syncWindowChrome(win);
    if (isPhoneLayout()) {
      win.rect = next.rect;
      clearInlineRect(win.el);
    } else {
      applyRectFlip(win, next.rect);
    }
    savePlacement(win);
    if (typeof win.onMaximize === 'function') {
      win.onMaximize(false, win.handle);
    }
    emitChange();
    return true;
  }

  function toggleMaximize(id) {
    const win = windows.get(id);
    if (!win || win.closing) return false;
    if (win.snap === 'maximize') return clearSnap(id);
    return setSnap(id, 'maximize');
  }

  function minimize(id) {
    const win = windows.get(id);
    if (!win || win.closing || win.minimized) return false;

    win.minimized = true;
    win.el.classList.add('is-minimized');
    win.el.setAttribute('aria-hidden', 'true');
    if (focusedId === id) {
      focusTopAvailable();
    } else {
      applyFocusState();
    }

    if (prefersReducedMotion()) {
      win.el.hidden = true;
    } else if (isPhoneLayout()) {
      win.el.classList.add('is-animating');
      win.el.style.opacity = '0';
      win.el.style.transform = 'translate3d(0, 28px, 0) scale(0.97)';
      runTransition(win, () => {
        if (win.minimized) win.el.hidden = true;
        if (isPhoneLayout()) clearInlineRect(win.el);
      });
    } else {
      const anchor = getDockAnchor(id);
      const scale = 0.22;
      const tx = anchor.x - (win.rect.width * scale) / 2;
      const ty = anchor.y - (win.rect.height * scale) / 2;
      win.el.classList.add('is-animating');
      win.el.style.opacity = '0';
      setWindowTransform(win.el, tx, ty, scale, scale);
      runTransition(win, () => {
        if (win.minimized) win.el.hidden = true;
      });
    }

    savePlacement(win);
    if (typeof win.onMinimize === 'function') win.onMinimize(true, win.handle);
    emitChange();
    return true;
  }

  function restore(id) {
    const win = windows.get(id);
    if (!win || win.closing) return false;
    if (!win.minimized) return focus(id);
    if (isAway(win)) switchDesktop(win.desktop);

    const workArea = getWorkArea();
    win.rect = win.snap
      ? getSnapRect(win.snap, workArea) || clampRect(win.rect, workArea)
      : clampRect(win.rect, workArea);
    if (win.restoreRect) {
      win.restoreRect = clampRect(win.restoreRect, workArea);
    }

    win.minimized = false;
    win.el.hidden = false;
    win.el.classList.remove('is-minimized');
    win.el.removeAttribute('aria-hidden');

    zOrder = zOrder.filter((item) => item !== id);
    zOrder.push(id);
    focusedId = id;
    applyFocusState();

    if (isPhoneLayout()) {
      clearInlineRect(win.el);
      if (prefersReducedMotion()) {
        win.el.style.opacity = '1';
      } else {
        clearAnimTimer(win);
        win.el.classList.remove('is-animating');
        win.el.style.opacity = '0';
        win.el.style.transform = 'translate3d(0, 28px, 0) scale(0.97)';
        void win.el.offsetWidth;
        win.el.classList.add('is-animating');
        win.el.style.opacity = '1';
        win.el.style.transform = 'translate3d(0, 0, 0) scale(1)';
        runTransition(win, () => {
          if (isPhoneLayout()) clearInlineRect(win.el);
        });
      }
    } else {
      setWindowSize(win.el, win.rect.width, win.rect.height);

      if (prefersReducedMotion()) {
        win.el.style.opacity = '1';
        setWindowTransform(win.el, win.rect.x, win.rect.y, 1, 1);
      } else {
        const anchor = getDockAnchor(id);
        const scale = 0.22;
        const tx = anchor.x - (win.rect.width * scale) / 2;
        const ty = anchor.y - (win.rect.height * scale) / 2;
        clearAnimTimer(win);
        win.el.classList.remove('is-animating');
        win.el.style.opacity = '0';
        setWindowTransform(win.el, tx, ty, scale, scale);
        void win.el.offsetWidth;
        win.el.classList.add('is-animating');
        win.el.style.opacity = '1';
        setWindowTransform(win.el, win.rect.x, win.rect.y, 1, 1);
        runTransition(win);
      }
    }

    savePlacement(win);
    if (typeof win.onMinimize === 'function') win.onMinimize(false, win.handle);
    if (typeof win.onFocus === 'function') win.onFocus(win.handle);
    emitChange();
    return true;
  }

  /** Close on behalf of the person, letting the window ask about unsaved work first. */
  async function requestClose(id) {
    const win = windows.get(id);
    if (!win || win.closing || win.asking) return false;
    if (typeof win.beforeClose === 'function') {
      win.asking = true;
      try {
        if ((await win.beforeClose(win.handle)) === false) return false;
      } finally {
        win.asking = false;
      }
    }
    return close(id);
  }

  function close(id) {
    const win = windows.get(id);
    if (!win || win.closing) return false;
    win.closing = true;
    win.body.inert = true;
    sendFrameMessage(win, 'pause');
    // Save the last position/size so reopening restores it.
    savePlacement(win, { minimized: false });

    const finalize = () => {
      clearAnimTimer(win);
      if (win.copyTimer) clearTimeout(win.copyTimer);
      win.el.remove();
      // The app may have been opened again during the animation: that window keeps the id.
      if (windows.get(id) === win) {
        windows.delete(id);
        zOrder = zOrder.filter((item) => item !== id);
        if (focusedId === id) focusTopAvailable();
        else applyFocusState();
      }
      if (typeof win.onClose === 'function') win.onClose(win.handle);
      emitChange();
    };

    if (win.minimized || prefersReducedMotion()) {
      finalize();
    } else if (isPhoneLayout()) {
      win.el.classList.add('is-animating');
      win.el.style.opacity = '0';
      win.el.style.transform = 'translate3d(0, 24px, 0) scale(0.97)';
      runTransition(win, finalize);
    } else {
      win.el.classList.add('is-animating');
      win.el.style.opacity = '0';
      setWindowTransform(win.el, win.rect.x, win.rect.y + 12, 0.96, 0.96);
      runTransition(win, finalize);
    }

    return true;
  }

  function attachDrag(win) {
    win.titlebar.addEventListener('pointerdown', (event) => {
      if (isPhoneLayout()) return;
      if (event.button !== 0) return;
      if (event.target.closest('button, input, select, .os-tb-group')) return;

      focus(win.id);

      const startX = event.clientX;
      const startY = event.clientY;
      let grabOffsetX = startX - win.rect.x;
      let grabOffsetY = startY - win.rect.y;
      let activeZone = null;
      let moved = false;
      let workArea = getWorkArea();

      win.titlebar.setPointerCapture(event.pointerId);
      win.el.classList.add('is-interacting');
      clearAnimTimer(win);

      const onMove = (moveEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < DRAG_UNSNAP_THRESHOLD) return;
        moved = true;

        workArea = getWorkArea();

        if (win.snap) {
          const detached = unsnapForDrag(
            { rect: win.rect, snap: win.snap, restoreRect: win.restoreRect },
            moveEvent.clientX,
            moveEvent.clientY,
            grabOffsetY,
            workArea,
          );
          win.snap = null;
          win.restoreRect = null;
          grabOffsetX = detached.grabOffsetX;
          grabOffsetY = detached.grabOffsetY;
          syncWindowChrome(win);
          applyRectInstant(win, detached.rect);
        } else {
          const nextRect = clampRect(
            {
              x: moveEvent.clientX - grabOffsetX,
              y: moveEvent.clientY - grabOffsetY,
              width: win.rect.width,
              height: win.rect.height,
            },
            workArea,
          );
          applyRectInstant(win, nextRect);
        }

        activeZone = getSnapZone(moveEvent.clientX, moveEvent.clientY, workArea);
        updateSnapPreview(activeZone, workArea);
      };

      const finish = () => {
        win.titlebar.removeEventListener('pointermove', onMove);
        win.titlebar.removeEventListener('pointerup', finish);
        win.titlebar.removeEventListener('pointercancel', finish);
        try {
          if (win.titlebar.hasPointerCapture(event.pointerId)) {
            win.titlebar.releasePointerCapture(event.pointerId);
          }
        } catch {
          /* Ignore already released capture. */
        }
        win.el.classList.remove('is-interacting');
        updateSnapPreview(null, workArea);

        if (!moved) return;

        if (activeZone) {
          setSnap(win.id, activeZone);
        } else {
          applyRectInstant(win, clampRect(win.rect, workArea));
          savePlacement(win);
        }
      };

      win.titlebar.addEventListener('pointermove', onMove);
      win.titlebar.addEventListener('pointerup', finish);
      win.titlebar.addEventListener('pointercancel', finish);
    });

    win.titlebar.addEventListener('dblclick', (event) => {
      if (event.target.closest('button, input, select, .os-tb-group')) return;
      toggleMaximize(win.id);
    });
  }

  function attachResize(win, handleEl, dir) {
    handleEl.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || win.snap === 'maximize') return;
      event.preventDefault();
      event.stopPropagation();

      focus(win.id);

      const startX = event.clientX;
      const startY = event.clientY;
      const startRect = { ...win.rect };
      let workArea = getWorkArea();
      let resized = false;

      handleEl.setPointerCapture(event.pointerId);
      win.el.classList.add('is-interacting');
      clearAnimTimer(win);

      const onMove = (moveEvent) => {
        resized = true;
        workArea = getWorkArea();
        const nextRect = resizeRect(
          startRect,
          dir,
          moveEvent.clientX - startX,
          moveEvent.clientY - startY,
          workArea,
        );
        if (win.snap) {
          win.snap = null;
          win.restoreRect = null;
          syncWindowChrome(win);
        }
        applyRectInstant(win, nextRect);
      };

      const finish = () => {
        handleEl.removeEventListener('pointermove', onMove);
        handleEl.removeEventListener('pointerup', finish);
        handleEl.removeEventListener('pointercancel', finish);
        try {
          if (handleEl.hasPointerCapture(event.pointerId)) {
            handleEl.releasePointerCapture(event.pointerId);
          }
        } catch {
          /* Ignore already released capture. */
        }
        win.el.classList.remove('is-interacting');
        if (resized) {
          savePlacement(win);
          emitChange();
        }
      };

      handleEl.addEventListener('pointermove', onMove);
      handleEl.addEventListener('pointerup', finish);
      handleEl.addEventListener('pointercancel', finish);
    });
  }

  function open(spec = {}) {
    const id = String(spec.id || spec.slug || '');
    if (!id) throw new TypeError('wm.open() requires an id or slug');

    const existing = windows.get(id);
    if (existing && !existing.closing) {
      if (spec.frame) existing.frame = spec.frame;
      if (typeof spec.getFrameWindow === 'function') existing.getFrameWindow = spec.getFrameWindow;
      if (existing.minimized) restore(id);
      else focus(id);
      return existing.handle;
    }

    const slug = String(spec.slug || id);
    const title = String(spec.title || slug);
    const icon = spec.icon || 'flask';
    const workArea = getWorkArea();

    const saved = state?.get?.()?.windows?.[id];
    const restored = launchPlacement(spec.placement ?? saved, workArea, spec);
    const savedDesktop = isDesktopNumber(spec.desktop)
      ? spec.desktop
      : isDesktopNumber(saved?.desktop)
        ? saved.desktop
        : desktop;
    const documentPath = readDocumentPath(spec.documentPath ?? spec.path ?? saved?.path);

    const el = document.createElement('section');
    el.className = 'os-window';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', title);
    el.dataset.windowId = id;
    el.dataset.slug = slug;

    // Title bar: icon, title, agent badge slot (step 11), share, min, max, close.
    const titlebar = document.createElement('header');
    titlebar.className = 'os-window-titlebar';

    const iconEl = createAppIconElement(icon);
    const titleEl = document.createElement('span');
    titleEl.className = 'os-win-title';
    titleEl.textContent = title;

    // Filled by apps through titlebar.js.
    const toolSlot = document.createElement('div');
    toolSlot.className = 'os-win-tools';

    const agentSlot = document.createElement('span');
    agentSlot.className = 'os-win-agent-slot';
    agentSlot.dataset.agentSlot = '';

    const controls = document.createElement('div');
    controls.className = 'os-win-controls';

    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'os-win-btn is-share';
    shareBtn.title = 'Copy link';
    shareBtn.setAttribute('aria-label', `Copy link to ${title}`);
    shareBtn.append(createControlIcon('share'));

    const minBtn = document.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'os-win-btn is-minimize';
    minBtn.title = 'Minimize';
    minBtn.setAttribute('aria-label', `Minimize ${title}`);
    minBtn.append(createControlIcon('minimize'));

    const maxBtn = document.createElement('button');
    maxBtn.type = 'button';
    maxBtn.className = 'os-win-btn is-maximize';
    maxBtn.title = 'Maximize';
    maxBtn.setAttribute('aria-label', `Maximize ${title}`);
    maxBtn.setAttribute('aria-pressed', 'false');
    maxBtn.append(createControlIcon('maximize'));

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'os-win-btn is-close';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', `Close ${title}`);
    closeBtn.append(createControlIcon('close'));

    const showShare = spec.showShare !== false;
    if (showShare) {
      controls.append(shareBtn, minBtn, maxBtn, closeBtn);
    } else {
      controls.append(minBtn, maxBtn, closeBtn);
    }
    titlebar.append(iconEl, titleEl, toolSlot, agentSlot, controls);

    const contentWrap = document.createElement('div');
    contentWrap.className = 'os-window-content-wrap';

    const body = document.createElement('div');
    body.className = 'os-window-body';
    if (spec.content) {
      body.append(spec.content);
    }

    const focusShield = document.createElement('div');
    focusShield.className = 'os-window-focus-shield';
    focusShield.setAttribute('aria-hidden', 'true');
    focusShield.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      focus(id);
    });

    contentWrap.append(body, focusShield);
    el.append(titlebar, contentWrap);

    const win = {
      id,
      slug,
      title,
      icon,
      el,
      titlebar,
      body,
      agentSlot,
      maxBtn,
      frame: spec.frame || null,
      getFrameWindow: spec.getFrameWindow || null,
      rect: restored.rect,
      snap: restored?.snap || null,
      restoreRect: restored?.restoreRect || null,
      desktop: savedDesktop,
      documentPath,
      minimized: Boolean(spec.minimized),
      closing: false,
      paused: null,
      animTimer: null,
      animHandler: null,
      copyTimer: null,
      onClose: spec.onClose || null,
      beforeClose: spec.beforeClose || null,
      onFocus: spec.onFocus || null,
      onMinimize: spec.onMinimize || null,
      onMaximize: spec.onMaximize || null,
      onShare: spec.onShare || null,
      handle: null,
    };

    const handle = {
      id,
      slug,
      title,
      element: el,
      titlebar,
      body,
      agentSlot,
      toolSlot,
      focus: () => focus(id),
      minimize: () => minimize(id),
      restore: () => restore(id),
      maximize: () => setSnap(id, 'maximize'),
      unmaximize: () => clearSnap(id),
      snap: (zone) => setSnap(id, zone),
      close: () => close(id),
      requestClose: () => requestClose(id),
      setFrame: (frame) => {
        win.frame = frame;
        sendFrameMessage(win, win.paused ? 'pause' : 'resume');
      },
      getRect: () => ({ ...win.rect }),
      getSnap: () => win.snap,
      getDesktop: () => win.desktop,
      getDocumentPath: () => win.documentPath || null,
      setDocumentPath: (path) => setDocumentPath(id, path),
      isMinimized: () => win.minimized,
    };
    win.handle = handle;

    shareBtn.addEventListener('click', async () => {
      const url = buildShareUrl(slug);
      const copied = await copyTextToClipboard(url);
      if (win.copyTimer) clearTimeout(win.copyTimer);
      if (copied) {
        shareBtn.classList.add('is-copied');
        shareBtn.title = 'Copied link';
        shareBtn.replaceChildren(createControlIcon('check'));
        announce(`Copied link to ${title}`);
        win.copyTimer = setTimeout(() => {
          shareBtn.classList.remove('is-copied');
          shareBtn.title = 'Copy link';
          shareBtn.replaceChildren(createControlIcon('share'));
          win.copyTimer = null;
        }, COPY_FEEDBACK_MS);
      } else {
        announce(`Link: ${url}`);
      }
      if (typeof win.onShare === 'function') win.onShare(url, copied, handle);
    });

    minBtn.addEventListener('click', () => minimize(id));
    maxBtn.addEventListener('click', () => toggleMaximize(id));
    closeBtn.addEventListener('click', () => void requestClose(id));

    for (const dir of RESIZE_DIRS) {
      const resizeHandle = document.createElement('div');
      resizeHandle.className = `os-window-resize is-${dir}`;
      resizeHandle.dataset.resize = dir;
      resizeHandle.setAttribute('aria-hidden', 'true');
      attachResize(win, resizeHandle, dir);
      el.append(resizeHandle);
    }

    attachDrag(win);
    syncWindowChrome(win);
    if (!isPhoneLayout()) {
      setWindowSize(el, win.rect.width, win.rect.height);
    }

    windows.set(id, win);
    zOrder.push(id);
    if (win.minimized) {
      win.el.classList.add('is-minimized');
      win.el.hidden = true;
      win.el.setAttribute('aria-hidden', 'true');
      focusedId = focusTopAvailable();
    } else {
      focusedId = id;
    }
    layer.append(el);
    applyDesktop();
    applyFocusState();

    if (isPhoneLayout()) {
      clearInlineRect(el);
      if (prefersReducedMotion()) {
        el.style.opacity = '1';
      } else {
        el.style.opacity = '0';
        el.style.transform = 'translate3d(0, 24px, 0) scale(0.97)';
        void el.offsetWidth;
        el.classList.add('is-animating');
        el.style.opacity = '1';
        el.style.transform = 'translate3d(0, 0, 0) scale(1)';
        runTransition(win, () => {
          if (isPhoneLayout()) clearInlineRect(el);
        });
      }
    } else if (prefersReducedMotion()) {
      el.style.opacity = '1';
      setWindowTransform(el, win.rect.x, win.rect.y, 1, 1);
    } else {
      el.style.opacity = '0';
      setWindowTransform(el, win.rect.x, win.rect.y + 18, 0.95, 0.95);
      void el.offsetWidth;
      el.classList.add('is-animating');
      el.style.opacity = '1';
      setWindowTransform(el, win.rect.x, win.rect.y, 1, 1);
      runTransition(win);
    }

    savePlacement(win);
    if (typeof win.onFocus === 'function') win.onFocus(handle);
    emitChange();
    return handle;
  }

  function handleViewportResize() {
    if (isPhoneLayout()) {
      for (const win of windows.values()) {
        if (!win.closing) clearInlineRect(win.el);
      }
      return;
    }
    const workArea = getWorkArea();
    for (const win of windows.values()) {
      if (win.closing) continue;
      if (win.snap) {
        const snappedRect = getSnapRect(win.snap, workArea);
        if (snappedRect) {
          win.rect = snappedRect;
          if (!win.minimized) {
            setWindowSize(win.el, snappedRect.width, snappedRect.height);
            setWindowTransform(win.el, snappedRect.x, snappedRect.y);
          }
        }
        if (win.restoreRect) {
          win.restoreRect = clampRect(win.restoreRect, workArea);
        }
      } else {
        const clamped = clampRect(win.rect, workArea);
        win.rect = clamped;
        if (!win.minimized) {
          setWindowSize(win.el, clamped.width, clamped.height);
          setWindowTransform(win.el, clamped.x, clamped.y);
        }
      }
    }
  }

  function syncLayout() {
    // A phone layout shows every window's app; coming back, stay with the one in use.
    const inUse = windows.get(focusedId);
    const moved = Boolean(inUse && isAway(inUse));
    if (moved) desktop = inUse.desktop;
    applyDesktop();
    if (isPhoneLayout()) {
      updateSnapPreview(null);
      for (const win of windows.values()) {
        if (win.closing) continue;
        clearAnimTimer(win);
        win.el.classList.remove('is-animating', 'is-interacting');
        clearInlineRect(win.el);
        win.el.style.opacity = win.minimized ? '0' : '1';
      }
    } else {
      handleViewportResize();
      for (const win of windows.values()) {
        if (win.closing) continue;
        clearAnimTimer(win);
        win.el.classList.remove('is-animating');
        win.el.style.opacity = win.minimized ? '0' : '1';
      }
    }
    if (moved) emitChange();
  }

  window.addEventListener('resize', handleViewportResize);

  function setFrame(id, frame) {
    const win = windows.get(id);
    if (!win || win.closing) return false;
    win.handle.setFrame(frame);
    return true;
  }

  function getWindow(id) {
    const win = windows.get(id);
    return win && !win.closing ? win.handle : null;
  }

  function setDocumentPath(id, path) {
    const win = windows.get(id);
    if (!win || win.closing) return false;
    win.documentPath = readDocumentPath(path);
    savePlacement(win);
    emitChange();
    return true;
  }

  function setTitle(id, title) {
    const win = windows.get(id);
    if (!win || win.closing || !title || win.title === title) return;
    win.title = title;
    win.el.setAttribute('aria-label', title);
    win.titlebar.querySelector('.os-win-title').textContent = title;
    for (const [name, word] of [['minimize', 'Minimize'], ['close', 'Close']]) win.titlebar.querySelector(`.is-${name}`).setAttribute('aria-label', `${word} ${title}`);
    syncWindowChrome(win);
    emitChange();
  }

  function getWindows() {
    return zOrder
      .map((id) => windows.get(id))
      .filter((win) => win && !win.closing)
      .map((win, index) => ({
        id: win.id,
        slug: win.slug,
        appId: win.slug,
        title: win.title,
        icon: win.icon,
        minimized: win.minimized,
        desktop: win.desktop,
        away: isAway(win),
        focused: win.id === focusedId && !win.minimized && !isAway(win),
        snap: win.snap,
        restoreRect: win.restoreRect ? { ...win.restoreRect } : null,
        x: win.rect.x,
        y: win.rect.y,
        width: win.rect.width,
        height: win.rect.height,
        z: index,
        path: win.documentPath || null,
        documentPath: win.documentPath || null,
      }));
  }

  const getDesktop = () => desktop;

  function getFocusedId() {
    return focusedId;
  }

  function destroy() {
    destroyed = true;
    window.removeEventListener('resize', handleViewportResize);
    for (const win of windows.values()) {
      clearAnimTimer(win);
      if (win.copyTimer) clearTimeout(win.copyTimer);
    }
    windows.clear();
    zOrder = [];
    focusedId = null;
    layer.remove();
  }

  return {
    open,
    focus,
    minimize,
    restore,
    toggleMaximize,
    snap: setSnap,
    unsnap: clearSnap,
    close,
    requestClose,
    setFrame,
    getWindow,
    getWindows,
    getFocusedId,
    getDesktop,
    goToDesktop,
    moveToDesktop,
    getWorkArea,
    syncLayout,
    setDocumentPath,
    setTitle,
    captureLayout: () => ({
      desktop,
      focusedId,
      windows: getWindows(),
    }),
    destroy,
  };
}

function readDocumentPath(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.startsWith('/') ? trimmed : null;
}
