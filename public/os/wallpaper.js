import { SETTINGS } from './keys.js';

export const WALLPAPERS = new Map([
  ['grove', 'Grove'],
  ['terracotta', 'Terracotta'],
  ['silk', 'Silk'],
  ['tides', 'Tides'],
  ['aurora', 'Aurora'],
  ['grid', 'Grid'],
]);
export const DEFAULT_WALLPAPER = 'grove';
// Keep image bytes out of state snapshots made on every window move.
export const WALLPAPER_KEY = 'settings:wallpaperImage';

export function resolveWallpaper(value) {
  return WALLPAPERS.has(value) || value === 'custom' ? value : DEFAULT_WALLPAPER;
}

export async function prepareWallpaper(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG or WebP image.');
  }
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose an image up to 20 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 3840 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#27272a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.9);
  } finally {
    bitmap.close();
  }
}

export function createWallpaperController(store, root = document.documentElement) {
  let revision = 0;
  return async function applyWallpaper(value) {
    const request = ++revision;
    let name = resolveWallpaper(value);
    if (name === 'custom') {
      const data = await store?.get(SETTINGS, WALLPAPER_KEY).catch(() => null);
      if (request !== revision) return;
      // Backups can contain arbitrary strings. Only use local JPEG data in CSS.
      if (typeof data === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(data)) {
        root.style.setProperty('--custom-wallpaper', 'url("' + data + '")');
      } else {
        name = DEFAULT_WALLPAPER;
      }
    }
    if (name !== 'custom') root.style.removeProperty('--custom-wallpaper');
    root.dataset.wallpaper = name;
  };
}
