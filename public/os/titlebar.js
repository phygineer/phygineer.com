/*
 * Draws an app's buttons and file name in its window title bar.
 * Everything comes from a sandboxed app, so it is treated as untrusted plain data:
 * normalizeTitlebar() keeps only known fields with limits, and nothing is ever parsed as markup.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_ITEMS = 48;
const MAX_MENU_ITEMS = 40;
const MAX_OPTIONS = 80;
const MAX_SHAPES = 12;
const NUM_RE = /^-?[\d.]{1,12}$/;
const PATH_RE = /^[\dMmLlHhVvCcSsQqTtAaZz\s,.+-]{1,1600}$/;
const POINTS_RE = /^[\d\s,.+-]{1,600}$/;
const SHAPES = {
  path: { d: PATH_RE },
  rect: { x: NUM_RE, y: NUM_RE, width: NUM_RE, height: NUM_RE, rx: NUM_RE },
  circle: { cx: NUM_RE, cy: NUM_RE, r: NUM_RE },
  ellipse: { cx: NUM_RE, cy: NUM_RE, rx: NUM_RE, ry: NUM_RE },
  line: { x1: NUM_RE, y1: NUM_RE, x2: NUM_RE, y2: NUM_RE },
  polyline: { points: POINTS_RE },
  polygon: { points: POINTS_RE },
};
const TONES = new Set(['primary', 'danger']);

const clean = (value, max) =>
  typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max) : '';
const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);

function normalizeIcon(raw) {
  const shapes = [];
  for (const shape of list(raw, MAX_SHAPES)) {
    const spec = shape && Object.hasOwn(SHAPES, shape.t) ? SHAPES[shape.t] : null;
    if (!spec) continue;
    const attrs = {};
    for (const [name, re] of Object.entries(spec)) {
      if (typeof shape[name] === 'string' && re.test(shape[name])) attrs[name] = shape[name];
    }
    if (Object.keys(attrs).length === 0) continue;
    if (typeof shape.dash === 'string' && POINTS_RE.test(shape.dash)) attrs['stroke-dasharray'] = shape.dash;
    shapes.push({ tag: shape.t, attrs, solid: shape.solid === true });
  }
  return shapes;
}

function normalizeButton(raw) {
  const id = clean(raw?.id, 80);
  const text = clean(raw?.text, 40);
  const label = clean(raw?.label, 160) || text;
  const icon = normalizeIcon(raw?.icon);
  if (!id || !label) return null;
  return {
    id, type: 'button', label, icon,
    text: text || (icon.length ? '' : label.slice(0, 40)),
    disabled: raw.disabled === true,
    pressed: typeof raw.pressed === 'boolean' ? raw.pressed : null,
    tone: TONES.has(raw.tone) ? raw.tone : null,
    hold: raw.hold === true,
  };
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.type === 'sep') return { type: 'sep' };
  if (raw.type === 'text') {
    const text = clean(raw.text, 120);
    return text ? { type: 'text', text } : null;
  }
  if (raw.type === 'group') {
    const items = list(raw.items, 8).map(normalizeButton).filter(Boolean);
    return items.length ? { type: 'group', id: clean(raw.id, 80), items } : null;
  }
  if (raw.type === 'select') {
    const id = clean(raw.id, 80);
    const options = list(raw.options, MAX_OPTIONS)
      .map((o) => ({ value: String(o?.value ?? '').slice(0, 120), text: clean(o?.text, 80) }))
      .filter((o) => o.text);
    if (!id || !options.length) return null;
    return { id, type: 'select', label: clean(raw.label, 160), value: String(raw.value ?? '').slice(0, 120), options, disabled: raw.disabled === true };
  }
  if (raw.type === 'number') {
    const id = clean(raw.id, 80);
    return id ? { id, type: 'number', label: clean(raw.label, 160), value: NUM_RE.test(String(raw.value)) ? String(raw.value) : '' } : null;
  }
  const button = normalizeButton(raw);
  if (!button || raw.type !== 'menu') return button;
  const items = list(raw.items, MAX_MENU_ITEMS)
    .map((item) => (item?.type === 'sep' ? { type: 'sep' } : normalizeButton(item)))
    .filter(Boolean);
  return { ...button, type: 'menu', items };
}

/** Turn an app's titlebar message into safe data. Never throws. */
export function normalizeTitlebar(data) {
  const name = data?.name && typeof data.name === 'object'
    ? { value: clean(data.name.value, 120), label: clean(data.name.label, 60) || 'File name' }
    : null;
  return {
    name,
    unsaved: data?.unsaved === true,
    items: list(data?.items, MAX_ITEMS).map(normalizeItem).filter(Boolean),
  };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function drawIcon(shapes) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const shape of shapes) {
    const node = document.createElementNS(SVG_NS, shape.tag);
    for (const [name, value] of Object.entries(shape.attrs)) node.setAttribute(name, value);
    if (shape.solid) node.setAttribute('fill', 'currentColor');
    svg.append(node);
  }
  return svg;
}

/**
 * Create the view for one window. `slot` sits in the title bar; `send(message)` posts to the app.
 */
export function createTitlebarView({ slot, titlebar, send }) {
  let model = { name: null, unsaved: false, items: [] };
  let popup = null;
  let hiddenItems = [];

  const nameInput = el('input', 'os-tb-name');
  nameInput.type = 'text';
  nameInput.spellcheck = false;
  nameInput.autocomplete = 'off';
  const dot = el('span', 'os-tb-dot');
  dot.title = 'Unsaved changes';
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', 'Unsaved changes');
  const tools = el('div', 'os-tb-tools');
  slot.replaceChildren(nameInput, dot, tools);

  const rename = () => {
    if (model.name && nameInput.value !== model.name.value) send({ phy: 'titlebar-action', action: 'rename', value: nameInput.value });
  };
  nameInput.addEventListener('change', rename);
  nameInput.addEventListener('focus', () => nameInput.select());
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') nameInput.blur();
    else if (event.key === 'Escape') {
      nameInput.value = model.name?.value ?? '';
      nameInput.blur();
    }
  });

  const onKeyDown = (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      rename();
      send({ phy: 'titlebar-action', action: 'save' });
    }
  };
  titlebar.addEventListener('keydown', onKeyDown);

  function closePopup({ refocus = false } = {}) {
    if (!popup) return;
    const { node, trigger, cleanup } = popup;
    popup = null;
    cleanup();
    node.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (refocus) trigger.focus();
  }

  function openPopup(trigger, items) {
    const again = popup?.trigger === trigger;
    closePopup();
    if (again) return;
    const node = el('div', 'os-tb-menu');
    node.setAttribute('role', 'menu');
    for (const item of items) {
      if (item.type === 'sep') node.append(el('hr'));
      else node.append(...drawMenuItem(item));
    }
    document.body.append(node);
    const box = trigger.getBoundingClientRect();
    const width = node.offsetWidth;
    node.style.top = `${Math.round(box.bottom + 6)}px`;
    node.style.left = `${Math.round(Math.max(8, Math.min(box.right - width, innerWidth - width - 8)))}px`;
    node.style.maxHeight = `${Math.max(120, innerHeight - box.bottom - 20)}px`;
    trigger.setAttribute('aria-expanded', 'true');

    const outside = (event) => {
      if (!node.contains(event.target) && !trigger.contains(event.target)) closePopup();
    };
    const keys = (event) => {
      const buttons = [...node.querySelectorAll('button:not(:disabled)')];
      const at = buttons.indexOf(document.activeElement);
      if (event.key === 'Escape') closePopup({ refocus: true });
      else if (event.key === 'ArrowDown') buttons[(at + 1) % buttons.length]?.focus();
      else if (event.key === 'ArrowUp') buttons[(at - 1 + buttons.length) % buttons.length]?.focus();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    const blurred = () => closePopup(); // A click inside an app frame only shows up as a blur.
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keys, true);
    window.addEventListener('blur', blurred);
    window.addEventListener('resize', blurred);
    popup = {
      node, trigger,
      cleanup() {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', keys, true);
        window.removeEventListener('blur', blurred);
        window.removeEventListener('resize', blurred);
      },
    };
    node.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  function drawMenuItem(item) {
    if (item.type === 'menu') return [el('div', 'os-tb-menu-head', item.label), ...item.items.flatMap((sub) => (sub.type === 'sep' ? [] : drawMenuItem(sub)))];
    if (item.type === 'group') return item.items.flatMap(drawMenuItem);
    if (item.type === 'text') return [];
    if (item.type === 'select' || item.type === 'number') {
      const row = el('label', 'os-tb-menu-field', item.label);
      row.append(drawItem(item));
      return [row];
    }
    const button = el('button', `os-tb-menu-item${item.tone === 'danger' ? ' is-danger' : ''}`);
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.disabled = item.disabled;
    if (item.pressed) button.classList.add('is-on');
    if (item.icon.length) button.append(drawIcon(item.icon));
    button.append(el('span', '', item.text || item.label));
    button.addEventListener('click', () => {
      closePopup();
      send({ phy: 'titlebar-action', action: 'click', id: item.id });
    });
    return [button];
  }

  function drawItem(item) {
    if (item.type === 'sep') return el('span', 'os-tb-sep');
    if (item.type === 'text') return el('span', 'os-tb-text', item.text);
    if (item.type === 'group') {
      const group = el('div', 'os-tb-group');
      group.setAttribute('role', 'group');
      group.append(...item.items.map(drawItem));
      return group;
    }
    if (item.type === 'select') {
      const select = el('select', 'os-tb-select');
      select.setAttribute('aria-label', item.label);
      select.disabled = item.disabled;
      for (const option of item.options) select.append(new Option(option.text, option.value, false, option.value === item.value));
      select.addEventListener('change', () => send({ phy: 'titlebar-action', action: 'change', id: item.id, value: select.value }));
      return select;
    }
    if (item.type === 'number') {
      const input = el('input', 'os-tb-number');
      input.type = 'number';
      input.value = item.value;
      input.title = item.label;
      input.setAttribute('aria-label', item.label);
      input.addEventListener('change', () => send({ phy: 'titlebar-action', action: 'change', id: item.id, value: input.value }));
      return input;
    }
    const button = el('button', 'os-tb-btn');
    button.type = 'button';
    button.title = item.label;
    button.setAttribute('aria-label', item.label);
    button.disabled = item.disabled;
    if (item.pressed !== null) button.setAttribute('aria-pressed', String(item.pressed));
    if (item.tone) button.classList.add(`is-${item.tone}`);
    if (item.icon.length) button.append(drawIcon(item.icon));
    if (item.text) button.append(el('span', 'os-tb-label', item.text));
    if (item.type === 'menu') {
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => openPopup(button, item.items));
    } else if (item.hold) {
      button.addEventListener('pointerdown', () => send({ phy: 'titlebar-action', action: 'down', id: item.id }));
      for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
        button.addEventListener(type, () => send({ phy: 'titlebar-action', action: 'up', id: item.id }));
      }
    } else {
      button.addEventListener('click', () => {
        rename();
        send({ phy: 'titlebar-action', action: 'click', id: item.id });
      });
    }
    return button;
  }

  const moreButton = el('button', 'os-tb-btn os-tb-more');
  moreButton.type = 'button';
  moreButton.title = 'More tools';
  moreButton.setAttribute('aria-label', 'More tools');
  moreButton.setAttribute('aria-haspopup', 'menu');
  moreButton.setAttribute('aria-expanded', 'false');
  moreButton.append(drawIcon([5, 12, 19].map((cx) => ({ tag: 'circle', attrs: { cx: String(cx), cy: '12', r: '1' }, solid: true }))));
  moreButton.addEventListener('click', () => openPopup(moreButton, hiddenItems));

  /** Hide words first, then move tools into the More menu, keeping the main action in view. */
  function fit() {
    const nodes = [...tools.children].filter((node) => node !== moreButton);
    for (const node of nodes) node.hidden = false;
    moreButton.remove();
    hiddenItems = [];
    slot.classList.remove('is-tight', 'is-tiny');
    const over = () => tools.scrollWidth > tools.clientWidth + 1;
    if (!tools.clientWidth || !over()) return;
    slot.classList.add('is-tight');
    if (!over()) return;
    const main = nodes.findLastIndex((_, i) => model.items[i].tone === 'primary');
    tools.insertBefore(moreButton, main >= 0 ? nodes[main] : null);
    for (let i = nodes.length - 1; i >= 0 && over(); i--) {
      if (i === main) continue;
      nodes[i].hidden = true;
      hiddenItems.unshift(model.items[i]);
    }
    if (over()) slot.classList.add('is-tiny');
  }
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
  observer?.observe(slot);

  function render(next) {
    const focusedId = tools.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    model = next;
    slot.classList.toggle('has-name', Boolean(model.name));
    nameInput.hidden = !model.name;
    if (model.name && document.activeElement !== nameInput) {
      nameInput.value = model.name.value;
      nameInput.setAttribute('aria-label', model.name.label);
      nameInput.style.width = `${Math.min(28, Math.max(6, model.name.value.length + 2))}ch`;
    }
    dot.hidden = !model.unsaved;
    // Rebuilding would close an open menu whose app updates in the background, so keep the menu.
    tools.replaceChildren(...model.items.map((item) => {
      const node = drawItem(item);
      if (item.id) node.dataset.id = item.id;
      return node;
    }));
    if (popup && !popup.trigger.isConnected && popup.trigger !== moreButton) {
      const same = [...tools.children].find((node) => node.dataset.id === popup.trigger.dataset.id);
      if (same) {
        popup.trigger = same;
        same.setAttribute('aria-expanded', 'true');
      } else closePopup();
    }
    if (focusedId) [...tools.children].find((node) => node.dataset.id === focusedId)?.focus({ preventScroll: true });
    fit();
  }

  function clear() {
    closePopup();
    render({ name: null, unsaved: false, items: [] });
  }
  render(model);

  return {
    update: (data) => render(normalizeTitlebar(data)),
    clear,
    isUnsaved: () => model.unsaved,
    destroy() {
      closePopup();
      observer?.disconnect();
      titlebar.removeEventListener('keydown', onKeyDown);
    },
  };
}
