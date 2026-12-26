/**
 * phy-doc citation links for Documents and Research.
 * Format: [label](phy-doc:<url-encoded workspace-relative path>#page=N)
 * Pure module: no DOM.
 */

export const PHY_DOC_SCHEME = 'phy-doc:';

const LABEL_ESCAPE = /[[\]\\]/g;
const CITATION_RE = /\[([^\]]*)\]\((phy-doc:[^)\s]+)\)/gi;
const HREF_RE = /^phy-doc:([^#]*)(?:#page=(\d+))?$/i;

function asPath(raw) {
  const value = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!value || value.includes('..') || value.startsWith('/') || /[\0\n\r]/.test(value)) return null;
  return value;
}

export function encodePhyDocPath(path) {
  const value = asPath(path);
  if (!value) throw Object.assign(new Error('Citation path is invalid'), { code: 'invalid_args' });
  return encodeURIComponent(value);
}

export function escapeCitationLabel(label) {
  return String(label ?? '').replace(LABEL_ESCAPE, '\\$&').replace(/\n/g, ' ').trim() || 'source';
}

export function formatPhyDocHref(path, { page } = {}) {
  const href = `${PHY_DOC_SCHEME}${encodePhyDocPath(path)}`;
  const n = page == null || page === '' ? null : Number(page);
  if (n == null) return href;
  if (!Number.isInteger(n) || n < 1) throw Object.assign(new Error('Citation page must be a 1-based integer'), { code: 'invalid_args' });
  return `${href}#page=${n}`;
}

export function formatCitation(label, path, page) {
  return `[${escapeCitationLabel(label)}](${formatPhyDocHref(path, { page })})`;
}

export function parsePhyDocHref(href) {
  if (typeof href !== 'string') return null;
  const trimmed = href.trim();
  const match = HREF_RE.exec(trimmed);
  if (!match) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const path = asPath(decoded);
  if (!path) return null;
  const page = match[2] ? Number(match[2]) : undefined;
  if (match[2] && (!Number.isInteger(page) || page < 1)) return null;
  return page == null ? { path } : { path, page };
}

export function extractCitations(markdown) {
  const text = String(markdown || '');
  const found = [];
  CITATION_RE.lastIndex = 0;
  let match;
  while ((match = CITATION_RE.exec(text))) {
    const parsed = parsePhyDocHref(match[2]);
    if (!parsed) continue;
    found.push({
      label: match[1].replace(/\\([\[\]])/g, '$1'),
      href: match[2],
      ...parsed,
      index: match.index,
    });
  }
  return found;
}

export function citationToOpenDocument(citation, extras = {}) {
  if (!citation?.path) return null;
  return {
    workspaceId: extras.workspaceId,
    path: citation.path,
    // A citation can point at a clip or a note too: the desktop picks the app for anything but a PDF.
    appId: extras.appId || (/\.pdf$/i.test(citation.path) ? 'pdf-studio' : undefined),
    page: citation.page,
    mode: extras.mode || 'read',
    placement: extras.placement || 'split',
  };
}

export const NOTES_COMMANDS = Object.freeze([
  { id: 'notes.exportMarkdown', title: 'Export Markdown', params: { type: 'object', properties: {} }, effect: 'read' },
  { id: 'notes.print', title: 'Print or save as PDF', params: { type: 'object', properties: {} }, effect: 'read' },
  { id: 'notes.recoverDraft', title: 'Recover draft', params: { type: 'object', properties: {} }, effect: 'write' },
]);

export const PDF_COMMANDS = Object.freeze([
  {
    id: 'pdf.goToPage',
    title: 'Go to page',
    params: { type: 'object', properties: { page: { type: 'integer', minimum: 1 } }, required: ['page'] },
    effect: 'read',
  },
  {
    id: 'pdf.addExcerptContext',
    title: 'Add excerpt to agent',
    params: {
      type: 'object',
      properties: {
        fromPage: { type: 'integer', minimum: 1 },
        toPage: { type: 'integer', minimum: 1 },
      },
    },
    effect: 'read',
  },
]);
