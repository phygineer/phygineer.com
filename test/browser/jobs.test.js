/* The job center in a real browser: progress, cancel, reload and a second tab. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { launchChrome, openPage, serve, skip, chromePath, until } from './w09-helpers.mjs';

const COUNT = 30;

describe('Job center', { skip, timeout: 60_000 }, () => {
  let server;
  let chrome;
  let desk;
  const jobRecords = (from = desk) => from.inPage(async () => {
    const { openStorage } = await import('/os/storage.js');
    globalThis.testStore ??= await openStorage();
    const keys = await globalThis.testStore.keys('kv', 'job:');
    return Promise.all(keys.map((key) => globalThis.testStore.get('kv', key)));
  });
  const names = (folder, from = desk) => from.inPage(async (path) => {
    const { openStorage } = await import('/os/storage.js');
    const { createFs } = await import('/os/fs.js');
    return (await createFs(await openStorage()).list(path).catch(() => [])).map((entry) => entry.name);
  }, folder);
  const startIndex = async () => {
    await desk.click('Index PDFs', '.os-jobs');
    await desk.click(`Start with ${COUNT} PDFs`);
  };
  const doneCount = (job) => (job?.checkpoint?.items ?? []).filter((item) => item.status === 'done').length;

  before(async () => {
    server = await serve();
    chrome = await launchChrome(chromePath);
    desk = await openPage(chrome, `${server.origin}/?store=tools`);
    await desk.ready();
    const pdf = (await readFile(new URL('../fixtures/a05-brief.pdf', import.meta.url))).toString('base64');
    await desk.inPage(async (encoded, count) => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      const store = await openStorage();
      const fs = createFs(store);
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      for (let i = 1; i <= count; i++) await fs.writeFile(`/Research/paper ${String(i).padStart(2, '0')}.pdf`, bytes);
      await fs.writeFile('/Research/north.csv', 'Region,Amount\n North ,10\n North ,10\n\n');
      await fs.writeFile('/Research/south.csv', 'Region,Amount\nSouth,"20\n21"\n');
      await (await createWorkspaces({ store })).create({ name: 'Research', roots: ['/Research'] });
    }, pdf, COUNT);
    await desk.go(`${server.origin}/?store=tools`);
    await desk.ready();
    await desk.openFromSearch('Jobs');
  });
  after(async () => { await chrome?.close(); server?.close(); });

  it('shows progress and steps, and cancel stops the work', async () => {
    assert.match(await desk.text('.os-jobs-notice'), /only while Phygineer is open in a browser tab/);
    await startIndex();
    await until(() => desk.inPage(() => {
      const row = document.querySelector('.os-jobs-row[data-state="running"]');
      return row && row.querySelector('progress').value >= 2 && row.querySelector('[data-step="current"]')?.textContent === 'Read each page';
    }), 'visible progress', 30_000);
    await desk.shot('job-center-running');
    await desk.click('Cancel', '.os-jobs-row');
    await until(async () => (await desk.text('.os-jobs-row')).includes('Cancelled'), 'the cancelled state');
    const [job] = await jobRecords();
    assert.equal(job.state, 'cancelled');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const made = await names('/Research/PDF index');
    assert.ok(made.length > 0 && made.length < COUNT, `${made.length} files`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal((await names('/Research/PDF index')).length, made.length, 'no work after cancel');
    // Retry is the same job: it fills the same folder.
    await desk.click('Try again', '.os-jobs-row');
    await until(async () => (await jobRecords())[0].state === 'done', 'the retry', 30_000);
    assert.equal((await names('/Research/PDF index')).length, COUNT + 1);
  });

  it('continues after a reload, and after its tab closes, without duplicates', async () => {
    await startIndex();
    const running = async (from) => (await jobRecords(from)).find((job) => job.state === 'running');
    await until(async () => doneCount(await running()) >= 3, 'three papers', 20_000);
    const first = await running();
    await desk.go(`${server.origin}/?store=tools`);
    await desk.ready();
    await until(async () => { const job = await running(); return job && job.attemptId !== first.attemptId && doneCount(job) > doneCount(first) + 2; }, 'the job after reload', 20_000);
    const second = await running();
    assert.equal(second.id, first.id);

    const other = await openPage(chrome, `${server.origin}/?store=tools`);
    await other.ready();
    assert.ok(await running(other), 'still running when the second tab is up');
    await desk.page.close();
    desk = other;
    await until(async () => (await jobRecords()).find((job) => job.id === first.id).state === 'done', 'the second tab to finish it', 30_000);
    const done = (await jobRecords()).find((job) => job.id === first.id);
    assert.notEqual(done.attemptId, second.attemptId);
    assert.equal(done.outputs.length, COUNT + 1);
    const made = await names('/Research/PDF index 2');
    assert.deepEqual(made, [...Array.from({ length: COUNT }, (_, i) => `paper ${String(i + 1).padStart(2, '0')}.md`), 'Index.md'].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })));
    assert.deepEqual(await names('/Research/PDF index 3'), []);
  });

  it('cleans and combines CSV files, and offers the results', async () => {
    await desk.openFromSearch('Jobs');
    await desk.click('Clean up CSV files', '.os-jobs');
    await until(async () => (await desk.text('.os-jobs-form')).includes('Remove repeated rows'), 'the options');
    await desk.shot('job-center-new');
    await desk.click('Start with 2 CSV files');
    await until(async () => (await desk.text('.os-jobs')).includes('Combined.csv: 2 rows'), 'the outputs');
    await desk.shot('job-center-history');
    await desk.page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await until(() => desk.inPage(() => document.documentElement.dataset.layout === 'phone'), 'phone layout');
    assert.equal(await desk.inPage(() => { const pane = document.querySelector('.os-jobs'); return pane.scrollWidth <= pane.clientWidth; }), true);
    await desk.shot('job-center-phone');
  });
});
