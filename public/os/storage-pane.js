/*
 * Storage and recovery: space in use, protection, backups of everything or of one project, and a
 * restore that shows what is in a file before it changes anything.
 */
import { downloadBackupFile, downloadWorkspaceBackup, openBackup, restoreBackup } from './backup.js';
import { button, el, formatBytes, formatTime, plural } from './pane-kit.js';
import { describeProblem, describeStorageError, measureUsage } from './storage-health.js';

const GROUPS = { files: ['Files', 'file'], trash: ['Trash', 'file'], versions: ['Earlier versions', 'version'], apps: ['App data', 'record'] };

/** The lines of the "what will be missing" list, from the report of openBackup(). */
export function describeReport(report) {
  const lines = [];
  const list = (items) => (items.length > 5 ? `${items.slice(0, 5).join(', ')} and ${items.length - 5} more` : items.join(', '));
  if (report.missingApps.length) lines.push(`Apps that are not installed here: ${list(report.missingApps)}. Add them from the Store.`);
  if (report.missingFiles.length) lines.push(`Files that a project mentions but the backup does not have: ${list(report.missingFiles)}.`);
  if (report.damaged.length) lines.push(`Damaged items that will be left out: ${list(report.damaged.map(({ item, reason }) => `${item} (${reason})`))}.`);
  const lost = report.omitted.filter((item) => item.reason === 'missing-data').map((item) => item.path);
  if (lost.length) lines.push(`Files whose contents were already missing when the backup was made: ${list(lost)}.`);
  const folder = report.omitted.find((item) => item.reason === 'connected-folder');
  if (folder) lines.push('Files in a folder on that computer are not in the backup. Connect the folder again in Settings, Storage.');
  if (report.permissions.length) lines.push(`Check the permissions of these apps: ${list(report.permissions.map(({ app, permissions }) => `${app} (${permissions.map((item) => (typeof item === 'string' ? item : item?.name ?? item?.capability ?? 'access')).join(', ')})`))}.`);
  if (report.skipped?.length) lines.push(`Left as they are on this desktop: ${list(report.skipped.map(({ item, reason }) => `${item} (${reason})`))}.`);
  lines.push(report.credentials);
  return lines;
}

/**
 * @param {{store, blobs, state, workspaces, disk?, getApps: () => string[], problems?: () => object[],
 *   afterRestore: (result) => void}} deps
 */
export function createStoragePane({ store, blobs, state, workspaces, disk = null, getApps, problems = () => [], afterRestore = () => {} }) {
  function mount(host) {
    let busy = null; // AbortController of the running restore or export
    let gone = false;
    const alerts = el('div', { className: 'os-storage-alerts' });
    const status = el('p', { className: 'os-storage-status', role: 'status', 'aria-live': 'polite' });
    const say = (text) => { status.textContent = text; };
    const problemCard = (problem, ...actions) => el('div', { className: 'os-jobs-problem', role: 'alert', 'data-problem': problem.code },
      el('strong', { textContent: problem.title }), el('p', { textContent: problem.message }),
      el('ol', {}, problem.steps.map((step) => el('li', { textContent: step }))),
      problem.code === 'unknown' && problem.detail ? el('small', { textContent: problem.detail }) : null, actions);
    const failed = el('div', {});
    const attempt = async (work) => {
      if (busy) return;
      busy = new AbortController();
      failed.replaceChildren();
      root.setAttribute('aria-busy', 'true');
      try {
        await work(busy.signal);
      } catch (err) {
        if (busy.signal.aborted) say('Stopped. Nothing was changed.');
        else {
          say('');
          const problem = err?.name === 'BackupError'
            ? { code: err.code, title: 'This file cannot be used', message: err.message, steps: ['Nothing was changed.', 'Try another backup file.'] }
            : describeStorageError(err);
          failed.replaceChildren(problemCard(problem));
        }
      } finally {
        busy = null;
        root.removeAttribute('aria-busy');
        if (!gone) void refresh();
      }
    };

    /* Space */
    const meter = el('progress', { max: 1, value: 0, 'aria-label': 'Storage used' });
    const usageText = el('p', { className: 'os-settings-meta', textContent: 'Measuring…' });
    const groups = el('dl', { className: 'os-storage-groups' });
    const protection = el('p', { className: 'os-settings-meta' });
    const protect = button('Protect my data', async () => {
      const granted = await navigator.storage?.persist?.().catch(() => false);
      say(granted ? 'Protected. The browser will not clear this data by itself.' : 'The browser did not agree yet. Installing Phygineer or using it more often usually helps. Keep a recent backup.');
      void refresh();
    });

    /* Backup */
    const picker = el('select', { 'aria-label': 'Project to export' });
    const exportAll = button('Export everything', () => attempt(async () => {
      say('Preparing the backup…');
      const result = await downloadBackupFile({ store, blobs });
      say(`Saved ${result.filename} (${formatBytes(result.size)}).`);
    }), 'primary');
    const exportOne = button('Export project', () => attempt(async () => {
      const workspace = workspaces.get(picker.value);
      say(`Preparing ${workspace.name}…`);
      const result = await downloadWorkspaceBackup({ store, blobs, workspace });
      say(`Saved ${result.filename} (${formatBytes(result.size)}).`);
    }));

    /* Restore */
    const input = el('input', { type: 'file', accept: '.phybackup,.phyproject,.json,application/json', hidden: true, 'aria-label': 'Backup file' });
    const choose = button('Choose a backup file…', () => input.click());
    const bar = el('progress', { max: 1, value: 0, 'aria-label': 'Restore progress', hidden: true });
    const stop = button('Stop', () => busy?.abort(), 'ghost', { hidden: true });
    const preview = el('div', { className: 'os-storage-preview', hidden: true });
    const working = (on) => { bar.hidden = stop.hidden = !on; choose.disabled = on; };
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) void attempt((signal) => check(file, signal));
    });

    async function check(file, signal) {
      preview.hidden = true;
      working(true);
      say(`Checking ${file.name}. Nothing changes until you confirm.`);
      try {
        const opened = await openBackup(file, {
          blobs, signal, installedApps: getApps(),
          onProgress: ({ done, total }) => { bar.max = total; bar.value = done; },
        });
        say('');
        showPreview(file, opened);
      } finally {
        working(false);
      }
    }

    function showPreview(file, opened) {
      const { summary, kind, workspace } = opened;
      const project = kind === 'workspace';
      const close = () => { preview.hidden = true; preview.replaceChildren(); };
      const accept = button(project ? 'Add this project' : 'Replace this desktop', () => attempt((signal) => restore(opened, signal)), project ? 'primary' : 'danger');
      preview.hidden = false;
      preview.replaceChildren(
        el('h3', { textContent: project ? `Project “${workspace.name}”` : 'Full backup', tabIndex: -1 }),
        el('p', { textContent: [
          opened.exportedAt ? `Made ${formatTime(opened.exportedAt)}` : 'No date',
          `${formatBytes(summary.fileBytes)} in ${plural(opened.found.paths.size, 'item')}`,
          project ? null : plural(summary.projects, 'project'),
          opened.verified ? 'checksum verified' : 'older format without a checksum',
        ].filter(Boolean).join(' · ') }),
        el('p', { textContent: project
          ? 'It is added next to your projects. If its folder already exists, it gets a new name, and nothing is overwritten.'
          : 'This replaces all files, projects, apps, settings and jobs in this browser. Export everything first if you may want them back.' }),
        el('h4', { textContent: 'Good to know' }),
        el('ul', {}, describeReport(opened.report).map((line) => el('li', { textContent: line }))),
        el('div', { className: 'os-settings-actions' }, accept, button('Do not restore', () => { close(); say('Nothing was changed.'); }, 'ghost')));
      preview.querySelector('h3').focus();
    }

    async function restore(opened, signal) {
      preview.hidden = true;
      working(true);
      say('Restoring. You can stop until the last step.');
      try {
        const result = await restoreBackup(store, opened, {
          blobs, state, signal, confirmed: true, // The preview was the question.
          onProgress: ({ phase, done, total }) => {
            bar.max = total || 1;
            bar.value = done;
            if (phase === 'finishing') { stop.hidden = true; say('Finishing…'); }
          },
        });
        afterRestore(result);
        const name = result.workspace;
        say(name ? `Added “${name.name}” in ${name.roots.join(', ')}.` : `Restored ${plural(result.summary.totalEntries, 'item')}.`);
        preview.hidden = false;
        preview.replaceChildren(
          el('h3', { textContent: 'Restore finished' }),
          el('ul', {}, describeReport(result.report).map((line) => el('li', { textContent: line }))),
          el('div', { className: 'os-settings-actions' },
            name ? null : button('Reload Phygineer', () => window.location.reload(), 'primary'), button('Close', () => { preview.hidden = true; }, 'ghost')));
      } finally {
        working(false);
      }
    }

    const card = (title, ...children) => el('section', { className: 'os-settings-card' }, el('h2', { className: 'os-settings-card-title', textContent: title }), children);
    const root = el('section', { className: 'os-storage', 'aria-label': 'Storage and recovery' },
      el('h1', { className: 'os-settings-heading', textContent: 'Storage and recovery' }),
      alerts, failed, status,
      card('Restore', el('p', { className: 'os-settings-card-desc', textContent: 'Use a backup of the whole desktop or of one project. The file is checked first.' }),
        el('div', { className: 'os-settings-actions' }, choose, input, stop), bar, preview),
      card('Back up', el('p', { className: 'os-settings-card-desc', textContent: 'Backups hold files, projects, tabs, versions, runs, jobs, apps and settings. They never hold sign-in keys.' }),
        el('div', { className: 'os-settings-actions' }, exportAll, picker, exportOne)),
      card('Space', meter, usageText, groups, protection, el('div', { className: 'os-settings-actions' }, protect)));
    host.replaceChildren(root);

    async function refresh() {
      const folder = disk?.status();
      const cards = problems().map((problem) => problemCard(problem));
      if (folder?.state === 'locked') {
        cards.push(problemCard(describeProblem(folder.reason === 'missing' ? 'detached' : 'permission'), button(`Reconnect “${folder.name}”`, () => attempt(async () => {
          const next = await disk.connect();
          say(next.state === 'on' ? `Connected to “${next.name}”.` : `“${next.name}” is still not available.`);
        }), 'primary')));
      }
      alerts.replaceChildren(...cards);
      const projects = workspaces.list();
      const picked = picker.value || workspaces.getActive()?.id;
      picker.replaceChildren(...projects.map((project) => el('option', { value: project.id, textContent: project.name, selected: project.id === picked })));
      picker.hidden = exportOne.hidden = !projects.length;
      const usage = await measureUsage(store).catch(() => null);
      if (!usage || gone) return;
      meter.max = usage.quota || 1;
      meter.value = usage.usage ?? 0;
      usageText.textContent = usage.usage === null ? 'This browser does not say how much space is used.' : `${formatBytes(usage.usage)} of ${formatBytes(usage.quota)} used, including apps saved for offline use.`;
      groups.replaceChildren(...Object.entries(GROUPS).flatMap(([id, [title, noun]]) => [
        el('dt', { textContent: title }), el('dd', { textContent: `${formatBytes(usage.groups[id].bytes)}, ${plural(usage.groups[id].count, noun)}` })]));
      protection.textContent = usage.persisted === null ? 'This browser does not say whether your data is protected.'
        : usage.persisted ? 'Protected: the browser will not clear your data by itself.'
          : 'Not protected: the browser may clear this data when the disk is nearly full.';
      protect.hidden = usage.persisted !== false;
    }
    void refresh();
    const stopDisk = workspaces.subscribe(() => { if (!busy) void refresh(); });
    return () => { gone = true; busy?.abort(); stopDisk(); root.remove(); };
  }
  return { id: 'storage-recovery', title: 'Storage and recovery', icon: 'database', mount };
}
