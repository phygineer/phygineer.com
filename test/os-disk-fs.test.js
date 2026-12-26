import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DISK_TRASH_DIR, createDiskFolder, createDiskFs } from '../public/os/disk-fs.js';
import { createFs } from '../public/os/fs.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { FakeDir } from './helpers-disk.js';

const names = (entries) => entries.map((e) => e.name);
function setup(options) {
  const root = new FakeDir('Work', options);
  const base = createFs(createStore(createMemoryBackend()));
  return { root, base, fs: createDiskFs(base, { getRoot: () => root }) };
}

test('disk: studio files go to a named folder on disk, everything else stays in the browser', async () => {
  const { root, base, fs } = setup();
  await fs.writeFile('/apps/image-studio/trip/a.png', new Blob(['pic']));
  await fs.writeFile('/apps/ludo/save.json', '{}');
  await fs.writeFile('/readme.txt', 'hi');
  const trip = await (await root.getDirectoryHandle('Image Studio')).getDirectoryHandle('trip');
  assert.equal(await (await (await trip.getFileHandle('a.png')).getFile()).text(), 'pic');
  assert.equal(await base.stat('/apps/image-studio/trip/a.png'), null);
  assert.ok(await base.stat('/apps/ludo/save.json'));
  assert.deepEqual(names(await fs.list('/apps')).sort(), ['image-studio', 'ludo']);
  assert.equal((await fs.readFile('/apps/image-studio/trip/a.png')).encoding, 'base64');
  assert.equal(await (await fs.readFile('/apps/image-studio/trip/a.png', { as: 'blob' })).content.text(), 'pic');
});

test('disk: paths cannot leave the studio folder', async () => {
  const { root, fs } = setup();
  await root.getFileHandle('private.txt', { create: true });
  await assert.rejects(fs.readFile('/apps/notes/../../private.txt'));
  await assert.rejects(fs.writeFile('/apps/notes', 'x'), { code: 'EISDIR' });
  await assert.rejects(fs.remove('/apps/notes'), { code: 'EINVAL' });
  assert.ok(await root.getFileHandle('private.txt'));
});

test('disk: delete goes to a trash folder and can be undone', async () => {
  const { fs } = setup();
  await fs.writeFile('/apps/notes/a.md', 'one');
  const { id } = await fs.remove('/apps/notes/a.md');
  assert.deepEqual(names(await fs.list('/apps/notes')), []);
  assert.equal((await fs.listTrash())[0].id, id);
  await fs.writeFile('/apps/notes/a.md', 'two');
  await assert.rejects(fs.restoreTrash(id), { code: 'EEXIST' });
  assert.equal((await fs.restoreTrash(id, { onConflict: 'rename' })).path, '/apps/notes/a (restored).md');
  assert.equal((await fs.readFile('/apps/notes/a (restored).md')).content, 'one');
  await fs.remove('/apps/notes/a.md');
  assert.equal((await fs.emptyTrash()).deleted, 1);
  assert.equal((await fs.listTrash()).length, 0);
});

test('disk: a changed trash record cannot point outside the studios', async () => {
  const { root, fs } = setup();
  await fs.writeFile('/apps/notes/a.md', 'one');
  const { id } = await fs.remove('/apps/notes/a.md');
  const box = await (await root.getDirectoryHandle(DISK_TRASH_DIR)).getDirectoryHandle(id);
  const stream = await (await box.getFileHandle('record.json')).createWritable();
  await stream.write(JSON.stringify({ id, originalPath: '/system/x' }));
  await stream.close();
  assert.equal((await fs.listTrash()).length, 0);
  await assert.rejects(fs.restoreTrash(id), { code: 'ENOENT' });
});

test('disk: moving a folder keeps its hidden files, and never overwrites', async () => {
  const { root, fs } = setup();
  await fs.writeFile('/apps/notes/old/a.md', 'one');
  const old = await (await root.getDirectoryHandle('Notes')).getDirectoryHandle('old');
  await old.getFileHandle('.hidden', { create: true });
  await fs.move('/apps/notes/old', '/apps/notes/new');
  assert.equal(await fs.stat('/apps/notes/old'), null);
  assert.ok(await (await (await root.getDirectoryHandle('Notes')).getDirectoryHandle('new')).getFileHandle('.hidden'));
  await fs.writeFile('/apps/notes/b.md', 'two');
  await assert.rejects(fs.move('/apps/notes/b.md', '/apps/notes/new/a.md'), { code: 'EEXIST' });
  await fs.move('/apps/notes/b.md', '/b.md'); // Disk to browser: the original stays in Trash.
  assert.equal((await fs.readFile('/b.md')).content, 'two');
  assert.equal((await fs.listTrash()).length, 1);
});

test('disk: renaming only the case works, and two such files stay apart', async () => {
  const mac = setup({ ignoreCase: true }).fs;
  await mac.writeFile('/apps/notes/photo.md', 'x');
  await mac.rename('/apps/notes/photo.md', 'Photo.md');
  assert.deepEqual(names(await mac.list('/apps/notes')), ['Photo.md']);
  assert.equal((await mac.readFile('/apps/notes/Photo.md')).content, 'x');
  const linux = setup().fs;
  await linux.writeFile('/apps/notes/a.md', '1');
  await linux.writeFile('/apps/notes/A.md', '2');
  await assert.rejects(linux.rename('/apps/notes/a.md', 'A.md'), { code: 'EEXIST' });
  assert.equal((await linux.readFile('/apps/notes/a.md')).content, '1');
});

test('disk: a reviewed move or delete takes only the revision that was reviewed', async () => {
  const { fs } = setup();
  const { rev } = await fs.writeFile('/apps/notes/a.md', 'one');
  const newer = await fs.writeFile('/apps/notes/a.md', 'two!');
  await assert.rejects(fs.move('/apps/notes/a.md', '/apps/notes/b.md', { expectedRev: rev }), { code: 'ECONFLICT' });
  await assert.rejects(fs.remove('/apps/notes/a.md', { expectedRev: rev }), { code: 'ECONFLICT' });
  assert.equal((await fs.readFile('/apps/notes/a.md')).content, 'two!');
  assert.deepEqual([await fs.stat('/apps/notes/b.md'), await fs.listTrash()], [null, []]);
  const moved = await fs.move('/apps/notes/a.md', '/apps/notes/b.md', { expectedRev: newer.rev });
  await fs.remove('/apps/notes/b.md', { expectedRev: moved.rev });
  assert.equal((await fs.listTrash()).length, 1);
});

test('disk: a file another program saves during a reviewed move or delete stays where it is', async () => {
  for (const act of ['/apps/notes/b.md', '/b.md', null]) {
    const { root, fs } = setup();
    const { rev } = await fs.writeFile('/apps/notes/a.md', 'one');
    const handle = await (await root.getDirectoryHandle('Notes')).getFileHandle('a.md');
    const getFile = handle.getFile.bind(handle);
    let reads = 0;
    handle.getFile = async () => {
      const file = await getFile();
      // The first reads check the revision; then the copy is taken, and the other program saves.
      if (++reads === 3) { handle.blob = new Blob(['their edit']); handle.at += 1; }
      return file;
    };
    await assert.rejects(act ? fs.move('/apps/notes/a.md', act, { expectedRev: rev }) : fs.remove('/apps/notes/a.md', { expectedRev: rev }), { code: 'ECONFLICT' });
    assert.equal((await fs.readFile('/apps/notes/a.md')).content, 'their edit');
    if (act) assert.equal(await fs.stat(act), null);
    else assert.deepEqual(await fs.listTrash(), []);
  }
});

test('disk: changes to the same file wait for each other', async () => {
  const { fs } = setup();
  const { rev } = await fs.writeFile('/apps/notes/a.md', 'one');
  const [write, move] = await Promise.allSettled([
    fs.writeFile('/apps/notes/a.md', 'edited', { expectedRev: rev }),
    fs.move('/apps/notes/a.md', '/apps/notes/b.md', { expectedRev: rev }),
  ]);
  assert.deepEqual([write.status, move.reason?.code], ['fulfilled', 'ECONFLICT']);
  assert.equal((await fs.readFile('/apps/notes/a.md')).content, 'edited');
});

test('disk: a full disk leaves no empty file', async () => {
  const { fs } = setup();
  await assert.rejects(fs.writeFile('/apps/notes/a.md', 'FULL'), { code: 'ENOSPC' });
  assert.equal(await fs.stat('/apps/notes/a.md'), null);
});

test('disk: search covers disk folders', async () => {
  const { fs } = setup();
  await fs.writeFile('/apps/notes/deep/plan.md', 'buy milk');
  assert.deepEqual(names(await fs.search('plan')), ['plan.md']);
  assert.deepEqual(names(await fs.search('milk', { includeContent: true })), ['plan.md']);
});

test('folder: connect copies browser files in, keeps both, then locks and reconnects', async () => {
  const store = createStore(createMemoryBackend());
  const base = createFs(store);
  await base.writeFile('/apps/notes/a.md', 'browser');
  await base.writeFile('/apps/notes/b.md', 'browser');
  const root = new FakeDir('Work');
  const notes = await root.getDirectoryHandle('Notes', { create: true });
  const s = await (await notes.getFileHandle('b.md', { create: true })).createWritable();
  await s.write('disk'); await s.close();
  // The memory store copies values, which real handles survive and the fakes do not.
  let saved = null;
  const handles = { get: async () => saved, set: async (_s, _k, v) => { saved = v; }, delete: async () => { saved = null; } };
  const win = { showDirectoryPicker: async () => root };
  const seen = [];
  const make = () => createDiskFolder({ store: handles, base, win, onChange: (x) => seen.push(x.state) });
  const disk = make();
  assert.equal((await disk.load()).state, 'off');
  assert.equal((await disk.connect()).copied, 1);
  assert.equal((await disk.fs.readFile('/apps/notes/b.md')).content, 'disk');
  assert.equal((await base.readFile('/apps/notes/a.md')).content, 'browser');

  root.permission = 'prompt';
  const again = make();
  assert.equal((await again.load()).state, 'locked');
  await assert.rejects(again.fs.list('/apps/notes'), { code: 'ELOCKED' });
  await assert.rejects(again.fs.writeFile('/apps/notes/c.md', 'x'), { code: 'ELOCKED' });
  root.answer = 'denied';
  assert.equal((await again.connect()).state, 'locked');
  root.answer = 'granted';
  assert.equal((await again.connect()).state, 'on');
  assert.equal((await again.disconnect()).state, 'off');
  assert.ok(await notes.getFileHandle('a.md'));
  assert.ok(seen.includes('locked'));
});

test('folder: unsupported browsers keep using browser storage', async () => {
  const base = createFs(createStore(createMemoryBackend()));
  const disk = createDiskFolder({ store: null, base, win: {} });
  assert.equal((await disk.load()).state, 'unsupported');
  await disk.fs.writeFile('/apps/notes/a.md', 'x');
  assert.ok(await base.stat('/apps/notes/a.md'));
  await assert.rejects(disk.connect(), { code: 'ENOTSUP' });
});
