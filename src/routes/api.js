import express from 'express';
import {
  extractBearerToken,
  loginPocketBaseAdmin,
  normalizePocketBaseUrl,
  verifyPocketBaseAdmin,
} from '../auth.js';
import { checkDb as defaultCheckDb, isDbConfigured } from '../db.js';
import { slugify } from '../repository.js';

const VALID_STATUSES = new Set(['active', 'draft', 'archived']);
const VALID_DIFFICULTIES = new Set(['foundational', 'intermediate', 'advanced']);

function requireDb(_req, res, next) {
  if (!isDbConfigured()) {
    return res.status(503).json({ error: 'Database is not configured' });
  }
  return next();
}

function parsePositiveId(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 && String(parsed) === String(value) ? parsed : null;
}

function sanitizeCategoryPayload(body, { partial = false } = {}) {
  const data = {};

  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) return { error: 'name is required' };
    data.name = name;
  }

  if (!partial || body.title !== undefined) {
    const title = String(body.title ?? '').trim();
    if (!title) return { error: 'title is required' };
    data.title = title;
  }

  if (!partial || body.slug !== undefined) {
    const rawSlug = body.slug ?? data.name;
    const slug = slugify(rawSlug);
    if (!slug) return { error: 'valid slug is required' };
    data.slug = slug;
  }

  if (body.description !== undefined) {
    data.description = body.description === null ? null : String(body.description).trim();
  }
  if (body.icon !== undefined) {
    const icon = String(body.icon).trim();
    if (!icon) return { error: 'icon cannot be empty' };
    data.icon = icon;
  }
  if (body.accent !== undefined) {
    const accent = String(body.accent).trim();
    if (!accent) return { error: 'accent cannot be empty' };
    data.accent = accent;
  }
  if (body.sort_order !== undefined) {
    const sortOrder = Number.parseInt(body.sort_order, 10);
    if (!Number.isInteger(sortOrder)) return { error: 'sort_order must be an integer' };
    data.sort_order = sortOrder;
  }

  return { data };
}

function sanitizeExperimentPayload(body, { partial = false } = {}) {
  const data = {};

  if (!partial || body.category_id !== undefined) {
    const categoryId = parsePositiveId(body.category_id);
    if (!categoryId) return { error: 'valid category_id is required' };
    data.category_id = categoryId;
  }

  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) return { error: 'name is required' };
    data.name = name;
  }

  if (!partial || body.title !== undefined) {
    const title = String(body.title ?? '').trim();
    if (!title) return { error: 'title is required' };
    data.title = title;
  }

  if (!partial || body.slug !== undefined) {
    const rawSlug = body.slug ?? data.title ?? data.name;
    const slug = slugify(rawSlug);
    if (!slug) return { error: 'valid slug is required' };
    data.slug = slug;
  }

  if (body.summary !== undefined) {
    data.summary = body.summary === null ? null : String(body.summary).trim();
  }
  if (body.icon !== undefined) {
    const icon = String(body.icon).trim();
    if (!icon) return { error: 'icon cannot be empty' };
    data.icon = icon;
  }
  if (body.status !== undefined) {
    const status = String(body.status).trim().toLowerCase();
    if (!VALID_STATUSES.has(status)) {
      return { error: 'status must be active, draft, or archived' };
    }
    data.status = status;
  }
  if (body.difficulty !== undefined) {
    const difficulty = String(body.difficulty).trim().toLowerCase();
    if (!VALID_DIFFICULTIES.has(difficulty)) {
      return { error: 'difficulty must be foundational, intermediate, or advanced' };
    }
    data.difficulty = difficulty;
  }
  if (body.equation !== undefined) {
    data.equation = body.equation === null ? null : String(body.equation).trim();
  }
  if (body.sort_order !== undefined) {
    const sortOrder = Number.parseInt(body.sort_order, 10);
    if (!Number.isInteger(sortOrder)) return { error: 'sort_order must be an integer' };
    data.sort_order = sortOrder;
  }

  return { data };
}

function handleDbError(err, res, next) {
  if (err?.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ error: 'A record with that slug already exists' });
  }
  if (err?.code === 'ER_NO_REFERENCED_ROW_2') {
    return res.status(400).json({ error: 'Referenced category_id does not exist' });
  }
  return next(err);
}

/**
 * Create REST CRUD router for auth, categories, and experiments.
 */
export function createApiRouter(
  repo,
  {
    checkDb = defaultCheckDb,
    checkDbReady = requireDb,
    loginAdmin = loginPocketBaseAdmin,
    verifyAdmin = verifyPocketBaseAdmin,
  } = {},
) {
  const router = express.Router();

  router.get('/health', async (_req, res) => {
    const db = await checkDb();
    const ok = db !== 'error';

    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      db,
      node: process.version,
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // PocketBase admin authentication proxy
  router.post('/auth/login', async (req, res, next) => {
    const identity = String(req.body?.identity ?? req.body?.email ?? '').trim();
    const password = String(req.body?.password ?? '');
    if (!identity || !password) {
      return res.status(400).json({ error: 'email and password are required' });
    }

    try {
      const session = await loginAdmin({ identity, password });
      return res.json(session);
    } catch (err) {
      if (err.status) {
        return res.status(err.status).json({ error: err.message });
      }
      return next(err);
    }
  });

  router.get('/auth/session', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Missing authorization token' });
    }

    const result = await verifyAdmin({ token });
    if (!result.valid) {
      return res.status(401).json({ error: 'Invalid or expired PocketBase admin session' });
    }

    return res.json({ token: result.token, admin: result.admin });
  });

  router.use(checkDbReady);

  router.use(async (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      return next();
    }

    const adminKey = process.env.ADMIN_API_KEY;
    const headerKey = req.get('x-api-key');
    const bearer = extractBearerToken(req);
    if (adminKey && (headerKey === adminKey || bearer === adminKey)) {
      return next();
    }

    const pbBase = normalizePocketBaseUrl();
    if (!pbBase && !adminKey) {
      return next();
    }

    if (pbBase && bearer) {
      const verified = await verifyAdmin({ token: bearer });
      if (verified.valid) {
        req.admin = verified.admin;
        return next();
      }
    }

    return res.status(401).json({ error: 'Admin sign-in required' });
  });

  // Categories
  router.get('/categories', async (req, res, next) => {
    try {
      const items = await repo.listCategories({ q: String(req.query.q ?? '') });
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/categories/:identifier', async (req, res, next) => {
    try {
      const category = await repo.getCategory(req.params.identifier);
      if (!category) return res.status(404).json({ error: 'Category not found' });
      return res.json(category);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/categories', async (req, res, next) => {
    const { data, error } = sanitizeCategoryPayload(req.body ?? {});
    if (error) return res.status(400).json({ error });

    try {
      const created = await repo.createCategory(data);
      return res.status(201).json(created);
    } catch (err) {
      return handleDbError(err, res, next);
    }
  });

  async function updateCategoryHandler(req, res, next) {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Valid numeric id is required' });

    const { data, error } = sanitizeCategoryPayload(req.body ?? {}, {
      partial: req.method === 'PATCH',
    });
    if (error) return res.status(400).json({ error });
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: 'No fields provided to update' });
    }

    try {
      const updated = await repo.updateCategory(id, data);
      if (!updated) return res.status(404).json({ error: 'Category not found' });
      return res.json(updated);
    } catch (err) {
      return handleDbError(err, res, next);
    }
  }

  router.patch('/categories/:id', updateCategoryHandler);
  router.put('/categories/:id', updateCategoryHandler);

  router.delete('/categories/:id', async (req, res, next) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Valid numeric id is required' });

    try {
      const deleted = await repo.deleteCategory(id);
      if (!deleted) return res.status(404).json({ error: 'Category not found' });
      return res.status(204).end();
    } catch (err) {
      return next(err);
    }
  });

  // Experiments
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
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/experiments/:identifier', async (req, res, next) => {
    try {
      const experiment = await repo.getExperiment(req.params.identifier);
      if (!experiment) return res.status(404).json({ error: 'Experiment not found' });
      return res.json(experiment);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/experiments', async (req, res, next) => {
    const { data, error } = sanitizeExperimentPayload(req.body ?? {});
    if (error) return res.status(400).json({ error });

    try {
      const created = await repo.createExperiment(data);
      return res.status(201).json(created);
    } catch (err) {
      return handleDbError(err, res, next);
    }
  });

  async function updateExperimentHandler(req, res, next) {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Valid numeric id is required' });

    const { data, error } = sanitizeExperimentPayload(req.body ?? {}, {
      partial: req.method === 'PATCH',
    });
    if (error) return res.status(400).json({ error });
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: 'No fields provided to update' });
    }

    try {
      const updated = await repo.updateExperiment(id, data);
      if (!updated) return res.status(404).json({ error: 'Experiment not found' });
      return res.json(updated);
    } catch (err) {
      return handleDbError(err, res, next);
    }
  }

  router.patch('/experiments/:id', updateExperimentHandler);
  router.put('/experiments/:id', updateExperimentHandler);

  router.delete('/experiments/:id', async (req, res, next) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Valid numeric id is required' });

    try {
      const deleted = await repo.deleteExperiment(id);
      if (!deleted) return res.status(404).json({ error: 'Experiment not found' });
      return res.status(204).end();
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
