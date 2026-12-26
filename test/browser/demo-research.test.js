/* Release demo 1, Research: sources, citations and edits that survive, through the visible desktop. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { findChrome, sleep, until } from './chrome.mjs';
import { openDesktop } from './desktop.mjs';

const chromePath = findChrome();
const fixture = (name) => fileURLToPath(new URL(`../fixtures/demo/${name}`, import.meta.url));

/** A new project made from Home, with the survey PDF added from the computer. */
async function researchProject(use) {
  const desktop = await openDesktop(chromePath);
  try {
    await desktop.skipIntro();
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

describe('Research demo', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests', concurrency: 3 }, () => {
  it('quotes a PDF into the document beside it, and the citation opens that page', () => researchProject(async (desktop, notes, root) => {
    await desktop.click('survey.pdf');
    await desktop.click('Split view');
    const pdf = await desktop.app('pdf-studio');
    await until(() => pdf.run(() => globalThis.PdfResearch?.currentPageNumber() === 1 && document.querySelectorAll('canvas').length > 0), 'the PDF');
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
    await until(() => pdf.run(() => PdfResearch.currentPageNumber() === 2), 'page 2 of the PDF that is already open');
    if (process.env.WEBOS_SHOTS) { await sleep(500); await desktop.screenshot(path.join(process.env.WEBOS_SHOTS, 'research-citation.png')); }
  }));

  it('saves only the project’s file, and shows a change made elsewhere', () => researchProject(async (desktop, notes, root) => {
    const write = (name, text) => desktop.run(async (file, content) => {
      const [{ openStorage }, { createFs }] = await Promise.all([import('/os/storage.js'), import('/os/fs.js')]);
      await createFs(await openStorage()).writeFile(file, content);
    }, `${root}/${name}`, text);
    await notes.type('.cm-content', ' Written here.');
    await until(async () => /Written here/.test(await desktop.fileText(`${root}/brief.md`)), 'autosave');
    assert.equal(await desktop.fileText('/apps/notes/brief.md'), null, 'no copy in the Notes folder');

    // Another file changes: the open document stays open.
    await desktop.click('New document');
    await desktop.click('brief.md');
    await notes.sees('Written here.');

    // The same file changes elsewhere while there are edits here: both versions are kept.
    await notes.type('.cm-content', ' Mine.');
    await write('brief.md', 'The other version.\n');
    await until(() => notes.run(() => document.getElementById('doc-conflict')?.hidden === false), 'the conflict message');
    await notes.type('.cm-content', ' Still mine.');
    await sleep(1500);
    assert.equal(await desktop.fileText(`${root}/brief.md`), 'The other version.\n', 'typing on does not overwrite it');
  }));
});
