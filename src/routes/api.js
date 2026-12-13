import express from 'express';
import { strToU8, zipSync } from 'fflate';
import {
  extractBearerToken,
  loginPocketBaseAdmin,
  normalizePocketBaseUrl,
  verifyPocketBaseAdmin,
} from '../auth.js';
import {
  BUNDLE_UPLOAD_BYTES,
  BundleError,
  isZipBuffer,
  MANIFEST_FILE,
  MANIFEST_FORMAT,
  unpackZip,
} from '../bundles.js';
import { BackupError } from '../bundle-backup.js';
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

/**
 * Parse an enabled flag from JSON (true/false, 1/0, "true"/"false"). Returns undefined when invalid.
 */
function parseEnabled(value) {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return undefined;
}

function wantsHidden(req) {
  const flag = String(req.query.include_hidden ?? '').toLowerCase();
  return flag === '1' || flag === 'true';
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

  if (body.enabled !== undefined) {
    const enabled = parseEnabled(body.enabled);
    if (enabled === undefined) return { error: 'enabled must be true or false' };
    data.enabled = enabled;
  }

  return { data };
}

/**
 * Next experiment code for a category, e.g. BIO-01, BIO-02 → BIO-03. Uses the prefix most of the
 * category's codes share; a category without codes gets the first three letters of its slug.
 */
export function nextExperimentCode(existingNames, categorySlug) {
  const counts = new Map();
  let max = 0;
  const parsed = existingNames
    .map((name) => String(name ?? '').trim().match(/^([A-Za-z]+)-(\d+)$/))
    .filter(Boolean);
  for (const [, prefix] of parsed) counts.set(prefix.toUpperCase(), (counts.get(prefix.toUpperCase()) ?? 0) + 1);

  const fallback = (String(categorySlug ?? '').replace(/[^a-z]/gi, '').slice(0, 3) || 'EXP').toUpperCase();
  const prefix = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
  for (const [, p, n] of parsed) if (p.toUpperCase() === prefix) max = Math.max(max, Number(n));
  return `${prefix}-${String(max + 1).padStart(2, '0')}`;
}

function sanitizeExperimentPayload(body, { partial = false, autoName = false } = {}) {
  const data = {};

  if (!partial || body.category_id !== undefined) {
    const categoryId = parsePositiveId(body.category_id);
    if (!categoryId) return { error: 'valid category_id is required' };
    data.category_id = categoryId;
  }

  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (name) data.name = name;
    else if (!autoName) return { error: 'name is required' };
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

  if (body.enabled !== undefined) {
    const enabled = parseEnabled(body.enabled);
    if (enabled === undefined) return { error: 'enabled must be true or false' };
    data.enabled = enabled;
  }

  return { data };
}

const MANIFEST_FIELDS = [
  'slug',
  'name',
  'title',
  'summary',
  'icon',
  'status',
  'difficulty',
  'equation',
  'sort_order',
  'enabled',
];

/**
 * Build the experiment.json written into exported zips (and read back by import).
 */
function buildManifest(exp) {
  const manifest = { format: MANIFEST_FORMAT, category: exp.category_slug };
  for (const field of MANIFEST_FIELDS) manifest[field] = exp[field] ?? null;
  if (exp.bundle_entry) manifest.entry = exp.bundle_entry;
  return manifest;
}

/** Upload problems the admin can act on: bad file, or PocketBase refused to store it. */
function handleUploadError(err, res, next) {
  if (err instanceof BundleError || err instanceof BackupError) {
    return res.status(err.status).json({ error: err.message });
  }
  return next(err);
}

const BULK_ACTIONS = new Set(['delete', 'hide', 'show']);
const BULK_MAX = 5000;

const rawUpload = express.raw({ type: () => true, limit: BUNDLE_UPLOAD_BYTES });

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
    bundleService,
    builtinSims = { has: () => false },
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

  async function isAdminRequest(req) {
    const adminKey = process.env.ADMIN_API_KEY;
    const headerKey = req.get('x-api-key');
    const bearer = extractBearerToken(req);
    if (adminKey && (headerKey === adminKey || bearer === adminKey)) {
      return true;
    }

    const pbBase = normalizePocketBaseUrl();
    if (!pbBase && !adminKey) {
      return true;
    }

    if (pbBase && bearer) {
      const verified = await verifyAdmin({ token: bearer });
      if (verified.valid) {
        req.admin = verified.admin;
        return true;
      }
    }

    return false;
  }

  async function requireAdmin(req, res, next) {
    if (await isAdminRequest(req)) return next();
    return res.status(401).json({ error: 'Admin sign-in required' });
  }

  // Writes, and reads that ask for hidden records (?include_hidden=1), need an admin.
  router.use(async (req, res, next) => {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    req.includeHidden = isRead && wantsHidden(req);
    if (isRead && !req.includeHidden) {
      return next();
    }
    if (await isAdminRequest(req)) {
      return next();
    }
    return res.status(401).json({ error: 'Admin sign-in required' });
  });

  // Categories
  router.get('/categories', async (req, res, next) => {
    try {
      const items = await repo.listCategories({
        q: String(req.query.q ?? ''),
        includeHidden: req.includeHidden,
      });
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/categories/:identifier', async (req, res, next) => {
    try {
      const category = await repo.getCategory(req.params.identifier, {
        includeHidden: req.includeHidden,
      });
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
      // The database cascades to the category's experiments; remove their bundle files too.
      const refs = await bundleService.refsFor(await repo.listExperimentIdsByCategory(id));
      const deleted = await repo.deleteCategory(id);
      if (!deleted) return res.status(404).json({ error: 'Category not found' });
      await bundleService.purge(refs, extractBearerToken(req));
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
        visibility: String(req.query.visibility ?? ''),
        includeHidden: req.includeHidden,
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
      const experiment = await repo.getExperiment(req.params.identifier, {
        includeHidden: req.includeHidden,
      });
      if (!experiment) return res.status(404).json({ error: 'Experiment not found' });
      const builtin = builtinSims.has(experiment.slug);
      // Only built-in simulations can be MCP-enabled (builtin-sims/<slug>/mcp.json), and an upload replaces them.
      const mcpEnabled = builtin && !experiment.bundle_entry && Boolean(builtinSims.mcp?.(experiment.slug));
      return res.json({ ...experiment, builtin_sim: builtin, mcp_enabled: mcpEnabled });
    } catch (err) {
      return next(err);
    }
  });

  async function assignCode(data) {
    if (data.name) return;
    const category = await repo.getCategory(data.category_id, { includeHidden: true });
    const names = await repo.listExperimentNamesByCategory(data.category_id);
    data.name = nextExperimentCode(names, category?.slug);
  }

  router.post('/experiments', async (req, res, next) => {
    const { data, error } = sanitizeExperimentPayload(req.body ?? {}, { autoName: true });
    if (error) return res.status(400).json({ error });

    try {
      await assignCode(data);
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
      const refs = await bundleService.refsFor([id]);
      const deleted = await repo.deleteExperiment(id);
      if (!deleted) return res.status(404).json({ error: 'Experiment not found' });
      await bundleService.purge(refs, extractBearerToken(req));
      return res.status(204).end();
    } catch (err) {
      return next(err);
    }
  });

  /**
   * Bulk action on experiments: { action: 'delete' | 'hide' | 'show' } with either
   * ids: [1, 2, …] or filter: { q, category, visibility, status, difficulty } (every match,
   * including hidden ones, exactly as the admin list filters them). Returns { action, affected }.
   */
  router.post('/experiments/bulk', async (req, res, next) => {
    const { action, ids, filter } = req.body ?? {};
    if (!BULK_ACTIONS.has(action)) {
      return res.status(400).json({ error: 'action must be delete, hide, or show' });
    }

    try {
      let targetIds;
      if (Array.isArray(ids)) {
        targetIds = [...new Set(ids.map((id) => parsePositiveId(String(id))))];
        if (targetIds.includes(null)) return res.status(400).json({ error: 'ids must be positive integers' });
      } else if (filter && typeof filter === 'object') {
        const pick = (key) => String(filter[key] ?? '');
        targetIds = await repo.listExperimentIdsMatching({
          q: pick('q'),
          category: pick('category'),
          visibility: pick('visibility'),
          status: pick('status'),
          difficulty: pick('difficulty'),
        });
      } else {
        return res.status(400).json({ error: 'Provide ids or filter' });
      }
      if (targetIds.length > BULK_MAX) {
        return res.status(400).json({ error: `At most ${BULK_MAX} experiments per request` });
      }

      let affected;
      if (action === 'delete') {
        const refs = await bundleService.refsFor(targetIds);
        affected = await repo.deleteExperiments(targetIds);
        await bundleService.purge(refs, extractBearerToken(req));
      } else {
        affected = await repo.setExperimentsEnabled(targetIds, action === 'show');
      }
      return res.json({ action, affected });
    } catch (err) {
      return next(err);
    }
  });

  /**
   * Import an experiment from a zip with an experiment.json manifest (plus its simulation files).
   * Creates the experiment, or updates the one with the same slug. ?category=<id or slug> overrides
   * the manifest's category.
   */
  router.post(
    '/experiments/import',
    rawUpload,
    async (req, res, next) => {
      try {
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!isZipBuffer(body)) return res.status(400).json({ error: 'Import must be a .zip file' });

        const { files, entry, manifest } = unpackZip(body, { requireEntry: false });
        if (!manifest) {
          return res.status(400).json({
            error: `Zip has no ${MANIFEST_FILE}. Add one, or create the experiment and upload the files to it.`,
          });
        }

        const categoryRef = String(req.query.category || manifest.category || '').trim();
        if (!categoryRef) {
          return res.status(400).json({ error: `${MANIFEST_FILE} needs a "category" (category slug)` });
        }
        const category = await repo.getCategory(categoryRef, { includeHidden: true });
        if (!category) {
          return res.status(400).json({
            error: `Category "${categoryRef}" does not exist. Create it first or choose a category to import into.`,
          });
        }

        const input = { category_id: category.id };
        for (const field of MANIFEST_FIELDS) {
          if (manifest[field] !== undefined && manifest[field] !== null) input[field] = manifest[field];
        }
        if (manifest.equation === null) input.equation = null;
        const { data, error } = sanitizeExperimentPayload(input, { autoName: true });
        if (error) return res.status(400).json({ error: `${MANIFEST_FILE}: ${error}` });

        // A matching slug updates that experiment (keeping its code unless the zip sets one);
        // otherwise a new experiment gets the category's next code when the zip has no "name".
        const existing = await repo.getExperiment(data.slug, { includeHidden: true });
        let experiment;
        try {
          if (existing) {
            experiment = await repo.updateExperiment(existing.id, data);
          } else {
            await assignCode(data);
            experiment = await repo.createExperiment(data);
          }
        } catch (err) {
          return handleDbError(err, res, next);
        }

        if (entry) {
          try {
            experiment = await bundleService.storeUnpacked(
              experiment.id,
              { files, entry, zip: new Uint8Array(body) },
              extractBearerToken(req),
            );
          } catch (err) {
            if (!existing) await repo.deleteExperiment(experiment.id);
            throw err;
          }
        }

        return res.status(existing ? 200 : 201).json({ experiment, created: !existing });
      } catch (err) {
        return handleUploadError(err, res, next);
      }
    },
  );

  // Export an experiment as a zip: experiment.json plus its simulation files (re-importable).
  router.get('/experiments/:id/export', requireAdmin, async (req, res, next) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Valid numeric id is required' });

    try {
      const exp = await repo.getExperiment(id, { includeHidden: true });
      if (!exp) return res.status(404).json({ error: 'Experiment not found' });

      const hasFiles = exp.bundle_entry ? await bundleService.ensureLocal(id) : false;
      const files = hasFiles ? await bundleService.readAll(id) : {};
      files[MANIFEST_FILE] = strToU8(`${JSON.stringify(buildManifest(exp), null, 2)}\n`);
      const zip = zipSync(files, { level: 6 });

      res.set('Content-Type', 'application/zip');
      res.set('Content-Disposition', `attachment; filename="${exp.slug}.zip"`);
      res.set('Cache-Control', 'no-store');
      return res.send(Buffer.from(zip));
    } catch (err) {
      return next(err);
    }
  });

  // Simulation bundle: raw body is an .html file or a .zip containing index.html.
  router.put(
    '/experiments/:id/bundle',
    rawUpload,
    async (req, res, next) => {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Valid numeric id is required' });

      try {
        const existing = await repo.getExperiment(id, { includeHidden: true });
        if (!existing) return res.status(404).json({ error: 'Experiment not found' });

        let filename = '';
        try {
          filename = decodeURIComponent(req.get('x-filename') ?? '');
        } catch {
          filename = '';
        }
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const updated = await bundleService.upload(
          id,
          body,
          { filename, contentType: req.get('content-type') ?? '' },
          extractBearerToken(req),
        );
        return res.json(updated);
      } catch (err) {
        return handleUploadError(err, res, next);
      }
    },
  );

  router.delete('/experiments/:id/bundle', async (req, res, next) => {
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Valid numeric id is required' });

    try {
      const existing = await repo.getExperiment(id, { includeHidden: true });
      if (!existing) return res.status(404).json({ error: 'Experiment not found' });
      return res.json(await bundleService.clear(id, extractBearerToken(req)));
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
