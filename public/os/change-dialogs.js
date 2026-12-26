/* Two questions about file contents: which earlier version to go back to, and which proposed changes to make. */
import { button, el, openDialog } from './app-library-ui.js';
import { isTextMime } from './files.js';
import { formatBytes, formatTime } from './pane-kit.js';

const VERBS = { create: 'New file', write: 'Changes this file', move: 'Moves this file', delete: 'Moves this file to Trash' };
const OUTCOMES = {
  pending: 'Waiting for your review', applied: 'Applied', declined: 'Declined', undone: 'Undone', failed: 'Not applied',
  conflict: 'Not applied: the file changed after this was proposed. Your version was kept',
};
const PREVIEW_MAX = 20_000;
const clip = (text) => (text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}\n… ${(text.length - PREVIEW_MAX).toLocaleString()} more characters` : text);

/** Earlier versions of one file. Resolves to the restored file's record, or null. */
export async function showHistory({ history, fs, path }) {
  const versions = await history.list(path);
  if (!versions.length) {
    await openDialog({
      title: 'No earlier versions yet',
      body: [el('p', { class: 'os-modal-desc' }, `Earlier versions of ${path} appear here after it is saved again. At most one is kept each minute.`)],
      actions: [['Close', null, 'primary']],
    });
    return null;
  }
  const current = await fs.stat(path).catch(() => null);
  const preview = el('div', { class: 'os-lib-diff', 'aria-live': 'polite' });
  let chosen = null;
  async function choose(version) {
    chosen = version;
    const [old, now] = await Promise.all([history.read(path, version.id), current ? fs.readFile(path).catch(() => null) : null]);
    if (chosen !== version) return; // Another one was picked while this was read.
    const pane = (title, text) => el('div', {}, el('h4', {}, title), el('pre', {}, text));
    const nowText = now && now.encoding !== 'base64' && typeof now.content === 'string' ? now.content : null;
    preview.replaceChildren(old.text !== null || isTextMime(old.mime, path)
      ? pane('This version', clip(old.text ?? new TextDecoder().decode(old.bytes)))
      : pane('This version', `${formatBytes(old.size)}. This kind of file has no preview.`));
    if (nowText !== null) preview.append(pane('Now', clip(nowText)));
  }
  const rows = versions.map((version, index) => {
    const pick = el('input', { type: 'radio', name: 'os-history', checked: index === 0, onchange: () => void choose(version).catch((err) => preview.replaceChildren(err.message)) });
    return el('label', { class: 'os-lib-capability' }, pick, el('span', {}, el('strong', {}, formatTime(version.savedAt)), el('small', {}, formatBytes(version.size))));
  });
  await choose(versions[0]).catch((err) => preview.replaceChildren(err.message));
  return openDialog({
    title: `Earlier versions of ${path.split('/').at(-1)}`,
    wide: true,
    body: [
      el('p', { class: 'os-modal-desc' }, 'Restoring saves the chosen version as the newest one. What is there now stays in this list.'),
      el('div', { role: 'radiogroup', 'aria-label': 'Versions' }, rows),
      preview,
    ],
    actions: [['Close', null], ['Restore this version', async () => {
      try {
        return await history.restore(path, chosen.id, { expectedRev: current?.rev ?? null });
      } catch (err) {
        if (err?.code !== 'ECONFLICT') throw err;
        throw new Error('This file was saved again while the list was open. Close it and look at the newest contents first.');
      }
    }, 'primary']],
  });
}

/**
 * Review a proposal, change by change. Changes already made can be undone here.
 * `authorize(proposal)` renews the access its run was given, which does not survive a reload.
 */
export async function reviewChanges({ proposals, id, readText, authorize = () => {}, signal = null }) {
  const proposal = await proposals.get(id);
  if (!proposal) throw new Error('That proposal is no longer kept.');
  const picks = new Map();
  let after = null;
  const cards = await Promise.all(proposal.ops.map(async (op) => {
    const pending = op.status === 'pending';
    const before = pending && op.kind !== 'create' ? await readText(op.path).catch(() => null) : null;
    const pick = pending ? el('input', { type: 'checkbox', checked: true }) : null;
    if (pick) picks.set(op.id, pick);
    const state = el('small', {}, `${VERBS[op.kind]}${op.toPath ? ` to ${op.toPath}` : ''}. ${OUTCOMES[op.status] ?? op.status}.${op.error ? ` ${op.error.message}` : ''}`);
    const card = el('section', { class: 'os-lib-change' },
      el(pick ? 'label' : 'div', { class: 'os-lib-capability' }, pick, el('span', {}, el('strong', {}, op.path), state)));
    if (pending) {
      card.append(el('div', { class: 'os-lib-diff' },
        before === null ? null : el('div', {}, el('h4', {}, 'Now'), el('pre', {}, clip(before))),
        op.content === undefined ? null : el('div', {}, el('h4', {}, 'After'), el('pre', {}, clip(String(op.content))))));
    } else if (op.status === 'applied') {
      const undo = button('Undo', async () => {
        undo.disabled = true;
        try {
          const done = await proposals.undo(op.id);
          state.textContent = done.status === 'undone' ? 'Undone.' : `Could not be undone. ${done.error?.message ?? ''}`;
          if (done.status === 'undone') undo.remove();
        } catch (err) {
          state.textContent = err.message;
        }
        undo.disabled = false;
      }, 'secondary', { 'aria-label': `Undo the change to ${op.path}` });
      card.append(undo);
    }
    return card;
  }));
  const count = `${picks.size} ${picks.size === 1 ? 'change' : 'changes'}`;
  const answer = await openDialog({
    signal: picks.size ? signal : null,
    title: picks.size ? (proposal.origin?.name ? `${proposal.origin.name} proposes ${count}` : `Review ${count}`) : 'Reviewed changes',
    wide: true,
    body: [proposal.summary ? el('p', { class: 'os-modal-desc' }, proposal.summary) : null, ...cards],
    actions: picks.size ? [['Later', null], ['Decline all', async () => { after = await proposals.decline(id, [...picks.keys()]); return true; }], ['Apply', async () => {
      const chosen = [...picks].filter(([, pick]) => pick.checked).map(([opId]) => opId);
      if (!chosen.length) throw new Error('Choose at least one change, or decline them all.');
      authorize(proposal);
      after = await proposals.approve(id, chosen);
      return true;
    }, 'primary']] : [['Close', null, 'primary']],
  });
  // Show how each one ended, with Undo, right after applying.
  // An outside agent may send many, so there only when something went wrong.
  const show = proposal.origin?.kind === 'mcp' ? ['conflict', 'failed'] : ['applied', 'conflict', 'failed'];
  if (answer && after?.ops.some((op) => show.includes(op.status)) && !after.ops.some((op) => op.status === 'pending')) {
    return reviewChanges({ proposals, id, readText, authorize });
  }
  return after;
}
