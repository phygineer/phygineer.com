/**
 * Validate the catalog in the repo (content/categories.json and builtin-sims/*\/experiment.json).
 * Runs as the build step, so a broken file stops a deploy instead of the live site.
 *
 *   npm run build
 */
import { createCatalogRepository, loadCatalog } from './catalog.js';

try {
  const { categories, experiments } = createCatalogRepository(loadCatalog()).stats();
  console.log(`Catalog OK: ${categories} categories, ${experiments} experiments`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
