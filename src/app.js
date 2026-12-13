import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createPocketBaseBackup } from './bundle-backup.js';
import { createBuiltinSims } from './builtin-sims.js';
import { createBundleService } from './bundle-service.js';
import { createBundleStore } from './bundles.js';
import { checkDb as defaultCheckDb } from './db.js';
import { createRepository } from './repository.js';
import { createMcpRouter } from './mcp.js';
import { createSessionHub, createSessionMcpRouter, isSessionPath } from './session-mcp.js';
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

function handleError(err, _req, res, _next) {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Upload is too large' });
  }
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.expose ? err.message : 'Bad request' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
}

/**
 * Give an app private copies of Express's request/response prototypes. light-my-request
 * re-parents the prototype behind app.request/app.response; without this that is Express's
 * shared prototype, which would break every other app in the process (the public site).
 */
function isolatePrototypes(app) {
  for (const [key, shared] of [['request', express.request], ['response', express.response]]) {
    const own = Object.create(Object.getPrototypeOf(shared), Object.getOwnPropertyDescriptors(shared));
    app[key] = Object.create(own, {
      app: { configurable: true, enumerable: true, writable: true, value: app },
    });
  }
}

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
  builtinSims = createBuiltinSims(),
  mcp = {},
  sessionHub = createSessionHub(),
} = {}) {
  const app = express();
  const bundleService = createBundleService({ repo, bundles, backup: bundleBackup });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // /mcp carries base64 simulation uploads, so it gets a larger JSON limit than the rest.
  app.use('/mcp', express.json({ limit: '32mb' }));
  // Session pages post tool results back, and those can carry rendered images.
  const sessionJson = express.json({ limit: '24mb' });
  app.use((req, res, next) => (isSessionPath(req.path) ? sessionJson(req, res, next) : next()));
  app.use(express.json());
  app.use(express.static(publicDir));

  app.get('/favicon.ico', (_req, res) => {
    res.redirect(302, '/icon.png');
  });

  app.get('/health', (_req, res) => {
    res.redirect(307, '/rest/health');
  });

  const apiRouter = createApiRouter(repo, { checkDb, checkDbReady, loginAdmin, verifyAdmin, bundleService, builtinSims });
  app.use('/rest', apiRouter);

  // MCP tools dispatch to the API in-process through a separate app that holds only /rest: the
  // injection library adjusts the prototypes of the app it drives, which must not be the public one.
  const restApp = express();
  isolatePrototypes(restApp);
  restApp.disable('x-powered-by');
  restApp.use(express.json());
  restApp.use('/rest', apiRouter);
  restApp.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  restApp.use(handleError);
  app.use(createMcpRouter({ restApp, loginAdmin, ...mcp }));

  // Live MCP sessions of experiments: /experiments/<slug>/s/<guid>, and the helper at /mcp/sessions.
  app.use(createSessionMcpRouter({ repo, builtinSims, hub: sessionHub, publicDir }));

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

  // Uploaded simulation bundles, or the built-in simulation when there is no upload.
  // Hidden experiments (or hidden categories) are not served.
  app.get('/experiments/:slug/sim', async (req, res, next) => {
    try {
      const exp = await repo.getExperiment(req.params.slug);
      const entry = exp?.bundle_entry || (exp && builtinSims.has(exp.slug) ? 'index.html' : null);
      if (!entry) return res.status(404).json({ error: 'Not found' });
      return res.redirect(302, `/experiments/${encodeURIComponent(exp.slug)}/sim/${encodePath(entry)}`);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/experiments/:slug/sim/*file', async (req, res, next) => {
    try {
      const exp = await repo.getExperiment(req.params.slug);
      if (!exp) return res.status(404).json({ error: 'Not found' });
      if (!exp.bundle_entry) {
        const builtin = builtinSims.resolve(exp.slug, req.params.file.join('/'));
        if (!builtin) return res.status(404).json({ error: 'Not found' });
        return res.sendFile(builtin, { headers: SIM_HEADERS }, (err) => {
          if (err && !res.headersSent) res.status(404).json({ error: 'Not found' });
        });
      }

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

  app.use(handleError);

  return app;
}
