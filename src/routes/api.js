import express from 'express';
import { OS_VERSION } from '../../public/os/version.js';

/**
 * Read-only REST API over the catalog. Content lives in the repo (content/categories.json and
 * builtin-sims/<slug>/experiment.json), so there is nothing to write here.
 */
export function createApiRouter(repo, { builtinSims = { has: () => false } } = {}) {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      version: OS_VERSION,
      catalog: repo.stats?.() ?? null,
      node: process.version,
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/categories', async (req, res, next) => {
    try {
      res.json({ items: await repo.listCategories({ q: String(req.query.q ?? '') }) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/categories/:slug', async (req, res, next) => {
    try {
      const category = await repo.getCategory(req.params.slug);
      if (!category) return res.status(404).json({ error: 'Category not found' });
      return res.json(category);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/experiments', async (req, res, next) => {
    try {
      const result = await repo.listExperiments({
        category: String(req.query.category ?? ''),
        q: String(req.query.q ?? ''),
        status: String(req.query.status ?? ''),
        difficulty: String(req.query.difficulty ?? ''),
        page: req.query.page,
        limit: req.query.limit,
      });
      const items = result.items.map((experiment) => ({
        ...experiment,
        mcp_enabled: Boolean(builtinSims.has(experiment.slug) && builtinSims.mcp?.(experiment.slug)),
      }));
      res.json({ ...result, items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/experiments/:slug', async (req, res, next) => {
    try {
      const experiment = await repo.getExperiment(req.params.slug);
      if (!experiment) return res.status(404).json({ error: 'Experiment not found' });
      const builtin = builtinSims.has(experiment.slug);
      const manifest = builtin ? builtinSims.mcp?.(experiment.slug) : null;
      return res.json({
        ...experiment,
        builtin_sim: builtin,
        mcp_enabled: Boolean(manifest),
        // The tools a model gets in a live session, for the page's agent console.
        mcp_tools: manifest
          ? manifest.tools.map((t) => ({ name: t.name, title: t.title ?? null, description: t.description, read_only: t.readOnly }))
          : [],
      });
    } catch (err) {
      return next(err);
    }
  });

  // Anything else under /rest (including the old write endpoints) is gone.
  router.all('/{*rest}', (_req, res) => res.status(404).json({ error: 'Not found' }));

  return router;
}
