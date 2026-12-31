/*
 * Joins search, shortcuts, the window switcher and notifications to the desktop. boot.js makes one.
 */
import { DESKTOP_COUNT, isDesktopNumber } from './wm.js';
import { FILES_WINDOW_ID, suggestAppForFile } from './files.js';
import { STORE_WINDOW_ID } from './store.js';
import { SETTINGS_WINDOW_ID } from './settings.js';
import { createSearch, keyCaps } from './search.js';
import { resolveSearchRoots } from './search-index.js';
import { createSwitcher } from './switcher.js';
import { createNotificationCenter } from './notification-center.js';
import { LONG_JOB_MS, alertPlan, createNotifications } from './notifications.js';
import { SHORTCUTS, listenForShortcuts, searchKeys, shortcutKeys } from './shortcuts.js';

const SETTINGS_PAGES = [
  ['personalization', 'Wallpaper', 'background image picture photo', 'photo'],
  ['personalization', 'Accent colour and fonts', 'color text size font appearance', 'palette'],
  ['personalization', 'Dock position and size', 'taskbar hide magnify left right top bottom', 'palette'],
  ['personalization', 'Windows and motion', 'maximize corners opacity shadow animation', 'palette'],
  ['storage', 'Storage and offline use', 'space disk folder computer install offline quota', 'database'],
  ['backup', 'Backup and restore', 'export import save copy', 'lock'],
  ['ai', 'AI providers', 'model api key chatgpt openai claude anthropic gemini grok ollama mistral groq deepseek openrouter', 'sparkles'],
  ['agents', 'Agents and permissions', 'ai mcp claude connect pair confirm activity log', 'shield'],
  ['format', 'Format Phygineer', 'reset erase wipe delete everything start fresh', 'lock'],
];

/** What an app's folder is called, for a file's second line: "Notes · /apps/notes/ideas". */
export function describePath(path, titleOf = () => null) {
  const dir = path.slice(0, path.lastIndexOf('/')) || '/';
  const slug = /^\/apps\/([^/]+)/.exec(dir)?.[1];
  const title = slug && titleOf(slug);
  if (!title) return dir === '/' ? 'Files' : dir.slice(1).split('/').join(' › ');
  return [title, ...dir.split('/').slice(3)].join(' › ');
}

export function createDesktopTools({ wm, state, store, fs, catalog, desktopActions, dockEl, phone, searchIndex = null, workspaces = null } = {}) {
  const { openApp, openFileInApp, showFiles, showStore, showSettings, setTheme, addWidget, goToDesktop, note, showProjects, showAgent, showLibrary, showJobs, showStorage, defaultAppFor = suggestAppForFile } = desktopActions;
  const notices = createNotifications({ store });
  void notices.load();
  const appOf = (slug) => catalog.apps.find((app) => app.slug === slug) ?? null;
  const setting = (key) => state.get().settings[key] === true;
  const inFront = (slug) => !document.hidden && wm.getFocusedId() === slug && !wm.getWindow(slug)?.isMinimized();

  /* Files */
  const showPath = (path) => showFiles()?.reveal(path);
  async function openPath(path, extra = {}) {
    if (typeof desktopActions.openDocument === 'function' && extra.folder !== true) {
      try {
        await desktopActions.openDocument({
          path,
          mode: 'readwrite',
          placement: extra.placement || 'tab',
          page: extra.page,
          line: extra.line,
        });
        return;
      } catch {
        /* Fall through to Files or a suggested app. */
      }
    }
    const record = await fs?.stat(path).catch(() => null);
    if (!record) return say('That file is no longer there.');
    const slug = record.type === 'folder' ? null : defaultAppFor(record);
    if (!slug || !appOf(slug)) return showPath(path);
    openFileInApp(slug, record, { writable: true });
  }
  let noteTimer = null;
  function say(text) {
    note(text);
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => note(''), 6000);
  }

  /* Notifications */
  function outside(title, body = '', run = () => {}) {
    if (!setting('outsideAlerts') || globalThis.Notification?.permission !== 'granted') return;
    try {
      const alert = new Notification(title, { body, icon: '/icon-192.png' });
      alert.onclick = () => { window.focus(); alert.close(); run(); };
    } catch {
      /* Some phones allow this only from a service worker: the message is still in the list. */
    }
  }
  function add(notice, seen = false) {
    const item = notices.add({ ...notice, read: seen });
    if (!item) return null;
    const plan = alertPlan({ seen, hidden: document.hidden, quiet: setting('doNotDisturb'), outside: setting('outsideAlerts') });
    if (plan.toast && !center.isOpen()) center.toast(item);
    if (plan.outside) {
      const from = appOf(item.app)?.title;
      outside(from ? `${from}: ${item.title}` : item.title, item.body, () => (item.path ? openPath(item.path) : item.app && openApp(item.app)));
    }
    return item;
  }
  const appNotice = (slug, notice) => {
    const seen = inFront(slug);
    if (seen && notice.kind === 'error') return; // The app is showing it already.
    add({ ...notice, app: slug }, seen);
  };
  const appJob = (slug, value, { stopped = false } = {}) => {
    const ended = notices.job(slug, value);
    if (!ended || stopped || ended.told || ended.ms < LONG_JOB_MS || inFront(slug)) return;
    add({ app: slug, title: 'Finished', body: 'The work you left running is done.' });
  };
  /** A dialog is waiting. It shows itself on this tab; tell someone who is looking elsewhere. */
  const askOutside = (title, body) => { if (document.hidden && !setting('doNotDisturb')) outside(title, body); };

  const alertsBtn = dockEl.querySelector('[data-dock-action="alerts"]');
  const center = createNotificationCenter({
    notices,
    appInfo: appOf,
    actions: { openApp, openPath, showPath },
    bells: [alertsBtn, phone?.alertsBtn].filter(Boolean),
    settings: {
      get: () => ({ theme: state.get().settings.theme, quiet: setting('doNotDisturb'), outside: setting('outsideAlerts') && globalThis.Notification?.permission === 'granted' }),
      setTheme,
      setQuiet: (on) => state.update({ settings: { doNotDisturb: on } }),
      async setOutside(on) {
        if (on) {
          const answer = globalThis.Notification ? await Notification.requestPermission().catch(() => 'denied') : 'missing';
          if (answer !== 'granted') {
            say(answer === 'missing' ? 'This browser has no alerts outside the tab.' : 'Your browser did not allow alerts. You can change that in its settings for this site.');
            return center.refreshSettings();
          }
        }
        await state.update({ settings: { outsideAlerts: on } });
        center.refreshSettings();
      },
    },
  });
  state.subscribe((event) => { if (event.changed.settings) center.refreshSettings(); });

  /* Windows */
  function focusWindow(id) {
    const win = wm.getWindow(id);
    win?.focus();
    win?.element.querySelector('iframe')?.focus();
  }
  /** After the window in front changed: the keyboard must not stay in an app that is out of sight. */
  function settleFocus() {
    const id = wm.getFocusedId();
    document.activeElement?.blur?.();
    if (id) wm.getWindow(id)?.element.querySelector('iframe')?.focus();
  }
  const putAway = {}; // by desktop
  function showDesktop() {
    const shown = wm.getWindows().filter((win) => !win.minimized && !win.away);
    const here = wm.getDesktop();
    if (shown.length) {
      putAway[here] = shown.map((win) => win.id);
      for (const win of shown) wm.minimize(win.id);
      return settleFocus();
    }
    const still = new Set(wm.getWindows().filter((win) => !win.away).map((win) => win.id));
    const back = (putAway[here] ?? []).filter((id) => still.has(id)); // Some may have moved or closed.
    for (const id of back) wm.getWindow(id).restore();
    if (back.length) focusWindow(back.at(-1));
    delete putAway[here];
  }
  function putDown(win) {
    win.minimize();
    settleFocus();
  }
  function changeDesktop(n) {
    goToDesktop(n);
    settleFocus();
  }
  function sendWindow(n, id = wm.getFocusedId()) {
    if (id && wm.moveToDesktop(id, n)) settleFocus();
  }
  function moveWindow(action) {
    const id = wm.getFocusedId();
    const win = id && wm.getWindow(id);
    if (!win) return;
    const onPhone = phone?.isPhone?.();
    if (action === 'close') void win.requestClose().then((closed) => closed && settleFocus());
    else if (action === 'minimize') putDown(win);
    else if (onPhone) return;
    else if (action === 'up') win.maximize();
    else if (action === 'down') win.getSnap() ? win.unmaximize() : putDown(win);
    else win.snap(action);
  }

  /* The list of shortcuts */
  function showShortcuts() {
    if (document.querySelector('.os-shortcuts')) return;
    const back = document.activeElement;
    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className: className || '', textContent: text || '' });
    const backdrop = make('div', 'os-modal-backdrop');
    const dialog = make('div', 'os-modal os-shortcuts');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Keyboard shortcuts');
    dialog.append(make('h2', 'os-modal-title', 'Keyboard shortcuts'));
    for (const group of new Set(SHORTCUTS.map((item) => item.group))) {
      const list = make('dl');
      for (const item of SHORTCUTS.filter((entry) => entry.group === group)) {
        const row = make('div');
        const keys = make('dd');
        keys.append(keyCaps(item.id === 'search' ? searchKeys() : shortcutKeys(item.id)));
        row.append(make('dt', '', item.label), keys);
        list.append(row);
      }
      dialog.append(make('h3', '', group), list);
    }
    const done = make('button', 'os-btn os-btn-primary', 'Close');
    done.type = 'button';
    const actions = make('div', 'os-modal-actions');
    actions.append(done);
    dialog.append(actions);
    backdrop.append(dialog);
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      back?.focus?.();
    };
    const onKey = (event) => {
      if (event.key !== 'Escape' && event.key !== 'Tab') return;
      event.preventDefault(); // Close is the only stop.
      event.stopPropagation();
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey, true);
    backdrop.addEventListener('pointerdown', (event) => { if (event.target === backdrop) close(); });
    done.addEventListener('click', close);
    document.body.append(backdrop);
    done.focus({ preventScroll: true });
  }

  /* Search */
  function getItems(query) {
    const s = state.get();
    const open = wm.getWindows();
    const openIds = new Set(open.map((win) => win.id));
    const elsewhere = new Map(open.filter((win) => win.away).map((win) => [win.id, `Open on desktop ${win.desktop}`]));
    const mine = new Set(s.subscribed);
    const recent = open.map((win) => win.id).reverse();
    const items = [];
    const typed = query.trim() !== '';
    const system = [
      ['files', FILES_WINDOW_ID, 'Files', 'Your files, folders and Trash', 'folder documents upload trash bin', 'database', showFiles],
      ['store', STORE_WINDOW_ID, 'Store', 'Add apps', 'apps install get more', 'compass', () => showStore()],
      ['settings', SETTINGS_WINDOW_ID, 'Settings', 'Theme, storage, backup and agents', 'preferences options', 'gear', () => showSettings()],
    ];
    if (showProjects) system.push(['projects', 'projects', 'Projects', 'Your projects, recent documents and templates', 'workspace folder home', 'folder', showProjects]);
    if (showAgent) system.push(['agent', 'agent-workbench', 'Agent', 'Work on a project with an AI model', 'ai assistant claude chatgpt gemini grok ollama model', 'sparkles', showAgent]);
    if (showLibrary) system.push(['library', 'library', 'App Library', 'Install, update and manage apps', 'packages zip import rollback permissions uninstall favorites', 'puzzle', showLibrary]);
    if (showJobs) system.push(['jobs', 'jobs', 'Jobs', 'Index PDFs, export files and clean up data', 'workflow queue batch progress csv zip background', 'clock', showJobs]);
    if (showStorage) system.push(['storage-recovery', 'storage-recovery', 'Storage and recovery', 'Back up, restore and free up space', 'export import quota project data', 'database', showStorage]);
    const apps = [...catalog.apps].sort((a, b) => recent.indexOf(b.slug) - recent.indexOf(a.slug) || a.title.localeCompare(b.title));
    for (const app of apps) {
      const running = openIds.has(app.slug);
      if (!typed && !running && !mine.has(app.slug)) continue;
      items.push({
        id: `app:${app.slug}`, group: running && !typed ? 'Open now' : 'Apps', title: app.title, icon: app.icon,
        subtitle: running ? elsewhere.get(app.slug) ?? (typed ? 'Open now' : '') : mine.has(app.slug) ? app.summary : `In the Store · ${app.summary || app.categoryName}`,
        keywords: `${app.categoryName} ${app.summary}`, boost: running ? 4 : mine.has(app.slug) ? 2 : 0,
        run: () => (running ? focusWindow(app.slug) : mine.has(app.slug) ? openApp(app.slug) : showStore(app.slug)),
      });
    }
    for (const [id, winId, title, subtitle, keywords, icon, run] of system) {
      const running = openIds.has(winId);
      items.push({ id: `system:${id}`, group: running && !typed ? 'Open now' : 'Apps', title, subtitle: running ? elsewhere.get(winId) ?? (typed ? 'Open now' : '') : subtitle, keywords, icon, boost: 3, run });
    }
    if (typed) {
      for (const [section, title, keywords, icon] of SETTINGS_PAGES) {
        items.push({ id: `settings:${title}`, group: 'Settings', title, subtitle: 'Settings', keywords, icon, run: () => showSettings(section) });
      }
    }
    const action = (id, title, keywords, icon, run, keys) => items.push({ id: `do:${id}`, group: 'Actions', title, keywords, icon, run, keys });
    const dark = document.documentElement.dataset.theme === 'dark' || (s.settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    action('theme', dark ? 'Use the light theme' : 'Use the dark theme', 'night mode appearance', 'bulb', () => setTheme(dark ? 'light' : 'dark'));
    action('alerts', 'Notifications', 'alerts messages bell', 'bolt', () => center.open(), shortcutKeys('alerts'));
    action('shortcuts', 'Keyboard shortcuts', 'keys hotkeys help', 'key', showShortcuts, shortcutKeys('help'));
    action('widget', 'Add a widget', 'clock weather calendar note clip', 'puzzle', addWidget);
    if (open.some((win) => !win.away)) action('desktop', 'Show the desktop', 'minimize all windows hide', 'cube', showDesktop, shortcutKeys('desktop'));
    if (typed) {
      const quiet = setting('doNotDisturb');
      action('quiet', quiet ? 'Turn off do not disturb' : 'Turn on do not disturb', 'silence mute quiet focus notifications', 'lock', () => state.update({ settings: { doNotDisturb: !quiet } }));
      for (let n = 1; n <= DESKTOP_COUNT && !phone?.isPhone?.(); n++) {
        if (n === wm.getDesktop()) continue;
        action(`go-${n}`, `Go to desktop ${n}`, 'switch space workspace', 'cube', () => changeDesktop(n), shortcutKeys('go', undefined, n));
        if (wm.getFocusedId()) action(`send-${n}`, `Move the window to desktop ${n}`, 'send space workspace', 'cube', () => sendWindow(n), shortcutKeys('send', undefined, n));
      }
      for (const win of wm.getFocusedId() ? ['left', 'right'] : []) {
        if (!phone?.isPhone?.()) action(`snap-${win}`, `Move the window to the ${win} half`, 'snap split tile side', 'sliders', () => moveWindow(win), shortcutKeys(win));
      }
    }
    return items;
  }
  function hideDot(path) {
    return !String(path).split('/').some((part) => part.startsWith('.'));
  }
  function fileHit(hit, extra = {}) {
    const title = hit.title || hit.name || hit.path.slice(hit.path.lastIndexOf('/') + 1) || hit.path;
    const place = describePath(hit.path, (slug) => appOf(slug)?.title);
    return {
      id: `file:${hit.path}`, group: 'Files', title, found: true,
      subtitle: hit.snippet ? `${place} · ${hit.snippet}` : extra.inside ? `${place} · has these words inside` : place,
      icon: hit.type === 'folder' ? 'database' : appOf(suggestAppForFile({ name: title, path: hit.path }))?.icon || 'document',
      run: () => void openPath(hit.path, { page: hit.page, line: hit.line }),
    };
  }
  async function findFiles(query, { scope = 'project', types } = {}) {
    const active = workspaces?.getActive?.();
    const useGlobal = scope === 'global' || !active;
    const roots = useGlobal ? ['/'] : resolveSearchRoots(undefined, workspaces);
    if (searchIndex && typeof searchIndex.searchContent === 'function') {
      await searchIndex.ready();
      const hits = await searchIndex.searchContent({
        query,
        workspaceId: useGlobal ? undefined : active?.id,
        roots: useGlobal ? ['/'] : undefined,
        types,
        limit: 60,
      });
      const rows = (hits || []).filter((hit) => hideDot(hit.path));
      const filtered = types?.length ? rows.filter((hit) => !hit.type || types.includes(hit.type)) : rows;
      if (filtered.length) return filtered.map((hit) => fileHit(hit));
    }
    if (searchIndex && workspaces?.getActive() && roots.length) {
      await searchIndex.ready();
      const { items } = await searchIndex.query(query, { roots, limit: 60 });
      return items.filter((hit) => hideDot(hit.path)).map((hit) => {
        const title = hit.path.slice(hit.path.lastIndexOf('/') + 1) || hit.path;
        const place = describePath(hit.path, (slug) => appOf(slug)?.title);
        return {
          id: `file:${hit.path}`, group: 'Files', title, found: true,
          subtitle: hit.snippet ? `${place} · ${hit.snippet}` : place,
          icon: appOf(suggestAppForFile({ name: title, path: hit.path }))?.icon || 'document',
          run: () => void openPath(hit.path, { page: hit.page, line: hit.line }),
        };
      });
    }
    if (!fs) return [];
    const found = await fs.search(query, { includeContent: true, limit: 60 });
    const words = query.toLowerCase().split(/\s+/);
    return found
      .filter((file) => hideDot(file.path))
      .map((file) => {
        const inside = !words.every((word) => file.path.toLowerCase().includes(word));
        const place = describePath(file.path, (slug) => appOf(slug)?.title);
        return {
          id: `file:${file.path}`, group: 'Files', title: file.name, found: true,
          subtitle: inside ? `${place} · has these words inside` : place,
          icon: file.type === 'folder' ? 'database' : appOf(suggestAppForFile(file))?.icon || 'document',
          run: () => void openPath(file.path),
        };
      });
  }
  const search = createSearch({ getItems, findFiles });
  const switcher = createSwitcher({ wm, onPick: focusWindow });

  /* Shortcuts */
  const waiting = () => Boolean(document.querySelector('.os-modal-backdrop, .os-intro-overlay'));
  /** The way out of an app for someone without a mouse: Tab belongs to the app while it has the keyboard. */
  function focusDock() {
    const bars = [dockEl, document.querySelector('.os-phone-bar')].filter((bar) => bar?.checkVisibility());
    const buttons = bars.flatMap((bar) => [...bar.querySelectorAll('button')]).filter((item) => !item.disabled && item.checkVisibility());
    window.focus(); // From the app's frame back to this page.
    buttons[0]?.focus({ focusVisible: true });
  }
  function run(id) {
    if (waiting()) return;
    if (id === 'switch-end') return void switcher.commit();
    if (id !== 'switch') switcher.close(false);
    if (id !== 'search') search.close({ refocus: false });
    if (id !== 'alerts') center.close({ refocus: false });
    if (id === 'search') search.open();
    else if (id === 'switch') switcher.step(1);
    else if (id === 'alerts') center.open();
    else if (id === 'dock') focusDock();
    else if (id === 'help') showShortcuts();
    else if (id === 'desktop') showDesktop();
    else if (id.startsWith('go-')) changeDesktop(Number(id.at(-1)));
    else if (id.startsWith('send-')) sendWindow(Number(id.at(-1)));
    else moveWindow(id);
  }
  listenForShortcuts(run, { blocked: waiting });
  const searchBtn = dockEl.querySelector('[data-dock-action="search"]');
  searchBtn?.addEventListener('click', () => run('search'));
  if (searchBtn) searchBtn.title = `Search everything (${searchKeys().join(' ')})`;
  if (alertsBtn) alertsBtn.title = `Notifications (${shortcutKeys('alerts').join(' ')})`;

  return {
    run, showDesktop, changeDesktop, sendWindow, openPath, add, appNotice, appJob, askOutside, notices, center, search,
    handlers: {
      'windows.go_to_desktop': ({ desktop }) => {
        if (!isDesktopNumber(desktop)) throw new Error(`There are desktops 1 to ${DESKTOP_COUNT}.`);
        if (phone?.isPhone?.()) throw new Error('The phone layout has no desktops.');
        changeDesktop(desktop);
        return { desktop: wm.getDesktop() };
      },
      'notifications.list': () => ({
        do_not_disturb: setting('doNotDisturb'),
        working: notices.jobs().map(({ app, value }) => ({ app, progress: value === true ? null : value })),
        items: notices.list().map(({ time, read, ...item }) => ({ ...item, time: new Date(time).toISOString(), read })),
      }),
      'notifications.send': ({ title, body = '' }, { agentName }) => {
        const clean = (text, max) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max);
        const words = clean(title, 120);
        if (!words) throw new Error('A title is required.');
        const item = add({ title: words, body: [`From ${agentName}.`, clean(body, 240)].filter(Boolean).join(' '), kind: 'agent' });
        return { id: item.id, shown: !setting('doNotDisturb') };
      },
      'notifications.clear': () => { notices.clear(); return { cleared: true }; },
      'search.query': async ({ query, text, roots, limit, cursor } = {}) => {
        const q = text ?? query ?? '';
        const scope = resolveSearchRoots(roots, workspaces);
        if (!searchIndex || !scope.length) return { items: [], nextCursor: null };
        await searchIndex.ready();
        return searchIndex.query(q, { roots: scope, limit, cursor });
      },
    },
  };
}
