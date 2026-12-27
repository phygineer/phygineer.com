/*
 * Upgrading for real: the previous release and this one take turns on one address, in one browser profile.
 * The old code comes from git, so a shallow clone skips this.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { CACHE_VERSION } from '../../public/os/cache.js';
import { findChrome, launchChrome, until } from './chrome.mjs';
import { driver, startServer } from './desktop.mjs';

const PREVIOUS = '28ca6bc';
const repo = fileURLToPath(new URL('../../', import.meta.url));
const chromePath = findChrome();
const known = spawnSync('git', ['cat-file', '-e', `${PREVIOUS}^{commit}`], { cwd: repo }).status === 0;
const skip = !chromePath ? 'set CHROME_PATH to run browser tests' : !known && `needs commit ${PREVIOUS}`;

describe('Upgrade from the previous release', { skip }, () => {
  it('keeps files and projects, online and then offline', { timeout: 80_000 }, async (t) => {
    const old = await mkdtemp(path.join(tmpdir(), 'phygineer-old-'));
    let server;
    let chrome;
    let desktop;
    try {
      execFileSync('tar', ['-x', '-C', old], { input: execFileSync('git', ['archive', PREVIOUS], { cwd: repo, maxBuffer: 1 << 30 }) });
      await symlink(path.join(repo, 'node_modules'), path.join(old, 'node_modules'));
      const { createApp: createOldApp } = await import(pathToFileURL(path.join(old, 'src/app.js')));
      server = await startServer(createOldApp());
      const { origin } = server;
      chrome = await launchChrome(chromePath);
      const page = await chrome.open(`${origin}/?store=tools`);
      desktop = driver(page, () => chrome);
      const ready = () => until(() => desktop.run(() => document.readyState === 'complete' && Boolean(document.querySelector('.os-store'))).catch(() => false), 'the desktop', 20_000);
      await ready();
      assert.equal(await desktop.run(async () => (await import('/os/cache.js')).CACHE_VERSION.split('-')[0]), 'v19', 'this is the old release');
      await desktop.run(async () => {
        const [{ openStorage }, { createFs }, { createWorkspaces }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js'), import('/os/workspaces.js')]);
        const store = await openStorage();
        const fs = createFs(store);
        await fs.writeFile('/Projects/Wells/notes.md', '# Wells\n\nWritten in the old release.\n', { createParents: true });
        await fs.writeFile('/Projects/Wells/sites.csv', 'site,depth\nNorth,12\n');
        const workspaces = await createWorkspaces({ store });
        const { id } = await workspaces.create({ name: 'Wells', roots: ['/Projects/Wells'] });
        await workspaces.setActive?.(id);
      });
      await desktop.offlineReady();
      await server.close();

      server = await startServer(undefined, Number(new URL(origin).port));
      await page.send('Page.navigate', { url: `${origin}/` });
      // The old copy answers first, from its cache, and fetches the new release behind it.
      const started = Date.now();
      await until(() => desktop.run(async (release) => (await caches.keys()).some((key) => key.includes(`shell-${release}`)) && (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated' && !(await caches.keys()).some((key) => key.includes('shell-v19')), CACHE_VERSION).catch(() => false), 'the new release to be fetched', 40_000);
      t.diagnostic(`new release ready after ${Date.now() - started} ms`);
      await page.send('Page.navigate', { url: `${origin}/` });
      await until(() => desktop.run(() => Boolean(document.querySelector('.os-dock') && document.documentElement.dataset.started)).catch(() => false), 'the new desktop', 20_000);
      await desktop.skipIntro();
      await desktop.projects();
      await desktop.sees('Wells');
      assert.equal(await desktop.fileText('/Projects/Wells/notes.md'), '# Wells\n\nWritten in the old release.\n');
      await desktop.click('Open project Wells');
      await desktop.click('notes.md');
      await (await desktop.app('notes')).sees('Written in the old release.');
      if (process.env.WEBOS_SHOTS) await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'upgrade.png'));

      await desktop.offlineReady();
      await server.close();
      server = null;
      await desktop.run(() => { document.documentElement.dataset.before = 'reload'; });
      await page.send('Page.reload');
      await until(() => desktop.run(() => !document.documentElement.dataset.before && Boolean(document.querySelector('[role="tablist"] [role="tab"]'))).catch(() => false), 'the project, offline', 20_000);
      await (await desktop.app('notes')).sees('Written in the old release.');
    } catch (error) {
      if (process.env.WEBOS_SHOTS && desktop) await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'failed-upgrade.png'));
      throw error;
    } finally {
      await chrome?.close();
      await server?.close();
      await rm(old, { recursive: true, force: true });
    }
  });
});
