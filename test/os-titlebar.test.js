import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitlebar } from '../public/os/titlebar.js';
import { createAppMessageHandler } from '../public/os/app-frame.js';
import { createFs, watchFs } from '../public/os/fs.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';

test('titlebar: keeps known fields and drops everything else', () => {
  const out = normalizeTitlebar({
    name: { value: 'photo\n\u202e.png', label: 'File name', onclick: 'x' },
    unsaved: true,
    items: [
      { type: 'button', id: 'save', label: 'Save', text: 'Save', tone: 'primary', html: '<img>' },
      { type: 'button', id: '', label: 'No id' },
      { type: 'script', id: 'x' },
      { type: 'menu', id: 'm', label: 'More', items: [{ type: 'sep' }, { id: 'a', label: 'A' }, null] },
      { type: 'select', id: 's', label: 'Task', value: 'b', options: [{ value: 'a', text: 'A' }, { value: 'b', text: 'B' }] },
      'nope',
    ],
  });
  assert.deepEqual(out.name, { value: 'photo .png', label: 'File name' });
  assert.equal(out.unsaved, true);
  assert.deepEqual(out.items.map((i) => i.type), ['button', 'menu', 'select']);
  assert.equal('html' in out.items[0], false);
  assert.deepEqual(out.items[1].items.map((i) => i.type), ['sep', 'button']);
});

test('titlebar: icons accept only plain shape numbers, never markup or urls', () => {
  const [item] = normalizeTitlebar({
    items: [{
      id: 'a', label: 'A', icon: [
        { t: 'path', d: 'M4 7h16', onload: 'alert(1)' },
        { t: 'path', d: 'M0 0"/><script>' },
        { t: 'image', href: 'https://example.com' },
        { t: '__proto__', d: 'M0 0' },
        { t: 'circle', cx: '5', cy: '5', r: 'url(#x)' },
      ],
    }],
  }).items;
  assert.deepEqual(item.icon, [
    { tag: 'path', attrs: { d: 'M4 7h16' }, solid: false },
    { tag: 'circle', attrs: { cx: '5', cy: '5' }, solid: false },
  ]);
});

test('titlebar: limits how much an app can put there, and survives junk', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ id: `b${i}`, label: 'x'.repeat(5000) }));
  const out = normalizeTitlebar({ items: many });
  assert.equal(out.items.length, 48);
  assert.ok(out.items[0].label.length <= 160);
  for (const junk of [null, undefined, 5, 'x', [], { items: 'x', name: 3 }]) {
    assert.deepEqual(normalizeTitlebar(junk), { name: null, unsaved: false, items: [] });
  }
});

function bridge(slug = 'image-studio') {
  const sent = [];
  const frame = { postMessage: (data) => sent.push(data) };
  const fs = createFs(createStore(createMemoryBackend()));
  const handler = createAppMessageHandler({ slug, fs, getFrameWindow: () => frame });
  let id = 0;
  const ask = async (type, payload) => {
    await handler({ source: frame, data: { phy: type, id: ++id, ...payload } });
    return sent.at(-1);
  };
  return { fs, ask };
}

test('bridge: an app can move, make folders and undo a delete in its own folder', async () => {
  const { fs, ask } = bridge();
  await fs.writeFile('/apps/image-studio/a.png', 'one');
  assert.equal((await ask('fs.mkdir', { path: 'trip' })).ok, true);
  assert.equal((await ask('fs.move', { path: 'a.png', to: 'trip/b.png' })).data.path, '/apps/image-studio/trip/b.png');
  const removed = await ask('fs.delete', { path: 'trip/b.png' });
  assert.equal(await fs.stat('/apps/image-studio/trip/b.png'), null);
  assert.equal((await ask('fs.restore', { trashId: removed.data.id })).ok, true);
  assert.equal((await fs.readFile('/apps/image-studio/trip/b.png')).content, 'one');
});

test('bridge: move and undo never reach outside the app folder', async () => {
  const { fs, ask } = bridge();
  await fs.writeFile('/apps/notes/secret.md', 'mine');
  await fs.writeFile('/apps/image-studio/a.png', 'one');
  for (const [path, to] of [['/apps/notes/secret.md', 'x.md'], ['a.png', '/apps/notes/a.png'], ['a.png', '../notes/a.png']]) {
    assert.equal((await ask('fs.move', { path, to })).ok, false, `${path} -> ${to}`);
  }
  const { id } = await fs.remove('/apps/notes/secret.md');
  const reply = await ask('fs.restore', { trashId: id });
  assert.equal(reply.error.code, 'EACCES');
  assert.equal((await fs.listTrash()).length, 1);
});

test('fs: files can be written from and read as a Blob', async () => {
  const fs = createFs(createStore(createMemoryBackend()), { maxFileSize: 8 });
  await fs.writeFile('/a.bin', new Blob([new Uint8Array([0, 255, 7])]), { mime: 'image/png' });
  const { content, encoding } = await fs.readFile('/a.bin', { as: 'blob' });
  assert.equal(encoding, 'blob');
  assert.equal(content.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await content.arrayBuffer())], [0, 255, 7]);
  await assert.rejects(fs.writeFile('/b.bin', new Blob(['123456789'])), { code: 'EFBIG' });
});

test('fs: watchFs reports a burst of changes once, and never reads', async () => {
  let calls = 0;
  const fs = watchFs(createFs(createStore(createMemoryBackend())), () => { calls += 1; }, { delay: 5 });
  await fs.writeFile('/a.txt', 'a');
  await fs.writeFile('/b.txt', 'b');
  await fs.remove('/a.txt');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls, 1);
  await fs.list('/');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls, 1);
});

test('bridge: saved watermarks are shared by the studios only', async () => {
  const image = bridge('image-studio');
  assert.equal((await image.ask('brand', {})).data, null);
  assert.equal((await image.ask('brand', { value: { presets: [{ name: 'Mine' }] } })).ok, true);
  assert.equal((await image.ask('brand', {})).data.presets[0].name, 'Mine');
  assert.equal((await image.ask('brand', { value: 'x'.repeat(9_000_000) })).ok, false);
  for (const slug of ['notes', 'my-app']) assert.equal((await bridge(slug).ask('brand', {})).ok, false);
});
