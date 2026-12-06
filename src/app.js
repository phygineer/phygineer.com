import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { checkDb as defaultCheckDb } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

/**
 * Create and configure the Express application.
 */
export function createApp({ checkDb = defaultCheckDb } = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(express.static(publicDir));

  app.get('/favicon.ico', (_req, res) => {
    res.redirect(302, '/icon.png');
  });

  app.get('/health', async (_req, res) => {
    const db = await checkDb();
    const ok = db !== 'error';

    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      db,
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
