// Small DOM helpers shared by the job center and the storage pane.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return node;
}

export const button = (label, onclick, kind = 'secondary', props = {}) =>
  el('button', { type: 'button', className: `os-btn os-btn-${kind}`, textContent: label, onclick, ...props });

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return 'unknown size';
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export const plural = (count, noun) => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;

export const formatTime = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Host a `{id, title, icon, mount(el, ctx)}` pane in a desktop window. */
export function openPaneWindow(wm, pane, ctx = {}, size = {}) {
  const existing = wm.getWindow(pane.id);
  if (existing) { existing.restore?.(); existing.focus(); return existing; }
  const content = el('div', { className: 'os-pane-window' });
  const unmount = pane.mount(content, ctx);
  return wm.open({ id: pane.id, title: pane.title, icon: pane.icon, content, width: 820, height: 640, showShare: false, ...size, onClose: unmount });
}
