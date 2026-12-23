/*
 * Watermarks for pictures and video, and the presets every studio shares.
 *
 *   Watermark.draw(ctx, width, height, mark)      mark: { text, logo, place, size, opacity, angle, color }
 *   Studio.useWatermark({ mount, get, set })      the controls; set(mark | null, tag) stores a change
 *   Studio.watermarkPresets({ mount, get, apply }) only the saved presets
 */
(function () {
  'use strict';
  const PLACES = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right', 'tile'];
  const DEFAULTS = { text: '', logo: null, place: 'bottom-right', size: 25, opacity: 0.6, angle: 0, color: '#ffffff' };
  const FONT = 'Inter, "Helvetica Neue", Arial, sans-serif';
  const logos = new Map(); // id -> { bitmap, url }
  let seq = 0;

  const clamp = (v, a, b, or) => (Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : or);
  function normal(m = {}) {
    return {
      text: String(m.text ?? '').slice(0, 100), logo: m.logo ?? null, place: PLACES.includes(m.place) ? m.place : DEFAULTS.place,
      size: clamp(m.size, 3, 100, DEFAULTS.size), opacity: clamp(m.opacity, 0.02, 1, DEFAULTS.opacity), angle: clamp(m.angle, -180, 180, 0),
      color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : DEFAULTS.color,
    };
  }
  /** Where marks of size w × h go (their centres) on a picture of size W × H. */
  function centres(W, H, w, h, place, angle) {
    const a = (angle * Math.PI) / 180, bw = Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)), bh = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
    if (place === 'tile') {
      const dx = bw * 1.35, dy = Math.max(bh * 1.8, W * 0.06), out = [];
      for (let y = dy / 2, r = 0; y < H + bh / 2; y += dy, r++) for (let x = r % 2 ? 0 : dx / 2; x < W + bw / 2; x += dx) if (out.push([x, y]) > 2000) return out;
      return out;
    }
    const gap = Math.min(W, H) * 0.035, i = PLACES.indexOf(place), at = (k, room, own) => (k === 0 ? gap + own / 2 : k === 1 ? room / 2 : room - gap - own / 2);
    return [[at(i % 3, W, bw), at(Math.floor(i / 3), H, bh)]];
  }
  function draw(ctx, W, H, m) {
    const logo = m?.logo && logos.get(m.logo)?.bitmap;
    if (!m || (!logo && !m.text.trim())) return;
    ctx.save();
    ctx.globalAlpha = m.opacity;
    const w = (W * m.size) / 100;
    let hgt, px;
    if (logo) hgt = (w * logo.height) / logo.width;
    else {
      ctx.font = `700 100px ${FONT}`;
      px = (100 * w) / Math.max(1, ctx.measureText(m.text).width);
      hgt = px * 1.1;
      ctx.font = `700 ${px}px ${FONT}`;
      Object.assign(ctx, { textAlign: 'center', textBaseline: 'middle', fillStyle: m.color, shadowColor: parseInt(m.color.slice(1, 3), 16) + parseInt(m.color.slice(3, 5), 16) + parseInt(m.color.slice(5), 16) > 380 ? '#0009' : '#fff9', shadowBlur: px * 0.12 });
    }
    for (const [x, y] of centres(W, H, w, hgt, m.place, m.angle)) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((m.angle * Math.PI) / 180);
      logo ? ctx.drawImage(logo, -w / 2, -hgt / 2, w, hgt) : ctx.fillText(m.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }
  globalThis.Watermark = { PLACES, DEFAULTS, normal, centres, draw, logos, addLogo };
  /** Logos are kept small so presets stay light. */
  async function addLogo(blob) {
    let bitmap = await createImageBitmap(blob).catch(() => { throw new Error('That picture cannot be read'); });
    const k = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bitmap.width * k)); c.height = Math.max(1, Math.round(bitmap.height * k));
    c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
    bitmap = c;
    const url = c.toDataURL('image/png'), known = [...logos].find(([, l]) => l.url === url);
    if (known) return known[0];
    const id = `logo${Date.now().toString(36)}${++seq}`;
    logos.set(id, { bitmap, url });
    return id;
  }

  if (!globalThis.window?.Studio) return; // In tests.
  const { h, icon, toast, task, pick, host } = window.Studio;
  const bytesUrl = (url) => new Blob([window.Studio.b64ToBytes(url.split(',')[1])], { type: 'image/png' });

  const brand = {
    async get() { const d = await host.brand().catch(() => null); return Array.isArray(d?.presets) ? d.presets : []; },
    set: (presets) => host.brand({ presets }),
  };
  function watermarkPresets({ mount, get, apply }) {
    const list = h('select', { class: 'input', 'aria-label': 'Saved watermarks' }), box = h('div', { class: 'wm-presets' }, list,
      h('button', { class: 'btn icon', title: 'Save this watermark for every studio', onclick: () => save() }, icon('save')),
      h('button', { class: 'btn icon', title: 'Delete the chosen one', onclick: () => remove() }, icon('trash')));
    let presets = [];
    const refresh = async (chosen = '') => {
      const next = await brand.get();
      // Rebuilding an open list would lose the choice being made, so only when something changed.
      if (list.options.length && JSON.stringify(next) === JSON.stringify(presets)) { if (list.value !== chosen) list.value = chosen; return; }
      presets = next;
      list.replaceChildren(h('option', { value: '' }, presets.length ? 'Saved watermarks' : 'No saved watermarks yet'), ...presets.map((p) => h('option', { value: p.name }, p.name)));
      list.value = chosen;
    };
    list.addEventListener('pointerenter', () => refresh(list.value)); // Another studio may have saved one.
    list.addEventListener('focus', () => refresh(list.value));
    list.addEventListener('change', () => task('Could not use it', async () => {
      const p = presets.find((x) => x.name === list.value);
      if (p) apply(normal({ ...p, logo: p.logo ? await addLogo(bytesUrl(p.logo)) : null }));
    }));
    const save = () => task('Could not save the watermark', async () => {
      const m = get();
      if (!m || (!m.text && !m.logo)) return toast('Add a text or a logo first');
      const name = (m.text || 'Logo').slice(0, 40), taken = await brand.get();
      let label = name;
      for (let n = 2; taken.some((p) => p.name === label); n++) label = `${name} ${n}`;
      await brand.set([...taken, { ...normal(m), name: label, logo: m.logo ? logos.get(m.logo)?.url || null : null }].slice(-30));
      await refresh(label);
      toast(`Saved “${label}” for every studio`);
    });
    const remove = () => task('Could not delete it', async () => {
      if (!list.value) return toast('Choose a saved watermark first');
      await brand.set((await brand.get()).filter((p) => p.name !== list.value));
      await refresh();
    });
    mount.append(box);
    refresh();
  }

  function useWatermark({ mount, get, set }) {
    const now = () => get() || { ...DEFAULTS };
    const change = (patch, tag) => { const m = normal({ ...now(), ...patch }); set(m.text || m.logo ? m : null, tag); sync(); };
    const text = h('input', { class: 'input', maxlength: 100, placeholder: '© Your name', 'aria-label': 'Watermark text', oninput: () => change({ text: text.value, logo: null }, 'text') });
    const logo = h('button', { class: 'btn', onclick: async () => {
      if (get()?.logo) return change({ logo: null });
      const [f] = await pick({ accept: 'image/*' });
      if (f) await task('Could not use the logo', async () => change({ logo: await addLogo(f), text: '' }));
    } });
    const slide = (label, key, min, max, step, unit, k = 1) => {
      const out = h('output'), input = h('input', { type: 'range', min, max, step, 'aria-label': label, oninput: () => change({ [key]: input.value / k }, key) });
      return { el: h('div', { class: 'field' }, h('label', {}, label, out), input), sync(m) { const v = Math.round(m[key] * k); if (+input.value !== v) { input.value = v; input.dispatchEvent(new Event('change')); } out.textContent = `${v}${unit}`; } };
    };
    const slides = [slide('Size', 'size', 3, 100, 1, '%'), slide('Strength', 'opacity', 2, 100, 1, '%', 100), slide('Angle', 'angle', -90, 90, 5, '°')];
    const spots = h('div', { class: 'wm-places', role: 'group', 'aria-label': 'Position' }, ...PLACES.slice(0, 9).map((p) => h('button', { 'data-p': p, title: p.replace('-', ' '), 'aria-label': p.replace('-', ' '), onclick: () => change({ place: p }) })));
    const tile = h('button', { class: 'btn sm', 'data-p': 'tile', onclick: () => change({ place: now().place === 'tile' ? 'bottom-right' : 'tile' }) }, 'Repeat all over');
    const color = h('input', { type: 'color', title: 'Text colour', 'aria-label': 'Text colour', oninput: () => change({ color: color.value }, 'color') });
    const more = h('div', { class: 'wm-more' }, h('div', { class: 'wm-row' }, spots, h('div', { class: 'wm-side' }, tile, h('label', { class: 'check' }, color, 'Colour'))), ...slides.map((s) => s.el));
    mount.append(h('div', { class: 'wm-row' }, text, logo), more);
    watermarkPresets({ mount, get, apply: (m) => { set(m); sync(); } });
    function sync() {
      const m = now(), on = Boolean(get());
      if (document.activeElement !== text) text.value = m.text;
      logo.replaceChildren(icon(m.logo ? 'x' : 'image'), 'Logo');
      more.hidden = !on;
      color.value = m.color;
      for (const b of [...spots.children, tile]) b.setAttribute('aria-pressed', String(b.dataset.p === m.place));
      for (const s of slides) s.sync(m);
    }
    sync();
    return { sync };
  }
  /** A mark from an agent's plain input: { text | path, place, size, opacity, angle, color } or { remove: true }. */
  async function markFrom(input) {
    if (input.remove) return null;
    if (input.place && !PLACES.includes(input.place)) throw new Error(`place must be one of: ${PLACES.join(', ')}`);
    const m = normal({ ...input, logo: input.path ? await addLogo(await window.Studio.fileArg(input.path)) : null });
    if (!m.text && !m.logo) throw new Error('Give a text or the path of a logo');
    return m;
  }
  Object.assign(window.Studio, { useWatermark, watermarkPresets, brand, markFrom });
})();
