/* Small DOM pieces shared by App Library and the browser companion panel. Text is always textContent. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== 'list' && key !== 'form') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}
export const button = (label, onclick, kind = 'secondary', props = {}) =>
  el('button', { type: 'button', class: `os-btn os-btn-sm os-btn-${kind}`, onclick, ...props }, label);

export function searchIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M17.5 11a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0M16 16l4 4');
  svg.append(path);
  return svg;
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary';

/**
 * A modal dialog. `actions` are [label, value, kind]; a function value runs first and may refuse to
 * close by returning undefined. Resolves to the value, or null when it is dismissed.
 */
export function openDialog({ title, body = [], actions = [], wide = false, host = document.body, signal = null } = {}) {
  return new Promise((resolve) => {
    const before = document.activeElement;
    const heading = el('h2', { class: 'os-modal-title', id: `os-lib-dialog-${Math.random().toString(36).slice(2, 8)}` }, title);
    const status = el('p', { class: 'os-lib-error', role: 'alert', hidden: true });
    const buttons = actions.map(([label, value, kind = 'secondary']) => el('button', {
      type: 'button',
      class: `os-btn os-btn-${kind}`,
      async onclick() {
        status.hidden = true;
        for (const item of buttons) item.disabled = true;
        try {
          const answer = typeof value === 'function' ? await value() : value;
          if (answer !== undefined) return finish(answer);
        } catch (err) {
          status.textContent = err.message;
          status.hidden = false;
        }
        for (const item of buttons) item.disabled = false;
        return undefined;
      },
    }, label));
    const dialog = el('div', { class: `os-modal${wide ? ' os-lib-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': heading.id },
      heading, body, status, buttons.length ? el('div', { class: 'os-modal-actions' }, buttons) : null);
    const backdrop = el('div', { class: 'os-modal-backdrop' }, dialog);
    const finish = (answer) => {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      before?.focus?.();
      resolve(answer);
    };
    const onKey = (event) => {
      if (backdrop !== [...document.querySelectorAll('.os-modal-backdrop')].at(-1)) return; // A newer dialog is on top.
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(null); }
      if (event.key !== 'Tab') return;
      const items = [...dialog.querySelectorAll(FOCUSABLE)].filter((item) => item.getClientRects().length);
      const at = items.indexOf(document.activeElement);
      if (event.shiftKey ? at <= 0 : at === items.length - 1) { event.preventDefault(); items.at(event.shiftKey ? -1 : 0)?.focus(); }
    };
    if (signal?.aborted) return resolve(null);
    signal?.addEventListener('abort', () => { if (backdrop.isConnected) finish(null); }, { once: true });
    document.addEventListener('keydown', onKey, true);
    host.append(backdrop);
    return void (dialog.querySelector('[data-autofocus]') ?? buttons[0])?.focus();
  });
}
