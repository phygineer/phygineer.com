/**
 * Build importable experiment zips from sample-experiments/<slug>/ into sample-experiments/dist/.
 * Files in sample-experiments/_shared/ are added to every zip unless the experiment has its own copy.
 *
 *   npm run samples:pack
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { zipSync } from 'fflate';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sample-experiments');
const sharedDir = path.join(root, '_shared');
const distDir = path.join(root, 'dist');

async function readTree(dir) {
  const files = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    const abs = path.join(entry.parentPath, entry.name);
    files[path.relative(dir, abs).split(path.sep).join('/')] = new Uint8Array(await readFile(abs));
  }
  return files;
}

/**
 * Build every sample's zip in memory. Returns { slug: Uint8Array }.
 */
export async function buildSampleZips() {
  const shared = await readTree(sharedDir);
  const dirs = (await readdir(root, { withFileTypes: true }))
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && d.name !== 'dist')
    .map((d) => d.name)
    .sort();

  const zips = {};
  for (const slug of dirs) {
    const own = await readTree(path.join(root, slug));
    if (!own['experiment.json'] || !own['index.html']) {
      console.warn(`Skipping ${slug}: needs experiment.json and index.html`);
      continue;
    }
    JSON.parse(Buffer.from(own['experiment.json']).toString('utf8'));
    const files = { ...shared, ...own };
    zips[slug] = zipSync(
      Object.fromEntries(Object.entries(files).map(([n, d]) => [`${slug}/${n}`, d])),
      { level: 9 },
    );
  }
  return zips;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });
  for (const [slug, zip] of Object.entries(await buildSampleZips())) {
    await writeFile(path.join(distDir, `${slug}.zip`), zip);
    console.log(`${slug}.zip  ${(zip.length / 1024).toFixed(1)} KB`);
  }
}
