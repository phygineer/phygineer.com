/*
 * Settings app for Phygineer Web OS (first-party window, not sandboxed).
 * Pure constants and helpers are exported at the top so node:test can import
 * this module without a DOM or IndexedDB.
 */
import { createProvidersPane } from './providers-pane.js';
import {
  ACCESS_LEVELS,
  DEFAULT_ACCESS_LEVEL,
  getAccessLevelLabel,
  shortDesktopId,
  validatePairingInput,
} from './agent.js';
import {
  backupToFolder,
  clearBackupDirHandle,
  downloadBackupFile,
  getBackupDirHandle,
  getLastBackupInfo,
  importBackupStream,
  isFolderBackupSupported,
  pickBackupFolder,
  shouldConfirmOverwritingImports,
} from './backup.js';
import { extension as browserExtension } from './extension.js';
import { formatFileSize } from './files.js';
import { THEME_MODES } from './state.js';
import { requestPersistence } from './storage.js';
import { startFormat } from './format.js';
import { showConfirmDialog } from './store.js';
import { EXTENSION_VERSION, OS_VERSION, isOlder } from './version.js';

import { createAppearanceControls } from './personalization.js';
import { SETTINGS } from './keys.js';
import {
  DEFAULT_WALLPAPER, WALLPAPERS, WALLPAPER_KEY, prepareWallpaper, resolveWallpaper,
} from './wallpaper.js';

export const SETTINGS_WINDOW_ID = 'os-settings';

export const CONFIRMATION_TOGGLES = Object.freeze([
  Object.freeze({
    key: 'confirmPermanentDeletes',
    label: 'Permanent deletes',
    description: 'Ask before emptying Trash or permanently removing files and apps you made.',
    defaultValue: true,
  }),
  Object.freeze({
    key: 'confirmOverwritingImports',
    label: 'Overwriting imports',
    description: 'Ask before restoring a backup that replaces existing desktop data.',
    defaultValue: true,
  }),
  Object.freeze({
    key: 'confirmDataLeaving',
    label: 'Data leaving the device',
    description: 'Ask before exporting a backup or sending desktop data outside this browser.',
    defaultValue: true,
  }),
  Object.freeze({
    key: 'confirmUnsubscribe',
    label: 'Unsubscribing apps',
    description: 'Ask before unsubscribing from an app and deleting its saved data.',
    defaultValue: true,
  }),
  Object.freeze({
    key: 'confirmInstallApps',
    label: 'Installing apps made by agents',
    description: 'Ask before an agent installs an app it wrote. Agents can update apps you already installed without asking.',
    defaultValue: true,
  }),
]);

export const DEFAULT_CONFIRMATIONS = Object.freeze(
  Object.fromEntries(CONFIRMATION_TOGGLES.map((item) => [item.key, item.defaultValue])),
);

const CONFIRMATION_KEY_SET = new Set(CONFIRMATION_TOGGLES.map((item) => item.key));
const THEME_SET = new Set(THEME_MODES);
const SVG_NS = 'http://www.w3.org/2000/svg';

const THEME_OPTIONS = Object.freeze([
  Object.freeze({ value: 'system', label: 'System', description: 'Match your device appearance' }),
  Object.freeze({ value: 'light', label: 'Light', description: 'Blue and white' }),
  Object.freeze({ value: 'dark', label: 'Dark', description: 'Charcoal and amber' }),
]);

const SETTINGS_SECTIONS = Object.freeze([
  Object.freeze({ id: 'general', label: 'General', icon: 'sliders' }),
  Object.freeze({ id: 'personalization', label: 'Personalization', icon: 'palette' }),
  Object.freeze({ id: 'storage', label: 'Storage', icon: 'database' }),
  Object.freeze({ id: 'backup', label: 'Backup', icon: 'archive' }),
  Object.freeze({ id: 'ai', label: 'AI providers', icon: 'spark' }),
  Object.freeze({ id: 'agents', label: 'Agents', icon: 'shield' }),
  Object.freeze({ id: 'format', label: 'Format', icon: 'trash' }),
]);

/* -------------------------------------------------------------------------- */
/*                                Pure helpers                                */
/* -------------------------------------------------------------------------- */

/**
 * Return a fresh object with every confirmation toggle at its default (true).
 */
export function getConfirmationDefaults() {
  return { ...DEFAULT_CONFIRMATIONS };
}

/**
 * Resolve all confirmation toggles from a settings object.
 * Missing or non-boolean entries default to true (ask before acting).
 */
export function getConfirmationSettings(settings) {
  const src = settings && typeof settings === 'object' ? settings : {};
  const resolved = {};
  for (const toggle of CONFIRMATION_TOGGLES) {
    resolved[toggle.key] =
      typeof src[toggle.key] === 'boolean' ? src[toggle.key] : toggle.defaultValue;
  }
  return resolved;
}

/**
 * Return whether a specific action key should require confirmation.
 * Defaults to true for every known confirmation toggle.
 */
export function shouldConfirmAction(settings, key) {
  if (!CONFIRMATION_KEY_SET.has(key)) return true;
  if (settings && typeof settings[key] === 'boolean') {
    return settings[key];
  }
  return DEFAULT_CONFIRMATIONS[key];
}

/**
 * Return a new settings object with one confirmation toggle updated.
 * Throws TypeError for unknown keys.
 */
export function applyConfirmationToggle(settings, key, enabled) {
  if (!CONFIRMATION_KEY_SET.has(key)) {
    throw new TypeError(`Unknown confirmation toggle: ${String(key)}`);
  }
  const base = settings && typeof settings === 'object' ? { ...settings } : {};
  base[key] = Boolean(enabled);
  return base;
}

/**
 * Return a new settings object with a validated theme mode.
 * Invalid values fall back to 'system'.
 */
export function applyThemeSetting(settings, theme) {
  const base = settings && typeof settings === 'object' ? { ...settings } : {};
  base.theme = THEME_SET.has(theme) ? theme : 'system';
  return base;
}

export function isStandaloneMode({
  matchMedia = typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  if (nav?.standalone === true) return true;
  if (typeof matchMedia === 'function') {
    try {
      if (matchMedia('(display-mode: standalone)')?.matches) return true;
    } catch {
      /* ignore matchMedia errors */
    }
  }
  return false;
}

/**
 * Describe install status and Safari's 7-day storage eviction protection for Settings.
 */
export function getInstallProtectionStatus({
  standalone = false,
  installAvailable = false,
} = {}) {
  if (standalone) {
    return {
      tone: 'ok',
      title: 'Installed',
      detail: 'Running as an installed app protects your local storage from Safari’s 7-day eviction.',
    };
  }
  if (installAvailable) {
    return {
      tone: 'muted',
      title: 'Ready to install',
      detail:
        'Installing Phygineer to your Home Screen or desktop also protects your local storage from Safari’s 7-day eviction.',
    };
  }
  return {
    tone: 'muted',
    title: 'Not installed',
    detail:
      'Installing Phygineer from your browser’s Share or install menu also protects your local storage from Safari’s 7-day eviction.',
  };
}

/**
 * Build a human-readable label and tone for navigator.storage.persist() status.
 */
export function getPersistenceStatus(result) {
  if (!result || !result.supported) {
    return {
      tone: 'muted',
      title: 'Unavailable',
      detail: 'This browser does not report persistent storage status.',
    };
  }
  if (result.persisted) {
    return {
      tone: 'ok',
      title: 'Persistent',
      detail: 'Browser storage is protected from automatic cleanup.',
    };
  }
  return {
    tone: 'warn',
    title: 'Standard',
    detail: 'Storage is best-effort; export backups regularly or install the app when available.',
  };
}

/**
 * Format navigator.storage.estimate() output into display text and percent.
 */
export function formatStorageEstimate(estimate) {
  const usage = Number(estimate?.usage);
  const quota = Number(estimate?.quota);
  if (!Number.isFinite(usage) || usage < 0) {
    return { supported: false, label: 'Usage unavailable', percent: 0 };
  }
  if (!Number.isFinite(quota) || quota <= 0) {
    return {
      supported: true,
      label: `${formatFileSize(usage)} used`,
      percent: 0,
    };
  }
  const percent = Math.max(0, Math.min(100, Math.round((usage / quota) * 1000) / 10));
  return {
    supported: true,
    label: `${formatFileSize(usage)} of ${formatFileSize(quota)} used (${percent}%)`,
    percent,
  };
}

/**
 * Apply the active theme mode ('system' | 'light' | 'dark') to the document root.
 */
export function applyThemeToDocument(theme, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.documentElement) return;
  const mode = THEME_SET.has(theme) ? theme : 'system';
  if (mode === 'system') {
    delete doc.documentElement.dataset.theme;
  } else {
    doc.documentElement.dataset.theme = mode;
  }
  const meta = doc.querySelector?.('meta[name="theme-color"]');
  if (meta) {
    let isDark = mode === 'dark';
    if (mode === 'system') {
      try {
        isDark = Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
      } catch {
        isDark = false;
      }
    }
    meta.setAttribute('content', isDark ? '#19191b' : '#3b82f6');
  }
}

/* -------------------------------------------------------------------------- */
/*                                 Icon helper                                */
/* -------------------------------------------------------------------------- */

function makeSvgIcon(draw, className = 'os-settings-icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  draw(svg);
  return svg;
}

function svgPath(svg, d) {
  const el = document.createElementNS(SVG_NS, 'path');
  el.setAttribute('d', d);
  svg.append(el);
}

function svgCircle(svg, cx, cy, r) {
  const el = document.createElementNS(SVG_NS, 'circle');
  el.setAttribute('cx', String(cx));
  el.setAttribute('cy', String(cy));
  el.setAttribute('r', String(r));
  svg.append(el);
}

function createSectionIcon(kind) {
  switch (kind) {
    case 'palette':
      return makeSvgIcon(svg => {
        svgPath(svg, 'M12 22a10 10 0 1 1 10-10c0 5-7 1-8 5-1 2 3 5-2 5Z');
        svgCircle(svg, 7, 11, 1);
        svgCircle(svg, 11, 7, 1);
        svgCircle(svg, 16, 9, 1);
      });
    case 'sliders':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M4 7h10M18 7h2M4 17h4M12 17h8');
        svgCircle(svg, 16, 7, 2);
        svgCircle(svg, 10, 17, 2);
      });
    case 'database':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M5 7c0-1.66 3.13-3 7-3s7 1.34 7 3-3.13 3-7 3-7-1.34-7-3Z');
        svgPath(svg, 'M5 7v5c0 1.66 3.13 3 7 3s7-1.34 7-3V7');
        svgPath(svg, 'M5 12v5c0 1.66 3.13 3 7 3s7-1.34 7-3v-5');
      });
    case 'archive':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M4 6h16v4H4z');
        svgPath(svg, 'M6 10v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-8');
        svgPath(svg, 'M10 14h4');
      });
    case 'spark':
      return makeSvgIcon((svg) => svgPath(svg, 'M12 3.5 14 10l6.5 2-6.5 2-2 6.5-2-6.5-6.5-2L10 10Z'));
    case 'shield':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M12 3l7 3v5c0 5-3.1 8.6-7 10-3.9-1.4-7-5-7-10V6l7-3Z');
        svgPath(svg, 'm9.2 12 2 2 3.8-4');
      });
    case 'trash':
      return makeSvgIcon((svg) => {
        svgPath(svg, 'M4 7h16');
        svgPath(svg, 'M9 7V4h6v3');
        svgPath(svg, 'M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13');
        svgPath(svg, 'M10 11v6M14 11v6');
      });
    default:
      return makeSvgIcon((svg) => svgCircle(svg, 12, 12, 8));
  }
}

function formatTimestamp(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

/* -------------------------------------------------------------------------- */
/*                             Settings DOM view                              */
/* -------------------------------------------------------------------------- */

/**
 * Create the interactive Settings app view and controller.
 */
export function createSettingsView({
  state,
  store = null,
  agent = null,
  pwa = null,
  disk = null,
  blobs = null,
  fs = null,
  replayIntro = null,
  initialSection = 'general',
  persistencePromise = null,
  confirmFn = null,
  onAfterImport = null,
  onOpenRecovery = null,
  providers = null,
} = {}) {
  if (!state || typeof state.get !== 'function' || typeof state.update !== 'function') {
    throw new TypeError('createSettingsView() requires a state manager');
  }

  const validSectionIds = new Set(SETTINGS_SECTIONS.map((s) => s.id));
  let activeSection = validSectionIds.has(initialSection) ? initialSection : 'general';
  let statusText = '';
  let statusIsError = false;
  let persistenceInfo = { persisted: false, supported: false };
  let storageEstimate = { supported: false, label: 'Checking storage…', percent: 0 };
  let savedFolderName = null;
  let lastBackupInfo = { lastAt: null, lastTarget: null };
  let busy = false;

  const confirmDialog =
    typeof confirmFn === 'function'
      ? confirmFn
      : ({ title, message, confirmLabel = 'Confirm', danger = false }) =>
          showConfirmDialog({ title, message, confirmLabel, danger });

  const root = document.createElement('div');
  root.className = 'os-settings';

  const layout = document.createElement('div');
  layout.className = 'os-settings-layout';

  const sidebar = document.createElement('div');
  sidebar.className = 'os-settings-sidebar';
  sidebar.setAttribute('role', 'tablist');
  sidebar.setAttribute('aria-label', 'Settings sections');
  sidebar.setAttribute('aria-orientation', 'vertical');

  const panelHost = document.createElement('div');
  panelHost.className = 'os-settings-main';

  const statusBar = document.createElement('div');
  statusBar.className = 'os-settings-status';
  statusBar.setAttribute('role', 'status');
  statusBar.setAttribute('aria-live', 'polite');

  layout.append(sidebar, panelHost);
  root.append(layout, statusBar);

  const tabButtons = new Map();
  const panels = new Map();

  function setStatus(message, { isError = false } = {}) {
    statusText = message || '';
    statusIsError = Boolean(isError);
    statusBar.textContent = statusText;
    statusBar.classList.toggle('is-error', statusIsError);
  }

  function makeCard(title, description) {
    const card = document.createElement('section');
    card.className = 'os-settings-card';
    if (title) {
      const h = document.createElement('h3');
      h.className = 'os-settings-card-title';
      h.textContent = title;
      card.append(h);
    }
    if (description) {
      const p = document.createElement('p');
      p.className = 'os-settings-card-desc';
      p.textContent = description;
      card.append(p);
    }
    return card;
  }

  /* ------------------------------ General ------------------------------ */
  const generalPanel = document.createElement('div');
  generalPanel.className = 'os-settings-panel';
  generalPanel.id = 'os-settings-panel-general';
  generalPanel.setAttribute('role', 'tabpanel');
  generalPanel.setAttribute('aria-labelledby', 'os-settings-tab-general');

  const generalTitle = document.createElement('h2');
  generalTitle.className = 'os-settings-heading';
  generalTitle.textContent = 'General';

  const themeCard = makeCard(
    'Appearance',
    'Choose how Phygineer Web OS looks. System follows your device setting.',
  );
  const themeGroup = document.createElement('div');
  themeGroup.className = 'os-theme-options';
  themeGroup.setAttribute('role', 'radiogroup');
  themeGroup.setAttribute('aria-label', 'Theme');

  const themeButtons = new Map();
  for (const option of THEME_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'os-theme-option';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', 'false');
    btn.dataset.themeOption = option.value;

    const label = document.createElement('span');
    label.className = 'os-theme-option-label';
    label.textContent = option.label;

    const desc = document.createElement('span');
    desc.className = 'os-theme-option-desc';
    desc.textContent = option.description;

    btn.append(label, desc);
    btn.addEventListener('click', async () => {
      await state.update((draft) => {
        draft.settings = applyThemeSetting(draft.settings, option.value);
      });
      applyThemeToDocument(option.value);
      setStatus(`Theme set to ${option.label}.`);
    });
    themeButtons.set(option.value, btn);
    themeGroup.append(btn);
  }
  themeCard.append(themeGroup);

  const wallpaperCard = makeCard('Wallpaper', 'Choose a background or upload a JPEG, PNG or WebP up to 20 MB. Your image is saved locally and included in backups.');
  const wallpaperGroup = document.createElement('div');
  wallpaperGroup.className = 'os-theme-options';
  const wallpaperButtons = new Map();
  for (const [value, label] of WALLPAPERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'os-theme-option';
    const preview = document.createElement('span');
    preview.className = 'os-wallpaper-preview';
    preview.dataset.wallpaper = value;
    button.append(preview, label);
    button.addEventListener('click', async () => {
      await state.update({ settings: { wallpaper: value } });
      setStatus(`Wallpaper set to ${label}.`);
    });
    wallpaperGroup.append(button);
    wallpaperButtons.set(value, button);
  }
  const actions = document.createElement('div');
  actions.className = 'os-wallpaper-actions';
  const imageInput = document.createElement('input');
  imageInput.type = 'file';
  imageInput.accept = 'image/jpeg,image/png,image/webp';
  imageInput.hidden = true;
  const upload = document.createElement('button');
  upload.type = 'button';
  upload.className = 'os-btn os-btn-secondary';
  upload.disabled = !store;
  upload.addEventListener('click', () => imageInput.click());
  const reuse = document.createElement('button');
  reuse.type = 'button';
  reuse.className = 'os-btn os-btn-secondary';
  reuse.textContent = 'Use uploaded image';
  reuse.addEventListener('click', () => state.update({ settings: { wallpaper: 'custom' } }));
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'os-btn os-btn-ghost';
  reset.textContent = 'Restore default';
  async function saveWallpaper(file) {
    upload.disabled = reuse.disabled = reset.disabled = true;
    for (const button of wallpaperButtons.values()) button.disabled = true;
    try {
      if (file) {
        const data = await prepareWallpaper(file);
        await store.set(SETTINGS, WALLPAPER_KEY, data);
        await state.update({ settings: { wallpaper: 'custom', wallpaperUpdatedAt: Date.now() } });
        setStatus('Your image is now the wallpaper.');
      } else {
        await state.update((draft) => {
          draft.settings.wallpaper = DEFAULT_WALLPAPER;
          delete draft.settings.wallpaperUpdatedAt;
        });
        await store?.delete(SETTINGS, WALLPAPER_KEY);
        setStatus('Default wallpaper restored and uploaded image removed.');
      }
    } catch (error) {
      setStatus(error.message || 'Could not save the wallpaper.', { isError: true });
    } finally {
      upload.disabled = !store;
      reuse.disabled = reset.disabled = false;
      for (const button of wallpaperButtons.values()) button.disabled = false;
    }
  }
  imageInput.addEventListener('change', () => {
    const file = imageInput.files?.[0];
    imageInput.value = '';
    if (file) void saveWallpaper(file);
  });
  reset.addEventListener('click', () => void saveWallpaper(null));
  actions.append(imageInput, upload, reuse, reset);
  wallpaperCard.append(wallpaperGroup, actions);

  const introCard = makeCard(
    'Welcome intro',
    'Replay the first-run whiteboard introduction whenever you like.',
  );
  const replayBtn = document.createElement('button');
  replayBtn.type = 'button';
  replayBtn.className = 'os-btn os-btn-secondary';
  replayBtn.textContent = 'Replay intro';
  replayBtn.disabled = typeof replayIntro !== 'function';
  replayBtn.addEventListener('click', () => {
    if (typeof replayIntro !== 'function') return;
    setStatus('Replaying intro…');
    void replayIntro();
  });
  introCard.append(replayBtn);

  const personal = generalPanel.cloneNode();
  personal.id = 'os-settings-panel-personalization';
  personal.setAttribute('aria-labelledby', 'os-settings-tab-personalization');
  const heading = generalTitle.cloneNode();
  heading.textContent = 'Personalization';
  const controls = makeCard('Style and layout', 'Changes appear immediately. Export a theme to reuse these settings on another device.');
  const syncAppearance = createAppearanceControls(state, controls, setStatus);
  personal.append(heading, themeCard, controls, wallpaperCard);
  panels.set('personalization', personal);
  const shortcut = makeCard('Personalization', 'Change theme, wallpaper, fonts and dock layout.');
  const customize = document.createElement('button');
  customize.className = 'os-btn os-btn-secondary';
  customize.textContent = 'Personalize desktop';
  customize.onclick = () => selectSection('personalization');
  shortcut.append(customize);
  const extensionCard = makeCard('Browser extension', 'The Browser app needs it to load web pages, which happens on your own computer. It works in Chrome and Edge.');
  const extensionState = document.createElement('p');
  extensionState.className = 'os-settings-card-desc';
  extensionState.textContent = 'Checking…';
  const extensionSteps = document.createElement('ol');
  extensionSteps.className = 'os-settings-steps';
  for (const text of ['Download it and unzip the file. Keep the folder: the browser reads the extension from it.', 'Open chrome://extensions in a new tab and turn on Developer mode.', 'Press Load unpacked and choose the folder.', 'Reload this page.']) {
    const step = document.createElement('li');
    step.textContent = text;
    extensionSteps.append(step);
  }
  const extensionLink = document.createElement('a');
  extensionLink.className = 'os-btn os-btn-secondary';
  extensionLink.href = '/extension.zip';
  extensionLink.textContent = `Download extension ${EXTENSION_VERSION}`;
  extensionCard.append(extensionState, extensionSteps, extensionLink);
  void browserExtension.info().then((info) => {
    const old = info && isOlder(info.version, EXTENSION_VERSION);
    extensionState.textContent = !info ? 'Not installed.'
      : old ? `Version ${info.version} is installed. To update, replace the files in its folder with the new ones, press the reload button on its card in chrome://extensions, then reload this page.`
        : `Version ${info.version} is installed.`;
    extensionSteps.hidden = Boolean(info);
    extensionLink.hidden = Boolean(info) && !old;
  });

  const aboutCard = makeCard('About', `Phygineer Web OS ${OS_VERSION}`);
  const news = document.createElement('a');
  news.className = 'os-btn os-btn-secondary';
  news.href = 'https://github.com/phygineer/phygineer.com/releases';
  news.target = '_blank';
  news.rel = 'noopener noreferrer';
  news.textContent = "What's new";
  aboutCard.append(news);

  generalPanel.append(generalTitle, shortcut, extensionCard, introCard, aboutCard);
  panels.set('general', generalPanel);

  /* ------------------------------ Storage ------------------------------ */
  const storagePanel = document.createElement('div');
  storagePanel.className = 'os-settings-panel';
  storagePanel.id = 'os-settings-panel-storage';
  storagePanel.setAttribute('role', 'tabpanel');
  storagePanel.setAttribute('aria-labelledby', 'os-settings-tab-storage');

  const storageTitle = document.createElement('h2');
  storageTitle.className = 'os-settings-heading';
  storageTitle.textContent = 'Storage';

  const persistCard = makeCard(
    'Local browser storage',
    'All desktop state, app saves, and files live privately in IndexedDB on this device.',
  );

  const persistRow = document.createElement('div');
  persistRow.className = 'os-settings-kv-row';

  const persistBadge = document.createElement('span');
  persistBadge.className = 'os-settings-badge';

  const persistDetail = document.createElement('p');
  persistDetail.className = 'os-settings-card-desc';

  persistRow.append(persistBadge);
  const offlineDetail = document.createElement('p');
  offlineDetail.className = 'os-settings-card-desc';
  offlineDetail.setAttribute('role', 'status');
  persistCard.append(persistRow, persistDetail, offlineDetail);

  const usageCard = makeCard('Space used', null);
  const usageLabel = document.createElement('div');
  usageLabel.className = 'os-settings-usage-label';
  const usageTrack = document.createElement('div');
  usageTrack.className = 'os-settings-usage-track';
  usageTrack.setAttribute('aria-hidden', 'true');
  const usageFill = document.createElement('div');
  usageFill.className = 'os-settings-usage-fill';
  usageTrack.append(usageFill);
  usageCard.append(usageLabel, usageTrack);

  const installCard = makeCard(
    'App installation',
    'Install Phygineer to use it offline in its own window.',
  );
  const installRow = document.createElement('div');
  installRow.className = 'os-settings-kv-row';
  const installBadge = document.createElement('span');
  installBadge.className = 'os-settings-badge';
  installRow.append(installBadge);
  const installDetail = document.createElement('p');
  installDetail.className = 'os-settings-card-desc';
  const installBtn = document.createElement('button');
  installBtn.type = 'button';
  installBtn.className = 'os-btn os-btn-secondary';
  installBtn.textContent = 'Install app';
  installBtn.hidden = true;
  installBtn.addEventListener('click', async () => {
    if (typeof pwa?.promptInstall !== 'function') return;
    installBtn.disabled = true;
    try {
      const outcome = await pwa.promptInstall();
      if (outcome === 'accepted') {
        setStatus('Phygineer is installing.');
      } else if (outcome === 'dismissed') {
        setStatus('Installation dismissed.');
      }
    } finally {
      installBtn.disabled = false;
      renderPersistence();
    }
  });
  installCard.append(installRow, installDetail, installBtn);

  const diskCard = makeCard('Save to this computer', null);
  const diskInfo = document.createElement('p');
  diskInfo.className = 'os-settings-card-desc';
  diskInfo.setAttribute('role', 'status');
  const diskActions = document.createElement('div');
  diskActions.className = 'os-settings-actions';
  const diskButton = (text, run) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'os-btn os-btn-secondary';
    button.textContent = text;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await run();
      } catch (err) {
        setStatus(err?.message || 'Could not use that folder.', { isError: true });
      } finally {
        button.disabled = false;
        renderDisk();
      }
    });
    return button;
  };
  const connectDisk = async (pick) => {
    const result = await disk.connect({ pick });
    if (result.cancelled) return;
    if (result.state !== 'on') setStatus('Access to the folder was not allowed.', { isError: true });
    else setStatus(result.copied ? `Connected. Copied ${result.copied} file${result.copied === 1 ? '' : 's'} into “${result.name}”.` : `Connected to “${result.name}”.`);
  };
  const diskReconnect = diskButton('Reconnect folder', () => connectDisk(false));
  const diskChoose = diskButton('Choose folder…', () => connectDisk(true));
  const diskStop = diskButton('Stop using folder', async () => {
    await disk.disconnect();
    setStatus('Studios save in this browser again. The files in your folder were not touched.');
  });
  diskActions.append(diskReconnect, diskChoose, diskStop);
  diskCard.append(diskInfo, diskActions);
  function renderDisk() {
    const { state: diskState, name, reason } = disk?.status() ?? { state: 'unsupported', name: null };
    diskInfo.textContent = {
      unsupported: 'This browser cannot save to a folder. Chrome and Edge on a computer can. Files stay in browser storage here.',
      off: 'Keep files from the studios and Notes in a folder you choose, with a subfolder for each. Files already saved here are copied in. Backups do not include that folder.',
      locked: reason === 'missing' ? `“${name}” is not available. Reconnect its drive or put the folder back, then reconnect it here.` : `The browser needs your permission again to use “${name}”.`,
      on: `Studios and Notes save in “${name}”, with a subfolder for each. Backups do not include that folder.`,
    }[diskState];
    diskReconnect.hidden = diskState !== 'locked';
    diskStop.hidden = diskState !== 'on' && diskState !== 'locked';
    diskChoose.hidden = diskState === 'unsupported';
    diskChoose.textContent = diskState === 'on' ? 'Change folder…' : 'Choose folder…';
  }

  storagePanel.append(storageTitle, diskCard, persistCard, installCard, usageCard);
  panels.set('storage', storagePanel);

  /* ------------------------------ Backup ------------------------------- */
  const backupPanel = document.createElement('div');
  backupPanel.className = 'os-settings-panel';
  backupPanel.id = 'os-settings-panel-backup';
  backupPanel.setAttribute('role', 'tabpanel');
  backupPanel.setAttribute('aria-labelledby', 'os-settings-tab-backup');

  const backupTitle = document.createElement('h2');
  backupTitle.className = 'os-settings-heading';
  backupTitle.textContent = 'Backup & Restore';

  const fileBackupCard = makeCard(
    'Desktop backup file',
    'Export your apps, layout, settings, app saves, and files into one file, or restore from one. The file is checked before anything changes.',
  );

  const backupMeta = document.createElement('p');
  backupMeta.className = 'os-settings-meta';

  const fileActions = document.createElement('div');
  fileActions.className = 'os-settings-actions';

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'os-btn os-btn-primary';
  exportBtn.textContent = 'Export backup';

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'os-btn os-btn-secondary';
  importBtn.textContent = 'Import backup…';

  const importInput = document.createElement('input');
  importInput.type = 'file';
  importInput.accept = 'application/json,.json,.phybackup';
  importInput.hidden = true;
  importInput.setAttribute('aria-hidden', 'true');

  exportBtn.addEventListener('click', async () => {
    if (busy) return;
    if (!store) {
      setStatus('Storage is unavailable in this browser.', { isError: true });
      return;
    }
    const settings = state.get().settings;
    if (shouldConfirmAction(settings, 'confirmDataLeaving')) {
      const ok = await confirmDialog({
        title: 'Export desktop backup?',
        message: 'This writes a copy of your desktop, settings, app saves, and files to your computer.',
        confirmLabel: 'Export backup',
      });
      if (!ok) {
        setStatus('Export cancelled.');
        return;
      }
    }
    busy = true;
    setStatus('Preparing backup…');
    try {
      const result = await downloadBackupFile({ store, blobs });
      if (result.ok) {
        lastBackupInfo = { lastAt: result.lastAt, lastTarget: 'file' };
        renderBackupMeta();
        const itemCount = result.summary ? ` (${result.summary.totalEntries} items)` : '';
        setStatus(`Exported ${result.filename}${itemCount}.`);
      } else {
        setStatus('Could not start backup download.', { isError: true });
      }
    } catch (err) {
      setStatus(err?.message || 'Backup export failed.', { isError: true });
    } finally {
      busy = false;
    }
  });

  importBtn.addEventListener('click', () => {
    if (!store) {
      setStatus('Storage is unavailable in this browser.', { isError: true });
      return;
    }
    importInput.value = '';
    importInput.click();
  });

  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file || !store || busy) return;
    busy = true;
    setStatus(`Reading ${file.name}…`);
    try {
      const settings = state.get().settings;
      const result = await importBackupStream(store, file, {
        blobs,
        state,
        settings,
        confirmFn: ({ message }) =>
          confirmDialog({
            title: 'Overwrite desktop with backup?',
            message,
            confirmLabel: 'Overwrite & restore',
            danger: true,
          }),
      });
      if (result.cancelled) {
        setStatus('Import cancelled. Existing data was not changed.');
        return;
      }
      applyThemeToDocument(state.get().settings.theme);
      render();
      await loadAsyncInfo();
      if (typeof onAfterImport === 'function') {
        onAfterImport(result);
      }
      setStatus(`Restored backup (${result.summary.totalEntries} items).`);
    } catch (err) {
      setStatus(err?.message || 'Backup import failed.', { isError: true });
    } finally {
      busy = false;
      importInput.value = '';
    }
  });

  fileActions.append(exportBtn, importBtn, importInput);
  if (onOpenRecovery) {
    const recoveryBtn = document.createElement('button');
    recoveryBtn.type = 'button';
    recoveryBtn.className = 'os-btn os-btn-ghost';
    recoveryBtn.textContent = 'Storage and recovery…';
    recoveryBtn.addEventListener('click', onOpenRecovery);
    fileActions.append(recoveryBtn);
  }
  fileBackupCard.append(fileActions, backupMeta);

  const folderCard = makeCard(
    'Folder backup',
    'On browsers with File System Access (such as Chrome), save backups directly to a folder you choose.',
  );
  const folderInfo = document.createElement('p');
  folderInfo.className = 'os-settings-meta';
  const folderActions = document.createElement('div');
  folderActions.className = 'os-settings-actions';

  const chooseFolderBtn = document.createElement('button');
  chooseFolderBtn.type = 'button';
  chooseFolderBtn.className = 'os-btn os-btn-secondary';
  chooseFolderBtn.textContent = 'Choose folder…';

  const backupNowBtn = document.createElement('button');
  backupNowBtn.type = 'button';
  backupNowBtn.className = 'os-btn os-btn-soft';
  backupNowBtn.textContent = 'Back up to folder';

  const forgetFolderBtn = document.createElement('button');
  forgetFolderBtn.type = 'button';
  forgetFolderBtn.className = 'os-btn os-btn-ghost';
  forgetFolderBtn.textContent = 'Forget folder';

  chooseFolderBtn.addEventListener('click', async () => {
    if (!store || busy) return;
    const picked = await pickBackupFolder({ store });
    if (picked.cancelled) return;
    if (!picked.ok) {
      setStatus(picked.error || 'Could not select folder.', { isError: true });
      return;
    }
    savedFolderName = picked.name;
    renderFolderState();
    setStatus(`Backup folder set to “${picked.name}”.`);
  });

  backupNowBtn.addEventListener('click', async () => {
    if (!store || busy) return;
    const settings = state.get().settings;
    if (shouldConfirmAction(settings, 'confirmDataLeaving')) {
      const ok = await confirmDialog({
        title: 'Save backup to folder?',
        message: `This writes a copy of your desktop data to “${savedFolderName || 'your backup folder'}”.`,
        confirmLabel: 'Save backup',
      });
      if (!ok) {
        setStatus('Folder backup cancelled.');
        return;
      }
    }
    busy = true;
    try {
      const result = await backupToFolder({ store, blobs });
      if (!result.ok) {
        setStatus(result.error || 'Folder backup failed.', { isError: true });
        return;
      }
      lastBackupInfo = { lastAt: result.lastAt, lastTarget: `folder:${result.folderName}` };
      renderBackupMeta();
      setStatus(`Saved ${result.filename} to “${result.folderName}”.`);
    } catch (err) {
      setStatus(err?.message || 'Folder backup failed.', { isError: true });
    } finally {
      busy = false;
    }
  });

  forgetFolderBtn.addEventListener('click', async () => {
    if (!store) return;
    await clearBackupDirHandle(store);
    savedFolderName = null;
    renderFolderState();
    setStatus('Backup folder cleared.');
  });

  folderActions.append(chooseFolderBtn, backupNowBtn, forgetFolderBtn);
  folderCard.append(folderInfo, folderActions);

  const zipCard = makeCard(
    'Export data',
    'Download everything as one ZIP: your files as ordinary files, what each app saved, and a full backup that can bring it all back. Sign-in keys are left out.',
  );
  const zipBtn = document.createElement('button');
  zipBtn.type = 'button';
  zipBtn.className = 'os-btn os-btn-primary';
  zipBtn.textContent = 'Export data as ZIP';
  /** Resolves to true when the download was handed to the browser. */
  async function exportZip() {
    if (!store || !fs || busy) return false;
    busy = true;
    zipBtn.disabled = true;
    setStatus('Preparing the ZIP…');
    try {
      const { downloadZip } = await import('./export-zip.js');
      const { filename, skipped } = await downloadZip({ store, blobs, fs });
      await loadAsyncInfo();
      setStatus(skipped.length ? `Exported ${filename}. ${skipped.length} files could not be read; the ZIP lists them.` : `Exported ${filename}.`, { isError: skipped.length > 0 });
      return skipped.length === 0;
    } catch (err) {
      setStatus(err?.message || 'The export failed.', { isError: true });
      return false;
    } finally {
      busy = false;
      zipBtn.disabled = false;
    }
  }
  zipBtn.addEventListener('click', () => void exportZip());
  const zipActions = document.createElement('div');
  zipActions.className = 'os-settings-actions';
  zipActions.append(zipBtn);
  zipCard.append(zipActions);

  const formatCard = makeCard(
    'Format',
    'Delete everything Phygineer keeps in this browser and start fresh: files, projects, apps and what they saved, settings, API keys, agent connections, the on-device model and the offline copy.',
  );
  const formatBtn = document.createElement('button');
  formatBtn.type = 'button';
  formatBtn.className = 'os-btn os-btn-danger';
  formatBtn.textContent = 'Format…';
  formatBtn.addEventListener('click', () => {
    if (busy) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'os-format-dialog';
    dialog.setAttribute('aria-labelledby', 'os-format-title');
    dialog.innerHTML = `<form method="dialog">
      <h2 id="os-format-title">Format Phygineer?</h2>
      <p>This deletes everything in this browser, in all its Phygineer tabs. It cannot be undone.</p>
      <p class="os-settings-meta">Files in a folder of your computer that you connected stay in that folder. Other browsers and devices are not changed.</p>
      <button type="button" class="os-btn os-btn-secondary" data-act="export">Export data first</button>
      <p class="os-settings-meta" role="status"></p>
      <label><span>Type <strong>format</strong> to confirm</span><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <div class="os-settings-actions"><button type="button" class="os-btn os-btn-ghost" data-act="cancel">Cancel</button><button type="submit" class="os-btn os-btn-danger" disabled>Delete everything</button></div>
    </form>`;
    const word = dialog.querySelector('input');
    const go = dialog.querySelector('[type=submit]');
    const note = dialog.querySelector('[role=status]');
    word.addEventListener('input', () => { go.disabled = busy || word.value.trim().toLowerCase() !== 'format'; });
    dialog.querySelector('[data-act=cancel]').addEventListener('click', () => dialog.close());
    dialog.querySelector('[data-act=export]').addEventListener('click', async ({ currentTarget }) => {
      currentTarget.disabled = go.disabled = true;
      note.textContent = 'Preparing the ZIP…';
      note.textContent = await exportZip() ? 'The ZIP is in your downloads. Check that it is complete before you go on.' : 'The export did not finish. Nothing was deleted.';
      currentTarget.disabled = false;
      word.dispatchEvent(new Event('input'));
    });
    dialog.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (go.disabled) return;
      go.disabled = true;
      startFormat();
    });
    dialog.addEventListener('close', () => { dialog.remove(); formatBtn.focus(); });
    document.body.append(dialog);
    dialog.showModal();
    word.focus();
  });
  const formatActions = document.createElement('div');
  formatActions.className = 'os-settings-actions';
  formatActions.append(formatBtn);
  formatCard.append(formatActions);

  backupPanel.append(backupTitle, zipCard, fileBackupCard, folderCard);
  panels.set('backup', backupPanel);

  /* ------------------------------ Format ------------------------------- */
  const formatPanel = document.createElement('div');
  formatPanel.className = 'os-settings-panel';
  formatPanel.id = 'os-settings-panel-format';
  formatPanel.setAttribute('role', 'tabpanel');
  formatPanel.setAttribute('aria-labelledby', 'os-settings-tab-format');

  const formatTitle = document.createElement('h2');
  formatTitle.className = 'os-settings-title';
  formatTitle.textContent = 'Format';

  formatPanel.append(formatTitle, formatCard);
  panels.set('format', formatPanel);

  /* ------------------------------ Agents ------------------------------- */
  const agentsPanel = document.createElement('div');
  agentsPanel.className = 'os-settings-panel';
  agentsPanel.id = 'os-settings-panel-agents';
  agentsPanel.setAttribute('role', 'tabpanel');
  agentsPanel.setAttribute('aria-labelledby', 'os-settings-tab-agents');

  const agentsTitle = document.createElement('h2');
  agentsTitle.className = 'os-settings-heading';
  agentsTitle.textContent = 'Agents';

  const pairingCard = makeCard(
    'Agent pairing',
    'Add phygineer.com/mcp as a connector in your agent and sign in: it stays connected until you remove it here. For fewer tools, use the address of one group or app, such as phygineer.com/tools/notes/mcp. Agents that can’t sign in use phygineer.com/mcp/code and give you a pairing code to enter below.',
  );

  let renderAgentsState = () => {};
  let unsubscribeAgent = null;

  if (!agent) {
    const pairingNote = document.createElement('div');
    pairingNote.className = 'os-settings-placeholder';
    pairingNote.textContent =
      'No agent connected yet. Pair an MCP agent here to grant controlled access to your desktop and apps.';
    pairingCard.append(pairingNote);
  } else {
    const bridgeMeta = document.createElement('div');
    bridgeMeta.className = 'os-settings-kv-row os-agent-bridge-row';

    const bridgeBadge = document.createElement('span');
    bridgeBadge.className = 'os-settings-badge';

    const desktopIdLabel = document.createElement('span');
    desktopIdLabel.className = 'os-agent-desktop-id';

    bridgeMeta.append(bridgeBadge, desktopIdLabel);

    const pairForm = document.createElement('form');
    pairForm.className = 'os-agent-pair-form';
    pairForm.noValidate = true;

    const codeWrap = document.createElement('label');
    codeWrap.className = 'os-agent-field';
    const codeLabel = document.createElement('span');
    codeLabel.className = 'os-pair-label';
    codeLabel.textContent = 'Pairing code';
    const codeInput = document.createElement('input');
    codeInput.type = 'text';
    codeInput.className = 'os-pair-code-input os-agent-code-input';
    codeInput.placeholder = 'ABC-DEF';
    codeInput.maxLength = 10;
    codeInput.autocomplete = 'off';
    codeInput.spellcheck = false;
    codeInput.setAttribute('aria-label', 'Pairing code');
    codeInput.addEventListener('input', () => {
      codeInput.value = codeInput.value.toUpperCase();
    });
    codeWrap.append(codeLabel, codeInput);

    const levelWrap = document.createElement('label');
    levelWrap.className = 'os-agent-field';
    const levelLabel = document.createElement('span');
    levelLabel.className = 'os-pair-label';
    levelLabel.textContent = 'Access level';
    const levelSelect = document.createElement('select');
    levelSelect.className = 'os-agent-level-select';
    levelSelect.setAttribute('aria-label', 'Access level');
    for (const level of ACCESS_LEVELS) {
      const opt = document.createElement('option');
      opt.value = level.id;
      opt.textContent = level.label;
      if (level.id === DEFAULT_ACCESS_LEVEL) opt.selected = true;
      levelSelect.append(opt);
    }
    levelWrap.append(levelLabel, levelSelect);

    const approveBtn = document.createElement('button');
    approveBtn.type = 'submit';
    approveBtn.className = 'os-btn os-btn-primary';
    approveBtn.textContent = 'Approve';

    pairForm.append(codeWrap, levelWrap, approveBtn);

    const pairFeedback = document.createElement('p');
    pairFeedback.className = 'os-pair-error';
    pairFeedback.setAttribute('role', 'alert');
    pairFeedback.hidden = true;

    pairForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      pairFeedback.hidden = true;
      pairFeedback.textContent = '';

      const check = validatePairingInput({
        code: codeInput.value,
        accessLevel: levelSelect.value,
      });
      if (!check.ok) {
        pairFeedback.textContent = check.error;
        pairFeedback.hidden = false;
        codeInput.focus();
        return;
      }

      approveBtn.disabled = true;
      try {
        const res = await agent.approvePairing({
          code: check.code,
          accessLevel: check.accessLevel,
        });
        if (res?.ok) {
          codeInput.value = '';
          setStatus(`Paired ${res.agent?.agent_name || 'agent'} (${getAccessLevelLabel(res.agent?.access_level)}).`);
        } else {
          pairFeedback.textContent = res?.error || 'Could not approve pairing code.';
          pairFeedback.hidden = false;
          codeInput.focus();
        }
      } catch (err) {
        pairFeedback.textContent = err?.message || 'Could not approve pairing code.';
        pairFeedback.hidden = false;
      } finally {
        approveBtn.disabled = false;
      }
    });

    const listHeader = document.createElement('div');
    listHeader.className = 'os-agent-list-header';
    const listTitle = document.createElement('h4');
    listTitle.className = 'os-agent-list-title';
    listTitle.textContent = 'Paired agents';
    const revokeAllBtn = document.createElement('button');
    revokeAllBtn.type = 'button';
    revokeAllBtn.className = 'os-btn os-btn-sm os-btn-ghost';
    revokeAllBtn.textContent = 'Revoke all';
    revokeAllBtn.addEventListener('click', async () => {
      revokeAllBtn.disabled = true;
      try {
        const res = await agent.revokeAll();
        if (res?.ok) setStatus('Revoked all paired agents.');
        else setStatus(res?.error || 'Could not revoke agents.', { isError: true });
      } finally {
        revokeAllBtn.disabled = false;
      }
    });
    listHeader.append(listTitle, revokeAllBtn);

    const agentList = document.createElement('div');
    agentList.className = 'os-agent-list';

    pairingCard.append(bridgeMeta, pairForm, pairFeedback, listHeader, agentList);

    renderAgentsState = () => {
      const info = agent.getState();
      if (info.status === 'connected') {
        bridgeBadge.textContent = 'Bridge connected';
        bridgeBadge.dataset.tone = 'ok';
      } else if (info.status === 'replaced') {
        bridgeBadge.textContent = 'Open in another tab';
        bridgeBadge.dataset.tone = 'warn';
      } else if (info.status === 'connecting') {
        bridgeBadge.textContent = 'Connecting…';
        bridgeBadge.dataset.tone = 'muted';
      } else {
        bridgeBadge.textContent = 'Disconnected';
        bridgeBadge.dataset.tone = 'muted';
      }
      desktopIdLabel.textContent = `Desktop ID: ${shortDesktopId(info.desktopId)}`;
      approveBtn.disabled = !info.connected;

      const allPaired = Array.isArray(info.pairedAgents) ? info.pairedAgents : [];
      const trusted = Array.isArray(info.trustedAgents) ? info.trustedAgents : [];
      // Signed-in agents are listed once, as trusted agents; the rest were paired with a code.
      const paired = allPaired.filter((a) => !a.grant_id);
      const connectedGrants = new Set(allPaired.filter((a) => a.grant_id).map((a) => a.grant_id));
      revokeAllBtn.hidden = paired.length + trusted.length < 2;
      agentList.replaceChildren();

      if (paired.length === 0 && trusted.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'os-settings-placeholder';
        empty.textContent = 'No agents paired with this desktop.';
        agentList.append(empty);
        return;
      }

      for (const item of trusted) {
        const row = document.createElement('div');
        row.className = 'os-agent-row';
        const meta = document.createElement('div');
        meta.className = 'os-agent-row-meta';
        const name = document.createElement('span');
        name.className = 'os-agent-row-name';
        name.textContent = item.agent_name || 'MCP agent';
        const detail = document.createElement('span');
        detail.className = 'os-agent-row-detail';
        const since = item.granted_at ? ` · Trusted since ${formatTimestamp(item.granted_at)}` : ' · Trusted';
        const now = connectedGrants.has(item.grant_id) ? ' · Connected' : '';
        detail.textContent = `${item.scope_title ? `Only ${item.scope_title}` : getAccessLevelLabel(item.access_level)}${since}${now}`;
        meta.append(name, detail);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'os-btn os-btn-sm os-btn-danger';
        removeBtn.textContent = 'Remove';
        removeBtn.setAttribute('aria-label', `Remove ${item.agent_name || 'agent'}`);
        removeBtn.addEventListener('click', async () => {
          removeBtn.disabled = true;
          try {
            const res = await agent.removeGrant(item.grant_id);
            if (res?.ok) setStatus(`Removed ${item.agent_name || 'agent'}. It has no access any more.`);
            else setStatus(res?.error || 'Could not remove agent.', { isError: true });
          } finally {
            removeBtn.disabled = false;
          }
        });
        row.append(meta, removeBtn);
        agentList.append(row);
      }

      for (const item of paired) {
        const row = document.createElement('div');
        row.className = 'os-agent-row';

        const meta = document.createElement('div');
        meta.className = 'os-agent-row-meta';

        const name = document.createElement('span');
        name.className = 'os-agent-row-name';
        name.textContent = item.agent_name || 'MCP agent';

        const detail = document.createElement('span');
        detail.className = 'os-agent-row-detail';
        const levelText = item.scope_title ? `Only ${item.scope_title}` : getAccessLevelLabel(item.access_level);
        const timeText = item.paired_at ? ` · Paired ${formatTimestamp(item.paired_at)}` : '';
        detail.textContent = `${levelText}${timeText}`;

        meta.append(name, detail);

        const revokeBtn = document.createElement('button');
        revokeBtn.type = 'button';
        revokeBtn.className = 'os-btn os-btn-sm os-btn-danger';
        revokeBtn.textContent = 'Revoke';
        revokeBtn.setAttribute('aria-label', `Revoke ${item.agent_name || 'agent'}`);
        revokeBtn.addEventListener('click', async () => {
          revokeBtn.disabled = true;
          try {
            const res = await agent.revokeAgent(item.session_id);
            if (res?.ok) setStatus(`Revoked ${item.agent_name || 'agent'}.`);
            else setStatus(res?.error || 'Could not revoke agent.', { isError: true });
          } finally {
            revokeBtn.disabled = false;
          }
        });

        row.append(meta, revokeBtn);
        agentList.append(row);
      }
    };

    if (typeof agent.subscribe === 'function') {
      unsubscribeAgent = agent.subscribe(() => renderAgentsState());
    }
  }

  const confirmCard = makeCard(
    'Confirmation prompts',
    'Choose which sensitive actions ask before proceeding. All confirmations are on by default.',
  );
  const toggleList = document.createElement('div');
  toggleList.className = 'os-settings-toggle-list';

  const toggleInputs = new Map();
  for (const toggle of CONFIRMATION_TOGGLES) {
    const row = document.createElement('label');
    row.className = 'os-settings-toggle-row';
    const descId = `os-toggle-desc-${toggle.key}`;

    const textWrap = document.createElement('span');
    textWrap.className = 'os-settings-toggle-text';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'os-settings-toggle-label';
    titleSpan.textContent = toggle.label;

    const descSpan = document.createElement('span');
    descSpan.id = descId;
    descSpan.className = 'os-settings-toggle-desc';
    descSpan.textContent = toggle.description;

    textWrap.append(titleSpan, descSpan);

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'os-settings-switch';
    input.dataset.confirmToggle = toggle.key;
    input.setAttribute('aria-describedby', descId);

    input.addEventListener('change', async () => {
      const checked = input.checked;
      await state.update((draft) => {
        draft.settings = applyConfirmationToggle(draft.settings, toggle.key, checked);
      });
      setStatus(`${toggle.label} confirmation ${checked ? 'enabled' : 'disabled'}.`);
    });

    toggleInputs.set(toggle.key, input);
    row.append(textWrap, input);
    toggleList.append(row);
  }
  confirmCard.append(toggleList);

  const activityCard = makeCard(
    'Activity log',
    'Every tool call made by a paired agent appears here with its time, arguments summary, and result.',
  );
  const activityHeader = document.createElement('div');
  activityHeader.className = 'os-agent-list-header';
  const activityCount = document.createElement('span');
  activityCount.className = 'os-agent-list-title';
  activityCount.textContent = '0 calls';
  const clearLogBtn = document.createElement('button');
  clearLogBtn.type = 'button';
  clearLogBtn.className = 'os-btn os-btn-sm os-btn-ghost';
  clearLogBtn.textContent = 'Clear log';
  clearLogBtn.setAttribute('aria-label', 'Clear agent activity log');
  activityHeader.append(activityCount, clearLogBtn);

  const activityList = document.createElement('div');
  activityList.className = 'os-agent-activity-list';
  activityList.setAttribute('role', 'log');
  activityList.setAttribute('aria-live', 'polite');

  activityCard.append(activityHeader, activityList);

  const activityLog = agent?.activityLog || null;
  let unsubscribeActivity = null;

  function formatActivityTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return '';
    }
  }

  function renderActivityLog() {
    const entries = activityLog ? activityLog.list() : [];
    activityCount.textContent = `${entries.length} call${entries.length === 1 ? '' : 's'}`;
    clearLogBtn.disabled = entries.length === 0;
    activityList.replaceChildren();

    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'os-settings-placeholder';
      empty.textContent = 'No agent activity yet.';
      activityList.append(empty);
      return;
    }

    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'os-agent-activity-row';

      const top = document.createElement('div');
      top.className = 'os-agent-activity-top';

      const toolEl = document.createElement('span');
      toolEl.className = 'os-agent-activity-tool';
      toolEl.textContent = entry.tool;

      const meta = document.createElement('span');
      meta.className = 'os-agent-activity-meta';
      const statusBadge = document.createElement('span');
      statusBadge.className = 'os-settings-badge os-agent-activity-status';
      statusBadge.dataset.tone =
        entry.status === 'ok' ? 'ok' : entry.status === 'cancelled' ? 'warn' : 'danger';
      statusBadge.textContent = entry.status;
      const timeEl = document.createElement('time');
      timeEl.dateTime = entry.isoTime || '';
      timeEl.textContent = formatActivityTime(entry.time);
      meta.append(statusBadge, timeEl);
      top.append(toolEl, meta);

      const argsEl = document.createElement('div');
      argsEl.className = 'os-agent-activity-detail';
      argsEl.textContent = `Args: ${entry.argsSummary}`;

      const resultEl = document.createElement('div');
      resultEl.className = 'os-agent-activity-detail';
      resultEl.textContent = `Result: ${entry.resultSummary}`;

      row.append(top, argsEl, resultEl);
      activityList.append(row);
    }
  }

  clearLogBtn.addEventListener('click', () => {
    if (!activityLog) return;
    activityLog.clear();
    setStatus('Activity log cleared.');
  });

  if (activityLog && typeof activityLog.subscribe === 'function') {
    unsubscribeActivity = activityLog.subscribe(() => renderActivityLog());
  }
  renderActivityLog();

  agentsPanel.append(agentsTitle, pairingCard, confirmCard, activityCard);
  panels.set('agents', agentsPanel);

  /* --------------------------- AI providers --------------------------- */
  const aiPanel = document.createElement('div');
  aiPanel.className = 'os-settings-panel';
  aiPanel.id = 'os-settings-panel-ai';
  aiPanel.setAttribute('role', 'tabpanel');
  aiPanel.setAttribute('aria-labelledby', 'os-settings-tab-ai');
  const aiTitle = document.createElement('h2');
  aiTitle.className = 'os-settings-heading';
  aiTitle.textContent = 'AI providers';
  const aiPane = providers ? createProvidersPane({ providers, confirm: confirmDialog }) : null;
  aiPanel.append(aiTitle, aiPane?.element ?? makeCard(null, 'Models need this browser’s storage, which is not available.'));
  panels.set('ai', aiPanel);

  /* ----------------------------- Tab wiring ---------------------------- */
  function selectSection(id, { focusTab = false } = {}) {
    if (!validSectionIds.has(id)) return;
    activeSection = id;
    for (const section of SETTINGS_SECTIONS) {
      const isSelected = section.id === id;
      const btn = tabButtons.get(section.id);
      const panel = panels.get(section.id);
      if (btn) {
        btn.setAttribute('aria-selected', String(isSelected));
        btn.tabIndex = isSelected ? 0 : -1;
        btn.classList.toggle('is-active', isSelected);
        if (isSelected && focusTab) btn.focus();
      }
      if (panel) {
        panel.hidden = !isSelected;
      }
    }
  }

  SETTINGS_SECTIONS.forEach((section, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = `os-settings-tab-${section.id}`;
    btn.className = 'os-settings-nav-btn';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-controls', `os-settings-panel-${section.id}`);
    btn.append(createSectionIcon(section.icon), document.createTextNode(section.label));

    btn.addEventListener('click', () => selectSection(section.id));
    btn.addEventListener('keydown', (event) => {
      let nextIdx = -1;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        nextIdx = (index + 1) % SETTINGS_SECTIONS.length;
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        nextIdx = (index - 1 + SETTINGS_SECTIONS.length) % SETTINGS_SECTIONS.length;
      } else if (event.key === 'Home') {
        nextIdx = 0;
      } else if (event.key === 'End') {
        nextIdx = SETTINGS_SECTIONS.length - 1;
      }
      if (nextIdx !== -1) {
        event.preventDefault();
        selectSection(SETTINGS_SECTIONS[nextIdx].id, { focusTab: true });
      }
    });

    tabButtons.set(section.id, btn);
    sidebar.append(btn);
    panelHost.append(panels.get(section.id));
  });

  function renderPersistence() {
    const info = getPersistenceStatus(persistenceInfo);
    persistBadge.textContent = info.title;
    persistBadge.dataset.tone = info.tone;
    persistDetail.textContent = info.detail;
    offlineDetail.textContent = pwa?.offlineStatus?.() || '';

    const standalone =
      typeof pwa?.isStandalone === 'function' ? pwa.isStandalone() : isStandaloneMode();
    const installAvailable =
      !standalone && typeof pwa?.canInstall === 'function' ? pwa.canInstall() : false;
    const installInfo = getInstallProtectionStatus({ standalone, installAvailable });
    installBadge.textContent = installInfo.title;
    installBadge.dataset.tone = installInfo.tone;
    installDetail.textContent = installInfo.detail;
    installBtn.hidden = !installAvailable;

    usageLabel.textContent = storageEstimate.label;
    usageFill.style.transform = `scaleX(${Math.max(0, Math.min(1, storageEstimate.percent / 100))})`;
    usageTrack.hidden = !storageEstimate.supported;
  }

  function renderBackupMeta() {
    if (lastBackupInfo.lastAt) {
      const targetLabel =
        lastBackupInfo.lastTarget && lastBackupInfo.lastTarget.startsWith('folder:')
          ? `to folder “${lastBackupInfo.lastTarget.slice('folder:'.length)}”`
          : 'to a file';
      backupMeta.textContent = `Last backup: ${formatTimestamp(lastBackupInfo.lastAt)} ${targetLabel}.`;
    } else {
      backupMeta.textContent = 'No backup created yet.';
    }
  }

  function renderFolderState() {
    const supported = isFolderBackupSupported();
    if (!supported) {
      folderInfo.textContent =
        'Folder backup requires a browser with the File System Access API (such as Chrome or Edge). Use Export backup above on this browser.';
      chooseFolderBtn.disabled = true;
      backupNowBtn.disabled = true;
      forgetFolderBtn.hidden = true;
      return;
    }
    chooseFolderBtn.disabled = !store;
    if (savedFolderName) {
      folderInfo.textContent = `Selected folder: ${savedFolderName}`;
      backupNowBtn.disabled = !store;
      forgetFolderBtn.hidden = false;
    } else {
      folderInfo.textContent = 'No folder selected yet.';
      backupNowBtn.disabled = true;
      forgetFolderBtn.hidden = true;
    }
  }

  function render() {
    const settings = state.get().settings || {};
    syncAppearance(settings);
    const activeTheme = THEME_SET.has(settings.theme) ? settings.theme : 'system';
    for (const [value, btn] of themeButtons) {
      const checked = value === activeTheme;
      btn.setAttribute('aria-checked', String(checked));
      btn.classList.toggle('is-active', checked);
    }

    const wallpaper = resolveWallpaper(settings.wallpaper);
    reuse.hidden = !settings.wallpaperUpdatedAt || wallpaper === 'custom';
    upload.textContent = settings.wallpaperUpdatedAt ? 'Replace image' : 'Upload image';
    reset.textContent = settings.wallpaperUpdatedAt ? 'Reset and remove image' : 'Restore default';
    for (const [value, button] of wallpaperButtons) {
      button.setAttribute('aria-pressed', String(value === wallpaper));
      button.classList.toggle('is-active', value === wallpaper);
    }

    const confirmations = getConfirmationSettings(settings);
    for (const [key, input] of toggleInputs) {
      input.checked = Boolean(confirmations[key]);
    }

    exportBtn.disabled = !store;
    importBtn.disabled = !store;

    renderPersistence();
    renderBackupMeta();
    renderFolderState();
    renderDisk();
    renderAgentsState();
  }

  async function loadAsyncInfo() {
    try {
      persistenceInfo = await (persistencePromise || requestPersistence());
    } catch {
      persistenceInfo = { persisted: false, supported: false };
    }

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.storage?.estimate === 'function') {
        storageEstimate = formatStorageEstimate(await navigator.storage.estimate());
      } else {
        storageEstimate = { supported: false, label: 'Usage unavailable in this browser.', percent: 0 };
      }
    } catch {
      storageEstimate = { supported: false, label: 'Usage unavailable in this browser.', percent: 0 };
    }

    if (store) {
      try {
        const [handle, last] = await Promise.all([
          getBackupDirHandle(store),
          getLastBackupInfo(store),
        ]);
        savedFolderName = handle?.name || null;
        lastBackupInfo = last;
      } catch {
        savedFolderName = null;
      }
    }

    render();
  }

  const unsubscribeState = state.subscribe(() => render());
  const unsubscribePwa =
    typeof pwa?.subscribe === 'function' ? pwa.subscribe(() => renderPersistence()) : null;

  selectSection(activeSection);
  render();
  void loadAsyncInfo();

  return {
    element: root,
    selectSection,
    refresh: () => loadAsyncInfo(),
    shouldConfirmOverwritingImports: () => shouldConfirmOverwritingImports(state.get().settings),
    destroy() {
      aiPane?.destroy();
      if (typeof unsubscribeState === 'function') unsubscribeState();
      if (typeof unsubscribeAgent === 'function') unsubscribeAgent();
      if (typeof unsubscribeActivity === 'function') unsubscribeActivity();
      if (typeof unsubscribePwa === 'function') unsubscribePwa();
    },
  };
}

/**
 * Open (or focus) the first-party Settings window in the window manager.
 */
export function openSettingsWindow({
  wm,
  state,
  store = null,
  agent = null,
  pwa = null,
  disk = null,
  blobs = null,
  fs = null,
  replayIntro = null,
  initialSection = 'general',
  persistencePromise = null,
  onAfterImport = null,
  onOpenRecovery = null,
  providers = null,
  onClose = null,
} = {}) {
  if (!wm || typeof wm.open !== 'function') {
    throw new TypeError('openSettingsWindow() requires a window manager');
  }

  const existing = typeof wm.getWindow === 'function' ? wm.getWindow(SETTINGS_WINDOW_ID) : null;
  if (existing) {
    existing.focus();
    return existing;
  }

  const view = createSettingsView({
    state,
    store,
    agent,
    pwa,
    disk,
    blobs,
    fs,
    replayIntro,
    initialSection,
    persistencePromise,
    onAfterImport,
    onOpenRecovery,
    providers,
  });

  const handle = wm.open({
    id: SETTINGS_WINDOW_ID,
    slug: SETTINGS_WINDOW_ID,
    title: 'Settings',
    icon: 'gear',
    content: view.element,
    width: 720,
    height: 520,
    showShare: false,
    onClose(winHandle) {
      view.destroy();
      if (typeof onClose === 'function') onClose(winHandle);
    },
  });

  handle.selectSection = (id) => view.selectSection(id);
  handle.refresh = () => view.refresh();
  return handle;
}
