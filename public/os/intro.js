/*
 * First-run whiteboard intro animation for Phygineer Web OS.
 * Pure helpers (state decision, timeline, widget selection, sketch geometry) do not touch
 * DOM or IndexedDB at import time, safe to import in Node tests.
 */
import { getIconSvg } from './catalog.js';
import { SETTINGS } from './keys.js';

export const INTRO_SEEN_KEY = 'intro:seen';
export const INTRO_STAGES = Object.freeze(['sketch', 'widgets', 'invite']);

export const INTRO_STAGE_TIMINGS = Object.freeze({
  sketch: 0,
  widgets: 1850,
  invite: 3400,
  total: 3750,
});

export const DEFAULT_INTRO_WIDGETS = Object.freeze([
  Object.freeze({
    slug: 'physics-preview',
    title: 'Wave Optics',
    category: 'physics',
    categoryName: 'Physics',
    icon: 'wave',
  }),
  Object.freeze({
    slug: 'chemistry-preview',
    title: 'Reaction Kinetics',
    category: 'chemistry',
    categoryName: 'Chemistry',
    icon: 'flask',
  }),
  Object.freeze({
    slug: 'math-preview',
    title: 'Fourier Harmonics',
    category: 'mathematics',
    categoryName: 'Mathematics',
    icon: 'sigma',
  }),
  Object.freeze({
    slug: 'biology-preview',
    title: 'Neural Dynamics',
    category: 'biology',
    categoryName: 'Biology',
    icon: 'brain',
  }),
]);

const SVG_NS = 'http://www.w3.org/2000/svg';
const EXIT_ANIM_MS = 280;
const SKETCH_VIEWBOX = '0 0 640 200';

const SKETCH_PATHS = Object.freeze([
  // Left cluster: axes and sine wave.
  Object.freeze({
    id: 'axes-y',
    group: 'wave',
    d: 'M 56 146 C 56 112, 55 78, 56 44',
    approxLength: 108,
    delayMs: 120,
    durationMs: 360,
    strokeWidth: 2,
    dashed: false,
    muted: true,
  }),
  Object.freeze({
    id: 'axes-x',
    group: 'wave',
    d: 'M 44 134 C 98 135, 152 133, 212 134',
    approxLength: 172,
    delayMs: 260,
    durationMs: 420,
    strokeWidth: 2,
    dashed: false,
    muted: true,
  }),
  Object.freeze({
    id: 'sine-wave',
    group: 'wave',
    d: 'M 56 96 C 72 52, 92 52, 108 96 C 124 140, 144 140, 160 96 C 176 52, 194 52, 208 92',
    approxLength: 240,
    delayMs: 460,
    durationMs: 680,
    strokeWidth: 2.6,
    dashed: false,
    muted: false,
  }),
  // Center cluster: pendulum support, arc, rod, and bob.
  Object.freeze({
    id: 'pendulum-beam',
    group: 'pendulum',
    d: 'M 278 40 C 304 39, 336 41, 362 40',
    approxLength: 90,
    delayMs: 620,
    durationMs: 280,
    strokeWidth: 2.4,
    dashed: false,
    muted: true,
  }),
  Object.freeze({
    id: 'pendulum-rest',
    group: 'pendulum',
    d: 'M 320 40 L 320 132',
    approxLength: 96,
    delayMs: 740,
    durationMs: 280,
    strokeWidth: 1.5,
    dashed: true,
    muted: true,
  }),
  Object.freeze({
    id: 'pendulum-rod',
    group: 'pendulum',
    d: 'M 320 40 C 334 72, 344 96, 355 120',
    approxLength: 96,
    delayMs: 840,
    durationMs: 360,
    strokeWidth: 2.2,
    dashed: false,
    muted: false,
  }),
  Object.freeze({
    id: 'pendulum-bob',
    group: 'pendulum',
    d: 'M 355 112 C 363 112, 368 118, 368 125 C 368 133, 362 138, 355 138 C 347 138, 342 132, 342 125 C 342 118, 348 112, 355 112',
    approxLength: 90,
    delayMs: 1020,
    durationMs: 320,
    strokeWidth: 2.5,
    dashed: false,
    muted: false,
  }),
  Object.freeze({
    id: 'pendulum-arc',
    group: 'pendulum',
    d: 'M 272 116 Q 320 156 368 116',
    approxLength: 120,
    delayMs: 960,
    durationMs: 420,
    strokeWidth: 1.75,
    dashed: true,
    muted: true,
  }),
  // Right cluster: orbital loops and nucleus.
  Object.freeze({
    id: 'orbit-primary',
    group: 'orbit',
    d: 'M 454 96 C 454 66, 514 58, 558 76 C 594 92, 594 120, 552 128 C 508 136, 454 126, 454 96',
    approxLength: 320,
    delayMs: 900,
    durationMs: 560,
    strokeWidth: 2.3,
    dashed: false,
    muted: false,
  }),
  Object.freeze({
    id: 'orbit-secondary',
    group: 'orbit',
    d: 'M 480 136 C 460 112, 488 64, 526 52 C 562 40, 582 64, 566 102 C 550 136, 502 160, 480 136',
    approxLength: 310,
    delayMs: 1080,
    durationMs: 540,
    strokeWidth: 1.85,
    dashed: false,
    muted: true,
  }),
  Object.freeze({
    id: 'orbit-nucleus',
    group: 'orbit',
    d: 'M 522 90 C 527 90, 530 94, 530 98 C 530 103, 526 106, 522 106 C 517 106, 514 102, 514 98 C 514 94, 518 90, 522 90',
    approxLength: 56,
    delayMs: 1240,
    durationMs: 260,
    strokeWidth: 2.8,
    dashed: false,
    muted: false,
  }),
  // Whiteboard baseline and sketch guides down to app widgets.
  Object.freeze({
    id: 'baseline-rule',
    group: 'connector',
    d: 'M 92 166 C 212 172, 428 162, 548 168',
    approxLength: 465,
    delayMs: 1320,
    durationMs: 460,
    strokeWidth: 2,
    dashed: false,
    muted: true,
  }),
  Object.freeze({
    id: 'connector-left',
    group: 'connector',
    d: 'M 140 168 C 138 178, 134 185, 132 192',
    approxLength: 28,
    delayMs: 1620,
    durationMs: 220,
    strokeWidth: 1.8,
    dashed: true,
    muted: true,
  }),
  Object.freeze({
    id: 'connector-center',
    group: 'connector',
    d: 'M 320 167 C 320 176, 320 184, 320 192',
    approxLength: 26,
    delayMs: 1680,
    durationMs: 220,
    strokeWidth: 1.8,
    dashed: true,
    muted: true,
  }),
  Object.freeze({
    id: 'connector-right',
    group: 'connector',
    d: 'M 500 167 C 502 178, 506 185, 508 192',
    approxLength: 28,
    delayMs: 1740,
    durationMs: 220,
    strokeWidth: 1.8,
    dashed: true,
    muted: true,
  }),
]);

/**
 * Decide whether the first-run intro should play.
 * - force (e.g. Replay from Settings) always plays.
 * - seen skips playback on subsequent visits.
 * - deep links to /apps/<slug> skip auto-play so shared links open directly.
 */
export function shouldPlayIntro({ seen = false, force = false, routeName = 'home' } = {}) {
  if (force) return true;
  if (seen) return false;
  if (routeName === 'app' || routeName === 'store') return false;
  return true;
}

/**
 * Check IndexedDB settings store for whether the intro has already been seen.
 */
export async function hasSeenIntro(store) {
  if (!store || typeof store.get !== 'function') return false;
  try {
    const record = await store.get(SETTINGS, INTRO_SEEN_KEY);
    return Boolean(record && record.done === true);
  } catch {
    return false;
  }
}

/**
 * Mark the first-run intro as seen in IndexedDB settings store.
 */
export async function markIntroSeen(
  store,
  { skipped = false, openedStore = false, now = () => new Date().toISOString() } = {},
) {
  const payload = {
    done: true,
    skipped: Boolean(skipped),
    openedStore: Boolean(openedStore),
    at: typeof now === 'function' ? now() : new Date().toISOString(),
  };

  if (!store || typeof store.set !== 'function') {
    return { ...payload, persisted: false };
  }

  try {
    await store.set(SETTINGS, INTRO_SEEN_KEY, payload);
    return { ...payload, persisted: true };
  } catch {
    return { ...payload, persisted: false };
  }
}

/**
 * Pick a diverse preview set of app widgets (one per category first) for the whiteboard.
 * Falls back to curated defaults if the catalog is empty or unavailable.
 */
export function selectIntroWidgets(apps, { max = 4 } = {}) {
  const limit = Number.isInteger(max) && max > 0 ? max : 4;
  const list = Array.isArray(apps)
    ? apps.filter((app) => app && typeof app.slug === 'string' && app.slug.trim())
    : [];

  if (list.length === 0) {
    return DEFAULT_INTRO_WIDGETS.slice(0, limit).map((item) => ({ ...item }));
  }

  const picked = [];
  const usedSlugs = new Set();
  const usedCategories = new Set();

  for (const app of list) {
    if (picked.length >= limit) break;
    const category = typeof app.category === 'string' ? app.category.trim() : '';
    if (category && usedCategories.has(category)) continue;
    usedSlugs.add(app.slug);
    if (category) usedCategories.add(category);
    picked.push({
      slug: app.slug,
      title: typeof app.title === 'string' && app.title.trim() ? app.title.trim() : app.slug,
      category,
      categoryName:
        typeof app.categoryName === 'string' && app.categoryName.trim()
          ? app.categoryName.trim()
          : category || 'Lab',
      icon: typeof app.icon === 'string' && app.icon.trim() ? app.icon.trim() : 'atom',
    });
  }

  for (const app of list) {
    if (picked.length >= limit) break;
    if (usedSlugs.has(app.slug)) continue;
    usedSlugs.add(app.slug);
    const category = typeof app.category === 'string' ? app.category.trim() : '';
    picked.push({
      slug: app.slug,
      title: typeof app.title === 'string' && app.title.trim() ? app.title.trim() : app.slug,
      category,
      categoryName:
        typeof app.categoryName === 'string' && app.categoryName.trim()
          ? app.categoryName.trim()
          : category || 'Lab',
      icon: typeof app.icon === 'string' && app.icon.trim() ? app.icon.trim() : 'atom',
    });
  }

  return picked;
}

/**
 * Compute stage start offsets and staggered widget delays for the intro timeline.
 * Under reduced motion, all offsets collapse to 0 so the full board renders immediately.
 */
export function getIntroTimeline({ reducedMotion = false, widgetCount = 4 } = {}) {
  const count = Number.isInteger(widgetCount) && widgetCount > 0 ? widgetCount : 0;

  if (reducedMotion) {
    return {
      reducedMotion: true,
      totalDurationMs: 0,
      stageStarts: {
        sketch: 0,
        widgets: 0,
        invite: 0,
      },
      widgetDelays: Array.from({ length: count }, () => 0),
    };
  }

  const widgetsStart = INTRO_STAGE_TIMINGS.widgets;
  const widgetStepMs = 260;
  const widgetDelays = Array.from({ length: count }, (_, index) => widgetsStart + index * widgetStepMs);
  const inviteStart = Math.max(INTRO_STAGE_TIMINGS.invite, widgetsStart + count * widgetStepMs + 320);

  return {
    reducedMotion: false,
    totalDurationMs: inviteStart + 350,
    stageStarts: {
      sketch: INTRO_STAGE_TIMINGS.sketch,
      widgets: widgetsStart,
      invite: inviteStart,
    },
    widgetDelays,
  };
}

/**
 * Map elapsed milliseconds to the active intro stage.
 */
export function getStageAtTime(elapsedMs, timeline = getIntroTimeline()) {
  if (!timeline || timeline.reducedMotion) return 'invite';
  const t = typeof elapsedMs === 'number' && Number.isFinite(elapsedMs) ? elapsedMs : 0;
  if (t >= timeline.stageStarts.invite) return 'invite';
  if (t >= timeline.stageStarts.widgets) return 'widgets';
  return 'sketch';
}

/**
 * Return the whiteboard sketch path definitions.
 */
export function getIntroSketchPaths() {
  return SKETCH_PATHS.map((entry) => ({ ...entry }));
}

/**
 * Return the whiteboard viewBox string.
 */
export function getIntroSketchViewBox() {
  return SKETCH_VIEWBOX;
}

/**
 * Return the concise accessible status text for each intro stage.
 */
export function getIntroCopy(stage) {
  switch (stage) {
    case 'sketch':
      return {
        heading: 'Welcome to Phygineer',
        subtitle: 'Ideas sketched from first principles.',
        status: 'Drawing the Phygineer whiteboard.',
      };
    case 'widgets':
      return {
        heading: 'Welcome to Phygineer',
        subtitle: 'Interactive experiments, ready as modular apps.',
        status: 'Interactive app widgets are appearing.',
      };
    case 'invite':
    default:
      return {
        heading: 'Your desktop starts empty',
        subtitle: 'Open the Store to add only the experiments you want to explore.',
        status: 'Ready to open the Store or explore your desktop.',
      };
  }
}

/**
 * Safely query prefers-reduced-motion.
 */
export function prefersReducedMotion(win = typeof window !== 'undefined' ? window : null) {
  try {
    return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*                                 DOM layer                                  */
/* -------------------------------------------------------------------------- */

function createWidgetIconNode(doc, iconName) {
  const wrap = doc.createElement('span');
  wrap.className = 'os-intro-widget-icon';
  wrap.setAttribute('aria-hidden', 'true');
  const svgMarkup = getIconSvg(iconName);
  const parsed = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
  const svg = parsed.documentElement;
  if (svg && svg.nodeName.toLowerCase() === 'svg') {
    wrap.append(doc.importNode(svg, true));
  }
  return wrap;
}

function createSketchSvg(doc, { reducedMotion = false } = {}) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', SKETCH_VIEWBOX);
  svg.setAttribute('class', 'os-intro-sketch');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    'Whiteboard sketch of a sine wave, a swinging pendulum, and orbital rings.',
  );

  for (const spec of SKETCH_PATHS) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', spec.d);
    path.setAttribute('data-sketch-id', spec.id);
    path.setAttribute('data-sketch-group', spec.group);
    path.setAttribute('stroke-width', String(spec.strokeWidth));
    path.classList.add('os-intro-stroke');
    if (spec.muted) path.classList.add('is-muted');
    if (spec.dashed) path.classList.add('is-dashed');

    if (!reducedMotion) {
      path.style.setProperty('--stroke-len', String(spec.approxLength));
      path.style.setProperty('--stroke-delay', `${spec.delayMs}ms`);
      path.style.setProperty('--stroke-duration', `${spec.durationMs}ms`);
    }

    svg.append(path);
  }

  return svg;
}

function getFocusableElements(container) {
  return [...container.querySelectorAll('button, [href], input, select, textarea, [tabindex]')]
    .filter(
      (el) =>
        !el.disabled &&
        !el.hidden &&
        !el.closest?.('[inert]') &&
        el.getAttribute('aria-hidden') !== 'true' &&
        el.offsetParent !== null,
    );
}

/**
 * Create and mount the accessible whiteboard first-run overlay.
 */
export function createIntroOverlay({
  apps = [],
  reducedMotion = prefersReducedMotion(),
  onFinish = null,
  onOpenStore = null,
  doc = document,
  win = window,
  host = doc.body,
} = {}) {
  const widgets = selectIntroWidgets(apps, { max: 4 });
  const timeline = getIntroTimeline({ reducedMotion, widgetCount: widgets.length });
  const previouslyFocused = doc.activeElement;
  const timers = [];
  let stage = reducedMotion ? 'invite' : 'sketch';
  let closed = false;

  const overlay = doc.createElement('div');
  overlay.className = 'os-intro-overlay';
  overlay.dataset.stage = stage;
  if (reducedMotion) overlay.classList.add('is-reduced-motion');

  const board = doc.createElement('div');
  board.className = 'os-intro-board';
  board.setAttribute('role', 'dialog');
  board.setAttribute('aria-modal', 'true');
  board.setAttribute('aria-labelledby', 'os-intro-title');
  board.setAttribute('aria-describedby', 'os-intro-subtitle');

  const topBar = doc.createElement('div');
  topBar.className = 'os-intro-topbar';

  const brand = doc.createElement('span');
  brand.className = 'os-intro-brand';
  brand.textContent = 'Phygineer Web OS';

  const progress = doc.createElement('div');
  progress.className = 'os-intro-progress';
  progress.setAttribute('aria-hidden', 'true');
  const dots = INTRO_STAGES.map((name) => {
    const dot = doc.createElement('span');
    dot.className = 'os-intro-dot';
    dot.dataset.step = name;
    progress.append(dot);
    return dot;
  });

  const skipBtn = doc.createElement('button');
  skipBtn.type = 'button';
  skipBtn.className = 'os-btn os-btn-sm os-btn-ghost os-intro-skip';
  skipBtn.textContent = 'Skip';
  skipBtn.setAttribute('aria-label', 'Skip intro');

  topBar.append(brand, progress, skipBtn);

  const header = doc.createElement('div');
  header.className = 'os-intro-header';

  const titleEl = doc.createElement('h1');
  titleEl.id = 'os-intro-title';
  titleEl.className = 'os-intro-title';

  const subtitleEl = doc.createElement('p');
  subtitleEl.id = 'os-intro-subtitle';
  subtitleEl.className = 'os-intro-subtitle';

  header.append(titleEl, subtitleEl);

  const sketchWrap = doc.createElement('div');
  sketchWrap.className = 'os-intro-sketch-wrap';
  sketchWrap.append(createSketchSvg(doc, { reducedMotion }));

  const widgetsGrid = doc.createElement('ul');
  widgetsGrid.className = 'os-intro-widgets';
  widgetsGrid.setAttribute('aria-label', 'Example apps in the Store');

  widgets.forEach((widget, index) => {
    const card = doc.createElement('li');
    card.className = 'os-intro-widget';
    if (!reducedMotion) {
      const relativeDelay = Math.max(
        0,
        (timeline.widgetDelays[index] ?? 0) - timeline.stageStarts.widgets,
      );
      card.style.setProperty('--widget-delay', `${relativeDelay}ms`);
    }

    const iconNode = createWidgetIconNode(doc, widget.icon);

    const textWrap = doc.createElement('div');
    textWrap.className = 'os-intro-widget-text';

    const nameEl = doc.createElement('span');
    nameEl.className = 'os-intro-widget-title';
    nameEl.textContent = widget.title;

    const catEl = doc.createElement('span');
    catEl.className = 'os-intro-widget-cat';
    catEl.textContent = widget.categoryName;

    textWrap.append(nameEl, catEl);
    card.append(iconNode, textWrap);
    widgetsGrid.append(card);
  });

  const footer = doc.createElement('div');
  footer.className = 'os-intro-footer';

  const actions = doc.createElement('div');
  actions.className = 'os-intro-actions';

  const openStoreBtn = doc.createElement('button');
  openStoreBtn.type = 'button';
  openStoreBtn.className = 'os-btn os-btn-primary os-intro-cta';
  openStoreBtn.textContent = 'Open Store';

  const exploreBtn = doc.createElement('button');
  exploreBtn.type = 'button';
  exploreBtn.className = 'os-btn os-btn-secondary';
  exploreBtn.textContent = 'Explore desktop';

  actions.append(openStoreBtn, exploreBtn);
  footer.append(actions);

  const liveStatus = doc.createElement('div');
  liveStatus.className = 'os-sr-only';
  liveStatus.setAttribute('role', 'status');
  liveStatus.setAttribute('aria-live', 'polite');

  board.append(topBar, header, sketchWrap, widgetsGrid, footer, liveStatus);
  overlay.append(board);

  function syncStageUi(nextStage) {
    stage = nextStage;
    overlay.dataset.stage = nextStage;
    const copy = getIntroCopy(nextStage);
    titleEl.textContent = copy.heading;
    subtitleEl.textContent = copy.subtitle;
    liveStatus.textContent = copy.status;

    const activeIdx = INTRO_STAGES.indexOf(nextStage);
    dots.forEach((dot, idx) => {
      dot.classList.toggle('is-active', idx <= activeIdx);
    });

    if (nextStage === 'widgets' || nextStage === 'invite') {
      overlay.classList.add('show-widgets');
    }
    if (nextStage === 'invite') {
      overlay.classList.add('show-invite');
      footer.inert = false;
      footer.setAttribute('aria-hidden', 'false');
      skipBtn.hidden = true;
    } else {
      footer.inert = true;
      footer.setAttribute('aria-hidden', 'true');
      skipBtn.hidden = false;
    }
  }

  function clearTimers() {
    while (timers.length > 0) {
      win.clearTimeout(timers.pop());
    }
  }

  function cleanupAndRemove({ restoreFocus = true } = {}) {
    doc.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
    if (restoreFocus && previouslyFocused && typeof previouslyFocused.focus === 'function') {
      previouslyFocused.focus();
    } else if (restoreFocus) {
      doc.querySelector('.dock-item[data-dock-action="store"]')?.focus?.();
    }
  }

  function finish({ skipped = false, openedStore = false } = {}) {
    if (closed) return;
    closed = true;
    clearTimers();

    if (typeof onFinish === 'function') {
      onFinish({ skipped, openedStore });
    }

    if (openedStore && typeof onOpenStore === 'function') {
      onOpenStore();
    }

    if (reducedMotion) {
      cleanupAndRemove({ restoreFocus: !openedStore });
      return;
    }

    overlay.classList.add('is-closing');
    overlay.classList.remove('is-open');
    win.setTimeout(() => {
      cleanupAndRemove({ restoreFocus: !openedStore });
    }, EXIT_ANIM_MS);
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish({ skipped: stage !== 'invite', openedStore: false });
      return;
    }

    if (event.key === 'Tab') {
      const focusable = getFocusableElements(board);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && doc.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  skipBtn.addEventListener('click', () => {
    finish({ skipped: true, openedStore: false });
  });

  exploreBtn.addEventListener('click', () => {
    finish({ skipped: false, openedStore: false });
  });

  openStoreBtn.addEventListener('click', () => {
    finish({ skipped: false, openedStore: true });
  });

  host.append(overlay);
  doc.addEventListener('keydown', onKeyDown, true);

  syncStageUi(reducedMotion ? 'invite' : 'sketch');

  if (reducedMotion) {
    overlay.classList.add('is-open', 'is-drawing', 'show-widgets', 'show-invite');
    openStoreBtn.focus();
  } else {
    // Trigger CSS transitions after first frame so initial stroke-dashoffset/opacity paint first.
    win.requestAnimationFrame(() => {
      if (closed) return;
      overlay.classList.add('is-open', 'is-drawing');
    });

    skipBtn.focus();

    timers.push(
      win.setTimeout(() => {
        if (!closed) syncStageUi('widgets');
      }, timeline.stageStarts.widgets),
    );
    timers.push(
      win.setTimeout(() => {
        if (!closed) {
          syncStageUi('invite');
          openStoreBtn.focus();
        }
      }, timeline.stageStarts.invite),
    );
  }

  return {
    element: overlay,
    getStage: () => stage,
    skip: () => finish({ skipped: true, openedStore: false }),
    close: () => finish({ skipped: stage !== 'invite', openedStore: false }),
  };
}

let activeIntro = null;

/**
 * Play the intro overlay when first-run rules allow it (or when force is true).
 * Returns the active intro handle, or null if skipped.
 */
export async function maybePlayIntro({
  store = null,
  apps = [],
  routeName = 'home',
  force = false,
  onOpenStore = null,
  doc = document,
  win = window,
  host = doc.body,
} = {}) {
  if (activeIntro) {
    if (!force) return activeIntro;
    const previous = activeIntro;
    activeIntro = null;
    previous.close();
  }

  const seen = force ? false : await hasSeenIntro(store);
  if (!shouldPlayIntro({ seen, force, routeName })) {
    return null;
  }

  const handle = createIntroOverlay({
    apps,
    reducedMotion: prefersReducedMotion(win),
    onOpenStore,
    doc,
    win,
    host,
    onFinish: ({ skipped, openedStore }) => {
      if (activeIntro === handle) activeIntro = null;
      void markIntroSeen(store, { skipped, openedStore });
    },
  });

  activeIntro = handle;
  return handle;
}

/**
 * Replay the first-run whiteboard intro unconditionally (used from Settings).
 */
export function replayIntro(options = {}) {
  return maybePlayIntro({ ...options, force: true });
}
