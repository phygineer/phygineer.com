import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { buildSampleZips } from '../scripts/pack-samples.js';
import { BackupError, createPocketBaseBackup } from '../src/bundle-backup.js';
import { createBundleStore, unpackZip } from '../src/bundles.js';
import { createBuiltinSims } from '../src/builtin-sims.js';
import { createApp } from '../src/app.js';
import {
  loginPocketBaseAdmin,
  normalizePocketBaseUrl,
  verifyPocketBaseAdmin,
} from '../src/auth.js';
import { buildDbConfig, isDbConfigured } from '../src/db.js';
import { listMigrationFiles, runMigrations } from '../src/migrate.js';
import { slugify } from '../src/repository.js';
import { nextExperimentCode } from '../src/routes/api.js';

/** Stand-in for the PocketBase backup: keeps zips in memory, accepts only the admin token. */
function createMemoryBackup() {
  const records = new Map();
  let nextId = 1;
  return {
    records,
    failNext: false,
    async save(token, experimentId, zip, previous) {
      if (this.failNext) {
        this.failNext = false;
        throw new BackupError('Could not save the upload to PocketBase: down');
      }
      if (token !== 'pb-valid-token') throw new BackupError('Uploads need a PocketBase admin session.', 401);
      const record = previous?.record ?? `rec${nextId++}`;
      records.set(record, new Uint8Array(zip));
      return { record, file: `experiment-${experimentId}_abc.zip` };
    },
    async load(ref) {
      return records.get(ref?.record) ?? null;
    },
    async remove(_token, ref) {
      records.delete(ref?.record);
    },
  };
}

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
      enabled: true,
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
      enabled: true,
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
      enabled: true,
    },
  ];
  let nextCatId = 2;
  let nextExpId = 3;
  const backups = new Map(); // experiment id -> PocketBase backup ref (kept off public rows)

  const hydrateCategory = (cat, includeHidden = false) => {
    const own = experiments.filter((e) => e.category_id === cat.id);
    const visibleCount = own.filter((e) => e.enabled).length;
    return {
      ...cat,
      experiment_count: includeHidden ? own.length : visibleCount,
      ...(includeHidden ? { visible_experiment_count: visibleCount } : {}),
    };
  };

  const hydrateExperiment = (exp) => {
    const cat = categories.find((c) => c.id === exp.category_id);
    const categoryEnabled = cat?.enabled ?? false;
    return {
      ...exp,
      category_slug: cat?.slug ?? '',
      category_name: cat?.name ?? '',
      category_accent: cat?.accent ?? '#22c55e',
      category_enabled: categoryEnabled,
      visible: exp.enabled && categoryEnabled,
    };
  };

  return {
    async listCategories({ q = '', includeHidden = false } = {}) {
      const needle = q.trim().toLowerCase();
      return categories
        .filter((c) => includeHidden || c.enabled)
        .filter((c) => !needle || `${c.name} ${c.title} ${c.description ?? ''}`.toLowerCase().includes(needle))
        .map((c) => hydrateCategory(c, includeHidden));
    },
    async getCategory(identifier, { includeHidden = false } = {}) {
      const cat = categories.find((c) => String(c.id) === String(identifier) || c.slug === identifier);
      if (!cat || (!includeHidden && !cat.enabled)) return null;
      return hydrateCategory(cat, includeHidden);
    },
    async createCategory(data) {
      if (categories.some((c) => c.slug === data.slug)) {
        const err = new Error('Duplicate');
        err.code = 'ER_DUP_ENTRY';
        throw err;
      }
      const created = { id: nextCatId++, sort_order: 0, accent: '#22c55e', icon: 'atom', enabled: true, ...data };
      categories.push(created);
      return hydrateCategory(created, true);
    },
    async updateCategory(id, data) {
      const cat = categories.find((c) => c.id === Number(id));
      if (!cat) return null;
      Object.assign(cat, data);
      return hydrateCategory(cat, true);
    },
    async deleteCategory(id) {
      const idx = categories.findIndex((c) => c.id === Number(id));
      if (idx === -1) return false;
      const [removed] = categories.splice(idx, 1);
      for (let i = experiments.length - 1; i >= 0; i -= 1) {
        if (experiments[i].category_id === removed.id) experiments.splice(i, 1);
      }
      return true;
    },
    async listExperiments({
      category = '',
      q = '',
      status = '',
      difficulty = '',
      visibility = '',
      includeHidden = false,
      page = 1,
      limit = 6,
    } = {}) {
      const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
      const safeLimit = Math.max(1, Number.parseInt(limit, 10) || 6);
      const needle = q.trim().toLowerCase();

      const filtered = experiments
        .map(hydrateExperiment)
        .filter((e) => {
          if ((!includeHidden || visibility === 'visible') && !e.visible) return false;
          if (includeHidden && visibility === 'hidden' && e.visible) return false;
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
    async getExperiment(identifier, { includeHidden = false } = {}) {
      const exp = experiments.find((e) => String(e.id) === String(identifier) || e.slug === identifier);
      if (!exp) return null;
      const hydrated = hydrateExperiment(exp);
      return includeHidden || hydrated.visible ? hydrated : null;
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
        enabled: true,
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
    async setExperimentBundle(id, entry, backup = null) {
      const exp = experiments.find((e) => e.id === Number(id));
      if (!exp) return null;
      exp.bundle_entry = entry;
      exp.bundle_updated_at = entry ? new Date().toISOString() : null;
      backups.set(exp.id, backup);
      return hydrateExperiment(exp);
    },
    async getBundleBackup(id) {
      return backups.get(Number(id)) ?? null;
    },
    async listExperimentNamesByCategory(categoryId) {
      return experiments.filter((e) => e.category_id === Number(categoryId)).map((e) => e.name);
    },
    async listExperimentIdsByCategory(categoryId) {
      return experiments.filter((e) => e.category_id === Number(categoryId)).map((e) => e.id);
    },
    async listExperimentIdsMatching(filters = {}) {
      const { items } = await this.listExperiments({ ...filters, includeHidden: true, limit: 100000 });
      return items.map((e) => e.id);
    },
    async setExperimentsEnabled(ids, enabled) {
      const targets = experiments.filter((e) => ids.includes(e.id));
      targets.forEach((e) => {
        e.enabled = enabled;
      });
      return targets.length;
    },
    async deleteExperiments(ids) {
      const before = experiments.length;
      for (let i = experiments.length - 1; i >= 0; i -= 1) {
        if (ids.includes(experiments[i].id)) experiments.splice(i, 1);
      }
      return before - experiments.length;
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
  let bundleDir;
  let builtinDir;
  const backup = createMemoryBackup();
  const authHeader = { Authorization: 'Bearer pb-valid-token' };

  before(async () => {
    bundleDir = await mkdtemp(path.join(os.tmpdir(), 'phygineer-bundles-'));
    builtinDir = await mkdtemp(path.join(os.tmpdir(), 'phygineer-builtin-'));
    await mkdir(path.join(builtinDir, 'builtin-sim'));
    await writeFile(path.join(builtinDir, 'builtin-sim', 'index.html'), '<h1>Built in</h1><script src="app.js"></script>');
    await writeFile(path.join(builtinDir, 'builtin-sim', 'app.js'), 'console.log(1)');
    await writeFile(path.join(builtinDir, 'secret.txt'), 'outside any slug');
    const app = createApp({
      builtinSims: createBuiltinSims({ rootDir: builtinDir }),
      bundles: createBundleStore({ rootDir: bundleDir }),
      bundleBackup: backup,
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
      mcp: { apiKey: 'mcp-key', adminEmail: 'admin@phygineer.com', adminPassword: 'secret', staticAdminKey: '' },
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
    await rm(bundleDir, { recursive: true, force: true });
    await rm(builtinDir, { recursive: true, force: true });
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
    assert.match(aboutHtml, /id="stage-canvas"/);
    assert.match(aboutHtml, /open source research lab/i);
    assert.match(aboutHtml, /github\.com\/phygineer\/phygineer\.com/);
    assert.match(aboutHtml, /<span>Phygineer<\/span>/);

    const supportHtml = await (await fetch(`${baseUrl}/support`)).text();
    assert.match(supportHtml, /support@phygineer\.com/);
    assert.match(supportHtml, /id="stage-canvas"/);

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
      '/stage.js',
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

  it('hides disabled categories (with their experiments) and disabled experiments from public reads', async () => {
    const patch = (path, body) =>
      fetch(`${baseUrl}/rest/${path}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeader },
        body: JSON.stringify(body),
      });

    assert.equal((await patch('categories/1', { enabled: 'maybe' })).status, 400);

    // Hide one experiment.
    const hideExp = await patch('experiments/2', { enabled: false });
    assert.equal(hideExp.status, 200);
    assert.equal((await hideExp.json()).enabled, false);

    let publicList = await (await fetch(`${baseUrl}/rest/experiments?category=physics`)).json();
    assert.deepEqual(publicList.items.map((e) => e.slug), ['damped-harmonic-oscillator']);
    assert.equal((await fetch(`${baseUrl}/rest/experiments/double-pendulum`)).status, 404);
    assert.equal((await (await fetch(`${baseUrl}/rest/categories/physics`)).json()).experiment_count, 1);

    // Hide the whole category: it and all its experiments disappear publicly.
    assert.equal((await patch('categories/1', { enabled: false })).status, 200);
    assert.equal((await (await fetch(`${baseUrl}/rest/categories`)).json()).items.length, 0);
    assert.equal((await fetch(`${baseUrl}/rest/categories/physics`)).status, 404);
    publicList = await (await fetch(`${baseUrl}/rest/experiments`)).json();
    assert.equal(publicList.items.length, 0);
    assert.equal((await fetch(`${baseUrl}/rest/experiments/damped-harmonic-oscillator`)).status, 404);

    // Hidden records need an admin.
    assert.equal((await fetch(`${baseUrl}/rest/categories?include_hidden=1`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/rest/experiments?include_hidden=1`)).status, 401);

    const adminCats = await (
      await fetch(`${baseUrl}/rest/categories?include_hidden=1`, { headers: authHeader })
    ).json();
    assert.equal(adminCats.items[0].enabled, false);
    assert.equal(adminCats.items[0].experiment_count, 2);
    assert.equal(adminCats.items[0].visible_experiment_count, 1);

    const adminHidden = await (
      await fetch(`${baseUrl}/rest/experiments?include_hidden=1&visibility=hidden`, { headers: authHeader })
    ).json();
    assert.equal(adminHidden.items.length, 2);
    const oscillator = adminHidden.items.find((e) => e.slug === 'damped-harmonic-oscillator');
    assert.equal(oscillator.enabled, true);
    assert.equal(oscillator.category_enabled, false);
    assert.equal(oscillator.visible, false);

    const adminExp = await fetch(`${baseUrl}/rest/experiments/double-pendulum?include_hidden=1`, {
      headers: authHeader,
    });
    assert.equal(adminExp.status, 200);

    // Restore for later tests.
    await patch('categories/1', { enabled: true });
    await patch('experiments/2', { enabled: true });
    publicList = await (await fetch(`${baseUrl}/rest/experiments?category=physics`)).json();
    assert.equal(publicList.items.length, 2);
  });

  it('uploads .html and .zip simulations, serves them sandboxed, and cleans up on delete', async () => {
    const upload = (id, body, { type = 'application/zip', filename = 'sim.zip', headers = authHeader } = {}) =>
      fetch(`${baseUrl}/rest/experiments/${id}/bundle`, {
        method: 'PUT',
        headers: { 'Content-Type': type, 'X-Filename': encodeURIComponent(filename), ...headers },
        body,
      });

    const createRes = await fetch(`${baseUrl}/rest/experiments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ category_id: 1, name: 'EXP-09', title: 'Zip Sim' }),
    });
    const exp = await createRes.json();

    assert.equal((await upload(exp.id, strToU8('<p>x</p>'), { headers: {} })).status, 401);
    assert.equal((await upload(exp.id, strToU8('not html'), { type: 'text/plain', filename: 'a.txt' })).status, 400);
    assert.equal((await upload(9999, strToU8('<p>x</p>'), { type: 'text/html', filename: 'a.html' })).status, 404);

    // A zipped folder: the single wrapping folder is stripped, relative assets resolve.
    const zip = zipSync({
      'my-sim/index.html': strToU8('<script src="js/app.js"></script>'),
      'my-sim/js/app.js': strToU8('console.log(1)'),
      '__MACOSX/my-sim/._index.html': strToU8('junk'),
    });
    const zipRes = await upload(exp.id, zip);
    assert.equal(zipRes.status, 200);
    assert.equal((await zipRes.json()).bundle_entry, 'index.html');
    assert.ok(existsSync(path.join(bundleDir, String(exp.id), 'js', 'app.js')));
    assert.ok(!existsSync(path.join(bundleDir, String(exp.id), '__MACOSX')));

    const redirect = await fetch(`${baseUrl}/experiments/zip-sim/sim`, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/experiments/zip-sim/sim/index.html');

    const page = await fetch(`${baseUrl}/experiments/zip-sim/sim/index.html`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /^sandbox allow-scripts/);
    assert.match(await page.text(), /js\/app\.js/);
    assert.equal((await fetch(`${baseUrl}/experiments/zip-sim/sim/js/app.js`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/experiments/zip-sim/sim/missing.js`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/experiments/zip-sim/sim/..%2F..%2Fpackage.json`)).status, 404);

    // Unsafe or incomplete zips are rejected and leave the current bundle alone.
    const evil = zipSync({ 'index.html': strToU8('x'), '../escape.txt': strToU8('x') });
    assert.equal((await upload(exp.id, evil)).status, 400);
    const noIndex = zipSync({ 'a/readme.txt': strToU8('x'), 'b/notes.txt': strToU8('x') });
    assert.equal((await upload(exp.id, noIndex)).status, 400);
    assert.equal((await fetch(`${baseUrl}/experiments/zip-sim/sim/js/app.js`)).status, 200);

    // A single .html replaces the zip entirely.
    const htmlRes = await upload(exp.id, strToU8('<h1>Single</h1>'), { type: 'text/html', filename: 'sim.html' });
    assert.equal(htmlRes.status, 200);
    assert.equal((await fetch(`${baseUrl}/experiments/zip-sim/sim/js/app.js`)).status, 404);
    assert.match(await (await fetch(`${baseUrl}/experiments/zip-sim/sim/index.html`)).text(), /Single/);

    // Hidden experiments are not served.
    await fetch(`${baseUrl}/rest/experiments/${exp.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal((await fetch(`${baseUrl}/experiments/zip-sim/sim/index.html`)).status, 404);

    // Removing the bundle, then deleting the experiment, removes its files.
    const removeRes = await fetch(`${baseUrl}/rest/experiments/${exp.id}/bundle`, {
      method: 'DELETE',
      headers: authHeader,
    });
    assert.equal((await removeRes.json()).bundle_entry, null);
    assert.ok(!existsSync(path.join(bundleDir, String(exp.id))));

    await upload(exp.id, strToU8('<p>again</p>'), { type: 'text/html', filename: 'a.html' });
    assert.ok(existsSync(path.join(bundleDir, String(exp.id))));
    await fetch(`${baseUrl}/rest/experiments/${exp.id}`, { method: 'DELETE', headers: authHeader });
    assert.ok(!existsSync(path.join(bundleDir, String(exp.id))));
  });

  it('serves built-in simulations sandboxed, lets an upload override them, and hides them with the experiment', async () => {
    const createRes = await fetch(`${baseUrl}/rest/experiments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ category_id: 1, title: 'Builtin Sim' }),
    });
    const exp = await createRes.json();
    assert.equal(exp.slug, 'builtin-sim');

    const detail = await (await fetch(`${baseUrl}/rest/experiments/builtin-sim`)).json();
    assert.equal(detail.builtin_sim, true);
    assert.ok(!detail.bundle_entry);
    assert.equal((await (await fetch(`${baseUrl}/rest/experiments/zip-sim`)).json()).builtin_sim ?? false, false);

    const redirect = await fetch(`${baseUrl}/experiments/builtin-sim/sim`, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/experiments/builtin-sim/sim/index.html');

    const page = await fetch(`${baseUrl}/experiments/builtin-sim/sim/index.html`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /^sandbox allow-scripts/);
    assert.match(await page.text(), /Built in/);
    assert.equal((await fetch(`${baseUrl}/experiments/builtin-sim/sim/app.js`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/experiments/builtin-sim/sim/missing.js`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/experiments/builtin-sim/sim/..%2Fsecret.txt`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/experiments/builtin-sim/sim/..%2F..%2Fpackage.json`)).status, 404);

    // An upload takes precedence over the built-in copy; removing it falls back again.
    const up = await fetch(`${baseUrl}/rest/experiments/${exp.id}/bundle`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/html', 'X-Filename': 'sim.html', ...authHeader },
      body: '<h1>Uploaded</h1>',
    });
    assert.equal(up.status, 200);
    assert.match(await (await fetch(`${baseUrl}/experiments/builtin-sim/sim/index.html`)).text(), /Uploaded/);
    assert.equal((await fetch(`${baseUrl}/experiments/builtin-sim/sim/app.js`)).status, 404);
    await fetch(`${baseUrl}/rest/experiments/${exp.id}/bundle`, { method: 'DELETE', headers: authHeader });
    assert.match(await (await fetch(`${baseUrl}/experiments/builtin-sim/sim/index.html`)).text(), /Built in/);

    // Hidden experiments do not serve their built-in simulation either.
    await fetch(`${baseUrl}/rest/experiments/${exp.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal((await fetch(`${baseUrl}/experiments/builtin-sim/sim/index.html`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/experiments/builtin-sim/sim`, { redirect: 'manual' })).status, 404);

    await fetch(`${baseUrl}/rest/experiments/${exp.id}`, { method: 'DELETE', headers: authHeader });
  });

  it('backs uploads up to PocketBase and restores them after the files are wiped', async () => {
    const json = { 'Content-Type': 'application/json', ...authHeader };
    const exp = await (
      await fetch(`${baseUrl}/rest/experiments`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ category_id: 1, title: 'Backed Up Sim' }),
      })
    ).json();
    const put = (body, headers = authHeader) =>
      fetch(`${baseUrl}/rest/experiments/${exp.id}/bundle`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/zip', ...headers },
        body,
      });

    const zip = zipSync({ 'index.html': strToU8('<h1>v1</h1>'), 'img/a.svg': strToU8('<svg/>') });
    const res = await put(zip);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.bundle_backup_record, undefined, 'backup ref must not leak to the API');
    assert.equal(backup.records.size, 1);

    // A redeploy wipes the folder: the next request rebuilds it from the backup.
    await rm(path.join(bundleDir, String(exp.id)), { recursive: true, force: true });
    const restored = await fetch(`${baseUrl}/experiments/backed-up-sim/sim/img/a.svg`);
    assert.equal(restored.status, 200);
    assert.ok(existsSync(path.join(bundleDir, String(exp.id), 'index.html')));

    // PocketBase refusing the upload leaves the current files untouched.
    backup.failNext = true;
    const failed = await put(zipSync({ 'index.html': strToU8('<h1>v2</h1>') }));
    assert.equal(failed.status, 502);
    assert.match((await failed.json()).error, /PocketBase/);
    assert.match(await (await fetch(`${baseUrl}/experiments/backed-up-sim/sim/index.html`)).text(), /v1/);

    // Without a PocketBase session (e.g. an API key) uploads are refused rather than kept on disk only.
    process.env.ADMIN_API_KEY = 'script-key';
    try {
      const keyed = await put(zip, { 'x-api-key': 'script-key' });
      assert.equal(keyed.status, 401);
    } finally {
      delete process.env.ADMIN_API_KEY;
    }

    // Over 20 MB is rejected before anything is stored.
    const big = await put(new Uint8Array(21 * 1024 * 1024));
    assert.equal(big.status, 413);

    // Deleting the experiment removes the backup too.
    await fetch(`${baseUrl}/rest/experiments/${exp.id}`, { method: 'DELETE', headers: authHeader });
    assert.equal(backup.records.size, 0);
  });

  it('removes bundle files of every experiment when a category is deleted', async () => {
    const json = { 'Content-Type': 'application/json', ...authHeader };
    const cat = await (
      await fetch(`${baseUrl}/rest/categories`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ name: 'Bundled', title: 'Has sims' }),
      })
    ).json();
    const exp = await (
      await fetch(`${baseUrl}/rest/experiments`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ category_id: cat.id, name: 'EXP-10', title: 'Cat Sim' }),
      })
    ).json();
    await fetch(`${baseUrl}/rest/experiments/${exp.id}/bundle`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/html', ...authHeader },
      body: '<p>sim</p>',
    });
    assert.ok(existsSync(path.join(bundleDir, String(exp.id))));

    const del = await fetch(`${baseUrl}/rest/categories/${cat.id}`, { method: 'DELETE', headers: authHeader });
    assert.equal(del.status, 204);
    assert.ok(!existsSync(path.join(bundleDir, String(exp.id))));
  });

  it('imports experiments from a zip manifest and exports them back', async () => {
    const importZip = (zip, query = '', headers = authHeader) =>
      fetch(`${baseUrl}/rest/experiments/import${query}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', ...headers },
        body: zip,
      });
    const manifest = {
      format: 'phygineer-experiment@1',
      slug: 'imported-sim',
      name: 'PHY-99',
      title: 'Imported Sim',
      category: 'physics',
      summary: 'From a zip.',
      icon: 'orbit',
      difficulty: 'advanced',
    };
    const zip = zipSync({
      'imported-sim/experiment.json': strToU8(JSON.stringify(manifest)),
      'imported-sim/index.html': strToU8('<script src="app.js"></script>'),
      'imported-sim/app.js': strToU8('1'),
    });

    assert.equal((await importZip(zip, '', {})).status, 401);
    assert.equal((await importZip(strToU8('<p>no</p>'))).status, 400);
    assert.equal((await importZip(zipSync({ 'index.html': strToU8('x') }))).status, 400);
    const badCat = zipSync({ 'experiment.json': strToU8(JSON.stringify({ ...manifest, category: 'nope' })) });
    assert.match((await (await importZip(badCat)).json()).error, /Category "nope" does not exist/);

    const created = await importZip(zip);
    assert.equal(created.status, 201);
    const { experiment, created: wasCreated } = await created.json();
    assert.equal(wasCreated, true);
    assert.equal(experiment.title, 'Imported Sim');
    assert.equal(experiment.category_slug, 'physics');
    assert.equal(experiment.difficulty, 'advanced');
    assert.equal(experiment.bundle_entry, 'index.html');
    assert.ok(!existsSync(path.join(bundleDir, String(experiment.id), 'experiment.json')));
    assert.equal((await fetch(`${baseUrl}/experiments/imported-sim/sim/app.js`)).status, 200);

    // Same slug again updates instead of duplicating.
    const again = zipSync({
      'experiment.json': strToU8(JSON.stringify({ ...manifest, title: 'Imported Sim v2' })),
      'index.html': strToU8('<h1>v2</h1>'),
    });
    const updated = await importZip(again);
    assert.equal(updated.status, 200);
    const updatedBody = await updated.json();
    assert.equal(updatedBody.created, false);
    assert.equal(updatedBody.experiment.id, experiment.id);
    assert.equal(updatedBody.experiment.title, 'Imported Sim v2');
    assert.equal((await fetch(`${baseUrl}/experiments/imported-sim/sim/app.js`)).status, 404);

    // Export needs an admin and round-trips the manifest and files.
    assert.equal((await fetch(`${baseUrl}/rest/experiments/${experiment.id}/export`)).status, 401);
    const exported = await fetch(`${baseUrl}/rest/experiments/${experiment.id}/export`, { headers: authHeader });
    assert.equal(exported.status, 200);
    assert.equal(exported.headers.get('content-type'), 'application/zip');
    const unpacked = unzipSync(new Uint8Array(await exported.arrayBuffer()));
    const exportedManifest = JSON.parse(strFromU8(unpacked['experiment.json']));
    assert.equal(exportedManifest.title, 'Imported Sim v2');
    assert.equal(exportedManifest.category, 'physics');
    assert.equal(exportedManifest.entry, 'index.html');
    assert.equal(strFromU8(unpacked['index.html']), '<h1>v2</h1>');

    await fetch(`${baseUrl}/rest/experiments/${experiment.id}`, { method: 'DELETE', headers: authHeader });
  });

  it('assigns the next code when an experiment is created without a name', async () => {
    const res = await fetch(`${baseUrl}/rest/experiments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ category_id: 1, title: 'Unnamed Sim' }),
    });
    assert.equal(res.status, 201);
    const exp = await res.json();
    assert.equal(exp.name, 'EXP-03');
    await fetch(`${baseUrl}/rest/experiments/${exp.id}`, { method: 'DELETE', headers: authHeader });
  });

  it('bulk hides, shows and deletes experiments by ids or by filter', async () => {
    const json = { 'Content-Type': 'application/json', ...authHeader };
    const bulk = (body, headers = json) =>
      fetch(`${baseUrl}/rest/experiments/bulk`, { method: 'POST', headers, body: JSON.stringify(body) });

    const made = [];
    for (const title of ['Bulk Alpha', 'Bulk Beta', 'Bulk Gamma']) {
      made.push(await (await fetch(`${baseUrl}/rest/experiments`, { method: 'POST', headers: json, body: JSON.stringify({ category_id: 1, title }) })).json());
    }
    await fetch(`${baseUrl}/rest/experiments/${made[0].id}/bundle`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/html', ...authHeader },
      body: '<p>sim</p>',
    });
    const backupsBefore = backup.records.size;

    assert.equal((await bulk({ action: 'hide', ids: [made[0].id] }, { 'Content-Type': 'application/json' })).status, 401);
    assert.equal((await bulk({ action: 'explode', ids: [1] })).status, 400);
    assert.equal((await bulk({ action: 'hide', ids: ['x'] })).status, 400);
    assert.equal((await bulk({ action: 'hide' })).status, 400);

    const hidden = await bulk({ action: 'hide', ids: [made[0].id, made[1].id] });
    assert.deepEqual(await hidden.json(), { action: 'hide', affected: 2 });
    const publicList = await (await fetch(`${baseUrl}/rest/experiments?q=Bulk&limit=50`)).json();
    assert.deepEqual(publicList.items.map((e) => e.title), ['Bulk Gamma']);

    assert.equal((await (await bulk({ action: 'show', ids: [made[0].id] })).json()).affected, 1);

    // Delete everything matching a search, hidden ones included; files and backups follow.
    const deleted = await bulk({ action: 'delete', filter: { q: 'Bulk' } });
    assert.deepEqual(await deleted.json(), { action: 'delete', affected: 3 });
    const left = await (await fetch(`${baseUrl}/rest/experiments?include_hidden=1&q=Bulk`, { headers: authHeader })).json();
    assert.equal(left.pagination.total, 0);
    assert.ok(!existsSync(path.join(bundleDir, String(made[0].id))));
    assert.equal(backup.records.size, backupsBefore - 1);

    // The seeded experiments are untouched.
    const seeded = await (await fetch(`${baseUrl}/rest/experiments?category=physics&limit=50`)).json();
    assert.equal(seeded.pagination.total, 2);
  });

  it('imports every sample experiment zip', async (t) => {
    // sample-experiments/ is git-ignored and changes freely: test whatever is there.
    const zips = await buildSampleZips().catch(() => ({}));
    if (Object.keys(zips).length === 0) return t.skip('no local sample-experiments/');
    for (const [slug, zip] of Object.entries(zips)) {
      // The memory repo only has "physics", so import everything into it.
      const res = await fetch(`${baseUrl}/rest/experiments/import?category=physics`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', ...authHeader },
        body: zip,
      });
      assert.equal(res.status, 201, slug);
      const { experiment } = await res.json();
      assert.equal(experiment.slug, slug);
      assert.equal(experiment.name, 'EXP-03'); // no "name" in the manifest: next code in physics
      assert.equal(experiment.bundle_entry, 'index.html');
      for (const file of ['index.html', 'lab.js', 'style.css']) {
        assert.equal((await fetch(`${baseUrl}/experiments/${slug}/sim/${file}`)).status, 200, `${slug}/${file}`);
      }
      await fetch(`${baseUrl}/rest/experiments/${experiment.id}`, { method: 'DELETE', headers: authHeader });
    }
  });

  it('serves an MCP endpoint that manages categories, experiments and simulations', async () => {
    const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    assert.equal((await fetch(`${baseUrl}/mcp`, { method: 'POST', headers, body: JSON.stringify(rpc) })).status, 401);
    const wrong = { ...headers, Authorization: 'Bearer nope' };
    assert.equal((await fetch(`${baseUrl}/mcp`, { method: 'POST', headers: wrong, body: JSON.stringify(rpc) })).status, 401);

    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { Authorization: 'Bearer mcp-key' } },
      }),
    );
    const parse = (result) => {
      assert.ok(!result.isError, result.content?.[0]?.text);
      return JSON.parse(result.content[0].text);
    };

    try {
      const { tools } = await client.listTools();
      for (const name of ['list_categories', 'create_experiment', 'upload_simulation', 'bulk_experiments']) {
        assert.ok(tools.some((tool) => tool.name === name), name);
      }

      const { items } = parse(await client.callTool({ name: 'list_categories', arguments: {} }));
      assert.ok(items.some((cat) => cat.slug === 'physics'));

      const created = parse(
        await client.callTool({
          name: 'create_experiment',
          arguments: { category: 'physics', title: 'MCP Pendulum', enabled: false },
        }),
      );
      assert.equal(created.slug, 'mcp-pendulum');
      assert.equal(created.enabled, false);

      const uploaded = parse(
        await client.callTool({
          name: 'upload_simulation',
          arguments: { id: created.id, html: '<!doctype html><title>MCP</title><p>hi</p>' },
        }),
      );
      assert.equal(uploaded.bundle_entry, 'index.html');
      // Hidden experiments do not serve their simulation publicly.
      assert.equal((await fetch(`${baseUrl}/experiments/mcp-pendulum/sim/index.html`)).status, 404);

      const updated = parse(
        await client.callTool({ name: 'update_experiment', arguments: { id: created.id, enabled: true } }),
      );
      assert.equal(updated.enabled, true);
      assert.equal((await fetch(`${baseUrl}/experiments/mcp-pendulum/sim/index.html`)).status, 200);

      const missing = await client.callTool({
        name: 'create_experiment',
        arguments: { category: 'no-such-topic', title: 'X' },
      });
      assert.equal(missing.isError, true);

      parse(await client.callTool({ name: 'delete_experiment', arguments: { id: created.id } }));
      const gone = await client.callTool({ name: 'get_experiment', arguments: { experiment: created.id } });
      assert.equal(gone.isError, true);
    } finally {
      await client.close();
    }
  });

  it('serves MCP tools on a socket path without opening another listener (Hostinger)', async () => {
    const socketPath = path.join(bundleDir, 'mcp.sock');
    const app = createApp({
      bundles: createBundleStore({ rootDir: bundleDir }),
      bundleBackup: backup,
      checkDb: async () => 'unconfigured',
      repo: createMemoryRepo(),
      checkDbReady: (_req, _res, next) => next(),
      verifyAdmin: async ({ token }) => ({ valid: token === 'pb-valid-token' }),
      mcp: {
        apiKey: 'mcp-key',
        adminEmail: 'admin@phygineer.com',
        adminPassword: 'secret',
        loginAdmin: async () => ({ token: 'pb-valid-token' }),
      },
    });
    const socketServer = await new Promise((resolve) => {
      const srv = app.listen(socketPath, () => resolve(srv));
    });
    // Like Hostinger's front server: any further listen() never comes up.
    const realListen = net.Server.prototype.listen;
    net.Server.prototype.listen = function hijackedListen() {
      return this;
    };

    try {
      const body = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_categories', arguments: {} },
      });
      const reply = await new Promise((resolve, reject) => {
        const req = http.request(
          {
            socketPath,
            path: '/mcp',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json, text/event-stream',
              Authorization: 'Bearer mcp-key',
            },
          },
          (res) => {
            let data = '';
            res.on('data', (chunk) => (data += chunk));
            res.on('end', () => resolve({ status: res.statusCode, data }));
          },
        );
        req.on('error', reject);
        req.end(body);
      });
      assert.equal(reply.status, 200, reply.data);
      const { result } = JSON.parse(reply.data);
      assert.ok(!result.isError, result.content[0].text);
      assert.ok(JSON.parse(result.content[0].text).items.some((cat) => cat.slug === 'physics'));
    } finally {
      net.Server.prototype.listen = realListen;
      await new Promise((resolve) => socketServer.close(resolve));
    }
  });

  it('returns 503 degraded status when db check errors and validates helpers', async () => {
    const degradedApp = createApp({ checkDb: async () => 'error', bundleBackup: null });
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

describe('experiment codes', () => {
  it('continues the category numbering, or starts from the category slug', () => {
    assert.equal(nextExperimentCode(['BIO-01', 'BIO-02'], 'biology'), 'BIO-03');
    assert.equal(nextExperimentCode(['BIO-01', 'BIO-09', 'Custom', 'X-40'], 'biology'), 'BIO-10');
    assert.equal(nextExperimentCode(['bio-4'], 'biology'), 'BIO-05');
    assert.equal(nextExperimentCode([], 'philosophy'), 'PHI-01');
    assert.equal(nextExperimentCode([], ''), 'EXP-01');
  });
});

describe('zip bundle unpacking', () => {
  it('uses a lone top-level .html file as the entry and splits out experiment.json', () => {
    const { entry, files, manifest } = unpackZip(
      zipSync({
        'lab.html': strToU8('x'),
        'img/a.png': strToU8('y'),
        'experiment.json': strToU8('{"title":"Lab"}'),
      }),
    );
    assert.equal(entry, 'lab.html');
    assert.deepEqual(Object.keys(files).sort(), ['img/a.png', 'lab.html']);
    assert.equal(manifest.title, 'Lab');
    assert.throws(() => unpackZip(zipSync({ 'experiment.json': strToU8('{bad') })), /not valid JSON/);
  });
});

describe('PocketBase bundle backup client', () => {
  it('creates the collection once, uploads, downloads by record id, and deletes', async () => {
    const calls = [];
    let collectionExists = false;
    const mockFetch = async (url, options = {}) => {
      const method = options.method ?? 'GET';
      calls.push(`${method} ${url.replace('https://pb.test/api/', '')}`);
      if (url.endsWith('/collections/experiment_bundles') && method === 'GET') {
        return new Response('{}', { status: collectionExists ? 200 : 404 });
      }
      if (url.endsWith('/api/collections') && method === 'POST') {
        const schema = JSON.parse(options.body);
        assert.equal(schema.listRule, null);
        assert.equal(schema.fields.find((f) => f.name === 'archive').maxSize, 20 * 1024 * 1024);
        collectionExists = true;
        return new Response('{}', { status: 200 });
      }
      if (url.endsWith('/records') && method === 'POST') {
        assert.equal(options.headers.Authorization, 'tok');
        assert.ok(options.body.get('archive') instanceof Blob);
        return new Response(JSON.stringify({ id: 'r1', archive: 'experiment-7_x.zip' }), { status: 200 });
      }
      if (url.includes('/files/experiment_bundles/r1/')) return new Response(new Uint8Array([1, 2, 3]));
      if (url.endsWith('/records/r1') && method === 'DELETE') return new Response(null, { status: 204 });
      return new Response('{}', { status: 500 });
    };

    const backup = createPocketBaseBackup({ baseUrl: 'https://pb.test', fetchImpl: mockFetch });
    await assert.rejects(backup.save('', 7, new Uint8Array([1])), /PocketBase admin session/);
    const ref = await backup.save('tok', 7, new Uint8Array([1]), null);
    assert.deepEqual(ref, { record: 'r1', file: 'experiment-7_x.zip' });
    await backup.save('tok', 7, new Uint8Array([1]), null);
    assert.equal(calls.filter((c) => c === 'POST collections').length, 1);

    assert.deepEqual([...(await backup.load(ref))], [1, 2, 3]);
    await backup.remove('tok', ref);
    assert.ok(calls.includes('DELETE collections/experiment_bundles/records/r1'));
    assert.equal(createPocketBaseBackup({ baseUrl: '' }), null);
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
    assert.deepEqual(files, [
      '001_initial_schema.sql',
      '002_seed_research_topics.sql',
      '003_seed_technology_philosophy.sql',
      '004_add_enabled_flags.sql',
      '005_add_experiment_bundles.sql',
      '006_add_bundle_backup_ref.sql',
    ]);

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

    assert.deepEqual(ran, [
      '002_seed_research_topics.sql',
      '003_seed_technology_philosophy.sql',
      '004_add_enabled_flags.sql',
      '005_add_experiment_bundles.sql',
      '006_add_bundle_backup_ref.sql',
    ]);
    assert.equal(executedSql.length, 6);
    assert.equal(applied.has('002_seed_research_topics.sql'), true);
    assert.equal(applied.has('003_seed_technology_philosophy.sql'), true);
  });
});
