/*
 * Window switcher: hold Ctrl+Alt and press ` to step through open windows, newest first, then let go.
 * It also works without holding: use the arrows and Enter, or click.
 */
import { createIconNode } from './catalog.js';

/** Windows in the order to offer them: the one in use, then the ones used before it. Only this desktop's, if it has any. */
export function switchOrder(windows) {
  const here = windows.filter((win) => !win.away);
  return [...(here.length ? here : windows)].reverse().sort((a, b) => Number(a.minimized) - Number(b.minimized));
}

export function createSwitcher({ wm, onPick, host = document.body } = {}) {
  let overlay = null;
  let items = [];
  let index = 0;
  let returnTo = null;

  function mark() {
    [...overlay.querySelectorAll('.os-switch-item')].forEach((node, i) => {
      node.setAttribute('aria-selected', String(i === index));
      if (i === index) node.focus();
    });
  }
  function close(refocus = true) {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    if (refocus) returnTo?.focus?.();
  }
  function pick(i = index) {
    const win = items[i];
    close(false);
    if (win) onPick(win.id);
  }
  function step(by = 1) {
    if (overlay) {
      index = (index + by + items.length) % items.length;
      return mark();
    }
    items = switchOrder(wm.getWindows());
    if (!items.length) return;
    returnTo = document.activeElement;
    index = items[0].focused && items.length > 1 ? 1 : 0;
    overlay = document.createElement('div');
    overlay.className = 'os-switch-overlay';
    const box = document.createElement('div');
    box.className = 'os-switch';
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', 'Open windows');
    items.forEach((win, i) => {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'os-switch-item';
      node.setAttribute('role', 'option');
      const name = document.createElement('span');
      name.textContent = win.title;
      node.append(createIconNode(win.icon, 'os-switch-icon'), name);
      node.addEventListener('click', () => pick(i));
      box.append(node);
    });
    overlay.append(box);
    overlay.addEventListener('pointerdown', (event) => { if (event.target === overlay) close(); });
    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
      else if (event.key === 'ArrowRight' || (event.key === 'Tab' && !event.shiftKey)) step(1);
      else if (event.key === 'ArrowLeft' || event.key === 'Tab') step(-1);
      else if (event.key === 'Enter' || event.key === ' ') pick();
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    // Focus moves here from the app, so letting go of the keys is seen on this page.
    overlay.addEventListener('keyup', (event) => { if (event.key === 'Control' || event.key === 'Alt') pick(); });
    host.append(overlay);
    mark();
  }
  return { step, close, commit: () => overlay && pick(), isOpen: () => Boolean(overlay) };
}

/**
 * Project switcher: recent and pinned projects, keyboard listbox.
 * At most two actions from Home: open this list, then Enter.
 */
export function createProjectSwitcher({ workspaces, onPick, host = document.body } = {}) {
  let overlay = null;
  let items = [];
  let index = 0;

  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
  }

  function mark() {
    [...overlay.querySelectorAll('.os-project-switcher-item')].forEach((node, i) => {
      node.setAttribute('aria-selected', String(i === index));
      if (i === index) node.focus();
    });
  }

  function pick(i = index) {
    const project = items[i];
    close();
    if (project) onPick?.(project);
  }

  function open() {
    if (overlay) {
      close();
      return;
    }
    const list = typeof workspaces?.list === 'function' ? workspaces.list() : [];
    items = [...list].sort((a, b) => {
      const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pin) return pin;
      return (Number(b.lastOpenedAt) || 0) - (Number(a.lastOpenedAt) || 0);
    });
    overlay = document.createElement('div');
    overlay.className = 'os-project-switcher';
    overlay.setAttribute('role', 'listbox');
    overlay.setAttribute('aria-label', 'Projects');
    if (!items.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No projects yet. Open Home to create one.';
      overlay.append(empty);
    }
    items.forEach((project, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'os-project-switcher-item';
      btn.setAttribute('role', 'option');
      btn.textContent = project.pinned ? `${project.name} (pinned)` : project.name;
      btn.addEventListener('click', () => pick(i));
      overlay.append(btn);
    });
    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        index = (index + 1) % Math.max(items.length, 1);
        mark();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        index = (index - 1 + items.length) % Math.max(items.length, 1);
        mark();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        pick();
      }
    });
    host.append(overlay);
    index = 0;
    if (items.length) mark();
    else overlay.focus?.();
  }

  return { open, close, isOpen: () => Boolean(overlay) };
}
