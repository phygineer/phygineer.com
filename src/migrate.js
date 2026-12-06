import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
import { buildDbConfig, isDbConfigured } from './db.js';
import { loadLocalEnv } from './env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const defaultMigrationsDir = path.join(__dirname, '..', 'migrations');

/**
 * List sorted .sql migration filenames inside a directory.
 */
export async function listMigrationFiles(migrationsDir = defaultMigrationsDir) {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Apply pending .sql migrations using an explicit or configured MySQL connection.
 */
export async function runMigrations({
  connection,
  migrationsDir = defaultMigrationsDir,
  logger = console,
} = {}) {
  const ownsConnection = !connection;
  const conn =
    connection ??
    (await mysql.createConnection({
      ...buildDbConfig(),
      multipleStatements: true,
    }));

  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename VARCHAR(255) NOT NULL PRIMARY KEY,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const [appliedRows] = await conn.query('SELECT filename FROM schema_migrations');
    const applied = new Set(appliedRows.map((row) => row.filename));
    const files = await listMigrationFiles(migrationsDir);
    const executed = [];

    for (const filename of files) {
      if (applied.has(filename)) continue;

      const sql = await readFile(path.join(migrationsDir, filename), 'utf8');
      await conn.beginTransaction();
      try {
        if (sql.trim()) {
          await conn.query(sql);
        }
        await conn.query('INSERT INTO schema_migrations (filename) VALUES (?)', [filename]);
        await conn.commit();
        executed.push(filename);
        logger.log(`Applied migration: ${filename}`);
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      }
    }

    return executed;
  } finally {
    if (ownsConnection) {
      await conn.end();
    }
  }
}

async function main() {
  loadLocalEnv();
  const skipIfUnconfigured = process.argv.includes('--if-configured');

  if (!isDbConfigured()) {
    if (skipIfUnconfigured) {
      console.log('Skipping migrations: MySQL environment variables are not configured.');
      return;
    }
    throw new Error('MySQL is not configured (set DB_HOST, DB_USER, DB_PASSWORD, DB_NAME)');
  }

  const applied = await runMigrations();
  if (applied.length === 0) {
    console.log('Database schema is up to date.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Migration failed:', err.message);
    process.exit(1);
  });
}
