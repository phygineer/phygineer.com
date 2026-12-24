/*
 * Keyboard shortcuts for Phygineer Web OS.
 * Pure table and matcher, plus a thin listener for the desktop page. Key presses inside an app never
 * reach this page, so kit/appearance.js recognizes the same keys there and sends the shortcut's id.
 * test/os-shortcuts.test.js keeps the two in step.
 */

/** Everything but search is Ctrl+Alt (⌃⌥ on a Mac) and one key, by position, so layouts don't matter. */
export const SHORTCUTS = Object.freeze([
  { id: 'search', keys: ['KeyF'], label: 'Search everything', group: 'Find' },
  { id: 'switch', keys: ['Backquote', 'IntlBackslash'], label: 'Switch windows (keep holding, press again for the next)', group: 'Find' },
  { id: 'alerts', keys: ['KeyB'], label: 'Notifications', group: 'Find' },
  { id: 'help', keys: ['Slash'], label: 'Show these shortcuts', group: 'Find' },
  { id: 'left', keys: ['ArrowLeft'], label: 'Window to the left half', group: 'Windows' },
  { id: 'right', keys: ['ArrowRight'], label: 'Window to the right half', group: 'Windows' },
  { id: 'up', keys: ['ArrowUp'], label: 'Maximize', group: 'Windows' },
  { id: 'down', keys: ['ArrowDown'], label: 'Restore the size, then minimize', group: 'Windows' },
  { id: 'minimize', keys: ['KeyM'], label: 'Minimize', group: 'Windows' },
  { id: 'close', keys: ['KeyW'], label: 'Close', group: 'Windows' },
  { id: 'desktop', keys: ['KeyD'], label: 'Show the desktop, or bring the windows back', group: 'Windows' },
].map(Object.freeze));

const BY_CODE = new Map(SHORTCUTS.flatMap((item) => item.keys.map((code) => [code, item.id])));
const IDS = new Set(SHORTCUTS.map((item) => item.id));
/** Holding these down would open and shut things over and over. */
const NO_REPEAT = new Set(['search', 'alerts', 'help', 'down', 'minimize', 'close', 'desktop']);

/** switch-end only comes from apps: the keys were let go before the switcher took the focus. */
export const isShortcutId = (id) => IDS.has(id) || id === 'switch-end';

export function isMac(nav = globalThis.navigator) {
  return /Mac|iPhone|iPad/.test(nav?.platform || '');
}

/** The shortcut a key press stands for, or null. */
export function matchShortcut(event, mac = isMac()) {
  if (!event) return null;
  if (event.code === 'KeyK' && !event.altKey && !event.shiftKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
    return event.repeat ? null : 'search';
  }
  // AltGr reports Ctrl+Alt on Windows, but it is for typing characters.
  if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey || event.getModifierState?.('AltGraph')) return null;
  const id = BY_CODE.get(event.code) ?? null;
  return event.repeat && NO_REPEAT.has(id) ? null : id;
}

const KEY_NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Backquote: '`', Slash: '/' };

/** The keys to press, for people: ['⌃', '⌥', 'W'] or ['Ctrl', 'Alt', 'W']. */
export function shortcutKeys(id, mac = isMac()) {
  const item = SHORTCUTS.find((entry) => entry.id === id);
  if (!item) return [];
  const code = item.keys[0];
  return [...(mac ? ['⌃', '⌥'] : ['Ctrl', 'Alt']), KEY_NAMES[code] ?? code.replace('Key', '')];
}

export const searchKeys = (mac = isMac()) => (mac ? ['⌘', 'K'] : ['Ctrl', 'K']);

/** Listen on the desktop page. run(id) is not called while a dialog waits for an answer. */
export function listenForShortcuts(run, { target = window, blocked = () => false } = {}) {
  const early = (event) => {
    const id = matchShortcut(event);
    if (!id || event.code === 'KeyK' || blocked()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    run(id);
  };
  // ⌘K / Ctrl+K last, so a field that uses it for something keeps it.
  const late = (event) => {
    if (event.defaultPrevented || event.code !== 'KeyK' || !matchShortcut(event) || blocked()) return;
    event.preventDefault();
    run('search');
  };
  target.addEventListener('keydown', early, true);
  target.addEventListener('keydown', late);
  return () => {
    target.removeEventListener('keydown', early, true);
    target.removeEventListener('keydown', late);
  };
}
