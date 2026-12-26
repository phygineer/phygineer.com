/* Browser UI acceptance test for A08 Agent Workbench. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const hasChrome = Boolean(chromePath);

const PUBLIC_OS_DIR = path.resolve('public/os');

function startTestServer() {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Workbench Test</title>
  <link rel="stylesheet" href="/os/theme.css">
  <link rel="stylesheet" href="/os/workbench.css">
  <style>html, body, #app { height: 100%; margin: 0; }</style>
</head>
<body>
  <main id="app"></main>
  <script type="module">
    import { mount } from '/os/workbench.js';
    import { createFixtureProvider } from '/os/provider-fixture.js';

    const LS_FILES_KEY = 'wb_test_files';
    const LS_STATE_KEY = 'wb_test_state';

    function loadFiles() {
      const raw = localStorage.getItem(LS_FILES_KEY);
      if (raw) return new Map(JSON.parse(raw));
      return new Map([
        ['papers/optics.pdf', { kind: 'pdf', text: 'Refraction <img src=x onerror="window.__xss=1"> and Snell law.', rev: 'pdf-1', pages: [1] }],
      ]);
    }

    function saveFiles(map) {
      localStorage.setItem(LS_FILES_KEY, JSON.stringify([...map.entries()]));
    }

    const fileMap = loadFiles();
    window.__writeCalls = 0;

    const dispatcher = {
      async dispatch({ tool, args = {} }) {
        if (tool === 'workspace.list_files') {
          return {
            ok: true,
            result: {
              files: [...fileMap.entries()].map(([p, v]) => ({ path: p, rev: v.rev })),
            },
          };
        }
        if (tool === 'workspace.read_pdf') {
          const entry = fileMap.get(args.path);
          if (!entry) return { ok: false, error: { code: 'not_found', message: 'Missing PDF' } };
          return { ok: true, result: { text: entry.text, rev: entry.rev, pages: entry.pages, truncated: false } };
        }
        if (tool === 'workspace.read_file') {
          const entry = fileMap.get(args.path);
          if (!entry) return { ok: false, error: { code: 'not_found', message: 'Missing file' } };
          return { ok: true, result: { text: entry.text, rev: entry.rev, truncated: false, nextStart: null } };
        }
        if (tool === 'workspace.write_file') {
          window.__writeCalls++;
          const existing = fileMap.get(args.path);
          if (args.expectedRev === null && existing) {
            return { ok: false, error: { code: 'conflict', message: 'Already exists' } };
          }
          if (args.expectedRev !== null && (!existing || existing.rev !== args.expectedRev)) {
            return { ok: false, error: { code: 'conflict', message: 'Revision mismatch' } };
          }
          const rev = 'rev-' + Date.now();
          fileMap.set(args.path, { kind: 'file', text: args.content, rev });
          saveFiles(fileMap);
          return { ok: true, result: { path: args.path, rev } };
        }
        return { ok: false, error: { code: 'unknown_tool', message: tool } };
      },
    };

    const storage = {
      async get(key) {
        const raw = localStorage.getItem(LS_STATE_KEY + ':' + key);
        return raw ? JSON.parse(raw) : null;
      },
      async set(key, value) {
        localStorage.setItem(LS_STATE_KEY + ':' + key, JSON.stringify(value));
      },
    };

    window.__wb = mount({
      container: document.getElementById('app'),
      dispatcher,
      provider: createFixtureProvider(),
      storage,
      workspace: { id: 'ws-browser', name: 'Research' },
    });
  </script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/' || urlPath === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (urlPath.startsWith('/os/')) {
      const rel = urlPath.slice('/os/'.length);
      if (rel.includes('..') || !/^[\w.-]+$/.test(rel)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      try {
        const content = readFileSync(path.join(PUBLIC_OS_DIR, rel), 'utf8');
        const type = rel.endsWith('.css') ? 'text/css' : 'application/javascript';
        res.writeHead(200, { 'content-type': `${type}; charset=utf-8` });
        res.end(content);
        return;
      } catch {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
    }
    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe('A08 Agent Workbench browser UI', { skip: hasChrome ? false : 'Chrome not available' }, () => {
  let server;
  let baseUrl;
  let chrome;
  let page;

  const evalPage = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);

  before(async () => {
    const started = await startTestServer();
    server = started.server;
    baseUrl = started.url;
    chrome = await launchChrome(chromePath);
    page = await chrome.open(baseUrl);
    await until(() => evalPage(() => Boolean(window.__wb)), 'workbench mount');
    await evalPage(async () => { await window.__wb.ready; });
  });

  after(async () => {
    await chrome?.close();
    server?.close();
  });

  it('runs PDF brief proposal, renders safely as text, approves, and restores after reload', async () => {
    // Select the PDF checkbox
    await evalPage(() => {
      const cb = document.querySelector('.wb-context-item input[type="checkbox"]');
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Enter task and run via Ctrl+Enter keyboard shortcut
    await evalPage(() => {
      const ta = document.querySelector('.wb-textarea');
      ta.focus();
      ta.value = 'Summarize optics PDF <script>window.__xss=2</script>';
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    });

    // Wait for staged proposal to appear
    await until(
      () => evalPage(() => document.querySelector('.wb-op-path')?.textContent?.includes('papers/optics-brief.md')),
      'staged proposal',
    );

    // Verify no write occurred before approval and no XSS executed
    const beforeApprove = await evalPage(() => ({
      writes: window.__writeCalls,
      xss: window.__xss || null,
      unsafeNodes: document.querySelectorAll('.wb-root img, .wb-root script').length,
      diffText: document.querySelector('.wb-diff')?.textContent || '',
    }));
    assert.equal(beforeApprove.writes, 0);
    assert.equal(beforeApprove.xss, null);
    assert.equal(beforeApprove.unsafeNodes, 0);
    assert.match(beforeApprove.diffText, /Snell law/);

    // Click Approve & Apply
    await evalPage(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Approve & Apply'));
      btn.click();
    });

    await until(
      () => evalPage(() => window.__writeCalls === 1 && document.querySelector('.wb-header > .wb-badge')?.textContent === 'applied'),
      'applied status',
    );

    // Reload and verify history restores without duplicate writes
    await page.send('Page.reload');
    await until(() => evalPage(() => Boolean(window.__wb)), 'workbench remount');
    await evalPage(async () => { await window.__wb.ready; });

    const afterReload = await evalPage(() => ({
      writes: window.__writeCalls,
      historyCount: document.querySelectorAll('.wb-history-btn').length,
      status: document.querySelector('.wb-header > .wb-badge')?.textContent,
      opPath: document.querySelector('.wb-op-path')?.textContent,
    }));
    assert.equal(afterReload.writes, 0);
    assert.equal(afterReload.historyCount, 1);
    assert.equal(afterReload.status, 'applied');
    assert.match(afterReload.opPath, /papers\/optics-brief\.md/);
  });

  it('fits handheld viewport without horizontal overflow', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    const layout = await evalPage(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      btnHeight: document.querySelector('.wb-btn')?.getBoundingClientRect().height || 0,
    }));
    assert.ok(layout.scrollWidth <= layout.innerWidth, `Expected no overflow: ${layout.scrollWidth} <= ${layout.innerWidth}`);
    assert.ok(layout.btnHeight >= 40, `Expected touch-friendly button height >= 40px, got ${layout.btnHeight}`);
  });
});
