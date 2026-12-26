/*
 * App Library: every app on this desktop, and the life of installed ones: install, update, roll back,
 * uninstall, permissions, commands and default apps. The rules are in packages.js and
 * app-platform.js; this shows them. createLibraryPane() returns what registerPane() takes.
 */
import { createIconNode } from './catalog.js';
import { describeCapability } from './app-platform.js';
import { askInstall, askParams, askRollback, askUninstall, reviewProposal, showPackageErrors, showResult } from './app-library-dialogs.js';
import { button, el, searchIcon } from './app-library-ui.js';

export const LIBRARY_PANE_ID = 'library';
const RECOVERED = {
  aborted_install: (item) => `Installing ${item.title} was interrupted, so it was not installed. You can try again.`,
  reverted_updating: (item) => `Updating ${item.title} was interrupted. Version ${item.activeVersion} and its data are still in place.`,
  reverted_rolling_back: (item) => `Going back to an older ${item.title} was interrupted. Version ${item.activeVersion} is still in use.`,
  completed_uninstall: (item) => `Uninstalling ${item.title} was interrupted and has now been finished.`,
};

/**
 * platform: createAppPlatform(). favorites: { has(slug), toggle(slug), subscribe(fn) }.
 * getWorkspace(): the project commands run in. files: { list(workspace), readText(path) }.
 * importMadeApp(file): installs a single-file app, or null. companion: { mount(el) }, or null.
 */
export function createLibraryPane({ platform, catalog, openApp, favorites, getWorkspace, files, onInstalled = async () => {}, importMadeApp = null, companion = null }) {
  const { registry, defaults, proposals } = platform;
  let installHere = null; // set while the library is on screen or kept

  function mount(root, ctx = {}) {
    let view = ctx.section ?? 'all';
    let slug = ctx.app ?? null;
    let query = '';
    let busy = false;
    let unmountCompanion = null;

    const notice = el('p', { class: 'os-lib-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const say = (text, isError = false) => {
      notice.textContent = text;
      notice.hidden = !text;
      notice.classList.toggle('is-error', isError);
    };
    const search = el('input', { type: 'search', class: 'os-search-input', placeholder: 'Search apps', 'aria-label': 'Search apps', oninput: () => { query = search.value.trim().toLowerCase(); slug = null; if (!['all', 'installed', 'favorites'].includes(view)) view = 'all'; render(); } });
    const picker = el('input', { type: 'file', accept: '.zip,.phyapp,.json', hidden: true, 'aria-label': 'App package file', async onchange() {
      const file = picker.files?.[0];
      picker.value = '';
      if (file) await installFile(file);
    } });
    const nav = el('nav', { class: 'os-lib-nav', 'aria-label': 'App Library' });
    const content = el('div', { class: 'os-lib-content', tabIndex: -1 });
    const shell = el('div', { class: 'os-lib' },
      el('header', { class: 'os-lib-head' }, el('div', { class: 'os-search-field' }, searchIcon(), search), button('Install from file…', () => picker.click(), 'primary'), picker),
      notice, el('div', { class: 'os-lib-body' }, nav, content));

    /** Run one change at a time and say how it went. */
    let idle = Promise.resolve(); // Settles when the change that is running is done.
    async function act(work) {
      if (busy) return;
      busy = true;
      let done;
      idle = new Promise((resolve) => { done = resolve; });
      shell.setAttribute('aria-busy', 'true');
      try {
        const text = await work();
        if (text) say(text);
      } catch (err) {
        say(err.message, true);
      } finally {
        busy = false;
        shell.removeAttribute('aria-busy');
        render();
        done();
      }
    }

    async function installFile(file) {
      while (busy) await idle; // Do not lose a file chosen while something else finishes.
      await act(async () => {
        say('');
        if (/\.json$/i.test(file.name) && importMadeApp) return importMadeApp(file);
        let info;
        try {
          info = await registry.inspect(await file.arrayBuffer());
        } catch (err) {
          await showPackageErrors(err, file.name);
          return '';
        }
        const { manifest } = info;
        if (info.action === 'same') return `${manifest.title} ${manifest.version} is already installed.`;
        if (info.action === 'older') return `${manifest.title} ${info.currentVersion} is newer than this file (${manifest.version}). To go back, open the app’s page here and choose Roll back.`;
        const approvedPermissions = await askInstall(info);
        if (!approvedPermissions) return '';
        const current = registry.get(manifest.id);
        if (current && !await platform.closeForChange(current.storageSlug)) return `${manifest.title} was not updated, because its window is still open.`;
        const record = await registry.install(info, { approvedPermissions });
        if (info.action === 'install') await onInstalled(record);
        slug = record.storageSlug;
        view = 'installed';
        return info.action === 'update' ? `Updated ${manifest.title} to ${record.activeVersion}.` : `Installed ${manifest.title}.`;
      });
    }

    const rollBack = (record) => act(async () => {
      const { title } = record.activeManifest;
      const choice = await askRollback(await registry.planRollback(record.id), title);
      if (!choice) return '';
      if (!await platform.closeForChange(record.storageSlug)) return `${title} was not changed, because its window is still open.`;
      const result = await registry.rollback(record.id, choice);
      const data = { preserved: 'Its saved data was kept.', restored_snapshot: 'Its saved data from before the update is back.', reset_incompatible: 'It starts without saved data.' }[result.dataMigration] ?? '';
      const off = result.missingCapabilities.map((id) => describeCapability(id).title.toLowerCase());
      return `${title} is back at version ${result.activeVersion}. ${data}${off.length ? ` Turned off: ${off.join(', ')}.` : ''}`;
    });

    const uninstall = (record) => act(async () => {
      const { title } = record.activeManifest;
      const choice = await askUninstall(title);
      if (!choice) return '';
      await registry.uninstall(record.id, choice);
      slug = null;
      return `Uninstalled ${title}. ${choice.removeData ? 'Its saved data was deleted.' : 'Its saved data was kept.'}`;
    });

    const run = (command) => act(async () => {
      const workspace = getWorkspace();
      if (!workspace) return 'Open a project first. Commands run on the files of a project.';
      const params = await askParams(command, { files: await files.list(workspace, command.appSlug).catch(() => []) });
      if (!params) return '';
      say(`Running ${command.title}…`);
      const answer = await registry.invokeCommand({ appId: command.appId, commandId: command.id, params, workspaceId: workspace.id });
      say('');
      if (!answer.ok) throw new Error(answer.error.message);
      const { result } = answer;
      if (command.effect !== 'write') { await showResult(command.title, result); return ''; }
      if (result.status !== 'proposed') return result.summary || 'The command has nothing to change.';
      const outcome = await reviewProposal({ proposals, proposal: proposals.get(result.proposalId), readText: files.readText });
      if (!outcome) return 'Discarded. No file was changed.';
      const applied = outcome.changes.filter((change) => change.status === 'applied').length;
      return `Changed ${applied} of ${outcome.changes.length} ${outcome.changes.length === 1 ? 'file' : 'files'}.`;
    });

    function star(app) {
      const on = favorites.has(app.slug);
      return button(on ? '★' : '☆', () => act(async () => { await favorites.toggle(app.slug); }), 'ghost', {
        'aria-label': `${on ? 'Remove' : 'Add'} ${app.title} ${on ? 'from' : 'to'} favorites`, 'aria-pressed': String(on), title: 'Favorites stay in the dock',
      });
    }

    function renderGrid() {
      const apps = catalog.apps.filter((app) => (view === 'installed' ? app.packaged || app.userMade : view === 'favorites' ? favorites.has(app.slug) : true))
        .filter((app) => !query || `${app.title} ${app.summary ?? ''} ${app.categoryName ?? ''}`.toLowerCase().includes(query));
      if (!apps.length) {
        const text = query ? `No app matches “${search.value.trim()}”.` : view === 'installed' ? 'You have not installed any apps yet. Choose “Install from file…”, or drop a package here.' : 'No favorites yet. Press ☆ on an app to keep it in the dock.';
        content.replaceChildren(el('div', { class: 'os-empty-state' }, text));
        return;
      }
      content.replaceChildren(el('div', { class: 'os-lib-grid' }, apps.map((app) => el('article', { class: 'os-lib-card', 'data-app': app.slug },
        el('button', { type: 'button', class: 'os-lib-card-main', onclick: () => { slug = app.slug; render(); content.focus(); }, 'aria-label': `Details of ${app.title}` },
          createIconNode(app.icon, 'os-lib-icon'),
          el('span', { class: 'os-lib-card-text' }, el('strong', {}, app.title), el('small', {}, app.packaged ? `Installed · ${app.version}` : app.categoryName ?? ''), el('span', { class: 'os-lib-summary' }, app.summary ?? ''))),
        el('div', { class: 'os-lib-card-actions' }, button('Open', () => openApp(app.slug), 'soft', { 'aria-label': `Open ${app.title}` }), star(app))))));
    }

    function permissionRow(record, permission) {
      const about = describeCapability(permission.id);
      const box = el('input', { type: 'checkbox', role: 'switch', checked: permission.state === 'granted', disabled: !about.supported, onchange: () => act(async () => {
        const on = box.checked;
        await registry.setPermission(record.id, permission.id, on);
        return `${record.activeManifest.title} ${on ? 'may now' : 'can no longer'}: ${about.title.toLowerCase()}.${on ? '' : ' If it was open, it has been restarted.'}`;
      }) });
      return el('label', { class: 'os-lib-capability', 'data-capability': permission.id }, box,
        el('span', {}, el('strong', {}, about.title), el('small', {}, permission.state === 'undecided' ? `${about.detail} The app will ask when it needs this.` : about.detail)));
    }
    const permissionRows = (record) => {
      const rows = registry.listPermissions(record.id).map((permission) => permissionRow(record, permission));
      return rows.length ? rows : [el('p', {}, 'It asks for no access to your documents.')];
    };

    function renderDetail(app) {
      const record = app.packaged ? registry.get(app.packageId) : null;
      const section = (title, ...children) => el('section', { class: 'os-lib-section' }, el('h3', {}, title), ...children);
      const workspace = getWorkspace();
      const commands = record ? registry.listCommands({ workspaceId: workspace?.id }).filter((command) => command.appId === record.id) : [];
      const extensions = record ? [...new Set(record.activeManifest.fileHandlers.flatMap((handler) => handler.extensions))] : [];
      content.replaceChildren(el('article', { class: 'os-lib-detail', 'data-app': app.slug },
        button('‹ Back', () => { slug = null; render(); }, 'ghost'),
        el('header', { class: 'os-lib-hero' }, createIconNode(app.icon, 'os-lib-icon is-large'), el('div', {}, el('h2', {}, app.title),
          el('p', { class: 'os-lib-meta' }, record ? `${record.id} · version ${record.activeVersion}` : app.userMade ? 'Made on this desktop' : `Comes with Phygineer · ${app.categoryName ?? ''}`))),
        el('p', {}, app.summary ?? ''),
        el('div', { class: 'os-lib-actions' }, button('Open', () => openApp(app.slug), 'primary'), star(app),
          record?.previousVersion ? button(`Roll back to ${record.previousVersion}…`, () => rollBack(record)) : null,
          record ? button('Update from file…', () => picker.click()) : null,
          record ? button('Uninstall…', () => uninstall(record), 'danger-ghost') : null),
        record ? section('Permissions', ...permissionRows(record)) : null,
        record ? section('Commands', commands.length ? el('ul', { class: 'os-lib-rows' }, commands.map((command) => el('li', { 'data-command': command.id },
          el('span', {}, el('strong', {}, command.title), el('small', {}, command.reason || (command.effect === 'write' ? 'Proposes file changes for you to review' : 'Only reads'))),
          button('Run', () => run(command), 'soft', { disabled: !command.available, 'aria-label': `Run ${command.title}` })))) : el('p', {}, 'None.'),
          commands.length && workspace ? el('small', {}, `Runs in ${workspace.name}.`) : null) : null,
        record ? section('Opens these files', extensions.length ? el('p', { class: 'os-lib-chips' }, extensions.map((extension) => el('span', { class: 'os-badge' }, extension)), button('Choose default apps', () => { slug = null; view = 'defaults'; render(); }, 'ghost')) : el('p', {}, 'None.')) : null));
    }

    function renderDefaults() {
      content.replaceChildren(el('h2', {}, 'Default apps'), el('p', { class: 'os-lib-meta' }, 'The app that opens a file when you do not pick one.'),
        el('ul', { class: 'os-lib-rows' }, defaults.types().map((type) => {
          const select = el('select', { class: 'os-input-sm', 'aria-label': `App for ${type.extension} files`, onchange: () => act(async () => {
            await defaults.set(type.extension, select.value);
            return `${type.extension} files now open in ${type.apps.find((app) => app.appId === select.value).title}.`;
          }) }, type.apps.map((app) => el('option', { value: app.appId, selected: app.appId === type.appId }, app.title)));
          return el('li', { 'data-extension': type.extension }, el('strong', {}, type.extension), select);
        })));
    }

    function renderPermissions() {
      const records = registry.list();
      const kept = el('div');
      content.replaceChildren(el('h2', {}, 'App permissions'), el('p', { class: 'os-lib-meta' }, 'Turning something off takes effect at once: running commands stop, and an open app restarts without the documents it had.'),
        ...(records.length ? records.map((record) => el('section', { class: 'os-lib-section', 'data-app': record.storageSlug }, el('h3', {}, record.activeManifest.title), ...permissionRows(record))) : [el('p', {}, 'No installed apps.')]), kept);
      void registry.listKeptData().then((items) => {
        if (items.length) kept.replaceChildren(el('section', { class: 'os-lib-section' }, el('h3', {}, 'Data of uninstalled apps'), el('ul', { class: 'os-lib-rows' }, items.map((item) => el('li', {}, el('strong', {}, item.title),
          button('Delete data', () => act(async () => { await registry.removeKeptData(item.slug); return `Deleted the saved data of ${item.title}.`; }), 'danger-ghost'))))));
      }).catch(() => {});
    }

    function render() {
      unmountCompanion?.();
      unmountCompanion = null;
      const installed = catalog.apps.filter((app) => app.packaged || app.userMade).length;
      const sections = [['all', `All apps (${catalog.apps.length})`], ['installed', `Installed (${installed})`], ['favorites', 'Favorites'], ['defaults', 'Default apps'], ['permissions', 'Permissions'], ...(companion ? [['companion', 'Browser companion']] : [])];
      nav.replaceChildren(...sections.map(([id, label]) => el('button', { type: 'button', class: 'os-lib-nav-btn', 'data-section': id, 'aria-current': view === id && !slug ? 'page' : null, onclick: () => { view = id; slug = null; say(''); render(); } }, label)));
      const app = slug && catalog.apps.find((entry) => entry.slug === slug);
      if (app) renderDetail(app);
      else if (view === 'defaults') renderDefaults();
      else if (view === 'permissions') renderPermissions();
      else if (view === 'companion') { content.replaceChildren(); unmountCompanion = companion.mount(content); }
      else renderGrid();
    }

    const over = (event) => { if ([...event.dataTransfer?.types ?? []].includes('Files')) { event.preventDefault(); shell.classList.toggle('is-drop', event.type === 'dragover'); } };
    shell.addEventListener('dragover', over);
    shell.addEventListener('dragleave', over);
    shell.addEventListener('drop', (event) => { over(event); const file = event.dataTransfer?.files?.[0]; if (file) void installFile(file); });

    // The companion view keeps a half-typed clip, so other changes do not redraw it.
    const refresh = () => { if (!busy && !(view === 'companion' && !slug)) render(); };
    const stops = [registry.subscribe(refresh), defaults.subscribe(refresh), favorites.subscribe(refresh)];
    if (platform.recovered.length) say(platform.recovered.map((item) => RECOVERED[item.action]?.(item)).filter(Boolean).join(' '));
    root.append(shell);
    render();
    installHere = installFile;
    return () => {
      installHere = null;
      for (const stop of stops) stop();
      unmountCompanion?.();
      shell.remove();
    };
  }
  return { id: LIBRARY_PANE_ID, title: 'App Library', icon: 'puzzle', mount, /** Start installing a package file. The library has to be open; it asks the person as usual. */ install: (file) => installHere?.(file) };
}
