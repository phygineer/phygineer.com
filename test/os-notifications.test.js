import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportBackup } from '../public/os/backup.js';
import { createAppMessageHandler } from '../public/os/app-frame.js';
import { DESKTOP } from '../public/os/keys.js';
import { NOTIFICATIONS_KEY, NOTIFICATIONS_MAX, alertPlan, cleanNotice, createNotifications } from '../public/os/notifications.js';
import { formatAgo } from '../public/os/notification-center.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';

test('notifications: are kept, read, removed and limited, and stay out of backups', async () => {
  const store = createStore(createMemoryBackend());
  let time = 0;
  const first = createNotifications({ store, now: () => (time += 60_001) });
  for (let i = 0; i <= NOTIFICATIONS_MAX; i++) first.add({ title: `n${i}` });
  assert.equal(first.list().length, NOTIFICATIONS_MAX);
  assert.equal(first.list()[0].title, `n${NOTIFICATIONS_MAX}`);
  first.readAll();
  first.add({ title: 'new' });
  assert.equal(first.unread(), 1);
  await new Promise((r) => setTimeout(r, 0));

  const again = createNotifications({ store });
  await again.load();
  assert.equal(again.list()[0].title, 'new');
  assert.equal(again.unread(), 1);
  assert.ok(await store.get(DESKTOP, NOTIFICATIONS_KEY));
  assert.ok(!JSON.stringify(await exportBackup(store)).includes(NOTIFICATIONS_KEY));
  again.remove(again.list()[0].id);
  assert.equal(again.unread(), 0);
  again.clear();
  assert.deepEqual(again.list(), []);
});

test('notifications: one app cannot flood the list', () => {
  let time = 1000;
  const notices = createNotifications({ now: () => time });
  const sent = Array.from({ length: 15 }, () => notices.add({ app: 'my-app', title: 'hi' }));
  assert.equal(sent.filter(Boolean).length, 10);
  assert.ok(notices.add({ app: 'notes', title: 'other apps still can' }));
  time += 60_001;
  assert.ok(notices.add({ app: 'my-app', title: 'later' }));
});

test('notifications: jobs report how long they ran and whether the app already said something', () => {
  let time = 0;
  const notices = createNotifications({ now: () => time });
  assert.equal(notices.job('notes', null), null);
  notices.job('video-studio', true);
  time = 5000;
  notices.job('video-studio', 7);
  assert.deepEqual(notices.jobs(), [{ app: 'video-studio', value: 1, since: 0 }]);
  assert.deepEqual(notices.job('video-studio', null), { app: 'video-studio', ms: 5000, told: false });
  notices.job('video-studio', 0.5);
  notices.add({ app: 'video-studio', title: 'Saved clip.mp4' });
  assert.equal(notices.job('video-studio', null).told, true);
});

test('notifications: where a notice shows', () => {
  assert.deepEqual(alertPlan({ seen: true, outside: true }), { toast: false, outside: false });
  assert.deepEqual(alertPlan({ hidden: true, outside: true }), { toast: true, outside: true });
  assert.deepEqual(alertPlan({ hidden: true }), { toast: true, outside: false });
  assert.deepEqual(alertPlan({ hidden: true, outside: true, quiet: true }), { toast: false, outside: false });
  assert.equal(formatAgo(0, 30_000), 'Just now');
  assert.equal(formatAgo(0, 3 * 3600_000), '3 h ago');
});

test('app frame: notices are cleaned, paths stay in the app folder, and only the app in front sends shortcuts', async () => {
  assert.equal(cleanNotice({ title: ' \n ' }), null);
  assert.equal(cleanNotice({ title: 'a\u202Eb\nc', kind: 'agent' }).title, 'a b c');
  assert.equal(cleanNotice({ title: 'x', kind: 'agent' }).kind, 'info', 'an app cannot pass as an agent');
  const frame = { postMessage() {} };
  const got = [];
  let paused = false;
  const handle = createAppMessageHandler({
    slug: 'notes', getFrameWindow: () => frame, isPaused: () => paused,
    onNotice: (n) => got.push(n.path), onShortcut: (id) => got.push(id), onJob: (v) => got.push(v),
  });
  const send = (data) => handle({ source: frame, data });
  await send({ phy: 'notify', title: 'x', path: '/apps/notes/a.md' });
  await send({ phy: 'notify', title: 'x', path: '/apps/pdf-studio/secret.pdf' });
  await send({ phy: 'job', value: 0.5 });
  await send({ phy: 'shortcut', id: 'search' });
  await send({ phy: 'shortcut', id: 'nonsense' });
  paused = true;
  await send({ phy: 'shortcut', id: 'close' });
  assert.equal(await handle({ source: {}, data: { phy: 'shortcut', id: 'close' } }), false);
  assert.deepEqual(got, ['/apps/notes/a.md', '', 0.5, 'search']);
});
