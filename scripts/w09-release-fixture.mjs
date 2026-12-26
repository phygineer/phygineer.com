/*
 * Made test/fixtures/w09/release-28ca6bc.*, from synthetic data only.
 * It must run against the modules of that release, not the current ones:
 *   git worktree add ../rel 28ca6bc
 *   node scripts/w09-release-fixture.mjs ../rel
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const release = path.resolve(process.argv[2]);
const load = (name) => import(pathToFileURL(path.join(release, 'public/os', name)));
const { createMemoryBackend, createStore } = await load('storage.js');
const { createFs } = await load('fs.js');
const { createMemoryBlobStore } = await load('opfs-blobs.js');
const { createWorkspaces } = await load('workspaces.js');
const { initState } = await load('state.js');
const { exportBackup, exportBackupStream, collectBackupStream, serializeBackup } = await load('backup.js');

let clock = Date.UTC(2026, 11, 20);
let n = 0;
const now = () => (clock += 1000);
const makeId = () => `rel-${++n}`;
const store = createStore(createMemoryBackend());
const blobs = createMemoryBlobStore({ makeId: () => `blob-${++n}` });
const state = await initState(store);
await state.update((draft) => {
  draft.subscribed = ['notes', 'pdf-studio'];
  draft.pinned = ['notes'];
  draft.settings.theme = 'dark';
});
await store.appSet('notes', 'draft', 'An unsent synthetic draft');
const fs = createFs(store, { now, makeId, blobs });
await fs.writeFile('/Research/brief.md', '# Synthetic brief\n\nMade by release 28ca6bc.\n');
await fs.writeFile('/Research/data/sales.csv', 'Region,Amount\n North ,10\nSouth,20\n');
const media = Uint8Array.from({ length: 20_000 }, (_, i) => (i * 31 + (i >> 8)) & 255);
await fs.writeFile('/Research/media/clip.bin', media, { mime: 'application/octet-stream', blob: true });
await fs.writeFile('/Research/old.txt', 'Deleted in the release');
await fs.remove('/Research/old.txt');
// A file as even older releases saved it: no revision.
await store.set('files', 'fs:/legacy.txt', {
  path: '/legacy.txt', name: 'legacy.txt', parent: '/', type: 'file', mime: 'text/plain', size: 6,
  encoding: 'utf8', content: 'legacy', createdAt: 1, updatedAt: 1,
});
const workspaces = await createWorkspaces({ store, makeId: () => `ws_release_${++n}`, broadcast: null });
const project = await workspaces.create({ name: 'Release research', roots: ['/Research'] });
await workspaces.update(project.id, {
  recent: [{ path: '/Research/brief.md', appId: 'notes' }],
  layout: { desktop: 1, windows: [{ id: 'notes', appId: 'notes', path: '/Research/brief.md', x: 40, y: 40, width: 700, height: 500, focused: true }] },
});
await store.set('kv', `workbench:state:${project.id}`, {
  workspaceId: project.id, proposals: {},
  runs: [{ id: 'run_1', workspaceId: project.id, task: 'Summarize', status: 'done', createdAt: '2026-12-20T00:00:00.000Z' }],
});

const out = (name) => new URL(`../test/fixtures/w09/${name}`, import.meta.url);
const packed = await collectBackupStream(exportBackupStream(store, { blobs, now }));
await writeFile(out('release-28ca6bc.phybackup'), packed);
await writeFile(out('release-28ca6bc.json'), serializeBackup(await exportBackup(store, { blobs, now })));
const rows = [];
for (const name of ['kv', 'files', 'settings', 'desktop']) {
  for (const key of await store.keys(name)) rows.push({ store: name, key, value: await store.get(name, key) });
}
const payloads = {};
for (const id of await blobs.listCommitted()) payloads[id] = Buffer.from(await blobs.read(id)).toString('base64');
await writeFile(out('release-28ca6bc.profile.json'), JSON.stringify({ rows, blobs: payloads }));
