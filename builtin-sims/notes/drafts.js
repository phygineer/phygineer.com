/*
 * Autosave drafts and conflict merge for Notes/Documents.
 * Pure helpers; persistence is through Phy.store.
 */
(function () {
  'use strict';

  const DRAFT_STORE_KEY = 'drafts.v1';
  const MAX_DRAFTS = 40;

  function parseDrafts(raw) {
    if (!raw) return {};
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function draftId(session) {
    if (session?.handle) return `h:${String(session.handle).slice(0, 60)}`;
    if (session?.path) return `p:${String(session.path).slice(0, 60)}`;
    if (session?.name) return `n:${String(session.name).slice(0, 60)}`;
    return null;
  }

  function shouldRecover(draft, currentText) {
    if (!draft || typeof draft.text !== 'string' || !draft.text) return false;
    return draft.text !== String(currentText ?? '');
  }

  function putDraft(map, id, record) {
    const next = { ...parseDrafts(map) };
    next[id] = {
      text: String(record.text ?? ''),
      rev: record.rev ?? null,
      path: record.path || null,
      name: record.name || null,
      savedAt: record.savedAt || Date.now(),
    };
    const keys = Object.keys(next);
    if (keys.length > MAX_DRAFTS) {
      keys
        .sort((a, b) => (next[a].savedAt || 0) - (next[b].savedAt || 0))
        .slice(0, keys.length - MAX_DRAFTS)
        .forEach((k) => { delete next[k]; });
    }
    return next;
  }

  function clearDraft(map, id) {
    const next = { ...parseDrafts(map) };
    delete next[id];
    return next;
  }

  function commonPrefix(a, b) {
    const max = Math.min(a.length, b.length);
    let i = 0;
    while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
    return i;
  }

  function commonSuffix(a, b, skip) {
    const max = Math.min(a.length, b.length) - skip;
    let i = 0;
    while (i < max && a.charCodeAt(a.length - 1 - i) === b.charCodeAt(b.length - 1 - i)) i += 1;
    return i;
  }

  function mergeTexts({ local, remote, base = '' }) {
    const mine = String(local ?? '');
    const theirs = String(remote ?? '');
    const origin = String(base ?? '');
    if (mine === theirs) return { ok: true, text: mine, strategy: 'same' };
    if (origin && mine === origin) return { ok: true, text: theirs, strategy: 'theirs' };
    if (origin && theirs === origin) return { ok: true, text: mine, strategy: 'mine' };
    const pre = commonPrefix(mine, theirs);
    const suf = commonSuffix(mine, theirs, pre);
    const midMine = mine.slice(pre, mine.length - suf);
    const midTheirs = theirs.slice(pre, theirs.length - suf);
    if (!midMine) return { ok: true, text: theirs, strategy: 'insert-theirs' };
    if (!midTheirs) return { ok: true, text: mine, strategy: 'insert-mine' };
    const marker = `<<<<<<< Mine\n${midMine}\n=======\n${midTheirs}\n>>>>>>> Theirs\n`;
    return { ok: false, text: mine.slice(0, pre) + marker + mine.slice(mine.length - suf), strategy: 'markers' };
  }

  function conflictRecord(err, session = {}) {
    return {
      code: 'conflict',
      path: err?.path || session.path || session.name || null,
      expected: err?.expected ?? session.rev ?? null,
      actual: err?.actual ?? err?.current?.rev ?? null,
      message: err?.message || 'This file changed in another window.',
      current: err?.current || null,
    };
  }

  const NoteDrafts = {
    STORE_KEY: DRAFT_STORE_KEY,
    parseDrafts,
    draftId,
    shouldRecover,
    putDraft,
    clearDraft,
    mergeTexts,
    conflictRecord,
  };
  globalThis.NoteDrafts = NoteDrafts;
  if (typeof module !== 'undefined') module.exports = NoteDrafts;
})();
