/*
 * Shared document handles for Notes. Uses phy.documents when Worker 2 has landed;
 * otherwise callers keep the existing vault / host.onOpen path.
 */
(function () {
  'use strict';

  const hasApi = (phy = globalThis.Phy) => {
    const docs = phy?.documents;
    return Boolean(docs && typeof docs.open === 'function' && typeof docs.save === 'function' && typeof docs.saveAs === 'function');
  };

  const api = (phy = globalThis.Phy) => (hasApi(phy) ? phy.documents : null);

  const isConflict = (err) => {
    if (!err) return false;
    if (String(err.code || '').toLowerCase() === 'conflict') return true;
    return Boolean(err.path != null && err.expected != null && err.actual != null && err.expected !== err.actual && err.code === 'conflict');
  };

  const payloadText = async (payload) => {
    if (payload == null) return '';
    if (typeof payload === 'string') return payload;
    if (typeof payload.text === 'string') return payload.text;
    if (typeof payload.content === 'string') return payload.content;
    const data = payload.data ?? payload.bytes ?? payload.file;
    if (typeof data === 'string') return data;
    if (data instanceof Blob) return data.text();
    if (typeof data?.text === 'function') return data.text();
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      return new TextDecoder().decode(data instanceof ArrayBuffer ? data : data);
    }
    if (typeof payload.read === 'function') return payloadText(await payload.read());
    return '';
  };

  const bind = (session, opened) => {
    if (!opened) return session;
    session.handle = opened.handle;
    session.name = opened.name || session.name || 'Untitled.md';
    session.mime = opened.mime || 'text/markdown';
    session.size = opened.size ?? session.size;
    session.rev = opened.rev ?? session.rev;
    session.mode = opened.mode || session.mode || 'readwrite';
    session.path = opened.relPath || opened.path || session.path;
    session.workspaceId = opened.workspaceId || session.workspaceId;
    session.conflict = null;
    return session;
  };

  const emptySession = () => ({
    handle: null,
    name: null,
    mime: 'text/markdown',
    size: 0,
    rev: null,
    mode: null,
    dirty: false,
    conflict: null,
  });

  const applySaved = (session, result) => {
    session.dirty = false;
    session.conflict = null;
    if (result && typeof result === 'object') {
      if (result.rev != null) session.rev = result.rev;
      if (result.handle != null) session.handle = result.handle;
      if (result.name) session.name = result.name;
      if (result.size != null) session.size = result.size;
    }
    return session;
  };

  const applyConflict = (session, err) => {
    session.conflict = {
      code: 'conflict',
      message: err?.message || 'This file changed in another window.',
      current: err?.current || err?.meta || null,
      path: err?.path || session.path || session.name || null,
      expected: err?.expected ?? session.rev ?? null,
      actual: err?.actual ?? err?.current?.rev ?? null,
      remoteText: err?.remoteText ?? err?.current?.text ?? null,
    };
    return session;
  };

  async function saveWith(docs, session, data) {
    if (!docs || !session.handle) throw new Error('No document is open');
    try {
      // The revision these edits started from. Reading the file again must not make a stale save look current.
      const result = await docs.save(session.handle, data, session.rev == null ? {} : { expectedRev: session.rev });
      return applySaved(session, result);
    } catch (err) {
      if (isConflict(err)) {
        applyConflict(session, err);
        throw err;
      }
      throw err;
    }
  }

  const NoteDocuments = {
    hasApi,
    api,
    isConflict,
    payloadText,
    bind,
    emptySession,
    applySaved,
    applyConflict,
    saveWith,
  };
  globalThis.NoteDocuments = NoteDocuments;
  if (typeof module !== 'undefined') module.exports = NoteDocuments;
})();
