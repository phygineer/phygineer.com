import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createBuiltinSims } from '../src/builtin-sims.js';
import { createCatalogRepository, loadCatalog, parseCategories, parseExperiment } from '../src/catalog.js';

const CATEGORIES = {
  format: 'phygineer-categories@1',
  categories: [
    {
      slug: 'physics',
      name: 'Physics',
      title: 'Mechanics & Waves',
      description: 'Classical mechanics and wave optics.',
      icon: 'atom',
      accent: '#22c55e',
      sort_order: 1,
      enabled: true,
    },
    { slug: 'secret-lab', name: 'Secret', title: 'Hidden topic', icon: 'flask', sort_order: 2, enabled: false },
  ],
};

function experiment(slug, extra = {}) {
  return {
    format: 'phygineer-experiment@1',
    slug,
    name: 'PHY-01',
    title: `Title of ${slug}`,
    category: 'physics',
    summary: 'A pendulum swinging.',
    icon: 'wave',
    status: 'active',
    difficulty: 'foundational',
    equation: 'T = 2π√(L/g)',
    sort_order: 1,
    enabled: true,
    ...extra,
  };
}

/** Write a builtin-sims folder and categories.json into a temp dir. */
async function writeContent(root, { categories = CATEGORIES, sims = {} } = {}) {
  const builtinDir = path.join(root, 'builtin-sims');
  await mkdir(builtinDir, { recursive: true });
  const categoriesFile = path.join(root, 'categories.json');
  await writeFile(categoriesFile, JSON.stringify(categories));
  for (const [slug, files] of Object.entries(sims)) {
    await mkdir(path.join(builtinDir, slug), { recursive: true });
    for (const [name, body] of Object.entries(files)) {
      await writeFile(path.join(builtinDir, slug, name), typeof body === 'string' ? body : JSON.stringify(body));
    }
  }
  return { builtinDir, categoriesFile };
}

describe('app routes and /rest', () => {
  let server;
  let baseUrl;
  let root;

  before(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'phygineer-content-'));
    const { builtinDir, categoriesFile } = await writeContent(root, {
      sims: {
        pendulum: {
          'index.html': '<h1>Pendulum</h1><script src="app.js"></script>',
          'app.js': 'console.log(1)',
          'experiment.json': experiment('pendulum'),
        },
        'fourier-draft': {
          'index.html': '<h1>Fourier</h1>',
          'experiment.json': experiment('fourier-draft', {
            name: 'PHY-02',
            title: 'Fourier Series',
            status: 'draft',
            difficulty: 'advanced',
            sort_order: 2,
          }),
        },
        'switched-off': {
          'index.html': '<h1>Off</h1>',
          'experiment.json': experiment('switched-off', { name: 'PHY-03', enabled: false }),
        },
        'in-hidden-topic': {
          'index.html': '<h1>Hidden topic</h1>',
          'experiment.json': experiment('in-hidden-topic', { name: 'SEC-01', category: 'secret-lab' }),
        },
      },
    });
    await writeFile(path.join(builtinDir, 'secret.txt'), 'outside any slug');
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

  it('serves the Web OS shell at / and /apps/:slug', async () => {
    for (const route of ['/', '/apps/double-pendulum-chaos', '/apps/no-such-app']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, route);
      assert.match(res.headers.get('content-type'), /text\/html/, route);
      const html = await res.text();
      assert.match(html, /data-shell="phygineer-webos"/, route);
      assert.match(html, /aria-label="Dock"/, route);
      assert.match(html, /Apps/, route);
      assert.match(html, /Store/, route);
    }

    for (const asset of ['/os/theme.css', '/os/shell.css', '/os/boot.js']) {
      assert.equal((await fetch(`${baseUrl}${asset}`)).status, 200, asset);
    }
  });

  it('redirects legacy /experiments/:slug and /categories/:slug routes and retires old pages and assets', async () => {
    const expRedirect = await fetch(`${baseUrl}/experiments/pendulum`, { redirect: 'manual' });
    assert.equal(expRedirect.status, 301);
    assert.equal(expRedirect.headers.get('location'), '/apps/pendulum');

    const unknownExpRedirect = await fetch(`${baseUrl}/experiments/unknown-app`, { redirect: 'manual' });
    assert.equal(unknownExpRedirect.status, 301);
    assert.equal(unknownExpRedirect.headers.get('location'), '/apps/unknown-app');

    const catRedirect = await fetch(`${baseUrl}/categories/physics`, { redirect: 'manual' });
    assert.equal(catRedirect.status, 301);
    assert.equal(catRedirect.headers.get('location'), '/?store=physics');

    for (const route of ['/about', '/support', '/about.html', '/support.html', '/index.html']) {
      const res = await fetch(`${baseUrl}${route}`, { redirect: 'manual' });
      assert.equal(res.status, 301, route);
      assert.equal(res.headers.get('location'), '/', route);
    }

    for (const route of [
      '/mcp/sessions',
      '/experiments/pendulum/s/0f8fad5b-d9cb-469f-a165-70867728950e',
    ]) {
      assert.equal((await fetch(`${baseUrl}${route}`)).status, 404, route);
    }

    for (const asset of [
      '/home.js',
      '/category.js',
      '/experiment.js',
      '/about.js',
      '/support.js',
      '/ui.js',
      '/stage.js',
      '/oscillator.js',
      '/agent-console.js',
      '/session-bridge.js',
      '/styles.css',
    ]) {
      assert.equal((await fetch(`${baseUrl}${asset}`)).status, 404, asset);
    }

    for (const asset of ['/icons.js', '/kit/phy.js', '/kit/phy.css', '/kit/studio.css']) {
      assert.equal((await fetch(`${baseUrl}${asset}`)).status, 200, asset);
    }
  });

  it('has no admin console or write API, and /mcp requires sign-in', async () => {
    assert.equal((await fetch(`${baseUrl}/admin`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/admin.js`)).status, 404);
    assert.equal(
      (await fetch(`${baseUrl}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }))
        .status,
      401,
    );
    assert.equal(
      (await fetch(`${baseUrl}/mcp/code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }))
        .status,
      400,
    );
    for (const [method, url] of [
      ['POST', '/rest/auth/login'],
      ['POST', '/rest/categories'],
      ['PATCH', '/rest/categories/physics'],
      ['DELETE', '/rest/categories/physics'],
      ['POST', '/rest/experiments'],
      ['PATCH', '/rest/experiments/pendulum'],
      ['DELETE', '/rest/experiments/pendulum'],
      ['PUT', '/rest/experiments/pendulum/bundle'],
      ['POST', '/rest/experiments/import'],
      ['POST', '/rest/experiments/bulk'],
      ['GET', '/rest/experiments/pendulum/export'],
    ]) {
      const res = await fetch(`${baseUrl}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
      assert.equal(res.status, 404, `${method} ${url}`);
    }
  });

  it('serves the site icon at /icon.png and /favicon.ico', async () => {
    const iconRes = await fetch(`${baseUrl}/icon.png`);
    assert.equal(iconRes.status, 200);
    assert.equal(iconRes.headers.get('content-type'), 'image/png');

    const favRes = await fetch(`${baseUrl}/favicon.ico`, { redirect: 'manual' });
    assert.equal(favRes.status, 200);
    assert.match(favRes.headers.get('content-type'), /^image\//);
  });

  it('reports status, catalog counts and node version at /rest/health (and redirects /health)', async () => {
    const res = await fetch(`${baseUrl}/rest/health`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.status, 'ok');
    assert.deepEqual(body.catalog, { categories: 1, experiments: 2 });
    assert.equal(typeof body.node, 'string');
    assert.equal(typeof body.uptime, 'number');

    const redirectRes = await fetch(`${baseUrl}/health`, { redirect: 'manual' });
    assert.equal(redirectRes.status, 307);
    assert.equal(redirectRes.headers.get('location'), '/rest/health');
  });

  it('lists and searches categories, hiding disabled ones', async () => {
    const { items } = await (await fetch(`${baseUrl}/rest/categories`)).json();
    assert.deepEqual(items.map((c) => c.slug), ['physics']);
    assert.equal(items[0].experiment_count, 2);
    assert.equal(items[0].accent, '#22c55e');

    assert.equal((await (await fetch(`${baseUrl}/rest/categories?q=wave`)).json()).items.length, 1);
    assert.equal((await (await fetch(`${baseUrl}/rest/categories?q=nothing-like-this`)).json()).items.length, 0);

    assert.equal((await (await fetch(`${baseUrl}/rest/categories/physics`)).json()).title, 'Mechanics & Waves');
    assert.equal((await fetch(`${baseUrl}/rest/categories/secret-lab`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/rest/categories/missing`)).status, 404);
  });

  it('lists, filters, searches and pages experiments', async () => {
    const all = await (await fetch(`${baseUrl}/rest/experiments`)).json();
    assert.deepEqual(all.items.map((e) => e.slug), ['pendulum', 'fourier-draft']);
    assert.deepEqual(all.pagination, { page: 1, limit: 6, total: 2, totalPages: 1 });
    assert.equal(all.items[0].category_name, 'Physics');
    assert.equal(all.items[0].category_accent, '#22c55e');

    const byCategory = await (await fetch(`${baseUrl}/rest/experiments?category=physics`)).json();
    assert.equal(byCategory.items.length, 2);
    assert.equal((await (await fetch(`${baseUrl}/rest/experiments?category=secret-lab`)).json()).items.length, 0);

    const drafts = await (await fetch(`${baseUrl}/rest/experiments?status=draft`)).json();
    assert.deepEqual(drafts.items.map((e) => e.slug), ['fourier-draft']);
    const advanced = await (await fetch(`${baseUrl}/rest/experiments?difficulty=advanced`)).json();
    assert.deepEqual(advanced.items.map((e) => e.slug), ['fourier-draft']);

    const search = await (await fetch(`${baseUrl}/rest/experiments?q=fourier`)).json();
    assert.deepEqual(search.items.map((e) => e.slug), ['fourier-draft']);
    const byEquation = await (await fetch(`${baseUrl}/rest/experiments?q=${encodeURIComponent('√(L/g)')}`)).json();
    assert.equal(byEquation.items.length, 2);

    const page2 = await (await fetch(`${baseUrl}/rest/experiments?limit=1&page=2`)).json();
    assert.deepEqual(page2.items.map((e) => e.slug), ['fourier-draft']);
    assert.equal(page2.pagination.totalPages, 2);
  });

  it('returns one experiment by slug, and hides disabled ones and those in hidden categories', async () => {
    const exp = await (await fetch(`${baseUrl}/rest/experiments/pendulum`)).json();
    assert.equal(exp.title, 'Title of pendulum');
    assert.equal(exp.builtin_sim, true);
    assert.equal(exp.mcp_enabled, false);
    assert.equal(exp.category_slug, 'physics');

    for (const slug of ['switched-off', 'in-hidden-topic', 'missing']) {
      assert.equal((await fetch(`${baseUrl}/rest/experiments/${slug}`)).status, 404, slug);
    }
  });

  it('serves built-in simulations sandboxed, but not their catalog files or anything outside the folder', async () => {
    const redirect = await fetch(`${baseUrl}/experiments/pendulum/sim`, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/experiments/pendulum/sim/index.html');

    const trailingSlash = await fetch(`${baseUrl}/experiments/pendulum/sim/`);
    assert.equal(trailingSlash.status, 200);
    assert.match(await trailingSlash.text(), /Pendulum/);

    const page = await fetch(`${baseUrl}/experiments/pendulum/sim/index.html`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /^sandbox allow-scripts/);
    assert.doesNotMatch(page.headers.get('content-security-policy'), /allow-same-origin/);
    assert.match(await page.text(), /Pendulum/);
    assert.equal((await fetch(`${baseUrl}/experiments/pendulum/sim/app.js`)).status, 200);

    for (const url of [
      '/experiments/pendulum/sim/missing.js',
      '/experiments/pendulum/sim/experiment.json',
      '/experiments/pendulum/sim/..%2Fsecret.txt',
      '/experiments/pendulum/sim/..%2F..%2Fpackage.json',
      '/experiments/switched-off/sim/index.html',
      '/experiments/in-hidden-topic/sim/index.html',
      '/experiments/missing/sim/index.html',
    ]) {
      assert.equal((await fetch(`${baseUrl}${url}`)).status, 404, url);
    }
    assert.equal((await fetch(`${baseUrl}/experiments/switched-off/sim`, { redirect: 'manual' })).status, 404);
  });
});

describe('catalog files', () => {
  it('loads the catalog that ships in the repo', () => {
    const { categories, experiments } = loadCatalog();
    assert.deepEqual(categories.map(c => c.slug).sort(), ['games', 'simulators', 'tools']);
    assert.ok(experiments.every(exp => exp.enabled));
    assert.equal(experiments.length, 23);
    const slugs = new Set(categories.map((c) => c.slug));
    for (const exp of experiments) assert.ok(slugs.has(exp.category), `${exp.slug} has a known category`);
    for (const slug of createBuiltinSims().list()) {
      assert.ok(experiments.some((e) => e.slug === slug), `builtin-sims/${slug} is in the catalog`);
    }
  });

  it('loads shared styles and authorizes the exact appearance script in restricted apps', async () => {
    const bytes = await readFile(new URL('../public/kit/appearance.js', import.meta.url));
    const integrity = 'sha256-' + createHash('sha256').update(bytes).digest('base64');
    for (const { slug, category } of loadCatalog().experiments) {
      const html = await readFile(new URL(`../builtin-sims/${slug}/index.html`, import.meta.url), 'utf8');
      const head = html.split('</head>')[0];
      assert.ok(head.includes('href="/kit/app.css"'), slug);
      assert.ok(head.includes('src="/kit/appearance.js"'), slug);
      if (category === 'tools') assert.ok(head.includes('href="/kit/studio-ui.css"') && html.includes('src="/kit/studio-ui.js"'), slug);
      if (/Content-Security-Policy[^>]*script-src/.test(head)) {
        assert.ok(head.includes(`integrity="${integrity}"`), slug);
        assert.ok(head.includes(`'${integrity}'`), slug);
        assert.match(head, /style-src [^;]*data:/);
        assert.match(head, /font-src [^;]*data:/);
      }
    }
  });

  it('validates categories.json', () => {
    assert.throws(() => parseCategories({ categories: [] }), /format must be/);
    assert.throws(
      () => parseCategories({ format: 'phygineer-categories@1', categories: [{ slug: 'Bad Slug', name: 'x', title: 'x' }] }),
      /slug must be a lowercase slug/,
    );
    assert.throws(
      () =>
        parseCategories({
          format: 'phygineer-categories@1',
          categories: [
            { slug: 'a', name: 'A', title: 'A' },
            { slug: 'a', name: 'B', title: 'B' },
          ],
        }),
      /repeated/,
    );
    const [only] = parseCategories({ format: 'phygineer-categories@1', categories: [{ slug: 'a', name: 'A', title: 'A' }] });
    assert.equal(only.icon, 'atom');
    assert.equal(only.enabled, true);
    assert.equal(only.description, null);
  });

  it('validates experiment.json against its folder and the categories', () => {
    const known = new Set(['physics']);
    assert.equal(parseExperiment(experiment('pendulum'), 'pendulum', known).name, 'PHY-01');
    assert.throws(() => parseExperiment(experiment('other'), 'pendulum', known), /does not match its folder/);
    assert.throws(() => parseExperiment(experiment('pendulum', { category: 'nope' }), 'pendulum', known), /not in content\/categories\.json/);
    assert.throws(() => parseExperiment(experiment('pendulum', { status: 'live' }), 'pendulum', known), /status must be/);
    assert.throws(() => parseExperiment(experiment('pendulum', { title: undefined }), 'pendulum', known), /title is required/);
    assert.throws(() => parseExperiment({ ...experiment('pendulum'), format: 'x' }, 'pendulum', known), /format must be/);
  });

  it('refuses to load a catalog with a missing or broken experiment.json, naming each problem', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'phygineer-broken-'));
    try {
      const { builtinDir, categoriesFile } = await writeContent(root, {
        sims: {
          'no-manifest': { 'index.html': '<h1>x</h1>' },
          'bad-category': { 'index.html': '<h1>x</h1>', 'experiment.json': experiment('bad-category', { category: 'nope' }) },
        },
      });
      assert.throws(
        () => loadCatalog({ categoriesFile, builtinSims: createBuiltinSims({ rootDir: builtinDir }) }),
        (err) =>
          /no-manifest\/experiment\.json is missing/.test(err.message) &&
          /bad-category\/experiment\.json: category "nope"/.test(err.message),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('offline release version', () => {
  it('stamps cache.js with a release id that follows file contents', async () => {
    const { computeReleaseId, stampCacheModule } = await import('../src/app.js');
    const source = "export const CACHE_VERSION = 'v11';\nexport const X = 1;";
    assert.equal(stampCacheModule(source, 'abc123'), "export const CACHE_VERSION = 'v11-abc123';\nexport const X = 1;");

    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const dir = await mkdtemp(path.join(tmpdir(), 'release-'));
    try {
      await writeFile(path.join(dir, 'a.js'), 'one');
      const first = computeReleaseId([dir]);
      assert.match(first, /^[0-9a-f]{12}$/);
      assert.equal(computeReleaseId([dir]), first);
      await writeFile(path.join(dir, 'a.js'), 'two');
      assert.notEqual(computeReleaseId([dir]), first);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('serves the stamped cache module without HTTP caching', async () => {
    const app = createApp({ releaseId: 'feedfacecafe' });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/os/cache.js`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /javascript/);
      assert.equal(res.headers.get('cache-control'), 'no-cache');
      assert.match(await res.text(), /export const CACHE_VERSION = 'v\d+-feedfacecafe';/);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
