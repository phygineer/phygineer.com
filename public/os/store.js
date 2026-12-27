/*
 * Store app for Phygineer Web OS.
 * Browse apps by category, inspect app details, subscribe and unsubscribe.
 * Unsubscribing asks for confirmation by default and removes saved app data
 * (kv:<slug>:*) only after confirmation.
 * Pure helpers do not touch DOM or IndexedDB at import time.
 */
import { createIconNode as createSharedIconNode } from './catalog.js';
import { KV, isValidSlug } from './keys.js';

export const STORE_WINDOW_ID = 'os-store';
export const DEFAULT_CONFIRM_UNSUBSCRIBE = true;

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function cloneState(state) {
  return structuredClone(state || {});
}

/**
 * Return whether unsubscribing should ask the user for confirmation first.
 * Defaults to true unless explicitly turned off in settings.
 */
export function shouldConfirmUnsubscribe(settings) {
  if (settings && typeof settings.confirmUnsubscribe === 'boolean') {
    return settings.confirmUnsubscribe;
  }
  return DEFAULT_CONFIRM_UNSUBSCRIBE;
}

/**
 * Group catalog apps by their categories in category display order.
 * Empty categories are kept only when includeEmpty is true.
 */
export function groupAppsByCategory(categories, apps, { includeEmpty = false } = {}) {
  const safeCategories = Array.isArray(categories) ? categories : [];
  const safeApps = Array.isArray(apps) ? apps : [];

  const buckets = new Map();
  for (const category of safeCategories) {
    if (!category || !category.slug) continue;
    buckets.set(category.slug, { category, apps: [] });
  }

  for (const app of safeApps) {
    if (!app || !app.slug) continue;
    const slug = app.category || 'other';
    if (!buckets.has(slug)) {
      buckets.set(slug, {
        category: {
          slug,
          name: app.categoryName || slug,
          title: app.categoryName || slug,
          description: '',
          icon: app.icon || 'atom',
          accent: app.categoryAccent || null,
          sortOrder: Number.MAX_SAFE_INTEGER,
        },
        apps: [],
      });
    }
    buckets.get(slug).apps.push(app);
  }

  const groups = [...buckets.values()];
  return includeEmpty ? groups : groups.filter((group) => group.apps.length > 0);
}

/**
 * Filter store apps by optional category slug and multi-term search query.
 */
export function filterStoreApps(apps, { category = 'all', query = '' } = {}) {
  const safeApps = Array.isArray(apps) ? apps : [];
  const activeCategory = cleanText(category);
  const terms = cleanText(query).toLowerCase().split(/\s+/).filter(Boolean);

  return safeApps.filter((app) => {
    if (!app || !app.slug) return false;
    if (activeCategory && activeCategory !== 'all' && app.category !== activeCategory) {
      return false;
    }
    if (terms.length === 0) return true;
    const haystack = [app.title, app.summary, app.category, app.categoryName]
      .filter((part) => typeof part === 'string')
      .join(' ')
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/**
 * Pure state transition: subscribe to an app slug.
 */
export function applySubscribe(state, slug) {
  const next = cloneState(state);
  const id = cleanText(slug);
  if (!id || !isSafeKey(id)) return next;

  const subscribed = Array.isArray(next.subscribed) ? [...next.subscribed] : [];
  if (!subscribed.includes(id)) {
    subscribed.push(id);
  }
  next.subscribed = subscribed;
  return next;
}

/**
 * Pure state transition: unsubscribe from an app slug.
 * Removes the slug from subscribed, pinned, icons, windows, and any folders.
 * If removing from a folder leaves a single app, dissolves the folder and keeps
 * the remaining app's icon at the folder's position.
 */
export function applyUnsubscribe(state, slug) {
  const next = cloneState(state);
  const id = cleanText(slug);
  if (!id || !isSafeKey(id)) return next;

  next.subscribed = Array.isArray(next.subscribed)
    ? next.subscribed.filter((item) => item !== id)
    : [];
  next.pinned = Array.isArray(next.pinned)
    ? next.pinned.filter((item) => item !== id)
    : [];

  if (next.icons && typeof next.icons === 'object') {
    delete next.icons[id];
  } else {
    next.icons = {};
  }

  if (next.windows && typeof next.windows === 'object') {
    delete next.windows[id];
  }

  if (next.folders && typeof next.folders === 'object') {
    for (const folderId of Object.keys(next.folders)) {
      if (!isSafeKey(folderId)) continue;
      const folder = next.folders[folderId];
      if (!folder || !Array.isArray(folder.apps) || !folder.apps.includes(id)) continue;

      const remaining = folder.apps.filter((item) => item !== id);
      if (remaining.length === 0) {
        delete next.folders[folderId];
        delete next.icons[folderId];
      } else if (remaining.length === 1) {
        const lastSlug = remaining[0];
        if (isSafeKey(lastSlug) && next.icons[folderId] && !next.icons[lastSlug]) {
          next.icons[lastSlug] = { ...next.icons[folderId] };
        }
        delete next.folders[folderId];
        delete next.icons[folderId];
      } else {
        folder.apps = remaining;
      }
    }
  }

  return next;
}

/**
 * Remove every saved kv:<slug>:* entry for an app from storage.
 * Returns the number of deleted entries.
 */
export async function removeAppSavedData(store, slug) {
  if (!store || typeof store.keys !== 'function' || typeof store.delete !== 'function') {
    return 0;
  }
  if (!isValidSlug(slug)) return 0;
  const prefix = `kv:${slug}:`;
  const keys = await store.keys(KV, prefix);
  await Promise.all(keys.map((key) => store.delete(KV, key)));
  return keys.length;
}

/**
 * Subscribe to an app and persist via state.update().
 */
export async function subscribeApp({ state, slug } = {}) {
  if (!state || typeof state.update !== 'function') {
    throw new TypeError('subscribeApp() requires a state manager');
  }
  return state.update((draft) => applySubscribe(draft, slug));
}

/**
 * Unsubscribe from an app.
 * When confirmation is required by settings (default: true), invokes confirmFn
 * unless `confirmed: true` was explicitly passed. Saved app data is deleted ONLY
 * after confirmation succeeds.
 */
export async function unsubscribeApp({
  state,
  store = null,
  slug,
  appTitle = null,
  confirmed = false,
  confirmFn = null,
  onUnsubscribe = null,
} = {}) {
  if (!state || typeof state.update !== 'function') {
    throw new TypeError('unsubscribeApp() requires a state manager');
  }
  const id = cleanText(slug);
  if (!id) return { unsubscribed: false, deletedKeys: 0 };

  const current = state.get();
  if (!Array.isArray(current.subscribed) || !current.subscribed.includes(id)) {
    return { unsubscribed: false, deletedKeys: 0 };
  }

  const needsConfirm = !confirmed && shouldConfirmUnsubscribe(current.settings);
  if (needsConfirm) {
    if (typeof confirmFn !== 'function') {
      return { unsubscribed: false, cancelled: true, deletedKeys: 0 };
    }
    const label = cleanText(appTitle) || id;
    const accepted = await confirmFn({
      slug: id,
      title: label,
      message: `Unsubscribe from ${label} and delete its saved data?`,
    });
    if (!accepted) {
      return { unsubscribed: false, cancelled: true, deletedKeys: 0 };
    }
  }

  const deletedKeys = await removeAppSavedData(store, id);
  await state.update((draft) => applyUnsubscribe(draft, id));
  if (typeof onUnsubscribe === 'function') {
    onUnsubscribe(id);
  }
  return { unsubscribed: true, cancelled: false, deletedKeys };
}

/* -------------------------------------------------------------------------- */
/*                                 Store DOM                                  */
/* -------------------------------------------------------------------------- */

function createIconNode(iconName, className = 'os-app-icon') {
  return createSharedIconNode(iconName, className);
}

function createBackIcon() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', 'M15 6l-6 6 6 6');
  svg.append(path);
  return svg;
}

function createSearchIcon() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS(NS, 'circle');
  circle.setAttribute('cx', '11');
  circle.setAttribute('cy', '11');
  circle.setAttribute('r', '6.5');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', 'M16 16l4 4');
  svg.append(circle, path);
  return svg;
}

/**
 * Show an accessible confirmation modal inside the OS shell.
 * Resolves to true when confirmed, false when cancelled or dismissed.
 */
export function showConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  host = document.body,
  signal = null,
} = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const previouslyFocused = document.activeElement;

    const backdrop = document.createElement('div');
    backdrop.className = 'os-modal-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const dialog = document.createElement('div');
    dialog.className = 'os-modal';
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');

    const headingId = `os-modal-title-${Math.random().toString(36).slice(2, 8)}`;
    const descId = `os-modal-desc-${Math.random().toString(36).slice(2, 8)}`;
    dialog.setAttribute('aria-labelledby', headingId);
    dialog.setAttribute('aria-describedby', descId);

    const heading = document.createElement('h2');
    heading.id = headingId;
    heading.className = 'os-modal-title';
    heading.textContent = title || 'Confirm action';

    const desc = document.createElement('p');
    desc.id = descId;
    desc.className = 'os-modal-desc';
    desc.textContent = message || '';

    const actions = document.createElement('div');
    actions.className = 'os-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'os-btn os-btn-secondary';
    cancelBtn.textContent = cancelLabel;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = danger ? 'os-btn os-btn-danger' : 'os-btn os-btn-primary';
    confirmBtn.textContent = confirmLabel;

    actions.append(cancelBtn, confirmBtn);
    dialog.append(heading, desc, actions);
    backdrop.append(dialog);
    host.append(backdrop);

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
      resolve(result);
    };

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    };

    // The agent's call ended (it timed out on the server): the question no longer stands.
    const onAbort = () => finish(false);
    signal?.addEventListener('abort', onAbort, { once: true });

    cancelBtn.addEventListener('click', () => finish(false));
    confirmBtn.addEventListener('click', () => finish(true));
    backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === backdrop) finish(false);
    });
    document.addEventListener('keydown', onKeyDown, true);
    cancelBtn.focus();
  });
}

/**
 * Create the interactive Store DOM view and controller.
 */
export function createStoreView({
  catalog,
  state,
  store = null,
  openApp = null,
  onUnsubscribe = null,
  initialCategory = 'all',
  confirmFn = null,
  madeApps = null,
} = {}) {
  const categories = catalog?.categories ?? [];
  const apps = catalog?.apps ?? [];
  // Read the live list: apps made on this desktop come and go while the Store is open.
  const appsBySlug = {
    get: (slug) => apps.find((app) => app.slug === slug),
    has: (slug) => apps.some((app) => app.slug === slug),
  };

  let activeCategory = initialCategory || 'all';
  let searchQuery = '';
  let detailSlug = null;
  let pendingUnsubscribeSlug = null;
  let statusMessage = '';

  const root = document.createElement('div');
  root.className = 'os-store';

  const header = document.createElement('div');
  header.className = 'os-store-header';

  const searchWrap = document.createElement('div');
  searchWrap.className = 'os-search-field';
  searchWrap.append(createSearchIcon());

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'os-search-input';
  searchInput.placeholder = 'Search apps, topics, or summaries';
  searchInput.setAttribute('aria-label', 'Search Store');
  searchWrap.append(searchInput);

  const countBadge = document.createElement('span');
  countBadge.className = 'os-store-count';
  countBadge.setAttribute('aria-live', 'polite');

  header.append(searchWrap, countBadge);

  /** Run a made-app action and say what happened, or show why it failed. */
  async function runMadeAppAction(action) {
    try {
      const message = await action();
      if (message) setNotice(message);
    } catch (err) {
      setNotice(err?.message || 'That did not work.');
    }
  }

  if (madeApps) {
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.hidden = true;
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) void runMadeAppAction(() => madeApps.importFile(file));
    });
    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'os-btn os-btn-sm os-btn-secondary os-store-import';
    importBtn.textContent = 'Import app';
    importBtn.addEventListener('click', () => fileInput.click());
    header.append(importBtn, fileInput);
  }

  const layout = document.createElement('div');
  layout.className = 'os-store-layout';

  const sidebar = document.createElement('nav');
  sidebar.className = 'os-store-categories';
  sidebar.setAttribute('aria-label', 'App categories');

  const content = document.createElement('div');
  content.className = 'os-store-content';

  const statusBar = document.createElement('div');
  statusBar.className = 'os-sr-only';
  statusBar.setAttribute('role', 'status');
  statusBar.setAttribute('aria-live', 'polite');

  const notice = document.createElement('div');
  notice.className = 'os-store-notice';
  notice.setAttribute('role', 'status');
  notice.hidden = true;

  function setNotice(text) {
    notice.textContent = text;
    notice.hidden = !text;
  }

  layout.append(sidebar, content);
  root.append(header, notice, layout, statusBar);

  function announce(msg) {
    statusMessage = msg;
    statusBar.textContent = '';
    requestAnimationFrame(() => {
      statusBar.textContent = statusMessage;
    });
  }

  function isSubscribed(slug) {
    return Boolean(state?.get?.()?.subscribed?.includes(slug));
  }

  function isPinned(slug) {
    return Boolean(state?.get?.()?.pinned?.includes(slug));
  }

  async function handleSubscribe(slug) {
    await subscribeApp({ state, slug });
    const title = appsBySlug.get(slug)?.title || slug;
    announce(`Subscribed to ${title}`);
  }

  async function handleUnsubscribe(slug) {
    const app = appsBySlug.get(slug);
    const title = app?.title || slug;
    const current = state.get();

    if (shouldConfirmUnsubscribe(current.settings) && typeof confirmFn !== 'function') {
      pendingUnsubscribeSlug = slug;
      renderContent();
      return;
    }

    const res = await unsubscribeApp({
      state,
      store,
      slug,
      appTitle: title,
      confirmFn,
      onUnsubscribe,
    });
    if (res.unsubscribed) {
      pendingUnsubscribeSlug = null;
      announce(`Unsubscribed from ${title} and removed saved data`);
    }
  }

  async function confirmPendingUnsubscribe(slug) {
    const app = appsBySlug.get(slug);
    const title = app?.title || slug;
    pendingUnsubscribeSlug = null;
    const res = await unsubscribeApp({
      state,
      store,
      slug,
      appTitle: title,
      confirmed: true,
      onUnsubscribe,
    });
    if (res.unsubscribed) {
      announce(`Unsubscribed from ${title} and removed saved data`);
    }
    renderContent();
  }

  async function handleTogglePin(slug) {
    const title = appsBySlug.get(slug)?.title || slug;
    await state.update((draft) => {
      const pinned = Array.isArray(draft.pinned) ? [...draft.pinned] : [];
      const idx = pinned.indexOf(slug);
      if (idx === -1) {
        pinned.push(slug);
        announce(`Pinned ${title} to dock`);
      } else {
        pinned.splice(idx, 1);
        announce(`Unpinned ${title} from dock`);
      }
      draft.pinned = pinned;
    });
  }

  function renderCategories() {
    sidebar.replaceChildren();
    const groups = groupAppsByCategory(categories, apps);

    const makeCatBtn = (slug, label, iconName, count) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'os-store-cat-btn';
      btn.dataset.category = slug;
      const active = activeCategory === slug && !detailSlug;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));

      btn.append(createIconNode(iconName, 'os-store-cat-icon'));

      const text = document.createElement('span');
      text.className = 'os-store-cat-label';
      text.textContent = label;
      btn.append(text);

      const num = document.createElement('span');
      num.className = 'os-store-cat-count';
      num.textContent = String(count);
      btn.append(num);

      btn.addEventListener('click', () => {
        activeCategory = slug;
        detailSlug = null;
        pendingUnsubscribeSlug = null;
        render();
      });

      return btn;
    };

    sidebar.append(makeCatBtn('all', 'All Apps', 'sparkles', apps.length));
    for (const group of groups) {
      sidebar.append(
        makeCatBtn(group.category.slug, group.category.name, group.category.icon, group.apps.length),
      );
    }
  }

  function renderConfirmBar(app) {
    const bar = document.createElement('div');
    bar.className = 'os-store-confirm';
    bar.setAttribute('role', 'alertdialog');
    bar.setAttribute('aria-label', `Confirm unsubscribe from ${app.title}`);

    const text = document.createElement('p');
    text.className = 'os-store-confirm-text';
    text.textContent = `Unsubscribe from ${app.title}? Its saved data on this device will be permanently removed.`;

    const actions = document.createElement('div');
    actions.className = 'os-store-confirm-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'os-btn os-btn-secondary';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      pendingUnsubscribeSlug = null;
      renderContent();
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'os-btn os-btn-danger';
    deleteBtn.textContent = 'Unsubscribe & delete data';
    deleteBtn.addEventListener('click', () => {
      void confirmPendingUnsubscribe(app.slug);
    });

    actions.append(cancelBtn, deleteBtn);
    bar.append(text, actions);
    return bar;
  }

  function renderAppDetail(app) {
    const wrap = document.createElement('div');
    wrap.className = 'os-store-detail';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'os-store-back';
    backBtn.append(createBackIcon());
    const backLabel = document.createElement('span');
    backLabel.textContent = 'Back to Store';
    backBtn.append(backLabel);
    backBtn.addEventListener('click', () => {
      detailSlug = null;
      pendingUnsubscribeSlug = null;
      render();
    });

    const hero = document.createElement('div');
    hero.className = 'os-store-detail-hero';
    hero.append(createIconNode(app.icon, 'os-store-detail-icon'));

    const meta = document.createElement('div');
    meta.className = 'os-store-detail-meta';

    const title = document.createElement('h2');
    title.className = 'os-store-detail-title';
    title.textContent = app.title;

    const badges = document.createElement('div');
    badges.className = 'os-store-badges';

    if (app.categoryName) {
      const catBadge = document.createElement('span');
      catBadge.className = 'os-badge';
      catBadge.textContent = app.categoryName;
      badges.append(catBadge);
    }

    if (app.hasMcpTools) {
      const mcpBadge = document.createElement('span');
      mcpBadge.className = 'os-badge is-accent';
      mcpBadge.textContent = 'Agent tools';
      badges.append(mcpBadge);
    }

    meta.append(title, badges);
    hero.append(meta);

    const summary = document.createElement('p');
    summary.className = 'os-store-detail-summary';
    summary.textContent = app.summary || 'Interactive experiment ready to run on your desktop.';

    const subscribed = isSubscribed(app.slug);
    const pinned = isPinned(app.slug);

    const actions = document.createElement('div');
    actions.className = 'os-store-detail-actions';

    if (subscribed) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'os-btn os-btn-primary';
      openBtn.textContent = 'Open';
      openBtn.addEventListener('click', () => {
        if (typeof openApp === 'function') openApp(app.slug);
      });

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'os-btn os-btn-secondary';
      pinBtn.textContent = pinned ? 'Unpin from dock' : 'Pin to dock';
      pinBtn.addEventListener('click', () => {
        void handleTogglePin(app.slug);
      });

      const unsubBtn = document.createElement('button');
      unsubBtn.type = 'button';
      unsubBtn.className = 'os-btn os-btn-danger-ghost';
      unsubBtn.textContent = 'Unsubscribe';
      unsubBtn.addEventListener('click', () => {
        void handleUnsubscribe(app.slug);
      });

      actions.append(openBtn, pinBtn, unsubBtn);
    } else {
      const subBtn = document.createElement('button');
      subBtn.type = 'button';
      subBtn.className = 'os-btn os-btn-primary';
      subBtn.textContent = 'Subscribe';
      subBtn.addEventListener('click', () => {
        void handleSubscribe(app.slug);
      });
      actions.append(subBtn);
    }

    wrap.append(backBtn, hero, summary, actions);

    if (app.userMade && madeApps) {
      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'os-btn os-btn-secondary';
      exportBtn.textContent = 'Export';
      exportBtn.addEventListener('click', () => void runMadeAppAction(() => madeApps.exportFile(app.slug)));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'os-btn os-btn-danger-ghost';
      deleteBtn.textContent = 'Delete app';
      deleteBtn.addEventListener('click', () => void runMadeAppAction(() => madeApps.confirmDelete(app.slug)));
      actions.append(exportBtn, deleteBtn);
    }

    if (pendingUnsubscribeSlug === app.slug) {
      wrap.append(renderConfirmBar(app));
    }

    return wrap;
  }

  function renderCard(app) {
    const subscribed = isSubscribed(app.slug);

    const card = document.createElement('article');
    card.className = 'os-store-card';
    card.dataset.slug = app.slug;

    const infoBtn = document.createElement('button');
    infoBtn.type = 'button';
    infoBtn.className = 'os-store-card-main';
    infoBtn.setAttribute('aria-label', `View details for ${app.title}`);

    infoBtn.append(createIconNode(app.icon, 'os-store-card-icon'));

    const textWrap = document.createElement('div');
    textWrap.className = 'os-store-card-text';

    const title = document.createElement('div');
    title.className = 'os-store-card-title';
    title.textContent = app.title;

    const cat = document.createElement('div');
    cat.className = 'os-store-card-cat';
    cat.textContent = app.categoryName || app.category;

    const summary = document.createElement('div');
    summary.className = 'os-store-card-summary';
    summary.textContent = app.summary || '';

    textWrap.append(title, cat, summary);
    infoBtn.append(textWrap);

    infoBtn.addEventListener('click', () => {
      detailSlug = app.slug;
      pendingUnsubscribeSlug = null;
      render();
    });

    const footer = document.createElement('div');
    footer.className = 'os-store-card-footer';

    if (subscribed) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'os-btn os-btn-sm os-btn-primary';
      openBtn.textContent = 'Open';
      openBtn.addEventListener('click', () => {
        if (typeof openApp === 'function') openApp(app.slug);
      });

      const unsubBtn = document.createElement('button');
      unsubBtn.type = 'button';
      unsubBtn.className = 'os-btn os-btn-sm os-btn-ghost';
      unsubBtn.textContent = 'Unsubscribe';
      unsubBtn.setAttribute('aria-label', `Unsubscribe from ${app.title}`);
      unsubBtn.addEventListener('click', () => {
        if (typeof confirmFn !== 'function') {
          detailSlug = app.slug;
          void handleUnsubscribe(app.slug);
          render();
          return;
        }
        void handleUnsubscribe(app.slug);
      });

      footer.append(openBtn, unsubBtn);
    } else {
      const subBtn = document.createElement('button');
      subBtn.type = 'button';
      subBtn.className = 'os-btn os-btn-sm os-btn-soft';
      subBtn.textContent = 'Subscribe';
      subBtn.setAttribute('aria-label', `Subscribe to ${app.title}`);
      subBtn.addEventListener('click', () => {
        void handleSubscribe(app.slug);
      });
      footer.append(subBtn);
    }

    card.append(infoBtn, footer);
    return card;
  }

  function renderContent() {
    content.replaceChildren();

    if (detailSlug) {
      const app = appsBySlug.get(detailSlug);
      if (app) {
        countBadge.textContent = app.categoryName || '';
        content.append(renderAppDetail(app));
        return;
      }
      detailSlug = null;
    }

    const filtered = filterStoreApps(apps, {
      category: activeCategory,
      query: searchQuery,
    });

    countBadge.textContent = `${filtered.length} ${filtered.length === 1 ? 'app' : 'apps'}`;

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'os-empty-state';
      empty.textContent = searchQuery
        ? `No apps match "${searchQuery}".`
        : 'No apps in this category yet.';
      content.append(empty);
      return;
    }

    const heading = document.createElement('div');
    heading.className = 'os-store-section-head';
    if (activeCategory === 'all') {
      const h = document.createElement('h2');
      h.textContent = searchQuery ? 'Search results' : 'All apps';
      heading.append(h);
    } else {
      const cat = categories.find((c) => c.slug === activeCategory);
      const h = document.createElement('h2');
      h.textContent = cat?.title || cat?.name || activeCategory;
      heading.append(h);
      if (cat?.description) {
        const desc = document.createElement('p');
        desc.textContent = cat.description;
        heading.append(desc);
      }
    }

    const grid = document.createElement('div');
    grid.className = 'os-store-grid';
    for (const app of filtered) {
      grid.append(renderCard(app));
    }

    content.append(heading, grid);
  }

  function render() {
    renderCategories();
    renderContent();
  }

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    detailSlug = null;
    pendingUnsubscribeSlug = null;
    render();
  });

  const unsubscribeState =
    state && typeof state.subscribe === 'function' ? state.subscribe(() => render()) : null;

  render();

  return {
    element: root,
    refresh: render,
    setCategory(category) {
      activeCategory = category || 'all';
      detailSlug = null;
      pendingUnsubscribeSlug = null;
      render();
    },
    openDetails(slug) {
      if (appsBySlug.has(slug)) {
        detailSlug = slug;
        pendingUnsubscribeSlug = null;
        render();
      }
    },
    destroy() {
      if (typeof unsubscribeState === 'function') unsubscribeState();
    },
  };
}

/**
 * Open (or focus) the Store as a first-party window in the window manager.
 */
export function openStoreWindow({
  wm,
  catalog,
  state,
  store = null,
  openApp = null,
  onUnsubscribe = null,
  initialCategory = 'all',
  madeApps = null,
  onClose = null,
} = {}) {
  if (!wm || typeof wm.open !== 'function') {
    throw new TypeError('openStoreWindow() requires a window manager');
  }

  const existing = typeof wm.getWindow === 'function' ? wm.getWindow(STORE_WINDOW_ID) : null;
  if (existing) {
    existing.focus();
    if (initialCategory) existing.setCategory?.(initialCategory);
    return existing;
  }

  const view = createStoreView({
    catalog,
    state,
    store,
    openApp,
    onUnsubscribe,
    initialCategory,
    madeApps,
    confirmFn: ({ title, message }) =>
      showConfirmDialog({
        title: `Unsubscribe from ${title}?`,
        message,
        confirmLabel: 'Unsubscribe & delete data',
        danger: true,
      }),
  });

  const handle = wm.open({
    id: STORE_WINDOW_ID,
    slug: STORE_WINDOW_ID,
    title: 'Store',
    icon: 'compass',
    content: view.element,
    width: 880,
    height: 600,
    showShare: false,
    onClose(closedHandle) {
      view.destroy();
      if (typeof onClose === 'function') onClose(closedHandle);
    },
  });
  if (handle) {
    handle.setCategory = (category) => view.setCategory(category);
    handle.refresh = () => view.refresh();
    handle.showApp = (slug) => view.openDetails(slug);
  }
  return handle;
}
