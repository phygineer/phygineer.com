import { WEB_VIEW, widgetUrl, widgetTypes } from './widget-model.js';

export const names = { clock: 'Clock', calendar: 'Calendar', note: 'Notes', calculator: 'Calculator',
  weather: 'Weather', storage: 'Device storage', app: 'App widget', web: 'Web clipping' };

export function node(tag, className = '', text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

export function button(text, click, label = text) {
  const el = node('button', 'os-btn os-btn-secondary', text);
  el.type = 'button';
  el.title = label;
  el.setAttribute('aria-label', label);
  el.onclick = click;
  return el;
}

export function webFrame(url) {
  const frame = node('iframe');
  frame.title = new URL(url).hostname;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  frame.setAttribute('credentialless', '');
  frame.src = url;
  return frame;
}

// Scroll the outer viewport, not the remote document. Its internal scroll
// position and DOM are inaccessible across origins.
function clipPicker(parent, url, initial) {
  const preview = node('div', 'clip-preview');
  preview.hidden = true;
  let crop = initial?.crop ?? null;
  let loaded = initial?.url;
  const hint = node('p', '', 'Only sites that allow embedding will load. Scroll the preview, then drag over the area to keep. The crop stays at fixed coordinates.');
  const status = node('output');
  const describe = () => {
    status.textContent = crop ? 'Selection: ' + crop.width + ' × ' + crop.height + ' px' : 'Full page';
  };
  describe();
  const clear = button('Full page', () => {
    crop = null;
    preview.hidden = true;
    preview.replaceChildren();
    describe();
  });
  function load() {
    let source;
    try { source = widgetUrl(url.value); } catch {
      status.textContent = 'Enter a valid HTTPS address.';
      return;
    }
    if (source !== loaded) crop = null;
    loaded = source;
    describe();
    preview.classList.remove('panning');
    pan.textContent = 'Pan';
    const stage = node('div', 'clip-stage');
    stage.style.width = WEB_VIEW.width + 'px';
    stage.style.height = WEB_VIEW.height + 'px';
    const frame = webFrame(source);
    frame.inert = true;
    const mark = node('div', 'clip-mark');
    const paint = rect => {
      mark.hidden = !rect;
      if (rect) Object.assign(mark.style, {
        left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px',
      });
    };
    stage.append(frame, mark);
    preview.replaceChildren(stage);
    preview.hidden = false;
    paint(crop);
    preview.scrollTo(Math.max(0, (crop?.x || 0) - 24), Math.max(0, (crop?.y || 0) - 24));
    let start;
    const point = event => {
      const box = stage.getBoundingClientRect();
      return [Math.round(Math.max(0, Math.min(box.width, event.clientX - box.left))),
        Math.round(Math.max(0, Math.min(box.height, event.clientY - box.top)))];
    };
    stage.onpointerdown = event => {
      if (event.button || !event.isPrimary) return;
      if (preview.classList.contains('panning')) return;
      stage.setPointerCapture(event.pointerId);
      start = point(event);
    };
    function rect(event) {
      const [x, y] = point(event);
      return { x: Math.min(start[0], x), y: Math.min(start[1], y),
        width: Math.abs(start[0] - x), height: Math.abs(start[1] - y) };
    }
    stage.onpointermove = event => { if (start) paint(rect(event)); };
    stage.onpointerup = event => {
      if (!start) return;
      const next = rect(event);
      start = null;
      if (next.width >= 48 && next.height >= 36) {
        crop = next;
        describe();
      } else status.textContent = 'Select at least 48 × 36 pixels.';
      paint(crop);
    };
    stage.onpointercancel = () => { start = null; paint(crop); };
  }
  const tools = node('div', 'widget-actions');
  const pan = button('Pan', () => {
    const panning = preview.classList.toggle('panning');
    pan.textContent = panning ? 'Select region' : 'Pan';
  }, 'Switch between scrolling and selecting on touchscreens');
  tools.append(button('Load preview', load), pan, clear, status);
  parent.append(hint, tools, preview);
  return () => widgetUrl(url.value) === loaded ? crop : null;
}

export function editWidget({ current, catalog, save, remove, refresh, personalize, existing, edit }) {
  const dialog = node('dialog', 'widget-editor');
  const form = node('form', 'widget-form');
  const title = node('h2', 'os-modal-title', current ? 'Edit widget' : 'Add widget');
  const close = button('Cancel', () => dialog.close());
  const error = node('p', 'widget-error');
  error.setAttribute('role', 'alert');
  const field = (parent, label, kind = 'text', value = '') => {
    const row = node('label', 'widget-field', label);
    const input = node(kind === 'select' ? 'select' : 'input');
    if (kind !== 'select') input.type = kind;
    if (kind === 'checkbox') input.checked = value === true;
    else input.value = value;
    row.append(input);
    parent.append(row);
    return input;
  };
  const main = node('div', 'personal-grid');
  const type = field(main, 'Widget', 'select');
  for (const key of widgetTypes) type.add(new Option(names[key], key));
  type.value = current?.type || 'clock';
  type.disabled = !!current;
  const name = field(main, 'Title', 'text', current?.title || '');
  name.maxLength = 60;
  const appRow = node('div');
  const app = field(appRow, 'Built-in app', 'select');
  for (const item of catalog.apps) app.add(new Option(item.title, item.slug));
  if (current?.slug) app.value = current.slug;
  const city = field(form, 'City · sent to Open-Meteo when you load weather', 'text', current?.city || '');
  city.maxLength = 100;
  const web = node('div', 'widget-web');
  const url = field(web, 'Public HTTPS page', 'url', current?.url || '');
  url.placeholder = 'https://example.org/';
  const getCrop = clipPicker(web, url, current);
  const interval = field(web, 'Refresh every (seconds, 0 for manual)', 'number', current?.refresh || 0);
  interval.min = '0';
  interval.max = '86400';
  const options = node('div', 'personal-grid');
  const interactive = field(options, 'Allow interaction', 'checkbox', current?.interactive);
  const locked = field(options, 'Lock position and size', 'checkbox', current?.locked);
  const radius = field(options, 'Corner radius', 'range', current?.radius ?? 16);
  radius.max = '40';
  const size = node('div', 'personal-grid');
  const left = field(size, 'Left', 'number', current?.x ?? '');
  const top = field(size, 'Top', 'number', current?.y ?? '');
  left.placeholder = top.placeholder = 'Automatic';
  const width = field(size, 'Width', 'number', current?.width || '');
  const height = field(size, 'Height', 'number', current?.height || '');
  width.min = '200';
  height.min = '120';
  width.placeholder = height.placeholder = 'Automatic';
  function update() {
    const key = type.value;
    name.placeholder = names[key];
    city.parentElement.hidden = key !== 'weather';
    appRow.hidden = key !== 'app';
    web.hidden = key !== 'web';
    dialog.classList.toggle('wide', !web.hidden);
    url.disabled = interval.disabled = web.hidden;
    interactive.parentElement.hidden = appRow.hidden && web.hidden;
  }
  type.onchange = update;
  update();
  const actions = node('div', 'widget-actions');
  if (current) {
    actions.append(button('Remove', async () => { if (await remove()) dialog.close(); }));
    if (['app','web'].includes(current.type)) actions.append(button('Reload', () => { refresh(); dialog.close(); }));
    if (current.url) actions.append(button('Open page ↗', () => window.open(current.url, '_blank', 'noopener,noreferrer')));
  } else actions.append(button('Personalize', () => { dialog.close(); personalize(); }));
  const submit = node('button', 'os-btn os-btn-primary', current ? 'Save changes' : 'Add widget');
  actions.append(close, submit);
  form.append(title, main, city.parentElement, appRow, web, options, size, error, actions);
  if (!current && existing.length) {
    const manager = node('details');
    manager.append(node('summary', '', 'Manage widgets (' + existing.length + ')'));
    const items = node('div', 'widget-actions');
    for (const item of existing) {
      const label = item.title || item.slug || item.city || (item.url && new URL(item.url).hostname) || names[item.type];
      items.append(button(label, () => { dialog.close(); edit(item.id); }));
    }
    manager.append(items);
    form.append(manager);
  }
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const value = { type: type.value, title: name.value, locked: locked.checked,
        radius: +radius.value, interactive: interactive.checked };
      if (type.value === 'weather') value.city = city.value;
      if (!appRow.hidden) value.slug = app.value;
      if (!web.hidden) {
        value.url = widgetUrl(url.value);
        value.crop = getCrop();
        value.refresh = +interval.value;
        if (value.refresh && value.refresh < 60) throw Error('Refresh must be at least 60 seconds.');
        if (value.crop && !width.value && !height.value) {
          value.width = Math.min(540, value.crop.width);
          value.height = Math.round(value.width * value.crop.height / value.crop.width) + 36;
        }
      }
      if (left.value && +left.value !== current?.x) value.x = +left.value;
      if (top.value && +top.value !== current?.y) value.y = +top.value;
      if (width.value && +width.value !== current?.width) value.width = +width.value;
      if (height.value && +height.value !== current?.height) value.height = +height.value;
      await save(value);
      dialog.close();
    } catch (err) { error.textContent = err.message; }
    finally { submit.disabled = false; }
  };
  dialog.append(form);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
}
