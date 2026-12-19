import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, test } from 'node:test';
import {
  DEFAULT_SHELL_DESCRIPTION,
  DEFAULT_SHELL_TITLE,
  createApp,
  escapeHtml,
  injectShellMeta,
} from '../src/app.js';
import { createBuiltinSims } from '../src/builtin-sims.js';
import { createCatalogRepository, loadCatalog } from '../src/catalog.js';
import {
  DEFAULT_TITLE,
  HOME_PATH,
  buildAppPath,
  buildDocumentTitle,
  buildStoreCategoryPath,
  computeHistoryUpdate,
  createVisitSubscriptions,
  parseRoute,
  parseStoreCategory,
  resolveWindowRoute,
} from '../public/os/router.js';
import { STORE_WINDOW_ID } from '../public/os/store.js';

const CATEGORIES = {
  format: 'phygineer-categories@1',
  categories: [
    {
      slug: 'physics',
      name: 'Physics',
      title: 'Mechanics & Waves',
      icon: 'atom',
      accent: '#3b82f6',
      sort_order: 1,
      enabled: true,
    },
    {
      slug: 'hidden',
      name: 'Hidden',
      title: 'Hidden',
      icon: 'flask',
      sort_order: 2,
      enabled: false,
    },
  ],
};

function experiment(slug, extra = {}) {
  return {
    format: 'phygineer-experiment@1',
    slug,
    name: 'PHY-01',
    title: `Title of ${slug}`,
    category: 'physics',
    summary: 'Default test summary.',
    icon: 'wave',
    status: 'active',
    difficulty: 'foundational',
    sort_order: 1,
    enabled: true,
    ...extra,
  };
}

test('router: parseRoute handles home, app slugs, trailing slashes, queries, and invalid paths', () => {
  assert.deepEqual(parseRoute('/'), {
    name: 'home',
    slug: null,
    valid: true,
    canonicalPath: HOME_PATH,
  });
  assert.deepEqual(parseRoute(''), {
    name: 'home',
    slug: null,
    valid: true,
    canonicalPath: HOME_PATH,
  });
  assert.deepEqual(parseRoute('/?ref=chat#top'), {
    name: 'home',
    slug: null,
    valid: true,
    canonicalPath: HOME_PATH,
  });

  assert.deepEqual(parseRoute('/apps/double-pendulum-chaos'), {
    name: 'app',
    slug: 'double-pendulum-chaos',
    valid: true,
    canonicalPath: '/apps/double-pendulum-chaos',
  });
  assert.deepEqual(parseRoute('/apps/double-pendulum-chaos/?utm=share#win'), {
    name: 'app',
    slug: 'double-pendulum-chaos',
    valid: true,
    canonicalPath: '/apps/double-pendulum-chaos',
  });
  assert.deepEqual(parseRoute('/apps/%61%62%63'), {
    name: 'app',
    slug: 'abc',
    valid: true,
    canonicalPath: '/apps/abc',
  });

  assert.deepEqual(parseRoute('/apps/Bad%20Slug'), {
    name: 'app',
    slug: 'Bad Slug',
    valid: false,
    canonicalPath: null,
  });
  assert.deepEqual(parseRoute('/apps/bad%ZZ'), {
    name: 'app',
    slug: 'bad%ZZ',
    valid: false,
    canonicalPath: null,
  });

  for (const pathName of ['/apps', '/apps/', '/apps/a/b', '/categories/physics', '/other']) {
    assert.deepEqual(
      parseRoute(pathName),
      { name: 'unknown', slug: null, valid: false, canonicalPath: null },
      pathName,
    );
  }
});

test('router: buildAppPath and buildDocumentTitle', () => {
  assert.equal(buildAppPath('learning-reels'), '/apps/learning-reels');
  assert.throws(() => buildAppPath('Bad Slug!'), TypeError);

  assert.equal(buildDocumentTitle('Double Pendulum'), `Double Pendulum — ${DEFAULT_TITLE}`);
  assert.equal(buildDocumentTitle({ title: '  Wave\n  Optics ' }), `Wave Optics — ${DEFAULT_TITLE}`);
  assert.equal(buildDocumentTitle(''), DEFAULT_TITLE);
  assert.equal(buildDocumentTitle(null), DEFAULT_TITLE);
});

test('router: parseStoreCategory and buildStoreCategoryPath', () => {
  assert.equal(parseStoreCategory('?store=physics'), 'physics');
  assert.equal(parseStoreCategory('/?store=applied-math#top'), 'applied-math');
  assert.equal(parseStoreCategory('store=chemistry&ref=old'), 'chemistry');
  assert.equal(parseStoreCategory('?other=1'), null);
  assert.equal(parseStoreCategory('?store='), null);
  assert.equal(parseStoreCategory('?store=Bad%20Slug'), null);
  assert.equal(parseStoreCategory(''), null);
  assert.equal(parseStoreCategory(null), null);

  assert.equal(buildStoreCategoryPath('physics'), '/?store=physics');
  assert.throws(() => buildStoreCategoryPath('Bad Slug!'), TypeError);
});

test('router: resolveWindowRoute maps focused app windows to /apps/<slug> and system windows to /', () => {
  const known = new Set(['pendulum', 'fourier']);

  assert.deepEqual(resolveWindowRoute([], known), {
    path: HOME_PATH,
    slug: null,
    title: DEFAULT_TITLE,
  });

  assert.deepEqual(
    resolveWindowRoute(
      [
        { id: 'pendulum', slug: 'pendulum', title: 'Pendulum', minimized: true, focused: true },
      ],
      known,
    ),
    { path: HOME_PATH, slug: null, title: DEFAULT_TITLE },
  );

  assert.deepEqual(
    resolveWindowRoute(
      [
        { id: 'pendulum', slug: 'pendulum', title: 'Pendulum', minimized: false, focused: false },
        { id: 'fourier', slug: 'fourier', title: 'Fourier Paint', minimized: false, focused: true },
      ],
      known,
    ),
    {
      path: '/apps/fourier',
      slug: 'fourier',
      title: `Fourier Paint — ${DEFAULT_TITLE}`,
    },
  );

  assert.deepEqual(
    resolveWindowRoute(
      [
        { id: 'pendulum', slug: 'pendulum', title: 'Pendulum', minimized: false, focused: false },
        { id: STORE_WINDOW_ID, slug: STORE_WINDOW_ID, title: 'Store', minimized: false, focused: true },
      ],
      known,
    ),
    { path: HOME_PATH, slug: null, title: DEFAULT_TITLE },
  );
});

test('router: computeHistoryUpdate picks none, push, or replace correctly', () => {
  assert.deepEqual(
    computeHistoryUpdate({ currentPathname: '/apps/pendulum', targetPath: '/apps/pendulum', mode: 'push' }),
    { action: 'none', path: '/apps/pendulum' },
  );
  assert.deepEqual(
    computeHistoryUpdate({
      currentPathname: '/apps/pendulum',
      targetPath: '/apps/fourier',
      mode: 'push',
      fromPopstate: true,
    }),
    { action: 'none', path: '/apps/fourier' },
  );
  assert.deepEqual(
    computeHistoryUpdate({ currentPathname: '/apps/pendulum/', targetPath: '/apps/pendulum', mode: 'push' }),
    { action: 'replace', path: '/apps/pendulum' },
  );
  assert.deepEqual(
    computeHistoryUpdate({ currentPathname: '/', targetPath: '/apps/pendulum', mode: 'push' }),
    { action: 'push', path: '/apps/pendulum' },
  );
  assert.deepEqual(
    computeHistoryUpdate({ currentPathname: '/apps/pendulum', targetPath: '/', mode: 'replace' }),
    { action: 'replace', path: '/' },
  );
});

test('router: createVisitSubscriptions tracks temporary apps until kept or removed', () => {
  const visit = createVisitSubscriptions();

  assert.equal(visit.add('pendulum', ['pendulum']), false);
  assert.equal(visit.has('pendulum'), false);

  assert.equal(visit.add('fourier', ['pendulum']), true);
  assert.equal(visit.has('fourier'), true);
  assert.deepEqual(visit.list(), ['fourier']);

  assert.equal(visit.add('Bad Slug!', []), false);
  assert.equal(visit.list().length, 1);

  assert.equal(visit.add('waves', []), true);
  assert.deepEqual(visit.syncWithSubscribed(['pendulum', 'fourier']), ['fourier']);
  assert.equal(visit.has('fourier'), false);
  assert.equal(visit.has('waves'), true);

  assert.equal(visit.remove('waves'), true);
  assert.deepEqual(visit.list(), []);
});

test('server meta helper: escapeHtml and injectShellMeta safely replace tags', () => {
  assert.equal(escapeHtml(`<a href="x">&'y'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;y&#39;&lt;/a&gt;');

  const html = '<!doctype html><html><head><title>Phygineer</title><meta name="description" content="Old"></head></html>';
  const updated = injectShellMeta(html, {
    title: 'Wave <Lab> & "$&"',
    description: 'Line one\nline two with \'quotes\' & $1',
  });
  assert.match(updated, /<title>Wave &lt;Lab&gt; &amp; &quot;\$&amp;&quot;<\/title>/);
  assert.match(updated, /<meta name="description" content="Line one line two with &#39;quotes&#39; &amp; \$1">/);

  const withoutMeta = '<html><head><title>Phygineer</title></head></html>';
  const inserted = injectShellMeta(withoutMeta, { title: 'Test', description: 'Inserted desc' });
  assert.match(inserted, /<title>Test<\/title>/);
  assert.match(inserted, /<meta name="description" content="Inserted desc">/);
});

describe('server per-app shell metadata', () => {
  let server;
  let baseUrl;
  let root;

  before(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'phygineer-routing-'));
    const builtinDir = path.join(root, 'builtin-sims');
    const categoriesFile = path.join(root, 'categories.json');
    await mkdir(builtinDir, { recursive: true });
    await writeFile(categoriesFile, JSON.stringify(CATEGORIES));

    const sims = {
      pendulum: {
        'index.html': '<h1>Pendulum</h1>',
        'experiment.json': experiment('pendulum', {
          title: 'Double Pendulum',
          summary: 'Explore chaotic motion with two coupled arms.',
        }),
      },
      'special-chars': {
        'index.html': '<h1>Special</h1>',
        'experiment.json': experiment('special-chars', {
          title: 'A & B <Sim> "$&"',
          summary: 'Measures "charge" & <field> strength.',
        }),
      },
      'no-summary': {
        'index.html': '<h1>No summary</h1>',
        'experiment.json': experiment('no-summary', {
          title: 'No Summary App',
          summary: null,
        }),
      },
      'switched-off': {
        'index.html': '<h1>Off</h1>',
        'experiment.json': experiment('switched-off', {
          title: 'Secret Disabled',
          summary: 'Should not leak.',
          enabled: false,
        }),
      },
      'in-hidden': {
        'index.html': '<h1>Hidden</h1>',
        'experiment.json': experiment('in-hidden', {
          title: 'Secret Hidden',
          summary: 'Should not leak.',
          category: 'hidden',
        }),
      },
    };

    for (const [slug, files] of Object.entries(sims)) {
      await mkdir(path.join(builtinDir, slug), { recursive: true });
      for (const [name, body] of Object.entries(files)) {
        await writeFile(path.join(builtinDir, slug, name), typeof body === 'string' ? body : JSON.stringify(body));
      }
    }

    const builtinSims = createBuiltinSims({ rootDir: builtinDir });
    const app = createApp({
      builtinSims,
      repo: createCatalogRepository(loadCatalog({ categoriesFile, builtinSims })),
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await rm(root, { recursive: true, force: true });
  });

  it('serves the app title and summary for /apps/:slug', async () => {
    const res = await fetch(`${baseUrl}/apps/pendulum`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.match(html, /data-shell="phygineer-webos"/);
    assert.match(html, /<title>Double Pendulum — Phygineer<\/title>/);
    assert.match(
      html,
      /<meta name="description" content="Explore chaotic motion with two coupled arms\.">/,
    );
  });

  it('escapes HTML special characters and replacement tokens in per-app metadata', async () => {
    const res = await fetch(`${baseUrl}/apps/special-chars`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(
      html,
      /<title>A &amp; B &lt;Sim&gt; &quot;\$&amp;&quot; — Phygineer<\/title>/,
    );
    assert.match(
      html,
      /<meta name="description" content="Measures &quot;charge&quot; &amp; &lt;field&gt; strength\.">/,
    );
  });

  it('falls back to default description when summary is missing', async () => {
    const res = await fetch(`${baseUrl}/apps/no-summary`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<title>No Summary App — Phygineer<\/title>/);
    assert.ok(html.includes(`<meta name="description" content="${escapeHtml(DEFAULT_SHELL_DESCRIPTION)}">`));
  });

  it('keeps default shell metadata for /, unknown slugs, and hidden/disabled apps', async () => {
    for (const route of ['/', '/apps/missing-app', '/apps/switched-off', '/apps/in-hidden']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, route);
      const html = await res.text();
      assert.ok(html.includes(`<title>${DEFAULT_SHELL_TITLE}</title>`), route);
      assert.ok(html.includes(`<meta name="description" content="${escapeHtml(DEFAULT_SHELL_DESCRIPTION)}">`), route);
      assert.doesNotMatch(html, /Secret Disabled|Secret Hidden|Should not leak/);
    }
  });
});
