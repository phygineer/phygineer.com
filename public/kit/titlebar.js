/*
 * Native title bar. Mark a header with data-titlebar and, inside the Web OS, its buttons move into
 * the window's own title bar. The header stays in the page as the source of truth: the desktop
 * only receives plain data, and a click up there presses the real button down here.
 * Opened on its own, the page keeps showing its header.
 *
 *   <header data-titlebar>
 *     <input data-titlebar-name>            editable file name
 *     <button title="Undo"><svg/></button>  any button, select, number input or segmented group
 *     <span class="sep"></span>             divider
 *     <div class="menu"><button/><div class="pop">buttons</div></div>   a menu
 *     <details><summary/>buttons</details>                              also a menu
 *     <button data-titlebar-save class="primary">Save</button>          Ctrl/Cmd+S presses it
 *   </header>
 *
 * data-titlebar-skip hides an element from the title bar. data-unsaved on the header shows the
 * unsaved dot and makes the desktop ask before closing.
 */
(function () {
  'use strict';
  const SHAPE_ATTRS = {
    path: ['d'], rect: ['x', 'y', 'width', 'height', 'rx'], circle: ['cx', 'cy', 'r'],
    line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'], ellipse: ['cx', 'cy', 'rx', 'ry'],
  };
  const SKIP = '[data-titlebar-skip], [data-titlebar-name], [data-phy-fullscreen], input[type="file"], .name, .brand, .title-lockup, .progress';
  const ids = new WeakMap();
  const byId = new Map();
  let seq = 0;
  let bar = null;
  let queued = false;
  let lastSent = '';

  const idOf = (el) => {
    if (!ids.has(el)) ids.set(el, el.id || `t${++seq}`);
    byId.set(ids.get(el), el);
    return ids.get(el);
  };
  const words = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

  function iconOf(el) {
    const svg = el.querySelector('svg');
    if (!svg) return undefined;
    const shapes = [];
    for (const node of svg.querySelectorAll(Object.keys(SHAPE_ATTRS).join(','))) {
      const shape = { t: node.localName };
      for (const name of SHAPE_ATTRS[node.localName]) if (node.hasAttribute(name)) shape[name] = node.getAttribute(name);
      if (node.getAttribute('fill') === 'currentColor') shape.solid = true;
      if (node.hasAttribute('stroke-dasharray')) shape.dash = node.getAttribute('stroke-dasharray');
      shapes.push(shape);
    }
    return shapes;
  }

  function buttonOf(el) {
    const text = words(el);
    const label = el.getAttribute('aria-label') || el.title || text;
    return {
      id: idOf(el), type: 'button', label, text, icon: iconOf(el),
      disabled: el.disabled || undefined,
      pressed: el.hasAttribute('aria-pressed') ? el.getAttribute('aria-pressed') === 'true' : undefined,
      tone: el.classList.contains('primary') ? 'primary' : el.classList.contains('danger') ? 'danger' : undefined,
      hold: el.hasAttribute('data-titlebar-hold') || undefined,
    };
  }

  function menuOf(trigger, list) {
    const items = [];
    for (const el of list.querySelectorAll('button, hr')) {
      if (el.closest('[hidden]') && el.closest('[hidden]') !== list) continue;
      items.push(el.localName === 'hr' ? { type: 'sep' } : buttonOf(el));
    }
    return { ...buttonOf(trigger), type: 'menu', items };
  }

  function walk(root, out) {
    for (const el of root.children) {
      if (el.hidden || el.matches(SKIP)) continue;
      if (el.matches('.sep')) out.push({ type: 'sep' });
      else if (el.matches('details')) out.push(menuOf(el.querySelector('summary'), el));
      else if (el.matches('.menu')) out.push(menuOf(el.querySelector('button'), el.querySelector('.pop')));
      else if (el.matches('.seg')) out.push({ type: 'group', id: idOf(el), items: [...el.querySelectorAll('button:not([hidden])')].map(buttonOf) });
      else if (el.localName === 'button') out.push(buttonOf(el));
      else if (el.localName === 'select') {
        out.push({
          id: idOf(el), type: 'select', label: el.getAttribute('aria-label') || el.title, value: el.value, disabled: el.disabled || undefined,
          options: [...el.options].map((o) => ({ value: o.value, text: o.text })),
        });
      } else if (el.matches('input[type="number"]')) {
        out.push({ id: idOf(el), type: 'number', label: el.getAttribute('aria-label') || el.title || words(el.closest('label')), value: el.value });
      } else if (el.matches('.doc')) {
        if (words(el)) out.push({ type: 'text', text: words(el) });
      } else walk(el, out);
    }
    return out;
  }

  function send() {
    queued = false;
    byId.clear();
    const name = bar.querySelector('[data-titlebar-name]');
    const message = {
      phy: 'titlebar',
      name: name && !name.closest('[hidden]') ? { value: name.value, label: name.getAttribute('aria-label') || 'File name' } : null,
      unsaved: bar.hasAttribute('data-unsaved'),
      items: walk(bar, []),
    };
    const text = JSON.stringify(message);
    if (text === lastSent) return;
    lastSent = text;
    window.parent.postMessage(message, '*');
  }
  function queue() {
    if (queued) return;
    queued = true;
    setTimeout(send); // Not requestAnimationFrame: it never runs in a minimized window.
  }

  function change(el, value) {
    if (el.value === value) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function save() {
    const button = bar?.querySelector('[data-titlebar-save]');
    if (!button || button.disabled || button.closest('[hidden]')) return false;
    button.click();
    return true;
  }

  function onAction(data) {
    if (data.action === 'save') return void save();
    if (data.action === 'rename') {
      const name = bar.querySelector('[data-titlebar-name]');
      if (name) change(name, String(data.value ?? ''));
      return void queue();
    }
    const el = byId.get(data.id);
    if (!el || el.disabled) return;
    if (data.action === 'change') change(el, String(data.value ?? ''));
    else if (data.action === 'down' || data.action === 'up') {
      el.dispatchEvent(new PointerEvent(data.action === 'down' ? 'pointerdown' : 'pointerup', { bubbles: true, button: 0 }));
    } else el.click();
    queue();
  }

  function init() {
    bar = document.querySelector('[data-titlebar]');
    if (!bar) return;
    addEventListener('keydown', (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
      event.preventDefault(); // Never let the browser offer to save the page.
      if (!event.repeat) save();
    });
    if (window.parent === window) return;
    addEventListener('message', (event) => {
      if (event.source !== window.parent || !event.data) return;
      if (event.data.phy === 'titlebar-on') document.documentElement.setAttribute('data-host-bar', '');
      else if (event.data.phy === 'titlebar-action') onAction(event.data);
    });
    const style = document.createElement('style');
    // Kept in layout with no size, so file inputs and menus inside it still work.
    style.textContent = 'html[data-host-bar] [data-titlebar]{position:absolute!important;width:0!important;height:0!important;min-height:0!important;padding:0!important;border:0!important;margin:0!important;overflow:hidden!important;visibility:hidden!important}';
    document.head.append(style);
    new MutationObserver(queue).observe(bar, { subtree: true, childList: true, characterData: true, attributes: true });
    bar.addEventListener('input', queue);
    bar.addEventListener('change', queue);
    send();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  /** Call after setting a value from code: assigning input.value changes no attribute to observe. */
  window.PhyTitlebar = { refresh: () => bar && window.parent !== window && queue() };
})();
