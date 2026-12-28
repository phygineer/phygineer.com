import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_ALLOW,
  APP_SANDBOX,
  buildAppUrl,
  createAppFrameElement,
  createAppMessageHandler,
  openAppWindow,
} from '../public/os/app-frame.js';
import { APP_VALUE_MAX, KV, appKvKey } from '../public/os/keys.js';
import { migrateLegacy } from '../public/os/migrate.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createApp } from '../src/app.js';
import { createBuiltinSims } from '../src/builtin-sims.js';
import { createCatalogRepository, loadCatalog } from '../src/catalog.js';

function createFakeWindow() {
  const messages = [];
  return {
    messages,
    postMessage(data, targetOrigin) {
      messages.push({ data, targetOrigin });
    },
  };
}

function createFakeDocument() {
  return {
    createElement(tag) {
      const attrs = new Map();
      return {
        tagName: tag.toUpperCase(),
        className: '',
        title: '',
        src: '',
        allow: '',
        allowFullscreen: false,
        dataset: {},
        contentWindow: createFakeWindow(),
        setAttribute(name, value) {
          attrs.set(name, String(value));
        },
        getAttribute(name) {
          return attrs.has(name) ? attrs.get(name) : null;
        },
      };
    },
  };
}

function createFakeEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
    dispatch(type, event) {
      for (const fn of [...(listeners.get(type) ?? [])]) {
        fn(event);
      }
    },
  };
}

test('app-frame: APP_SANDBOX matches required tokens and never allows same-origin', () => {
  assert.equal(
    APP_SANDBOX,
    'allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads',
  );
  const tokens = APP_SANDBOX.split(/\s+/);
  assert.equal(tokens.includes('allow-same-origin'), false);
  assert.equal(APP_ALLOW, 'fullscreen; accelerometer; gyroscope; camera; microphone; clipboard-write; web-share; gamepad; focus-without-user-activation');
});

test('app-frame: buildAppUrl builds encoded sim URLs and rejects invalid slugs', () => {
  assert.equal(buildAppUrl('learning-reels'), '/experiments/learning-reels/sim/index.html');
  assert.equal(buildAppUrl('timer-555-pwm-lab'), '/experiments/timer-555-pwm-lab/sim/index.html');

  for (const bad of ['', null, undefined, 'Learning-Reels', '../etc/passwd', 'a/b', 'has space', 'a'.repeat(81)]) {
    assert.throws(() => buildAppUrl(bad), TypeError);
  }
});

test('app-frame: createAppFrameElement sets sandbox, allow, src, and accessible title', () => {
  const doc = createFakeDocument();
  const frame = createAppFrameElement({ slug: 'orbit-golf', title: 'Orbit Golf', doc });

  assert.equal(frame.tagName, 'IFRAME');
  assert.equal(frame.className, 'os-app-frame');
  assert.equal(frame.title, 'Orbit Golf app');
  assert.equal(frame.src, '/experiments/orbit-golf/sim/index.html');
  assert.equal(frame.getAttribute('sandbox'), APP_SANDBOX);
  assert.equal(frame.getAttribute('sandbox').includes('allow-same-origin'), false);
  assert.equal(frame.allow, APP_ALLOW);
  assert.match(frame.allow, /\bfullscreen\b/);
  assert.equal(frame.allowFullscreen, false, 'Chrome warns when both are set');
});

test('app-frame: handler ignores messages from other sources, bad payloads, and unknown types', async () => {
  const frameWindow = createFakeWindow();
  const otherWindow = createFakeWindow();
  const store = createStore(createMemoryBackend());
  let helloCount = 0;

  const handle = createAppMessageHandler({
    slug: 'learning-reels',
    store,
    getFrameWindow: () => frameWindow,
    onHello: () => {
      helloCount += 1;
    },
  });

  // Wrong source
  assert.equal(await handle({ source: otherWindow, data: { phy: 'hello' } }), false);
  assert.equal(await handle({ source: null, data: { phy: 'hello' } }), false);
  assert.equal(await handle(null), false);

  // Bad payload shapes
  assert.equal(await handle({ source: frameWindow, data: null }), false);
  assert.equal(await handle({ source: frameWindow, data: 'hello' }), false);
  assert.equal(await handle({ source: frameWindow, data: [] }), false);
  assert.equal(await handle({ source: frameWindow, data: {} }), false);

  // Unknown phy message (must never trigger OS tools or replies)
  assert.equal(await handle({ source: frameWindow, data: { phy: 'agent-call', tool: 'files.delete' } }), false);
  assert.equal(await handle({ source: frameWindow, data: { phy: 'store-delete', key: 'topic' } }), false);

  // Missing frameWindow
  const detached = createAppMessageHandler({
    slug: 'learning-reels',
    store,
    getFrameWindow: () => null,
  });
  assert.equal(await detached({ source: frameWindow, data: { phy: 'hello' } }), false);

  assert.equal(helloCount, 0);
  assert.equal(frameWindow.messages.length, 0);
  assert.equal(otherWindow.messages.length, 0);
});

test('app-frame: os.agentContext hands excerpt items to the host and answers the app', async () => {
  const frameWindow = createFakeWindow();
  const seen = [];
  const handle = createAppMessageHandler({
    slug: 'pdf-studio',
    getFrameWindow: () => frameWindow,
    onHostRequest: async (type, { item }) => {
      seen.push(item);
      return { ok: true, item };
    },
  });
  await handle({
    source: frameWindow,
    data: {
      phy: 'os.agentContext',
      id: 9,
      item: { kind: 'excerpt', workspaceId: 'ws', path: 'a.pdf', revision: '1', page: 2, text: 'hi', label: 'a.pdf p. 2' },
    },
  });
  const reply = frameWindow.messages.at(-1).data;
  assert.equal(reply.phy, 'os.result');
  assert.equal(reply.ok, true);
  assert.equal(seen[0].kind, 'excerpt');
  assert.equal(seen[0].page, 2);
});

test('app-frame: hello notifies callback, replies fullscreen-state with *, and pauses unfocused frames', async () => {
  const frameWindow = createFakeWindow();
  let maximized = true;
  let paused = true;
  let helloCalls = 0;

  const handle = createAppMessageHandler({
    slug: 'orbit-golf',
    getFrameWindow: () => frameWindow,
    isMaximized: () => maximized,
    isPaused: () => paused,
    onHello: () => {
      helloCalls += 1;
    },
  });

  assert.equal(await handle({ source: frameWindow, data: { phy: 'hello' } }), true);
  assert.equal(helloCalls, 1);
  assert.deepEqual(frameWindow.messages, [
    { data: { phy: 'fullscreen-state', on: true }, targetOrigin: '*' },
    { data: { phy: 'pause' }, targetOrigin: '*' },
  ]);

  maximized = false;
  paused = false;
  frameWindow.messages.length = 0;

  assert.equal(await handle({ source: frameWindow, data: { phy: 'hello' } }), true);
  assert.deepEqual(frameWindow.messages, [
    { data: { phy: 'fullscreen-state', on: false }, targetOrigin: '*' },
  ]);
});

test('app-frame: store-set and store-get persist in kv:<slug>:<key> and enforce validation', async () => {
  const frameWindow = createFakeWindow();
  const store = createStore(createMemoryBackend());
  const handle = createAppMessageHandler({
    slug: 'learning-reels',
    store,
    getFrameWindow: () => frameWindow,
  });

  // Save a value
  assert.equal(
    await handle({ source: frameWindow, data: { phy: 'store-set', key: 'topic', value: 'optics' } }),
    true,
  );
  assert.equal(await store.get(KV, appKvKey('learning-reels', 'topic')), 'optics');
  assert.equal(frameWindow.messages.length, 0);

  // Read it back
  assert.equal(
    await handle({ source: frameWindow, data: { phy: 'store-get', id: 7, key: 'topic' } }),
    true,
  );
  assert.deepEqual(frameWindow.messages.pop(), {
    data: { phy: 'store-value', id: 7, value: 'optics' },
    targetOrigin: '*',
  });

  // Missing key returns null
  assert.equal(
    await handle({ source: frameWindow, data: { phy: 'store-get', id: 8, key: 'missing' } }),
    true,
  );
  assert.deepEqual(frameWindow.messages.pop(), {
    data: { phy: 'store-value', id: 8, value: null },
    targetOrigin: '*',
  });

  // Invalid keys and oversized/non-string values are ignored
  await handle({ source: frameWindow, data: { phy: 'store-set', key: '../evil', value: 'x' } });
  await handle({ source: frameWindow, data: { phy: 'store-set', key: 'bad key', value: 'x' } });
  await handle({ source: frameWindow, data: { phy: 'store-set', key: 'k'.repeat(81), value: 'x' } });
  await handle({ source: frameWindow, data: { phy: 'store-set', key: 'num', value: 123 } });
  await handle({
    source: frameWindow,
    data: { phy: 'store-set', key: 'huge', value: 'x'.repeat(APP_VALUE_MAX + 1) },
  });
  assert.deepEqual(await store.keys(KV), ['kv:learning-reels:topic']);

  await handle({ source: frameWindow, data: { phy: 'store-get', id: 9, key: '../evil' } });
  assert.deepEqual(frameWindow.messages.pop(), {
    data: { phy: 'store-value', id: 9, value: null },
    targetOrigin: '*',
  });
});

test('app-frame: store-get handles missing/throwing store and drops replies for closed frames', async () => {
  const frameWindow = createFakeWindow();
  const brokenStore = {
    async appGet() {
      throw new Error('IDB failed');
    },
    async appSet() {
      throw new Error('QuotaExceededError');
    },
  };

  const brokenHandler = createAppMessageHandler({
    slug: 'learning-reels',
    store: brokenStore,
    getFrameWindow: () => frameWindow,
  });
  assert.equal(await brokenHandler({ source: frameWindow, data: { phy: 'store-set', key: 'a', value: 'b' } }), true);
  assert.equal(await brokenHandler({ source: frameWindow, data: { phy: 'store-get', id: 1, key: 'a' } }), true);
  assert.deepEqual(frameWindow.messages.pop(), {
    data: { phy: 'store-value', id: 1, value: null },
    targetOrigin: '*',
  });

  // Closed while async read is in flight
  let activeWindow = frameWindow;
  let resolveRead;
  const slowStore = {
    appGet() {
      return new Promise((resolve) => {
        resolveRead = resolve;
      });
    },
  };
  const slowHandler = createAppMessageHandler({
    slug: 'learning-reels',
    store: slowStore,
    getFrameWindow: () => activeWindow,
  });
  const pending = slowHandler({ source: frameWindow, data: { phy: 'store-get', id: 2, key: 'topic' } });
  activeWindow = null;
  resolveRead('late-value');
  await pending;
  assert.equal(frameWindow.messages.length, 0);
});

test('app-frame: one app cannot read or overwrite another app keys', async () => {
  const store = createStore(createMemoryBackend());
  const winA = createFakeWindow();
  const winB = createFakeWindow();

  const handleA = createAppMessageHandler({
    slug: 'app-a',
    store,
    getFrameWindow: () => winA,
  });
  const handleB = createAppMessageHandler({
    slug: 'app-b',
    store,
    getFrameWindow: () => winB,
  });

  await handleA({ source: winA, data: { phy: 'store-set', key: 'secret', value: 'alpha-only' } });

  // App B tries direct key name, namespaced key, legacy key, and path traversal
  for (const [idx, key] of ['secret', 'kv:app-a:secret', 'phy-sim:app-a:secret', '../app-a/secret'].entries()) {
    await handleB({ source: winB, data: { phy: 'store-get', id: idx + 1, key } });
    assert.deepEqual(winB.messages.pop(), {
      data: { phy: 'store-value', id: idx + 1, value: null },
      targetOrigin: '*',
    });
  }

  // App B writes same key name and attempts to spoof app-a namespace
  await handleB({ source: winB, data: { phy: 'store-set', key: 'secret', value: 'beta-value' } });
  await handleB({ source: winB, data: { phy: 'store-set', key: 'kv:app-a:secret', value: 'tampered' } });

  // App A's value is untouched
  await handleA({ source: winA, data: { phy: 'store-get', id: 99, key: 'secret' } });
  assert.deepEqual(winA.messages.pop(), {
    data: { phy: 'store-value', id: 99, value: 'alpha-only' },
    targetOrigin: '*',
  });

  // App B cannot spoof event.source as winA to trigger handleA
  assert.equal(await handleA({ source: winB, data: { phy: 'store-get', id: 100, key: 'secret' } }), false);
  assert.equal(winB.messages.length, 0);
});

test('app-frame: Learning Reels resumes migrated progress from legacy localStorage', async () => {
  const savedProgress = JSON.stringify({
    v: 1,
    seen: ['card-1', 'card-2'],
    liked: ['card-1'],
    saved: [],
    quiz: [],
    at: 'card-3',
    mode: 'explore',
  });
  const fakeEntries = new Map([
    ['phy-sim:learning-reels:topic', 'physics-basics'],
    ['phy-sim:learning-reels:progress:physics-basics', savedProgress],
  ]);
  const fakeLocalStorage = {
    get length() {
      return fakeEntries.size;
    },
    key(i) {
      return [...fakeEntries.keys()][i] ?? null;
    },
    getItem(k) {
      return fakeEntries.get(k) ?? null;
    },
  };

  const store = createStore(createMemoryBackend());
  await migrateLegacy({ localStorageLike: fakeLocalStorage, store });

  const frameWindow = createFakeWindow();
  const handle = createAppMessageHandler({
    slug: 'learning-reels',
    store,
    getFrameWindow: () => frameWindow,
  });

  await handle({ source: frameWindow, data: { phy: 'store-get', id: 1, key: 'topic' } });
  await handle({ source: frameWindow, data: { phy: 'store-get', id: 2, key: 'progress:physics-basics' } });

  assert.deepEqual(frameWindow.messages, [
    { data: { phy: 'store-value', id: 1, value: 'physics-basics' }, targetOrigin: '*' },
    { data: { phy: 'store-value', id: 2, value: savedProgress }, targetOrigin: '*' },
  ]);
});

test('app-frame: fullscreen message toggles or sets maximize and replies fullscreen-state', async () => {
  const frameWindow = createFakeWindow();
  let maximized = false;
  const calls = [];

  const handle = createAppMessageHandler({
    slug: 'circuit-forge',
    getFrameWindow: () => frameWindow,
    isMaximized: () => maximized,
    setMaximized(next) {
      calls.push(next);
      maximized = next;
    },
  });

  // Explicit true
  await handle({ source: frameWindow, data: { phy: 'fullscreen', on: true } });
  assert.equal(maximized, true);
  assert.deepEqual(frameWindow.messages.pop(), {
    data: { phy: 'fullscreen-state', on: true },
    targetOrigin: '*',
  });

  // Toggle (omitted on) -> false
  await handle({ source: frameWindow, data: { phy: 'fullscreen' } });
  assert.equal(maximized, false);
  assert.deepEqual(frameWindow.messages.pop(), {
    data: { phy: 'fullscreen-state', on: false },
    targetOrigin: '*',
  });

  // Toggle (null on) -> true
  await handle({ source: frameWindow, data: { phy: 'fullscreen', on: null } });
  assert.equal(maximized, true);
  assert.deepEqual(frameWindow.messages.pop(), {
    data: { phy: 'fullscreen-state', on: true },
    targetOrigin: '*',
  });

  // Explicit false
  await handle({ source: frameWindow, data: { phy: 'fullscreen', on: false } });
  assert.equal(maximized, false);
  assert.deepEqual(frameWindow.messages.pop(), {
    data: { phy: 'fullscreen-state', on: false },
    targetOrigin: '*',
  });

  assert.deepEqual(calls, [true, false, true, false]);
});

test('app-frame: openAppWindow wires wm, syncs maximize, avoids duplicates, and cleans up on close', () => {
  const prevDoc = globalThis.document;
  globalThis.document = createFakeDocument();

  try {
    const windowTarget = createFakeEventTarget();
    const store = createStore(createMemoryBackend());
    const windows = new Map();
    let openCalls = 0;

    const wm = {
      getWindow(id) {
        return windows.get(id) ?? null;
      },
      open(spec) {
        openCalls += 1;
        assert.equal(spec.startMaximized, true);
        // Listener must already be registered before wm.open appends the iframe.
        assert.equal(windowTarget.listenerCount('message'), 1);
        let snap = null;
        let focusCalls = 0;
        const handle = {
          id: spec.id,
          slug: spec.slug,
          element: { dataset: { paused: 'false' } },
          frame: spec.frame,
          getSnap: () => snap,
          getFocusCalls: () => focusCalls,
          focus() {
            focusCalls += 1;
          },
          maximize() {
            snap = 'maximize';
            spec.onMaximize?.(true, handle);
          },
          unmaximize() {
            snap = null;
            spec.onMaximize?.(false, handle);
          },
          close() {
            windows.delete(spec.id);
            spec.onClose?.(handle);
          },
        };
        windows.set(spec.id, handle);
        return handle;
      },
    };

    const app = { slug: 'orbit-golf', title: 'Orbit Golf', icon: 'planet' };
    const handle = openAppWindow({ wm, app, store, windowTarget });
    const frameWindow = handle.frame.contentWindow;

    // Reopening focuses existing window without creating a duplicate iframe or listener.
    const same = openAppWindow({ wm, app, store, windowTarget });
    assert.equal(same, handle);
    assert.equal(openCalls, 1);
    assert.equal(handle.getFocusCalls(), 1);
    assert.equal(windowTarget.listenerCount('message'), 1);

    // App requests fullscreen -> maximizes window and receives exactly one fullscreen-state reply.
    windowTarget.dispatch('message', { source: frameWindow, data: { phy: 'fullscreen', on: true } });
    assert.equal(handle.getSnap(), 'maximize');
    assert.deepEqual(frameWindow.messages, [
      { data: { phy: 'fullscreen-state', on: true }, targetOrigin: '*' },
    ]);

    // External unmaximize notifies the app too.
    handle.unmaximize();
    assert.deepEqual(frameWindow.messages.pop(), {
      data: { phy: 'fullscreen-state', on: false },
      targetOrigin: '*',
    });

    // Closing removes the message listener.
    handle.close();
    assert.equal(windowTarget.listenerCount('message'), 0);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('app-frame: all published catalog apps resolve and serve sandboxed HTML at /experiments/<slug>/sim/index.html', async () => {
  const builtinSims = createBuiltinSims();
  const catalog = loadCatalog({ builtinSims });
  const repo = createCatalogRepository(catalog);
  const app = createApp({ builtinSims, repo });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();

  try {
    const { items: enabled } = await repo.listExperiments({ limit: 50 });
    const slugs = category => enabled.filter(app => app.category_slug === category).map(app => app.slug).sort();
    assert.deepEqual(slugs('games'), [
      'backgammon', 'battleship', 'catan', 'checkers', 'chess', 'cluedo', 'cup-and-ball-shuffle', 'go', 'jigsaw-studio',
      'ludo', 'monopoly', 'risk', 'scrabble', 'snakes-and-ladders',
    ]);
    assert.deepEqual(slugs('simulators'), ['3d-simulator', 'face-designer', 'humanoid-simulator']);
    assert.equal(slugs('tools').length, 19);
    assert.equal(enabled.length, 36);

    const results = await Promise.all(
      enabled.map(async (exp) => {
        const res = await fetch(`http://127.0.0.1:${port}${buildAppUrl(exp.slug)}`);
        const csp = res.headers.get('content-security-policy') || '';
        return { slug: exp.slug, status: res.status, csp };
      }),
    );

    for (const { slug, status, csp } of results) {
      assert.equal(status, 200, `Expected 200 for ${slug}, got ${status}`);
      assert.equal(csp.includes('sandbox allow-scripts'), true, `Expected sandbox CSP for ${slug}`);
      assert.equal(csp.includes('allow-same-origin'), false, `Unexpected allow-same-origin for ${slug}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
