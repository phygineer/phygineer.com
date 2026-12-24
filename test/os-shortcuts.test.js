import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SHORTCUTS, isShortcutId, matchShortcut, shortcutKeys } from '../public/os/shortcuts.js';

const press = (code, mods = {}) => ({ code, key: code, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, getModifierState: () => false, ...mods });
const both = { ctrlKey: true, altKey: true };

test('shortcuts: matches the table and leaves ordinary typing alone', () => {
  for (const item of SHORTCUTS) item.keys.forEach((code, i) => assert.equal(matchShortcut(press(code, { ...both, shiftKey: Boolean(item.shift) }), true), item.numbered ? `${item.id}-${i + 1}` : item.id));
  assert.equal(matchShortcut(press('KeyW'), true), null);
  assert.equal(matchShortcut(press('ArrowLeft', { altKey: true }), true), null, 'moves by a word in text');
  assert.equal(matchShortcut(press('KeyW', { ...both, shiftKey: true }), true), null);
  assert.equal(matchShortcut(press('KeyQ', both), true), null);
  assert.equal(matchShortcut(press('KeyW', { ...both, getModifierState: (k) => k === 'AltGraph' }), false), null, 'AltGr types characters');
});

test('shortcuts: search is Command+K on a Mac and Ctrl+K elsewhere', () => {
  assert.equal(matchShortcut(press('KeyK', { metaKey: true }), true), 'search');
  assert.equal(matchShortcut(press('KeyK', { ctrlKey: true }), true), null, 'deletes to the end of the line on a Mac');
  assert.equal(matchShortcut(press('KeyK', { ctrlKey: true }), false), 'search');
  assert.deepEqual(shortcutKeys('left', true), ['⌃', '⌥', '←']);
  assert.deepEqual(shortcutKeys('close', false), ['Ctrl', 'Alt', 'W']);
});

test('shortcuts: holding a key down cannot close one window after another', () => {
  assert.equal(matchShortcut(press('KeyW', { ...both, repeat: true }), true), null);
  assert.equal(matchShortcut(press('Backquote', { ...both, repeat: true }), true), 'switch');
  assert.equal(isShortcutId('switch-end'), true);
  assert.equal(isShortcutId('constructor'), false);
  assert.equal(isShortcutId('go-4'), true);
  assert.equal(isShortcutId('go-5'), false);
  assert.equal(matchShortcut(press('Digit2', { ...both, repeat: true }), true), null);
  assert.deepEqual(shortcutKeys('send', false), ['Ctrl', 'Alt', 'Shift', '1–4']);
  assert.deepEqual(shortcutKeys('go', true, 2), ['⌃', '⌥', '2']);
});

test('shortcuts: the app kit recognizes exactly the same keys', () => {
  const source = readFileSync(new URL('../public/kit/appearance.js', import.meta.url), 'utf8');
  for (const platform of ['MacIntel', 'Win32']) {
    const handlers = [];
    const sent = [];
    const window = { parent: { postMessage: (m) => sent.push(m) }, addEventListener: (type, fn) => type === 'keydown' && handlers.push(fn) };
    new Function('window', 'navigator', 'document', source)(window, { platform }, {});
    const inApp = (event) => {
      sent.length = 0;
      let stopped = false;
      const e = { ...event, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopImmediatePropagation() { stopped = true; } };
      for (const fn of handlers) if (!stopped) fn(e);
      return sent[0]?.id ?? null;
    };
    const mac = platform === 'MacIntel';
    const codes = [...SHORTCUTS.flatMap((s) => s.keys), 'KeyK', 'KeyQ', 'Space', 'constructor'];
    for (const code of codes) {
      for (let bits = 0; bits < 32; bits++) {
        const event = press(code, { ctrlKey: !!(bits & 1), altKey: !!(bits & 2), metaKey: !!(bits & 4), shiftKey: !!(bits & 8), repeat: !!(bits & 16) });
        assert.equal(inApp(event), matchShortcut(event, mac), `${platform} ${code} ${bits}`);
      }
    }
  }
});
