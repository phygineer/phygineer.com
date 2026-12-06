import { createApp } from './src/app.js';
import { closePool, isDbConfigured } from './src/db.js';
import { loadLocalEnv } from './src/env.js';
import { runMigrations } from './src/migrate.js';

loadLocalEnv();

const SHUTDOWN_TIMEOUT_MS = 10_000;

/**
 * Resolve what to listen on. Hostinger assigns a numeric PORT; some proxies
 * (e.g. Passenger) pass a named pipe or socket path instead, which must be
 * used as-is and cannot be combined with a host.
 */
function resolveListenTarget(env = process.env) {
  const raw = String(env.PORT ?? '').trim() || '3000';
  const port = Number(raw);
  if (Number.isInteger(port) && port >= 0) {
    return { port, host: env.HOST || '0.0.0.0', label: `port ${port}` };
  }
  return { path: raw, label: raw };
}

const target = resolveListenTarget();
const app = createApp();

// Start the HTTP listener first, so a slow or unreachable database can never
// keep the process from accepting requests (which shows up as a 503 upstream).
const server = target.path
  ? app.listen(target.path)
  : app.listen(target.port, target.host);

server.on('listening', () => {
  console.log(`Server listening on ${target.label}${target.host ? ` (${target.host})` : ''}`);
  startMigrations();
});

server.on('error', (err) => {
  console.error(`Server failed to listen on ${target.label}:`, err.message);
  process.exit(1);
});

function startMigrations() {
  if (!isDbConfigured()) {
    console.warn('MySQL is not configured; skipping migrations (set DB_HOST, DB_USER, DB_PASSWORD, DB_NAME).');
    return;
  }
  if (process.env.AUTO_MIGRATE === 'false') {
    console.log('AUTO_MIGRATE=false; skipping startup migrations.');
    return;
  }

  // Runs in the background: the site stays up even if this fails.
  runMigrations()
    .then((applied) => {
      console.log(
        applied.length
          ? `Database migrations completed (${applied.length} applied)`
          : 'Database schema is up to date',
      );
    })
    .catch((err) => {
      console.error(`Database migration failed${err.code ? ` [${err.code}]` : ''}:`, err.message);
    });
}

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, closing server...`);

  // Don't let lingering keep-alive connections block a restart forever.
  const forceExit = setTimeout(() => {
    console.error('Shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  server.close(async () => {
    try {
      await closePool();
    } catch (err) {
      console.error('Error closing MySQL pool:', err.message);
    }
    process.exit(0);
  });
  server.closeIdleConnections?.();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Log instead of crashing on a stray rejected promise (e.g. a DB call nobody awaited).
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});
