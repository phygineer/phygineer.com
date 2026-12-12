import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'builtin-sims');
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

/**
 * Simulations that ship with the site in builtin-sims/<slug>/index.html.
 * They are served exactly like uploaded bundles (same sandbox headers), and an upload for the
 * same experiment takes precedence, so a built-in simulation can be overridden without a deploy.
 */
export function createBuiltinSims({ rootDir = defaultRoot } = {}) {
  const root = path.resolve(rootDir);

  function has(slug) {
    if (!SLUG.test(String(slug))) return false;
    const entry = path.join(root, slug, 'index.html');
    return existsSync(entry) && statSync(entry).isFile();
  }

  /** Absolute path of a file inside the slug's folder, or null if it escapes or does not exist. */
  function resolve(slug, relPath) {
    if (!has(slug)) return null;
    const dir = path.join(root, slug);
    const file = path.resolve(dir, relPath);
    if (file !== dir && !file.startsWith(dir + path.sep)) return null;
    if (!existsSync(file) || !statSync(file).isFile()) return null;
    return file;
  }

  return { has, resolve };
}
