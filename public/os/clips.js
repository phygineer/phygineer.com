/*
 * Clip inbox: validates untrusted browser clips, formats them as escaped Markdown with
 * sibling images or files, deduplicates by clip ID, and stores them under <workspace root>/Inbox/.
 * Tab sets go to <workspace root>/Tab sets/. A clip for a project that is not there any more waits
 * until the person chooses another one: it is never put somewhere else on its own.
 * list({ workspaceId }) reads a project's clips back as
 *   { id, path, title, url, capturedAt, workspaceId, kind, content, source, file }
 */
import { extension as defaultExtension } from './extension.js';
import { withStorageLock } from './storage-lock.js';

export const CLIP_VERSION = 1;
export const MAX_URL_LENGTH = 4096;
export const MAX_TITLE_LENGTH = 300;
export const MAX_TEXT_LENGTH = 100_000;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_FILE_BYTES = 12 * 1024 * 1024;
export const MAX_TABS = 100;
export const CLIP_KINDS = Object.freeze(['page', 'selection', 'link', 'download', 'tabs']);
export const TAB_SET_FORMAT = 'phygineer-tabs@1';
const MAX_SEEN_IDS = 500;
const SEEN_STORAGE_KEY = 'phy:clips:seen:v1';

const EXT_BY_MIME = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
});

export const TAB_SETS_FOLDER = 'Tab sets';
const ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const TITLE_CONTROL_RE = /[\x00-\x1f\x7f]/g;

function clipError(message, code = 'EINVAL') {
  return Object.assign(new Error(message), { code });
}

function decodeBase64(base64, maxBytes = MAX_IMAGE_BYTES, what = 'image') {
  if (typeof base64 !== 'string' || !base64.length || base64.length % 4 !== 0 || !BASE64_RE.test(base64)) {
    throw clipError(`Clip ${what} base64 payload is invalid.`);
  }
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const byteLength = (base64.length / 4) * 3 - padding;
  if (byteLength <= 0 || byteLength > maxBytes) {
    throw clipError(`Clip ${what} is empty or exceeds the ${maxBytes / 1024 / 1024} MiB limit.`);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function validateUrl(raw) {
  if (typeof raw !== 'string') throw clipError('Clip URL must be a string.');
  const trimmed = raw.replace(TITLE_CONTROL_RE, '').trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) throw clipError('Clip URL is empty or too long.');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw clipError('Clip URL is not valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw clipError('Only http and https URLs are allowed in clips.');
  }
  return parsed.href;
}

const cleanTitle = (raw) =>
  ((typeof raw === 'string' ? raw : '').replace(TITLE_CONTROL_RE, ' ').replace(/\s+/g, ' ').trim() || 'Untitled').slice(0, MAX_TITLE_LENGTH);

/** Web pages of a tab set. Anything else in the list is left out. */
export function cleanTabs(raw) {
  const tabs = [];
  for (const tab of Array.isArray(raw) ? raw : []) {
    let url;
    try { url = validateUrl(tab?.url); } catch { continue; }
    if (!tabs.some((item) => item.url === url)) tabs.push({ title: cleanTitle(tab.title), url });
    if (tabs.length === MAX_TABS) break;
  }
  return tabs;
}

function safeFileName(raw) {
  const name = String(raw ?? '').split(/[\\/]/).pop().replace(/[\p{Cc}\p{Cf}<>:"|?*#%]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '');
  const dot = name.lastIndexOf('.');
  const end = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
  return (name.slice(0, name.length - end.length).slice(0, 100) || 'file') + end;
}

export function validateClip(raw) {
  if (!raw || typeof raw !== 'object') throw clipError('Clip payload must be an object.');
  if (raw.v !== CLIP_VERSION) throw clipError(`Unsupported clip version: ${raw.v}.`);
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) throw clipError('Clip ID is invalid.');
  const url = validateUrl(raw.url);
  const title = cleanTitle(raw.title);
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

  // Version 1.1 of the extension did not say what a clip is.
  const kind = CLIP_KINDS.includes(raw.kind) ? raw.kind : text ? 'selection' : 'page';
  const clip = { v: CLIP_VERSION, id: raw.id, url, title, text, capturedAt, image, kind };
  if (raw.source?.url) clip.source = { url: validateUrl(raw.source.url), title: cleanTitle(raw.source.title) };
  if (kind === 'download') {
    const mime = typeof raw.file?.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(raw.file.mime) ? raw.file.mime : 'application/octet-stream';
    clip.file = { name: safeFileName(raw.file?.name), mime };
  }
  if (kind === 'tabs') {
    clip.tabs = cleanTabs(raw.tabs);
    if (!clip.tabs.length) throw clipError('A tab set needs at least one web page.');
  }
  return clip;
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
    .map((line) => `> ${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\[\]]/g, '\\$&')}`)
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

/** The tab set as it is kept in a project. */
export function formatTabSet(rawClip, root) {
  const clip = validateClip({ ...rawClip, kind: 'tabs' });
  const name = `${clip.capturedAt.slice(0, 10)}-${slugifyTitle(clip.title)}-${clip.id.slice(-12)}.tabs.json`;
  const data = { format: TAB_SET_FORMAT, id: clip.id, title: clip.title, savedAt: clip.capturedAt, tabs: clip.tabs };
  return { clip, path: `${String(root || '/').replace(/\/+$/, '')}/${TAB_SETS_FOLDER}/${name}`, text: `${JSON.stringify(data, null, 2)}\n` };
}

export function parseTabSet(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw clipError('This tab set is damaged.'); }
  if (data?.format !== TAB_SET_FORMAT) throw clipError('This file is not a tab set.');
  return { id: String(data.id ?? ''), title: cleanTitle(data.title), savedAt: String(data.savedAt ?? ''), tabs: cleanTabs(data.tabs) };
}

/** Read a clip back from its Markdown file. Null when the file is something else. */
export function parseClipFile(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(markdown));
  if (!match) return null;
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const [, key, value] = /^([a-z_]+):\s*(.*)$/.exec(line) ?? [];
    if (!key) continue;
    try { meta[key] = JSON.parse(value); } catch { meta[key] = value; }
  }
  if (!meta.clip_id || !meta.url) return null;
  const quoted = match[2].split(/\r?\n/).filter((line) => line.startsWith('>')).map((line) => line.replace(/^> ?/, ''));
  return {
    id: String(meta.clip_id),
    title: String(meta.title ?? 'Untitled'),
    url: String(meta.url),
    capturedAt: String(meta.captured_at ?? ''),
    workspaceId: meta.workspace_id ? String(meta.workspace_id) : null,
    kind: CLIP_KINDS.includes(meta.kind) ? meta.kind : quoted.length ? 'selection' : 'page',
    content: quoted.join('\n').replace(/\\([\\[\]])/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'),
    source: meta.source_url ? { url: String(meta.source_url), title: String(meta.source_title ?? '') } : null,
    file: meta.file ? String(meta.file) : null,
  };
}

export function formatClipFiles(rawClip, root, { workspaceId = null } = {}) {
  const clip = validateClip(rawClip);
  const datePrefix = clip.capturedAt.slice(0, 10);
  const slug = slugifyTitle(clip.title);
  const shortId = clip.id.slice(-12);
  const stem = `${datePrefix}-${slug}-${shortId}`;
  const mdFilename = `${stem}.md`;
  const mdPath = joinInboxPath(root, mdFilename);

  const imageFilename = clip.image ? `${stem}.${clip.image.ext}` : null;
  const imagePath = imageFilename ? joinInboxPath(root, imageFilename) : null;
  const fileName = clip.file ? `${datePrefix}-${shortId}-${clip.file.name}` : null;

  const lines = [
    '---',
    `clip_v: ${CLIP_VERSION}`,
    `clip_id: ${yamlString(clip.id)}`,
    `title: ${yamlString(clip.title)}`,
    `url: ${yamlString(clip.url)}`,
    `captured_at: ${yamlString(clip.capturedAt)}`,
    `kind: ${clip.kind}`,
    ...(workspaceId ? [`workspace_id: ${yamlString(workspaceId)}`] : []),
    ...(clip.source ? [`source_url: ${yamlString(clip.source.url)}`, `source_title: ${yamlString(clip.source.title)}`] : []),
    ...(fileName ? [`file: ${yamlString(fileName)}`] : []),
    '---',
    '',
    `# ${escapeMarkdownInline(clip.title)}`,
    '',
    `Source: [${escapeMarkdownInline(clip.url)}](${escapeMarkdownUrl(clip.url)})`,
    ...(clip.source ? [`Found on: [${escapeMarkdownInline(clip.source.title === 'Untitled' ? clip.source.url : clip.source.title)}](${escapeMarkdownUrl(clip.source.url)})`] : []),
    `Captured: ${clip.capturedAt}`,
  ];
  if (fileName) lines.push('', `File: [${escapeMarkdownInline(clip.file.name)}](./${encodeURIComponent(fileName)})`);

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
    filePath: fileName ? joinInboxPath(root, fileName) : null,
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
    has: (id) => {
      load(); // Another tab may have saved it meanwhile.
      return mem.has(id);
    },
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

/**
 * currentProject(): the project of this tab, for clips from an extension too old to name one.
 * notify({ type: 'clip.imported' | 'clip.waiting', ... }) hears what happened.
 */
export function createClipInbox({
  extension = defaultExtension,
  docStore,
  workspaces,
  currentProject = () => workspaces.getActive(),
  desktopId = null,
  desktopLabel = null,
  storage = globalThis.localStorage,
  notify = null,
  makeId = () => globalThis.crypto.randomUUID(),
  now = () => new Date().toISOString(),
} = {}) {
  if (!docStore || typeof docStore.write !== 'function') {
    throw clipError('docStore.write is required.', 'EINVAL');
  }
  if (!workspaces || typeof workspaces.getActive !== 'function' || typeof workspaces.list !== 'function') {
    throw clipError('workspaces.list and workspaces.getActive are required.', 'EINVAL');
  }

  const seen = createSeenStore(storage);
  const waiting = new Map(); // id -> { id, title, url, kind, workspaceName, reason, message, raw }
  const listeners = new Set();
  let stops = [];
  let announced = '';

  const emit = () => { for (const fn of listeners) fn(); };
  const usable = (ws) => (ws && typeof ws.roots?.[0] === 'string' ? ws : null);
  const findProject = async (id) => usable((await workspaces.list()).find((ws) => ws?.id === id));

  /** Keep a clip for the person to decide about. It stays in the extension until then. */
  function hold(raw, reason, message = '') {
    const id = String(raw?.id ?? '');
    const isNew = !waiting.has(id);
    const text = (value) => (typeof value === 'string' ? value.slice(0, MAX_TITLE_LENGTH) : '');
    const item = { id, title: text(raw?.title) || 'Untitled', url: text(raw?.url), kind: raw?.kind ?? 'page', workspaceName: text(raw?.workspaceName), reason, message };
    waiting.set(id, { ...item, raw });
    emit();
    if (isNew) notify?.({ type: 'clip.waiting', ...item });
    return { status: 'waiting', reason, id };
  }

  async function writeNew(path, data, mime) {
    try {
      await docStore.write(path, data, { expectedRev: null, mime });
      return true;
    } catch (err) {
      if (err?.code === 'conflict') return false; // Written by an earlier try, or by another tab.
      throw err;
    }
  }

  /**
   * Put a clip into a project: the one given, else the one it names, else this tab's. If it names a
   * project that is gone, or says that it needs one, the answer is { status: 'waiting' }.
   */
  function importClip(raw, { workspaceId = null } = {}) {
    return withStorageLock('clips', async () => {
      const wanted = workspaceId ?? raw?.workspaceId ?? null;
      const ws = wanted ? await findProject(wanted) : raw?.needsDestination ? null : usable(await currentProject());
      const clip = validateClip(raw);
      if (seen.has(clip.id)) return { status: 'duplicate', id: clip.id, workspaceId: ws?.id ?? null };
      if (!ws) return hold(raw, wanted ? 'gone' : 'choose');

      const root = ws.roots[0];
      let path, imagePath = null, filePath = null, isNew;
      if (clip.kind === 'tabs') {
        const set = formatTabSet(raw, root);
        path = set.path;
        isNew = await writeNew(path, set.text, 'application/json');
      } else {
        const files = formatClipFiles(raw, root, { workspaceId: ws.id });
        ({ mdPath: path, imagePath, filePath } = files);
        // The note comes last, so that a note which is there always has its files.
        if (imagePath) await writeNew(imagePath, files.imageBytes, files.imageMime);
        if (filePath) {
          const { base64 } = await extension.call('clip.file', { id: clip.id });
          await writeNew(filePath, decodeBase64(base64, MAX_FILE_BYTES, 'file'), clip.file.mime);
        }
        isNew = await writeNew(path, files.markdown, 'text/markdown');
      }
      seen.add(clip.id);
      if (waiting.delete(clip.id)) emit();
      if (!isNew) return { status: 'duplicate', id: clip.id, path, workspaceId: ws.id };
      const result = { id: clip.id, kind: clip.kind, path, imagePath, filePath, workspaceId: ws.id };
      notify?.({ type: 'clip.imported', ...result, title: clip.title, workspaceName: ws.name });
      emit();
      return { status: 'imported', ...result };
    });
  }

  async function ack(ids) {
    const info = ids.length ? await extension.info() : null;
    if (info?.methods?.includes('clip.ack')) await extension.call('clip.ack', { v: CLIP_VERSION, ids });
  }

  /** Import one clip from the extension. A bad one waits for the person and does not stop the others. */
  const receive = (raw, options) => importClip(raw, options).catch((err) => hold(raw, 'error', err.message));

  let syncing = Promise.resolve();
  function syncPending({ workspaceId } = {}) {
    const run = syncing.then(async () => {
      const info = await extension.info();
      if (!info) return { status: 'no-extension', code: 'ENOEXT', imported: [], duplicates: [], waiting: [] };
      if (!info.methods?.includes('clip.list')) {
        return { status: 'old-extension', code: 'EOLDEXT', imported: [], duplicates: [], waiting: [] };
      }
      const { clips = [] } = await extension.call('clip.list', { v: CLIP_VERSION, desktopId, kinds: CLIP_KINDS });
      const mine = clips.filter((clip) => !clip?.targetDesktopId || !desktopId || clip.targetDesktopId === desktopId);
      const results = [];
      for (const clip of mine) results.push(await receive(clip, { workspaceId: clip?.workspaceId || workspaceId }));
      await ack(results.filter((result) => result.status !== 'waiting').map((result) => result.id));
      // What another tab has dealt with is not waiting any more.
      const ids = new Set(mine.map((clip) => String(clip?.id ?? '')));
      const before = waiting.size;
      for (const id of [...waiting.keys()]) if (!ids.has(id)) waiting.delete(id);
      if (waiting.size !== before) emit();
      const of = (status) => results.filter((result) => result.status === status);
      return { status: 'ok', imported: of('imported'), duplicates: of('duplicate'), waiting: of('waiting') };
    });
    syncing = run.catch(() => {});
    return run;
  }

  /** Tell the extension which project this tab has open, and which others there are. */
  async function announce() {
    const info = await extension.info().catch(() => null);
    if (!info?.methods?.includes('desktop.projects')) return;
    const projects = (await workspaces.list()).filter(usable).map(({ id, name }) => ({ id, name }));
    const params = { v: 1, desktopId, label: desktopLabel, workspaceId: (await currentProject())?.id ?? null, projects };
    const text = JSON.stringify(params);
    if (text === announced) return;
    announced = text;
    await extension.call('desktop.projects', params).catch(() => { announced = ''; });
  }

  async function start() {
    if (!stops.length) {
      if (typeof extension.on === 'function') {
        stops.push(extension.on('clip.added', async (payload) => {
          if (!payload?.clip) return;
          if (payload.targetDesktopId && desktopId && payload.targetDesktopId !== desktopId) return;
          const result = await receive(payload.clip, { workspaceId: payload.workspaceId });
          if (result.status !== 'waiting') await ack([result.id]).catch(() => {});
        }));
      }
      if (typeof workspaces.subscribe === 'function') {
        stops.push(workspaces.subscribe(({ reason }) => {
          if (reason === 'update') return; // Saved window positions.
          void announce().catch(() => {});
          void syncPending().catch(() => {});
        }));
      }
    }
    const info = await extension.info().catch(() => null);
    if (info?.methods?.includes('desktop.register') && (desktopId || desktopLabel)) {
      await extension.call('desktop.register', { v: 1, desktopId, label: desktopLabel }).catch(() => {});
    }
    await announce().catch(() => {});
    return syncPending();
  }

  function stop() {
    for (const end of stops) end();
    stops = [];
    announced = '';
  }

  async function filesIn(workspaceId, folder, pattern, parse) {
    const ws = await findProject(workspaceId);
    if (!ws) return [];
    const out = [];
    let cursor = null;
    do {
      let page;
      try {
        page = await docStore.list(`${ws.roots[0].replace(/\/+$/, '')}/${folder}`, { cursor, limit: 100 });
      } catch (err) {
        if (err?.code === 'not_found') break; // Nothing was clipped here yet.
        throw err;
      }
      for (const file of page.items) {
        if (file.type === 'folder' || !pattern.test(file.path)) continue;
        try {
          const found = parse(new TextDecoder().decode((await docStore.read(file.path)).bytes));
          if (found) out.push({ ...found, path: file.path, workspaceId: ws.id });
        } catch { /* Someone changed that file into something else. */ }
      }
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }

  return {
    importClip,
    syncPending,
    start,
    stop,
    /** Clips the person has to decide about: reason 'choose', 'gone' or 'error'. */
    waiting: () => [...waiting.values()].map(({ raw: _, ...item }) => item),
    async resolve(id, workspaceId) {
      const item = waiting.get(id);
      if (!item) throw clipError('That clip is not waiting any more.', 'ENOENT');
      const result = await importClip(item.raw, { workspaceId });
      if (result.status !== 'waiting') await ack([id]);
      return result;
    },
    async discard(id) {
      await ack([id]);
      waiting.delete(id);
      emit();
    },
    /** Save something without the extension: { kind, url, title, text } or { kind: 'tabs', title, tabs }. */
    add(draft, workspaceId) {
      return importClip({ v: CLIP_VERSION, id: makeId(), capturedAt: now(), ...draft, url: draft.url || draft.tabs?.[0]?.url }, { workspaceId });
    },
    /** A project's clips, newest first. */
    list: async ({ workspaceId }) => (await filesIn(workspaceId, 'Inbox', /\.md$/i, parseClipFile)).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)),
    listTabSets: async ({ workspaceId }) => (await filesIn(workspaceId, TAB_SETS_FOLDER, /\.tabs\.json$/i, parseTabSet)).sort((a, b) => b.savedAt.localeCompare(a.savedAt)),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
