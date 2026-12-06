import { createApp } from './src/app.js';
import { closePool, isDbConfigured } from './src/db.js';
import { loadLocalEnv } from './src/env.js';
import { runMigrations } from './src/migrate.js';

loadLocalEnv();

if (isDbConfigured() && process.env.AUTO_MIGRATE !== 'false') {
  try {
    await runMigrations();
  } catch (err) {
    console.error('Startup migration skipped:', err.message);
  }
}

const PORT = process.env.PORT || 3000;
const app = createApp();

const server = app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, closing server...`);
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
