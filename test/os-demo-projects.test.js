import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFs } from '../public/os/fs.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createWorkspaces } from '../public/os/workspaces.js';
import {
  DEMO_ID_RESEARCH,
  resetDemoProjects,
  seedSampleResearch,
} from '../public/os/demo-projects.js';

function harness() {
  const store = createStore(createMemoryBackend());
  const fs = createFs(store);
  return { store, fs };
}

test('sample research project seeds synthetic files', async () => {
  const { store, fs } = harness();
  const workspaces = await createWorkspaces({ store, broadcast: null });
  const project = await seedSampleResearch(fs, workspaces);
  assert.equal(project.id, DEMO_ID_RESEARCH);
  assert.equal(project.demo, true);
  const brief = await fs.stat('/Projects/Research/brief.md');
  const pdf = await fs.stat('/Projects/Research/sources/sample.pdf');
  assert.ok(brief);
  assert.ok(pdf);
});

test('reset demo data leaves user projects in place', async () => {
  const { store, fs } = harness();
  const workspaces = await createWorkspaces({ store, broadcast: null });
  await fs.mkdir('/Mine', { recursive: true });
  await fs.writeFile('/Mine/keep.md', 'user');
  const user = await workspaces.create({ name: 'Mine', roots: ['/Mine'], demo: false });
  await seedSampleResearch(fs, workspaces);
  await resetDemoProjects(fs, workspaces);
  assert.equal(workspaces.get(user.id).name, 'Mine');
  assert.ok(await fs.stat('/Mine/keep.md'));
  assert.ok(workspaces.get(DEMO_ID_RESEARCH));
});
