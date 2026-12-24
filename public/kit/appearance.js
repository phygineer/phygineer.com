// Sandboxed Store apps receive only presentation preferences from their host.
window.addEventListener('message', event => {
  if (event.source !== window.parent || event.data?.phy !== 'appearance') return;
  const { font, action, ink } = event.data;
  const style = document.documentElement.style;
  style.setProperty('--os-font', font);
  style.setProperty('--os-action', action);
  style.setProperty('--os-on-action', ink);
});

// Desktop shortcuts pressed inside an app. The desktop cannot see these key presses, so the app's
// page sends the shortcut's id. Same keys as os/shortcuts.js.
if (window.parent !== window) {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || '');
  const codes = {
    KeyF: 'search', Backquote: 'switch', IntlBackslash: 'switch', KeyB: 'alerts', Slash: 'help',
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
    KeyM: 'minimize', KeyW: 'close', KeyD: 'desktop',
  };
  let switching = false; // The desktop's window switcher is up until Ctrl or Alt is let go.
  window.addEventListener('keyup', event => {
    if (!switching || (event.key !== 'Control' && event.key !== 'Alt')) return;
    switching = false;
    window.parent.postMessage({ phy: 'shortcut', id: 'switch-end' }, '*');
  }, true);
  const send = (event, id) => {
    event.preventDefault();
    if (id === 'switch') switching = true;
    if (!event.repeat || /^(switch|left|right|up)$/.test(id)) window.parent.postMessage({ phy: 'shortcut', id }, '*');
  };
  window.addEventListener('keydown', event => {
    if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey || event.getModifierState('AltGraph')) return;
    const id = Object.hasOwn(codes, event.code) ? codes[event.code] : '';
    if (!id) return;
    event.stopImmediatePropagation();
    send(event, id);
  }, true);
  // Last, so an app that uses these keys itself keeps them.
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.code !== 'KeyK' || event.altKey || event.shiftKey) return;
    if (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) send(event, 'search');
  });
}
