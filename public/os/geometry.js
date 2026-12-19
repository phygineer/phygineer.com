/*
 * Pure window geometry helpers for Phygineer Web OS.
 * Covers cascading, clamping, 8-way resizing, snap-zone hit testing,
 * snap/unsnap state transitions, and persisted placement normalization.
 * No DOM or IndexedDB access: safe to import in Node tests.
 */

export const DEFAULT_WINDOW_WIDTH = 760;
export const DEFAULT_WINDOW_HEIGHT = 520;
export const MIN_WINDOW_WIDTH = 320;
export const MIN_WINDOW_HEIGHT = 220;

export const CASCADE_ORIGIN_X = 48;
export const CASCADE_ORIGIN_Y = 36;
export const CASCADE_OFFSET_X = 28;
export const CASCADE_OFFSET_Y = 28;

export const SNAP_EDGE_THRESHOLD = 20;
export const SNAP_CORNER_RATIO = 0.22;
export const SNAP_CORNER_WIDTH_RATIO = 0.12;
export const SNAP_CORNER_MIN = 48;
export const SNAP_CORNER_MAX = 140;

export const SNAP_ZONES = Object.freeze([
  'maximize',
  'left',
  'right',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]);

const SNAP_ZONE_SET = new Set(SNAP_ZONES);

function toFinite(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const x = Math.round(toFinite(bounds.x, 0));
  const y = Math.round(toFinite(bounds.y, 0));
  const width = Math.max(0, Math.round(toFinite(bounds.width, 0)));
  const height = Math.max(0, Math.round(toFinite(bounds.height, 0)));
  return { x, y, width, height };
}

function effectiveMinSize(bounds, minWidth = MIN_WINDOW_WIDTH, minHeight = MIN_WINDOW_HEIGHT) {
  return {
    minW: Math.max(0, Math.min(Math.round(toFinite(minWidth, MIN_WINDOW_WIDTH)), bounds.width)),
    minH: Math.max(0, Math.min(Math.round(toFinite(minHeight, MIN_WINDOW_HEIGHT)), bounds.height)),
  };
}

/**
 * Return true if zone is one of the supported snap zone identifiers.
 */
export function isSnapZone(zone) {
  return typeof zone === 'string' && SNAP_ZONE_SET.has(zone);
}

/**
 * Compute the usable work area inside a viewport after reserving edge insets (e.g., dock).
 */
export function createWorkArea(viewport, insets = {}) {
  const vw = Math.max(0, Math.round(toFinite(viewport?.width, 0)));
  const vh = Math.max(0, Math.round(toFinite(viewport?.height, 0)));
  const top = Math.max(0, Math.round(toFinite(insets.top, 0)));
  const right = Math.max(0, Math.round(toFinite(insets.right, 0)));
  const bottom = Math.max(0, Math.round(toFinite(insets.bottom, 0)));
  const left = Math.max(0, Math.round(toFinite(insets.left, 0)));

  return {
    x: left,
    y: top,
    width: Math.max(0, vw - left - right),
    height: Math.max(0, vh - top - bottom),
  };
}

/**
 * Clamp a window rectangle so its size and position stay fully within bounds.
 * When bounds are smaller than the minimum size, the window shrinks to fit bounds.
 */
export function clampRect(rect, bounds, options = {}) {
  const area = normalizeBounds(bounds);
  const { minW, minH } = effectiveMinSize(area, options.minWidth, options.minHeight);

  const rawWidth = Math.round(toFinite(rect?.width, DEFAULT_WINDOW_WIDTH));
  const rawHeight = Math.round(toFinite(rect?.height, DEFAULT_WINDOW_HEIGHT));

  const width = Math.min(area.width, Math.max(minW, rawWidth));
  const height = Math.min(area.height, Math.max(minH, rawHeight));

  const maxX = area.x + area.width - width;
  const maxY = area.y + area.height - height;

  const rawX = Math.round(toFinite(rect?.x, area.x));
  const rawY = Math.round(toFinite(rect?.y, area.y));

  const x = Math.min(maxX, Math.max(area.x, rawX));
  const y = Math.min(maxY, Math.max(area.y, rawY));

  return { x, y, width, height };
}

export function centeredRect(bounds, options = {}) {
  const area = normalizeBounds(bounds);
  const rect = clampRect(options, area, options);
  rect.x = area.x + Math.round((area.width - rect.width) / 2);
  rect.y = area.y + Math.round((area.height - rect.height) / 2);
  return rect;
}

/**
 * Compute the cascaded rectangle for a new window at the given index.
 * Wraps cleanly inside the work area when the stack reaches an edge.
 */
export function cascadeRect(index, bounds, options = {}) {
  const area = normalizeBounds(bounds);
  const width = toFinite(options.width, DEFAULT_WINDOW_WIDTH);
  const height = toFinite(options.height, DEFAULT_WINDOW_HEIGHT);
  const originX = toFinite(options.originX, CASCADE_ORIGIN_X);
  const originY = toFinite(options.originY, CASCADE_ORIGIN_Y);
  const offsetX = Math.max(0, toFinite(options.offsetX, CASCADE_OFFSET_X));
  const offsetY = Math.max(0, toFinite(options.offsetY, CASCADE_OFFSET_Y));

  const sized = clampRect({ x: area.x, y: area.y, width, height }, area, options);

  const availX = Math.max(0, area.width - sized.width - originX);
  const availY = Math.max(0, area.height - sized.height - originY);

  const stepsX = offsetX > 0 ? Math.floor(availX / offsetX) + 1 : 1;
  const stepsY = offsetY > 0 ? Math.floor(availY / offsetY) + 1 : 1;
  const steps = Math.max(1, Math.min(stepsX, stepsY));

  const rawIndex = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  const step = rawIndex % steps;

  return clampRect(
    {
      x: area.x + originX + step * offsetX,
      y: area.y + originY + step * offsetY,
      width: sized.width,
      height: sized.height,
    },
    area,
    options,
  );
}

/**
 * Resize a window rectangle from one of the 8 edges/corners ('n','s','e','w','ne','nw','se','sw').
 * Keeps the opposite edge anchored when hitting min/max constraints or work-area edges.
 */
export function resizeRect(startRect, edge, dx, dy, bounds, options = {}) {
  const area = normalizeBounds(bounds);
  const start = clampRect(startRect, area, options);
  const { minW, minH } = effectiveMinSize(area, options.minWidth, options.minHeight);

  const deltaX = Math.round(toFinite(dx, 0));
  const deltaY = Math.round(toFinite(dy, 0));
  const dir = typeof edge === 'string' ? edge : '';

  let left = start.x;
  let right = start.x + start.width;
  let top = start.y;
  let bottom = start.y + start.height;

  const areaRight = area.x + area.width;
  const areaBottom = area.y + area.height;

  if (dir.includes('e')) {
    right = Math.min(areaRight, Math.max(left + minW, right + deltaX));
  }
  if (dir.includes('w')) {
    left = Math.max(area.x, Math.min(right - minW, left + deltaX));
  }
  if (dir.includes('s')) {
    bottom = Math.min(areaBottom, Math.max(top + minH, bottom + deltaY));
  }
  if (dir.includes('n')) {
    top = Math.max(area.y, Math.min(bottom - minH, top + deltaY));
  }

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * Hit-test pointer coordinates against snap zones along the edges of bounds.
 * Returns one of SNAP_ZONES or null when outside snap zones.
 */
export function getSnapZone(x, y, bounds, options = {}) {
  const area = normalizeBounds(bounds);
  if (area.width <= 0 || area.height <= 0) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  const edge = Math.max(1, toFinite(options.edgeThreshold, SNAP_EDGE_THRESHOLD));
  const cornerMin = Math.max(1, toFinite(options.cornerMin, SNAP_CORNER_MIN));
  const cornerMax = Math.max(cornerMin, toFinite(options.cornerMax, SNAP_CORNER_MAX));
  const cornerRatio = toFinite(options.cornerRatio, SNAP_CORNER_RATIO);
  const cornerWidthRatio = toFinite(options.cornerWidthRatio, SNAP_CORNER_WIDTH_RATIO);

  // Cap corners to one-third so a middle strip always remains for half/maximize snaps.
  const cornerH = Math.min(
    Math.floor(area.height / 3),
    Math.min(cornerMax, Math.max(cornerMin, Math.round(area.height * cornerRatio))),
  );
  const cornerW = Math.min(
    Math.floor(area.width / 3),
    Math.min(cornerMax, Math.max(cornerMin, Math.round(area.width * cornerWidthRatio))),
  );

  const relX = x - area.x;
  const relY = y - area.y;

  const nearLeft = relX <= edge;
  const nearRight = relX >= area.width - edge;
  const nearTop = relY <= edge;
  const nearBottom = relY >= area.height - edge;

  if (nearLeft) {
    if (relY <= cornerH) return 'top-left';
    if (relY >= area.height - cornerH) return 'bottom-left';
    return 'left';
  }

  if (nearRight) {
    if (relY <= cornerH) return 'top-right';
    if (relY >= area.height - cornerH) return 'bottom-right';
    return 'right';
  }

  if (nearTop) {
    if (relX <= cornerW) return 'top-left';
    if (relX >= area.width - cornerW) return 'top-right';
    return 'maximize';
  }

  if (nearBottom) {
    if (relX <= cornerW) return 'bottom-left';
    if (relX >= area.width - cornerW) return 'bottom-right';
  }

  return null;
}

/**
 * Compute the exact rectangle for a snap zone inside bounds.
 * Returns null for unrecognized zones or empty bounds.
 */
export function getSnapRect(zone, bounds, options = {}) {
  if (!isSnapZone(zone)) return null;
  const area = normalizeBounds(bounds);
  if (area.width <= 0 || area.height <= 0) return null;

  const gap = Math.max(0, Math.round(toFinite(options.gap, 0)));
  const ix = area.x + gap;
  const iy = area.y + gap;
  const iw = Math.max(0, area.width - gap * 2);
  const ih = Math.max(0, area.height - gap * 2);

  const halfW = Math.max(0, Math.floor((iw - gap) / 2));
  const halfH = Math.max(0, Math.floor((ih - gap) / 2));
  const rightX = ix + halfW + gap;
  const rightW = Math.max(0, iw - halfW - gap);
  const bottomY = iy + halfH + gap;
  const bottomH = Math.max(0, ih - halfH - gap);

  switch (zone) {
    case 'maximize':
      return { x: ix, y: iy, width: iw, height: ih };
    case 'left':
      return { x: ix, y: iy, width: halfW, height: ih };
    case 'right':
      return { x: rightX, y: iy, width: rightW, height: ih };
    case 'top-left':
      return { x: ix, y: iy, width: halfW, height: halfH };
    case 'top-right':
      return { x: rightX, y: iy, width: rightW, height: halfH };
    case 'bottom-left':
      return { x: ix, y: bottomY, width: halfW, height: bottomH };
    case 'bottom-right':
      return { x: rightX, y: bottomY, width: rightW, height: bottomH };
    default:
      return null;
  }
}

/**
 * Apply a snap zone to a window geometry state, preserving the pre-snap restoreRect.
 * Re-snapping between zones keeps the original floating restoreRect intact.
 */
export function applySnap(windowState, zone, bounds, options = {}) {
  if (!isSnapZone(zone)) {
    return unsnap(windowState, bounds, options);
  }
  const snappedRect = getSnapRect(zone, bounds, options);
  if (!snappedRect) {
    return unsnap(windowState, bounds, options);
  }

  const currentRect = clampRect(windowState?.rect, bounds, options);
  const hasSavedRestore = isSnapZone(windowState?.snap) && windowState?.restoreRect;
  const restoreRect = hasSavedRestore
    ? clampRect(windowState.restoreRect, bounds, options)
    : currentRect;

  return {
    rect: snappedRect,
    snap: zone,
    restoreRect,
  };
}

/**
 * Restore a snapped window to its pre-snap floating size and position (clamped to bounds).
 */
export function unsnap(windowState, bounds, options = {}) {
  const source =
    isSnapZone(windowState?.snap) && windowState?.restoreRect
      ? windowState.restoreRect
      : windowState?.rect;

  return {
    rect: clampRect(source, bounds, options),
    snap: null,
    restoreRect: null,
  };
}

/**
 * Restore a snapped/maximized window while dragging its title bar.
 * Keeps the pointer proportionally anchored along the restored title bar width.
 */
export function unsnapForDrag(windowState, pointerX, pointerY, grabOffsetY, bounds, options = {}) {
  const currentRect = clampRect(windowState?.rect, bounds, options);
  if (!isSnapZone(windowState?.snap)) {
    const grabOffsetX = Math.max(0, Math.min(currentRect.width, pointerX - currentRect.x));
    return {
      rect: currentRect,
      snap: null,
      restoreRect: null,
      grabOffsetX,
      grabOffsetY: Math.max(0, toFinite(grabOffsetY, 0)),
    };
  }

  const restoredSize = clampRect(windowState.restoreRect || currentRect, bounds, options);
  const ratio =
    currentRect.width > 0
      ? Math.max(0, Math.min(1, (pointerX - currentRect.x) / currentRect.width))
      : 0.5;
  const grabOffsetX = Math.round(restoredSize.width * ratio);
  const safeOffsetY = Math.max(0, toFinite(grabOffsetY, 0));

  const nextRect = clampRect(
    {
      x: Math.round(pointerX - grabOffsetX),
      y: Math.round(pointerY - safeOffsetY),
      width: restoredSize.width,
      height: restoredSize.height,
    },
    bounds,
    options,
  );

  return {
    rect: nextRect,
    snap: null,
    restoreRect: null,
    grabOffsetX,
    grabOffsetY: safeOffsetY,
  };
}

/**
 * Normalize a persisted window placement record against the current work area.
 * Returns null if the saved entry does not contain valid numeric bounds.
 */
export function normalizeWindowPlacement(saved, bounds, options = {}) {
  if (!saved || typeof saved !== 'object') return null;

  const hasRect =
    Number.isFinite(saved.x) &&
    Number.isFinite(saved.y) &&
    Number.isFinite(saved.width) &&
    Number.isFinite(saved.height);

  if (!hasRect) return null;

  const rawSnap = isSnapZone(saved.snap) ? saved.snap : null;
  const rawRestore =
    saved.restoreRect &&
    typeof saved.restoreRect === 'object' &&
    Number.isFinite(saved.restoreRect.x) &&
    Number.isFinite(saved.restoreRect.y) &&
    Number.isFinite(saved.restoreRect.width) &&
    Number.isFinite(saved.restoreRect.height)
      ? clampRect(saved.restoreRect, bounds, options)
      : null;

  if (rawSnap) {
    const snappedRect = getSnapRect(rawSnap, bounds, options);
    const restoreRect = rawRestore || clampRect(saved, bounds, options);
    return {
      rect: snappedRect || clampRect(saved, bounds, options),
      snap: snappedRect ? rawSnap : null,
      restoreRect: snappedRect ? restoreRect : null,
      minimized: Boolean(saved.minimized),
    };
  }

  return {
    rect: clampRect(saved, bounds, options),
    snap: null,
    restoreRect: null,
    minimized: Boolean(saved.minimized),
  };
}

// Compute both the initial placement and the floating rectangle before the
// first paint, so maximizing doesn't require a second animation.
export function launchPlacement(saved, area, { width, height, startMaximized } = {}) {
  const placement = normalizeWindowPlacement(saved, area) ?? {
    rect: centeredRect(area, { width, height }), snap: null, restoreRect: null,
  };
  if (startMaximized) return applySnap(placement, 'maximize', area);
  if (startMaximized === false && placement.snap === 'maximize') return unsnap(placement, area);
  return placement;
}

/**
 * Serialize a window placement into the plain object persisted in state.windows[id].
 */
export function serializeWindowPlacement(placement) {
  const rect = placement?.rect || placement;
  const snap = isSnapZone(placement?.snap) ? placement.snap : null;
  const restoreRect =
    snap && placement?.restoreRect
      ? {
          x: Math.round(toFinite(placement.restoreRect.x, 0)),
          y: Math.round(toFinite(placement.restoreRect.y, 0)),
          width: Math.round(toFinite(placement.restoreRect.width, DEFAULT_WINDOW_WIDTH)),
          height: Math.round(toFinite(placement.restoreRect.height, DEFAULT_WINDOW_HEIGHT)),
        }
      : null;

  return {
    x: Math.round(toFinite(rect?.x, 0)),
    y: Math.round(toFinite(rect?.y, 0)),
    width: Math.round(toFinite(rect?.width, DEFAULT_WINDOW_WIDTH)),
    height: Math.round(toFinite(rect?.height, DEFAULT_WINDOW_HEIGHT)),
    snap,
    restoreRect,
    minimized: Boolean(placement?.minimized),
  };
}
