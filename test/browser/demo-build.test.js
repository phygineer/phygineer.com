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
    await desktop.projects();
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
/** Code Studio by itself. The project's may be open too, and counts as "own" for a moment while it starts, so choose until it has settled. */
const ownStudio = (desktop, atLeast) => until(async () => {
  const own = await desktop.app('code-studio', () => globalThis.CodeStudio?.home()?.kind === 'own');
  return await own.run((n) => CodeStudio.home()?.kind === 'own' && CodeStudio.activePath() === 'index.html' && CodeStudio.files.size >= n, atLeast) && own;
}, 'Code Studio with its own site');
const SITE = ['code-bundle/index.html', 'code-bundle/style.css', 'code-bundle/app.js'];

describe('Build demo', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 3 }, () => {
  it('edits three project files, previews them with a console, and packages only the site', () => buildProject(SITE, async ({ desktop, root, text }) => {
    await desktop.click('index.html');
    const studio = await desktop.app('code-studio');
    await until(() => studio.run(() => globalThis.CodeStudio?.home()?.kind === 'folder' && CodeStudio.activePath() === 'index.html'), 'the project in Code Studio');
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
    await until(() => studio.run(() => globalThis.CodeStudio?.getConsole().some((line) => line.includes('edited script runs'))), 'the page’s message');
    await until(() => studio.run(() => globalThis.CodeStudio?.getConsole().some((line) => /app\.js:\d+.*null/.test(line))), 'the error with its file and line');
    await shot(desktop, 'build-preview.png');

    await desktop.click('Package…');
    await until(() => studio.run(() => /app\.js/.test(document.getElementById('pkg-files').textContent)), 'the file list');
    assert.equal(await studio.run(() => document.getElementById('pkg-files').textContent.includes('brief.md')), false, 'project notes stay out');
    await studio.click('Save package in Files');
    await until(async () => (await text('org.example.site-1.0.0.zip'))?.startsWith('PK'), 'the package');
    assert.equal(root.startsWith('/'), true);
  }));

  it('installs what was built, opens a project file through it, updates it and rolls back', () => buildProject(SITE, async ({ desktop, root, text }) => {
    await desktop.writeElsewhere(`${root}/wells.reading`, '12.5\n8\n20.25\n');
    await desktop.click('app.js');
    const studio = await desktop.app('code-studio');
    await until(() => studio.run(() => globalThis.CodeStudio?.activePath() === 'app.js'), 'the file');
    const write = async (version) => {
      await studio.run((v) => {
        CodeStudio.files.get('app.js').text = `
          const count = async (handle) => { const { bytes } = await Phy.documents.read(handle); return new TextDecoder().decode(bytes).trim().split('\\n').length; };
          document.querySelector('h1').textContent = 'Readings ${v}';
          Phy.documents.onOpen(async (file) => { document.getElementById('count').textContent = file.name + ' has ' + await count(file.handle) + ' readings'; });
          Phy.commands.register('count', async (_params, { document: file }) => ({ readings: await count(file.handle) }));`;
      }, version);
      await desktop.click('Save');
      await until(async () => (await text('app.js')).includes(`Readings ${version}`), 'the save');
      await desktop.click('Package…');
      await studio.run((v) => {
        for (const [id, value] of Object.entries({ 'pkg-title-input': 'Readings', 'pkg-id': 'org.example.readings', 'pkg-version': v, 'pkg-mime': 'text/x-reading', 'pkg-ext': '.reading', 'pkg-cmd-id': 'count', 'pkg-cmd-title': 'Count readings' })) document.getElementById(id).value = value;
      }, version);
      await studio.click('Install…');
    };
    await write('1.0.0');
    await desktop.sees('Install Readings\\?');
    await shot(desktop, 'build-install.png');
    await desktop.click('Install', { scope: '.os-modal' });
    await desktop.sees('Installed Readings');

    /** What the installed app shows: it runs in a frame of its own inside its window or tab. */
    const shows = (pattern) => until(async () => {
      for (const frame of await desktop.chrome.frames()) {
        const { frameTree } = await frame.send('Page.getFrameTree');
        for (const { frame: inner } of frameTree.childFrames ?? []) {
          const { executionContextId } = await frame.send('Page.createIsolatedWorld', { frameId: inner.id });
          const { result } = await frame.send('Runtime.evaluate', { expression: 'document.body.innerText', contextId: executionContextId, returnByValue: true });
          if (pattern.test(result.value)) return true;
        }
      }
      return false;
    }, `the installed app to show ${pattern}`);
    await desktop.click('Projects', { scope: '.os-dock' });
    await desktop.click('wells.reading');
    await shows(/Readings 1\.0\.0[\s\S]*wells\.reading has 3 readings/);
    await shot(desktop, 'build-handler.png');

    // From here on there is no site to reach: the command, the update and the rollback need none.
    await desktop.offlineReady();
    await desktop.stopServer();
    await desktop.click('Library', { scope: '.os-dock' });
    await desktop.click('Installed', { loose: true, scope: '.os-lib-nav' });
    await desktop.click('Details of Readings');
    await desktop.click('Run Count readings');
    await desktop.click('Run', { scope: '.os-modal' });
    await until(() => desktop.run(() => /"readings": 3/.test(document.querySelector('.os-lib-result')?.textContent)), 'the answer of the command');
    await shot(desktop, 'build-command.png');
    await desktop.click('Close', { scope: '.os-modal' });
    await desktop.click('Projects', { scope: '.os-dock' });

    await desktop.click('app.js', { scope: '[role="tablist"]' });
    await write('1.1.0');
    await desktop.sees('Update Readings');
    await desktop.click('Update', { scope: '.os-modal' });
    await desktop.sees('Updated Readings to 1.1.0');
    await desktop.click('Projects', { scope: '.os-dock' });
    await desktop.click('wells.reading', { scope: '[role="tablist"]' });
    await shows(/Readings 1\.1\.0[\s\S]*has 3 readings/);

    await desktop.click('Library', { scope: '.os-dock' });
    await desktop.click('Roll back to 1.0.0…');
    await desktop.click('Roll back', { scope: '.os-modal' });
    await desktop.sees('back at version 1.0.0');
    await desktop.click('Projects', { scope: '.os-dock' });
    await shows(/Readings 1\.0\.0[\s\S]*has 3 readings/);
  }));

  it('puts no starter files into a project opened while its own site is still being made', () => buildProject(SITE, async ({ desktop, root, text }) => {
    await desktop.click('style.css');
    const studio = await desktop.app('code-studio');
    await until(() => studio.run(() => globalThis.CodeStudio?.activePath() === 'style.css'), 'the file');
    for (let i = 0; i < 3; i += 1) {
      // The race itself: a starter that has begun, then a project file.
      await studio.run(async () => {
        CodeStudio.home().api = { ...CodeStudio.home().api, write: () => new Promise((done) => setTimeout(() => done({ rev: 'slow' }), 60)) };
        const making = CodeStudio.createStarter();
        document.getElementById('open-folder').click();
        await making;
      });
      await until(() => studio.run(() => globalThis.CodeStudio?.files.size === 4), 'the project again');
    }
    assert.equal(await text('styles.css'), null);
    assert.equal(root.startsWith('/'), true);
  }));

  it('keeps a file that is saved while the folder is being listed', () => buildProject(SITE, async ({ desktop }) => {
    await desktop.click('style.css');
    const studio = await desktop.app('code-studio');
    await until(() => studio.run(() => globalThis.CodeStudio?.files.size === 4), 'the project');
    await sleep(500);
    const kept = await studio.run(async () => {
      const home = CodeStudio.home();
      const { api } = home;
      let arrive;
      const asked = new Promise((begun) => {
        // The first list is read, and held back until a new file has been saved. Later ones of the project never come.
        home.api = { ...api, list: async (path) => {
          home.api = { ...api, list: (folder) => (folder ? api.list(folder) : new Promise(() => {})) };
          const items = await api.list(path);
          const held = new Promise((done) => { arrive = done; });
          begun();
          await held;
          return items;
        } };
      });
      window.dispatchEvent(new MessageEvent('message', { source: window.parent, data: { phy: 'fs.changed' } }));
      await asked;
      await CodeStudio.createStarter();
      arrive();
      await new Promise((done) => setTimeout(done, 50));
      return CodeStudio.files.has('styles.css');
    });
    assert.equal(kept, true);
  }));

  it('finishes a starter site that was cut off, and leaves a site of your own alone', () => buildProject([], async ({ desktop }) => {
    const { STARTER_FILES } = await import('../../builtin-sims/code-studio/template.js');
    const at = (name) => `/apps/code-studio/${name}`;
    const open = async (count) => {
      await desktop.goto('/apps/code-studio');
      const own = await desktop.app('code-studio', () => globalThis.CodeStudio?.home()?.kind === 'own'); // The project's may be open too.
      await until(() => own.run((n) => globalThis.CodeStudio?.home()?.kind === 'own' && CodeStudio.activePath() && CodeStudio.files.size === n, count), `${count} files`);
    };
    await desktop.run(async () => {
      const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
      await createFs(await openStorage()).mkdir('/apps/code-studio', { parents: true });
    });
    await desktop.writeElsewhere(at('app.js'), STARTER_FILES['app.js']);
    await open(3);
    assert.equal(await desktop.fileText(at('index.html')), STARTER_FILES['index.html']);
    await desktop.run(async (names) => {
      const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
      const fs = createFs(await openStorage());
      for (const name of names) await fs.remove(name);
    }, [at('index.html'), at('styles.css')]);
    await desktop.writeElsewhere(at('app.js'), 'mine();\n');
    await open(1);
    assert.equal(await desktop.fileText(at('index.html')), null);
  }));

  it('never replaces a version saved somewhere else, or the files of an earlier visit', () => buildProject(SITE, async ({ desktop, root, text }) => {
    await desktop.click('app.js');
    const studio = await desktop.app('code-studio');
    await until(() => studio.run(() => globalThis.CodeStudio?.activePath() === 'app.js'), 'the file');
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
      const own = await ownStudio(desktop, 3);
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
    await sleep(500); // Let the list settle, so that only the notice from the other tab can redraw it.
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
