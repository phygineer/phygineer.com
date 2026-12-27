/* Release demo 2, Data: two CSVs become a workbook with a formula and a chart, through the visible desktop. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { findChrome, sleep, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';

const chromePath = findChrome();
const fixture = (name) => fileURLToPath(new URL(`../fixtures/demo/${name}`, import.meta.url));
const shot = (desktop, name) => process.env.WEBOS_SHOTS && desktop.screenshot(path.join(process.env.WEBOS_SHOTS, name));

/** Put something in a cell the way a person does: select it, then use the formula bar. */
const enterIn = (sheets, cell, value) => sheets.run((name, text) => {
  const spec = SheetsCharts.parseRangeA1(name);
  SheetsApp.select(spec.c0, spec.r0);
  const bar = document.getElementById('formula');
  bar.focus();
  bar.value = text;
  bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}, cell, value);

async function dataProject(use) {
  const desktop = await openDesktop(chromePath);
  try {
    await desktop.skipIntro();
    await desktop.projects();
    await desktop.click('New document');
    await (await desktop.app('notes')).sees('New research note');
    await desktop.chooseFiles('Add files to this project', [fixture('sites.csv'), fixture('readings.csv')]);
    const root = await desktop.run(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      return (await createWorkspaces({ store: await openStorage(), broadcast: null })).getActive().roots[0];
    });
    await desktop.click('sites.csv');
    const sheets = await desktop.app('sheets');
    await until(() => sheets.run(() => globalThis.SheetsApp?.session().handle && SheetsApp.state().get(1, 1)?.v === 'North, upper'), 'the CSV in Sheets');
    const write = (name, text) => desktop.writeElsewhere(`${root}/${name}`, text);
    const enter = (cell, value) => enterIn(sheets, cell, value);
    await use({ desktop, sheets, root, write, enter, text: (name) => desktop.fileText(`${root}/${name}`) });
  } catch (error) {
    if (process.env.WEBOS_SHOTS) await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'failed-data.png'));
    throw error;
  } finally {
    await desktop.close();
  }
}

describe('Data demo', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 2 }, () => {
  it('keeps a CSV a CSV, and saves what it cannot hold as a workbook beside it', () => dataProject(async ({ desktop, sheets, root, enter, text }) => {
    const original = await text('sites.csv');
    await enter('D5', '15');
    const saved = await until(async () => { const now = await text('sites.csv'); return now !== original && now; }, 'autosave');
    assert.match(saved, /^site_id,site,region,depth_m\r?\nS1,"North, upper",North,12\.5\r?\n/, 'still a CSV, with its quoting');
    assert.match(saved, /S4,West,West,15/);

    await enter('D6', '=SUM(D2:D5)');
    await sheets.run(() => SheetsApp.state().addChart({ type: 'bar', title: 'Depth by site', sheet: SheetsApp.state().active().id, categories: 'A2:A5', series: [{ name: 'Depth', range: 'D2:D5' }] }) && SheetsApp.markDirty());
    await sleep(1800);
    assert.equal(await text('sites.csv'), saved, 'autosave neither writes a formula into the CSV nor asks anything');
    assert.equal(await desktop.has('Cancel'), false);

    await desktop.click('Save workbook');
    await desktop.click('Save', { scope: 'dialog, [role="dialog"]' });
    const workbook = JSON.parse(await until(() => text('sites.physheet'), 'the workbook'));
    assert.equal(workbook.charts.length, 1);
    assert.equal(workbook.sheets[0].cells['3:5'].f, '=SUM(D2:D5)');
    assert.equal(workbook.sheets[0].cells['3:5'].v, 55.75);
    assert.equal(await text('sites.csv'), saved);
    assert.equal(root.startsWith('/'), true);
    await until(() => desktop.has('sites.physheet', { scope: '[role="tablist"]' }), 'the tab to follow the file it now saves to');
    await enter('D2', '13');
    await until(async () => /"v":\s*13\b/.test(await text('sites.physheet')), 'autosave into the workbook');
    assert.equal(await text('sites.csv'), saved);
    await shot(desktop, 'data-workbook.png');
  }));

  it('cleans the second CSV, adds a formula and a chart, and exports it', () => dataProject(async ({ desktop, text }) => {
    const folder = await mkdtemp(path.join(tmpdir(), 'data-'));
    try {
      await desktop.chrome.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder });
      await desktop.click('readings.csv');
      // The first CSV is open in Sheets too, in a tab behind this one.
      const sheets = await desktop.app('sheets', () => globalThis.SheetsApp?.session().handle && SheetsApp.state().get(2, 1)?.v === 10);
      const select = (...range) => sheets.run((c0, r0, c1, r1) => { SheetsApp.select(c0, r0); SheetsApp.select(c1, r1, true); }, ...range);
      const command = async (name) => { await desktop.click('More commands'); await desktop.click(name); };

      await select(0, 1, 3, 7);
      await command('Remove duplicate rows');
      const cleaned = await until(async () => { const now = await text('readings.csv'); return now.split('S1,2026-01-05').length === 2 && now; }, 'the repeated row to go');
      assert.match(cleaned, /"two\r?\nlines"/, 'a cell with a line break is kept');

      await enterIn(sheets, 'C9', '=AVERAGE(C2:C7)');
      await until(() => sheets.run(() => SheetsApp.state().get(2, 8)?.v === 15.4), 'the average of the five readings');
      await select(0, 1, 2, 6);
      await command('Add chart from selection');
      await until(() => sheets.run(() => [...document.querySelectorAll('svg, canvas')].some((el) => el.getBoundingClientRect().height > 80)), 'the chart to be drawn');
      await desktop.click('Save workbook');
      await desktop.click('Save', { scope: 'dialog, [role="dialog"]' });
      const workbook = JSON.parse(await until(() => text('readings.physheet'), 'the workbook'));
      assert.equal(workbook.charts.length, 1);
      await shot(desktop, 'data-chart.png');

      let warning = '';
      await desktop.page.send('Page.enable'); // Otherwise Chrome answers dialogs of its own with “Cancel”.
      desktop.page.on('Page.javascriptDialogOpening', ({ message }) => { warning = message; void desktop.page.send('Page.handleJavaScriptDialog', { accept: true }); });
      await command('Export this sheet as CSV');
      await until(() => /will drop formulas, charts/.test(warning), 'the warning about what a CSV cannot hold');
      const name = await until(async () => (await readdir(folder)).find((file) => file.endsWith('.csv')), 'the exported file');
      const exported = await readFile(path.join(folder, name), 'utf8');
      assert.match(exported, /^site_id,date,reading,note\r?\nS1,2026-01-05,10,ok/);
      assert.match(exported, /=AVERAGE\(C2:C7\)/);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }));

  it('gets a second sheet proposed, and keeps both versions when the workbook was edited meanwhile', () => dataProject(async ({ desktop, sheets, enter, text }) => {
    await enter('D6', '=SUM(D2:D5)'); // A CSV cannot hold this, so Save makes a workbook.
    await desktop.click('Save workbook');
    await desktop.click('Save', { scope: 'dialog, [role="dialog"]' });
    await until(() => text('sites.physheet'), 'the workbook');
    await desktop.claude([
      [{ use: 'workspace_read_file', args: { path: 'sites.physheet' } }, { use: 'workspace_read_file', args: { path: 'readings.csv' } }],
      (body) => {
        const read = JSON.parse(body.messages.at(-1).content[0].content);
        const book = JSON.parse(read.text ?? read.content);
        const sheet = { ...structuredClone(book.sheets[0]), id: 'by-region', name: 'By region', cells: { '0:0': { v: 'region' }, '1:0': { v: 'wells' }, '0:1': { v: 'North' }, '1:1': { v: 1 } } };
        return [{ use: 'workspace_write_file', args: { path: 'sites.physheet', content: JSON.stringify({ ...book, sheets: [...book.sheets, sheet] }) } }];
      },
      [{ text: 'I propose a second sheet, By region.' }],
    ]);
    await desktop.click('Agent', { scope: ':has(> .os-ws-agent-btn)' });
    await desktop.askAgent('Add a second sheet that counts wells by region.');
    await desktop.click('Review', { loose: true, scope: '.wb-tabs' });
    await until(() => desktop.has('Apply', { loose: true, scope: '.wb-root' }), 'the proposal');

    await enter('D2', '99');
    await until(async () => /"v":\s*99\b/.test(await text('sites.physheet')), 'my edit to be saved first');
    await until(() => desktop.run(() => Boolean(document.querySelector('.wb-diff'))), 'the diff'); // It moves the button down.
    await desktop.click('Apply', { loose: true, scope: '.wb-root' });
    await until(() => desktop.has('Save as a copy', { scope: '.wb-root' }), 'the conflict');
    await shot(desktop, 'data-conflict.png');
    assert.equal(JSON.parse(await text('sites.physheet')).sheets.length, 1, 'my version was not replaced');
    await desktop.click('Save as a copy', { scope: '.wb-root' });
    const copy = await until(() => desktop.run(async () => {
      const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
      const fs = createFs(await openStorage());
      for (const folder of await fs.list('/Projects')) for (const file of await fs.list(folder.path)) if (/^sites.+\.physheet$/.test(file.name)) return (await fs.readFile(file.path, { as: 'blob' })).content.text();
      return null;
    }), 'the copy');
    assert.deepEqual(JSON.parse(copy).sheets.map((sheet) => sheet.name).slice(1), ['By region']);
    assert.match(await text('sites.physheet'), /"v":\s*99\b/);
  }));

  it('keeps both versions when the file changes elsewhere during an edit', () => dataProject(async ({ desktop, sheets, write, enter, text }) => {
    await write('sites.csv', 'site_id,depth_m\nS1,1\n');
    await until(() => sheets.run(() => SheetsApp.state().get(1, 1)?.v === 1), 'the outside change, as nothing was edited here');

    await enter('B2', '42');
    await write('sites.csv', 'site_id,depth_m\nS1,2\n');
    await until(() => sheets.run(() => !document.getElementById('conflict').hidden), 'the conflict message');
    await enter('B2', '43');
    await sleep(1800);
    await desktop.click('Save workbook');
    await sleep(300);
    assert.equal(await text('sites.csv'), 'site_id,depth_m\nS1,2\n', 'neither autosave nor Save replaces the other version');

    await sheets.click('Keep both…');
    await desktop.click('Save', { scope: 'dialog, [role="dialog"]' });
    const mine = JSON.parse(await until(() => text('sites-mine.physheet'), 'my copy'));
    assert.equal(mine.sheets[0].cells['1:1'].v, 43);
    await until(() => sheets.run(() => SheetsApp.state().get(1, 1)?.v === 2), 'the other version in the open file');
    assert.equal(await text('sites.csv'), 'site_id,depth_m\nS1,2\n');
  }));
});
