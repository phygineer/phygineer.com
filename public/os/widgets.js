import { createAppFrameElement, createAppMessageHandler } from './app-frame.js';
import { normalizeWidget, fitWidget, widgetPosition, cropTransform, WEB_VIEW, MAX_WIDGETS } from './widget-model.js';
import { editWidget, button, names, node, webFrame } from './widget-editor.js';
import { currentWeather } from './weather.js';
import { showConfirmDialog } from './store.js';

function calendar(body) {
  const today = new Date();
  const year = today.getFullYear(), month = today.getMonth();
  const grid = node('div', 'widget-month');
  for (const day of 'SMTWTFS') grid.append(node('b', '', day));
  for (let i = 0; i < new Date(year, month, 1).getDay(); i++) grid.append(node('span'));
  for (let i = 1; i <= new Date(year, month + 1, 0).getDate(); i++) {
    grid.append(node('span', i === today.getDate() ? 'today' : '', String(i)));
  }
  body.replaceChildren(node('strong', '', today.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })), grid);
}

function calculator(body) {
  const result = node('output', '', '0');
  const keys = node('div', 'widget-keys');
  let base = 0, operation = '', replace = true;
  function press(key) {
    if (key === 'C') {
      result.textContent = '0';
      operation = '';
      replace = true;
    } else if (/[0-9.]/.test(key)) {
      const prefix = replace ? '' : result.textContent;
      if (key === '.' && prefix.includes('.')) return;
      result.textContent = (prefix || (key === '.' ? '0' : '')) + key;
      replace = false;
    } else {
      const n = Number(result.textContent);
      if (operation && !replace) {
        const answer = { '+': base + n, '−': base - n, '×': base * n, '÷': base / n }[operation];
        result.textContent = Number.isFinite(answer) ? String(+answer.toPrecision(10)) : 'Error';
      }
      base = Number(result.textContent);
      operation = key === '=' || !Number.isFinite(base) ? '' : key;
      replace = true;
    }
  }
  for (const k of '789÷456×123−0.C+=') keys.append(button(k, () => press(k)));
  body.append(result, keys);
}

function mountContent(body, item, change, allowed, reload, store, getAppLoader) {
  const cleanups = [];
  function every(fn, ms) {
    const timer = setInterval(fn, ms);
    cleanups.push(() => clearInterval(timer));
  }
  if (item.type === 'clock') {
    const tick = () => {
      const now = new Date();
      body.replaceChildren(node('strong', '', now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })),
        node('span', '', now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })));
    };
    tick();
    every(tick, 10000);
  } else if (item.type === 'calendar') {
    calendar(body);
    every(() => calendar(body), 60000);
  } else if (item.type === 'note') {
    const input = node('textarea');
    input.placeholder = 'Write a note…';
    input.setAttribute('aria-label', 'Note');
    input.maxLength = 8000;
    input.value = item.text;
    input.oninput = () => change(item.id, { text: input.value });
    body.append(input);
  } else if (item.type === 'calculator') calculator(body);
  else if (item.type === 'weather') {
    const key = 'weather:' + item.city;
    if (!allowed.has(key)) {
      body.append(node('span', '', 'Send city to Open-Meteo for current weather?'),
        button('Load ' + item.city, () => { allowed.add(key); reload(); }));
    } else {
      const controller = new AbortController();
      cleanups.push(() => controller.abort());
      const credit = node('a', '', 'Open-Meteo · GeoNames');
      credit.href = 'https://open-meteo.com/';
      credit.target = '_blank';
      credit.rel = 'noopener noreferrer';
      const update = async () => {
        try {
          const data = await currentWeather(item.city, controller.signal);
          body.replaceChildren(node('span', '', data.place), node('strong', '', data.temperature),
            node('span', '', data.wind), credit);
        } catch (error) {
          if (!controller.signal.aborted) body.replaceChildren(node('span', '', error.message), button('Retry', reload));
        }
      };
      body.textContent = 'Loading weather…';
      void update();
      every(update, 900000);
    }
  } else if (item.type === 'storage') {
    const update = async () => {
      try {
        const { usage, quota } = await navigator.storage.estimate();
        const bar = node('progress');
        bar.max = quota;
        bar.value = usage;
        body.replaceChildren(node('strong', '', (usage / 1048576).toFixed(1) + ' MB used'), bar,
          node('span', '', (quota / 1073741824).toFixed(1) + ' GB browser quota'));
      } catch { body.textContent = 'Storage estimate unavailable'; }
    };
    void update();
    every(update, 60000);
  } else if (item.type === 'app') {
    const frame = createAppFrameElement({ slug: item.slug, title: item.title, loadUserApp: getAppLoader(item.slug) });
    const handle = createAppMessageHandler({ slug: item.slug, store, getFrameWindow: () => frame.contentWindow });
    window.addEventListener('message', handle);
    cleanups.push(() => window.removeEventListener('message', handle));
    body.append(frame);
  } else if (item.type === 'web') {
    if (!allowed.has(item.url)) {
      body.append(button('Load ' + new URL(item.url).hostname, () => { allowed.add(item.url); reload(); }));
    } else {
      const frame = webFrame(item.url);
      if (item.crop) {
        const mask = node('div', 'widget-mask');
        frame.style.width = WEB_VIEW.width + 'px';
        frame.style.height = WEB_VIEW.height + 'px';
        mask.append(frame);
        body.append(mask);
        const observer = new ResizeObserver(() => {
          const { scale } = cropTransform(item.crop, body.clientWidth, body.clientHeight);
          mask.style.width = item.crop.width * scale + 'px';
          mask.style.height = item.crop.height * scale + 'px';
          frame.style.transform = 'scale(' + scale + ') translate(' + -item.crop.x + 'px,' + -item.crop.y + 'px)';
        });
        observer.observe(body);
        cleanups.push(() => observer.disconnect());
      } else body.append(frame);
      if (item.refresh) every(() => {
        if (!document.hidden && navigator.onLine && body.getClientRects().length) frame.src = item.url;
      }, item.refresh * 1000);
    }
  }
  return () => cleanups.forEach(fn => fn());
}

export function createWidgets({ root, state, catalog, store, wm, openApp, personalize, getAppLoader = () => null }) {
  const layer = node('section', 'widget-layer');
  layer.setAttribute('aria-label', 'Desktop widgets');
  const phoneHeader = root.querySelector('.os-phone-header');
  const cards = new Map();
  // Apps made on this desktop come and go, so read the live catalog.
  const appTitle = slug => catalog.apps.find(app => app.slug === slug)?.title;
  const allowed = new Set();
  const list = () => state.get().widgets || [];
  const find = id => {
    const item = list().find(entry => entry.id === id);
    if (!item) throw Error('Unknown widget');
    return item;
  };
  function allow(url) {
    allowed.add(url);
    try { sessionStorage.setItem('widget:' + url, 'yes'); } catch { /* memory only */ }
  }
  function validate(raw) {
    const item = normalizeWidget(raw);
    if (item.type === 'app' && !appTitle(item.slug)) throw Error('App unavailable');
    if (item.url && new URL(item.url).origin === location.origin) throw Error('Use an app widget for this desktop.');
    return item;
  }
  async function add(values) {
    const count = list().length;
    if (count >= MAX_WIDGETS) throw Error('Remove a widget before adding more.');
    const area = wm.getWorkArea();
    const item = validate({ ...values, id: crypto.randomUUID() });
    const occupied = [...cards.values()].map(card => card.el.getBoundingClientRect());
    for (const icon of root.querySelectorAll('.os-desktop-icon')) occupied.push(icon.getBoundingClientRect());
    const position = widgetPosition(item, area, occupied);
    if (!Number.isFinite(values.x)) item.x = position.x;
    if (!Number.isFinite(values.y)) item.y = position.y;
    Object.assign(item, fitWidget(item, area));
    await state.update(draft => { draft.widgets = [...(draft.widgets || []), item]; });
    return item;
  }
  async function change(id, patch) {
    const current = find(id);
    const next = validate({ ...current, ...patch, id, type: current.type });
    if (['x','y','width','height'].some(k => Object.hasOwn(patch, k))) {
      Object.assign(next, fitWidget(next, wm.getWorkArea()));
    }
    if (current.locked && next.locked && ['x','y','width','height'].some(k => current[k] !== next[k])) {
      throw Error('Unlock this widget before moving or resizing it.');
    }
    if (next.url !== current.url && !Object.hasOwn(patch, 'crop')) next.crop = null;
    await state.update(draft => { draft.widgets = draft.widgets.map(w => w.id === id ? next : w); });
    return next;
  }
  async function remove(id) {
    find(id);
    await state.update(draft => { draft.widgets = draft.widgets.filter(w => w.id !== id); });
    return { removed: id };
  }
  function refresh(id) {
    find(id);
    cards.get(id)?.dispose();
    render();
    return { refreshed: id };
  }
  function edit(id) {
    const current = id ? find(id) : null;
    editWidget({
      current, catalog, personalize, existing: list(), edit, refresh: () => refresh(id),
      remove: async () => {
        if (current.text && !window.confirm('Remove this note and its text?')) return false;
        return remove(id);
      },
      save: value => {
        if (value.url) allow(value.url);
        return current ? change(id, value) : add(value);
      },
    });
  }
  function place(el, value) {
    const { x, y, width, height } = fitWidget(value, wm.getWorkArea());
    Object.assign(el.style, { left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' });
  }
  function draggable(handle, el, id, resize) {
    handle.onpointerdown = event => {
      if (event.button || !event.isPrimary || find(id).locked || document.documentElement.dataset.layout === 'phone') return;
      const origin = fitWidget(find(id), wm.getWorkArea());
      handle.setPointerCapture(event.pointerId);
      el.classList.add('dragging');
      let next = origin;
      handle.onpointermove = move => {
        const dx = move.clientX - event.clientX, dy = move.clientY - event.clientY;
        next = fitWidget(normalizeWidget({ ...find(id), ...origin, ...(resize
          ? { width: origin.width + dx, height: origin.height + dy }
          : { x: origin.x + dx, y: origin.y + dy }) }), wm.getWorkArea());
        place(el, next);
      };
      handle.onpointerup = handle.onpointercancel = stop => {
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
        el.classList.remove('dragging');
        if (stop.type === 'pointerup') void change(id, next);
        else place(el, origin);
      };
    };
  }
  function build(item) {
    const { id } = item;
    const el = node('article', 'os-widget');
    const header = node('header');
    const title = node('strong');
    const body = node('div', 'widget-body widget-' + item.type);
    el.addEventListener('pointerdown', () => {
      for (const card of cards.values()) card.el.classList.toggle('raised', card.el === el);
    });
    const grip = node('span', 'widget-grip');
    header.append(title);
    if (item.slug) header.append(button('↗', () => openApp(item.slug), 'Open app'));
    if (item.url) header.append(button('↗', () => window.open(item.url, '_blank', 'noopener,noreferrer'), 'Open original page'));
    header.append(button('•••', () => edit(id), 'Edit widget'));
    el.append(header, body, grip);
    layer.append(el);
    draggable(title, el, id, false);
    draggable(grip, el, id, true);
    if (item.url) {
      try { if (sessionStorage.getItem('widget:' + item.url) === 'yes') allowed.add(item.url); } catch { /* ask on load */ }
    }
    const unavailable = (item.slug && !appTitle(item.slug)) ||
      (item.url && new URL(item.url).origin === location.origin);
    if (unavailable) body.textContent = 'Source unavailable. Edit this widget to choose another.';
    const dispose = unavailable ? () => {} : mountContent(body, item, change, allowed, () => refresh(id), store, getAppLoader);
    const card = { item, el, body, title, dispose() {
      dispose();
      el.remove();
      cards.delete(id);
    } };
    cards.set(id, card);
    return card;
  }
  function render() {
    const saved = list();
    for (const [id, card] of cards) if (!saved.some(w => w.id === id)) card.dispose();
    for (const item of saved) {
      let card = cards.get(item.id);
      if (card && ['type','slug','url','refresh','crop','city'].some(key =>
        JSON.stringify(card.item[key]) !== JSON.stringify(item[key]))) {
        card.dispose();
        card = null;
      }
      card ??= build(item);
      card.item = item;
      card.title.textContent = item.title || appTitle(item.slug) || (item.url && new URL(item.url).hostname) || names[item.type];
      card.el.style.borderRadius = item.radius + 'px';
      card.el.classList.toggle('locked', item.locked);
      const frame = card.body.querySelector('iframe');
      if (frame) frame.inert = !item.interactive;
      const input = card.body.querySelector('textarea');
      if (input && input.value !== item.text) input.value = item.text;
      place(card.el, item);
    }
  }
  const addButton = document.querySelector('.widget-add');
  addButton.onclick = () => edit();
  root.append(layer);
  if (phoneHeader) {
    const toggle = button('Widgets', () => {
      const opened = layer.classList.toggle('phone-open');
      toggle.textContent = opened ? 'Apps' : 'Widgets';
    });
    phoneHeader.insertBefore(toggle, phoneHeader.lastElementChild);
    layer.prepend(button('Add widget', () => edit()));
  }
  state.subscribe(event => {
    if (event.changed.settings || JSON.stringify(event.state.widgets) !== JSON.stringify(event.prevState.widgets)) render();
  });
  window.addEventListener('resize', render);
  render();
  async function agentSave(id, input) {
    const item = validate(id ? { ...find(id), ...input, id, type: find(id).type } : { ...input, id: 'new' });
    if (id && find(id).text && Object.hasOwn(input, 'text') && find(id).text !== item.text) {
      if (!await showConfirmDialog({ title: 'Replace note?', message: 'This changes your existing note.' })) throw Error('Declined');
    }
    if (item.url && (!id || find(id).url !== item.url)) {
      if (!await showConfirmDialog({ title: 'Load external widget?', message: item.url, confirmLabel: 'Allow page' })) throw Error('Declined');
      allow(item.url);
    }
    const result = id ? await change(id, input) : await add(input);
    return { id: result.id };
  }
  return {
    'widgets.list': () => ({ widgets: list().map(({ text, url, city, ...layout }) => layout) }),
    'widgets.create': input => agentSave(null, input),
    'widgets.configure': ({ id, ...patch }) => agentSave(id, patch),
    'widgets.move': async ({ id, x, y }) => { await change(id, { x, y }); return { id }; },
    'widgets.resize': async ({ id, width, height }) => { await change(id, { width, height }); return { id }; },
    'widgets.refresh': ({ id }) => refresh(id),
    'widgets.remove': async ({ id }) => {
      if (find(id).text && !await showConfirmDialog({ title: 'Remove note?', message: 'This deletes the note text.', danger: true })) throw Error('Declined');
      return remove(id);
    },
  };
}
