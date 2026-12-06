import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createPocketBaseBackup } from './bundle-backup.js';
import { createBundleService } from './bundle-service.js';
import { createBundleStore } from './bundles.js';
import { checkDb as defaultCheckDb } from './db.js';
import { createRepository } from './repository.js';
import { createMcpRouter } from './mcp.js';
import { createApiRouter } from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

// Uploaded simulations run in a sandbox with an opaque origin, even when opened directly,
// so their scripts cannot reach the admin session or call the API as the site.
const SIM_HEADERS = {
  'Content-Security-Policy':
    'sandbox allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads',
  'Access-Control-Allow-Origin': '*',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-cache',
};

function encodePath(relPath) {
  return relPath.split('/').map(encodeURIComponent).join('/');
}

/**
 * Create and configure the Express application.
 */
export function createApp({
  checkDb = defaultCheckDb,
  repo = createRepository(),
  checkDbReady,
  loginAdmin,
  verifyAdmin,
  bundles = createBundleStore(),
  bundleBackup = createPocketBaseBackup(),
  mcp = {},
} = {}) {
  const app = express();
  const bundleService = createBundleService({ repo, bundles, backup: bundleBackup });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // /mcp carries base64 simulation uploads, so it gets a larger JSON limit than the rest.
  app.use('/mcp', express.json({ limit: '32mb' }));
  app.use(express.json());
  app.use(express.static(publicDir));

  app.get('/favicon.ico', (_req, res) => {
    res.redirect(302, '/icon.png');
  });

  app.get('/health', (_req, res) => {
    res.redirect(307, '/rest/health');
  });

  app.use('/rest', createApiRouter(repo, { checkDb, checkDbReady, loginAdmin, verifyAdmin, bundleService }));
  app.use(createMcpRouter({ app, loginAdmin, ...mcp }));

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

  // Uploaded simulation bundles. Hidden experiments (or hidden categories) are not served.
  app.get('/experiments/:slug/sim', async (req, res, next) => {
    try {
      const exp = await repo.getExperiment(req.params.slug);
      if (!exp?.bundle_entry) return res.status(404).json({ error: 'Not found' });
      return res.redirect(302, `/experiments/${encodeURIComponent(exp.slug)}/sim/${encodePath(exp.bundle_entry)}`);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/experiments/:slug/sim/*file', async (req, res, next) => {
    try {
      const exp = await repo.getExperiment(req.params.slug);
      if (!exp?.bundle_entry) return res.status(404).json({ error: 'Not found' });

      const filePath = bundleService.resolve(exp.id, req.params.file.join('/'));
      if (!filePath) return res.status(404).json({ error: 'Not found' });
      // After a redeploy the files come back from the PocketBase backup on first request.
      if (!(await bundleService.ensureLocal(exp.id))) return res.status(404).json({ error: 'Not found' });

      return res.sendFile(filePath, { headers: SIM_HEADERS }, (err) => {
        if (!err) return;
        if (err.code === 'ENOENT' || err.status === 404) {
          if (!res.headersSent) res.status(404).json({ error: 'Not found' });
          return;
        }
        next(err);
      });
    } catch (err) {
      return next(err);
    }
  });

  app.get('/experiments/:slug', (_req, res) => {
    res.sendFile(path.join(publicDir, 'experiment.html'));
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Upload is too large' });
    }
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: err.expose ? err.message : 'Bad request' });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
