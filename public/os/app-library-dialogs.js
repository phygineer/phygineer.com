/* The questions App Library asks: install and update consent, rollback, uninstall, commands, proposals. */
import { describeCapability } from './app-platform.js';
import { schemaProblem } from './app-commands.js';
import { button, el, openDialog } from './app-library-ui.js';

const list = (items) => el('ul', { class: 'os-lib-list' }, items.map((item) => el('li', {}, item)));
const section = (title, ...children) => el('section', { class: 'os-lib-section' }, el('h3', {}, title), ...children);
const badge = (text) => el('span', { class: 'os-badge is-accent' }, text);
const time = (iso) => (iso ? new Date(iso).toLocaleString() : '');

export function showPackageErrors(err, fileName = '') {
  const problems = err.problems?.length ? err.problems : [err.message];
  return openDialog({
    title: fileName ? `${fileName} cannot be installed` : 'This package cannot be installed',
    body: [
      el('p', { class: 'os-modal-desc' }, err.code === 'too_large' ? 'The package is too large.' : 'Nothing was changed. Send this list to whoever made the package:'),
      list(problems),
    ],
    actions: [['Close', true, 'primary']],
  });
}

function capabilityChoices(info) {
  const boxes = new Map();
  const rows = info.permissions.map((permission) => {
    const about = describeCapability(permission.id);
    // A new request starts off on an update: allowing more than before has to be a decision.
    const box = el('input', { type: 'checkbox', checked: about.supported && (info.action === 'install' || permission.state === 'granted'), disabled: !about.supported });
    boxes.set(permission.id, box);
    return el('label', { class: 'os-lib-capability', 'data-capability': permission.id }, box,
      el('span', {}, el('strong', {}, about.title), permission.isNew ? badge('New') : null, el('small', {}, about.detail)));
  });
  return { rows, chosen: () => [...boxes].filter(([, box]) => box.checked).map(([id]) => id) };
}

/** Everything a package will get, before it gets anything. Resolves to the approved permissions, or null. */
export function askInstall(info) {
  const { manifest } = info;
  const update = info.action === 'update';
  const capabilities = capabilityChoices(info);
  const fresh = info.permissions.filter((permission) => permission.isNew && permission.supported);
  const removed = [...info.removed.handlers, ...info.removed.commands];
  return openDialog({
    title: update ? `Update ${manifest.title} to ${manifest.version}?` : `Install ${manifest.title}?`,
    wide: true,
    body: [
      el('p', { class: 'os-modal-desc' }, update ? `Version ${info.currentVersion} is installed. ` : '', manifest.summary),
      el('p', { class: 'os-lib-meta' }, `${manifest.id} · version ${manifest.version} · ${info.stats?.fileCount ?? Object.keys(info.files).length + 1} files`),
      fresh.length ? el('p', { class: 'os-lib-notice', role: 'note' }, `This version asks for more than the one you have: ${fresh.map((item) => describeCapability(item.id).title.toLowerCase()).join(', ')}. Tick it to allow it, or leave it off and update anyway.`) : null,
      section('What it may do', capabilities.rows.length ? capabilities.rows : el('p', {}, 'It asks for no access to your documents.'),
        el('small', {}, 'Every installed app runs offline in a sandbox, with a folder and saved data of its own.')),
      section('Files it opens', info.handlers.length ? el('p', { class: 'os-lib-chips' }, info.handlers.map((handler) => el('span', { class: handler.isNew ? 'os-badge is-accent' : 'os-badge' }, handler.isNew ? `${handler.extension} · new` : handler.extension))) : el('p', {}, 'None.')),
      section('Commands it adds', info.commands.length ? list(info.commands.map((command) => [el('strong', {}, command.title), command.isNew ? badge('New') : null, ` ${command.effect === 'write' ? 'Proposes file changes for you to review.' : 'Only reads.'}`])) : el('p', {}, 'None.')),
      removed.length ? section('No longer included', list(removed)) : null,
      info.dataVersionChange || update ? el('p', {}, `A copy of the app’s saved data is kept, so you can go back to ${info.currentVersion}.`) : null,
      info.keptData ? el('p', { class: 'os-lib-notice' }, 'Data you kept from an earlier install of this app will be available to it again.') : null,
      info.warnings.length ? section('Worth knowing', list(info.warnings)) : null,
      el('p', { class: 'os-lib-meta' }, 'Only install apps from people you trust.'),
    ],
    actions: [['Cancel', null], [update ? 'Update' : 'Install', () => capabilities.chosen(), 'primary']],
  });
}

/** Asked once, when an app first needs something it was never given an answer for. */
export function askCapability({ title, capability }) {
  return openDialog({
    title: `Let ${title} ${capability.title.toLowerCase()}?`,
    body: [el('p', { class: 'os-modal-desc' }, capability.detail), el('p', { class: 'os-lib-meta' }, 'You can change this in App Library at any time.')],
    actions: [['Do not allow', false], ['Allow', true, 'primary']],
  }).then((answer) => answer === true);
}

export function askRollback(plan, title) {
  const restore = el('input', { type: 'checkbox' });
  const reset = el('input', { type: 'checkbox' });
  const blocked = plan.missingFiles.length > 0;
  const data = {
    preserved: `The app’s saved data stays as it is.`,
    restored_snapshot: `Version ${plan.from} changed how data is saved. The copy from ${time(plan.snapshotAt)}, before that update, comes back. Changes since then are lost.`,
    reset_incompatible: `Version ${plan.to} cannot read the current data, and there is no older copy. It would start empty.`,
  }[plan.data];
  return openDialog({
    title: blocked ? `${title} ${plan.to} is incomplete` : `Go back to ${title} ${plan.to}?`,
    body: [
      blocked
        ? [el('p', { class: 'os-modal-desc' }, `Version ${plan.from} stays in use. The saved copy of ${plan.to} is missing these files:`), list(plan.missingFiles)]
        : [
            el('p', { class: 'os-modal-desc' }, `Version ${plan.from} will be removed. ${data}`),
            plan.data === 'preserved' && plan.snapshotAt ? el('label', { class: 'os-lib-capability' }, restore, el('span', {}, `Also bring back the saved data from ${time(plan.snapshotAt)}`)) : null,
            plan.data === 'reset_incompatible' ? el('label', { class: 'os-lib-capability' }, reset, el('span', {}, 'Delete this app’s saved data')) : null,
            plan.missingCapabilities.length ? el('div', { class: 'os-lib-notice' }, `Version ${plan.to} also uses these, which are turned off:`, list(plan.missingCapabilities.map((id) => describeCapability(id).title))) : null,
          ],
    ],
    actions: blocked ? [['Close', null, 'primary']] : [['Cancel', null], ['Roll back', () => {
      if (plan.data === 'reset_incompatible' && !reset.checked) throw new Error('Tick the box to delete the saved data, or cancel.');
      return { restoreData: restore.checked, allowDataReset: reset.checked };
    }, 'primary']],
  });
}

export function askUninstall(title) {
  const choice = (value, label, detail, checked) => el('label', { class: 'os-lib-capability' },
    el('input', { type: 'radio', name: 'os-lib-data', value, checked }), el('span', {}, el('strong', {}, label), el('small', {}, detail)));
  const body = el('div', { class: 'os-lib-section' },
    choice('keep', 'Keep its saved data', 'It comes back if you install the app again. Its folder in Files stays.', true),
    choice('remove', 'Delete its saved data', 'This cannot be undone. Its folder in Files moves to Trash.', false));
  return openDialog({
    title: `Uninstall ${title}?`,
    body: [el('p', { class: 'os-modal-desc' }, 'Its commands, file types and permissions are removed, and its window closes. Your documents are not touched.'), body],
    actions: [['Cancel', null], ['Uninstall', () => ({ removeData: body.querySelector('input:checked').value === 'remove' }), 'danger']],
  });
}

/** A form for a command's parameters. Resolves to the parameters, or null. */
export function askParams(command, { files = [] } = {}) {
  const properties = Object.entries(command.params.properties ?? {});
  const required = new Set(command.params.required ?? []);
  const fields = properties.map(([key, schema]) => {
    const isPath = key === 'path' || schema.format === 'path';
    let input;
    if (isPath && files.length) input = el('select', { class: 'os-input-sm' }, files.map((file) => el('option', { value: file }, file)));
    else if (Array.isArray(schema.enum)) input = el('select', { class: 'os-input-sm' }, schema.enum.map((value, i) => el('option', { value: String(i) }, String(value))));
    else if (schema.type === 'boolean') input = el('input', { type: 'checkbox', checked: schema.default === true });
    else input = el('input', { class: 'os-input-sm', type: schema.type === 'number' || schema.type === 'integer' ? 'number' : 'text', step: 'any', value: schema.default === undefined ? '' : typeof schema.default === 'string' ? schema.default : JSON.stringify(schema.default) });
    input.name = key;
    const read = () => {
      if (schema.type === 'boolean') return input.checked;
      if (Array.isArray(schema.enum) && !(isPath && files.length)) return schema.enum[Number(input.value)];
      if (input.value === '' && !required.has(key)) return undefined;
      if (schema.type === 'number' || schema.type === 'integer') return input.value === '' ? undefined : Number(input.value);
      if (schema.type === 'array' || schema.type === 'object') {
        try { return JSON.parse(input.value); } catch { throw new Error(`${schema.title ?? key} must be JSON.`); }
      }
      return input.value;
    };
    return { key, read, row: el('label', { class: 'os-lib-field' }, el('span', {}, schema.title ?? key), input, schema.description ? el('small', {}, schema.description) : null) };
  });
  if (!fields.length) return Promise.resolve({});
  return openDialog({
    title: command.title,
    body: [command.description && command.description !== command.title ? el('p', { class: 'os-modal-desc' }, command.description) : null, ...fields.map((field) => field.row)],
    actions: [['Cancel', null], ['Run', () => {
      const params = Object.fromEntries(fields.map((field) => [field.key, field.read()]).filter(([, value]) => value !== undefined));
      const problem = schemaProblem(params, command.params, 'Input');
      if (problem) throw new Error(problem.replaceAll('Input.', ''));
      return params;
    }, 'primary']],
  });
}

export function showResult(title, result) {
  const text = typeof result === 'string' ? result : result?.summary && Object.keys(result).length === 1 ? result.summary : JSON.stringify(result ?? null, null, 2);
  return openDialog({ title, body: [el('pre', { class: 'os-lib-result' }, text)], actions: [['Close', true, 'primary']] });
}

/** Review what a command wants to write. Nothing is written until Apply. */
export async function reviewProposal({ proposals, proposal, readText }) {
  const picks = new Map();
  const cards = await Promise.all(proposal.changes.map(async (change) => {
    const before = change.baseRev === null ? null : await readText(change.path).catch(() => null);
    const pick = el('input', { type: 'checkbox', checked: true });
    picks.set(change.path, pick);
    return el('section', { class: 'os-lib-change' },
      el('label', { class: 'os-lib-capability' }, pick, el('span', {}, el('strong', {}, change.path), el('small', {}, before === null ? 'New file' : 'Changes this file'))),
      el('div', { class: 'os-lib-diff' },
        before === null ? null : el('div', {}, el('h4', {}, 'Now'), el('pre', {}, before)),
        el('div', {}, el('h4', {}, before === null ? 'Content' : 'After'), el('pre', {}, change.content))));
  }));
  const answer = await openDialog({
    title: `${proposal.appTitle} wants to change ${proposal.changes.length} ${proposal.changes.length === 1 ? 'file' : 'files'}`,
    wide: true,
    body: [proposal.summary ? el('p', { class: 'os-modal-desc' }, proposal.summary) : null, ...cards],
    actions: [['Discard', null], ['Apply', () => {
      const paths = [...picks].filter(([, pick]) => pick.checked).map(([path]) => path);
      if (!paths.length) throw new Error('Choose at least one file, or discard.');
      return paths;
    }, 'primary']],
  });
  if (!answer) { proposals.discard(proposal.id); return null; }
  const outcome = await proposals.apply(proposal.id, { paths: answer });
  const problems = outcome.changes.filter((change) => change.status === 'conflict' || change.status === 'failed');
  if (problems.length) {
    await openDialog({
      title: outcome.status === 'partial' ? 'Some files were not changed' : 'The files were not changed',
      body: [list(problems.map((change) => (change.status === 'conflict' ? `${change.path} was edited after the command read it. Your version was kept. Run the command again to use it.` : `${change.path}: ${change.error}`)))],
      actions: [['Close', true, 'primary']],
    });
  }
  return outcome;
}
export { button, el, openDialog };
