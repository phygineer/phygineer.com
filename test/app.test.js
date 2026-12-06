import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import {
  loginPocketBaseAdmin,
  normalizePocketBaseUrl,
  verifyPocketBaseAdmin,
} from '../src/auth.js';
import { buildDbConfig, isDbConfigured } from '../src/db.js';
import { listMigrationFiles, runMigrations } from '../src/migrate.js';
import { slugify } from '../src/repository.js';

function createMemoryRepo() {
  const categories = [
    {
      id: 1,
      slug: 'physics',
      name: 'Physics',
      title: 'Mechanics & Waves',
      description: 'Classical mechanics and wave optics.',
      icon: 'atom',
      accent: '#22c55e',
      sort_order: 1,
    },
  ];
  const experiments = [
    {
      id: 1,
      category_id: 1,
      slug: 'damped-harmonic-oscillator',
      name: 'EXP-01',
      title: 'Damped Harmonic Oscillator',
      summary: 'Interactive wave envelope simulation.',
      icon: 'wave',
      status: 'active',
      difficulty: 'foundational',
      equation: 'x(t) = A·e^(-ζωt)·cos(ω_d·t)',
      sort_order: 1,
    },
    {
      id: 2,
      category_id: 1,
      slug: 'double-pendulum',
      name: 'EXP-02',
      title: 'Double Pendulum',
      summary: 'Chaotic trajectory dynamics.',
      icon: 'orbit',
      status: 'draft',
      difficulty: 'advanced',
      equation: null,
      sort_order: 2,
    },
  ];
  let nextCatId = 2;
  let nextExpId = 3;

  const hydrateCategory = (cat) => ({
    ...cat,
    experiment_count: experiments.filter((e) => e.category_id === cat.id).length,
  });

  const hydrateExperiment = (exp) => {
    const cat = categories.find((c) => c.id === exp.category_id);
    return {
      ...exp,
      category_slug: cat?.slug ?? '',
      category_name: cat?.name ?? '',
      category_accent: cat?.accent ?? '#22c55e',
    };
  };

  return {
    async listCategories({ q = '' } = {}) {
      const needle = q.trim().toLowerCase();
      return categories
        .filter((c) => !needle || `${c.name} ${c.title} ${c.description ?? ''}`.toLowerCase().includes(needle))
        .map(hydrateCategory);
    },
    async getCategory(identifier) {
      const cat = categories.find((c) => String(c.id) === String(identifier) || c.slug === identifier);
      return cat ? hydrateCategory(cat) : null;
    },
    async createCategory(data) {
      if (categories.some((c) => c.slug === data.slug)) {
        const err = new Error('Duplicate');
        err.code = 'ER_DUP_ENTRY';
        throw err;
      }
      const created = { id: nextCatId++, sort_order: 0, accent: '#22c55e', icon: 'atom', ...data };
      categories.push(created);
      return hydrateCategory(created);
    },
    async updateCategory(id, data) {
      const cat = categories.find((c) => c.id === Number(id));
      if (!cat) return null;
      Object.assign(cat, data);
      return hydrateCategory(cat);
    },
    async deleteCategory(id) {
      const idx = categories.findIndex((c) => c.id === Number(id));
      if (idx === -1) return false;
      categories.splice(idx, 1);
      return true;
    },
    async listExperiments({ category = '', q = '', status = '', difficulty = '', page = 1, limit = 6 } = {}) {
      const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
      const safeLimit = Math.max(1, Number.parseInt(limit, 10) || 6);
      const needle = q.trim().toLowerCase();

      const filtered = experiments
        .map(hydrateExperiment)
        .filter((e) => {
          if (category && e.category_slug !== category && String(e.category_id) !== String(category)) {
            return false;
          }
          if (needle && !`${e.name} ${e.title} ${e.summary ?? ''}`.toLowerCase().includes(needle)) {
            return false;
          }
          if (status && status !== 'all' && e.status !== status) return false;
          if (difficulty && difficulty !== 'all' && e.difficulty !== difficulty) return false;
          return true;
        });

      const start = (safePage - 1) * safeLimit;
      return {
        items: filtered.slice(start, start + safeLimit),
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: filtered.length,
          totalPages: Math.max(1, Math.ceil(filtered.length / safeLimit)),
        },
      };
    },
    async getExperiment(identifier) {
      const exp = experiments.find((e) => String(e.id) === String(identifier) || e.slug === identifier);
      return exp ? hydrateExperiment(exp) : null;
    },
    async createExperiment(data) {
      if (!categories.some((c) => c.id === Number(data.category_id))) {
        const err = new Error('Missing category');
        err.code = 'ER_NO_REFERENCED_ROW_2';
        throw err;
      }
      if (experiments.some((e) => e.slug === data.slug)) {
        const err = new Error('Duplicate');
        err.code = 'ER_DUP_ENTRY';
        throw err;
      }
      const created = {
        id: nextExpId++,
        status: 'active',
        difficulty: 'intermediate',
        icon: 'flask',
        sort_order: 0,
        ...data,
      };
      experiments.push(created);
      return hydrateExperiment(created);
    },
    async updateExperiment(id, data) {
      const exp = experiments.find((e) => e.id === Number(id));
      if (!exp) return null;
      Object.assign(exp, data);
      return hydrateExperiment(exp);
    },
    async deleteExperiment(id) {
      const idx = experiments.findIndex((e) => e.id === Number(id));
      if (idx === -1) return false;
      experiments.splice(idx, 1);
      return true;
    },
  };
}

describe('app routes and /rest', () => {
  let server;
  let baseUrl;
  const authHeader = { Authorization: 'Bearer pb-valid-token' };

  before(async () => {
    const app = createApp({
      checkDb: async () => 'unconfigured',
      repo: createMemoryRepo(),
      checkDbReady: (_req, _res, next) => next(),
      loginAdmin: async ({ identity, password }) => {
        if (identity === 'admin@phygineer.com' && password === 'secret') {
          return { token: 'pb-valid-token', admin: { id: 'adm1', email: identity } };
        }
        const err = new Error('Invalid PocketBase admin credentials');
        err.status = 401;
        throw err;
      },
      verifyAdmin: async ({ token }) =>
        token === 'pb-valid-token'
          ? { valid: true, token: 'pb-valid-token', admin: { id: 'adm1', email: 'admin@phygineer.com' } }
          : { valid: false },
    });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('serves landing, category, experiment, about, support, and admin pages with client modules', async () => {
    for (const route of [
      '/',
      '/categories/physics',
      '/experiments/damped-harmonic-oscillator',
      '/about',
      '/support',
      '/admin',
    ]) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200);
    }

    const homeHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.match(homeHtml, /id="global-search"/);
    assert.match(homeHtml, /id="topics-grid"/);
    assert.match(homeHtml, /id="db-status"/);

    const aboutHtml = await (await fetch(`${baseUrl}/about`)).text();
    assert.match(aboutHtml, /id="growth-mesh"/);
    assert.match(aboutHtml, /Solo Research Lab/i);

    const supportHtml = await (await fetch(`${baseUrl}/support`)).text();
    assert.match(supportHtml, /support@phygineer\.com/);

    const expHtml = await (await fetch(`${baseUrl}/experiments/damped-harmonic-oscillator`)).text();
    assert.match(expHtml, /class="lab-fullscreen"/);
    assert.match(expHtml, /id="fullscreen-btn"/);

    for (const asset of [
      '/home.js',
      '/category.js',
      '/experiment.js',
      '/about.js',
      '/support.js',
      '/admin.js',
      '/ui.js',
      '/oscillator.js',
    ]) {
      const res = await fetch(`${baseUrl}${asset}`);
      assert.equal(res.status, 200);
    }
  });

  it('serves the site icon at /icon.png and redirects /favicon.ico', async () => {
    const iconRes = await fetch(`${baseUrl}/icon.png`);
    assert.equal(iconRes.status, 200);
    assert.equal(iconRes.headers.get('content-type'), 'image/png');

    const favRes = await fetch(`${baseUrl}/favicon.ico`, { redirect: 'manual' });
    assert.equal(favRes.status, 302);
    assert.equal(favRes.headers.get('location'), '/icon.png');
  });

  it('returns ok status and node version at /rest/health (and redirects /health)', async () => {
    const res = await fetch(`${baseUrl}/rest/health`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.db, 'unconfigured');
    assert.equal(typeof body.node, 'string');
    assert.equal(typeof body.uptime, 'number');

    const redirectRes = await fetch(`${baseUrl}/health`, { redirect: 'manual' });
    assert.equal(redirectRes.status, 307);
    assert.equal(redirectRes.headers.get('location'), '/rest/health');
  });

  it('authenticates PocketBase admin via /rest/auth and protects writes', async () => {
    const badLogin = await fetch(`${baseUrl}/rest/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@phygineer.com', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const okLogin = await fetch(`${baseUrl}/rest/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@phygineer.com', password: 'secret' }),
    });
    assert.equal(okLogin.status, 200);
    const loginBody = await okLogin.json();
    assert.equal(loginBody.token, 'pb-valid-token');

    const sessionRes = await fetch(`${baseUrl}/rest/auth/session`, { headers: authHeader });
    assert.equal(sessionRes.status, 200);

    const unauthWrite = await fetch(`${baseUrl}/rest/categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Math', title: 'Calculus' }),
    });
    assert.equal(unauthWrite.status, 401);
  });

  it('supports full CRUD for categories under /rest/categories', async () => {
    const listRes = await fetch(`${baseUrl}/rest/categories`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.items.length, 1);
    assert.equal(listBody.items[0].experiment_count, 2);

    const createRes = await fetch(`${baseUrl}/rest/categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({
        name: 'Chemistry',
        title: 'Reactions & Kinetics',
        icon: 'flask',
        accent: '#38bdf8',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.slug, 'chemistry');

    const dupRes = await fetch(`${baseUrl}/rest/categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ name: 'Chemistry', title: 'Dup' }),
    });
    assert.equal(dupRes.status, 409);

    const patchRes = await fetch(`${baseUrl}/rest/categories/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ title: 'Molecular Kinetics', icon: '🧪' }),
    });
    assert.equal(patchRes.status, 200);
    const updated = await patchRes.json();
    assert.equal(updated.title, 'Molecular Kinetics');
    assert.equal(updated.icon, '🧪');

    const delRes = await fetch(`${baseUrl}/rest/categories/${created.id}`, {
      method: 'DELETE',
      headers: authHeader,
    });
    assert.equal(delRes.status, 204);
  });

  it('supports CRUD, search, filtering, and pagination for /rest/experiments', async () => {
    const page1 = await (await fetch(`${baseUrl}/rest/experiments?category=physics&limit=1&page=1`)).json();
    assert.equal(page1.items.length, 1);
    assert.equal(page1.pagination.total, 2);
    assert.equal(page1.pagination.totalPages, 2);

    const filtered = await (
      await fetch(`${baseUrl}/rest/experiments?category=physics&status=draft&q=Pendulum`)
    ).json();
    assert.equal(filtered.items.length, 1);
    assert.equal(filtered.items[0].slug, 'double-pendulum');

    const createRes = await fetch(`${baseUrl}/rest/experiments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({
        category_id: 1,
        name: 'EXP-03',
        title: 'Wave Grid',
        icon: 'wave',
        status: 'active',
        difficulty: 'intermediate',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.slug, 'wave-grid');

    const patchRes = await fetch(`${baseUrl}/rest/experiments/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ status: 'archived', icon: 'orbit' }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).status, 'archived');

    const delRes = await fetch(`${baseUrl}/rest/experiments/${created.id}`, {
      method: 'DELETE',
      headers: authHeader,
    });
    assert.equal(delRes.status, 204);
  });

  it('returns 503 degraded status when db check errors and validates helpers', async () => {
    const degradedApp = createApp({ checkDb: async () => 'error' });
    const degradedServer = await new Promise((resolve) => {
      const s = degradedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = degradedServer.address();

    try {
      const res = await fetch(`http://127.0.0.1:${port}/rest/health`);
      assert.equal(res.status, 503);
      assert.equal((await res.json()).status, 'degraded');
    } finally {
      await new Promise((resolve, reject) => {
        degradedServer.close((err) => (err ? reject(err) : resolve()));
      });
    }

    assert.equal(isDbConfigured({}), false);
    assert.equal(slugify('  Damped Wave #01! '), 'damped-wave-01');
    assert.equal(normalizePocketBaseUrl('https://phygineer.com/api/'), 'https://phygineer.com');
    assert.deepEqual(
      buildDbConfig({ DB_HOST: 'srv.hstgr.io', DB_USER: 'u', DB_NAME: 'd', DB_SSL: 'true' }).ssl,
      { rejectUnauthorized: false },
    );
  });
});

describe('PocketBase auth client helpers', () => {
  it('normalizes URL and supports _superusers with legacy /api/admins fallback', async () => {
    const calls = [];
    const mockFetch = async (url) => {
      calls.push(url);
      if (url.includes('_superusers')) {
        return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
      }
      return new Response(JSON.stringify({ token: 'pb-legacy', admin: { email: 'a@b.c' } }), {
        status: 200,
      });
    };

    const login = await loginPocketBaseAdmin({
      identity: 'a@b.c',
      password: 'pw',
      baseUrl: normalizePocketBaseUrl('https://phygineer.com/api/'),
      fetchImpl: mockFetch,
    });
    assert.equal(login.token, 'pb-legacy');
    assert.deepEqual(calls, [
      'https://phygineer.com/api/collections/_superusers/auth-with-password',
      'https://phygineer.com/api/admins/auth-with-password',
    ]);

    const verified = await verifyPocketBaseAdmin({
      token: 'pb-legacy',
      baseUrl: 'https://phygineer.com',
      fetchImpl: mockFetch,
    });
    assert.equal(verified.valid, true);
    assert.equal(verified.admin.email, 'a@b.c');
  });
});

describe('SQL migrations runner', () => {
  it('lists sorted migration files and applies only pending migrations', async () => {
    const files = await listMigrationFiles();
    assert.deepEqual(files, ['001_initial_schema.sql', '002_seed_research_topics.sql']);

    const executedSql = [];
    const applied = new Set(['001_initial_schema.sql']);
    const fakeConnection = {
      async query(sql, params) {
        if (sql.includes('SELECT filename FROM schema_migrations')) {
          return [Array.from(applied, (filename) => ({ filename }))];
        }
        if (sql.includes('INSERT INTO schema_migrations')) {
          applied.add(params[0]);
          return [{ affectedRows: 1 }];
        }
        executedSql.push(sql);
        return [{}];
      },
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
    };

    const ran = await runMigrations({
      connection: fakeConnection,
      logger: { log() {} },
    });

    assert.deepEqual(ran, ['002_seed_research_topics.sql']);
    assert.equal(executedSql.length, 2);
    assert.equal(applied.has('002_seed_research_topics.sql'), true);
  });
});
