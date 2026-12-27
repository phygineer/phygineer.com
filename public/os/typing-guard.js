/*
 * Keeps the keyboard in the desktop's own fields. An app that finishes loading may put the cursor in
 * itself, and what the person is typing to the Agent, or a key in Settings, would go there instead.
 * Only the app knows whether it was clicked, so kit/appearance.js reports when it was not.
 */
const FIELD = 'textarea, [contenteditable="true"], input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=button], [type=submit])';
const MEANT_MS = 1000;

export function guardTyping(win = window) {
  const doc = win.document;
  let field = null; // Where the person was typing.
  let meant = -Infinity; // When they last did something here that may move the keyboard.
  const move = () => { meant = win.performance.now(); };
  doc.addEventListener('focusin', ({ target }) => {
    if (target.tagName !== 'IFRAME') field = target.matches?.(FIELD) ? target : null;
  });
  doc.addEventListener('pointerdown', ({ target }) => { if (target !== field) move(); }, true);
  doc.addEventListener('keydown', (event) => { if (event.key === 'Tab' || event.ctrlKey || event.altKey || event.metaKey) move(); }, true);
  win.addEventListener('message', ({ data, source }) => {
    if (data?.phy !== 'focus-taken' || !field?.isConnected || field.disabled || !field.checkVisibility()) return;
    if (doc.activeElement?.tagName !== 'IFRAME' || doc.activeElement.contentWindow !== source) return;
    if (win.performance.now() - meant > MEANT_MS) field.focus({ preventScroll: true });
  });
}
