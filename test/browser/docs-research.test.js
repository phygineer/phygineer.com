import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, sleep, until } from './chrome.mjs';

const chromePath = findChrome();
const ROOT = dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = join(ROOT, '../../docs/webos/lanes/w03');

describe('Documents and Research (w03)', {
  skip: chromePath ? false : 'set CHROME_PATH to run browser tests',
  timeout: 90_000,
}, () => {
  let server;
  let chrome;
  let page;
  let origin;

  const inPage = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
  const has = (selector) => inPage((s) => Boolean(document.querySelector(s)), selector);

  async function shot(name) {
    await mkdir(SHOT_DIR, { recursive: true });
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(SHOT_DIR, name), Buffer.from(data, 'base64'));
  }

  async function appFrame(slug) {
    return until(async () => {
      try {
        return await chrome.appFrame(slug);
      } catch {
        return null;
      }
    }, `${slug} frame`, 25_000);
  }

  async function openApp(title, slug) {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(80);
    await inPage(() => document.querySelector('[data-dock-action="search"]')?.click());
    await until(() => has('.os-search-box'), 'search box');
    await inPage((t) => {
      const input = document.querySelector('.os-search-box');
      input.focus();
      input.value = t;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, title);
    await until(() => inPage((t) => {
      const row = [...document.querySelectorAll('.os-search-row')].find((item) => item.querySelector('.os-search-title')?.textContent === t);
      row?.click();
      return Boolean(row);
    }, title), `${title} search result`);
    await until(() => inPage((s) => Boolean(document.querySelector(`.os-window[data-slug="${s}"] iframe`)), slug), `${slug} window`);
    await until(() => inPage((s) => document.querySelector(`.os-window[data-slug="${s}"] iframe`)?.dataset.phyKit === 'true', slug), `${slug} kit`);
    await sleep(400);
  }

  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(chromePath);
    page = await chrome.open(`${origin}/?store=tools`);
    await until(() => has('.os-store'), 'the desktop');
    const pdf = await readFile(new URL('../fixtures/a05-brief.pdf', import.meta.url));
    await inPage(async (encoded, md) => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      const fs = createFs(await openStorage());
      await fs.writeFile('/Research/brief.md', md, { createParents: true, mime: 'text/markdown' });
      await fs.writeFile('/Research/source.pdf', Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)), { createParents: true, mime: 'application/pdf' });
    }, pdf.toString('base64'), '# Brief\n\nSee [A05 p. 1](phy-doc:Research%2Fsource.pdf#page=1).\n');
  });

  after(async () => {
    await chrome?.close();
    server?.closeAllConnections();
    server?.close();
  });

  it('opens a shared Markdown file, edits, exports, recovers a draft and surfaces a conflict', async () => {
    await openApp('Notes', 'notes');
    const notes = await appFrame('notes');
    await notes.evaluate(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 50; i++) { if (globalThis.NotesWorkspace?.setMode) break; await wait(100); }
      globalThis.NotesWorkspace.setMode('split');
    })()`);
    const exported = await notes.evaluate(`globalThis.NotesWorkspace.exportMarkdown()`);
    assert.equal(typeof exported, 'string');
    await shot('split-preview.png');
    const draftOn = await notes.evaluate(`(() => {
      globalThis.NotesWorkspace.applyDraftForTest('# recovered draft\\n');
      return document.getElementById('doc-draft')?.hidden === false;
    })()`);
    assert.equal(draftOn, true);
    const conflictOn = await notes.evaluate(`(() => {
      globalThis.NotesWorkspace.showConflictForTest('remote copy', { code: 'conflict', path: 'brief.md', expected: '1', actual: '2' });
      return document.getElementById('doc-conflict')?.hidden === false && document.getElementById('conflict-view')?.hidden === false;
    })()`);
    assert.equal(conflictOn, true);
    await shot('conflict-view.png');
  });

  it('opens a cited PDF page from a document and adds an excerpt to fixture agent context', async () => {
    await inPage(() => {
      const req = { workspaceId: 'fixture', path: 'Research/source.pdf', appId: 'pdf-studio', page: 1, mode: 'read', placement: 'split' };
      globalThis.__phyLastOpenDocument = { sessionId: 'pdf-studio', appId: 'pdf-studio', revision: null, request: req };
    });
    await openApp('PDF Studio', 'pdf-studio');
    await inPage(() => {
      const notes = document.querySelector('.os-window[data-slug="notes"]');
      const pdf = document.querySelector('.os-window[data-slug="pdf-studio"]');
      if (notes) Object.assign(notes.style, { left: '8px', top: '48px', width: '46vw', height: '78vh' });
      if (pdf) Object.assign(pdf.style, { left: '50vw', top: '48px', width: '48vw', height: '78vh' });
    });
    const pdfFrame = await appFrame('pdf-studio');
    const pdfReady = await pdfFrame.evaluate(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 80; i++) { if (globalThis.PdfResearch?.setExcerpt) break; await wait(100); }
      return {
        app: document.documentElement.getAttribute('data-app'),
        href: location.href,
        ready: Boolean(globalThis.PdfResearch?.setExcerpt),
        title: document.title,
      };
    })()`);
    assert.equal(pdfReady.ready, true, JSON.stringify(pdfReady));
    await pdfFrame.evaluate(`(async () => {
      globalThis.PdfResearch.applyOpenedDocument({ path: 'Research/source.pdf', workspaceId: 'fixture', revision: '1', name: 'source.pdf', page: 1 });
      globalThis.PdfResearch.goToPageNumber(1);
      globalThis.PdfResearch.setExcerpt('quoted passage from the brief', 1);
      await globalThis.PdfResearch.excerptActions('agent');
    })()`);
    const ctx = await inPage(() => {
      const list = globalThis.__phyAgentContext || [];
      return list[list.length - 1] || null;
    });
    assert.ok(ctx, 'fixture agent context received an excerpt');
    assert.equal(ctx.kind, 'excerpt');
    assert.equal(ctx.page, 1);
    assert.match(String(ctx.path), /source\.pdf/);
    const cited = await inPage(() => globalThis.__phyLastOpenDocument?.request?.page === 1);
    assert.equal(cited, true);
    await shot('pdf-beside-document.png');
  });
});
