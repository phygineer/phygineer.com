import { existsSync } from 'node:fs';

/**
 * Load .env from the project root if present without overwriting existing vars.
 */
export function loadLocalEnv(envUrl = new URL('../.env', import.meta.url)) {
  if (typeof process.loadEnvFile === 'function' && existsSync(envUrl)) {
    process.loadEnvFile(envUrl);
  }
}
