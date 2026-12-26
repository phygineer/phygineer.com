/*
 * App Package Platform (phygineer-package@1) for Phygineer Web OS.
 * Provides package archive/manifest parsing, staged validation, install/update/rollback
 * registry, interrupted-install recovery, file handler and command registration, and
 * capability verification against host grants.
 * Pure module: no DOM or IndexedDB access at import time, safe to import in Node tests.
 */
import { commandPaths, createProposals, normalizeChanges, schemaProblem } from './app-commands.js';
import { resolveIconName } from './catalog.js';
import { normalizePath } from './fs.js';
import { DESKTOP, KV, appKvKey, isValidAppKey } from './keys.js';
import { withStorageLock } from './storage-lock.js';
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
  constructor(code, message, extra = {}) {
    super(message);
    Object.assign(this, extra);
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
      throw new PackageError('invalid_args', `fileHandlers[${i}].mime is invalid: expected a type such as "text/csv".`);
    }
    if (!Array.isArray(handler.extensions) || handler.extensions.length === 0) {
      throw new PackageError('invalid_args', `fileHandlers[${i}].extensions must be a non-empty array.`);
    }
    const extensions = [];
    const seenExt = new Set();
    for (const rawExt of handler.extensions) {
      if (typeof rawExt !== 'string' || !EXT_RE.test(rawExt.trim())) {
        throw new PackageError('invalid_args', `fileHandlers[${i}] contains an invalid extension: ${JSON.stringify(rawExt)}. Use letters and digits, such as ".csv".`);
      }
      const trimmed = rawExt.trim().toLowerCase();
      const ext = trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
      if (!seenExt.has(ext)) {
        seenExt.add(ext);
        extensions.push(ext);
      }
    }
    const command = typeof handler.command === 'string' ? handler.command.trim() : '';
    if (handler.command !== undefined && !COMMAND_NAME_RE.test(command)) {
      throw new PackageError('invalid_args', `fileHandlers[${i}].command is invalid.`);
    }
    return { mime, extensions, command };
  });
}

/**
 * A command is { id, title, params, effect }. The first packages wrote { name, description,
 * inputSchema }; both spellings are accepted and both are returned.
 */
function normalizeCommands(rawCommands, permissions = []) {
  if (rawCommands === undefined) return [];
  if (!Array.isArray(rawCommands)) {
    throw new PackageError('invalid_args', 'manifest.commands must be an array.');
  }
  const seen = new Set();
  return rawCommands.map((cmd, i) => {
    if (!isPlainObject(cmd)) {
      throw new PackageError('invalid_args', `commands[${i}] must be an object.`);
    }
    const id = String(cmd.id ?? cmd.name ?? '').trim();
    if (!COMMAND_NAME_RE.test(id)) {
      throw new PackageError('invalid_args', `commands[${i}] needs an id made of letters, digits, dots, dashes or underscores.`);
    }
    if (cmd.id !== undefined && cmd.name !== undefined && cmd.id !== cmd.name) {
      throw new PackageError('invalid_args', `commands[${i}] has two different names: "${cmd.id}" and "${cmd.name}".`);
    }
    if (seen.has(id)) {
      throw new PackageError('invalid_args', `Duplicate command "${id}".`);
    }
    seen.add(id);
    const description = cleanLine(cmd.description ?? '');
    if (description.length > USER_APP_SUMMARY_MAX) {
      throw new PackageError('invalid_args', `commands[${i}].description is too long.`);
    }
    const title = cleanLine(cmd.title ?? '') || description || id;
    if (cmd.title !== undefined && title.length > USER_APP_TITLE_MAX) {
      throw new PackageError('invalid_args', `commands[${i}].title can be at most ${USER_APP_TITLE_MAX} characters.`);
    }
    const params = cmd.params ?? cmd.inputSchema ?? { type: 'object', properties: {} };
    if (!isPlainObject(params) || (params.type !== undefined && params.type !== 'object')) {
      throw new PackageError('invalid_args', `The params of command "${id}" must be a JSON Schema with "type": "object".`);
    }
    if (cmd.effect !== undefined && cmd.effect !== 'read' && cmd.effect !== 'write') {
      throw new PackageError('invalid_args', `The effect of command "${id}" must be "read" or "write".`);
    }
    const effect = cmd.effect ?? (permissions.some((p) => requiredAccessForPermission(p) === 'write') ? 'write' : 'read');
    return { id, name: id, title, description, params, inputSchema: params, effect };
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
      throw new PackageError('invalid_args', `permissions[${i}] is invalid: ${JSON.stringify(rawPermissions[i])}.`);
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
  // Report every problem at once: an author fixing a package should not find them one by one.
  const problems = [];
  const attempt = (check, fallback) => {
    try {
      return check();
    } catch (err) {
      if (!(err instanceof PackageError)) throw err;
      problems.push(err.message);
      return fallback;
    }
  };
  const line = (key, max, required) => attempt(() => {
    const text = cleanLine(raw[key] ?? '');
    const label = `Package ${key}`;
    if (!text && required) throw new PackageError('invalid_args', `${label} is required.`);
    if (text.length > max) throw new PackageError('invalid_args', `${label} can be at most ${max} characters.`);
    return text;
  }, '');

  attempt(() => parseSemver(raw.version));
  const title = line('title', USER_APP_TITLE_MAX, true);
  const summary = line('summary', USER_APP_SUMMARY_MAX, false);
  const entry = attempt(() => {
    const file = normalizePackagePath(raw.entry);
    if (file === 'manifest.json') throw new PackageError('invalid_args', 'Package entry cannot be manifest.json.');
    if (!/\.(html|htm)$/i.test(file)) throw new PackageError('invalid_args', 'Package entry must be an HTML file.');
    return file;
  }, '');
  const assets = attempt(() => {
    const list = raw.assets ?? [];
    if (!Array.isArray(list)) throw new PackageError('invalid_args', 'manifest.assets must be an array.');
    const seen = new Set();
    for (const item of list) {
      const file = normalizePackagePath(item);
      if (file === 'manifest.json' || file === entry) {
        throw new PackageError('invalid_args', `Asset path "${file}" conflicts with manifest or entry.`);
      }
      if (seen.has(file)) throw new PackageError('invalid_args', `Duplicate asset path "${file}".`);
      seen.add(file);
    }
    return [...seen];
  }, []);
  const dataVersion = attempt(() => {
    const version = raw.dataVersion ?? 1;
    if (!Number.isInteger(version) || version < 1) {
      throw new PackageError('invalid_args', 'manifest.dataVersion must be a positive integer.');
    }
    return version;
  }, 1);
  const permissions = attempt(() => normalizePermissions(raw.permissions), []);
  const fileHandlers = attempt(() => normalizeFileHandlers(raw.fileHandlers), []);
  const commands = attempt(() => normalizeCommands(raw.commands, permissions), []);
  if (problems.length) throw new PackageError('invalid_args', problems[0], { problems });

  return {
    format: PACKAGE_FORMAT,
    id: raw.id,
    version: raw.version,
    title,
    summary,
    icon: resolveIconName(raw.icon, DEFAULT_ICON),
    entry,
    assets,
    fileHandlers,
    commands,
    permissions,
    dataVersion,
  };
}

/** What a person is asked to allow. Opening files needs documents.read whether or not it is listed. */
export function requestedPermissions(manifest) {
  const list = [...(manifest?.permissions ?? [])];
  if (manifest?.fileHandlers?.length && !list.includes('documents.read')) list.unshift('documents.read');
  return list;
}

/** Commands of a stored manifest. Records from before `effect` existed are completed here. */
export function manifestCommands(manifest) {
  return normalizeCommands(manifest?.commands ?? [], manifest?.permissions ?? []);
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
  return { encoding: 'base64', data: encodeBase64(bytes), mime };
}

function encodeBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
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
  const problems = [
    ...manifest.assets.filter((file) => !normalizedFiles.has(file)).map((file) => `Declared asset "${file}" is missing from package.`),
    ...[...normalizedFiles.keys()].filter((file) => !allowed.has(file)).map((file) => `Undeclared file in package: "${file}".`),
  ];
  if (problems.length) throw new PackageError('invalid_args', problems[0], { problems });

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

/** Put a package's own scripts, styles and media into its page: the sandbox cannot load files. */
function inlinePackageAssets(entryHtml, files, entryPath = 'index.html') {
  const find = (reference, from = entryPath) => {
    if (!reference || /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(reference)) return null;
    const parts = from.split('/').slice(0, -1);
    for (const part of reference.split(/[?#]/)[0].split('/')) {
      if (part === '..') { if (!parts.length) return null; parts.pop(); } else if (part !== '.' && part) parts.push(part);
    }
    const name = parts.join('/');
    return Object.hasOwn(files, name) ? { name, file: files[name] } : null;
  };
  const text = (file) => UTF8_DECODER.decode(decodeStoredFile(file));
  const dataUrl = ({ file }) => `data:${file.mime.split(';')[0]};base64,${file.encoding === 'base64' ? file.data : encodeBase64(decodeStoredFile(file))}`;
  const style = (css, from) => css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (full, _quote, reference) => {
    const found = find(reference, from);
    return found ? `url("${dataUrl(found)}")` : full;
  });
  const deferred = [];
  let html = String(entryHtml).replace(
    /<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (full, before, src, after) => {
      const found = find(src);
      if (!found) return full;
      const attributes = `${before}${after}`;
      const tag = `<script${attributes.replace(/\s(?:defer|async)(?:=(?:"[^"]*"|'[^']*'|[^\s>]*))?(?=\s|$)/gi, '')}>${text(found.file).replace(/<(?=\/script|!--)/gi, '\\x3c')}</script>`;
      // `defer` means nothing on an inline script, so those scripts move to the end of the page.
      if (/\sdefer\b/i.test(attributes) && !/type=["']?module/i.test(attributes)) { deferred.push(tag); return ''; }
      return tag;
    },
  );
  html = html.replace(/<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi, (full, _before, href) => {
    const found = /stylesheet/i.test(full) ? find(href) : null;
    return found ? `<style>${style(text(found.file), found.name).replace(/<(?=\/style)/gi, '\\3c ')}</style>` : full;
  });
  html = html.replace(/(<(?:img|source|audio|video|input)\b[^>]*?\bsrc=)(["'])([^"']+)\2/gi, (full, start, quote, src) => {
    const found = find(src);
    return found ? `${start}${quote}${dataUrl(found)}${quote}` : full;
  });
  return html + deferred.join('');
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
  const inlined = inlinePackageAssets(entryHtml, bundle.files, bundle.manifest.entry);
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

/** Capabilities this desktop can give an app. Any other permission in a manifest grants nothing. */
export const HOST_CAPABILITIES = Object.freeze(['documents.read', 'documents.write']);
const KEPT_DATA_PREFIX = 'pkg-kept:';
const UNDO_SNAPSHOT = 'undo'; // Data as it was when a rollback began, in case it is interrupted.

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

function shortHash(text) {
  let hash = 0x811c9dc5;
  for (const byte of UTF8_ENCODER.encode(text)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(36).padStart(7, '0');
}

/**
 * Manage installed packages with staged validation, atomic activation, update/rollback,
 * interrupted-install recovery, document file-handler registration, and command dispatch.
 *
 * Hooks the desktop supplies:
 *   getGrants(appId)                     the app's live grants
 *   prepareGrants({ appId, workspaceId }) issue grants from its approved permissions, before a command
 *   readRevision(path)                   the revision of a file, or null when there is none
 *   onExecuteCommand({ ... })            run one command inside the app's window
 */
export function createPackageRegistry({
  store = null,
  catalog = null,
  documents = null,
  dispatch = null,
  onExecuteCommand = null,
  getGrants = () => [],
  prepareGrants = null,
  readRevision = null,
  broadcast = null,
  now = () => new Date().toISOString(),
  nowMs = () => Date.now(),
} = {}) {
  const records = new Map();
  const registeredToolNames = new Map(); // packageId -> string[]
  const running = new Map(); // packageId -> Set<AbortController>
  const listeners = new Set();
  const proposals = createProposals({
    dispatch,
    now: nowMs,
    authorize: async ({ appId, workspaceId }) => { await prepareGrants?.({ appId, workspaceId }); },
  });

  function requireStore() {
    if (!store) throw new PackageError('unavailable', 'Storage is unavailable in this browser.');
    return store;
  }
  function requireRecord(id) {
    const record = records.get(id) ?? [...records.values()].find((entry) => entry.storageSlug === id);
    if (!record) throw new PackageError('not_found', `Package "${id}" is not installed.`);
    return record;
  }

  const recordKey = (id) => `${PACKAGE_KEY_PREFIX}${id}`;
  const bundleKey = (id, version) => `${PACKAGE_BUNDLE_PREFIX}${id}:${version}`;
  const snapshotKey = (id, version) => `${PACKAGE_SNAPSHOT_PREFIX}${id}:${version}`;
  // One change at a time, across tabs. Without this, a tab that is starting would take another
  // tab's install in progress for an interrupted one and undo it.
  const exclusive = (work) => withStorageLock('packages', work);

  function emit(event, { remote = false, share = !remote } = {}) {
    for (const listener of [...listeners]) {
      try {
        listener({ ...event, remote });
      } catch (err) {
        console.error(err); // One view's mistake must not stop the others, or the change itself.
      }
    }
    if (share) {
      try {
        broadcast?.postMessage({ type: 'packages-changed' });
      } catch {
        /* Channel closed. */
      }
    }
  }

  function syncCatalog() {
    if (!catalog) return;
    const other = catalog.apps.filter((app) => !app.packaged);
    const mine = [...records.values()].map(toCatalogPackage).sort((a, b) => a.title.localeCompare(b.title));
    catalog.apps.splice(0, catalog.apps.length, ...other, ...mine);
    const at = catalog.categories.findIndex((c) => c.slug === PACKAGE_CATEGORY.slug);
    if (mine.length && at === -1) catalog.categories.push({ ...PACKAGE_CATEGORY });
    else if (!mine.length && at !== -1) catalog.categories.splice(at, 1);
  }

  function removeIntegrations(id) {
    documents?.unregisterFileHandlers?.(id);
    for (const name of registeredToolNames.get(id) ?? []) dispatch?.unregisterTool?.(name);
    registeredToolNames.delete(id);
  }

  function syncIntegrations(record) {
    removeIntegrations(record.id);
    const manifest = record.activeManifest;
    for (const handler of manifest.fileHandlers) {
      documents?.registerFileHandler?.({
        appId: record.id,
        slug: record.storageSlug,
        title: manifest.title,
        mime: handler.mime,
        extensions: [...handler.extensions],
        command: handler.command,
      });
    }
    if (typeof dispatch?.registerTool !== 'function') return;
    const names = [];
    for (const command of manifestCommands(manifest)) {
      const name = `pkg.${record.id}.${command.id}`;
      dispatch.registerTool(name, {
        description: command.description || `${manifest.title}: ${command.title}`,
        inputSchema: command.params,
        access: command.effect,
        paths: (args) => commandPaths(args, command.params),
        validate(args) {
          const message = schemaProblem(args, command.params);
          return message ? { ok: false, message } : true;
        },
        run: (args, context) => runCommand(record.id, command, args, context),
      });
      names.push(name);
    }
    registeredToolNames.set(record.id, names);
  }

  /* Capabilities ----------------------------------------------------------- */

  function permissionState(id, permission) {
    const record = records.get(id);
    if (!record) return 'revoked';
    if (record.grantedPermissions.includes(permission)) return 'granted';
    return record.revokedPermissions?.includes(permission) ? 'revoked' : 'undecided';
  }

  function listPermissions(id) {
    const record = requireRecord(id);
    const asked = requestedPermissions(record.activeManifest);
    const extra = [...record.grantedPermissions, ...(record.revokedPermissions ?? [])].filter((item) => !asked.includes(item));
    return [...new Set([...asked, ...extra])].map((permission) => ({
      id: permission,
      state: permissionState(record.id, permission),
      supported: HOST_CAPABILITIES.includes(permission),
    }));
  }

  /** What a command needs: a reading command keeps working when only writing was turned off. */
  function commandPermissions(record, command) {
    return requestedPermissions(record.activeManifest).filter((permission) =>
      HOST_CAPABILITIES.includes(permission) && (command.effect === 'write' || requiredAccessForPermission(permission) === 'read'));
  }

  function checkCommand(record, command, caller, paths) {
    const grants = (caller?.grants ?? getGrants(record.id)).filter((grant) => !caller?.workspaceId || grant.workspaceId === caller.workspaceId);
    const required = commandPermissions(record, command);
    // Proposing a change always takes the right to write, even when the manifest forgot to ask.
    if (command.effect === 'write' && !required.includes('documents.write')) required.push('documents.write');
    const check = verifyCapabilities({
      packageId: record.id,
      manifestPermissions: required,
      approvedPermissions: record.grantedPermissions,
      grants,
      paths,
      now: nowMs,
    });
    if (!check.allowed) {
      throw new PackageError('denied', `Package "${record.id}" lacks granted capability: ${check.missing.join(', ')}`);
    }
  }

  function stopCommands(id, reason) {
    for (const controller of running.get(id) ?? []) controller.abort(reason);
  }

  async function savePermissions(id, granted, revoked) {
    const current = requireRecord(id);
    const lost = current.grantedPermissions.filter((permission) => !granted.includes(permission));
    const updated = { ...current, grantedPermissions: granted, revokedPermissions: revoked, updatedAt: now() };
    // Taking something away holds from this moment, whether or not saving it works.
    records.set(current.id, updated);
    if (lost.length) {
      stopCommands(current.id);
      emit({ type: 'permissions', id: current.id, slug: current.storageSlug, lost }, { share: false });
    }
    await exclusive(async () => {
      const stored = await requireStore().get(DESKTOP, recordKey(current.id));
      if (!stored?.activeManifest) throw new PackageError('not_found', `Package "${id}" is not installed any more.`);
      // Another tab may have updated the app meanwhile: change the answers and nothing else.
      await requireStore().set(DESKTOP, recordKey(current.id), {
        ...stored, grantedPermissions: updated.grantedPermissions, revokedPermissions: updated.revokedPermissions, updatedAt: updated.updatedAt,
      });
    });
    emit({ type: 'permissions', id: current.id, slug: current.storageSlug, lost: [] });
    return { ...updated };
  }

  /** Record a person's answer for everything the app requests: listed is allowed, the rest is not. */
  function grantPermissions(id, permissions) {
    const current = requireRecord(id);
    const requested = requestedPermissions(current.activeManifest);
    const granted = [...new Set(Array.isArray(permissions) ? permissions : [])];
    for (const permission of granted) {
      if (!requested.includes(permission)) {
        throw new PackageError('invalid_args', `Package "${id}" did not request permission "${permission}".`);
      }
    }
    return savePermissions(id, granted, requested.filter((permission) => !granted.includes(permission)));
  }

  /** Turn one capability on or off. An app may ask at first use for one its manifest left out. */
  function setPermission(id, permission, allowed) {
    const current = requireRecord(id);
    if (!HOST_CAPABILITIES.includes(permission) && !requestedPermissions(current.activeManifest).includes(permission)) {
      throw new PackageError('invalid_args', `"${permission}" is not a capability of this desktop.`);
    }
    const without = (list) => (list ?? []).filter((item) => item !== permission);
    return savePermissions(current.id,
      allowed ? [...without(current.grantedPermissions), permission] : without(current.grantedPermissions),
      allowed ? without(current.revokedPermissions) : [...without(current.revokedPermissions), permission]);
  }

  /* Commands --------------------------------------------------------------- */

  async function runCommand(id, command, args, { caller, signal } = {}) {
    const record = requireRecord(id);
    const paths = commandPaths(args, command.params);
    checkCommand(record, command, caller, paths);
    if (command.effect === 'read') {
      if (typeof onExecuteCommand !== 'function') return { ok: true, packageId: id, command: command.id, args };
      return execute();
    }
    const seen = new Map();
    for (const path of paths) seen.set(path, await readRevision?.(path) ?? null);
    const { summary, changes } = normalizeChanges(await execute());
    // The app answered with paths of its own choosing, and the person may have revoked something.
    const current = requireRecord(id);
    checkCommand(current, command, caller, changes.map((change) => normalizePath(change.path)));
    for (const change of changes) {
      change.path = normalizePath(change.path);
      change.baseRev = seen.has(change.path) ? seen.get(change.path) : await readRevision?.(change.path) ?? null;
    }
    if (!changes.length) return { status: 'unchanged', summary };
    const proposal = proposals.add({
      appId: id, appTitle: current.activeManifest.title, commandId: command.id, workspaceId: caller?.workspaceId ?? null, summary, changes,
    });
    return {
      status: 'proposed',
      proposalId: proposal.id,
      summary,
      changes: changes.map(({ path, baseRev, content }) => ({ path, baseRev, size: content.length })),
    };

    function execute() {
      if (typeof onExecuteCommand !== 'function') throw new PackageError('unavailable', 'Apps cannot run commands here.');
      return onExecuteCommand({
        packageId: id, slug: record.storageSlug, command: command.id, effect: command.effect, args, paths,
        caller, workspaceId: caller?.workspaceId ?? null, signal,
      });
    }
  }

  /** Commands of installed apps. `available` is false, with a reason, when a capability is off. */
  function listCommands({ workspaceId = null } = {}) {
    return [...records.values()].flatMap((record) => manifestCommands(record.activeManifest).map((command) => {
      const missing = commandPermissions(record, command).filter((permission) => !record.grantedPermissions.includes(permission));
      const reason = missing.length ? `${record.activeManifest.title} is not allowed: ${missing.join(', ')}.` : workspaceId ? '' : 'Open a project first.';
      return {
        appId: record.id,
        appSlug: record.storageSlug,
        appTitle: record.activeManifest.title,
        id: command.id,
        title: command.title,
        description: command.description,
        params: structuredClone(command.params),
        effect: command.effect,
        available: !reason,
        reason,
      };
    }));
  }

  /**
   * Run one command. Answers like the dispatcher: { ok: true, result } or { ok: false, error }.
   * A write command resolves to { status: 'proposed', proposalId, changes }; nothing is written yet.
   */
  async function invokeCommand({ appId, commandId, params = {}, workspaceId, signal = null, caller = null } = {}) {
    const refuse = (code, message) => ({ ok: false, error: { code, message, details: {} } });
    let record;
    try {
      record = requireRecord(appId);
    } catch (err) {
      return refuse(err.code, err.message);
    }
    if (!manifestCommands(record.activeManifest).some((command) => command.id === commandId)) {
      return refuse('not_found', `${record.activeManifest.title} has no command "${commandId}".`);
    }
    if (typeof workspaceId !== 'string' || !workspaceId) return refuse('invalid_args', 'A command runs in a project. Pass workspaceId.');
    if (typeof dispatch?.dispatch !== 'function') return refuse('unavailable', 'Commands are unavailable on this desktop.');
    const controller = new AbortController();
    const stop = () => controller.abort();
    if (signal?.aborted) stop();
    signal?.addEventListener('abort', stop, { once: true });
    if (!running.has(record.id)) running.set(record.id, new Set());
    running.get(record.id).add(controller);
    try {
      await prepareGrants?.({ appId: record.id, workspaceId });
      return await dispatch.dispatch({
        tool: `pkg.${record.id}.${commandId}`,
        args: params,
        caller: caller ?? { id: record.id, kind: 'app', workspaceId },
        signal: controller.signal,
      });
    } finally {
      signal?.removeEventListener('abort', stop);
      running.get(record.id)?.delete(controller);
    }
  }

  /* Saved app data --------------------------------------------------------- */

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
    // New values first: an interruption then leaves too much, never too little.
    const next = Object.entries(entries ?? {}).filter(([key, value]) => isValidAppKey(key) && typeof value === 'string');
    for (const [key, value] of next) await s.set(KV, appKvKey(storageSlug, key), value);
    const keep = new Set(next.map(([key]) => prefix + key));
    for (const fullKey of await s.keys(KV, prefix)) if (!keep.has(fullKey)) await s.delete(KV, fullKey);
  }

  async function saveSnapshot(record, name) {
    await requireStore().set(DESKTOP, snapshotKey(record.id, name), {
      dataVersion: record.dataVersion ?? 1,
      entries: await readAppKvData(record.storageSlug),
      savedAt: now(),
    });
  }

  async function restoreSnapshot(record, name) {
    const snapshot = await requireStore().get(DESKTOP, snapshotKey(record.id, name));
    if (!isPlainObject(snapshot?.entries)) return false;
    await writeAppKvData(record.storageSlug, snapshot.entries);
    return true;
  }

  /** Delete stored versions and snapshots of one package, except the ones named. */
  async function sweep(id, keep = []) {
    const s = requireStore();
    for (const prefix of [PACKAGE_BUNDLE_PREFIX, PACKAGE_SNAPSHOT_PREFIX]) {
      for (const key of await s.keys(DESKTOP, `${prefix}${id}:`)) {
        if (!keep.includes(key.slice(prefix.length + id.length + 1))) await s.delete(DESKTOP, key);
      }
    }
  }

  /** Where an app's data lives. Ids that would share a place (a.b-c and a-b.c) get one each. */
  async function chooseStorageSlug(id) {
    const plain = packageStorageSlug(id);
    const kept = await requireStore().get(DESKTOP, KEPT_DATA_PREFIX + plain);
    const taken = [...records.values()].some((record) => record.storageSlug === plain && record.id !== id);
    return taken || (kept && kept.id !== id) ? `${plain.slice(0, 72)}-${shortHash(id)}` : plain;
  }

  /* Lifecycle -------------------------------------------------------------- */

  /** Finish or undo whatever a closed tab left half done. Returns the record, or null if it is gone. */
  async function recover(rec, recovered) {
    const s = requireStore();
    const { id } = rec;
    if (rec.status === 'installing') {
      await sweep(id);
      await s.delete(DESKTOP, recordKey(id));
      recovered.push({ id, title: rec.stagedTitle ?? id, action: 'aborted_install', version: rec.stagedVersion ?? null });
      return null;
    }
    if (rec.status === 'uninstalling') {
      await finishUninstall(rec, rec.removeData === true);
      recovered.push({ id, title: rec.activeManifest?.title ?? id, action: 'completed_uninstall', version: rec.activeVersion, slug: rec.storageSlug, removeData: rec.removeData === true });
      return null;
    }
    if (rec.status === 'updating' || rec.status === 'rolling_back') {
      const was = rec.status;
      if (!rec.activeVersion || !rec.activeManifest) {
        await sweep(id);
        await s.delete(DESKTOP, recordKey(id));
        recovered.push({ id, title: id, action: `cleaned_${was}`, activeVersion: null });
        return null;
      }
      if (rec.dataTouched) await restoreSnapshot(rec, was === 'updating' ? rec.activeVersion : UNDO_SNAPSHOT);
      const next = { ...rec, status: 'active', stagedVersion: null, dataTouched: false, updatedAt: now() };
      await s.set(DESKTOP, recordKey(id), next);
      // Not a snapshot of the abandoned update: with no newer version there is nothing to undo.
      await sweep(id, [next.activeVersion, next.previousVersion].filter(Boolean));
      recovered.push({ id, title: next.activeManifest.title, action: `reverted_${was}`, activeVersion: next.activeVersion });
      return next;
    }
    return rec.status === 'active' && rec.activeManifest ? rec : null;
  }

  /**
   * Load installed packages from storage and recover any interrupted install, update, or rollback.
   */
  function load({ remote = false } = {}) {
    return exclusive(async () => {
      const next = new Map();
      const recovered = [];
      if (store) {
        const keys = await store.keys(DESKTOP, PACKAGE_KEY_PREFIX);
        for (const key of keys) {
          const id = key.slice(PACKAGE_KEY_PREFIX.length);
          if (!isValidPackageId(id)) continue;
          try {
            const rec = await store.get(DESKTOP, key);
            if (!isPlainObject(rec) || rec.id !== id) continue;
            const ready = await recover({ ...rec, grantedPermissions: rec.grantedPermissions ?? [], revokedPermissions: rec.revokedPermissions ?? [] }, recovered);
            if (ready) next.set(id, ready);
          } catch {
            /* Damaged package records must not prevent the desktop from starting. */
          }
        }
      }
      const before = new Map(records);
      records.clear();
      for (const [id, rec] of next) records.set(id, rec);
      for (const [id, old] of before) {
        const rec = next.get(id);
        const lost = old.grantedPermissions.filter((permission) => !rec?.grantedPermissions.includes(permission));
        if (!rec) {
          removeIntegrations(id);
          stopCommands(id);
          proposals.forgetApp(id);
          emit({ type: 'uninstalled', id, slug: old.storageSlug, lost }, { remote: true });
        } else if (lost.length || rec.activeVersion !== old.activeVersion) {
          stopCommands(id);
          emit({ type: lost.length ? 'permissions' : 'updated', id, slug: old.storageSlug, lost }, { remote: true });
        }
      }
      for (const rec of next.values()) syncIntegrations(rec);
      syncCatalog();
      emit({ type: 'loaded', recovered }, { remote: true });
      return { recovered, remote };
    });
  }

  async function readBundle(id, version, expectedManifest) {
    const bundle = await requireStore().get(DESKTOP, bundleKey(id, version));
    const missingFiles = [expectedManifest.entry, ...expectedManifest.assets].filter((file) => !bundle?.files?.[file]);
    return { bundle, missingFiles };
  }

  async function validateStagedBundle(id, version, expectedManifest) {
    const { bundle, missingFiles } = await readBundle(id, version, expectedManifest);
    if (missingFiles.length) {
      throw new PackageError('unavailable', `The saved copy of "${id}@${version}" is missing files: ${missingFiles.join(', ')}.`, { missingFiles });
    }
    return bundle;
  }

  async function parse(input, unzip) {
    if (input instanceof Uint8Array || input instanceof ArrayBuffer) return parsePackageArchive(input, { unzip });
    return input?.manifest && input?.files ? input : parsePackageFiles(input);
  }

  /** Read a package without installing it, and say what installing would change. */
  async function inspect(input, { unzip } = {}) {
    const parsed = await parse(input, unzip);
    const { manifest, files } = parsed;
    const current = records.get(manifest.id) ?? null;
    const order = current ? compareSemver(manifest.version, current.activeVersion) : 1;
    const before = current ? listPermissions(current.id) : [];
    const handlers = manifest.fileHandlers.flatMap((handler) => handler.extensions);
    const commands = manifestCommands(manifest);
    const oldHandlers = current?.activeManifest.fileHandlers.flatMap((handler) => handler.extensions) ?? [];
    const oldCommands = current ? manifestCommands(current.activeManifest) : [];
    const declared = new Set(commands.map((command) => command.id));
    const html = UTF8_DECODER.decode(decodeStoredFile(files[manifest.entry]));
    const kept = current || !store ? null : await store.get(DESKTOP, KEPT_DATA_PREFIX + await chooseStorageSlug(manifest.id));
    return {
      ...parsed,
      action: !current ? 'install' : order > 0 ? 'update' : order === 0 ? 'same' : 'older',
      currentVersion: current?.activeVersion ?? null,
      permissions: requestedPermissions(manifest).map((id) => {
        const old = before.find((item) => item.id === id);
        return { id, supported: HOST_CAPABILITIES.includes(id), state: old?.state ?? 'undecided', isNew: Boolean(current) && !old };
      }),
      handlers: [...new Set(handlers)].map((extension) => ({ extension, isNew: Boolean(current) && !oldHandlers.includes(extension) })),
      commands: commands.map((command) => ({ ...command, isNew: Boolean(current) && !oldCommands.some((old) => old.id === command.id) })),
      removed: {
        handlers: [...new Set(oldHandlers)].filter((extension) => !handlers.includes(extension)),
        commands: oldCommands.filter((command) => !declared.has(command.id)).map((command) => command.title),
      },
      dataVersionChange: current && manifest.dataVersion !== (current.dataVersion ?? 1) ? { from: current.dataVersion ?? 1, to: manifest.dataVersion } : null,
      keptData: Boolean(kept),
      warnings: [
        ...manifest.fileHandlers.filter((handler) => handler.command && !declared.has(handler.command))
          .map((handler) => `The handler for ${handler.extensions.join(', ')} names a command the package does not have: "${handler.command}".`),
        ...(/<(?:script|link|img)\b[^>]*\b(?:src|href)=["']https?:/i.test(html) ? ['The app refers to files on the internet. Installed apps run offline, so those will not load.'] : []),
      ],
    };
  }

  /**
   * Install a new package or update an existing one with staged validation. `approvedPermissions`
   * is the person's answer from the install dialog. Without it nothing new is granted: whatever
   * the package requests waits as "undecided".
   */
  async function install(input, { unzip, migrateData, approvedPermissions = null, simulateInterruptAt = null } = {}) {
    const s = requireStore();
    const { manifest, files } = await parse(input, unzip);
    const { id, version } = manifest;
    const interrupt = (at) => {
      if (simulateInterruptAt === at) throw new PackageError('unavailable', `Simulated interruption (${at}) of "${id}@${version}".`);
    };
    const requested = requestedPermissions(manifest);
    if (approvedPermissions?.some((permission) => !requested.includes(permission))) {
      throw new PackageError('invalid_args', 'A permission was approved that the package does not request.');
    }

    const record = await exclusive(async () => {
      await requireFresh(id);
      const existing = records.get(id) ?? null;
      if (existing && compareSemver(version, existing.activeVersion) <= 0) {
        throw new PackageError(
          'conflict',
          `Package "${id}" version ${existing.activeVersion} is already installed (cannot install ${version}).`,
        );
      }
      const storageSlug = existing?.storageSlug ?? await chooseStorageSlug(id);
      const time = now();

      // Stage 1: say what is about to happen, then store the new version beside the current one.
      let staged = existing
        ? { ...existing, status: 'updating', stagedVersion: version, dataTouched: false, updatedAt: time }
        : {
            id, storageSlug, status: 'installing', activeVersion: null, previousVersion: null, stagedVersion: version,
            stagedTitle: manifest.title, activeManifest: null, previousManifest: null, grantedPermissions: [], revokedPermissions: [],
            dataVersion: manifest.dataVersion, createdAt: time, updatedAt: time,
          };
      const restage = (change) => { staged = { ...staged, ...change }; return s.set(DESKTOP, recordKey(id), staged); };
      const stage = async () => {
        await restage({});
        await s.set(DESKTOP, bundleKey(id, version), { manifest, files });
        interrupt('staged');

        // Stage 2: read it back before touching the current version or its data.
        await validateStagedBundle(id, version, manifest);

        // Stage 3: every update keeps a copy of the app's data as this version last saw it.
        if (existing) {
          await saveSnapshot(existing, existing.activeVersion);
          interrupt('snapshot');
          if (manifest.dataVersion > (existing.dataVersion ?? 1) && typeof migrateData === 'function') {
            await restage({ dataTouched: true });
            await writeAppKvData(storageSlug, await migrateData(await readAppKvData(storageSlug), existing.dataVersion ?? 1, manifest.dataVersion));
            interrupt('migrated');
          }
        }
      };
      try {
        await stage();
      } catch (err) {
        // The page is still here, so put things back now rather than at the next start.
        if (!simulateInterruptAt) {
          const back = await recover(staged, []).catch(() => null);
          if (back) records.set(id, back); // Its time changed, and the next try compares that with what is stored.
        }
        throw err;
      }

      // Stage 4: one write makes the new version the current one.
      const carried = (list) => (list ?? []).filter((permission) => requested.includes(permission));
      const active = {
        id,
        storageSlug,
        status: 'active',
        activeVersion: version,
        previousVersion: existing ? existing.activeVersion : null,
        stagedVersion: null,
        activeManifest: manifest,
        previousManifest: existing ? existing.activeManifest : null,
        grantedPermissions: approvedPermissions ? [...new Set(approvedPermissions)] : carried(existing?.grantedPermissions),
        revokedPermissions: approvedPermissions
          ? requested.filter((permission) => !approvedPermissions.includes(permission))
          : carried(existing?.revokedPermissions),
        dataVersion: manifest.dataVersion,
        createdAt: existing ? existing.createdAt : time,
        updatedAt: time,
      };
      await s.set(DESKTOP, recordKey(id), active);
      records.set(id, active);
      await sweep(id, [version, active.previousVersion].filter(Boolean)).catch(() => {}); // Leftovers only cost space.
      await s.delete(DESKTOP, KEPT_DATA_PREFIX + storageSlug).catch(() => {});
      if (existing) stopCommands(id);
      syncIntegrations(active);
      syncCatalog();
      return active;
    });
    emit({ type: record.previousVersion ? 'updated' : 'installed', id, slug: record.storageSlug, lost: [] });
    return { ...record };
  }

  /** Another tab may have changed this package a moment ago. Never build on the older record. */
  async function requireFresh(id) {
    const stored = await requireStore().get(DESKTOP, recordKey(id));
    if ((stored?.updatedAt ?? null) !== (records.get(id)?.updatedAt ?? null)) {
      throw new PackageError('conflict', 'This app was changed in another tab. Try again.');
    }
  }

  /** What rolling back would do, so a person can decide with the losses in view. */
  async function planRollback(id) {
    const s = requireStore();
    const current = requireRecord(id);
    if (!current.previousVersion || !current.previousManifest) {
      throw new PackageError('conflict', `Package "${id}" has no previous version to roll back to.`);
    }
    const { missingFiles } = await readBundle(current.id, current.previousVersion, current.previousManifest);
    const snapshot = await s.get(DESKTOP, snapshotKey(current.id, current.previousVersion));
    const older = (current.dataVersion ?? 1) > (current.previousManifest.dataVersion ?? 1);
    const wanted = requestedPermissions(current.previousManifest).filter((permission) => HOST_CAPABILITIES.includes(permission));
    return {
      id: current.id,
      from: current.activeVersion,
      to: current.previousVersion,
      missingFiles,
      missingCapabilities: wanted.filter((permission) => !current.grantedPermissions.includes(permission)),
      snapshotAt: isPlainObject(snapshot?.entries) ? snapshot.savedAt : null,
      // The older version cannot read newer data. Without a snapshot it would start empty.
      data: !older ? 'preserved' : isPlainObject(snapshot?.entries) ? 'restored_snapshot' : 'reset_incompatible',
    };
  }

  /**
   * Roll back an updated package to its previous version. App data stays, unless its format
   * changed: then the snapshot from before the update returns. `restoreData` returns it anyway.
   */
  async function rollback(id, { rollbackData, restoreData = false, allowDataReset = false, simulateInterruptAt = null } = {}) {
    const s = requireStore();
    const outcome = await exclusive(async () => {
      const current = requireRecord(id);
      await requireFresh(current.id);
      const plan = await planRollback(id);
      await validateStagedBundle(current.id, plan.to, current.previousManifest);
      const targetDataVersion = current.previousManifest.dataVersion ?? 1;
      let dataMigration = restoreData && plan.snapshotAt ? 'restored_snapshot' : plan.data;
      if (dataMigration === 'reset_incompatible') {
        if (typeof rollbackData === 'function') dataMigration = 'migrated_down';
        else if (!allowDataReset) {
          throw new PackageError('conflict', `Version ${plan.to} cannot read the data of version ${plan.from}, and there is no saved copy of the older data.`);
        }
      }

      const marked = { ...current, status: 'rolling_back', dataTouched: false, updatedAt: now() };
      await s.set(DESKTOP, recordKey(current.id), marked);
      if (dataMigration !== 'preserved') {
        await saveSnapshot(current, UNDO_SNAPSHOT);
        await s.set(DESKTOP, recordKey(current.id), { ...marked, dataTouched: true });
        if (dataMigration === 'restored_snapshot') await restoreSnapshot(current, plan.to);
        else if (dataMigration === 'migrated_down') {
          await writeAppKvData(current.storageSlug, await rollbackData(await readAppKvData(current.storageSlug), current.dataVersion ?? 1, targetDataVersion));
        } else await writeAppKvData(current.storageSlug, {});
      }
      if (simulateInterruptAt === 'data') throw new PackageError('unavailable', `Simulated interruption of the rollback of "${id}".`);

      const requested = requestedPermissions(current.previousManifest);
      const rolledBack = {
        ...current,
        status: 'active',
        activeVersion: plan.to,
        previousVersion: null,
        stagedVersion: null,
        dataTouched: false,
        activeManifest: current.previousManifest,
        previousManifest: null,
        // The older version did not ask for what the newer one added.
        grantedPermissions: current.grantedPermissions.filter((permission) => requested.includes(permission)),
        revokedPermissions: (current.revokedPermissions ?? []).filter((permission) => requested.includes(permission)),
        dataVersion: targetDataVersion,
        updatedAt: now(),
      };
      await s.set(DESKTOP, recordKey(current.id), rolledBack);
      records.set(current.id, rolledBack);
      stopCommands(current.id);
      await sweep(current.id, [plan.to]).catch(() => {});
      syncIntegrations(rolledBack);
      syncCatalog();
      return { record: rolledBack, dataMigration, missingCapabilities: plan.missingCapabilities, lost: current.grantedPermissions.filter((permission) => !rolledBack.grantedPermissions.includes(permission)) };
    });
    emit({ type: 'rolled-back', id: outcome.record.id, slug: outcome.record.storageSlug, lost: outcome.lost });
    return { ...outcome.record, dataMigration: outcome.dataMigration, missingFiles: [], missingCapabilities: outcome.missingCapabilities };
  }

  async function finishUninstall(record, removeData) {
    const s = requireStore();
    const keptKey = KEPT_DATA_PREFIX + record.storageSlug;
    const prefix = `kv:${record.storageSlug}:`;
    const saved = await s.keys(KV, prefix);
    if (removeData) for (const key of saved) await s.delete(KV, key);
    // Remember whose data stayed, so that another app never inherits it.
    if (!removeData && saved.length) {
      await s.set(DESKTOP, keptKey, { id: record.id, title: record.activeManifest?.title ?? record.id, dataVersion: record.dataVersion ?? 1, savedAt: now() });
    } else await s.delete(DESKTOP, keptKey);
    await sweep(record.id);
    await s.delete(DESKTOP, recordKey(record.id)); // Last: until then a restart picks up here.
  }

  /** Remove an app with its handlers, commands, grants and stored versions. Its data is a choice. */
  async function uninstall(id, { removeData = false, simulateInterruptAt = null } = {}) {
    const s = requireStore();
    const current = await exclusive(async () => {
      const record = requireRecord(id);
      await requireFresh(record.id);
      const leaving = { ...record, status: 'uninstalling', removeData, updatedAt: now() };
      await s.set(DESKTOP, recordKey(record.id), leaving);
      records.delete(record.id);
      removeIntegrations(record.id);
      stopCommands(record.id);
      proposals.forgetApp(record.id);
      syncCatalog();
      if (simulateInterruptAt === 'marked') throw new PackageError('unavailable', `Simulated interruption of uninstalling "${id}".`);
      return leaving;
    });
    // Close its window before deleting data, or the app could save some again.
    emit({ type: 'uninstalled', id: current.id, slug: current.storageSlug, lost: current.grantedPermissions, removeData });
    await exclusive(() => finishUninstall(current, removeData));
  }

  /** Data left by apps that were uninstalled. */
  async function listKeptData() {
    const s = requireStore();
    const out = [];
    for (const key of await s.keys(DESKTOP, KEPT_DATA_PREFIX)) {
      const kept = await s.get(DESKTOP, key);
      if (kept?.id) out.push({ ...kept, slug: key.slice(KEPT_DATA_PREFIX.length) });
    }
    return out;
  }
  function removeKeptData(slug) {
    return exclusive(async () => {
      const s = requireStore();
      if ([...records.values()].some((record) => record.storageSlug === slug)) throw new PackageError('conflict', 'That app is installed again and is using this data.');
      if (!await s.get(DESKTOP, KEPT_DATA_PREFIX + slug)) throw new PackageError('not_found', 'There is no kept data of that app.');
      for (const key of await s.keys(KV, `kv:${slug}:`)) await s.delete(KV, key);
      await s.delete(DESKTOP, KEPT_DATA_PREFIX + slug);
    });
  }

  async function getBundle(id, version = null) {
    const s = requireStore();
    const current = requireRecord(id);
    const targetVersion = version ?? current.activeVersion;
    const bundle = await s.get(DESKTOP, bundleKey(current.id, targetVersion));
    if (!bundle) throw new PackageError('not_found', `Bundle for "${id}@${targetVersion}" not found.`);
    return bundle;
  }

  // Another tab installed, removed or revoked something: read it again and pass the losses on.
  broadcast?.addEventListener?.('message', (event) => {
    if (event.data?.type === 'packages-changed') void load({ remote: true }).catch((err) => console.warn('Could not reload apps', err));
  });

  return {
    load,
    inspect,
    install,
    update: install,
    planRollback,
    rollback,
    uninstall,
    listKeptData,
    removeKeptData,
    grantPermissions,
    setPermission,
    permissionState,
    listPermissions,
    listCommands,
    invokeCommand,
    proposals,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: (id) => (records.has(id) ? { ...records.get(id) } : null),
    getBySlug: (slug) => {
      const record = [...records.values()].find((entry) => entry.storageSlug === slug);
      return record ? { ...record } : null;
    },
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
