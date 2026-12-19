import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appearanceOptions } from '../public/os/personalization.js';
import { widgetUrl, normalizeWidgets, normalizeCrop, fitWidget, cropTransform, widgetPosition } from '../public/os/widget-model.js';
import { currentWeather } from '../public/os/weather.js';
import { launchPlacement, serializeWindowPlacement, unsnap } from '../public/os/geometry.js';
import { createStore, createMemoryBackend } from '../public/os/storage.js';
import { initState } from '../public/os/state.js';
import { exportBackup, importBackup } from '../public/os/backup.js';
import { authorizeToolCall } from '../public/os/agent-tools.js';

test('website widgets reject executable, local file and credential URLs', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'file:///x', 'https://a:b@example.org/', '/bad']) {
    assert.throws(() => widgetUrl(url));
  }
  const widgets = normalizeWidgets([
    { id: 'a', type: 'web', url: 'https://example.org', refresh: 3 },
    { id: 'b', type: 'app', slug: '../bad' },
    { id: 'c', type: 'web', url: 'javascript:void(0)' },
  ]);
  assert.equal(widgets.length, 1);
  assert.equal(widgets[0].url, 'https://example.org/');
  assert.equal(widgets[0].refresh, 60);
  assert.equal(widgets[0].interactive, false);
});

test('fixed viewport crops clamp to page bounds and preserve proportions', () => {
  const crop = normalizeCrop({ x: -1, y: 5000, width: 400, height: 240 });
  assert.deepEqual(crop, { x: 0, y: 4560, width: 400, height: 240 });
  assert.deepEqual(cropTransform(crop, 200, 140), { scale: 0.5, x: 0, y: -2270 });
  assert.throws(() => normalizeCrop({}));
});

test('widget placement respects work area and avoids occupied space', () => {
  const area = { x: 100, y: 30, width: 900, height: 640 };
  const item = { width: 280, height: 250 };
  const a = { ...item, ...widgetPosition(item, area, []) };
  const b = widgetPosition(item, area, [a]);
  assert.ok(b.x + item.width < a.x || b.y > a.y + a.height);
  assert.deepEqual(fitWidget({ x: 500, y: 500, width: 9999, height: 9999 }, area), area);
});

test('personalization accepts only supported values and apps default to maximized', () => {
  const options = appearanceOptions({ accent: 'url(test)', dock: 'foo', size: -4, font: 'Geist' });
  assert.equal(options.accent, '');
  assert.equal(options.dock, 'bottom');
  assert.equal(options.font, 'Geist');
  assert.equal(options.size, 16);
  assert.equal(options.maximizeApps, true);
  const area = { x: 0, y: 0, width: 1400, height: 900 };
  const saved = { x: 32, y: 72, width: 540, height: 480 };
  const win = launchPlacement(saved, area, { startMaximized: true });
  assert.deepEqual(win.rect, area);
  assert.deepEqual(unsnap(win, area).rect, saved);
  const off = launchPlacement(serializeWindowPlacement(win), area, { startMaximized: false });
  assert.deepEqual(off.rect, saved);
  assert.equal(launchPlacement(null, area).snap, null);
});

test('widgets and personal settings survive storage reload and backup import', async () => {
  const store = createStore(createMemoryBackend());
  const state = await initState(store);
  await state.update({
    widgets: [{ id: 'n1', type: 'note', text: 'Remember this', locked: true }],
    settings: { appearance: { font: 'Serif' } },
  });
  const restored = createStore(createMemoryBackend());
  await importBackup(restored, await exportBackup(store), { confirmed: true });
  assert.deepEqual((await initState(restored)).get(), state.get());
  await state.update({ widgets: [] });
  assert.equal((await initState(store)).get().widgets?.length ?? 0, 0);
});

test('only full control can change widgets or appearance', () => {
  for (const toolName of ['widgets.create','widgets.configure','widgets.remove','widgets.refresh',
    'widgets.resize','widgets.move','settings.set_appearance']) {
    assert.equal(authorizeToolCall({ toolName, accessLevel: 'use_apps' }).ok, false);
    assert.equal(authorizeToolCall({ toolName, accessLevel: 'full' }).ok, true);
  }
  assert.equal(authorizeToolCall({ toolName: 'widgets.list', accessLevel: 'view' }).ok, true);
});

test('weather uses manual city lookup and omits credentials', async () => {
  const calls = [];
  const weather = await currentWeather('New York', undefined, async (url, options) => {
    assert.equal(options.credentials, 'omit');
    calls.push(new URL(url));
    return Response.json(calls.length === 1
      ? { results: [{ name: 'New York', country_code: 'US', latitude: 40, longitude: -74 }] }
      : { current: { temperature_2m: 21, wind_speed_10m: 6 } });
  });
  assert.equal(calls[0].searchParams.get('name'), 'New York');
  assert.equal(calls[1].searchParams.get('longitude'), '-74');
  assert.equal(weather.temperature, '21 °C');
});
