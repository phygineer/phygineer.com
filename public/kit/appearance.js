// Sandboxed Store apps receive only presentation preferences from their host.
window.addEventListener('message', event => {
  if (event.source !== window.parent || event.data?.phy !== 'appearance') return;
  const { font, action, ink } = event.data;
  const style = document.documentElement.style;
  style.setProperty('--os-font', font);
  style.setProperty('--os-action', action);
  style.setProperty('--os-on-action', ink);
});
