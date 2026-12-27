/* Release demo 1, Research: sources, citations and edits that survive, through the visible desktop. */
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { findChrome, sleep, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';
import { testExtension } from './extension.mjs';

const chromePath = findChrome();
const fixture = (name) => fileURLToPath(new URL(`../fixtures/demo/${name}`, import.meta.url));

/** A new project made from Home, with the survey PDF added from the computer. */
async function researchProject(use, options) {
  const desktop = await openDesktop(chromePath, options);
  try {
    await desktop.skipIntro();
    await desktop.projects();
    await desktop.click('New document');
    const notes = await desktop.app('notes');
    await notes.sees('New research note');
    await desktop.chooseFiles('Add files to this project', [fixture('survey.pdf')]);
    const root = await desktop.run(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createWorkspaces } = await import('/os/workspaces.js');
      return (await createWorkspaces({ store: await openStorage(), broadcast: null })).getActive().roots[0];
    });
    await use(desktop, notes, root);
  } catch (error) {
    if (process.env.WEBOS_SHOTS) await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'failed-research.png'));
    throw error;
  } finally {
    await desktop.close();
  }
}

/** The studio says "page 1" before it has a file, so go to page 2 and back to be sure the PDF is there. */
async function pdfShown(pdf) {
  for (const page of [2, 1]) {
    await until(() => pdf.run((n) => {
      globalThis.PdfResearch?.goToPageNumber(n);
      return globalThis.PdfResearch?.currentPageNumber() === n;
    }, page), `page ${page} of the PDF`);
  }
}

describe('Research demo', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 3 }, () => {
  it('quotes a PDF into the document beside it, and the citation opens that page', () => researchProject(async (desktop, notes, root) => {
    await desktop.click('survey.pdf');
    await desktop.click('Split view');
    const pdf = await desktop.app('pdf-studio');
    await pdfShown(pdf);
    await pdf.run(async () => {
      PdfResearch.goToPageNumber(2);
      PdfResearch.setExcerpt('The east well is the deepest at 20.25 m.', 2);
      await PdfResearch.excerptActions('insert');
    });
    const saved = await until(async () => {
      const text = await desktop.fileText(`${root}/brief.md`);
      return /east well is the deepest/.test(text) && text;
    }, 'the quote in the saved document');
    assert.match(saved, /\[survey\.pdf\]\(phy-doc:survey\.pdf#page=2\)/);

    await pdf.run(() => PdfResearch.goToPageNumber(1));
    await desktop.click('Read'); // the app's own bar is drawn by the desktop
    await until(() => notes.run(() => { const link = document.querySelector('a.phy-doc'); link?.click(); return Boolean(link); }), 'the citation');
    await until(() => pdf.run(() => globalThis.PdfResearch?.currentPageNumber() === 2), 'page 2 of the PDF that is already open');
    if (process.env.WEBOS_SHOTS) { await sleep(500); await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'research-citation.png')); }
  }));

  it('drafts a cited brief with the agent, applies it after review, and comes back offline', () => researchProject(async (desktop, notes, root) => {
    const requests = await desktop.claude([
      [{ use: 'workspace_read_file', args: { path: 'brief.md' } }, { use: 'workspace_read_pdf', args: { path: 'survey.pdf', fromPage: 1, toPage: 3 } }],
      (body) => {
        const results = JSON.stringify(body.messages.at(-1));
        assert.match(results, /20\.25/, 'the model got the real text of the PDF');
        return [{ text: 'I propose a short brief.' }, { use: 'workspace_write_file', args: { path: 'brief.md', content: '# Well survey brief\n\nThe east well is the deepest at 20.25 m [Survey, page 2](phy-doc:survey.pdf#page=2).\n' } }];
      },
      [{ text: 'The brief is ready for review. The deepest well is in the east [Survey, page 2](phy-doc:survey.pdf#page=2).' }],
    ]);
    await desktop.click('survey.pdf');
    await desktop.click('Split view');
    const pdf = await desktop.app('pdf-studio');
    await pdfShown(pdf);
    await pdf.run(async () => {
      PdfResearch.setExcerpt('The east well is the deepest at 20.25 m.', 2);
      await PdfResearch.excerptActions('agent');
    });
    await until(() => desktop.run(() => /survey\.pdf/.test(document.querySelector('.os-ws-detail .wb-chips')?.innerText)), 'the excerpt in the agent beside the documents');
    await desktop.askAgent('Draft a brief about the deepest well, with citations.');
    await desktop.click('Review', { loose: true, scope: '.wb-tabs' });
    const before = await desktop.fileText(`${root}/brief.md`);
    assert.match(before, /New research note/, 'nothing is written before the review');
    await until(() => desktop.has('Apply', { loose: true, scope: '.wb-root' }), 'the proposal');
    if (process.env.WEBOS_SHOTS) await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'research-review.png'));
    await until(() => desktop.run(() => Boolean(document.querySelector('.wb-diff'))), 'the diff'); // It moves the button down.
    await desktop.click('Apply', { loose: true, scope: '.wb-root' });
    await until(async () => /deepest at 20\.25 m \[Survey/.test(await desktop.fileText(`${root}/brief.md`)), 'the applied brief');
    await until(() => notes.run(() => document.body.innerText.includes('Well survey brief')), 'the open document to show it');
    assert.equal(requests.length, 3);
    assert.match(JSON.stringify(requests[0].messages[0]), /east well is the deepest at 20\.25 m/, 'the excerpt was sent');

    await desktop.click('Chat', { scope: '.wb-tabs' });
    await desktop.click('Survey, page 2', { scope: '.wb-main' });
    await until(async () => (await desktop.app('pdf-studio')).run(() => globalThis.PdfResearch?.currentPageNumber() === 2), 'page 2 of the PDF');

    await desktop.offlineReady();
    await desktop.offline(true);
    await desktop.run(() => { document.documentElement.dataset.before = 'reload'; });
    await desktop.page.send('Page.reload');
    await until(() => desktop.run(() => !document.documentElement.dataset.before && document.querySelectorAll('[role="tablist"] [role="tab"]').length >= 2).catch(() => false), 'the tabs, offline', 20_000);
    await (await desktop.app('notes')).sees('Well survey brief');
    await (await desktop.app('pdf-studio')).run(() => document.title);
    if (process.env.WEBOS_SHOTS) { await sleep(500); await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'research-offline.png')); }
  }));

  it('clips a web page into the project, and the agent cites the clip and the PDF', async () => {
    const site = http.createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Rainfall notes</title><main><h1>Rainfall</h1><p>January had 41 mm of rain.</p></main>'));
    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${site.address().port}`;
    let folder;
    try {
      await researchProject(async (desktop, notes, root) => {
        // The person is on the page and opens the extension's popup there.
        const article = await desktop.chrome.open(`${address}/rain`);
        await until(() => article.evaluate('document.title === "Rainfall notes"'), 'the web page');
        const popupUrl = `chrome-extension://${desktop.chrome.extensionId}/popup.html`;
        const helper = await desktop.chrome.open(popupUrl);
        const tab = await until(() => helper.evaluate(`chrome.tabs.query({ url: '${address}/rain' }).then((tabs) => tabs[0]?.id)`).catch(() => null), 'its tab');
        await helper.close();
        const popup = await desktop.chrome.open(`${popupUrl}?tabId=${tab}`);
        await until(() => popup.evaluate(`(() => { const save = document.querySelector('#save'); if (!document.querySelector('#target')?.value || save.disabled) return false; save.click(); return true; })()`).catch(() => false), 'Save in the popup');
        await until(() => popup.evaluate(`document.querySelector('#status').textContent.includes('Sent to')`), 'the clip to be sent');
        await popup.close();
        const clip = await until(() => desktop.run(async (at) => {
          const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
          return (await createFs(await openStorage()).list(at).catch(() => []))[0]?.name;
        }, `${root}/Inbox`), 'the clip in the inbox of the project');
        await desktop.projects();
        await desktop.sees('Capture inbox \\(1\\)|1 (item|clip|capture)|Rainfall notes');
        await desktop.click('Projects', { scope: '.os-dock' });

        const cite = (name, page) => `phy-doc:${encodeURIComponent(name)}${page ? `#page=${page}` : ''}`;
        await desktop.claude([
          [{ use: 'workspace_read_file', args: { path: `Inbox/${clip}` } }, { use: 'workspace_read_pdf', args: { path: 'survey.pdf', fromPage: 2, toPage: 2 } }, { use: 'workspace_read_file', args: { path: 'brief.md' } }],
          (body) => {
            const results = JSON.stringify(body.messages.at(-1));
            assert.match(results, /41 mm of rain/, 'the model got the clip');
            assert.ok(results.includes(`${address}/rain`), 'with the address it came from');
            assert.match(results, /20\.25/, 'and the PDF');
            return [{ use: 'workspace_write_file', args: { path: 'brief.md', content: `# Brief\n\nJanuary had 41 mm of rain [Rainfall notes](${cite(`Inbox/${clip}`)}). The east well is 20.25 m deep [Survey, page 2](${cite('survey.pdf', 2)}).\n` } }];
          },
          [{ text: 'Ready for review.' }],
        ]);
        await desktop.click('Agent', { scope: ':has(> .os-ws-agent-btn)' });
        await desktop.askAgent('Draft a brief from the clip and the survey, with citations.');
        await desktop.click('Review', { loose: true, scope: '.wb-tabs' });
        await until(() => desktop.run(() => Boolean(document.querySelector('.wb-diff'))), 'the diff'); // It moves the button down.
        await desktop.click('Apply', { loose: true, scope: '.wb-root' });
        await until(async () => /41 mm of rain \[Rainfall/.test(await desktop.fileText(`${root}/brief.md`)), 'the applied brief');
        await desktop.click('Read');
        await until(() => notes.run(() => { const link = [...document.querySelectorAll('a.phy-doc')].find((item) => /Rainfall/.test(item.textContent)); link?.click(); return Boolean(link); }), 'the citation of the clip');
        await until(() => desktop.has(clip, { scope: '[role="tablist"]' }), 'the clip to open');
        const opened = await desktop.app('notes', () => /41 mm of rain/.test(document.body.innerText) && /Source|http/.test(document.body.innerText));
        assert.ok(opened, 'the clip is shown by an app that can read it');
        assert.equal(await desktop.run(() => /not a supported file/.test(document.body.innerText)), false);
        if (process.env.WEBOS_SHOTS) { await sleep(500); await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'research-clip.png')); }
      }, { extension: (origin) => { folder = testExtension('../../extension/', origin, address, ['downloads', 'tabs']); return folder; } });
    } finally {
      if (folder) rmSync(folder, { recursive: true, force: true });
      site.closeAllConnections();
      site.close();
    }
  });

  it('saves only the project’s file, and shows a change made elsewhere', () => researchProject(async (desktop, notes, root) => {
    const write = (name, text) => desktop.writeElsewhere(`${root}/${name}`, text);
    await notes.type('.cm-content', ' Written here.');
    await until(async () => /Written here/.test(await desktop.fileText(`${root}/brief.md`)), 'autosave');
    assert.equal(await desktop.fileText('/apps/notes/brief.md'), null, 'no copy in the Notes folder');

    // Another file changes: the open document stays open.
    await desktop.click('New document');
    await desktop.click('brief.md');
    await notes.sees('Written here.');

    // The same file changes in another browser tab while nothing is edited here: it shows.
    await write('brief.md', 'From the other tab.\n');
    await notes.sees('From the other tab.');

    // The same file changes elsewhere while there are edits here: both versions are kept.
    await notes.type('.cm-content', ' Mine.');
    await write('brief.md', 'The other version.\n');
    await until(() => notes.run(() => document.getElementById('doc-conflict')?.hidden === false), 'the conflict message');
    await notes.type('.cm-content', ' Still mine.');
    await sleep(1500);
    assert.equal(await desktop.fileText(`${root}/brief.md`), 'The other version.\n', 'typing on does not overwrite it');
  }));
});
