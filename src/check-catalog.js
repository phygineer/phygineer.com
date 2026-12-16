/**
 * Validate the catalog in the repo (content/categories.json and builtin-sims/*\/experiment.json).
 * Runs as the build step, so a broken file stops a deploy instead of the live site.
 *
 *   npm run build
 */
import { loadCatalog } from './catalog.js';

try {
  const { categories, experiments } = loadCatalog();
  console.log(`Catalog OK: ${categories.length} categories, ${experiments.length} experiments`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
