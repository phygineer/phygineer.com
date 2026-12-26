/*
 * App Package Platform (phygineer-package@1) for Phygineer Web OS.
 * Provides package archive/manifest parsing, staged validation, install/update/rollback
 * registry, interrupted-install recovery, file handler and command registration, and
 * capability verification against host grants.
 * Pure module: no DOM or IndexedDB access at import time, safe to import in Node tests.
 */
import { resolveIconName } from './catalog.js';
import { DESKTOP, KV, appKvKey, isValidAppKey } from './keys.js';
import {
  USER_APP_HTML_MAX,
  USER_APP_SUMMARY_MAX,
  USER_APP_TITLE_MAX,
  buildSandboxDocument,
} from './user-apps.js';

export const PACKAGE_FORMAT = 'phygineer-package@1';
export const PACKAGE_ARCHIVE_MAX = 10 * 1024 * 1024; // 10 MiB
export const PACKAGE_EXPANDED_MAX = 25 * 1024 * 1024; // 25 MiB
export const PACKAGE_FILES_MAX = 200;
export const PACKAGE_KEY_PREFIX = 'pkg:';
export const PACKAGE_BUNDLE_PREFIX = 'pkg-bundle:';
export const PACKAGE_SNAPSHOT_PREFIX = 'pkg-data-snapshot:';
export const PACKAGE_SLUG_PREFIX = 'pkg-';
export const PACKAGE_CATEGORY = Object.freeze({
  slug: 'installed-packages',
  name: 'Installed apps',
  title: 'Installed apps',
  description: 'Packaged apps installed on this desktop. They run offline in a sandbox.',
  icon: 'package',
  accent: null,
  sortOrder: 1010,
});

const DEFAULT_ICON = 'sparkles';
const PACKAGE_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*$/;
const PACKAGE_ID_MAX = 72;
const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const COMMAND_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const PERMISSION_RE = /^[a-z][a-z0-9._:-]{0,63}$/;
const MIME_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+*-]+$/i;
const EXT_RE = /^\.?[a-z0-9]{1,16}$/i;
const DRIVE_LETTER_RE = /^[a-zA-Z]:/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const VALID_ERROR_CODES = new Set(['invalid_args', 'not_found', 'conflict', 'denied', 'too_large', 'unavailable']);

const MIME_BY_EXT = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.wasm': 'application/wasm',
});

export class PackageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PackageError';
    this.code = VALID_ERROR_CODES.has(code) ? code : 'invalid_args';
  }
}

const cleanLine = (value) =>
  typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : '';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/* -------------------------------------------------------------------------- */
/*                               IDs & Semver                                 */
/* -------------------------------------------------------------------------- */

export function isValidPackageId(id) {
  return typeof id === 'string' && id.length >= 2 && id.length <= PACKAGE_ID_MAX && PACKAGE_ID_RE.test(id);
}

export function packageStorageSlug(id) {
  if (!isValidPackageId(id)) {
    throw new PackageError('invalid_args', `Invalid package id: ${String(id)}`);
  }
  return `${PACKAGE_SLUG_PREFIX}${id.replace(/\./g, '-')}`;
}

export function parseSemver(version) {
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    throw new PackageError('invalid_args', `Invalid semantic version: ${String(version)}`);
  }
  const match = SEMVER_RE.exec(version);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
    build: match[5] ?? '',
    raw: version,
  };
}

function comparePreId(a, b) {
  const aNum = /^\d+$/.test(a);
  const bNum = /^\d+$/.test(b);
  if (aNum && bNum) return Number(a) - Number(b);
  if (aNum) return -1;
  if (bNum) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareSemver(a, b) {
  const pa = typeof a === 'string' ? parseSemver(a) : a;
  const pb = typeof b === 'string' ? parseSemver(b) : b;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    if (i >= pa.prerelease.length) return -1;
    if (i >= pb.prerelease.length) return 1;
    const cmp = comparePreId(pa.prerelease[i], pb.prerelease[i]);
    if (cmp !== 0) return cmp;
  }
  return 0;
}

/* -------------------------------------------------------------------------- */
/*                               Path Safety                                  */
/* -------------------------------------------------------------------------- */

/**
 * Validate and normalize a relative package path. Rejects traversal, absolute paths,
 * backslashes, drive letters, control characters, and empty/dot segments.
 */
export function normalizePackagePath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath) {
    throw new PackageError('invalid_args', 'Package path must be a non-empty string.');
  }
  if (CONTROL_CHAR_RE.test(rawPath) || rawPath.includes('\\')) {
    throw new PackageError('invalid_args', `Unsafe package path: ${rawPath}`);
  }
  if (rawPath.startsWith('/') || DRIVE_LETTER_RE.test(rawPath)) {
    throw new PackageError('invalid_args', `Package path must be relative: ${rawPath}`);
  }
  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new PackageError('invalid_args', `Unsafe package path segment in "${rawPath}".`);
    }
  }
  return segments.join('/');
}

function guessMime(filePath) {
  const dot = filePath.lastIndexOf('.');
  if (dot === -1) return 'application/octet-stream';
  return MIME_BY_EXT[filePath.slice(dot).toLowerCase()] ?? 'application/octet-stream';
}

/* -------------------------------------------------------------------------- */
/*                            Manifest Validation                             */
/* -------------------------------------------------------------------------- */

function normalizeFileHandlers(rawHandlers) {
  if (rawHandlers === undefined) return [];
  if (!Array.isArray(rawHandlers)) {
    throw new PackageError('invalid_args', 'manifest.fileHandlers must be an array.');
  }
  return rawHandlers.map((handler, i) => {
    if (!isPlainObject(handler)) {
      throw new PackageError('invalid_args', `fileHandlers[${i}] must be an object.`);
    }
    const mime = typeof handler.mime === 'string' ? handler.mime.trim().toLowerCase() : '';
    if (!MIME_RE.test(mime)) {
      throw new PackageError('invalid_args', `fileHandlers[${i}].mime is invalid.`);
    }
    if (!Array.isArray(handler.extensions) || handler.extensions.length === 0) {
      throw new PackageError('invalid_args', `fileHandlers[${i}].extensions must be a non-empty array.`);
    }
    const extensions = [];
    const seenExt = new Set();
    for (const rawExt of handler.extensions) {
      if (typeof rawExt !== 'string' || !EXT_RE.test(rawExt.trim())) {
        throw new PackageError('invalid_args', `fileHandlers[${i}] contains an invalid extension.`);
      }
      const trimmed = rawExt.trim().toLowerCase();
      const ext = trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
      if (!seenExt.has(ext)) {
        seenExt.add(ext);
        extensions.push(ext);
      }
    }
    const command = typeof handler.command === 'string' ? handler.command.trim() : '';
    if (!COMMAND_NAME_RE.test(command)) {
      throw new PackageError('invalid_args', `fileHandlers[${i}].command is invalid.`);
    }
    return { mime, extensions, command };
  });
}

function normalizeCommands(rawCommands) {
  if (rawCommands === undefined) return [];
  if (!Array.isArray(rawCommands)) {
    throw new PackageError('invalid_args', 'manifest.commands must be an array.');
  }
  const seen = new Set();
  return rawCommands.map((cmd, i) => {
    if (!isPlainObject(cmd)) {
      throw new PackageError('invalid_args', `commands[${i}] must be an object.`);
    }
    const name = typeof cmd.name === 'string' ? cmd.name.trim() : '';
    if (!COMMAND_NAME_RE.test(name)) {
      throw new PackageError('invalid_args', `commands[${i}].name is invalid.`);
    }
    if (seen.has(name)) {
      throw new PackageError('invalid_args', `Duplicate command "${name}".`);
    }
    seen.add(name);
    const description = cleanLine(cmd.description ?? '');
    if (description.length > USER_APP_SUMMARY_MAX) {
      throw new PackageError('invalid_args', `commands[${i}].description is too long.`);
    }
    const inputSchema = cmd.inputSchema === undefined ? { type: 'object', properties: {} } : cmd.inputSchema;
    if (!isPlainObject(inputSchema)) {
      throw new PackageError('invalid_args', `commands[${i}].inputSchema must be an object.`);
    }
    return { name, description, inputSchema };
  });
}

function normalizePermissions(rawPermissions) {
  if (rawPermissions === undefined) return [];
  if (!Array.isArray(rawPermissions)) {
    throw new PackageError('invalid_args', 'manifest.permissions must be an array.');
  }
  const out = [];
  const seen = new Set();
  for (let i = 0; i < rawPermissions.length; i++) {
    const perm = typeof rawPermissions[i] === 'string' ? rawPermissions[i].trim() : '';
    if (!PERMISSION_RE.test(perm)) {
      throw new PackageError('invalid_args', `permissions[${i}] is invalid.`);
    }
    if (!seen.has(perm)) {
      seen.add(perm);
      out.push(perm);
    }
  }
  return out;
}

export function validateManifest(raw) {
  if (!isPlainObject(raw)) {
    throw new PackageError('invalid_args', 'Package manifest must be a JSON object.');
  }
  if (raw.format !== PACKAGE_FORMAT) {
    throw new PackageError('invalid_args', `Unsupported package format: ${String(raw.format)}`);
  }
  if (!isValidPackageId(raw.id)) {
    throw new PackageError('invalid_args', `Invalid package id: ${String(raw.id)}`);
  }
  parseSemver(raw.version);
  const title = cleanLine(raw.title);
  if (!title) {
    throw new PackageError('invalid_args', 'Package title is required.');
  }
  if (title.length > USER_APP_TITLE_MAX) {
    throw new PackageError('invalid_args', `Package title can be at most ${USER_APP_TITLE_MAX} characters.`);
  }
  const summary = cleanLine(raw.summary ?? '');
  if (summary.length > USER_APP_SUMMARY_MAX) {
    throw new PackageError('invalid_args', `Package summary can be at most ${USER_APP_SUMMARY_MAX} characters.`);
  }
  const entry = normalizePackagePath(raw.entry);
  if (entry === 'manifest.json') {
    throw new PackageError('invalid_args', 'Package entry cannot be manifest.json.');
  }
  if (!/\.(html|htm)$/i.test(entry)) {
    throw new PackageError('invalid_args', 'Package entry must be an HTML file.');
  }

  const rawAssets = raw.assets === undefined ? [] : raw.assets;
  if (!Array.isArray(rawAssets)) {
    throw new PackageError('invalid_args', 'manifest.assets must be an array.');
  }
  const assets = [];
  const seenAssets = new Set();
  for (const item of rawAssets) {
    const normalized = normalizePackagePath(item);
    if (normalized === 'manifest.json' || normalized === entry) {
      throw new PackageError('invalid_args', `Asset path "${normalized}" conflicts with manifest or entry.`);
    }
    if (seenAssets.has(normalized)) {
      throw new PackageError('invalid_args', `Duplicate asset path "${normalized}".`);
    }
    seenAssets.add(normalized);
    assets.push(normalized);
  }

  let dataVersion = 1;
  if (raw.dataVersion !== undefined) {
    if (!Number.isInteger(raw.dataVersion) || raw.dataVersion < 1) {
      throw new PackageError('invalid_args', 'manifest.dataVersion must be a positive integer.');
    }
    dataVersion = raw.dataVersion;
  }

  return {
    format: PACKAGE_FORMAT,
    id: raw.id,
    version: raw.version,
    title,
    summary,
    icon: resolveIconName(raw.icon, DEFAULT_ICON),
    entry,
    assets,
    fileHandlers: normalizeFileHandlers(raw.fileHandlers),
    commands: normalizeCommands(raw.commands),
    permissions: normalizePermissions(raw.permissions),
    dataVersion,
  };
}

/* -------------------------------------------------------------------------- */
/*                         Bounded ZIP Archive Reader                         */
/* -------------------------------------------------------------------------- */

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
const UTF8_ENCODER = new TextEncoder();

function findEocd(view) {
  const minOffset = Math.max(0, view.byteLength - 65557);
  for (let i = view.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) return i;
  }
  return -1;
}

async function inflateRawBounded(compressed, maxRemaining, entryName) {
  if (typeof DecompressionStream !== 'function') {
    throw new PackageError('unavailable', 'ZIP decompression is unavailable in this environment.');
  }
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxRemaining) {
        await reader.cancel();
        throw new PackageError('too_large', `Expanded package exceeds ${PACKAGE_EXPANDED_MAX} bytes (at "${entryName}").`);
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof PackageError) throw err;
    throw new PackageError('invalid_args', `Corrupt compressed entry "${entryName}".`);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function unzipWithBuiltIn(bytes, { maxFiles, maxExpandedBytes }) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocd(view);
  if (eocdOffset === -1) {
    throw new PackageError('invalid_args', 'Package is not a valid ZIP archive.');
  }
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > eocdOffset) {
    throw new PackageError('invalid_args', 'Corrupt ZIP central directory.');
  }
  if (totalEntries > maxFiles) {
    throw new PackageError('too_large', `Package contains ${totalEntries} entries (max ${maxFiles}).`);
  }

  const entries = new Map();
  let cursor = cdOffset;
  let totalExpanded = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > cdOffset + cdSize || view.getUint32(cursor, true) !== CD_SIG) {
      throw new PackageError('invalid_args', 'Corrupt ZIP central directory entry.');
    }
    const versionMadeBy = view.getUint16(cursor + 4, true);
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const externalAttr = view.getUint32(cursor + 38, true);
    const localOffset = view.getUint32(cursor + 42, true);

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    let rawName;
    try {
      rawName = UTF8_DECODER.decode(nameBytes);
    } catch {
      throw new PackageError('invalid_args', 'Package contains non-UTF-8 filename.');
    }

    // Ignore explicit directory entries, but reject symlinks.
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if ((versionMadeBy >> 8) === 3 && unixMode === 0o120000) {
      throw new PackageError('invalid_args', `Symlinks are not allowed in packages: "${rawName}".`);
    }
    if (rawName.endsWith('/')) continue;
    if (flags & 0x01) {
      throw new PackageError('invalid_args', `Encrypted entries are not supported: "${rawName}".`);
    }

    const normalized = normalizePackagePath(rawName);
    if (entries.has(normalized)) {
      throw new PackageError('invalid_args', `Duplicate file in package: "${normalized}".`);
    }
    if (entries.size >= maxFiles) {
      throw new PackageError('too_large', `Package exceeds ${maxFiles} files.`);
    }
    if (totalExpanded + uncompSize > maxExpandedBytes) {
      throw new PackageError('too_large', `Expanded package exceeds ${maxExpandedBytes} bytes.`);
    }

    if (localOffset + 30 > cdOffset || view.getUint32(localOffset, true) !== LFH_SIG) {
      throw new PackageError('invalid_args', `Corrupt ZIP local header for "${normalized}".`);
    }
    const lfhNameLen = view.getUint16(localOffset + 26, true);
    const lfhExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lfhNameLen + lfhExtraLen;
    if (dataStart + compSize > cdOffset) {
      throw new PackageError('invalid_args', `Truncated ZIP entry "${normalized}".`);
    }
    const compressed = bytes.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) {
      if (compSize !== uncompSize) {
        throw new PackageError('invalid_args', `Size mismatch in stored entry "${normalized}".`);
      }
      data = bytes.slice(dataStart, dataStart + compSize);
    } else if (method === 8) {
      data = await inflateRawBounded(compressed, maxExpandedBytes - totalExpanded, normalized);
    } else {
      throw new PackageError('invalid_args', `Unsupported ZIP compression method (${method}) for "${normalized}".`);
    }

    totalExpanded += data.byteLength;
    if (totalExpanded > maxExpandedBytes) {
      throw new PackageError('too_large', `Expanded package exceeds ${maxExpandedBytes} bytes.`);
    }
    entries.set(normalized, data);
  }

  return entries;
}

function toUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === 'string') return UTF8_ENCODER.encode(value);
  throw new PackageError('invalid_args', 'File content must be a string, Uint8Array, or ArrayBuffer.');
}

function encodeStoredFile(path, bytes) {
  const mime = guessMime(path);
  const isText = mime.startsWith('text/') || mime.includes('json') || mime.includes('javascript') || mime.includes('svg');
  if (isText) {
    try {
      return { encoding: 'utf8', data: UTF8_DECODER.decode(bytes), mime };
    } catch {
      /* Fall back to base64 if bytes are not valid UTF-8. */
    }
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return { encoding: 'base64', data: b64, mime };
}

export function decodeStoredFile(entry) {
  if (!entry || typeof entry !== 'object') {
    throw new PackageError('invalid_args', 'Invalid stored package file.');
  }
  if (entry.encoding === 'utf8') return UTF8_ENCODER.encode(entry.data);
  if (entry.encoding === 'base64') {
    if (typeof atob === 'function') {
      const bin = atob(entry.data);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(entry.data, 'base64'));
  }
  throw new PackageError('invalid_args', `Unknown file encoding: ${String(entry.encoding)}`);
}

/* -------------------------------------------------------------------------- */
/*                         Package Parsing & Validation                       */
/* -------------------------------------------------------------------------- */

/**
 * Parse and validate an unpacked map/object of relative paths -> content.
 */
export function parsePackageFiles(
  filesInput,
  { maxFiles = PACKAGE_FILES_MAX, maxExpandedBytes = PACKAGE_EXPANDED_MAX } = {},
) {
  const rawEntries = filesInput instanceof Map ? [...filesInput.entries()] : Object.entries(filesInput ?? {});
  if (rawEntries.length === 0) {
    throw new PackageError('invalid_args', 'Package contains no files.');
  }
  if (rawEntries.length > maxFiles) {
    throw new PackageError('too_large', `Package contains ${rawEntries.length} files (max ${maxFiles}).`);
  }

  const normalizedFiles = new Map();
  let totalExpanded = 0;
  for (const [rawPath, content] of rawEntries) {
    const cleanPath = normalizePackagePath(rawPath);
    if (normalizedFiles.has(cleanPath)) {
      throw new PackageError('invalid_args', `Duplicate file in package: "${cleanPath}".`);
    }
    const bytes = toUint8Array(content);
    totalExpanded += bytes.byteLength;
    if (totalExpanded > maxExpandedBytes) {
      throw new PackageError('too_large', `Expanded package exceeds ${maxExpandedBytes} bytes.`);
    }
    normalizedFiles.set(cleanPath, bytes);
  }

  const manifestBytes = normalizedFiles.get('manifest.json');
  if (!manifestBytes) {
    throw new PackageError('invalid_args', 'Package is missing manifest.json.');
  }
  let rawManifest;
  try {
    rawManifest = JSON.parse(UTF8_DECODER.decode(manifestBytes));
  } catch {
    throw new PackageError('invalid_args', 'manifest.json is not valid UTF-8 JSON.');
  }

  const manifest = validateManifest(rawManifest);

  const entryBytes = normalizedFiles.get(manifest.entry);
  if (!entryBytes) {
    throw new PackageError('invalid_args', `Package entry "${manifest.entry}" is missing.`);
  }
  let entryHtml;
  try {
    entryHtml = UTF8_DECODER.decode(entryBytes);
  } catch {
    throw new PackageError('invalid_args', `Package entry "${manifest.entry}" is not valid UTF-8.`);
  }
  if (!entryHtml.trim()) {
    throw new PackageError('invalid_args', 'Package entry HTML cannot be empty.');
  }
  if (/<i?frame/i.test(entryHtml)) {
    throw new PackageError('invalid_args', 'Packaged apps cannot contain frames (<iframe>).');
  }
  if (entryHtml.length > USER_APP_HTML_MAX) {
    throw new PackageError('too_large', `Package entry HTML exceeds ${USER_APP_HTML_MAX} bytes.`);
  }

  const allowed = new Set(['manifest.json', manifest.entry, ...manifest.assets]);
  for (const assetPath of manifest.assets) {
    if (!normalizedFiles.has(assetPath)) {
      throw new PackageError('invalid_args', `Declared asset "${assetPath}" is missing from package.`);
    }
  }
  for (const filePath of normalizedFiles.keys()) {
    if (!allowed.has(filePath)) {
      throw new PackageError('invalid_args', `Undeclared file in package: "${filePath}".`);
    }
  }

  const files = {};
  for (const [filePath, bytes] of normalizedFiles) {
    if (filePath === 'manifest.json') continue;
    files[filePath] = encodeStoredFile(filePath, bytes);
  }

  return {
    manifest,
    files,
    stats: { fileCount: normalizedFiles.size, expandedBytes: totalExpanded },
  };
}

/**
 * Parse and validate a ZIP archive (Uint8Array or ArrayBuffer) as a phygineer-package@1.
 */
export async function parsePackageArchive(
  archiveInput,
  {
    unzip = null,
    maxArchiveBytes = PACKAGE_ARCHIVE_MAX,
    maxFiles = PACKAGE_FILES_MAX,
    maxExpandedBytes = PACKAGE_EXPANDED_MAX,
  } = {},
) {
  let bytes;
  if (archiveInput instanceof Uint8Array) bytes = archiveInput;
  else if (archiveInput instanceof ArrayBuffer) bytes = new Uint8Array(archiveInput);
  else throw new PackageError('invalid_args', 'Package archive must be a Uint8Array or ArrayBuffer.');

  if (bytes.byteLength === 0) {
    throw new PackageError('invalid_args', 'Package archive is empty.');
  }
  if (bytes.byteLength > maxArchiveBytes) {
    throw new PackageError('too_large', `Package archive exceeds ${maxArchiveBytes} bytes.`);
  }

  let entries;
  if (typeof unzip === 'function') {
    let rawMap;
    try {
      rawMap = await unzip(bytes);
    } catch (err) {
      throw new PackageError('invalid_args', `Could not unzip package: ${err.message}`);
    }
    entries = new Map();
    const items = rawMap instanceof Map ? rawMap.entries() : Object.entries(rawMap ?? {});
    for (const [name, data] of items) {
      if (name.endsWith('/')) continue;
      entries.set(name, data);
    }
  } else {
    entries = await unzipWithBuiltIn(bytes, { maxFiles, maxExpandedBytes });
  }

  return parsePackageFiles(entries, { maxFiles, maxExpandedBytes });
}

/* -------------------------------------------------------------------------- */
/*                       Sandbox Rendering for Packages                       */
/* -------------------------------------------------------------------------- */

function inlinePackageAssets(entryHtml, files) {
  let html = String(entryHtml);
  html = html.replace(
    /<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (full, before, src, after) => {
      if (src.startsWith('/kit/')) return full;
      try {
        const assetPath = normalizePackagePath(src.replace(/^\.\//, ''));
        const file = files[assetPath];
        if (!file) return full;
        const code = UTF8_DECODER.decode(decodeStoredFile(file));
        const safeCode = code.replace(/<(?=\/script|!--)/gi, '\\x3c');
        return `<script${before}${after}>${safeCode}</script>`;
      } catch {
        return full;
      }
    },
  );
  html = html.replace(
    /<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi,
    (full, before, href) => {
      if (href.startsWith('/kit/') || !/stylesheet/i.test(before + full)) return full;
      try {
        const assetPath = normalizePackagePath(href.replace(/^\.\//, ''));
        const file = files[assetPath];
        if (!file) return full;
        const css = UTF8_DECODER.decode(decodeStoredFile(file));
        const safeCss = css.replace(/<(?=\/style)/gi, '\\3c ');
        return `<style>${safeCss}</style>`;
      } catch {
        return full;
      }
    },
  );
  return html;
}

/**
 * Build the double-sandboxed opaque-origin document for an installed package.
 * Preserves USER_APP_SANDBOX and USER_APP_CSP from user-apps.js.
 */
export function buildPackageSandboxDocument(bundle, kit) {
  if (!bundle || !bundle.manifest || !bundle.files) {
    throw new PackageError('invalid_args', 'Invalid package bundle.');
  }
  const entry = bundle.files[bundle.manifest.entry];
  if (!entry) {
    throw new PackageError('not_found', `Missing entry file "${bundle.manifest.entry}".`);
  }
  const entryHtml = UTF8_DECODER.decode(decodeStoredFile(entry));
  const inlined = inlinePackageAssets(entryHtml, bundle.files);
  return buildSandboxDocument(inlined, kit);
}

/* -------------------------------------------------------------------------- */
/*                      Capability & Grant Verification                       */
/* -------------------------------------------------------------------------- */

function isPathWithinRoot(targetPath, rootPath) {
  const cleanTarget = String(targetPath || '').replace(/\/+$/, '') || '/';
  const cleanRoot = String(rootPath || '').replace(/\/+$/, '') || '/';
  if (cleanRoot === '/') return cleanTarget.startsWith('/');
  return cleanTarget === cleanRoot || cleanTarget.startsWith(`${cleanRoot}/`);
}

function requiredAccessForPermission(permission) {
  if (permission.endsWith('.write') || permission === 'write' || permission === 'full') return 'write';
  return 'read';
}

function grantSatisfiesAccess(grantAccess, requiredAccess) {
  if (grantAccess === 'full' || grantAccess === 'write') return true;
  return grantAccess === 'read' && requiredAccess === 'read';
}

/**
 * Verify that requested capabilities are backed by active, non-expired host grants
 * and explicit user approval. Manifest permissions alone grant nothing.
 */
export function verifyCapabilities({
  packageId,
  manifestPermissions = [],
  approvedPermissions = [],
  grants = [],
  requiredPermissions = manifestPermissions,
  paths = [],
  now = () => Date.now(),
} = {}) {
  const requested = Array.isArray(requiredPermissions) ? requiredPermissions : [];
  if (requested.length === 0) {
    return { allowed: true, missing: [], expired: [] };
  }

  const approvedSet = new Set(approvedPermissions);
  const currentMs = typeof now === 'function' ? now() : now;
  const activeGrants = [];
  const expiredGrants = [];

  for (const grant of Array.isArray(grants) ? grants : []) {
    if (!grant || typeof grant !== 'object') continue;
    if (grant.callerId && packageId && grant.callerId !== packageId) continue;
    if (grant.expiresAt !== undefined && grant.expiresAt !== null) {
      const expMs = typeof grant.expiresAt === 'number' ? grant.expiresAt : Date.parse(grant.expiresAt);
      if (!Number.isFinite(expMs) || expMs <= currentMs) {
        expiredGrants.push(grant);
        continue;
      }
    }
    activeGrants.push(grant);
  }

  const missing = [];
  for (const perm of requested) {
    if (!approvedSet.has(perm)) {
      missing.push(perm);
      continue;
    }
    const neededAccess = requiredAccessForPermission(perm);
    const matchingGrant = activeGrants.find((g) => {
      if (!grantSatisfiesAccess(g.access, neededAccess)) return false;
      if (paths.length === 0) return true;
      return paths.every((p) => isPathWithinRoot(p, g.root));
    });
    if (!matchingGrant) {
      missing.push(perm);
    }
  }

  if (missing.length > 0) {
    return {
      allowed: false,
      code: 'denied',
      missing,
      expiredCount: expiredGrants.length,
    };
  }
  return { allowed: true, missing: [], expiredCount: expiredGrants.length };
}

/* -------------------------------------------------------------------------- */
/*                            Package Registry                                */
/* -------------------------------------------------------------------------- */

function toCatalogPackage(record) {
  const manifest = record.activeManifest;
  return {
    slug: record.storageSlug,
    packageId: record.id,
    version: record.activeVersion,
    title: manifest.title,
    icon: manifest.icon,
    category: PACKAGE_CATEGORY.slug,
    categoryName: PACKAGE_CATEGORY.name,
    categoryAccent: null,
    summary: manifest.summary,
    hasMcpTools: manifest.commands.length > 0,
    packaged: true,
    userMade: false,
  };
}

/**
 * Manage installed packages with staged validation, atomic activation, update/rollback,
 * interrupted-install recovery, document file-handler registration, and command dispatch.
 */
export function createPackageRegistry({
  store = null,
  catalog = null,
  documents = null,
  dispatch = null,
  onExecuteCommand = null,
  getGrants = () => [],
  now = () => new Date().toISOString(),
  nowMs = () => Date.now(),
} = {}) {
  const records = new Map();
  const registeredToolNames = new Map(); // packageId -> string[]
  const registeredHandlerApps = new Set();

  function requireStore() {
    if (!store) throw new PackageError('unavailable', 'Storage is unavailable in this browser.');
    return store;
  }

  function syncCatalog() {
    if (!catalog) return;
    const other = catalog.apps.filter((app) => !app.packaged);
    const mine = [...records.values()]
      .filter((rec) => rec.status === 'active' && rec.activeManifest)
      .map(toCatalogPackage)
      .sort((a, b) => a.title.localeCompare(b.title));
    catalog.apps.splice(0, catalog.apps.length, ...other, ...mine);
    const at = catalog.categories.findIndex((c) => c.slug === PACKAGE_CATEGORY.slug);
    if (mine.length && at === -1) catalog.categories.push({ ...PACKAGE_CATEGORY });
    else if (!mine.length && at !== -1) catalog.categories.splice(at, 1);
  }

  function syncFileHandlers(record) {
    if (!documents) return;
    if (typeof documents.unregisterFileHandlers === 'function') {
      documents.unregisterFileHandlers(record.id);
    }
    registeredHandlerApps.delete(record.id);
    if (record.status !== 'active' || !record.activeManifest) return;
    if (typeof documents.registerFileHandler !== 'function') return;
    for (const handler of record.activeManifest.fileHandlers) {
      documents.registerFileHandler({
        appId: record.id,
        slug: record.storageSlug,
        title: record.activeManifest.title,
        mime: handler.mime,
        extensions: [...handler.extensions],
        command: handler.command,
      });
    }
    if (record.activeManifest.fileHandlers.length > 0) {
      registeredHandlerApps.add(record.id);
    }
  }

  function syncCommands(record) {
    if (!dispatch) return;
    const prevTools = registeredToolNames.get(record.id) ?? [];
    if (typeof dispatch.unregisterTool === 'function') {
      for (const name of prevTools) dispatch.unregisterTool(name);
    }
    registeredToolNames.delete(record.id);
    if (record.status !== 'active' || !record.activeManifest) return;
    if (typeof dispatch.registerTool !== 'function') return;

    const nextTools = [];
    for (const cmd of record.activeManifest.commands) {
      const toolName = `pkg.${record.id}.${cmd.name}`;
      const requiredPermissions = record.activeManifest.permissions;
      dispatch.registerTool(toolName, {
        description: cmd.description || `${record.activeManifest.title}: ${cmd.name}`,
        inputSchema: cmd.inputSchema,
        access: requiredPermissions.some((p) => p.endsWith('.write')) ? 'write' : 'read',
        paths: (args) => (typeof args?.path === 'string' ? [args.path] : Array.isArray(args?.paths) ? args.paths : []),
        run: async (args, { caller, signal } = {}) => {
          const current = records.get(record.id) ?? record;
          const check = verifyCapabilities({
            packageId: current.id,
            manifestPermissions: requiredPermissions,
            approvedPermissions: current.grantedPermissions,
            grants: caller?.grants ?? getGrants(current.id),
            paths: typeof args?.path === 'string' ? [args.path] : [],
            now: nowMs,
          });
          if (!check.allowed) {
            throw new PackageError('denied', `Package "${current.id}" lacks granted capability: ${check.missing.join(', ')}`);
          }
          if (typeof onExecuteCommand === 'function') {
            return onExecuteCommand({ packageId: current.id, slug: current.storageSlug, command: cmd.name, args, caller, signal });
          }
          return { ok: true, packageId: current.id, command: cmd.name, args };
        },
      });
      nextTools.push(toolName);
    }
    registeredToolNames.set(record.id, nextTools);
  }

  function syncIntegrations(record) {
    syncFileHandlers(record);
    syncCommands(record);
  }

  async function readAppKvData(storageSlug) {
    const s = requireStore();
    const prefix = `kv:${storageSlug}:`;
    const entries = {};
    for (const fullKey of await s.keys(KV, prefix)) {
      const key = fullKey.slice(prefix.length);
      if (!isValidAppKey(key)) continue;
      const val = await s.get(KV, fullKey);
      if (typeof val === 'string') entries[key] = val;
    }
    return entries;
  }

  async function writeAppKvData(storageSlug, entries) {
    const s = requireStore();
    const prefix = `kv:${storageSlug}:`;
    for (const fullKey of await s.keys(KV, prefix)) {
      await s.delete(KV, fullKey);
    }
    for (const [key, value] of Object.entries(entries ?? {})) {
      if (isValidAppKey(key) && typeof value === 'string') {
        await s.set(KV, appKvKey(storageSlug, key), value);
      }
    }
  }

  /**
   * Load installed packages from storage and recover any interrupted install, update, or rollback.
   */
  async function load() {
    const next = new Map();
    const recovered = [];
    if (store) {
      for (const key of await store.keys(DESKTOP, PACKAGE_KEY_PREFIX)) {
        const id = key.slice(PACKAGE_KEY_PREFIX.length);
        if (!isValidPackageId(id)) continue;
        try {
          const rec = await store.get(DESKTOP, key);
          if (!isPlainObject(rec) || rec.id !== id) continue;

          if (rec.status === 'installing') {
            if (rec.stagedVersion) {
              await store.delete(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}${id}:${rec.stagedVersion}`);
            }
            await store.delete(DESKTOP, key);
            recovered.push({ id, action: 'aborted_install', version: rec.stagedVersion ?? null });
            continue;
          }

          if (rec.status === 'updating' || rec.status === 'rolling_back') {
            const wasStatus = rec.status;
            if (rec.stagedVersion) {
              await store.delete(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}${id}:${rec.stagedVersion}`);
            }
            if (rec.activeVersion && rec.activeManifest) {
              rec.status = 'active';
              rec.stagedVersion = null;
              rec.updatedAt = now();
              await store.set(DESKTOP, key, rec);
              recovered.push({ id, action: `reverted_${wasStatus}`, activeVersion: rec.activeVersion });
            } else {
              await store.delete(DESKTOP, key);
              recovered.push({ id, action: `cleaned_${wasStatus}`, activeVersion: null });
              continue;
            }
          }

          if (rec.status === 'active' && rec.activeManifest) {
            next.set(id, rec);
          }
        } catch {
          /* Damaged package records must not prevent the desktop from starting. */
        }
      }
    }
    records.clear();
    for (const [id, rec] of next) {
      records.set(id, rec);
      syncIntegrations(rec);
    }
    syncCatalog();
    return { recovered };
  }

  async function validateStagedBundle(id, version, expectedManifest) {
    const s = requireStore();
    const bundle = await s.get(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}${id}:${version}`);
    if (!bundle || !bundle.files || !bundle.files[expectedManifest.entry]) {
      throw new PackageError('unavailable', `Staged bundle for "${id}@${version}" is missing or corrupt.`);
    }
    for (const asset of expectedManifest.assets) {
      if (!bundle.files[asset]) {
        throw new PackageError('unavailable', `Staged asset "${asset}" is missing for "${id}@${version}".`);
      }
    }
    return bundle;
  }

  /**
   * Install a new package or update an existing one with staged validation.
   */
  async function install(input, { unzip, migrateData, simulateInterruptAt = null } = {}) {
    const s = requireStore();
    const parsed =
      input instanceof Uint8Array || input instanceof ArrayBuffer
        ? await parsePackageArchive(input, { unzip })
        : input?.manifest && input?.files
          ? input
          : parsePackageFiles(input);

    const { manifest, files } = parsed;
    const { id, version } = manifest;
    const existing = records.get(id) ?? null;

    if (existing) {
      const cmp = compareSemver(version, existing.activeVersion);
      if (cmp <= 0) {
        throw new PackageError(
          'conflict',
          `Package "${id}" version ${existing.activeVersion} is already installed (cannot install ${version}).`,
        );
      }
    }

    const storageSlug = existing?.storageSlug ?? packageStorageSlug(id);
    const time = now();
    const bundleKey = `${PACKAGE_BUNDLE_PREFIX}${id}:${version}`;
    const recordKey = `${PACKAGE_KEY_PREFIX}${id}`;

    // Stage 1: persist bundle and transitional record before activation.
    await s.set(DESKTOP, bundleKey, { manifest, files });
    const stagedRecord = existing
      ? {
          ...existing,
          status: 'updating',
          stagedVersion: version,
          updatedAt: time,
        }
      : {
          id,
          storageSlug,
          status: 'installing',
          activeVersion: null,
          previousVersion: null,
          stagedVersion: version,
          activeManifest: null,
          previousManifest: null,
          grantedPermissions: [],
          dataVersion: manifest.dataVersion,
          createdAt: time,
          updatedAt: time,
        };
    await s.set(DESKTOP, recordKey, stagedRecord);

    if (simulateInterruptAt === 'staged') {
      throw new PackageError('unavailable', `Simulated interruption while staging "${id}@${version}".`);
    }

    // Stage 2: validate staged bundle before mutating active state or app data.
    await validateStagedBundle(id, version, manifest);

    // Stage 3: snapshot app data if updating across dataVersion, then migrate if needed.
    if (existing) {
      const currentData = await readAppKvData(storageSlug);
      if (manifest.dataVersion > (existing.dataVersion ?? 1)) {
        await s.set(DESKTOP, `${PACKAGE_SNAPSHOT_PREFIX}${id}:${existing.activeVersion}`, {
          dataVersion: existing.dataVersion ?? 1,
          entries: currentData,
          savedAt: time,
        });
        if (typeof migrateData === 'function') {
          const migrated = await migrateData(currentData, existing.dataVersion ?? 1, manifest.dataVersion);
          await writeAppKvData(storageSlug, migrated);
        }
      }
    }

    // Stage 4: activate.
    const activeRecord = {
      id,
      storageSlug,
      status: 'active',
      activeVersion: version,
      previousVersion: existing ? existing.activeVersion : null,
      stagedVersion: null,
      activeManifest: manifest,
      previousManifest: existing ? existing.activeManifest : null,
      grantedPermissions: existing ? [...existing.grantedPermissions] : [],
      dataVersion: manifest.dataVersion,
      createdAt: existing ? existing.createdAt : time,
      updatedAt: time,
    };
    await s.set(DESKTOP, recordKey, activeRecord);
    records.set(id, activeRecord);
    syncIntegrations(activeRecord);
    syncCatalog();
    return { ...activeRecord };
  }

  /**
   * Roll back an updated package to its previous version.
   * Preserves document access and app data (restoring pre-upgrade snapshot if dataVersion decreased).
   */
  async function rollback(id, { rollbackData } = {}) {
    const s = requireStore();
    const current = records.get(id);
    if (!current) {
      throw new PackageError('not_found', `Package "${id}" is not installed.`);
    }
    if (!current.previousVersion || !current.previousManifest) {
      throw new PackageError('conflict', `Package "${id}" has no previous version to roll back to.`);
    }

    const targetVersion = current.previousVersion;
    const targetManifest = current.previousManifest;
    await validateStagedBundle(id, targetVersion, targetManifest);

    const recordKey = `${PACKAGE_KEY_PREFIX}${id}`;
    await s.set(DESKTOP, recordKey, { ...current, status: 'rolling_back', updatedAt: now() });

    let dataMigration = 'preserved';
    const currentDataVer = current.dataVersion ?? 1;
    const targetDataVer = targetManifest.dataVersion ?? 1;
    if (currentDataVer > targetDataVer) {
      const snapKey = `${PACKAGE_SNAPSHOT_PREFIX}${id}:${targetVersion}`;
      const snapshot = await s.get(DESKTOP, snapKey);
      if (snapshot && isPlainObject(snapshot.entries)) {
        await writeAppKvData(current.storageSlug, snapshot.entries);
        dataMigration = 'restored_snapshot';
      } else if (typeof rollbackData === 'function') {
        const curData = await readAppKvData(current.storageSlug);
        await writeAppKvData(current.storageSlug, await rollbackData(curData, currentDataVer, targetDataVer));
        dataMigration = 'migrated_down';
      } else {
        await writeAppKvData(current.storageSlug, {});
        dataMigration = 'reset_incompatible';
      }
    }

    const rolledBack = {
      ...current,
      status: 'active',
      activeVersion: targetVersion,
      previousVersion: null,
      stagedVersion: null,
      activeManifest: targetManifest,
      previousManifest: null,
      dataVersion: targetDataVer,
      updatedAt: now(),
    };
    await s.set(DESKTOP, recordKey, rolledBack);
    await s.delete(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}${id}:${current.activeVersion}`);
    records.set(id, rolledBack);
    syncIntegrations(rolledBack);
    syncCatalog();
    return { ...rolledBack, dataMigration };
  }

  async function uninstall(id) {
    const s = requireStore();
    const current = records.get(id);
    if (!current) {
      throw new PackageError('not_found', `Package "${id}" is not installed.`);
    }
    if (documents && typeof documents.unregisterFileHandlers === 'function') {
      documents.unregisterFileHandlers(id);
    }
    if (dispatch && typeof dispatch.unregisterTool === 'function') {
      for (const name of registeredToolNames.get(id) ?? []) dispatch.unregisterTool(name);
    }
    registeredToolNames.delete(id);
    registeredHandlerApps.delete(id);

    await s.delete(DESKTOP, `${PACKAGE_KEY_PREFIX}${id}`);
    await s.delete(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}${id}:${current.activeVersion}`);
    if (current.previousVersion) {
      await s.delete(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}${id}:${current.previousVersion}`);
      await s.delete(DESKTOP, `${PACKAGE_SNAPSHOT_PREFIX}${id}:${current.previousVersion}`);
    }
    records.delete(id);
    syncCatalog();
  }

  async function grantPermissions(id, permissions) {
    const s = requireStore();
    const current = records.get(id);
    if (!current) throw new PackageError('not_found', `Package "${id}" is not installed.`);
    const requested = new Set(current.activeManifest.permissions);
    const next = [];
    for (const perm of Array.isArray(permissions) ? permissions : []) {
      if (!requested.has(perm)) {
        throw new PackageError('invalid_args', `Package "${id}" did not request permission "${perm}".`);
      }
      if (!next.includes(perm)) next.push(perm);
    }
    const updated = { ...current, grantedPermissions: next, updatedAt: now() };
    await s.set(DESKTOP, `${PACKAGE_KEY_PREFIX}${id}`, updated);
    records.set(id, updated);
    return { ...updated };
  }

  async function getBundle(id, version = null) {
    const s = requireStore();
    const current = records.get(id);
    if (!current) throw new PackageError('not_found', `Package "${id}" is not installed.`);
    const targetVersion = version ?? current.activeVersion;
    const bundle = await s.get(DESKTOP, `${PACKAGE_BUNDLE_PREFIX}${id}:${targetVersion}`);
    if (!bundle) throw new PackageError('not_found', `Bundle for "${id}@${targetVersion}" not found.`);
    return bundle;
  }

  return {
    load,
    install,
    update: install,
    rollback,
    uninstall,
    grantPermissions,
    get: (id) => (records.has(id) ? { ...records.get(id) } : null),
    list: () => [...records.values()].map((r) => ({ ...r })),
    has: (id) => records.has(id),
    getBundle,
    verifyCapabilities: (id, { requiredPermissions, grants, paths } = {}) => {
      const current = records.get(id);
      if (!current) throw new PackageError('not_found', `Package "${id}" is not installed.`);
      return verifyCapabilities({
        packageId: id,
        manifestPermissions: current.activeManifest.permissions,
        approvedPermissions: current.grantedPermissions,
        grants: grants ?? getGrants(id),
        requiredPermissions: requiredPermissions ?? current.activeManifest.permissions,
        paths,
        now: nowMs,
      });
    },
  };
}
