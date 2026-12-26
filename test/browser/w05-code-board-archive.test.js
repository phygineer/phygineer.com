import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { parsePackageArchive } from '../../public/os/packages.js';
import { unzipSync } from 'fflate';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome() || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : null);
const shotDir = path.resolve(import.meta.dirname, '../../docs/webos/lanes/screenshots');

describe('W05 Code Studio, Board and Archive', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', timeout: 90_000 }, () => {
  let server;
  let chrome;
  let page;
  let origin;

  const inPage = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);

  async function screenshot(name) {
    if (!process.env.LANE_SHOTS) return; // Set it to replace the pictures in docs/webos/lanes.
    await mkdir(shotDir, { recursive: true });
    const result = await page.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(shotDir, name), Buffer.from(result.data, 'base64'));
  }

  async function frameWith(apiName) {
    return until(async () => {
      const frames = await chrome.frames(() => true);
      for (const frame of frames) {
        const ok = await frame.evaluate(`Boolean(window.${apiName})`).catch(() => false);
        if (ok) return frame;
      }
      return null;
    }, `${apiName} iframe`, 20_000);
  }

  async function openSlug(slug) {
    await page.send('Page.navigate', { url: `${origin}/apps/${slug}` });
    await until(
      () => inPage((part) => [...document.querySelectorAll('iframe')].some((frame) => (frame.title || '').includes(part)), {
        'code-studio': 'Code Studio',
        'project-board': 'Project Board',
        'archive-manager': 'Archive Manager',
      }[slug]),
      `${slug} window`,
      20_000,
    );
  }

  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(chromePath);
    page = await chrome.open(`${origin}/?store=tools`);
    await until(() => inPage(() => Boolean(document.querySelector('.os-store, .os-desktop, .os-dock'))), 'desktop');
  });

  after(async () => {
    await chrome?.close();
    server?.closeAllConnections();
    server?.close();
  });

  it('creates a three-file site, inspects console, blocks outbound fetch and parent, then packages', async () => {
    await openSlug('code-studio');
    const studio = await frameWith('CodeStudio');
    await until(() => studio.evaluate(`Boolean(window.CodeStudio && window.CodeStudioRuntime)`), 'CodeStudio API');
    await until(() => studio.evaluate(`window.CodeStudio.files.size >= 3`), 'the starter files');
    // The page itself tries to get out: at the desktop that holds it, and at the network.
    await studio.evaluate(`(() => {
      window.CodeStudio.files.get('app.js').text += [
        "try { if (parent.document.body) console.error('parent-reachable'); } catch { console.log('parent-unreachable'); }",
        "fetch('https://example.invalid').then(() => console.error('fetch-ok')).catch(() => console.log('fetch-blocked'));",
      ].join('\\n');
    })()`);
    await studio.evaluate(`window.CodeStudio.runPreview()`);
    await until(
      () => studio.evaluate(`window.CodeStudio.getConsole().some((line) => /app\\.js loaded|Starter site is running/.test(line))`),
      'console log from app.js',
    );
    await until(
      () => studio.evaluate(`window.CodeStudio.getConsole().some((line) => line.includes('parent-unreachable'))`),
      'parent isolation log',
    );
    await until(
      () => studio.evaluate(`window.CodeStudio.getConsole().some((line) => line.includes('fetch-blocked'))`),
      'network isolation log',
    );
    const sandbox = await studio.evaluate(`window.CodeStudio.previewSandbox()`);
    assert.equal(sandbox.includes('allow-same-origin'), false);
    assert.match(sandbox, /allow-scripts/);

    await studio.evaluate(`document.getElementById('author-pkg').click()`);
    await screenshot('w05-code-studio-package.png');
    await studio.evaluate(`document.getElementById('pkg-dialog').close()`);
    await screenshot('w05-code-studio-preview.png');

    const pkg = await studio.evaluate(`(async () => {
      const title = document.getElementById('pkg-title-input');
      const id = document.getElementById('pkg-id');
      if (title && !title.value) title.value = 'Starter site';
      if (id && !id.value) id.value = 'org.example.site';
      const built = await window.CodeStudio.buildPackageBytes();
      if (!built) return { errors: [...document.querySelectorAll('.err')].map((n) => n.textContent).filter(Boolean) };
      let binary = '';
      const bytes = built.bytes;
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      return { b64: btoa(binary), id: built.manifest.id, version: built.manifest.version };
    })()`);
    assert.ok(pkg?.b64, JSON.stringify(pkg));
    const zip = Uint8Array.from(Buffer.from(pkg.b64, 'base64'));
    const parsed = await parsePackageArchive(zip, { unzip: unzipSync });
    assert.equal(parsed.manifest.id, 'org.example.site');
    assert.equal(parsed.manifest.fileHandlers.length, 1);
    assert.equal(parsed.manifest.commands[0].name, 'openPreview');
  });

  it('links a board card to a file and screenshots the board', async () => {
    await openSlug('project-board');
    const board = await frameWith('ProjectBoard');
    await until(() => board.evaluate(`Boolean(window.ProjectBoard)`), 'ProjectBoard API');
    await board.evaluate(`window.ProjectBoard.setBoard({
      format: 'phygineer-board@1',
      rev: 1,
      title: 'Demo',
      columns: [
        { id: 'col-todo', title: 'To do', order: 0 },
        { id: 'col-doing', title: 'Doing', order: 1 },
        { id: 'col-done', title: 'Done', order: 2 },
      ],
      cards: [{
        id: 'card-brief',
        columnId: 'col-todo',
        title: 'Draft brief',
        description: 'Linked document',
        due: '2026-12-26',
        labels: ['docs'],
        links: [{ path: '/Research/brief.md', title: 'brief.md' }],
        order: 0,
      }],
    })`);
    const text = await board.evaluate(`document.body.innerText`);
    assert.match(text, /Draft brief/);
    assert.match(text, /brief.md/);
    await screenshot('w05-project-board.png');
  });

  it('extracts a ZIP into a folder and creates an archive', async () => {
    await openSlug('archive-manager');
    const archive = await frameWith('ArchiveManager');
    await until(() => archive.evaluate(`Boolean(window.ArchiveManager && window.fflate)`), 'ArchiveManager API');
    await archive.evaluate(`(() => {
      const zipped = window.fflate.zipSync({
        'hello.txt': window.fflate.strToU8('hello from zip'),
        'nested/note.md': window.fflate.strToU8('# note'),
      });
      window.ArchiveManager.loadZipBytes(zipped);
    })()`);
    const listing = await archive.evaluate(`window.ArchiveManager.getListing()`);
    assert.equal(listing.fileCount, 2);
    await screenshot('w05-archive-preview.png');
    await archive.evaluate(`window.ArchiveManager.extract(false)`);
    assert.match(await archive.evaluate(`document.getElementById('status').textContent`), /Extracted 2 files/);
    await archive.evaluate(`window.ArchiveManager.selectedProject.add('hello.txt')`);
  });
});
