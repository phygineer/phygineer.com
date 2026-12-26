/*
 * The job center: start a workflow, follow it, and look back at earlier runs.
 * Usage: registerPane(createJobsPane(deps)) in the shell, or openPaneWindow(wm, createJobsPane(deps)).
 */
import { button, el, formatBytes, formatTime, plural } from './pane-kit.js';
import { WORKFLOWS, findInputs, findWorkflow, startWorkflow } from './workflows.js';

const STATE_LABEL = { queued: 'Waiting', running: 'Running', paused: 'Paused', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
const OPEN_STATES = ['queued', 'running', 'paused'];

/** Where a job is in its workflow: `done`, `current` or `waiting` for each step. */
export function stepStates(job, steps) {
  if (job.state === 'done') return steps.map(() => 'done');
  const at = Math.max(0, steps.findIndex((step) => step.id === job.checkpoint?.step));
  const started = job.state !== 'queued' || job.checkpoint;
  return steps.map((step, i) => (i < at ? 'done' : i === at && started ? 'current' : 'waiting'));
}

/**
 * @param {{jobs, workspaces, fs, hasProposals?: () => boolean, openPath: (path, meta) => void,
 *   openProposal?: (id) => void, note: (text) => void}} deps
 */
export function createJobsPane({ jobs, workspaces, fs, hasProposals = () => false, openPath, openProposal = null, note = () => {} }) {
  function mount(host, ctx = {}) {
    const open = (path, meta) => (ctx.openDocument && meta.kind === 'file'
      ? ctx.openDocument({ path, mode: 'readwrite', workspaceId: meta.workspaceId })
      : openPath(path, meta));
    const run = (action) => Promise.resolve().then(action).catch((err) => note(err?.message || 'That did not work. Try again.'));
    const rows = new Map();
    let formRun = null;

    const current = el('div', { className: 'os-jobs-list' });
    const history = el('div', { className: 'os-jobs-list' });
    const noCurrent = el('p', { className: 'os-jobs-empty', textContent: 'Nothing is running. Start a workflow above.' });
    const noHistory = el('p', { className: 'os-jobs-empty', textContent: 'Finished jobs appear here.' });
    const form = el('div', { className: 'os-jobs-form', hidden: true });
    const cards = WORKFLOWS.map((workflow) => el('button', {
      type: 'button', className: 'os-jobs-card', 'data-workflow': workflow.id, 'aria-expanded': 'false', onclick: () => run(() => showForm(workflow)),
    }, el('strong', { textContent: workflow.title }), el('span', { textContent: workflow.description })));

    const root = el('section', { className: 'os-jobs', 'aria-label': 'Jobs' },
      el('header', {},
        el('h1', { className: 'os-settings-heading', textContent: 'Jobs' }),
        el('p', { className: 'os-jobs-notice' },
          'Jobs run only while Phygineer is open in a browser tab. If you close the last tab, they stop, and continue from their last saved step when you come back.')),
      el('h2', { className: 'os-jobs-title', textContent: 'Start a workflow' }),
      el('div', { className: 'os-jobs-cards' }, cards), form,
      el('h2', { className: 'os-jobs-title', textContent: 'Queue' }), noCurrent, current,
      el('h2', { className: 'os-jobs-title', textContent: 'History' }), noHistory, history);
    host.replaceChildren(root);

    /* ------------------------------- New job ------------------------------- */

    function closeForm() {
      formRun?.abort();
      formRun = null;
      form.hidden = true;
      form.replaceChildren();
      for (const card of cards) card.setAttribute('aria-expanded', 'false');
    }

    async function showForm(workflow) {
      const wasOpen = cards.find((card) => card.dataset.workflow === workflow.id).getAttribute('aria-expanded') === 'true';
      closeForm();
      if (wasOpen) return;
      const project = (ctx.workspaceId && workspaces.get(ctx.workspaceId)) || workspaces.getActive();
      cards.find((card) => card.dataset.workflow === workflow.id).setAttribute('aria-expanded', 'true');
      form.hidden = false;
      if (!project) {
        form.append(el('p', { textContent: 'Open or create a project first. Workflows use the files of the open project.' }));
        return;
      }
      const search = new AbortController();
      formRun = search;
      form.append(el('p', { role: 'status', textContent: `Looking for files in ${project.name}…` }));
      const files = await findInputs(fs, project.roots, workflow, { signal: search.signal }).catch((err) => {
        if (search.signal.aborted) return null;
        closeForm();
        throw err;
      });
      if (!files || search.signal.aborted) return;
      if (!files.length) {
        form.replaceChildren(el('p', { textContent: `${project.name} has no ${workflow.noun}s yet. Add some in Files, then try again.` }), button('Close', closeForm, 'ghost'));
        return;
      }

      const boxes = files.map((file) => el('input', { type: 'checkbox', checked: true, value: file.path }));
      const chosen = () => boxes.filter((box) => box.checked).map((box) => box.value);
      const start = button('', () => {}, 'primary', { type: 'submit' });
      const everything = el('input', { type: 'checkbox' });
      const sync = () => {
        const count = chosen().length;
        start.textContent = `Start with ${plural(count, workflow.noun)}`;
        start.disabled = !count;
        everything.checked = count === boxes.length;
        everything.indeterminate = count > 0 && count < boxes.length;
      };
      everything.addEventListener('change', () => { for (const box of boxes) box.checked = everything.checked; sync(); });
      const values = {};
      const options = workflow.options.map((option) => {
        values[option.id] = option.value;
        if (option.type === 'toggle') {
          return el('label', { className: 'os-jobs-check' },
            el('input', { type: 'checkbox', checked: option.value, name: option.id, onchange: (event) => { values[option.id] = event.target.checked; } }), option.label);
        }
        const blocked = option.needsProposals && !hasProposals() ? option.needsProposals : null;
        return el('label', { className: 'os-jobs-choice' }, option.label,
          el('select', { name: option.id, onchange: (event) => { values[option.id] = event.target.value; } },
            option.choices.map(([value, label]) => el('option', { value, textContent: value === blocked ? `${label} (not available yet)` : label, disabled: value === blocked }))));
      });
      const runId = crypto.randomUUID(); // One per open form, so a double click cannot start two jobs.
      form.replaceChildren(el('form', {
        onsubmit: (event) => {
          event.preventDefault();
          void run(async () => {
            await startWorkflow(jobs, { workflow, workspaceId: project.id, root: project.roots[0], files: chosen(), options: { ...values }, runId });
            closeForm();
          });
        },
      },
      el('h3', { textContent: `${workflow.title} in ${project.name}` }),
      el('label', { className: 'os-jobs-check' }, everything, `Choose all ${files.length}`),
      el('div', { className: 'os-jobs-files', role: 'group', 'aria-label': 'Files' },
        files.map((file, i) => el('label', { className: 'os-jobs-check' }, boxes[i], el('span', { textContent: file.path }), el('small', { textContent: formatBytes(file.size) })))),
      el('div', { className: 'os-jobs-options' }, options),
      el('p', { className: 'os-settings-meta', textContent: `Results go into a new “${workflow.folder()}” folder in ${project.roots[0]}. Your files are not changed.` }),
      el('div', { className: 'os-settings-actions' }, start, button('Cancel', closeForm, 'ghost'))));
      form.addEventListener('change', sync);
      sync();
      boxes[0].focus({ preventScroll: true });
    }

    /* ------------------------------- Job rows ------------------------------- */

    async function saveToComputer(path) {
      const { content } = await fs.readFile(path, { as: 'blob' });
      const url = URL.createObjectURL(content);
      const link = el('a', { href: url, download: path.slice(path.lastIndexOf('/') + 1), hidden: true });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }

    function outputRow(output, job) {
      const actions = [];
      if (output.kind === 'file') {
        actions.push(button('Open', () => run(() => open(output.path, { kind: 'file', workspaceId: job.workspaceId })), 'ghost', { 'aria-label': `Open ${output.label}` }));
        actions.push(button('Save to computer', () => run(() => saveToComputer(output.path)), 'ghost', { 'aria-label': `Save ${output.label} to this computer` }));
      } else if (output.kind === 'folder') {
        actions.push(button('Show in Files', () => run(() => open(output.path, { kind: 'folder', workspaceId: job.workspaceId })), 'ghost'));
      } else if (output.kind === 'proposal' && openProposal) {
        actions.push(button('Review changes', () => run(() => openProposal(output.id)), 'soft'));
      }
      return el('li', { className: output.kind === 'skipped' ? 'is-skipped' : '' },
        el('span', {}, output.kind === 'skipped' ? `Skipped ${output.label}` : output.label, output.note ? el('small', { textContent: output.note }) : null),
        el('span', { className: 'os-jobs-actions' }, actions));
    }

    function createRow(first) {
      const workflow = findWorkflow(first.type);
      const id = first.id;
      const badge = el('span', { className: 'os-badge' });
      const label = el('p', { className: 'os-jobs-label' });
      const bar = el('progress', { max: 1, 'aria-label': `Progress of ${workflow?.title ?? first.type}` });
      const steps = el('ol', { className: 'os-jobs-steps' }, (workflow?.steps ?? []).map((step) => el('li', {}, step.title)));
      const problem = el('div', { className: 'os-jobs-problem', role: 'alert', hidden: true });
      const outputs = el('ul', { className: 'os-jobs-outputs' });
      const project = first.workspaceId ? workspaces.get(first.workspaceId)?.name : null;
      const actions = {
        pause: button('Pause', () => run(() => jobs.pause(id))),
        resume: button('Resume', () => run(() => jobs.resume(id)), 'primary'),
        retry: button('Try again', () => run(() => jobs.retry(id)), 'primary'),
        cancel: button('Cancel', () => run(() => jobs.cancel(id)), 'danger-ghost'),
        remove: button('Remove from history', () => run(() => jobs.remove(id)), 'ghost'),
      };
      const showFor = { pause: ['queued', 'running'], resume: ['paused'], retry: ['failed', 'cancelled'], cancel: OPEN_STATES, remove: ['done', 'failed', 'cancelled'] };
      let shown = '';
      const row = el('article', { className: 'os-jobs-row', 'data-job': id },
        el('header', {},
          el('h3', { textContent: workflow?.title ?? first.type }), badge,
          el('small', { textContent: [project, formatTime(first.createdAt)].filter(Boolean).join(' · ') })),
        label, bar, steps, problem, outputs, el('div', { className: 'os-jobs-actions' }, Object.values(actions)));
      return {
        row,
        update(job) {
          const { done, total } = job.progress;
          bar.hidden = !OPEN_STATES.includes(job.state);
          if (total) { bar.max = total; bar.value = done; } else if (job.state === 'running') bar.removeAttribute('value'); else bar.value = 0;
          const count = total ? ` (${Math.floor(done)} of ${total})` : '';
          label.textContent = job.state === 'paused' ? `Paused${count}. Select Resume to continue.`
            : job.state === 'queued' ? 'Waiting for its turn'
              : job.state === 'running' ? `${job.progress.label}${count}`
                : job.state === 'cancelled' ? `Cancelled${count}. Files made before that are kept.` : '';
          label.hidden = !label.textContent;
          const next = JSON.stringify([job.state, job.checkpoint?.step, job.updatedAt && !OPEN_STATES.includes(job.state)]);
          if (next === shown) return;
          shown = next;
          row.dataset.state = job.state;
          badge.textContent = STATE_LABEL[job.state];
          const states = stepStates(job, workflow?.steps ?? []);
          steps.hidden = job.state === 'done';
          [...steps.children].forEach((item, i) => {
            item.dataset.step = states[i];
            if (states[i] === 'current') item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
          });
          for (const [name, control] of Object.entries(actions)) control.hidden = !showFor[name].includes(job.state);
          problem.hidden = !job.error;
          problem.replaceChildren(...(job.error ? [el('strong', { textContent: job.error.message }), el('ul', {}, (job.error.steps ?? []).map((step) => el('li', { textContent: step })))] : []));
          outputs.replaceChildren(...job.outputs.map((output) => outputRow(output, job)));
        },
      };
    }

    function show(job) {
      let entry = rows.get(job.id);
      if (!entry) rows.set(job.id, entry = createRow(job));
      entry.update(job);
      const list = OPEN_STATES.includes(job.state) ? current : history;
      if (entry.row.parentNode !== list) list.prepend(entry.row);
    }

    function render(all) {
      const known = new Set(all.map((job) => job.id));
      for (const [id, { row }] of rows) if (!known.has(id)) { row.remove(); rows.delete(id); }
      for (const job of [...all].reverse()) show(job);
      noCurrent.hidden = current.childElementCount > 0;
      noHistory.hidden = history.childElementCount > 0;
    }

    const stop = jobs.subscribe((event) => {
      if (event.reason === 'progress' && event.job && rows.has(event.job.id)) show(event.job);
      else render(event.jobs);
    });
    render(jobs.list());
    return () => { stop(); formRun?.abort(); root.remove(); };
  }
  return { id: 'jobs', title: 'Jobs', icon: 'clock', mount };
}
