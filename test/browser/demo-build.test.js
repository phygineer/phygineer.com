/* Release demo 3, Build: edit a site in a project, preview it, and package it, through the visible desktop. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { findChrome, sleep, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';

const chromePath = findChrome();
const fixture = (name) => fileURLToPath(new URL(`../fixtures/demo/${name}`, import.meta.url));
const shot = (desktop, name) => process.env.WEBOS_SHOTS && desktop.screenshot(path.join(process.env.WEBOS_SHOTS, name));

async function buildProject(files, use) {
  const desktop = await openDesktop(chromePath);
  try {
    await desktop.skipIntro();
    await desktop.click('New document');
    await (await desktop.app('notes')).sees('New research note');
    await desktop.chooseFiles('Add files to this project', files.map(fixture));
    const root = await desktop.run(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      return (await createWorkspaces({ store: await openStorage(), broadcast: null })).getActive().roots[0];
    });
    await use({ desktop, root, text: (name) => desktop.fileText(`${root}/${name}`) });
  } catch (error) {
    if (process.env.WEBOS_SHOTS) await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'failed-build.png'));
    throw error;
  } finally {
    await desktop.close();
  }
}
const SITE = ['code-bundle/index.html', 'code-bundle/style.css', 'code-bundle/app.js'];

describe('Build demo', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 3 }, () => {
  it('edits three project files, previews them with a console, and packages only the site', () => buildProject(SITE, async ({ desktop, root, text }) => {
    await desktop.click('index.html');
    const studio = await desktop.app('code-studio');
    await until(() => studio.run(() => CodeStudio.home()?.kind === 'folder' && CodeStudio.activePath() === 'index.html'), 'the project in Code Studio');
    assert.deepEqual(await studio.run(() => [...CodeStudio.files.keys()].sort()), ['app.js', 'brief.md', 'index.html', 'style.css']);

    await studio.type('.cm-content', '\n<!-- edited page -->');
    await studio.click('style.css');
    await studio.type('.cm-content', '\n/* edited style */');
    await studio.click('app.js');
    await studio.type('.cm-content', "\nconsole.log('edited script runs');\nnull.missing;\n");
    await desktop.click('Save');
    await until(async () => /edited script/.test(await text('app.js')), 'the save');
    assert.match(await text('index.html'), /edited page/);
    assert.match(await text('style.css'), /edited style/);
    assert.equal(await desktop.fileText('/apps/code-studio/index.html'), null, 'nothing is written to a private copy');

    await desktop.click('Preview');
    await until(() => studio.run(() => CodeStudio.getConsole().some((line) => line.includes('edited script runs'))), 'the page’s message');
    await until(() => studio.run(() => CodeStudio.getConsole().some((line) => /app\.js:\d+.*null/.test(line))), 'the error with its file and line');
    await shot(desktop, 'build-preview.png');

    await desktop.click('Package…');
    await until(() => studio.run(() => /app\.js/.test(document.getElementById('pkg-files').textContent)), 'the file list');
    assert.equal(await studio.run(() => document.getElementById('pkg-files').textContent.includes('brief.md')), false, 'project notes stay out');
    await studio.click('Save package in Files');
    await until(async () => (await text('org.example.site-1.0.0.zip'))?.startsWith('PK'), 'the package');
    assert.equal(root.startsWith('/'), true);
  }));

  it('never replaces a version saved somewhere else, or the files of an earlier visit', () => buildProject(SITE, async ({ desktop, root, text }) => {
    await desktop.click('app.js');
    const studio = await desktop.app('code-studio');
    await until(() => studio.run(() => CodeStudio.activePath() === 'app.js'), 'the file');
    await studio.type('.cm-content', '\n// mine');
    await desktop.writeElsewhere(`${root}/app.js`, '// theirs\n');
    await sleep(600);
    await desktop.click('Save');
    await until(() => studio.run(() => !document.getElementById('conflict').hidden), 'the conflict message');
    assert.equal(await text('app.js'), '// theirs\n');
    await studio.click('Save mine as a copy');
    await until(async () => /\/\/ mine/.test(await text('app (mine).js') ?? ''), 'the copy');
    assert.equal(await text('app.js'), '// theirs\n');

    // Code Studio by itself keeps its own site between visits.
    for (const visit of [1, 2]) {
      await desktop.goto('/apps/code-studio');
      const own = await desktop.app('code-studio');
      await until(() => own.run(() => CodeStudio.home()?.kind === 'own' && CodeStudio.files.size >= 3), 'its own site');
      if (visit === 1) {
        await own.type('.cm-content', '\n<!-- kept -->');
        await own.run(() => CodeStudio.saveAll());
      } else assert.match(await own.run(() => CodeStudio.files.get('index.html').text), /<!-- kept -->/);
    }
  }));

  it('opens a ZIP and a board from the project and saves into the project', () => buildProject(['code-bundle.zip'], async ({ desktop, root, text }) => {
    await desktop.click('code-bundle.zip');
    const archive = await desktop.app('archive-manager');
    await until(() => archive.run(() => ArchiveManager.getListing()?.fileCount > 0), 'the ZIP listing');
    for (let i = 0; i < 2; i += 1) {
      await archive.run(() => ArchiveManager.extract(false));
      assert.match(await archive.run(() => document.getElementById('status').textContent), /^Extracted 3 files into code-bundle/);
    }
    const [name] = await archive.run(() => ArchiveManager.getListing().entries.map((entry) => entry.path).filter((entry) => entry.endsWith('index.html')));
    assert.match(await text(`code-bundle/${name}`), /<html/);
    assert.match(await text(`code-bundle/${name.replace('.html', ' (2).html')}`), /<html/, 'a second extract does not replace the first');

    const at = (columnId) => JSON.stringify({ format: 'phygineer-board@1', title: 'Plan', columns: ['a', 'b'].map((id, order) => ({ id: `col-${id}`, title: id, order })), cards: [{ id: 'card-1', columnId, title: 'Write the brief', links: [{ path: 'brief.md' }], labels: [], order: 0 }] });
    await desktop.writeElsewhere(`${root}/Plan.phyboard`, at('col-a'));
    await desktop.click('Plan.phyboard');
    const board = await desktop.app('project-board');
    await board.sees('Write the brief');
    await board.run(() => document.querySelector('.card').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    await until(async () => JSON.parse(await text('Plan.phyboard')).cards[0].columnId === 'col-b', 'the move in the project file');
    await board.click('brief.md');
    await until(() => desktop.run(() => [...document.querySelectorAll('.os-tab-frame:not([hidden])')].some((el) => el.getAttribute('aria-label') === 'brief.md')), 'the linked note in front');
  }));
});
