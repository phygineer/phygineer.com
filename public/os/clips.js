/*
 * Clip inbox: validates untrusted browser clips, formats them as escaped Markdown with
 * sibling images, deduplicates by clip ID, and stores them under <workspace root>/Inbox/.
 */
import { extension as defaultExtension } from './extension.js';

export const CLIP_VERSION = 1;
export const MAX_URL_LENGTH = 4096;
export const MAX_TITLE_LENGTH = 300;
export const MAX_TEXT_LENGTH = 100_000;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_SEEN_IDS = 500;
const SEEN_STORAGE_KEY = 'phy:clips:seen:v1';

const EXT_BY_MIME = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
});

const ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const TITLE_CONTROL_RE = /[\x00-\x1f\x7f]/g;

function clipError(message, code = 'EINVAL') {
  return Object.assign(new Error(message), { code });
}

function decodeBase64(base64) {
  if (typeof base64 !== 'string' || !base64.length || base64.length % 4 !== 0 || !BASE64_RE.test(base64)) {
    throw clipError('Clip image base64 payload is invalid.');
  }
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const byteLength = (base64.length / 4) * 3 - padding;
  if (byteLength <= 0 || byteLength > MAX_IMAGE_BYTES) {
    throw clipError('Clip image is empty or exceeds the 2 MiB limit.');
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function validateClip(raw) {
  if (!raw || typeof raw !== 'object') throw clipError('Clip payload must be an object.');
  if (raw.v !== CLIP_VERSION) throw clipError(`Unsupported clip version: ${raw.v}.`);
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) throw clipError('Clip ID is invalid.');
  if (typeof raw.url !== 'string') throw clipError('Clip URL must be a string.');

  const trimmedUrl = raw.url.replace(TITLE_CONTROL_RE, '').trim();
  if (!trimmedUrl || trimmedUrl.length > MAX_URL_LENGTH) throw clipError('Clip URL is empty or too long.');
  let parsedUrl;
  try {
    parsedUrl = new URL(trimmedUrl);
  } catch {
    throw clipError('Clip URL is not valid.');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw clipError('Only http and https URLs are allowed in clips.');
  }

  const rawTitle = typeof raw.title === 'string' ? raw.title : '';
  const title = (rawTitle.replace(TITLE_CONTROL_RE, ' ').replace(/\s+/g, ' ').trim() || 'Untitled').slice(0, MAX_TITLE_LENGTH);
  const rawText = typeof raw.text === 'string' ? raw.text : '';
  const text = rawText.replace(/\r\n?/g, '\n').replace(CONTROL_CHARS_RE, '').slice(0, MAX_TEXT_LENGTH);

  if (typeof raw.capturedAt !== 'string' || Number.isNaN(Date.parse(raw.capturedAt))) {
    throw clipError('Clip capturedAt must be a valid ISO timestamp.');
  }
  const capturedAt = new Date(raw.capturedAt).toISOString();

  let image;
  if (raw.image != null) {
    if (typeof raw.image !== 'object') throw clipError('Clip image must be an object.');
    const mime = typeof raw.image.mime === 'string' ? raw.image.mime.split(';')[0].trim().toLowerCase() : '';
    const ext = EXT_BY_MIME[mime];
    if (!ext) throw clipError(`Unsupported clip image MIME type: ${mime || 'unknown'}.`);
    const bytes = decodeBase64(typeof raw.image.base64 === 'string' ? raw.image.base64.replace(/\s+/g, '') : '');
    image = { mime, ext, bytes };
  }

  return { v: CLIP_VERSION, id: raw.id, url: parsedUrl.href, title, text, capturedAt, image };
}

function escapeMarkdownInline(value) {
  return String(value).replace(/[\\`*_{}[\]()#<>!|]/g, '\\$&');
}

function escapeMarkdownUrl(url) {
  return String(url).replace(/[()<>\\\s]/g, (ch) => encodeURIComponent(ch));
}

function escapeUntrustedBlockquote(text) {
  if (!text) return '';
  return text
    .split('\n')
    .map((line) => `> ${line.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\[/g, '\\[').replace(/\]/g, '\\]')}`)
    .join('\n');
}

function slugifyTitle(title) {
  const slug = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return slug || 'clip';
}

function joinInboxPath(root, filename) {
  const normalizedRoot = String(root || '/').replace(/\/+$/, '');
  return `${normalizedRoot}/Inbox/${filename}`;
}

function yamlString(value) {
  return JSON.stringify(String(value)).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

export function formatClipFiles(rawClip, root) {
  const clip = validateClip(rawClip);
  const datePrefix = clip.capturedAt.slice(0, 10);
  const slug = slugifyTitle(clip.title);
  const shortId = clip.id.slice(-12);
  const stem = `${datePrefix}-${slug}-${shortId}`;
  const mdFilename = `${stem}.md`;
  const mdPath = joinInboxPath(root, mdFilename);

  const imageFilename = clip.image ? `${stem}.${clip.image.ext}` : null;
  const imagePath = imageFilename ? joinInboxPath(root, imageFilename) : null;

  const lines = [
    '---',
    `clip_v: ${CLIP_VERSION}`,
    `clip_id: ${yamlString(clip.id)}`,
    `title: ${yamlString(clip.title)}`,
    `url: ${yamlString(clip.url)}`,
    `captured_at: ${yamlString(clip.capturedAt)}`,
    '---',
    '',
    `# ${escapeMarkdownInline(clip.title)}`,
    '',
    `Source: [${escapeMarkdownInline(clip.url)}](${escapeMarkdownUrl(clip.url)})`,
    `Captured: ${clip.capturedAt}`,
  ];

  if (imageFilename) {
    lines.push('', `![Clipped image](./${imageFilename})`);
  }
  if (clip.text) {
    lines.push('', escapeUntrustedBlockquote(clip.text));
  }
  lines.push('');

  return {
    clip,
    mdPath,
    markdown: lines.join('\n'),
    imagePath,
    imageBytes: clip.image?.bytes || null,
    imageMime: clip.image?.mime || null,
  };
}

function createSeenStore(storage) {
  const mem = new Set();
  const load = () => {
    if (!storage) return;
    try {
      const parsed = JSON.parse(storage.getItem(SEEN_STORAGE_KEY) || '[]');
      if (Array.isArray(parsed)) for (const id of parsed) if (typeof id === 'string') mem.add(id);
    } catch { /* ignore corrupt storage */ }
  };
  const save = () => {
    if (!storage) return;
    try {
      const list = Array.from(mem).slice(-MAX_SEEN_IDS);
      storage.setItem(SEEN_STORAGE_KEY, JSON.stringify(list));
    } catch { /* ignore quota errors */ }
  };
  load();
  return {
    has: (id) => mem.has(id),
    add: (id) => {
      mem.add(id);
      if (mem.size > MAX_SEEN_IDS) {
        const first = mem.values().next().value;
        if (first !== undefined) mem.delete(first);
      }
      save();
    },
  };
}

export function createClipInbox({
  extension = defaultExtension,
  docStore,
  workspaces,
  desktopId = null,
  desktopLabel = null,
  storage = globalThis.localStorage,
  notify = null,
} = {}) {
  if (!docStore || typeof docStore.write !== 'function') {
    throw clipError('docStore.write is required.', 'EINVAL');
  }
  if (!workspaces || typeof workspaces.getActive !== 'function' || typeof workspaces.list !== 'function') {
    throw clipError('workspaces.list and workspaces.getActive are required.', 'EINVAL');
  }

  const seen = createSeenStore(storage);
  let unsub = null;

  async function resolveWorkspace(workspaceId) {
    let ws = null;
    if (workspaceId) {
      const all = await workspaces.list();
      ws = Array.isArray(all) ? all.find((w) => w?.id === workspaceId) || null : null;
    }
    if (!ws) ws = await workspaces.getActive();
    if (!ws || !Array.isArray(ws.roots) || ws.roots.length === 0 || typeof ws.roots[0] !== 'string') {
      throw clipError('No active workspace root is available for clip import.', 'ENOWORKSPACE');
    }
    return ws;
  }

  async function importClip(rawClip, { workspaceId } = {}) {
    const ws = await resolveWorkspace(workspaceId);
    const { clip, mdPath, markdown, imagePath, imageBytes, imageMime } = formatClipFiles(rawClip, ws.roots[0]);
    if (seen.has(clip.id)) {
      return { status: 'duplicate', id: clip.id, workspaceId: ws.id };
    }

    try {
      await docStore.write(mdPath, markdown, { expectedRev: null, mime: 'text/markdown' });
    } catch (err) {
      if (err?.code === 'conflict') {
        seen.add(clip.id);
        return { status: 'duplicate', id: clip.id, path: mdPath, workspaceId: ws.id };
      }
      throw err;
    }

    if (imagePath && imageBytes) {
      try {
        await docStore.write(imagePath, imageBytes, { expectedRev: null, mime: imageMime });
      } catch (err) {
        if (err?.code !== 'conflict') throw err;
      }
    }

    seen.add(clip.id);
    notify?.({ type: 'clip.imported', id: clip.id, path: mdPath, imagePath, workspaceId: ws.id });
    return { status: 'imported', id: clip.id, path: mdPath, imagePath, workspaceId: ws.id };
  }

  async function syncPending({ workspaceId } = {}) {
    const info = await extension.info();
    if (!info) return { status: 'no-extension', code: 'ENOEXT', imported: [], duplicates: [] };
    if (!info.methods?.includes('clip.list')) {
      return { status: 'old-extension', code: 'EOLDEXT', imported: [], duplicates: [] };
    }

    const { clips = [] } = await extension.call('clip.list', { v: CLIP_VERSION, desktopId });
    const imported = [];
    const duplicates = [];
    const ackIds = [];

    for (const clip of clips) {
      if (clip?.targetDesktopId && desktopId && clip.targetDesktopId !== desktopId) continue;
      const result = await importClip(clip, { workspaceId: clip?.workspaceId || workspaceId });
      ackIds.push(result.id);
      if (result.status === 'imported') imported.push(result);
      else duplicates.push(result);
    }

    if (ackIds.length > 0 && info.methods?.includes('clip.ack')) {
      await extension.call('clip.ack', { v: CLIP_VERSION, ids: ackIds });
    }
    return { status: 'ok', imported, duplicates };
  }

  async function start() {
    if (typeof extension.on === 'function' && !unsub) {
      unsub = extension.on('clip.added', async (payload) => {
        if (!payload?.clip) return;
        if (payload.targetDesktopId && desktopId && payload.targetDesktopId !== desktopId) return;
        const result = await importClip(payload.clip, { workspaceId: payload.workspaceId }).catch(() => null);
        if (result) {
          const info = await extension.info().catch(() => null);
          if (info?.methods?.includes('clip.ack')) {
            await extension.call('clip.ack', { v: CLIP_VERSION, ids: [result.id] }).catch(() => {});
          }
        }
      });
    }
    const info = await extension.info().catch(() => null);
    if (info?.methods?.includes('desktop.register') && (desktopId || desktopLabel)) {
      await extension.call('desktop.register', { v: 1, desktopId, label: desktopLabel }).catch(() => {});
    }
    return syncPending();
  }

  function stop() {
    unsub?.();
    unsub = null;
  }

  return { importClip, syncPending, start, stop };
}
