import { getPool } from './db.js';

/**
 * Convert a label into a URL-safe lowercase slug.
 */
export function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function buildSearchPattern(q) {
  return `%${String(q).trim()}%`;
}

async function patchById(pool, table, id, allowedFields, input) {
  const assignments = [];
  const params = [];

  for (const field of allowedFields) {
    if (input[field] !== undefined) {
      assignments.push(`${field} = ?`);
      params.push(input[field]);
    }
  }

  if (assignments.length === 0) {
    return 0;
  }

  params.push(id);
  const [result] = await pool.query(
    `UPDATE ${table} SET ${assignments.join(', ')} WHERE id = ?`,
    params,
  );
  return result.affectedRows;
}

const CATEGORY_COLUMNS = `c.id, c.slug, c.name, c.title, c.description, c.icon, c.accent, c.sort_order,
                c.enabled, c.created_at, c.updated_at,
                COUNT(e.id) AS total_experiment_count,
                COALESCE(SUM(e.enabled = 1), 0) AS enabled_experiment_count`;

const EXPERIMENT_COLUMNS = `e.id, e.category_id, c.slug AS category_slug, c.name AS category_name,
                c.accent AS category_accent, c.enabled AS category_enabled, e.slug, e.name, e.title,
                e.summary, e.icon, e.status, e.difficulty, e.equation, e.sort_order, e.enabled,
                e.bundle_entry, e.bundle_updated_at, e.created_at, e.updated_at`;

/**
 * WHERE clause shared by the experiment list and bulk actions, so "all matching" means exactly
 * what the list shows. Expects experiments as e joined with categories as c.
 */
function buildExperimentFilter({
  category = '',
  q = '',
  status = '',
  difficulty = '',
  visibility = '',
  includeHidden = false,
} = {}) {
  const where = [];
  const params = [];

  if (!includeHidden || visibility === 'visible') {
    where.push('e.enabled = 1 AND c.enabled = 1');
  } else if (visibility === 'hidden') {
    where.push('(e.enabled = 0 OR c.enabled = 0)');
  }

  if (String(category).trim()) {
    if (/^\d+$/.test(String(category))) {
      where.push('e.category_id = ?');
      params.push(Number(category));
    } else {
      where.push('c.slug = ?');
      params.push(String(category).trim());
    }
  }

  if (String(q).trim()) {
    const pattern = buildSearchPattern(q);
    where.push('(e.name LIKE ? OR e.title LIKE ? OR e.summary LIKE ? OR e.equation LIKE ? OR e.slug LIKE ?)');
    params.push(pattern, pattern, pattern, pattern, pattern);
  }

  if (String(status).trim() && status !== 'all') {
    where.push('e.status = ?');
    params.push(String(status).trim());
  }

  if (String(difficulty).trim() && difficulty !== 'all') {
    where.push('e.difficulty = ?');
    params.push(String(difficulty).trim());
  }

  return { whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

function toBool(value) {
  return value === true || value === 1 || value === '1';
}

/**
 * Shape a category row. Public callers see only visible experiments in experiment_count.
 */
function mapCategory(row, includeHidden) {
  const { total_experiment_count: total, enabled_experiment_count: enabled, ...rest } = row;
  const category = { ...rest, enabled: toBool(row.enabled) };
  category.experiment_count = Number(includeHidden ? total : enabled);
  if (includeHidden) category.visible_experiment_count = Number(enabled);
  return category;
}

/**
 * Shape an experiment row. visible is false when the experiment or its category is disabled.
 */
function mapExperiment(row) {
  const enabled = toBool(row.enabled);
  const categoryEnabled = toBool(row.category_enabled);
  return { ...row, enabled, category_enabled: categoryEnabled, visible: enabled && categoryEnabled };
}

/**
 * Create a repository bound to a pool getter.
 *
 * Reads hide disabled categories and experiments (and every experiment of a disabled
 * category) unless includeHidden is true, which only admin requests should pass.
 */
export function createRepository(resolvePool = getPool) {
  const categoryFields = ['slug', 'name', 'title', 'description', 'icon', 'accent', 'sort_order', 'enabled'];
  const experimentFields = [
    'category_id',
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

  return {
    async listCategories({ q = '', includeHidden = false } = {}) {
      const pool = resolvePool();
      const where = [];
      const params = [];

      if (!includeHidden) where.push('c.enabled = 1');

      if (q.trim()) {
        const pattern = buildSearchPattern(q);
        where.push('(c.name LIKE ? OR c.title LIKE ? OR c.description LIKE ? OR c.slug LIKE ?)');
        params.push(pattern, pattern, pattern, pattern);
      }

      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const [rows] = await pool.query(
        `SELECT ${CATEGORY_COLUMNS}
         FROM categories c
         LEFT JOIN experiments e ON e.category_id = c.id
         ${whereSql}
         GROUP BY c.id
         ORDER BY c.sort_order ASC, c.id ASC`,
        params,
      );
      return rows.map((row) => mapCategory(row, includeHidden));
    },

    async getCategory(identifier, { includeHidden = false } = {}) {
      const pool = resolvePool();
      const byId = /^\d+$/.test(String(identifier));
      const [rows] = await pool.query(
        `SELECT ${CATEGORY_COLUMNS}
         FROM categories c
         LEFT JOIN experiments e ON e.category_id = c.id
         WHERE ${byId ? 'c.id = ?' : 'c.slug = ?'}${includeHidden ? '' : ' AND c.enabled = 1'}
         GROUP BY c.id
         LIMIT 1`,
        [byId ? Number(identifier) : String(identifier)],
      );
      return rows[0] ? mapCategory(rows[0], includeHidden) : null;
    },

    async createCategory(data) {
      const pool = resolvePool();
      const [result] = await pool.query(
        `INSERT INTO categories (slug, name, title, description, icon, accent, sort_order, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          data.slug,
          data.name,
          data.title,
          data.description ?? null,
          data.icon ?? 'atom',
          data.accent ?? '#22c55e',
          data.sort_order ?? 0,
          data.enabled === false ? 0 : 1,
        ],
      );
      return this.getCategory(result.insertId, { includeHidden: true });
    },

    async updateCategory(id, data) {
      const pool = resolvePool();
      const existing = await this.getCategory(id, { includeHidden: true });
      if (!existing) return null;

      await patchById(pool, 'categories', existing.id, categoryFields, normalizeEnabled(data));
      return this.getCategory(existing.id, { includeHidden: true });
    },

    async deleteCategory(id) {
      const pool = resolvePool();
      const [result] = await pool.query('DELETE FROM categories WHERE id = ?', [Number(id)]);
      return result.affectedRows > 0;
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
      const pool = resolvePool();
      const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
      const safeLimit = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 6));
      const offset = (safePage - 1) * safeLimit;

      const { whereSql, params } = buildExperimentFilter({
        category,
        q,
        status,
        difficulty,
        visibility,
        includeHidden,
      });
      const baseFrom = `FROM experiments e INNER JOIN categories c ON c.id = e.category_id ${whereSql}`;

      const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${baseFrom}`, params);
      const total = Number(countRows[0]?.total ?? 0);

      const [items] = await pool.query(
        `SELECT ${EXPERIMENT_COLUMNS}
         ${baseFrom}
         ORDER BY e.sort_order ASC, e.id ASC
         LIMIT ? OFFSET ?`,
        [...params, safeLimit, offset],
      );

      return {
        items: items.map(mapExperiment),
        pagination: {
          page: safePage,
          limit: safeLimit,
          total,
          totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        },
      };
    },

    async getExperiment(identifier, { includeHidden = false } = {}) {
      const pool = resolvePool();
      const byId = /^\d+$/.test(String(identifier));
      const [rows] = await pool.query(
        `SELECT ${EXPERIMENT_COLUMNS}
         FROM experiments e
         INNER JOIN categories c ON c.id = e.category_id
         WHERE ${byId ? 'e.id = ?' : 'e.slug = ?'}${includeHidden ? '' : ' AND e.enabled = 1 AND c.enabled = 1'}
         LIMIT 1`,
        [byId ? Number(identifier) : String(identifier)],
      );
      return rows[0] ? mapExperiment(rows[0]) : null;
    },

    async createExperiment(data) {
      const pool = resolvePool();
      const [result] = await pool.query(
        `INSERT INTO experiments
          (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          Number(data.category_id),
          data.slug,
          data.name,
          data.title,
          data.summary ?? null,
          data.icon ?? 'flask',
          data.status ?? 'active',
          data.difficulty ?? 'intermediate',
          data.equation ?? null,
          data.sort_order ?? 0,
          data.enabled === false ? 0 : 1,
        ],
      );
      return this.getExperiment(result.insertId, { includeHidden: true });
    },

    async updateExperiment(id, data) {
      const pool = resolvePool();
      const existing = await this.getExperiment(id, { includeHidden: true });
      if (!existing) return null;

      await patchById(pool, 'experiments', existing.id, experimentFields, normalizeEnabled(data));
      return this.getExperiment(existing.id, { includeHidden: true });
    },

    /**
     * Record (or clear, with entry = null) the uploaded simulation bundle's entry file and where
     * its backup lives in PocketBase ({ record, file }, or null when there is none).
     */
    async setExperimentBundle(id, entry, backup = null) {
      const pool = resolvePool();
      const [result] = await pool.query(
        `UPDATE experiments
         SET bundle_entry = ?, bundle_updated_at = ?, bundle_backup_record = ?, bundle_backup_file = ?
         WHERE id = ?`,
        [entry, entry ? new Date() : null, backup?.record ?? null, backup?.file ?? null, Number(id)],
      );
      if (result.affectedRows === 0) return null;
      return this.getExperiment(id, { includeHidden: true });
    },

    /**
     * The PocketBase backup reference for an experiment's bundle. Kept out of the public API:
     * the record id is what keeps a stored zip unfindable.
     */
    async getBundleBackup(id) {
      const pool = resolvePool();
      const [rows] = await pool.query(
        'SELECT bundle_backup_record AS record, bundle_backup_file AS file FROM experiments WHERE id = ?',
        [Number(id)],
      );
      return rows[0]?.record ? { record: rows[0].record, file: rows[0].file } : null;
    },

    async listExperimentNamesByCategory(categoryId) {
      const pool = resolvePool();
      const [rows] = await pool.query('SELECT name FROM experiments WHERE category_id = ?', [
        Number(categoryId),
      ]);
      return rows.map((row) => row.name);
    },

    async listExperimentIdsByCategory(categoryId) {
      const pool = resolvePool();
      const [rows] = await pool.query('SELECT id FROM experiments WHERE category_id = ?', [
        Number(categoryId),
      ]);
      return rows.map((row) => row.id);
    },

    /** Ids of every experiment matching the list filters (admin view: includes hidden). */
    async listExperimentIdsMatching(filters = {}) {
      const pool = resolvePool();
      const { whereSql, params } = buildExperimentFilter({ ...filters, includeHidden: true });
      const [rows] = await pool.query(
        `SELECT e.id FROM experiments e INNER JOIN categories c ON c.id = e.category_id ${whereSql}`,
        params,
      );
      return rows.map((row) => row.id);
    },

    async setExperimentsEnabled(ids, enabled) {
      if (ids.length === 0) return 0;
      const pool = resolvePool();
      const [result] = await pool.query('UPDATE experiments SET enabled = ? WHERE id IN (?)', [
        enabled ? 1 : 0,
        ids.map(Number),
      ]);
      return result.affectedRows;
    },

    async deleteExperiments(ids) {
      if (ids.length === 0) return 0;
      const pool = resolvePool();
      const [result] = await pool.query('DELETE FROM experiments WHERE id IN (?)', [ids.map(Number)]);
      return result.affectedRows;
    },

    async deleteExperiment(id) {
      const pool = resolvePool();
      const [result] = await pool.query('DELETE FROM experiments WHERE id = ?', [Number(id)]);
      return result.affectedRows > 0;
    },
  };
}

function normalizeEnabled(data) {
  if (data.enabled === undefined) return data;
  return { ...data, enabled: data.enabled ? 1 : 0 };
}
