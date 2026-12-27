/*
 * Times the desktop the way a person waits for it. Prints JSON.
 *   CHROME_PATH=<chrome> node scripts/measure-release.mjs
 * Large files are timed by test/browser/storage-recovery.test.js, model setup by live-agent-check.mjs.
 */
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { findChrome, until } from '../test/browser/chrome.mjs';
import { openDesktop } from '../test/browser/desktop.mjs';

const RUNS = 7;
const FILES = 1000;
const chromePath = findChrome();
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const summary = (list) => ({ median: Math.round(median(list)), min: Math.round(Math.min(...list)), max: Math.round(Math.max(...list)) });
const fixture = (name) => fileURLToPath(new URL(`../test/fixtures/demo/${name}`, import.meta.url));

const results = {
  date: new Date().toISOString(),
  machine: `${os.cpus()[0].model}, ${os.cpus().length} cores, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.type()} ${os.release()}`,
  chrome: execFileSync(chromePath, ['--version']).toString().trim(),
  loadAverage: os.loadavg().map((n) => Number(n.toFixed(1))),
  unit: 'ms',
};

/** Navigate and wait inside the page, frame by frame, until `ready` holds. Time since navigation began. */
async function launch(desktop, ready) {
  await desktop.run(() => { document.documentElement.dataset.before = '1'; });
  await desktop.page.send('Page.reload');
  return until(() => desktop.page.evaluate(`document.documentElement.dataset.before ? null : new Promise((done) => {
    const look = () => ((${ready})() ? done(performance.now()) : requestAnimationFrame(look));
    look();
  })`).catch(() => null), 'the desktop', 30_000);
}

const first = [];
for (let i = 0; i < 3; i += 1) {
  const desktop = await openDesktop(chromePath);
  first.push(await desktop.run(() => performance.getEntriesByType('paint').find((entry) => entry.name === 'first-contentful-paint')?.startTime ?? NaN));
  await desktop.close();
}
results.firstVisitFirstPaint = summary(first);

const desktop = await openDesktop(chromePath);
try {
  await desktop.skipIntro();
  await desktop.offlineReady();
  const home = () => document.documentElement.dataset.started === 'true' && Boolean(document.querySelector('.os-dock')?.checkVisibility());
  results.launchToHome = summary(await Array.fromAsync({ length: RUNS }, () => launch(desktop, home)));

  await desktop.projects();
  await desktop.click('New document');
  await (await desktop.app('notes')).sees('New research note');
  await desktop.chooseFiles('Add files to this project', [fixture('survey.pdf'), fixture('sites.csv')]);
  await desktop.click('survey.pdf');
  await desktop.app('pdf-studio');
  await desktop.click('Split view');
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const restored = () => {
    const frames = [...document.querySelectorAll('.os-tab-frame iframe')].filter((frame) => frame.checkVisibility());
    return frames.length === 2 && frames.every((frame) => frame.dataset.phyKit === 'true');
  };
  results.restoreProjectWithTwoAppsSideBySide = summary(await Array.fromAsync({ length: RUNS }, () => launch(desktop, restored)));

  const root = await desktop.run(async (count) => {
    const [{ openStorage }, { createFs }, { createWorkspaces }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js'), import('/os/workspaces.js')]);
    const store = await openStorage();
    const fs = createFs(store);
    const [folder] = (await createWorkspaces({ store, broadcast: null })).getActive().roots;
    const words = 'well depth survey region sample reading water level north south east west pump filter'.split(' ');
    for (let i = 0; i < count; i += 1) {
      const text = Array.from({ length: 300 }, (_, n) => words[(i * 7 + n * 3) % words.length]).join(' ');
      await fs.writeFile(`${folder}/bulk/note ${i}.md`, `# Note ${i}\n\n${text} marker${i}x\n`, { createParents: true });
    }
    return folder;
  }, FILES);
  results.launchWithThousandFiles = summary(await Array.fromAsync({ length: 3 }, () => launch(desktop, restored)));
  const search = [];
  for (const n of [3, 250, 500, 750, 999]) {
    await desktop.click('Search', { scope: '.os-dock' });
    await until(() => desktop.run(() => document.activeElement?.matches('.os-search-box') && document.activeElement.value === ''), 'an empty search field');
    // Chrome may deliver typing before a script sent earlier, so the clock is in place before the typing.
    await desktop.run(() => { globalThis.typedAt = 0; document.addEventListener('input', () => { globalThis.typedAt = performance.now(); }, { once: true, capture: true }); });
    await desktop.page.send('Input.insertText', { text: `marker${n}x` });
    search.push(await desktop.run((name) => new Promise((done, reject) => {
      const limit = setTimeout(() => reject(new Error(`${name} was not found`)), 20_000);
      const look = () => {
        const row = [...document.querySelectorAll('.os-search-row')].some((item) => item.textContent.includes(name));
        if (row) { clearTimeout(limit); done(performance.now() - globalThis.typedAt); } else requestAnimationFrame(look);
      };
      look();
    }), `note ${n}.md`));
    await desktop.key('Escape');
    await until(() => desktop.run(() => !document.querySelector('.os-search-overlay')), 'search to close');
  }
  results.searchContentsOfThousandFiles = summary(search);
  results.project = { files: FILES, root: root.split('/')[1] };
} finally {
  await desktop.close();
}
console.log(JSON.stringify(results, null, 2));
