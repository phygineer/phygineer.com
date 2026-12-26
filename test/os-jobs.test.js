import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createFs } from '../public/os/fs.js';
import { createJobs } from '../public/os/jobs.js';
import { createMemoryBlobStore } from '../public/os/opfs-blobs.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { cleanRows, findInputs, findWorkflow, formatCsv, parseCsv, readPdfPages, registerWorkflows, startWorkflow, writeOnce } from '../public/os/workflows.js';
import { createProposalStore } from './fixtures/w09/proposal-store.js';
import { createBus, createFillableStore, createLockManager, until } from './helpers-w09.js';

const memory = () => createStore(createMemoryBackend());
const gate = () => { let open; const wait = new Promise((resolve) => { open = resolve; }); return { wait, open }; };
/** Several tabs over one store. `tab.die()` closes it without any clean-up, like a crash. */
function browser(store = memory(), { useLocks = true, leaseMs = 60 } = {}) {
  const manager = createLockManager();
  const bus = createBus();
  const open = [];
  let n = 0;
  return {
    store,
    tab(options = {}) {
      const tabId = `tab-${++n}`;
      const channel = bus();
      const jobs = createJobs({ store, tabId, channel, locks: useLocks ? manager.forTab(tabId) : null, leaseMs, events: null, ...options });
      const tab = Object.assign(jobs, { die() { jobs.close(); manager.kill(tabId); } });
      open.push(tab);
      return tab;
    },
    close() { for (const tab of open) tab.close(); },
  };
}
const stateOf = (jobs, id) => jobs.list().find((job) => job.id === id)?.state;

for (const useLocks of [true, false]) {
  describe(`one owner per job, ${useLocks ? 'with Web Locks' : 'with the lease fallback'}`, () => {
    test('two tabs compete for the same job and only one runs it', async () => {
      const env = browser(memory(), { useLocks });
      const runs = [];
      const tabs = [env.tab(), env.tab(), env.tab()];
      const hold = gate();
      for (const tab of tabs) tab.register('work', async () => { runs.push(tab.tabId); await hold.wait; return [{ kind: 'note', label: 'ok' }]; });
      const job = await tabs[0].enqueue({ type: 'work', workspaceId: 'ws', params: { a: 1 } });
      await until(() => runs.length, 'a runner');
      await Promise.all(tabs.map((tab) => tab.wake()));
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(runs.length, 1);
      const seen = await env.store.get('kv', `job:${job.id}`);
      assert.equal(seen.owner, runs[0]);
      hold.open();
      for (const tab of tabs) await until(() => stateOf(tab, job.id) === 'done', 'every tab to see the end');
      assert.equal(runs.length, 1);
      env.close();
    });

    test('another tab continues from the checkpoint when the owner closes', async () => {
      const env = browser(memory(), { useLocks });
      const steps = [];
      const stall = gate();
      const runner = (name, stopAt) => async ({ checkpoint, saveCheckpoint, report, signal }) => {
        for (let i = checkpoint?.next ?? 0; i < 5; i++) {
          signal.throwIfAborted();
          if (i === stopAt) await stall.wait;
          steps.push(`${name}${i}`);
          report({ done: i + 1, total: 5, label: `step ${i}` });
          await saveCheckpoint({ next: i + 1 });
        }
        return [];
      };
      const first = env.tab();
      first.register('steps', runner('a', 3));
      const job = await first.enqueue({ type: 'steps' });
      await until(() => steps.length === 3, 'three steps');
      const second = env.tab();
      second.register('steps', runner('b'));
      await new Promise((resolve) => setTimeout(resolve, 30));
      const before = await env.store.get('kv', `job:${job.id}`);
      first.die();
      await until(() => stateOf(second, job.id) === 'done', 'takeover');
      assert.deepEqual(steps, ['a0', 'a1', 'a2', 'b3', 'b4']);
      assert.notEqual((await env.store.get('kv', `job:${job.id}`)).attemptId, before.attemptId);
      env.close();
      stall.open();
    });
  });
}

test('an owner that was suspended past its lease cannot change the job any more', async () => {
  const env = browser(memory(), { useLocks: false, leaseMs: 40 });
  const wakeUp = gate();
  const slow = env.tab({ channel: null }); // A frozen tab gets no messages.
  let late;
  slow.register('work', async ({ saveCheckpoint }) => {
    await saveCheckpoint({ by: 'slow' });
    await wakeUp.wait;
    late = await saveCheckpoint({ by: 'slow, late' }).then(() => 'saved', () => 'refused');
    return [{ kind: 'note', label: 'slow' }];
  });
  const job = await slow.enqueue({ type: 'work' });
  await until(async () => (await env.store.get('kv', `job:${job.id}`)).checkpoint, 'the first checkpoint');
  // The tab freezes: its heartbeat stops, so the lease runs out.
  await env.store.set('kv', `job-lease:${job.id}`, { tab: slow.tabId, until: 0 });
  const fast = env.tab();
  const finish = gate();
  let fastRuns = 0;
  fast.register('work', async ({ checkpoint }) => { fastRuns += 1; await finish.wait; return [{ kind: 'note', label: `fast after ${checkpoint.by}` }]; });
  await until(() => fastRuns, 'the second tab');
  // The first tab wakes while the second one is still at work, before it hears about the change.
  wakeUp.open();
  await until(() => late, 'the late write');
  assert.equal((await env.store.get('kv', `job:${job.id}`)).checkpoint.by, 'slow');
  finish.open();
  await until(() => stateOf(fast, job.id) === 'done', 'the second tab to finish');
  assert.equal(late, 'refused');
  const saved = await env.store.get('kv', `job:${job.id}`);
  assert.deepEqual([saved.state, saved.outputs[0].label, saved.checkpoint.by], ['done', 'fast after slow', 'slow']);
  env.close();
});

test('cancel stops a running job, also from another tab, and its late result is ignored', async () => {
  const env = browser();
  const [owner, other] = [env.tab(), env.tab()];
  let aborted = false;
  let started = false;
  owner.register('work', ({ signal }) => new Promise((resolve) => {
    started = true;
    signal.addEventListener('abort', () => { aborted = true; resolve([{ kind: 'note', label: 'too late' }]); });
  }));
  const job = await owner.enqueue({ type: 'work' });
  await until(() => started && stateOf(other, job.id) === 'running', 'the start');
  await other.cancel(job.id);
  await until(() => aborted, 'the signal');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const saved = await env.store.get('kv', `job:${job.id}`);
  assert.deepEqual([saved.state, saved.owner, saved.outputs], ['cancelled', null, []]);
  assert.equal((await owner.cancel(job.id)).state, 'cancelled');
  await assert.rejects(owner.cancel('nope'), { code: 'not_found' });
  env.close();
});

test('pause keeps the checkpoint, and resume and retry continue under the same id', async () => {
  const env = browser();
  const jobs = env.tab();
  const starts = [];
  let fail = true;
  jobs.register('work', async ({ checkpoint, saveCheckpoint, signal }) => {
    starts.push(checkpoint);
    if (!checkpoint) {
      await saveCheckpoint({ at: 1 });
      await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    }
    if (fail) throw Object.assign(new Error('The source is busy.'), { code: 'busy' });
    return [];
  });
  const job = await jobs.enqueue({ type: 'work' });
  await until(() => jobs.list()[0].checkpoint, 'a checkpoint');
  assert.equal((await jobs.pause(job.id)).state, 'paused');
  await jobs.wake();
  assert.equal(starts.length, 1);
  await jobs.resume(job.id);
  await until(() => stateOf(jobs, job.id) === 'failed', 'the failure');
  assert.equal(jobs.list()[0].error.message, 'The source is busy.');
  fail = false;
  assert.equal((await jobs.retry(job.id)).id, job.id);
  await until(() => stateOf(jobs, job.id) === 'done', 'the retry');
  assert.deepEqual(starts, [null, { at: 1 }, { at: 1 }]);
  assert.equal(jobs.list().length, 1);
  env.close();
});

test('the same idempotency key returns the same job, from any tab and in any state', async () => {
  const env = browser();
  const tabs = [env.tab(), env.tab()];
  let runs = 0;
  for (const tab of tabs) tab.register('work', async () => { runs += 1; return []; });
  const request = { type: 'work', workspaceId: 'ws:1', idempotencyKey: 'click' };
  const made = await Promise.all([...tabs, ...tabs].map((tab) => tab.enqueue(request)));
  assert.equal(new Set(made.map((job) => job.id)).size, 1);
  await until(() => stateOf(tabs[0], made[0].id) === 'done', 'the job');
  assert.equal((await tabs[1].enqueue(request)).state, 'done');
  assert.equal(runs, 1);
  assert.notEqual((await tabs[0].enqueue({ ...request, workspaceId: 'ws:2' })).id, made[0].id);
  env.close();
});

test('jobs beyond the limit wait their turn, and every one runs', async () => {
  const env = browser();
  const jobs = env.tab({ concurrency: 2 });
  let now = 0;
  let most = 0;
  const order = [];
  jobs.register('work', async ({ params }) => {
    most = Math.max(most, ++now);
    order.push(params.n);
    await new Promise((resolve) => setTimeout(resolve, 5));
    now -= 1;
    return [];
  });
  for (let n = 0; n < 7; n++) await jobs.enqueue({ type: 'work', params: { n } });
  await until(() => jobs.list({ state: 'done' }).length === 7, 'all jobs');
  assert.equal(most, 2);
  assert.deepEqual([...order].sort(), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(jobs.list({ limit: 3 }).length, 3);
  env.close();
});

test('a full disk fails the job with steps to follow, and credentials are refused', async () => {
  const { store, full } = createFillableStore();
  const env = browser(store);
  const jobs = env.tab();
  jobs.register('work', async ({ saveCheckpoint }) => {
    full.when = (name, key) => key.startsWith('job:');
    await saveCheckpoint({ step: 1 });
  });
  const job = await jobs.enqueue({ type: 'work' });
  await until(() => stateOf(jobs, job.id) === 'failed', 'the failure');
  const { error } = jobs.list()[0];
  assert.equal(error.code, 'quota');
  assert.match(error.message, /Storage is full/);
  assert.ok(error.steps.length > 1);
  full.when = () => false;
  await assert.rejects(jobs.enqueue({ type: 'work', params: { a: [{ 'secret:key': 'x' }] } }), { code: 'invalid_args' });
  await assert.rejects(jobs.enqueue({ type: 'other' }), { code: 'unknown_type' });
  env.close();
});

test('finished jobs are pruned, oldest first', async () => {
  const env = browser();
  let clock = 0;
  const jobs = env.tab({ keepFinished: 3, now: () => ++clock });
  jobs.register('work', async () => []);
  const ids = [];
  for (let n = 0; n < 5; n++) {
    ids.push((await jobs.enqueue({ type: 'work' })).id);
    await until(() => stateOf(jobs, ids[n]) === 'done', 'the job');
  }
  await until(() => jobs.list().length === 3, 'pruning');
  assert.deepEqual(jobs.list().map((job) => job.id), ids.slice(2).reverse());
  assert.equal(await jobs.remove(ids[4]), true);
  assert.equal((await env.store.keys('kv', 'job:')).length, 2);
  env.close();
});

/* ------------------------------- Workflows ------------------------------- */

const treeOf = async (fs, dir = '/') => (await Promise.all((await fs.list(dir)).map(async (entry) => (entry.type === 'folder' ? [entry.path, ...await treeOf(fs, entry.path)] : [entry.path])))).flat().sort();

/** A project with files, and a file system whose tab can die right before or after the nth write. */
async function project({ proposals = null } = {}) {
  const store = memory();
  const blobs = createMemoryBlobStore();
  const fs = createFs(store, { blobs });
  await fs.writeFile('/P/a.csv', 'Name, City \n Ann ,"Oslo, NO"\n\nAnn,"Oslo, NO"\nBob,"multi\nline"\n');
  await fs.writeFile('/P/sub/a.csv', 'Name;Age\nCid;3\n');
  await fs.writeFile('/P/img/one.png', new Uint8Array([1, 2, 3, 4]));
  await fs.writeFile('/P/img/two.png', new Uint8Array(5000).fill(7));
  await fs.writeFile('/P/one.pdf', 'pdf:Alpha|Beta');
  await fs.writeFile('/P/two.pdf', 'pdf:|');
  await fs.writeFile('/P/bad.pdf', 'broken');
  const extractPdfText = async (bytes, { fromPage = 1, toPage } = {}) => {
    const text = new TextDecoder().decode(bytes);
    if (!text.startsWith('pdf:')) throw new Error('Invalid PDF');
    const pages = text.slice(4).split('|');
    return { pages: pages.length, text: pages.slice(fromPage - 1, toPage ?? pages.length).join('\n\n') };
  };
  const env = browser(store);
  const open = (files = fs) => {
    const jobs = env.tab();
    registerWorkflows(jobs, { fs: files, extractPdfText, getProposals: () => proposals, largeFiles: true });
    return jobs;
  };
  return { store, fs, env, open };
}

const run = async (jobs, id) => { await until(() => ['done', 'failed'].includes(stateOf(jobs, id)), 'the workflow'); return jobs.list().find((job) => job.id === id); };

async function start(jobs, id, files, options = {}, root = '/P') {
  return startWorkflow(jobs, { workflow: findWorkflow(id), workspaceId: 'ws', root, files, options });
}

const CASES = [
  ['pdf-index', ['/P/one.pdf', '/P/bad.pdf', '/P/two.pdf'], {}],
  ['batch-export', ['/P/img/one.png', '/P/img/two.png', '/P/a.csv'], { format: 'folder' }],
  ['batch-export', ['/P/img/one.png', '/P/img/two.png', '/P/a.csv'], { format: 'zip' }],
  ['csv-clean', ['/P/a.csv', '/P/sub/a.csv'], { trim: true, dropEmpty: true, dedupe: true, combine: true, mode: 'new' }],
];

for (const [id, files, options] of CASES) {
  test(`${id}${options.format ? ` (${options.format})` : ''}: a crash at any write leaves no duplicate or missing output`, async () => {
    const clean = await project();
    const cleanJobs = clean.open();
    const wanted = await run(cleanJobs, (await start(cleanJobs, id, files, options)).id);
    assert.equal(wanted.state, 'done', JSON.stringify(wanted.error));
    const wantedTree = await treeOf(clean.fs);
    const contents = async (fs, tree) => Promise.all(tree.map(async (path) => {
      const meta = await fs.stat(path);
      return meta.type === 'folder' ? path : [path, Buffer.from(await (await fs.readFile(path, { as: 'blob' })).content.arrayBuffer()).toString('base64').replace(/^.*$/, (text) => text)];
    }));
    const wantedContents = await contents(clean.fs, wantedTree.filter((path) => !path.endsWith('.zip')));
    clean.env.close();

    let crashes = 0;
    for (const when of ['before', 'after']) {
      for (let at = 1; at < 20; at++) {
        const env = await project();
        let writes = 0;
        let dead = false;
        const doomed = { ...env.fs };
        let jobs = null;
        for (const name of ['writeFile', 'mkdir']) {
          doomed[name] = async (...args) => {
            if (dead) return new Promise(() => {});
            const crash = ++writes === at;
            if (crash && when === 'after') await env.fs[name](...args);
            if (crash) { dead = true; jobs.die(); return new Promise(() => {}); }
            return env.fs[name](...args);
          };
        }
        jobs = env.open(doomed);
        const job = await start(jobs, id, files, options);
        await until(() => dead || stateOf(jobs, job.id) === 'done', 'the crash');
        if (!dead) { env.env.close(); break; }
        crashes += 1;
        const next = env.open();
        const ended = await run(next, job.id);
        assert.equal(ended.state, 'done', JSON.stringify(ended.error));
        assert.deepEqual(await treeOf(env.fs), wantedTree, `crash ${when} write ${at}`);
        assert.deepEqual(await contents(env.fs, wantedTree.filter((path) => !path.endsWith('.zip'))), wantedContents);
        assert.deepEqual(ended.outputs.map((item) => [item.kind, item.path, item.note]), wanted.outputs.map((item) => [item.kind, item.path, item.note]));
        env.env.close();
      }
    }
    assert.ok(crashes >= 6, `only ${crashes} crashes were tried`);
  });
}

test('workflow outputs: page markers, readable skips, a valid ZIP, and cleaned rows', async () => {
  const env = await project();
  const jobs = env.open();
  const text = async (path) => (await env.fs.readFile(path)).content;
  const pdf = await run(jobs, (await start(jobs, 'pdf-index', CASES[0][1])).id);
  assert.match(await text('/P/PDF index/one.md'), /## Page 1\n\nAlpha\n\n## Page 2\n\nBeta/);
  assert.match(await text('/P/PDF index/Index.md'), /two\.pdf\].*no text found/);
  assert.equal(pdf.outputs.find((item) => item.kind === 'skipped').path, '/P/bad.pdf');

  const zipped = await run(jobs, (await start(jobs, 'batch-export', CASES[2][1], { format: 'zip' })).id);
  const { unzipSync } = await import('fflate');
  const files = unzipSync(new Uint8Array(await (await env.fs.readFile(zipped.outputs[0].path, { as: 'blob' })).content.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), ['a.csv', 'img/one.png', 'img/two.png']);
  assert.deepEqual([...files['img/one.png']], [1, 2, 3, 4]);

  await run(jobs, (await start(jobs, 'csv-clean', CASES[3][1], CASES[3][2])).id);
  assert.equal(await text('/P/Cleaned data/a.csv'), 'Name,City\nAnn,"Oslo, NO"\nBob,"multi\nline"\n');
  assert.equal(await text('/P/Cleaned data/a 2.csv'), 'Name,Age\nCid,3\n');
  assert.equal(await text('/P/Cleaned data/Combined.csv'), 'Source,Name,City,Age\na.csv,Ann,"Oslo, NO",\na.csv,Bob,"multi\nline",\na.csv,Cid,,3\n');

  // A second run gets its own folder, and does not read what the first one made.
  const again = await run(jobs, (await start(jobs, 'csv-clean', CASES[3][1], CASES[3][2])).id);
  assert.match(again.outputs[0].path, /^\/P\/Cleaned data 2\//);
  assert.deepEqual((await findInputs(env.fs, ['/P'], findWorkflow('csv-clean'))).map((file) => file.path).sort(), ['/P/a.csv', '/P/sub/a.csv']);
  env.env.close();
});

test('changes to existing files become one proposal, even after a crash, and touch no file', async () => {
  const proposals = createProposalStore();
  const env = await project({ proposals });
  const before = await env.fs.readFile('/P/a.csv');
  const first = env.open();
  const create = proposals.create;
  // The tab dies after the proposal is stored but before the job can note it.
  proposals.create = async (input) => { await create(input); first.die(); return new Promise(() => {}); };
  const job = await start(first, 'csv-clean', ['/P/a.csv', '/P/sub/a.csv'], { trim: true, dropEmpty: true, dedupe: true, mode: 'replace' });
  await until(() => proposals.list().length, 'the proposal');
  proposals.create = create;
  const second = env.open();
  const done = await run(second, job.id);
  assert.equal(proposals.list().length, 1);
  const [proposal] = proposals.list();
  assert.equal(done.outputs[0].id, proposal.id);
  assert.deepEqual(proposal.ops.map(({ kind, path, baseRevision }) => ({ kind, path, baseRevision })), [{ kind: 'write', path: '/P/a.csv', baseRevision: before.rev }]);
  assert.deepEqual(await env.fs.readFile('/P/a.csv'), before);
  env.env.close();

  const without = await project();
  const jobs = without.open();
  const failed = await run(jobs, (await start(jobs, 'csv-clean', ['/P/a.csv'], { mode: 'replace' })).id);
  assert.match(failed.error.message, /new files instead/);
  without.env.close();
});

test('an output that a person changed before the job resumed is kept', async () => {
  const { fs } = await project();
  await writeOnce(fs, '/P/out.txt', 'made');
  assert.equal((await writeOnce(fs, '/P/out.txt', 'made')).edited, false);
  await fs.writeFile('/P/out.txt', 'mine');
  assert.equal((await writeOnce(fs, '/P/out.txt', 'made')).edited, true);
  assert.equal((await fs.readFile('/P/out.txt')).content, 'mine');
});

test('csv: quoting round-trips and odd rows are repaired', () => {
  const rows = [['a', 'b "x"', ' c '], ['1,2', 'line\nbreak', '']];
  assert.deepEqual(parseCsv(formatCsv(rows)), rows);
  assert.deepEqual(parseCsv('\ufeffa,b\r\n1,2'), [['a', 'b'], ['1', '2']]);
  assert.throws(() => parseCsv('a,"b'), { code: 'invalid_csv' });
  assert.deepEqual(cleanRows([['', ''], ['x', 'x'], ['1'], ['1', ''], ['1', '2', '3']]), { header: ['x', 'x 2', 'Column 3'], rows: [['1', '', ''], ['1', '2', '3']], removed: 1 });
});

test('pdf pages: accepts the page list contract and the older text result', async () => {
  const list = [{ page: 1, text: 'one' }, { page: 2, text: 'two' }];
  assert.deepEqual(await readPdfPages(async () => list), list);
  assert.deepEqual(await readPdfPages(async () => ({ pages: 2, text: 'one two', pageTexts: list })), list);
  assert.deepEqual(await readPdfPages(async (bytes, { fromPage }) => ({ pages: 2, text: list[fromPage - 1].text })), list);
});

test('a review that would be too large says so before any work', async () => {
  const proposals = createProposalStore();
  const { open } = await project({ proposals });
  const jobs = open();
  const files = Array.from({ length: 101 }, (_, i) => `/P/${i}.csv`);
  const { id } = await startWorkflow(jobs, { workflow: findWorkflow('csv-clean'), workspaceId: 'w', root: '/P', files, options: { mode: 'replace' } });
  const job = await run(jobs, id);
  assert.equal(job.state, 'failed');
  assert.match(job.error.message, /up to 100 files/);
  assert.equal(proposals.list().length, 0);
});
