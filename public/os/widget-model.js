import { isValidSlug } from './keys.js';

export const widgetTypes = ['clock', 'calendar', 'note', 'calculator', 'weather', 'storage', 'app', 'web'];
export const MAX_WIDGETS = 24;
export const WEB_VIEW = { width: 1280, height: 4800 };

function number(n, fallback, min, max) {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

export function widgetUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048) {
    throw new Error('Use an HTTPS address without embedded credentials.');
  }
  return url.href;
}

export function normalizeCrop(raw) {
  if (!raw) return null;
  const width = number(raw.width, 0, 48, WEB_VIEW.width);
  const height = number(raw.height, 0, 36, WEB_VIEW.height);
  if (!width || !height) throw new Error('Select a region first.');
  return {
    x: number(raw.x, 0, 0, WEB_VIEW.width - width),
    y: number(raw.y, 0, 0, WEB_VIEW.height - height),
    width, height,
  };
}

export function normalizeWidget(raw) {
  if (!widgetTypes.includes(raw?.type) || typeof raw.id !== 'string' || !/^[\w-]{1,80}$/.test(raw.id)) {
    throw new Error('Invalid widget type or ID.');
  }
  const wide = raw.type === 'web' || raw.type === 'app';
  const w = {
    id: raw.id, type: raw.type,
    title: typeof raw.title === 'string' ? raw.title.trim().slice(0, 60) : '',
    x: number(raw.x, 20, 0, 20000), y: number(raw.y, 20, 0, 20000),
    width: number(raw.width, wide ? 420 : 280, 200, 2000),
    height: number(raw.height, wide ? 300 : raw.type === 'clock' ? 164 : 280, 120, 1400),
    locked: raw.locked === true,
    radius: number(raw.radius, 16, 0, 40),
  };
  if (raw.type === 'note') w.text = typeof raw.text === 'string' ? raw.text.slice(0, 8000) : '';
  if (raw.type === 'weather') {
    if (typeof raw.city !== 'string' || !raw.city.trim()) throw Error('Enter a city.');
    w.city = raw.city.trim().slice(0, 100);
  }
  if (wide) w.interactive = raw.interactive === true;
  if (raw.type === 'app') {
    if (!isValidSlug(raw.slug)) throw Error('Choose an app.');
    w.slug = raw.slug;
  }
  if (raw.type === 'web') {
    w.url = widgetUrl(raw.url);
    w.crop = normalizeCrop(raw.crop);
    w.refresh = raw.refresh ? number(raw.refresh, 0, 60, 86400) : 0;
  }
  return w;
}

export function normalizeWidgets(input) {
  const items = new Map();
  if (Array.isArray(input)) {
    for (const value of input.slice(0, MAX_WIDGETS)) {
      try {
        const item = normalizeWidget(value);
        items.set(item.id, item);
      } catch { /* Skip malformed entries in imported desktops. */ }
    }
  }
  return [...items.values()];
}

export function fitWidget(widget, area) {
  const width = Math.min(area.width, widget.width);
  const height = Math.min(area.height, widget.height);
  return {
    width, height,
    x: Math.max(area.x, Math.min(widget.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(widget.y, area.y + area.height - height)),
  };
}

export function cropTransform(crop, width, height) {
  const scale = Math.min(width / crop.width, height / crop.height);
  return { scale, x: (width - crop.width * scale) / 2 - crop.x * scale,
    y: (height - crop.height * scale) / 2 - crop.y * scale };
}

// Prefer the right edge, leaving the left edge for app icons. Try each
// neighboring edge before cascading when there is no free rectangle.
export function widgetPosition(item, area, occupied) {
  const right = area.x + area.width - item.width - 16;
  const top = area.y + 16;
  const xs = [right, ...occupied.map(b => b.x - item.width - 12)].sort((a, b) => b - a);
  const ys = [top, ...occupied.map(b => b.y + b.height + 12)].sort((a, b) => a - b);
  for (const y of ys) {
    if (y + item.height > area.y + area.height) continue;
    for (const x of xs) {
      if (x < area.x || x > right) continue;
      if (!occupied.some(b => x < b.x + b.width + 8 && x + item.width + 8 > b.x &&
          y < b.y + b.height + 8 && y + item.height + 8 > b.y)) return { x, y };
    }
  }
  const shift = (occupied.length % 7) * 28;
  return { x: Math.max(area.x, right - shift), y: top + shift };
}
