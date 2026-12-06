import mysql from 'mysql2/promise';

let pool;

/**
 * Return true when required MySQL environment variables are set.
 */
export function isDbConfigured(env = process.env) {
  return Boolean(env.DB_HOST && env.DB_USER && env.DB_NAME);
}

/**
 * Build mysql2 pool options from environment variables.
 */
export function buildDbConfig(env = process.env) {
  return {
    host: env.DB_HOST,
    port: Number(env.DB_PORT) || 3306,
    user: env.DB_USER,
    password: env.DB_PASSWORD ?? '',
    database: env.DB_NAME,
    // Fail fast instead of hanging when the host is wrong or unreachable.
    connectTimeout: Number(env.DB_CONNECT_TIMEOUT_MS) || 10_000,
    waitForConnections: true,
    connectionLimit: 10,
    enableKeepAlive: true,
    ...(env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

/**
 * Lazily create and return the shared MySQL connection pool.
 */
export function getPool(env = process.env) {
  if (!isDbConfigured(env)) {
    throw new Error('MySQL is not configured (set DB_HOST, DB_USER, DB_PASSWORD, DB_NAME)');
  }

  if (!pool) {
    pool = mysql.createPool(buildDbConfig(env));
  }

  return pool;
}

/**
 * Check MySQL connectivity without crashing if DB is unconfigured.
 */
export async function checkDb() {
  if (!isDbConfigured()) {
    return 'unconfigured';
  }

  try {
    await getPool().query('SELECT 1');
    return 'connected';
  } catch (err) {
    console.error('MySQL health check failed:', err.message);
    return 'error';
  }
}

/**
 * Close the shared MySQL pool if initialized.
 */
export async function closePool() {
  if (pool) {
    const activePool = pool;
    pool = undefined;
    await activePool.end();
  }
}
