/* Release demo 4, Daily work: files, jobs, earlier versions, a reviewed write and a move to a new computer. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { findChrome, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';

const chromePath = findChrome();
const fixture = (name) => fileURLToPath(new URL(`../fixtures/demo/${name}`, import.meta.url));
const shot = (desktop, name) => process.env.WEBOS_SHOTS && desktop.screenshot(path.join(process.env.WEBOS_SHOTS, name));
const PAPERS = 24;

async function dailyProject(use, name = 'daily') {
  const desktop = await openDesktop(chromePath);
  try {
    await desktop.skipIntro();
    await desktop.projects();
    await desktop.click('New document');
    await (await desktop.app('notes')).sees('New research note');
    await desktop.chooseFiles('Add files to this project', [fixture('sites.csv'), fixture('readings.csv'), fixture('survey.pdf')]);
    await desktop.sees('survey\\.pdf');
    const root = await desktop.run(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      return (await createWorkspaces({ store: await openStorage(), broadcast: null })).getActive().roots[0];
    });
    const names = (folder) => desktop.run(async (at) => {
      const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
      return (await createFs(await openStorage()).list(at).catch(() => [])).map((entry) => entry.name).sort();
    }, folder);
    await use({ desktop, root, names, text: (name) => desktop.fileText(`${root}/${name}`) });
  } catch (error) {
    if (process.env.WEBOS_SHOTS) await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, `failed-${name}.png`));
    throw error;
  } finally {
    await desktop.close();
  }
}

/** Files, showing the project's folder. */
async function openFiles(desktop, root) {
  // The dock puts away a window that is in front already.
  if (await desktop.run(() => document.querySelector('.os-window.is-focused')?.dataset.windowId) !== 'os-files') await desktop.click('Files', { scope: '.os-dock' });
  await desktop.click('All Files');
  for (const part of root.split('/').filter(Boolean)) await desktop.click(part, { scope: '.os-files-list' });
}
const openJobs = async (desktop) => {
  await desktop.click('Search', { scope: '.os-dock' });
  await until(() => desktop.run(() => document.activeElement?.classList.contains('os-search-box')), 'search to receive focus');
  await desktop.page.send('Input.insertText', { text: 'Jobs' });
  await until(() => desktop.run(() => {
    const row = [...document.querySelectorAll('.os-search-row')].find((item) => item.querySelector('.os-search-title')?.textContent === 'Jobs');
    row?.click();
    return Boolean(row);
  }), 'Jobs in search');
  await desktop.sees('Start a workflow');
};

describe('Daily work demo', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 2 }, () => {
  it('brings a deleted file back, moves a group, and goes back to an earlier version', () => dailyProject(async ({ desktop, root, names, text }) => {
    const original = await text('sites.csv');
    await openFiles(desktop, root);
    await desktop.click('Move sites.csv to Trash');
    await until(async () => (await text('sites.csv')) === null, 'the file to go');
    await desktop.click('Trash', { loose: true, scope: '.os-files-sidebar' });
    await desktop.click('Restore sites.csv');
    await until(async () => (await text('sites.csv')) === original, 'the file to be back');

    await openFiles(desktop, root);
    await desktop.click('New folder');
    await until(() => desktop.run(() => document.activeElement.matches('.os-modal input')), 'the name field');
    await desktop.run(() => document.activeElement.select());
    await desktop.page.send('Input.insertText', { text: 'data' });
    await desktop.key('Enter');
    await until(async () => (await names(root)).includes('data'), 'the folder');
    await desktop.click('Select sites.csv');
    await desktop.click('Select readings.csv');
    assert.equal(await desktop.has('Trash 2'), true, 'the folder that was opened is not selected too');
    await desktop.click('Move 2', { scope: '.os-files-toolbar' });
    await desktop.fill('Destination folder', `${root}/data`, { scope: '.os-modal' });
    await desktop.click('Move', { scope: '.os-modal' });
    await until(async () => (await names(`${root}/data`)).join() === 'readings.csv,sites.csv', 'both files in the folder');
    assert.equal(await text('data/sites.csv'), original);

    await desktop.click('data', { scope: '.os-files-list' });
    await desktop.click('sites.csv', { loose: true, scope: '.os-files-list' });
    await desktop.fill('Edit sites.csv', 'site_id\nlost\n');
    await desktop.click('Save', { scope: '.os-files-preview' });
    await until(async () => (await text('data/sites.csv')) === 'site_id\nlost\n', 'the edit');
    await desktop.click('History');
    await desktop.sees('Earlier versions of sites.csv');
    await shot(desktop, 'daily-history.png');
    await desktop.click('Restore this version');
    await until(async () => (await text('data/sites.csv')) === original, 'the earlier version');
    await desktop.click('History');
    await until(() => desktop.run(() => document.querySelectorAll('.os-modal input[type=radio]').length === 2), 'the replaced contents as a version too');
  }, 'daily-files'));

  it('cancels one job, finishes another after a reload, and undoes a reviewed change', () => dailyProject(async ({ desktop, root, names, text }) => {
    await desktop.run(async (folder, count) => {
      const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
      const fs = createFs(await openStorage());
      const { content } = await fs.readFile(`${folder}/survey.pdf`, { as: 'blob' });
      for (let i = 1; i <= count; i += 1) await fs.writeFile(`${folder}/papers/paper ${String(i).padStart(2, '0')}.pdf`, content, { createParents: true });
      await fs.writeFile(`${folder}/messy.csv`, 'Region,Amount\n North ,10\n North ,10\n\n');
    }, root, PAPERS);
    await openJobs(desktop);
    for (const jobs of [1, 2]) { // Two jobs run at a time, so the third has to wait.
      await desktop.click('Index PDFs', { loose: true, scope: '.os-jobs-cards' });
      await desktop.click(`Start with ${PAPERS + 1} PDFs`);
      await until(() => desktop.run((n) => document.querySelectorAll('.os-jobs-row').length === n, jobs), 'the job');
    }
    await desktop.click('Export files', { loose: true, scope: '.os-jobs' });
    await desktop.click('Start with', { loose: true });
    await until(() => desktop.run(() => document.querySelectorAll('.os-jobs-row').length === 3), 'three jobs');
    await until(() => desktop.run(() => {
      const row = [...document.querySelectorAll('.os-jobs-row')].find((item) => item.querySelector('h3').textContent === 'Export files');
      const cancel = [...row.querySelectorAll('button')].find((item) => item.textContent === 'Cancel' && !item.hidden);
      cancel?.click();
      return Boolean(cancel);
    }), 'Cancel on the export');
    await shot(desktop, 'daily-jobs.png');
    await until(() => desktop.run(() => document.querySelector('.os-jobs-row[data-state="cancelled"] h3')?.textContent === 'Export files'), 'the cancelled export');
    assert.ok(await desktop.run(() => document.querySelector('.os-jobs-row[data-state="running"]')), 'the others go on');

    await desktop.goto('/');
    await openJobs(desktop);
    await until(() => desktop.run(() => document.querySelectorAll('.os-jobs-row[data-state="done"]').length === 2), 'both jobs to finish after the reload', 40_000);
    assert.equal((await names(`${root}/PDF index`)).length, PAPERS + 2, 'one file each, and the index');
    assert.deepEqual(await names(`${root}/Exports`), [], 'the cancelled job made nothing');
    await desktop.click('Open PDF index', { scope: '.os-jobs' });
    // The brief is open in Notes too, in a tab behind this one.
    await desktop.app('notes', () => /paper\s01/.test(document.body.innerText));
    await until(() => desktop.run(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.includes('Index.md')), 'the index to be in front');

    await openJobs(desktop);
    await desktop.click('Export files', { loose: true, scope: '.os-jobs' });
    await desktop.click('Start with', { loose: true });
    const zip = await until(async () => (await names(`${root}/Exports`)).find((name) => name.endsWith('.zip')), 'the export', 30_000);
    const bytes = await desktop.run(async (file) => {
      const [{ openStorage }, { createFs }, { bytesToBase64 }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js'), import('/os/fs.js')]);
      const { content } = await createFs(await openStorage()).readFile(file, { as: 'blob' });
      return bytesToBase64(new Uint8Array(await content.arrayBuffer()));
    }, `${root}/Exports/${zip}`);
    const files = unzipSync(Buffer.from(bytes, 'base64'));
    const messy = Object.keys(files).find((name) => name.endsWith('messy.csv'));
    assert.equal(strFromU8(files[messy]), 'Region,Amount\n North ,10\n North ,10\n\n');

    await desktop.click('Clean up CSV files', { loose: true, scope: '.os-jobs' });
    await desktop.sees('Remove repeated rows');
    await desktop.run(() => {
      for (const box of document.querySelectorAll('.os-jobs-files input')) if (!box.value.endsWith('/messy.csv')) box.click();
      const mode = document.querySelector('.os-jobs-form select[name=mode]');
      mode.value = 'replace';
      mode.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await desktop.click('Start with 1 CSV file');
    await desktop.click('Review changes');
    await desktop.sees('Review 1 change');
    assert.match(await text('messy.csv'), / North ,10\n North/, 'nothing changes before the review');
    await shot(desktop, 'daily-review.png');
    await desktop.click('Apply', { scope: '.os-modal' });
    await until(async () => /^Region,Amount\r?\nNorth,10\r?\n$/.test(await text('messy.csv')), 'the reviewed change');
    await desktop.click('Undo the change to', { loose: true });
    await until(async () => (await text('messy.csv')) === 'Region,Amount\n North ,10\n North ,10\n\n', 'the original contents');
    await shot(desktop, 'daily-undone.png');
  }, 'daily-jobs'));

  it('carries the workspace to a new profile, with its tabs', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'daily-'));
    try {
      await dailyProject(async ({ desktop, root, text }) => {
        await desktop.click('sites.csv');
        await desktop.app('sheets');
        const sites = await text('sites.csv');
        await desktop.page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: folder });
        const recovery = async (target) => {
          await target.click('Search', { scope: '.os-dock' });
          await target.page.send('Input.insertText', { text: 'Storage and recovery' });
          await until(() => target.run(() => {
            const row = [...document.querySelectorAll('.os-search-row')].find((item) => item.querySelector('.os-search-title')?.textContent === 'Storage and recovery');
            row?.click();
            return Boolean(row);
          }), 'recovery in search');
        };
        await recovery(desktop);
        await desktop.click('Export everything');
        const backup = await until(async () => (await readdir(folder)).find((name) => name.endsWith('.phybackup')), 'the backup file');
        assert.ok((await readFile(path.join(folder, backup))).length > 1000);

        const fresh = await openDesktop(chromePath);
        try {
          await fresh.skipIntro();
          await recovery(fresh);
          const { result } = await fresh.page.send('Runtime.evaluate', { expression: `document.querySelector('.os-storage input[type=file]')` });
          await fresh.page.send('DOM.setFileInputFiles', { objectId: result.objectId, files: [path.join(folder, backup)] });
          await fresh.sees('checksum verified');
          await fresh.click('Replace this desktop');
          await fresh.sees('Restore finished');
          await fresh.goto('/');
          await until(() => fresh.has('sites.csv', { scope: '[role="tablist"]' }), 'the tab of the restored project');
          assert.equal(await fresh.fileText(`${root}/sites.csv`), sites);
          const sheets = await fresh.app('sheets');
          await until(() => sheets.run(() => globalThis.SheetsApp?.state().get(1, 1)?.v === 'North, upper'), 'the CSV in the restored tab');
          await shot(fresh, 'daily-restored.png');
        } catch (error) {
          if (process.env.WEBOS_SHOTS) await fresh.screenshot(path.join(process.env.WEBOS_SHOTS, 'failed-restored.png'));
          throw error;
        } finally {
          await fresh.close();
        }
      });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
