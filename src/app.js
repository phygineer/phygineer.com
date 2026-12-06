import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { checkDb as defaultCheckDb } from './db.js';
import { createRepository } from './repository.js';
import { createApiRouter } from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

/**
 * Create and configure the Express application.
 */
export function createApp({
  checkDb = defaultCheckDb,
  repo = createRepository(),
  checkDbReady,
  loginAdmin,
  verifyAdmin,
} = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(express.static(publicDir));

  app.get('/favicon.ico', (_req, res) => {
    res.redirect(302, '/icon.png');
  });

  app.get('/health', (_req, res) => {
    res.redirect(307, '/rest/health');
  });

  app.use('/rest', createApiRouter(repo, { checkDb, checkDbReady, loginAdmin, verifyAdmin }));

  app.get('/admin', (_req, res) => {
    res.sendFile(path.join(publicDir, 'admin.html'));
  });

  app.get('/about', (_req, res) => {
    res.sendFile(path.join(publicDir, 'about.html'));
  });

  app.get('/support', (_req, res) => {
    res.sendFile(path.join(publicDir, 'support.html'));
  });

  app.get('/categories/:slug', (_req, res) => {
    res.sendFile(path.join(publicDir, 'category.html'));
  });

  app.get('/experiments/:slug', (_req, res) => {
    res.sendFile(path.join(publicDir, 'experiment.html'));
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
