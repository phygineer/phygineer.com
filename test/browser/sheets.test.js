import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = path.join(ROOT, 'docs/webos/lanes');
const CSV = readFileSync(path.join(ROOT, 'builtin-sims/sheets/fixtures/quoted.csv'), 'utf8');

describe('Sheets app', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests' }, () => {
  let server;
  let chrome;
  let page;
  let origin;

  const inPage = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);

  before(async () => {
    if (process.env.LANE_SHOTS) mkdirSync(SHOTS, { recursive: true });
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(chromePath);
    page = await chrome.open(`${origin}/experiments/sheets/sim/index.html`);
    await page.send('Page.enable', {});
    await until(() => inPage(() => Boolean(window.SheetsApp && document.getElementById('grid'))), 'Sheets grid', 20_000);
  });

  after(async () => {
    await chrome?.close();
    server?.closeAllConnections();
    server?.close();
  });

  async function shot(name) {
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    if (process.env.LANE_SHOTS) writeFileSync(path.join(SHOTS, name), Buffer.from(data, 'base64'));
  }

  it('opens a quoted multiline CSV, adds a formula and chart, edits a second sheet, round-trips, and shows a conflict', async () => {
    await inPage((csv) => {
      window.SheetsApp.loadText(csv, 'quoted.csv');
      const s = window.SheetsApp.state();
      const dataId = s.book.sheets[0].id;
      s.set(3, 3, '=SUM(D2:D3)', dataId);
      s.addChart({
        type: 'bar',
        title: 'Sales',
        sheet: dataId,
        categories: 'B2:B3',
        series: [{ name: 'Sales', range: 'D2:D3' }],
        xLabel: 'Region',
        yLabel: 'Sales',
      });
      const notes = s.addSheet('Notes');
      s.set(0, 0, 'Second sheet', notes.id);
      s.setActive(dataId);
      window.SheetsApp.renderAll();
    }, CSV);
    const afterEdit = await inPage(() => {
      const s = window.SheetsApp.state();
      const dataId = s.book.sheets[0].id;
      return {
        formula: s.get(3, 3, dataId)?.v,
        type: s.get(3, 3, dataId)?.t,
        sheets: s.book.sheets.map((x) => x.name),
        note: s.get(0, 0, s.book.sheets[1].id)?.v,
        id: document.querySelector('[role="grid"]')?.getAttribute('aria-label'),
      };
    });
    assert.equal(afterEdit.formula, 14, JSON.stringify(afterEdit));
    assert.ok(afterEdit.sheets.includes('Notes'));
    assert.equal(afterEdit.note, 'Second sheet');
    await shot('w04-grid.png');

    const json = await inPage(() => window.SheetsApp.state().serialize());
    await inPage((text) => {
      window.SheetsApp.loadText(text, 'roundtrip.physheet');
      window.SheetsApp.renderAll();
    }, json);
    const round = await inPage(() => {
      const s = window.SheetsApp.state();
      return { formula: s.get(3, 3)?.v, charts: s.book.charts.length, sheets: s.book.sheets.length };
    });
    assert.equal(round.formula, 14);
    assert.equal(round.charts, 1);
    assert.equal(round.sheets, 2);

    await inPage(() => {
      window.SheetsApp.state().setActive(window.SheetsApp.state().book.sheets[0].id);
      window.SheetsApp.renderAll();
    });
    await shot('w04-chart.png');

    const exported = await inPage(() => window.SheetsApp.state().sheetToCsv());
    assert.match(exported, /00123/);
    assert.match(exported, /SUM/);

    await inPage(() => window.SheetsApp.showConflict());
    const conflictVisible = await inPage(() => !document.getElementById('conflict').hidden);
    assert.equal(conflictVisible, true);
    await shot('w04-conflict.png');

    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await inPage(() => window.SheetsApp.renderAll());
    await shot('w04-handheld.png');
  });
});
