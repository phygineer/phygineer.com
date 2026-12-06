import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { buildDbConfig, isDbConfigured } from '../src/db.js';

describe('app routes', () => {
  let server;
  let baseUrl;

  before(async () => {
    const app = createApp();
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

  it('serves the landing page at /', async () => {
    const res = await fetch(`${baseUrl}/`);
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(html, /The research project/);
    assert.match(html, /href="\/icon\.png"/);
    assert.match(html, /id="db-status"/);
    assert.match(html, /src="\/app\.js"/);

    const jsRes = await fetch(`${baseUrl}/app.js`);
    assert.equal(jsRes.status, 200);
  });

  it('serves the site icon at /icon.png and redirects /favicon.ico', async () => {
    const iconRes = await fetch(`${baseUrl}/icon.png`);
    assert.equal(iconRes.status, 200);
    assert.equal(iconRes.headers.get('content-type'), 'image/png');

    const favRes = await fetch(`${baseUrl}/favicon.ico`, { redirect: 'manual' });
    assert.equal(favRes.status, 302);
    assert.equal(favRes.headers.get('location'), '/icon.png');
  });

  it('returns ok status at /health', async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.db, 'unconfigured');
    assert.equal(typeof body.uptime, 'number');
    assert.equal(typeof body.timestamp, 'string');
  });

  it('returns 503 degraded status when db check errors', async () => {
    const degradedApp = createApp({ checkDb: async () => 'error' });
    const degradedServer = await new Promise((resolve) => {
      const s = degradedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = degradedServer.address();

    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      const body = await res.json();
      assert.equal(res.status, 503);
      assert.equal(body.status, 'degraded');
      assert.equal(body.db, 'error');
    } finally {
      await new Promise((resolve, reject) => {
        degradedServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('detects db configuration from environment variables', () => {
    assert.equal(isDbConfigured({}), false);
    assert.equal(
      isDbConfigured({ DB_HOST: 'localhost', DB_USER: 'root', DB_NAME: 'app' }),
      true,
    );
  });

  it('enables ssl option only when DB_SSL=true', () => {
    const plain = buildDbConfig({ DB_HOST: 'localhost', DB_USER: 'u', DB_NAME: 'd' });
    assert.equal(plain.ssl, undefined);

    const withSsl = buildDbConfig({
      DB_HOST: 'srv.hstgr.io',
      DB_USER: 'u',
      DB_NAME: 'd',
      DB_SSL: 'true',
    });
    assert.deepEqual(withSsl.ssl, { rejectUnauthorized: false });
  });

  it('returns 404 JSON for unknown routes', async () => {
    const res = await fetch(`${baseUrl}/does-not-exist`);
    const body = await res.json();
    assert.equal(res.status, 404);
    assert.deepEqual(body, { error: 'Not found' });
  });
});
