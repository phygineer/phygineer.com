/**
 * Research helpers for the PDF Studio iframe (opaque origin, no ES imports).
 * Keep in sync with public/os/citations.js and public/os/research.js.
 */
(() => {
  'use strict';
  const PHY_DOC_SCHEME = 'phy-doc:';
  const LABEL_ESCAPE = /[[\]\\]/g;
  const MAX_CONTEXT_CHARS = 12_000;
  const MAX_EXCERPT_CHARS = 4_000;
  const MEDIA_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp|mp3|wav|m4a|ogg|flac|aac|mp4|webm|mov|m4v)$/i;
  const PDF_EXT = /\.pdf$/i;

  function asPath(raw) {
    const value = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!value || value.includes('..') || value.startsWith('/') || /[\0\n\r]/.test(value)) return null;
    return value;
  }
  function encodePhyDocPath(path) {
    const value = asPath(path);
    if (!value) throw Object.assign(new Error('Citation path is invalid'), { code: 'invalid_args' });
    return encodeURIComponent(value);
  }
  function escapeCitationLabel(label) {
    return String(label ?? '').replace(LABEL_ESCAPE, '\\$&').replace(/\n/g, ' ').trim() || 'source';
  }
  function formatPhyDocHref(path, { page } = {}) {
    const href = `${PHY_DOC_SCHEME}${encodePhyDocPath(path)}`;
    const n = page == null || page === '' ? null : Number(page);
    if (n == null) return href;
    if (!Number.isInteger(n) || n < 1) throw Object.assign(new Error('Citation page must be a 1-based integer'), { code: 'invalid_args' });
    return `${href}#page=${n}`;
  }
  function formatCitation(label, path, page) {
    return `[${escapeCitationLabel(label)}](${formatPhyDocHref(path, { page })})`;
  }

  function normalizePdfPages(input) {
    if (Array.isArray(input)) {
      return input
        .map((item, i) => {
          if (item == null) return null;
          if (typeof item === 'string') return { page: i + 1, text: item };
          const page = Number(item.page ?? i + 1);
          if (!Number.isInteger(page) || page < 1) return null;
          return { page, text: typeof item.text === 'string' ? item.text : '' };
        })
        .filter(Boolean)
        .sort((a, b) => a.page - b.page);
    }
    if (input && typeof input === 'object' && Array.isArray(input.pages) && typeof input.pages[0] === 'object') {
      return normalizePdfPages(input.pages);
    }
    if (input && typeof input === 'object' && typeof input.text === 'string') {
      return [{ page: 1, text: input.text }];
    }
    return [];
  }
  function boundText(text, maxChars = MAX_EXCERPT_CHARS) {
    const value = String(text || '');
    const limit = Math.max(0, Number(maxChars) || 0);
    if (value.length <= limit) return { text: value, truncated: false, chars: value.length };
    return { text: value.slice(0, limit), truncated: true, chars: limit };
  }
  function excerptContextItem({
    kind = 'excerpt', workspaceId, path, revision, page, range, text = '', label, maxChars = MAX_EXCERPT_CHARS,
  } = {}) {
    if (kind !== 'file' && kind !== 'excerpt') {
      throw Object.assign(new Error('Context kind must be file or excerpt'), { code: 'invalid_args' });
    }
    if (!path) throw Object.assign(new Error('Context path is required'), { code: 'invalid_args' });
    const bounded = boundText(text, kind === 'file' ? MAX_CONTEXT_CHARS : maxChars);
    const item = {
      kind, workspaceId, path: String(path).replace(/^\/+/, ''), revision: revision ?? null, label: label || String(path),
    };
    if (page != null) item.page = Number(page);
    if (range && (range.from != null || range.start != null)) {
      item.range = { from: Number(range.from ?? range.start), to: Number(range.to ?? range.end ?? range.from ?? range.start) };
    }
    if (bounded.text) item.text = bounded.text;
    if (bounded.truncated) item.truncated = true;
    return item;
  }
  function pageRangeContext({ pages, fromPage, toPage, maxChars = MAX_CONTEXT_CHARS, workspaceId, path, revision, label } = {}) {
    const list = normalizePdfPages(pages);
    const start = fromPage == null ? (list[0]?.page ?? 1) : Number(fromPage);
    const end = toPage == null ? (list.at(-1)?.page ?? start) : Number(toPage);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
      throw Object.assign(new Error('Page range must be 1-based inclusive integers'), { code: 'invalid_args' });
    }
    const selected = list.filter((p) => p.page >= start && p.page <= end);
    const parts = [];
    let used = 0;
    let truncated = false;
    for (const p of selected) {
      let chunk = p.text || '';
      if (used + chunk.length > maxChars) {
        chunk = chunk.slice(0, Math.max(0, maxChars - used));
        truncated = true;
      }
      parts.push({ page: p.page, text: chunk });
      used += chunk.length;
      if (truncated) break;
    }
    const preview = parts.map((p) => `--- page ${p.page} ---\n${p.text}`).join('\n\n');
    const item = excerptContextItem({
      kind: 'excerpt', workspaceId, path, revision, page: start, range: { from: start, to: end },
      text: preview, label: label || `${path || 'PDF'} pp. ${start}–${end}`, maxChars,
    });
    return {
      item, pages: parts, chars: used, truncated: truncated || Boolean(item.truncated),
      preview: item.text || '', citation: path ? formatCitation(item.label, path, start) : '',
    };
  }
  function clipTitle(clip) {
    return String(clip?.title || clip?.name || 'Untitled').slice(0, 300);
  }
  function sourceFromClip(clip, extras = {}) {
    const capturedAt = clip?.capturedAt || clip?.captured_at || null;
    return {
      kind: 'clip', id: clip?.id || clip?.clip_id, title: clipTitle(clip), url: clip?.url || '',
      capturedAt, provenance: clip?.url ? `Clipped from ${clip.url}` : 'Browser clip',
      path: extras.path || clip?.mdPath || clip?.path || null, filed: Boolean(extras.filed),
    };
  }
  function sourceFromPdf(file, extras = {}) {
    return {
      kind: 'pdf', id: extras.id || file?.path || file?.name, title: file?.name || file?.path || 'PDF',
      url: extras.url || '', capturedAt: extras.capturedAt || file?.updatedAt || null,
      provenance: extras.provenance || (extras.url ? `Imported from ${extras.url}` : 'Imported PDF'),
      path: file?.path || extras.path || null, filed: Boolean(extras.filed),
    };
  }
  function listSourceInbox({ clips = [], pdfs = [], filed = [] } = {}) {
    const items = [...clips.map((c) => sourceFromClip(c)), ...pdfs.map((p) => sourceFromPdf(p, typeof p === 'object' ? p : {}))];
    const filedSet = new Set(filed.map((p) => String(p)));
    for (const item of items) {
      if (item.path && filedSet.has(item.path)) item.filed = true;
    }
    items.sort((a, b) => String(b.capturedAt || '').localeCompare(String(a.capturedAt || '')));
    return items;
  }
  function fileSourcePlan(item, destFolder = '') {
    if (!item?.path) throw Object.assign(new Error('Source has no file path'), { code: 'invalid_args' });
    const name = String(item.path).split('/').pop();
    const folder = String(destFolder || 'Sources').replace(/^\/+|\/+$/g, '');
    return { from: item.path, to: `${folder}/${name}`, title: item.title };
  }
  function listProjectMedia(entries = []) {
    return (Array.isArray(entries) ? entries : [])
      .filter((e) => e && e.type !== 'folder' && MEDIA_EXT.test(e.path || e.name || ''))
      .map((e) => ({
        path: e.path, name: e.name || String(e.path || '').split('/').pop(),
        kind: /\.(mp4|webm|mov|m4v)$/i.test(e.path || e.name || '')
          ? 'video'
          : /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(e.path || e.name || '')
            ? 'audio'
            : 'image',
        mime: e.mime || '', size: e.size ?? 0, updatedAt: e.updatedAt ?? null,
      }));
  }
  function copyWithCitation({ text, path, page, label }) {
    const quote = String(text || '').trim();
    const cite = formatCitation(label || path || 'source', path, page);
    return quote ? `> ${quote.replace(/\n/g, '\n> ')}\n\n${cite}` : cite;
  }

  globalThis.ResearchKit = {
    MAX_CONTEXT_CHARS, MAX_EXCERPT_CHARS, formatCitation, normalizePdfPages, boundText,
    excerptContextItem, pageRangeContext, listSourceInbox, fileSourcePlan, listProjectMedia, copyWithCitation,
  };
})();
