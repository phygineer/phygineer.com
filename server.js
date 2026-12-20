import { createApp } from './src/app.js';
import { loadLocalEnv } from './src/env.js';
import { resolveOAuthSecret } from './src/os-oauth.js';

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
const { secret: oauthSecret, source: oauthSecretSource } = resolveOAuthSecret();
console.log(`Agent sign-in secret: ${oauthSecretSource === 'env' ? 'OAUTH_SECRET' : oauthSecretSource === 'file' ? '~/.phygineer/oauth-secret' : 'temporary (this run only)'}`);
const app = createApp({ oauthSecret });

const server = target.path
  ? app.listen(target.path)
  : app.listen(target.port, target.host);

server.on('listening', () => {
  console.log(`Server listening on ${target.label}${target.host ? ` (${target.host})` : ''}`);
});

server.on('error', (err) => {
  console.error(`Server failed to listen on ${target.label}:`, err.message);
  process.exit(1);
});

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

  server.close(() => process.exit(0));
  server.closeIdleConnections?.();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Log instead of crashing on a stray rejected promise.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});
