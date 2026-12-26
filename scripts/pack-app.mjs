/* Make an app package from a folder: node scripts/pack-app.mjs <folder> <out.zip>. Checks it first. */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePackageArchive } from '../public/os/packages.js';
import { zipFiles } from '../src/pack-extension.js';

export async function packApp(folder) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => [path.relative(folder, file).split(path.sep).join('/'), readFileSync(file)])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const zip = zipFiles(files);
  const { manifest } = await parsePackageArchive(new Uint8Array(zip));
  return { zip, manifest };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, out] = process.argv.slice(2);
  if (!folder || !out) {
    console.error('Usage: node scripts/pack-app.mjs <folder> <out.zip>');
    process.exit(2);
  }
  try {
    const { zip, manifest } = await packApp(folder);
    writeFileSync(out, zip);
    console.log(`${manifest.title} ${manifest.version}: ${out} (${zip.length} bytes)`);
  } catch (err) {
    console.error(['This package is not valid:', ...(err.problems ?? [err.message])].join('\n  '));
    process.exit(1);
  }
}
