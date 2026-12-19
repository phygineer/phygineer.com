import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { SETTINGS } from '../public/os/keys.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import {
  DEFAULT_INTRO_WIDGETS,
  INTRO_SEEN_KEY,
  INTRO_STAGES,
  getIntroCopy,
  getIntroSketchPaths,
  getIntroSketchViewBox,
  getIntroTimeline,
  getStageAtTime,
  hasSeenIntro,
  markIntroSeen,
  prefersReducedMotion,
  selectIntroWidgets,
  shouldPlayIntro,
} from '../public/os/intro.js';

const SAMPLE_APPS = [
  {
    slug: 'pendulum',
    title: 'Double Pendulum',
    category: 'physics',
    categoryName: 'Physics',
    icon: 'pendulum',
  },
  {
    slug: 'waves',
    title: 'Wave Tank',
    category: 'physics',
    categoryName: 'Physics',
    icon: 'wave',
  },
  {
    slug: 'titration',
    title: 'Acid-Base Titration',
    category: 'chemistry',
    categoryName: 'Chemistry',
    icon: 'flask',
  },
  {
    slug: 'fourier',
    title: 'Fourier Paint',
    category: 'mathematics',
    categoryName: 'Mathematics',
    icon: 'sigma',
  },
  {
    slug: 'neurons',
    title: 'Spiking Neurons',
    category: 'biology',
    categoryName: 'Biology',
    icon: 'brain',
  },
];

test('intro: shouldPlayIntro respects seen, force, and routeName', () => {
  assert.equal(shouldPlayIntro(), true);
  assert.equal(shouldPlayIntro({ seen: false, routeName: 'home' }), true);
  assert.equal(shouldPlayIntro({ seen: true, routeName: 'home' }), false);
  assert.equal(shouldPlayIntro({ seen: false, routeName: 'app' }), false);
  assert.equal(shouldPlayIntro({ seen: false, routeName: 'store' }), false);
  assert.equal(shouldPlayIntro({ seen: true, force: true, routeName: 'home' }), true);
  assert.equal(shouldPlayIntro({ seen: true, force: true, routeName: 'app' }), true);
});

test('intro: hasSeenIntro and markIntroSeen persist to SETTINGS store and fail safely', async () => {
  const store = createStore(createMemoryBackend());

  assert.equal(await hasSeenIntro(store), false);
  const record = await markIntroSeen(store, {
    skipped: true,
    openedStore: false,
    now: () => '2026-12-19T12:00:00.000Z',
  });
  assert.deepEqual(record, {
    done: true,
    skipped: true,
    openedStore: false,
    at: '2026-12-19T12:00:00.000Z',
    persisted: true,
  });
  assert.equal(await hasSeenIntro(store), true);
  assert.deepEqual(await store.get(SETTINGS, INTRO_SEEN_KEY), {
    done: true,
    skipped: true,
    openedStore: false,
    at: '2026-12-19T12:00:00.000Z',
  });

  // Missing or throwing store should not crash.
  assert.equal(await hasSeenIntro(null), false);
  const noStoreResult = await markIntroSeen(null, { openedStore: true });
  assert.equal(noStoreResult.done, true);
  assert.equal(noStoreResult.persisted, false);

  const brokenStore = {
    async get() {
      throw new Error('boom');
    },
    async set() {
      throw new Error('boom');
    },
  };
  assert.equal(await hasSeenIntro(brokenStore), false);
  const brokenResult = await markIntroSeen(brokenStore);
  assert.equal(brokenResult.done, true);
  assert.equal(brokenResult.persisted, false);
});

test('intro: selectIntroWidgets picks one app per category first and falls back cleanly', () => {
  const picked = selectIntroWidgets(SAMPLE_APPS, { max: 4 });
  assert.equal(picked.length, 4);
  assert.deepEqual(
    picked.map((app) => app.slug),
    ['pendulum', 'titration', 'fourier', 'neurons'],
  );

  // When fewer categories than max, fills with remaining apps.
  const filled = selectIntroWidgets(SAMPLE_APPS.slice(0, 3), { max: 3 });
  assert.deepEqual(
    filled.map((app) => app.slug),
    ['pendulum', 'titration', 'waves'],
  );

  // Empty catalog uses default curated widgets.
  const fallback = selectIntroWidgets([], { max: 3 });
  assert.equal(fallback.length, 3);
  assert.deepEqual(
    fallback.map((w) => w.slug),
    DEFAULT_INTRO_WIDGETS.slice(0, 3).map((w) => w.slug),
  );

  // Normalizes sparse entries.
  const sparse = selectIntroWidgets([{ slug: 'mystery-app' }], { max: 2 });
  assert.deepEqual(sparse, [
    {
      slug: 'mystery-app',
      title: 'mystery-app',
      category: '',
      categoryName: 'Lab',
      icon: 'atom',
    },
  ]);
});

test('intro: getIntroTimeline and getStageAtTime handle normal and reduced-motion modes', () => {
  const normal = getIntroTimeline({ reducedMotion: false, widgetCount: 4 });
  assert.equal(normal.reducedMotion, false);
  assert.equal(normal.stageStarts.sketch, 0);
  assert.ok(normal.stageStarts.widgets > normal.stageStarts.sketch);
  assert.ok(normal.stageStarts.invite > normal.stageStarts.widgets);
  assert.ok(normal.totalDurationMs > normal.stageStarts.invite);
  assert.equal(normal.widgetDelays.length, 4);
  for (let i = 1; i < normal.widgetDelays.length; i++) {
    assert.ok(normal.widgetDelays[i] > normal.widgetDelays[i - 1]);
  }
  assert.ok(normal.stageStarts.invite > normal.widgetDelays.at(-1));

  assert.equal(getStageAtTime(0, normal), 'sketch');
  assert.equal(getStageAtTime(normal.stageStarts.widgets - 1, normal), 'sketch');
  assert.equal(getStageAtTime(normal.stageStarts.widgets, normal), 'widgets');
  assert.equal(getStageAtTime(normal.stageStarts.invite - 1, normal), 'widgets');
  assert.equal(getStageAtTime(normal.stageStarts.invite, normal), 'invite');

  const reduced = getIntroTimeline({ reducedMotion: true, widgetCount: 4 });
  assert.equal(reduced.reducedMotion, true);
  assert.equal(reduced.totalDurationMs, 0);
  assert.deepEqual(reduced.stageStarts, { sketch: 0, widgets: 0, invite: 0 });
  assert.deepEqual(reduced.widgetDelays, [0, 0, 0, 0]);
  assert.equal(getStageAtTime(0, reduced), 'invite');
});

test('intro: whiteboard sketch paths are valid, unique, grouped, and cloned', () => {
  const viewBox = getIntroSketchViewBox();
  assert.match(viewBox, /^0 0 \d+ \d+$/);

  const paths = getIntroSketchPaths();
  assert.ok(paths.length >= 8);

  const ids = new Set();
  const groups = new Set();
  for (const spec of paths) {
    assert.equal(typeof spec.id, 'string');
    assert.equal(ids.has(spec.id), false, `duplicate sketch id ${spec.id}`);
    ids.add(spec.id);
    groups.add(spec.group);
    assert.match(spec.d, /^M\s+/);
    assert.ok(spec.approxLength > 0, `${spec.id} length`);
    assert.ok(spec.delayMs >= 0, `${spec.id} delay`);
    assert.ok(spec.durationMs > 0, `${spec.id} duration`);
    assert.ok(spec.strokeWidth > 0, `${spec.id} strokeWidth`);
  }

  for (const expectedGroup of ['wave', 'pendulum', 'orbit', 'connector']) {
    assert.ok(groups.has(expectedGroup), `missing sketch group ${expectedGroup}`);
  }

  paths[0].id = 'mutated';
  assert.notEqual(getIntroSketchPaths()[0].id, 'mutated');
});

test('intro: getIntroCopy covers every stage and explains the personal offline desktop', () => {
  for (const stage of INTRO_STAGES) {
    const copy = getIntroCopy(stage);
    assert.ok(copy.heading.length > 0, stage);
    assert.ok(copy.subtitle.length > 0, stage);
    assert.ok(copy.status.length > 0, stage);
  }
  const invite = getIntroCopy('invite');
  assert.match(invite.heading, /personal OS.*browser/i);
  assert.match(invite.subtitle, /offline/i);
  assert.match(invite.status, /desktop/i);
});

test('intro: prefersReducedMotion reads matchMedia safely', () => {
  assert.equal(prefersReducedMotion(null), false);
  assert.equal(prefersReducedMotion({}), false);
  assert.equal(
    prefersReducedMotion({ matchMedia: (q) => ({ matches: q.includes('reduce') }) }),
    true,
  );
  assert.equal(prefersReducedMotion({ matchMedia: () => ({ matches: false }) }), false);
  assert.equal(
    prefersReducedMotion({
      matchMedia() {
        throw new Error('unsupported');
      },
    }),
    false,
  );
});

test('intro: source uses safe DOM APIs (no innerHTML) and honours prefers-reduced-motion', async () => {
  const [introSrc, shellCss] = await Promise.all([
    readFile(new URL('../public/os/intro.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/os/shell.css', import.meta.url), 'utf8'),
  ]);
  assert.doesNotMatch(introSrc, /\.innerHTML\s*=/);
  assert.match(introSrc, /role.*dialog/);
  assert.match(introSrc, /Skip intro/);
  assert.doesNotMatch(introSrc, /Open Store|Explore desktop/);
  assert.match(introSrc, /Go to desktop/);
  assert.match(shellCss, /\.os-intro-overlay/);
  assert.match(shellCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.os-intro-overlay/);
});
