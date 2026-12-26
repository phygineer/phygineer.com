/**
 * phy-doc citation helpers for the Notes iframe (opaque origin, no ES imports).
 * Keep in sync with public/os/citations.js.
 */
(() => {
  'use strict';
  const PHY_DOC_SCHEME = 'phy-doc:';
  const LABEL_ESCAPE = /[[\]\\]/g;
  const HREF_RE = /^phy-doc:([^#]*)(?:#page=(\d+))?$/i;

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
  function parsePhyDocHref(href) {
    if (typeof href !== 'string') return null;
    const match = HREF_RE.exec(href.trim());
    if (!match) return null;
    let decoded;
    try { decoded = decodeURIComponent(match[1]); } catch { return null; }
    const path = asPath(decoded);
    if (!path) return null;
    const page = match[2] ? Number(match[2]) : undefined;
    if (match[2] && (!Number.isInteger(page) || page < 1)) return null;
    return page == null ? { path } : { path, page };
  }
  function citationToOpenDocument(citation, extras = {}) {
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
  globalThis.PhyDoc = {
    PHY_DOC_SCHEME, encodePhyDocPath, escapeCitationLabel, formatPhyDocHref,
    formatCitation, parsePhyDocHref, citationToOpenDocument,
  };
})();
