/*
 * Bounded ZIP preview, extract and create for Archive Manager.
 * Rejects traversal, absolute paths, unsafe names, oversized archives and
 * zip bombs. Collision policy and cancellation are explicit. Pure module.
 */
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const DRIVE_LETTER_RE = /^[a-zA-Z]:/;
const UNSAFE_NAMES = new Set(['.', '..', 'con', 'prn', 'aux', 'nul']);

export const ARCHIVE_FILES_MAX = 500;
export const ARCHIVE_EXPANDED_MAX = 50 * 1024 * 1024;
export const ARCHIVE_ENTRY_MAX = 8 * 1024 * 1024;
export const ARCHIVE_COMPRESSED_MAX = 20 * 1024 * 1024;

export class ArchiveError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
  }
}

export function isUnsafeZipName(rawName) {
  if (typeof rawName !== 'string' || !rawName) return true;
  if (CONTROL_CHAR_RE.test(rawName) || rawName.includes('\\')) return true;
  if (rawName.startsWith('/') || DRIVE_LETTER_RE.test(rawName)) return true;
  const segments = rawName.split('/');
  for (const seg of segments) {
    if (!seg) continue;
    if (seg === '.' || seg === '..') return true;
    if (UNSAFE_NAMES.has(seg.toLowerCase())) return true;
    if (seg.endsWith('.') || seg.endsWith(' ')) return true;
  }
  return false;
}

export function normalizeZipEntryPath(rawName) {
  if (typeof rawName !== 'string' || !rawName) {
    throw new ArchiveError('invalid_args', 'ZIP entry name is required.');
  }
  if (isUnsafeZipName(rawName)) {
    throw new ArchiveError('invalid_args', `Unsafe ZIP path: ${rawName}`);
  }
  const segments = rawName.split('/').filter((seg) => seg && seg !== '.');
  if (segments.length === 0) {
    throw new ArchiveError('invalid_args', 'ZIP directory entries are ignored.');
  }
  return segments.join('/');
}

export function uniqueExtractName(name, used) {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const slash = name.lastIndexOf('/');
  const dir = slash === -1 ? '' : name.slice(0, slash + 1);
  const base = slash === -1 ? name : name.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  let i = 2;
  let next = `${dir}${stem} (${i})${ext}`;
  while (used.has(next)) {
    i += 1;
    next = `${dir}${stem} (${i})${ext}`;
  }
  used.add(next);
  return next;
}

/**
 * Inspect unzipped entries (path -> Uint8Array) and return a safe preview list.
 * Directory entries (trailing slash) are skipped. Unsafe names throw.
 */
export function inspectZipEntries(files, { maxFiles = ARCHIVE_FILES_MAX, maxExpanded = ARCHIVE_EXPANDED_MAX } = {}) {
  const entries = files instanceof Map ? [...files.entries()] : Object.entries(files || {});
  if (entries.length > maxFiles) {
    throw new ArchiveError('too_large', `Archive has ${entries.length} entries (max ${maxFiles}).`);
  }
  const out = [];
  let expanded = 0;
  for (const [rawName, bytes] of entries) {
    if (typeof rawName === 'string' && rawName.endsWith('/')) continue;
    const path = normalizeZipEntryPath(rawName);
    const size = bytes?.byteLength ?? (typeof bytes === 'string' ? bytes.length : 0);
    if (size > ARCHIVE_ENTRY_MAX) {
      throw new ArchiveError('too_large', `Entry "${path}" exceeds ${ARCHIVE_ENTRY_MAX} bytes.`);
    }
    expanded += size;
    if (expanded > maxExpanded) {
      throw new ArchiveError('too_large', `Expanded archive exceeds ${maxExpanded} bytes.`);
    }
    out.push({ path, size, directory: false });
  }
  return { entries: out, expandedBytes: expanded, fileCount: out.length };
}

export function planZipExtract(files, { destination = '', existing = [], selected = null, maxFiles = ARCHIVE_FILES_MAX } = {}) {
  const inspected = inspectZipEntries(files, { maxFiles });
  const selectedSet = selected ? new Set(selected) : null;
  const used = new Set(existing.map((name) => String(name)));
  const destPrefix = destination ? `${String(destination).replace(/\/+$/, '')}/` : '';
  const plan = [];
  for (const entry of inspected.entries) {
    if (selectedSet && !selectedSet.has(entry.path)) continue;
    const renamed = uniqueExtractName(entry.path, used);
    plan.push({
      from: entry.path,
      to: destPrefix + renamed,
      size: entry.size,
      renamed: renamed !== entry.path,
    });
  }
  return { ...inspected, plan };
}

export async function extractZipEntries(files, writeFile, { destination, existing, selected, signal } = {}) {
  const { plan } = planZipExtract(files, { destination, existing, selected });
  const written = [];
  for (const item of plan) {
    if (signal?.aborted) throw new ArchiveError('cancelled', 'Extract was cancelled.');
    const content = files instanceof Map ? files.get(item.from) : files[item.from];
    await writeFile(item.to, content);
    written.push(item);
  }
  return written;
}

export function assertCreateSources(paths) {
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new ArchiveError('invalid_args', 'Select at least one file to archive.');
  }
  if (paths.length > ARCHIVE_FILES_MAX) {
    throw new ArchiveError('too_large', `Too many files (max ${ARCHIVE_FILES_MAX}).`);
  }
  const out = [];
  const seen = new Set();
  for (const raw of paths) {
    const path = normalizeZipEntryPath(String(raw).replace(/^\/+/, ''));
    if (seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}
