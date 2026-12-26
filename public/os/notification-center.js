/*
 * The notifications panel, the small messages that announce new ones, and the quick settings.
 * All text is set with textContent: titles come from apps and file names.
 */
import { createIconNode } from './catalog.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
function button(label, className, onClick) {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

/** "Just now", "5 min ago", "3 h ago", then the date. */
export function formatAgo(time, now = Date.now()) {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/**
 * appInfo(slug) -> { title, icon }. actions: { openApp, openPath, showPath }.
 * settings: { get() -> { theme, quiet, outside }, setTheme, setQuiet, setOutside }.
 */
export function createNotificationCenter({ notices, appInfo, actions, settings, bells = [], host = document.body } = {}) {
  let panel = null;
  let returnTo = null;
  let ticker = null;
  const toasts = el('div', 'os-toasts');
  toasts.setAttribute('role', 'status');
  toasts.setAttribute('aria-live', 'polite');
  host.append(toasts);

  const infoOf = (app) => (app ? appInfo(app) : null) ?? { title: 'Phygineer', icon: 'sparkles' };

  function card(item, { toast = false, done = () => {} } = {}) {
    const node = el('article', 'os-notice');
    node.dataset.kind = item.kind;
    const info = infoOf(item.app);
    const words = el('div', 'os-notice-words');
    const from = el('div', 'os-notice-from', toast ? info.title : `${info.title} · ${formatAgo(item.time)}`);
    words.append(from, el('div', 'os-notice-title', item.title));
    if (item.body) words.append(el('div', 'os-notice-body', item.body));
    const row = el('div', 'os-notice-actions');
    const act = (label, run) => row.append(button(label, 'os-btn os-btn-sm os-btn-soft', () => { done(); close({ refocus: false }); run(); }));
    if (item.path) {
      act('Open', () => actions.openPath(item.path));
      act('Show in Files', () => actions.showPath(item.path));
    } else if (item.app) act(`Open ${info.title}`, () => actions.openApp(item.app));
    if (row.childElementCount) words.append(row);
    const dismiss = button('×', 'os-notice-dismiss', () => (toast ? done() : notices.remove(item.id)));
    dismiss.setAttribute('aria-label', `Dismiss ${item.title}`);
    node.append(createIconNode(info.icon, 'os-notice-icon'), words, dismiss);
    return node;
  }

  function toast(item) {
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      node.remove();
    };
    const node = card(item, { toast: true, done });
    const wait = () => { timer = setTimeout(done, item.kind === 'error' ? 10_000 : 6000); };
    node.addEventListener('pointerenter', () => clearTimeout(timer));
    node.addEventListener('pointerleave', wait);
    node.addEventListener('focusin', () => clearTimeout(timer));
    node.addEventListener('focusout', wait);
    toasts.append(node);
    while (toasts.childElementCount > 3) toasts.firstElementChild.remove();
    wait();
  }

  function toggleRow(label, hint, on, onChange) {
    const row = el('label', 'os-quick-toggle');
    const words = el('span', 'os-quick-words');
    words.append(el('span', '', label), el('small', '', hint));
    const box = el('input');
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.checked = on;
    box.addEventListener('change', () => onChange(box.checked));
    row.append(words, box);
    return row;
  }

  let quickBox = null;
  let jobBox = null;
  let listBox = null;

  function drawQuick() {
    const now = settings.get();
    const theme = el('div', 'os-quick-theme');
    theme.setAttribute('role', 'group');
    theme.setAttribute('aria-label', 'Theme');
    for (const [value, label] of [['light', 'Light'], ['dark', 'Dark'], ['system', 'Auto']]) {
      const pick = button(label, 'os-quick-theme-btn', () => settings.setTheme(value));
      pick.dataset.value = value;
      pick.setAttribute('aria-pressed', String(now.theme === value));
      theme.append(pick);
    }
    quickBox.replaceChildren(
      theme,
      toggleRow('Do not disturb', 'Collect messages here without showing them', now.quiet, settings.setQuiet),
      toggleRow('Alerts outside this tab', 'When you are in another tab or program', now.outside, settings.setOutside),
    );
  }

  function drawJobs() {
    const jobs = notices.jobs();
    jobBox.hidden = !jobs.length;
    jobBox.replaceChildren(...jobs.map(({ app, value }) => {
      const info = infoOf(app);
      const node = el('div', 'os-job');
      const known = typeof value === 'number';
      const words = el('div', 'os-notice-words');
      words.append(el('div', 'os-notice-title', `${info.title} is working${known ? ` · ${Math.round(value * 100)}%` : '…'}`));
      const bar = el('progress');
      bar.setAttribute('aria-label', `${info.title} progress`);
      if (known) bar.value = value;
      words.append(bar);
      node.append(createIconNode(info.icon, 'os-notice-icon'), words, button('Open', 'os-btn os-btn-sm os-btn-soft', () => { close({ refocus: false }); actions.openApp(app); }));
      return node;
    }));
  }

  function drawList() {
    const items = notices.list();
    listBox.replaceChildren(...items.map((item) => card(item)));
    if (!items.length) listBox.append(el('p', 'os-notices-empty', 'Nothing yet. Finished exports, saved files and answers to agents appear here.'));
    clearBtn.hidden = !items.length;
  }

  const clearBtn = button('Clear all', 'os-btn os-btn-sm os-btn-ghost', () => { notices.clear(); panel?.querySelector('.os-notices-close')?.focus(); });

  function drawBells() {
    const unread = notices.unread();
    const working = notices.jobs().length > 0;
    for (const bell of bells) {
      bell.dataset.count = unread > 9 ? '9+' : String(unread || '');
      bell.classList.toggle('has-unread', unread > 0);
      bell.classList.toggle('is-working', working);
      bell.setAttribute('aria-label', `Notifications${unread ? `, ${unread} new` : ''}${working ? ', working' : ''}`);
      bell.setAttribute('aria-expanded', String(Boolean(panel)));
    }
  }

  function open() {
    if (panel) return close();
    returnTo = document.activeElement;
    toasts.replaceChildren();
    panel = el('section', 'os-notices');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Notifications');
    const head = el('header', 'os-notices-head');
    const shut = button('×', 'os-notice-dismiss os-notices-close', () => close());
    shut.setAttribute('aria-label', 'Close notifications');
    head.append(el('h2', '', 'Notifications'), clearBtn, shut);
    quickBox = el('div', 'os-quick');
    jobBox = el('div', 'os-jobs');
    listBox = el('div', 'os-notices-list');
    panel.append(head, quickBox, jobBox, listBox);
    host.append(panel);
    drawQuick();
    drawJobs();
    drawList();
    notices.readAll();
    drawBells();
    shut.focus();
    ticker = setInterval(drawList, 60_000);
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
  }

  function close({ refocus = true } = {}) {
    if (!panel) return;
    clearInterval(ticker);
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', onBlur);
    panel.remove();
    panel = null;
    if (refocus) returnTo?.focus?.();
    drawBells();
  }

  const onOutside = (event) => {
    if (panel.contains(event.target) || bells.some((bell) => bell.contains(event.target))) return;
    close({ refocus: false });
  };
  // A click inside an app's frame never reaches this page; the page losing focus to it does.
  const onBlur = () => setTimeout(() => { if (document.activeElement?.tagName === 'IFRAME') close({ refocus: false }); }, 0);
  const onKey = (event) => {
    if (event.key !== 'Escape' || document.querySelector('.os-modal-backdrop, .os-search-overlay')) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  let lastList = '';
  const stop = notices.subscribe(() => {
    if (panel) {
      drawJobs();
      // Redraw the list only when it changed, so a running job does not take the focus away from it.
      const key = notices.list().map((item) => item.id).join();
      if (key !== lastList) {
        lastList = key;
        const inside = listBox.contains(document.activeElement);
        drawList();
        if (inside) panel.querySelector('.os-notices-close').focus();
        notices.readAll();
      }
    }
    drawBells();
  });
  for (const bell of bells) bell.addEventListener('click', open);
  drawBells();

  return {
    open,
    close,
    toast,
    refreshSettings: () => panel && drawQuick(),
    isOpen: () => Boolean(panel),
    destroy() {
      stop();
      close({ refocus: false });
      toasts.remove();
    },
  };
}
