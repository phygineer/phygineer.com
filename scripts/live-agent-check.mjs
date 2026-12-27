/*
 * The Research demo with a real model, in a temporary Chrome profile. Not part of npm test: it downloads
 * 1.4 GB, or uses credit of your key.
 *
 *   CHROME_PATH=<chrome> node scripts/live-agent-check.mjs on-device
 *   CHROME_PATH=<chrome> ANTHROPIC_API_KEY=<your key> node scripts/live-agent-check.mjs claude
 *
 * SHOTS=<folder> keeps screenshots. The key is typed into the page and goes to api.anthropic.com only.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, until } from '../test/browser/chrome.mjs';
import { openDesktop } from '../test/browser/desktop.mjs';

const mode = process.argv[2];
const key = process.env.ANTHROPIC_API_KEY;
const chromePath = findChrome();
if (!['on-device', 'claude'].includes(mode) || !chromePath || (mode === 'claude' && !key)) {
  console.error('Usage: CHROME_PATH=<chrome> [ANTHROPIC_API_KEY=<key>] node scripts/live-agent-check.mjs on-device|claude');
  process.exit(2);
}
const pdf = fileURLToPath(new URL('../test/fixtures/demo/survey.pdf', import.meta.url));
const TASK = 'Read survey.pdf. Then write deepest.md: one short paragraph that names the deepest well and its depth in metres, with a citation of the page.';
const times = {};
const timed = async (name, work) => {
  const start = performance.now();
  const value = await work();
  times[name] = `${((performance.now() - start) / 1000).toFixed(1)} s`;
  console.log(`${name}: ${times[name]}`);
  return value;
};

const desktop = await openDesktop(chromePath, { args: ['--enable-unsafe-webgpu', '--use-angle=metal'] });
const shot = (name) => process.env.SHOTS && desktop.screenshot(path.join(process.env.SHOTS, `live-${mode}-${name}.png`));
let failed = null;
try {
  await desktop.skipIntro();
  await desktop.projects();
  await desktop.click('New document');
  await (await desktop.app('notes')).sees('New research note');
  await desktop.chooseFiles('Add files to this project', [pdf]);
  await desktop.sees('survey\\.pdf');
  await desktop.click('Agent', { scope: ':has(> .os-ws-agent-btn)' });
  await until(() => desktop.has('Set up AI providers'), 'the Agent');
  if (mode === 'claude') {
    await timed('connect', () => desktop.connectClaude(key));
  } else {
    await desktop.click('Set up AI providers');
    await desktop.click('On this device', { loose: true, scope: '.os-ai-list' });
    await timed('download', async () => {
      await desktop.click('Download', { loose: true, scope: '[data-provider="local"] .os-ai-body' });
      await until(async () => (await desktop.has('Stop download')) || (await desktop.run(() => document.querySelector('.os-ai-error:not(:empty)')?.innerText)), 'the download to start', 60_000);
      let told = 0;
      await until(async () => {
        const text = await desktop.run(() => document.querySelector('[data-provider="local"] .os-ai-note')?.innerText ?? '');
        if (Date.now() - told > 20_000) { told = Date.now(); console.log(text.slice(0, 80)); }
        return !(await desktop.has('Stop download'));
      }, 'the model', 900_000);
    });
    await desktop.click('Close', { loose: true, scope: '.os-window[data-window-id="os-settings"]' });
    await until(() => desktop.has('Use the model on this device'), 'the model in the Agent');
    await desktop.click('Use the model on this device');
  }
  /** One task, up to the proposal. Returns the steps and the proposed text. */
  const ask = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 2000)); // The pane loads its last choices first.
    await desktop.run(() => {
      const scope = document.querySelector('.wb-root [data-key=scope]');
      scope.value = 'project';
      scope.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await desktop.run(() => document.querySelector('.wb-textarea').focus());
    await desktop.page.send('Input.insertText', { text: TASK });
    await timed(name, async () => {
      await desktop.click('Send', { scope: '.wb-root', timeout: 60_000 });
      if (await until(() => desktop.has('Send and start'), 'a question', 3000).catch(() => false)) await desktop.click('Send and start');
      await until(() => desktop.has('Stop', { scope: '.wb-root' }), 'the run', 30_000);
      await until(async () => !(await desktop.has('Stop', { scope: '.wb-root' })), 'the end of the run', 300_000);
    });
    console.log(await desktop.run(() => document.querySelector('.wb-main').innerText));
    await shot(name);
  };
  if (mode === 'on-device') {
    await desktop.offlineReady();
    await desktop.offline(true);
    await desktop.run(() => { document.documentElement.dataset.before = 'reload'; });
    await timed('restart without a network', async () => {
      await desktop.page.send('Page.reload');
      await until(() => desktop.run(() => !document.documentElement.dataset.before && Boolean(document.querySelector('.os-ws-agent-btn'))).catch(() => false), 'the project, offline', 30_000);
    });
    await (await desktop.app('notes')).sees('New research note');
    if (!(await desktop.has('Hide agent'))) await desktop.click('Agent', { scope: ':has(> .os-ws-agent-btn)' });
  }
  await ask(mode === 'on-device' ? 'task, offline, with loading the model' : 'task');
  await desktop.click('Review', { loose: true, scope: '.wb-tabs' });
  await until(() => desktop.has('Apply', { loose: true, scope: '.wb-root' }), 'a proposal to review');
  await shot('review');
  await desktop.click('Apply', { loose: true, scope: '.wb-root' });
  const text = await until(() => desktop.run(async () => {
    const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
    const fs = createFs(await openStorage());
    for (const folder of await fs.list('/Projects')) for (const file of await fs.list(folder.path)) if (file.name === 'deepest.md') return (await fs.readFile(file.path)).content;
    return null;
  }), 'the applied file');
  console.log(`\ndeepest.md:\n${text}\n`);
  console.log(`names the right depth (20.25): ${/20\.25/.test(text) ? 'yes' : 'NO'}`);
  console.log(`cites the PDF with a link: ${/phy-doc:/.test(text) ? 'yes' : 'no'}`);
  console.log(`names the right page (2): ${/#page=2\b|\bpage 2\b|\bp\. ?2\b/i.test(text) ? 'yes' : 'NO'}`);
  if (!/20\.25/.test(text) || !/\]\(phy-doc:[^)]*survey\.pdf#page=2\)/i.test(text)) {
    throw new Error('The brief must include the correct depth and a clickable citation to survey.pdf page 2.');
  }
  if (mode === 'on-device') { // Still without a network: the applied file and the open tabs are there after a restart.
    await desktop.click('deepest.md');
    await desktop.click('survey.pdf');
    await desktop.click('Split view');
    await desktop.run(() => { document.documentElement.dataset.before = 'reload'; });
    await desktop.page.send('Page.reload');
    const tabs = await until(() => desktop.run(() => !document.documentElement.dataset.before && [...document.querySelectorAll('[role="tablist"] [role="tab"]')].map((tab) => tab.textContent.trim())).then((list) => list && list.includes('survey.pdf') && list, () => null), 'the tabs, offline', 20_000).catch((err) => { throw new Error(`After the restart: ${err.message}`); });
    console.log(`tabs after a restart without a network: ${tabs.join(', ')}`);
    await shot('restarted offline');
  }
} catch (error) {
  failed = error;
  await shot('failed');
} finally {
  await desktop.close();
}
if (failed) { console.error(failed); process.exit(1); }
