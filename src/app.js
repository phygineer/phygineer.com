import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { packageApp } from './offline.js';
import { createBuiltinSims } from './builtin-sims.js';
import { createCatalogRepository, loadCatalog } from './catalog.js';
import { createOsMcpHub, createOsMcpRouter, isOsMcpBridgePath } from './os-mcp.js';
import { createApiRouter } from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

// Simulations run in a sandbox with an opaque origin, even when opened directly,
// so their scripts cannot read the site's storage or call its API as the site.
const SIM_HEADERS = {
  'Content-Security-Policy':
    'sandbox allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads',
  'Access-Control-Allow-Origin': '*',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-cache',
};

function handleError(err, _req, res, _next) {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request is too large' });
  }
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.expose ? err.message : 'Bad request' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
}

export const DEFAULT_SHELL_TITLE = 'Phygineer';
export const DEFAULT_SHELL_DESCRIPTION =
  'Your personal browser desktop with offline tools, games and simulators.';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeMetaText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Replace <title> and <meta name="description"> in the Web OS shell HTML.
 */
export function injectShellMeta(
  html,
  { title = DEFAULT_SHELL_TITLE, description = DEFAULT_SHELL_DESCRIPTION } = {},
) {
  const safeTitle = escapeHtml(normalizeMetaText(title) || DEFAULT_SHELL_TITLE);
  const safeDescription = escapeHtml(normalizeMetaText(description) || DEFAULT_SHELL_DESCRIPTION);
  const titleTag = `<title>${safeTitle}</title>`;
  const descTag = `<meta name="description" content="${safeDescription}">`;

  let out = String(html);
  if (/<title>[\s\S]*?<\/title>/i.test(out)) {
    out = out.replace(/<title>[\s\S]*?<\/title>/i, () => titleTag);
  } else {
    out = out.replace(/<\/head>/i, () => `  ${titleTag}\n  </head>`);
  }

  if (/<meta\s+name=["']description["'][^>]*>/i.test(out)) {
    out = out.replace(/<meta\s+name=["']description["'][^>]*>/i, () => descTag);
  } else {
    out = out.replace(/<\/head>/i, () => `  ${descTag}\n  </head>`);
  }

  return out;
}

/**
 * Create and configure the Express application.
 */
export function createApp({
  builtinSims = createBuiltinSims(),
  repo = createCatalogRepository(loadCatalog({ builtinSims })),
  osMcpHub = createOsMcpHub(),
  osMcpToolProvider = null,
} = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // OS desktops post tool results back, and those can carry rendered images.
  const bridgeJson = express.json({ limit: '24mb' });
  app.use((req, res, next) =>
    isOsMcpBridgePath(req.path) ? bridgeJson(req, res, next) : next(),
  );
  app.use(express.json());
  app.use((req, res, next) => {
    // Opaque app frames load these public assets with CORS for fonts and integrity checks.
    if (req.path === '/kit/appearance.js' || req.path.startsWith('/os/fonts/')) {
      res.set('Access-Control-Allow-Origin', '*');
    }
    if (req.path === '/os/sw.js') {
      res.set('Service-Worker-Allowed', '/');
      res.set('Cache-Control', 'no-cache');
    } else if (req.path === '/os/manifest.webmanifest') {
      res.type('application/manifest+json; charset=utf-8');
    }
    next();
  });
  app.use(express.static(publicDir, { index: false }));

  const shellPath = path.join(publicDir, 'os', 'index.html');
  const sendShell = (_req, res) => {
    res.sendFile(shellPath);
  };

  app.get('/', sendShell);
  app.get('/apps/:slug', async (req, res, next) => {
    try {
      const [html, exp] = await Promise.all([
        readFile(shellPath, 'utf8'),
        repo.getExperiment(req.params.slug),
      ]);
      const body = exp
        ? injectShellMeta(html, {
            title: `${exp.title} — ${DEFAULT_SHELL_TITLE}`,
            description: exp.summary || DEFAULT_SHELL_DESCRIPTION,
          })
        : html;
      return res.type('html').send(body);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/offline/:slug', async (req, res) => {
    const exp = await repo.getExperiment(req.params.slug);
    if (!exp || !builtinSims.has(exp.slug)) return res.sendStatus(404);
    res.set('X-Content-Type-Options', 'nosniff');
    res.json({ slug: exp.slug, html: await packageApp(exp.slug, builtinSims, publicDir) });
  });

  app.get('/health', (_req, res) => {
    res.redirect(307, '/rest/health');
  });

  app.use('/rest', createApiRouter(repo, { builtinSims }));

  // Phygineer Web OS MCP endpoint at /mcp (and bridge/pairing routes).
  app.use(createOsMcpRouter({ hub: osMcpHub, toolProvider: osMcpToolProvider, builtinSims }));

  // Legacy category links open the Web OS shell with the Store filtered to that category.
  app.get('/categories/:slug', (req, res) => {
    res.redirect(301, `/?store=${encodeURIComponent(req.params.slug)}`);
  });

  // Built-in simulations, served sandboxed. Hidden experiments (or hidden categories) are not served.
  app.get('/experiments/:slug/sim', async (req, res, next) => {
    try {
      const exp = await repo.getExperiment(req.params.slug);
      if (!exp || !builtinSims.has(exp.slug)) return res.status(404).json({ error: 'Not found' });
      return res.redirect(302, `/experiments/${encodeURIComponent(exp.slug)}/sim/index.html`);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/experiments/:slug/sim/*file', async (req, res, next) => {
    try {
      const exp = await repo.getExperiment(req.params.slug);
      const relPath = req.params.file.join('/');
      // experiment.json and mcp.json are catalog data, not part of the page.
      const file = exp && !/^(experiment|mcp)\.json$/.test(relPath) ? builtinSims.resolve(exp.slug, relPath) : null;
      if (!file) return res.status(404).json({ error: 'Not found' });
      return res.sendFile(file, { headers: SIM_HEADERS }, (err) => {
        if (err && !res.headersSent) res.status(404).json({ error: 'Not found' });
      });
    } catch (err) {
      return next(err);
    }
  });

  // Legacy experiment page links redirect to the Web OS app route (never /sim/* beneath it).
  app.get('/experiments/:slug', (req, res) => {
    res.redirect(301, `/apps/${encodeURIComponent(req.params.slug)}`);
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use(handleError);

  return app;
}
