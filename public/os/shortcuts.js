/*
 * Keyboard shortcuts for Phygineer Web OS.
 * Pure table and matcher, plus a thin listener for the desktop page. Key presses inside an app never
 * reach this page, so kit/appearance.js recognizes the same keys there and sends the shortcut's id.
 * test/os-shortcuts.test.js keeps the two in step.
 */

/**
 * Everything but search is Ctrl+Alt (⌃⌥ on a Mac) and one key, by position, so layouts don't matter.
 * Numbered ones add their number to the id: go-1 to go-4.
 */
export const SHORTCUTS = Object.freeze([
  { id: 'search', keys: ['KeyF'], label: 'Search everything', group: 'Find' },
  { id: 'switch', keys: ['Backquote', 'IntlBackslash'], label: 'Switch windows (keep holding, press again for the next)', group: 'Find' },
  { id: 'alerts', keys: ['KeyB'], label: 'Notifications', group: 'Find' },
  { id: 'dock', keys: ['KeyG'], label: 'Go to the dock, also from inside an app', group: 'Find' },
  { id: 'help', keys: ['Slash'], label: 'Show these shortcuts', group: 'Find' },
  { id: 'left', keys: ['ArrowLeft'], label: 'Window to the left half', group: 'Windows' },
  { id: 'right', keys: ['ArrowRight'], label: 'Window to the right half', group: 'Windows' },
  { id: 'up', keys: ['ArrowUp'], label: 'Maximize', group: 'Windows' },
  { id: 'down', keys: ['ArrowDown'], label: 'Restore the size, then minimize', group: 'Windows' },
  { id: 'minimize', keys: ['KeyM'], label: 'Minimize', group: 'Windows' },
  { id: 'close', keys: ['KeyW'], label: 'Close', group: 'Windows' },
  { id: 'desktop', keys: ['KeyD'], label: 'Show the desktop, or bring the windows back', group: 'Windows' },
  { id: 'go', keys: ['Digit1', 'Digit2', 'Digit3', 'Digit4'], numbered: true, label: 'Go to desktop 1 to 4', group: 'Desktops' },
  { id: 'send', keys: ['Digit1', 'Digit2', 'Digit3', 'Digit4'], numbered: true, shift: true, label: 'Move the window to desktop 1 to 4', group: 'Desktops' },
].map(Object.freeze));

const idOf = (item, i) => (item.numbered ? `${item.id}-${i + 1}` : item.id);
const table = (shift) => new Map(SHORTCUTS.filter((item) => Boolean(item.shift) === shift)
  .flatMap((item) => item.keys.map((code, i) => [code, idOf(item, i)])));
const BY_CODE = table(false);
const BY_SHIFT_CODE = table(true);
const IDS = new Set([...BY_CODE.values(), ...BY_SHIFT_CODE.values()]);
/** Holding these down would open and shut things over and over. */
const NO_REPEAT = new Set(['search', 'alerts', 'dock', 'help', 'down', 'minimize', 'close', 'desktop']);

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
  if (!event.ctrlKey || !event.altKey || event.metaKey || event.getModifierState?.('AltGraph')) return null;
  const id = (event.shiftKey ? BY_SHIFT_CODE : BY_CODE).get(event.code) ?? null;
  return event.repeat && (NO_REPEAT.has(id) || /-\d$/.test(id)) ? null : id;
}

const KEY_NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Backquote: '`', Slash: '/' };

/** The keys to press, for people: ['⌃', '⌥', 'W'] or ['Ctrl', 'Alt', 'W']. */
export function shortcutKeys(id, mac = isMac(), number = null) {
  const item = SHORTCUTS.find((entry) => entry.id === id);
  if (!item) return [];
  const code = item.keys[0];
  const key = item.numbered ? number ?? `1–${item.keys.length}` : KEY_NAMES[code] ?? code.replace('Key', '');
  return [...(mac ? ['⌃', '⌥'] : ['Ctrl', 'Alt']), ...(item.shift ? [mac ? '⇧' : 'Shift'] : []), String(key)];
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
