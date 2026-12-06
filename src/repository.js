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

/**
 * Create a repository bound to a pool getter.
 */
export function createRepository(resolvePool = getPool) {
  const categoryFields = ['slug', 'name', 'title', 'description', 'icon', 'accent', 'sort_order'];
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
  ];

  return {
    async listCategories({ q = '' } = {}) {
      const pool = resolvePool();
      const where = [];
      const params = [];

      if (q.trim()) {
        const pattern = buildSearchPattern(q);
        where.push('(c.name LIKE ? OR c.title LIKE ? OR c.description LIKE ? OR c.slug LIKE ?)');
        params.push(pattern, pattern, pattern, pattern);
      }

      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const [rows] = await pool.query(
        `SELECT c.id, c.slug, c.name, c.title, c.description, c.icon, c.accent, c.sort_order,
                c.created_at, c.updated_at, COUNT(e.id) AS experiment_count
         FROM categories c
         LEFT JOIN experiments e ON e.category_id = c.id
         ${whereSql}
         GROUP BY c.id
         ORDER BY c.sort_order ASC, c.id ASC`,
        params,
      );
      return rows.map((row) => ({ ...row, experiment_count: Number(row.experiment_count) }));
    },

    async getCategory(identifier) {
      const pool = resolvePool();
      const byId = /^\d+$/.test(String(identifier));
      const [rows] = await pool.query(
        `SELECT c.id, c.slug, c.name, c.title, c.description, c.icon, c.accent, c.sort_order,
                c.created_at, c.updated_at, COUNT(e.id) AS experiment_count
         FROM categories c
         LEFT JOIN experiments e ON e.category_id = c.id
         WHERE ${byId ? 'c.id = ?' : 'c.slug = ?'}
         GROUP BY c.id
         LIMIT 1`,
        [byId ? Number(identifier) : String(identifier)],
      );
      if (!rows[0]) return null;
      return { ...rows[0], experiment_count: Number(rows[0].experiment_count) };
    },

    async createCategory(data) {
      const pool = resolvePool();
      const [result] = await pool.query(
        `INSERT INTO categories (slug, name, title, description, icon, accent, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          data.slug,
          data.name,
          data.title,
          data.description ?? null,
          data.icon ?? 'atom',
          data.accent ?? '#22c55e',
          data.sort_order ?? 0,
        ],
      );
      return this.getCategory(result.insertId);
    },

    async updateCategory(id, data) {
      const pool = resolvePool();
      const existing = await this.getCategory(id);
      if (!existing) return null;

      await patchById(pool, 'categories', existing.id, categoryFields, data);
      return this.getCategory(existing.id);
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
      page = 1,
      limit = 6,
    } = {}) {
      const pool = resolvePool();
      const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
      const safeLimit = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 6));
      const offset = (safePage - 1) * safeLimit;

      const where = [];
      const params = [];

      if (String(category).trim()) {
        if (/^\d+$/.test(String(category))) {
          where.push('e.category_id = ?');
          params.push(Number(category));
        } else {
          where.push('c.slug = ?');
          params.push(String(category).trim());
        }
      }

      if (q.trim()) {
        const pattern = buildSearchPattern(q);
        where.push(
          '(e.name LIKE ? OR e.title LIKE ? OR e.summary LIKE ? OR e.equation LIKE ? OR e.slug LIKE ?)',
        );
        params.push(pattern, pattern, pattern, pattern, pattern);
      }

      if (status.trim() && status !== 'all') {
        where.push('e.status = ?');
        params.push(status.trim());
      }

      if (difficulty.trim() && difficulty !== 'all') {
        where.push('e.difficulty = ?');
        params.push(difficulty.trim());
      }

      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const baseFrom = `FROM experiments e INNER JOIN categories c ON c.id = e.category_id ${whereSql}`;

      const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${baseFrom}`, params);
      const total = Number(countRows[0]?.total ?? 0);

      const [items] = await pool.query(
        `SELECT e.id, e.category_id, c.slug AS category_slug, c.name AS category_name,
                c.accent AS category_accent, e.slug, e.name, e.title, e.summary,
                e.icon, e.status, e.difficulty, e.equation, e.sort_order,
                e.created_at, e.updated_at
         ${baseFrom}
         ORDER BY e.sort_order ASC, e.id ASC
         LIMIT ? OFFSET ?`,
        [...params, safeLimit, offset],
      );

      return {
        items,
        pagination: {
          page: safePage,
          limit: safeLimit,
          total,
          totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        },
      };
    },

    async getExperiment(identifier) {
      const pool = resolvePool();
      const byId = /^\d+$/.test(String(identifier));
      const [rows] = await pool.query(
        `SELECT e.id, e.category_id, c.slug AS category_slug, c.name AS category_name,
                c.accent AS category_accent, e.slug, e.name, e.title, e.summary,
                e.icon, e.status, e.difficulty, e.equation, e.sort_order,
                e.created_at, e.updated_at
         FROM experiments e
         INNER JOIN categories c ON c.id = e.category_id
         WHERE ${byId ? 'e.id = ?' : 'e.slug = ?'}
         LIMIT 1`,
        [byId ? Number(identifier) : String(identifier)],
      );
      return rows[0] ?? null;
    },

    async createExperiment(data) {
      const pool = resolvePool();
      const [result] = await pool.query(
        `INSERT INTO experiments
          (category_id, slug, name, title, summary, icon, status, difficulty, equation, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ],
      );
      return this.getExperiment(result.insertId);
    },

    async updateExperiment(id, data) {
      const pool = resolvePool();
      const existing = await this.getExperiment(id);
      if (!existing) return null;

      await patchById(pool, 'experiments', existing.id, experimentFields, data);
      return this.getExperiment(existing.id);
    },

    async deleteExperiment(id) {
      const pool = resolvePool();
      const [result] = await pool.query('DELETE FROM experiments WHERE id = ?', [Number(id)]);
      return result.affectedRows > 0;
    },
  };
}
