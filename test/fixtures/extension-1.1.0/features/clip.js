/*
 * clip: validates, bounds, and queues user-triggered page clips in the Phygineer extension.
 * Page content is untrusted data: URLs, text, and images are strictly validated and size-bounded.
 */
export const CLIP_VERSION = 1;
export const MAX_URL_LENGTH = 4096;
export const MAX_TITLE_LENGTH = 300;
export const MAX_TEXT_LENGTH = 100_000;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_PENDING_CLIPS = 50;

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const TITLE_CONTROL_RE = /[\x00-\x1f\x7f]/g;
const ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function clipError(message, code = 'EINVAL') {
  return Object.assign(new Error(message), { code });
}

export function decodedBase64Length(base64) {
  if (typeof base64 !== 'string' || !base64.length || base64.length % 4 !== 0 || !BASE64_RE.test(base64)) {
    return -1;
  }
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length / 4) * 3 - padding;
}

export function validateClipUrl(rawUrl) {
  if (typeof rawUrl !== 'string') throw clipError('Clip URL must be a string.');
  const trimmed = rawUrl.replace(TITLE_CONTROL_RE, '').trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) throw clipError('Clip URL is empty or too long.');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw clipError('Clip URL is not valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw clipError('Only http and https pages can be clipped.');
  }
  return parsed.href;
}

export function sanitizeTitle(rawTitle) {
  if (typeof rawTitle !== 'string') return 'Untitled';
  const cleaned = rawTitle.replace(TITLE_CONTROL_RE, ' ').replace(/\s+/g, ' ').trim();
  return (cleaned || 'Untitled').slice(0, MAX_TITLE_LENGTH);
}

export function sanitizeText(rawText) {
  if (typeof rawText !== 'string') return '';
  return rawText
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS_RE, '')
    .slice(0, MAX_TEXT_LENGTH);
}

export function validateClipImage(image) {
  if (image == null) return undefined;
  if (typeof image !== 'object') throw clipError('Clip image must be an object.');
  const mime = typeof image.mime === 'string' ? image.mime.split(';')[0].trim().toLowerCase() : '';
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    throw clipError(`Unsupported image type: ${mime || 'unknown'}.`);
  }
  const base64 = typeof image.base64 === 'string' ? image.base64.replace(/\s+/g, '') : '';
  const byteLength = decodedBase64Length(base64);
  if (byteLength <= 0 || byteLength > MAX_IMAGE_BYTES) {
    throw clipError('Clip image is empty or exceeds the 2 MiB limit.');
  }
  return { mime, base64 };
}

export function normalizeClip(raw, { generateId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
  if (!raw || typeof raw !== 'object') throw clipError('Clip payload must be an object.');
  const id = raw.id != null ? String(raw.id) : generateId();
  if (!ID_RE.test(id)) throw clipError('Clip ID is invalid.');

  const url = validateClipUrl(raw.url);
  const title = sanitizeTitle(raw.title);
  const text = sanitizeText(raw.text);
  const image = validateClipImage(raw.image);

  const capturedAt = typeof raw.capturedAt === 'string' && !Number.isNaN(Date.parse(raw.capturedAt))
    ? new Date(raw.capturedAt).toISOString()
    : now();

  const clip = { v: CLIP_VERSION, id, url, title, text, capturedAt };
  if (image) clip.image = image;
  return clip;
}

export function enqueuePendingClip(queue, entry, maxItems = MAX_PENDING_CLIPS) {
  const list = Array.isArray(queue) ? queue.slice() : [];
  if (list.some((item) => item?.clip?.id === entry?.clip?.id)) return list;
  list.push(entry);
  if (list.length > maxItems) return list.slice(list.length - maxItems);
  return list;
}

export function filterPendingClips(queue, { desktopId } = {}) {
  if (!Array.isArray(queue)) return [];
  return queue
    .filter((entry) => entry?.clip && (!entry.targetDesktopId || !desktopId || entry.targetDesktopId === desktopId))
    .map((entry) => ({
      ...entry.clip,
      ...(entry.targetDesktopId ? { targetDesktopId: entry.targetDesktopId } : {}),
      ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
    }));
}

export function ackPendingClips(queue, ids) {
  if (!Array.isArray(queue)) return [];
  const acked = new Set(Array.isArray(ids) ? ids.map(String) : []);
  return queue.filter((entry) => !acked.has(entry?.clip?.id));
}
