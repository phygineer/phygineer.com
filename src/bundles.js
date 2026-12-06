import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync, zipSync } from 'fflate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const defaultBundlesDir = path.join(__dirname, '..', 'experiments');

/** Largest upload (.html or .zip) per experiment. */
export const BUNDLE_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 2000;
const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;

/** File inside an experiment zip that describes the experiment (name, title, category, …). */
export const MANIFEST_FILE = 'experiment.json';
export const MANIFEST_FORMAT = 'phygineer-experiment@1';

/**
 * An upload problem the admin can fix (bad file type, unsafe zip, missing index.html).
 */
export class BundleError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function isZip(buffer) {
  return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}

function isHtmlUpload(filename, contentType) {
  return /\.html?$/i.test(filename) || /^text\/html\b/i.test(contentType);
}

/**
 * Normalize a zip entry name into a safe relative POSIX path, or null to skip it.
 * Throws on entries that try to escape the bundle directory.
 */
function safeEntryPath(name) {
  if (name.endsWith('/')) return null;
  if (name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(name)) return null;
  if (name.includes('\\') || name.includes('\0') || name.startsWith('/') || /^[a-zA-Z]:/.test(name)) {
    throw new BundleError(`Unsafe path in zip: ${name}`);
  }
  const segments = name.split('/');
  if (segments.some((s) => s === '..' || s === '.' || s === '')) {
    throw new BundleError(`Unsafe path in zip: ${name}`);
  }
  return segments.join('/');
}

export function isZipBuffer(buffer) {
  return isZip(buffer);
}

/**
 * Unpack a zip buffer into { files, entry, manifest }. files maps relative paths to bytes,
 * entry is the HTML file to open, manifest is the parsed experiment.json (or null).
 * A single wrapping folder (from zipping a folder) is stripped. experiment.json is not kept in files.
 * With requireEntry false, a zip without any HTML (metadata only) is accepted and entry is null.
 */
export function unpackZip(buffer, { requireEntry = true } = {}) {
  let count = 0;
  let unpacked = 0;
  let raw;
  try {
    raw = unzipSync(buffer, {
      filter(info) {
        if (info.name.endsWith('/')) return false;
        count += 1;
        unpacked += info.originalSize;
        if (count > MAX_FILES) throw new BundleError(`Zip has more than ${MAX_FILES} files`);
        if (unpacked > MAX_UNPACKED_BYTES) throw new BundleError('Zip unpacks to more than 100 MB');
        return true;
      },
    });
  } catch (err) {
    if (err instanceof BundleError) throw err;
    throw new BundleError('Could not read zip file');
  }

  let files = {};
  for (const [name, data] of Object.entries(raw)) {
    const rel = safeEntryPath(name);
    if (rel) files[rel] = data;
  }

  const allNames = Object.keys(files);
  if (allNames.length === 0) throw new BundleError('Zip is empty');

  const roots = new Set(allNames.map((n) => n.split('/')[0]));
  if (roots.size === 1 && allNames.every((n) => n.includes('/'))) {
    const prefix = `${[...roots][0]}/`;
    files = Object.fromEntries(Object.entries(files).map(([n, d]) => [n.slice(prefix.length), d]));
  }

  let manifest = null;
  if (files[MANIFEST_FILE]) {
    try {
      manifest = JSON.parse(strFromU8(files[MANIFEST_FILE]));
    } catch {
      throw new BundleError(`${MANIFEST_FILE} is not valid JSON`);
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new BundleError(`${MANIFEST_FILE} must be a JSON object`);
    }
    delete files[MANIFEST_FILE];
  }

  const names = Object.keys(files);
  const topLevelHtml = names.filter((n) => !n.includes('/') && /\.html?$/i.test(n));
  let entry = null;
  if (typeof manifest?.entry === 'string' && files[manifest.entry]) {
    entry = manifest.entry;
  } else {
    entry = names.find((n) => n.toLowerCase() === 'index.html') ?? null;
    if (!entry && topLevelHtml.length === 1) [entry] = topLevelHtml;
  }

  if (!entry && (requireEntry || names.length > 0)) {
    throw new BundleError('Zip must contain an index.html at its top level');
  }

  return { files, entry, manifest };
}

/**
 * Store experiment simulation bundles on disk, one directory per experiment id.
 * Set EXPERIMENTS_DIR to keep uploads outside the app directory (e.g. so redeploys keep them).
 */
export function createBundleStore({ rootDir = process.env.EXPERIMENTS_DIR || defaultBundlesDir } = {}) {
  const root = path.resolve(rootDir);
  const dirFor = (id) => path.join(root, String(Number(id)));

  async function writeAtomically(id, files) {
    const tmpDir = path.join(root, `.tmp-${Number(id)}-${randomBytes(6).toString('hex')}`);
    const finalDir = dirFor(id);
    const oldDir = `${tmpDir}-old`;

    try {
      for (const [rel, data] of Object.entries(files)) {
        const target = path.join(tmpDir, rel);
        if (!target.startsWith(tmpDir + path.sep)) throw new BundleError(`Unsafe path: ${rel}`);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, data);
      }

      const hadPrevious = await stat(finalDir).then(() => true, () => false);
      if (hadPrevious) await rename(finalDir, oldDir);
      await rename(tmpDir, finalDir);
      if (hadPrevious) await rm(oldDir, { recursive: true, force: true });
    } catch (err) {
      await rm(tmpDir, { recursive: true, force: true });
      throw err;
    }
  }

  return {
    root,

    /**
     * Check an uploaded .html file or .zip without writing it. Returns { files, entry, zip },
     * where zip is the archive to keep as the backup copy (the upload itself, or a zip of the .html).
     */
    prepare(buffer, { filename = '', contentType = '' } = {}) {
      if (!buffer?.length) throw new BundleError('Upload is empty');
      if (buffer.length > BUNDLE_UPLOAD_BYTES) throw new BundleError('Upload is larger than 20 MB', 413);

      if (isZip(buffer)) {
        const { files, entry } = unpackZip(buffer);
        return { files, entry, zip: new Uint8Array(buffer) };
      }
      if (isHtmlUpload(filename, contentType)) {
        const files = { 'index.html': new Uint8Array(buffer) };
        return { files, entry: 'index.html', zip: zipSync(files) };
      }
      throw new BundleError('Upload must be an .html file or a .zip');
    },

    /**
     * Save an uploaded .html file or .zip for an experiment. Returns the entry file path.
     */
    async save(id, buffer, options = {}) {
      const { files, entry } = this.prepare(buffer, options);
      await this.writeFiles(id, files);
      return entry;
    },

    /** Whether the experiment's files are on disk. */
    async has(id) {
      return stat(dirFor(id)).then((info) => info.isDirectory(), () => false);
    },

    /**
     * Replace an experiment's bundle with already-unpacked files.
     */
    async writeFiles(id, files) {
      await mkdir(root, { recursive: true });
      await writeAtomically(id, files);
    },

    /**
     * Read every file of an experiment's bundle as { relativePath: Uint8Array } (empty if none).
     */
    async readAll(id) {
      const base = dirFor(id);
      const entries = await readdir(base, { recursive: true, withFileTypes: true }).catch((err) => {
        if (err.code === 'ENOENT') return [];
        throw err;
      });
      const files = {};
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const abs = path.join(entry.parentPath ?? entry.path, entry.name);
        const rel = path.relative(base, abs).split(path.sep).join('/');
        files[rel] = new Uint8Array(await readFile(abs));
      }
      return files;
    },

    async remove(id) {
      await rm(dirFor(id), { recursive: true, force: true });
    },

    /**
     * Resolve a requested file inside an experiment's bundle, or null if it escapes or is a dotfile.
     */
    resolve(id, relPath) {
      const base = dirFor(id);
      const target = path.resolve(base, relPath);
      if (!target.startsWith(base + path.sep)) return null;
      if (path.relative(base, target).split(path.sep).some((s) => s.startsWith('.'))) return null;
      return target;
    },
  };
}
