/* The Agent pane in a real browser, with real storage, files, grants and dispatcher. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const PUBLIC = path.resolve(import.meta.dirname, '../../public');
const PDF = readFileSync(new URL('../fixtures/a05-brief.pdf', import.meta.url)).toString('base64');
const KEY = 'sk-ant-api03-BROWSERTESTNOTAREALKEY';
const shots = process.env.AGENT_SHOTS; // A folder for screenshots, when wanted.

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agent</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/os/theme.css"><link rel="stylesheet" href="/os/workbench.css"><link rel="stylesheet" href="/os/providers-pane.css">
<style>html, body, #app { height: 100%; margin: 0; }</style></head><body><main id="app"></main><aside id="settings" hidden style="position:fixed;inset:0;background:#fff;z-index:9;overflow:auto"></aside><script type="module">
import { openStorage } from '/os/storage.js';
import { createFs, watchFs } from '/os/fs.js';
import { createDocStore } from '/os/doc-store.js';
import { createDispatcher, createGrants } from '/os/dispatch.js';
import { registerWorkspaceTools } from '/os/workspace-tools.js';
import { createProposalStore } from '/os/proposals.js';
import { createFixtureProvider } from '/os/provider-fixture.js';
import { createAnthropicProvider, ANTHROPIC_KEY } from '/os/providers/anthropic.js';
import { checkDevice, createLocalProvider } from '/os/providers/local.js';
import { createProviderRegistry, createSecret } from '/os/providers/index.js';
import { SERVICES, createServiceProvider, serviceKey } from '/os/providers/openai.js';
import { createAgentPane } from '/os/workbench.js';
import { createProvidersPane } from '/os/providers-pane.js';

const store = await openStorage();
const fs = watchFs(createFs(store), () => {});
if (!(await store.get('kv', 'seeded'))) {
  await fs.writeFile('/Research/paper.pdf', Uint8Array.from(atob('${PDF}'), (c) => c.charCodeAt(0)), { createParents: true });
  await fs.writeFile('/Research/notes.md', '# Notes\\n\\nFirst line <img src=x onerror="window.__xss=1">\\nSecond line\\n');
  await store.set('kv', 'seeded', true);
}
const docStore = createDocStore(fs, { store });
const grants = createGrants();
const dispatcher = createDispatcher({ grants });
const ws = { id: 'ws', name: 'Research', roots: ['/Research'] };
const workspaces = { get: (id) => (id === 'ws' ? ws : null), getActive: () => ws, list: () => [ws] };
registerWorkspaceTools(dispatcher, { docStore, workspaces, getGrantedRoots: () => ws.roots,
  extractPdfText: async (_b, { fromPage }) => ({ text: 'Refraction, page ' + fromPage, pages: 2, truncated: false }) });
window.requests = [];
const reply = (status, body) => new Response(JSON.stringify(body), { status });
const fetch = async (url, init) => {
  requests.push({ url, key: init.headers['x-api-key'], body: init.body });
  if (init.headers['x-api-key'] !== '${KEY}') return reply(401, { error: { type: 'authentication_error', message: 'invalid x-api-key' } });
  return url.endsWith('/messages') ? reply(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low. ' + init.headers['x-api-key'] } }) : reply(200, {});
};
window.openaiRequests = [];
const openai = async (url, init) => {
  openaiRequests.push({ url, auth: init.headers.authorization, body: init.body && JSON.parse(init.body) });
  if (url.endsWith('/models')) return reply(200, { data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.3-astra' }, { id: 'gpt-image-2' }] });
  const events = [{ type: 'response.output_text.delta', delta: 'Hello from the other service.' }, { type: 'response.completed', response: { status: 'completed', output: [], usage: { input_tokens: 5, output_tokens: 6 } } }];
  return new Response(events.map((event) => 'data: ' + JSON.stringify(event) + '\\n\\n').join(''));
};
window.opened = [];
window.api = { store, fs };
window.providers = createProviderRegistry({
  store, anthropic: createAnthropicProvider({ secrets: createSecret(store, ANTHROPIC_KEY), fetch }),
  services: SERVICES.map((service) => createServiceProvider(service, { secrets: createSecret(store, serviceKey(service.id)), fetch: service.id === 'openai' ? openai : () => { throw new Error('no ' + service.id); } })),
  local: createLocalProvider({ checkDevice: () => checkDevice({ navigator: {}, isSecure: true, caches }) }),
  extra: [createFixtureProvider({ stepDelayMs: Number(new URLSearchParams(location.search).get('slow') ?? 0) })],
});
window.pane = createAgentPane({
  storage: store, dispatcher, workspaces, grants, proposals: createProposalStore({ storage: store, docStore, fs, grants, workspaces }), providers,
  fs, getOpenPaths: () => window.onScreen ?? [],
});
const settings = document.getElementById('settings');
settings.append(createProvidersPane({ providers, confirm: async (question) => { window.asked = question; return true; } }).element);
const openSettings = (section) => { settings.hidden = section !== 'ai'; };
window.unmount = pane.mount(document.getElementById('app'), { workspaceId: 'ws', openSettings, openDocument: async (at) => { opened.push(at); } });
</script></body></html>`;

describe('Agent pane', { skip: !chromePath && 'set CHROME_PATH to run browser tests', timeout: 60_000 }, () => {
  let server;
  let chrome;
  let page;
  let origin;
  const run = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
  const click = (label, within = 'body') => until(() => run((text, scope) => {
    const found = [...document.querySelectorAll(`${scope} button, ${scope} summary`)].find((node) => !node.disabled && node.getClientRects().length &&
      (node.textContent.trim() === text || node.getAttribute('aria-label') === text));
    found?.click();
    return Boolean(found);
  }, label, within), `button "${label}"`);
  const shows = (selector, what = selector) => until(() => run((s) => Boolean(document.querySelector(s)?.getClientRects().length), selector), what);
  const text = (selector = '.wb-main') => run((s) => document.querySelector(s)?.innerText ?? '', selector);
  const type = (value) => run((v) => {
    const box = document.querySelector('.wb-textarea');
    box.value = v;
    box.dispatchEvent(new Event('input'));
  }, value);
  const model = (value) => run((v) => {
    const select = document.querySelector('select[aria-label="Model"]');
    select.value = v;
    select.dispatchEvent(new Event('change'));
  }, value);
  const pick = async (name) => {
    await click('Attach files');
    await until(() => run((wanted) => {
      const box = [...document.querySelectorAll('.wb-file')].find((node) => node.textContent === wanted)?.querySelector('input');
      if (box && !box.checked) box.click();
      return Boolean(box);
    }, name), name);
    await click('Done');
  };
  const file = (at) => run(async (p) => { try { return (await window.api.fs.readFile(p)).content; } catch { return null; } }, at);
  const settings = (open) => run((show) => { document.getElementById('settings').hidden = !show; }, open);
  const row = (id) => `[data-provider="${id}"]`;
  /** Open a provider in Settings and enter a key. */
  const enterKey = async (id, key) => {
    if (await run((s) => document.querySelector(`${s} .os-ai-head`).getAttribute('aria-expanded') !== 'true', row(id))) await run((s) => document.querySelector(`${s} .os-ai-head`).click(), row(id));
    await shows(`${row(id)} input`);
    await run((s, value) => { document.querySelector(`${s} input`).value = value; }, row(id), key);
    await click('Check and save', row(id));
  };
  const badge = (id, words) => until(async () => (await text(`${row(id)} .os-settings-badge`)) === words, `${id}: ${words}`);
  const load = async (query = '') => {
    await page.send('Page.navigate', { url: `${origin}/${query}` });
    await shows('select[aria-label="Model"]');
  };
  const shoot = async (name) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await new Promise((resolve) => setTimeout(resolve, 200));
    writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  const size = (width, height, mobile = false) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: shots ? 2 : 1, mobile });

  before(async () => {
    server = http.createServer((req, res) => {
      const { pathname } = new URL(req.url, 'http://x');
      const file = path.join(PUBLIC, path.normalize(pathname));
      try {
        const body = pathname === '/' ? PAGE : readFileSync(file);
        const kind = { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] ?? 'text/html';
        res.writeHead(200, { 'content-type': `${kind}; charset=utf-8` }).end(body);
      } catch { res.writeHead(404).end(); }
    }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(chromePath);
    page = await chrome.open('about:blank');
    await size(1000, 760);
    await load();
  });
  after(async () => {
    await chrome?.close();
    server?.closeAllConnections();
    server?.close();
  });

  it('starts by asking for a key, and refuses a wrong one without keeping it', async () => {
    await click('Set up AI providers', '.wb-panel');
    await shows('#settings');
    await enterKey('anthropic', 'sk-ant-wrong-key-000');
    await until(async () => (await text('.os-ai-error')).includes('did not accept this key'), 'bad key message');
    assert.equal(await run(() => window.api.store.get('kv', 'secret:anthropic-api-key').then((v) => v ?? null)), null);
    await shoot('no-key');
  });

  it('says what is sent and where before the first request, and explains an empty account', async () => {
    await enterKey('anthropic', KEY);
    await badge('anthropic', 'Connected');
    await settings(false);
    await until(() => run(() => !document.querySelector('.wb-panel')), 'connected');
    await click('Attach files');
    await until(() => run(() => {
      const box = [...document.querySelectorAll('.wb-file')].find((node) => node.textContent === 'paper.pdf')?.querySelector('input');
      box?.click();
      return Boolean(box);
    }), 'paper.pdf');
    await click('Done');
    await type('Compare my notes with the paper');
    await until(async () => (await text('.wb-sending summary')).includes('Sent to api.anthropic.com: Your message, paper.pdf'), 'what is sent');
    const before = await run(() => window.requests.length);
    await click('Send');
    await shows('.wb-consent');
    assert.equal(await run(() => window.requests.length), before);
    await shoot('before-sending');
    await click('Send and start');
    await shows('[data-error="quota"]');
    assert.match(await text(), /out of credit/);
    const everything = await run(async () => JSON.stringify([document.getElementById('app').innerHTML, document.getElementById('settings').innerHTML, await Promise.all(
      (await window.api.store.keys('kv')).filter((k) => !k.startsWith('secret:')).map((k) => window.api.store.get('kv', k)))]));
    assert.ok(!everything.includes(KEY), 'the key is only in its own place');
    assert.ok(!(await run(() => JSON.stringify(window.requests.map((r) => r.body)))).includes(KEY));
  });

  it('explains a device that cannot run the local model', async () => {
    assert.equal(await run(() => document.querySelector('option[value^="local|"]')), null, 'the Agent does not offer it');
    await model('providers');
    await shows('#settings');
    await run((s) => document.querySelector(`${s} .os-ai-head`).click(), row('local'));
    await until(async () => /WebGPU/.test(await text(`${row('local')} .os-ai-body`)), 'the reason');
    await shoot('unsupported-device');
    await settings(false);
    assert.equal(await run(() => document.querySelector('select[aria-label="Model"]').value.split('|')[0]), 'anthropic', 'the model in use stays');
  });

  it('runs a task and proposes several files, writing none', async () => {
    await model('demo|scripted');
    await click('Attach files');
    await until(() => run(() => {
      const box = [...document.querySelectorAll('.wb-file')].find((node) => node.textContent === 'notes.md')?.querySelector('input');
      box?.click();
      return Boolean(box);
    }), 'notes.md');
    await click('Done');
    // Only this one: the PDF went with the message before.
    await until(() => run(() => [...document.querySelectorAll('.wb-chip span')].map((node) => node.textContent).join() === 'notes.md'), 'the file with the message');
    await click('Attach files');
    await until(() => run(() => {
      const box = [...document.querySelectorAll('.wb-file')].find((node) => node.textContent === 'paper.pdf')?.querySelector('input');
      if (box && !box.checked) box.click();
      return Boolean(box);
    }), 'paper.pdf');
    await click('Done');
    await type('Write a brief of these two');
    await shoot('composer');
    await click('Send');
    await until(() => run(() => document.querySelector('.wb-run:last-child')?.dataset.status === 'completed' && document.querySelector('.wb-run:last-child .wb-task').innerText.includes('Write a brief')), 'finished run');
    assert.equal(await file('/Research/notes-brief.md'), null);
    await click('notes.md', '.wb-say');
    await until(() => run(() => { const more = document.querySelector('.wb-run:last-child .wb-work summary'); more?.click(); return Boolean(more); }), 'what it did');
    await click('paper.pdf', '.wb-step');
    assert.deepEqual(await run(() => window.opened), [{ workspaceId: 'ws', path: '/Research/notes.md', placement: 'split' }, { workspaceId: 'ws', path: '/Research/paper.pdf', page: 1, placement: 'split' }]);
    await shoot('finished');
    await click('Review 3 changes');
    await until(() => run(() => document.querySelectorAll('.wb-diff').length === 3), 'three diffs');
    await shoot('review');
  });

  it('applies one, declines one, and keeps both versions of a conflict', async () => {
    await click('Apply notes-brief.md');
    await shows('[data-path="notes-brief.md"][data-status="applied"]');
    await click('Decline notes-checklist.md');
    await until(() => run(() => document.querySelector('[data-path="notes-checklist.md"]')?.dataset.status === 'declined'), 'declined');
    await run(() => window.api.fs.writeFile('/Research/notes.md', '# Notes\n\nEdited by hand\n', { overwrite: true }));
    await click('Apply notes.md');
    await shows('[data-path="notes.md"][data-status="conflict"] .wb-sides .wb-line');
    assert.equal(await file('/Research/notes.md'), '# Notes\n\nEdited by hand\n');
    assert.equal(await file('/Research/notes-checklist.md'), null);
    assert.match(await file('/Research/notes-brief.md'), /Research Brief/);
    const sides = await text('.wb-sides');
    assert.match(sides, /Edited by hand/);
    assert.match(sides, /See also: notes-brief\.md/);
    await shoot('conflict');
    await click('Save as a copy');
    await until(async () => (await text()).includes('Saved as a copy'), 'saved copy');
    assert.equal(await file('/Research/notes.md'), '# Notes\n\nEdited by hand\n');
    assert.match(await file('/Research/notes (proposed).md'), /See also/);
    await until(() => run(() => { const all = [...document.querySelectorAll('[data-path="notes-brief.md"] button')].find((b) => b.textContent === 'Undo'); all?.click(); return Boolean(all); }), 'Undo');
    await until(async () => (await file('/Research/notes-brief.md')) === null, 'undone');
    assert.equal(await run(() => window.__xss ?? null), null);
  });

  it('stops a run, and marks one that a reload cut off', async () => {
    await load('?slow=600');
    await until(() => run(() => document.querySelector('.wb-recent')), 'a new chat, with the earlier ones to go back to');
    assert.equal(await run(() => document.querySelector('.wb-chips')), null);
    await pick('paper.pdf');
    await type('A slow one');
    await click('Send');
    await shows('.wb-step');
    await click('Stop');
    await until(() => run(() => document.querySelector('.wb-run:last-child')?.dataset.status === 'cancelled'), 'stopped run');
    assert.match(await text(), /You stopped this/);
    await pick('paper.pdf');
    await type('Cut off');
    await click('Send');
    await until(() => run(() => document.querySelector('.wb-run:last-child')?.dataset.status === 'running' && document.querySelector('.wb-run:last-child .wb-step')), 'running');
    // Closing the pane does not stop the run.
    await run(() => { window.unmount(); window.unmount = window.pane.mount(document.getElementById('app'), { workspaceId: 'ws' }); });
    await until(() => run(() => document.querySelector('.wb-run:last-child')?.dataset.status === 'running'), 'still running');
    await load();
    await click('History');
    await shows('.wb-history-row[data-status="interrupted"]');
    const rows = await run(() => [...document.querySelectorAll('.wb-history-row')].map((node) => node.dataset.status));
    assert.deepEqual(rows, ['interrupted', 'completed']);
    await shoot('history');
    await run(() => document.querySelector('.wb-history-row').click());
    await until(async () => (await text()).includes('closed or reloaded before this finished'), 'explanation');
  });

  it('takes files from the computer, and pictures that are pasted', async () => {
    await load();
    await run(async () => {
      const canvas = new OffscreenCanvas(40, 30);
      canvas.getContext('2d').fillRect(0, 0, 40, 30);
      const data = new DataTransfer();
      data.items.add(new File([await canvas.convertToBlob()], 'image.png', { type: 'image/png' }));
      data.items.add(new File(['a,b'], 'table.csv', { type: 'text/csv' }));
      data.items.add(new File(['PK'], 'slides.pptx'));
      document.querySelector('.wb-root').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    await shows('.wb-chip img');
    await until(() => run(() => [...document.querySelectorAll('.wb-chip span')].map((node) => node.textContent).join() === 'Attachments/image.png,Attachments/table.csv'), 'both files');
    await until(async () => /slides\.pptx cannot be read here/.test(await text('.wb-notice')), 'the file that cannot be read');
    assert.equal(await file('/Research/Attachments/table.csv'), 'a,b');
    await shoot('attachments');
    await click('New chat');
    await until(() => run(() => !document.querySelector('.wb-chips')), 'nothing attached');
  });

  it('shows the open document as context, and works with Enter', async () => {
    await run(() => { window.onScreen = ['/Research/notes.md']; window.pane.refreshOpen('ws'); });
    await until(async () => /notes\.md/.test(await text('.wb-chip.is-open')), 'the open document');
    await until(async () => /Working on notes\.md/.test(await text()), 'the welcome');
    await run(async () => { for (let i = 0; i < 3; i++) { window.pane.refreshOpen('ws'); await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); } });
    assert.match(await text('.wb-thread'), /Working on notes\.md/, 'still there after it is drawn again');
    await shoot('open-document');
    await model('demo|scripted');
    await run(() => document.querySelector('.wb-textarea').focus());
    await page.send('Input.insertText', { text: 'Work on it' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(() => run(() => document.querySelector('.wb-run:last-child')?.dataset.status === 'completed' && document.querySelectorAll('.wb-run').length === 1), 'the answer');
    await click('Review 3 changes');
    await click('Chat');
    await click('Apply notes-checklist.md', '.wb-run');
    await until(async () => (await file('/Research/notes-checklist.md')) !== null, 'the change, applied from the chat');
    await shoot('chat-changes');
    await run(() => { window.onScreen = []; window.pane.startOver('ws'); });
    await until(() => run(() => !document.querySelector('.wb-run') && !document.querySelector('.wb-chips')), 'a new chat after the project was closed');
  });

  it('fits a phone and a narrow side panel', async () => {
    for (const width of [390, 320]) {
      await size(width, 780, true);
      for (const tab of ['Chat', 'History']) {
        await click(tab);
        const wide = await run(() => [...document.querySelectorAll('.wb-root *')].filter((node) => node.getBoundingClientRect().right > innerWidth + 1 && !node.closest('.wb-diff, .wb-plain, .wb-live')).map((node) => node.className));
        assert.deepEqual(wide, [], `${tab} at ${width}`);
      }
      await click('Chat');
      if (width === 390) await shoot('phone');
    }
    await run(() => [...document.querySelectorAll('.wb-tab')][1].click());
    await until(() => run(() => document.querySelector('.wb-settled')), 'review tab');
    await shoot('phone-review');
  });

  it('connects another service once, makes it the default, and uses it after the other is removed', async () => {
    await load();
    await model('providers');
    await shows('#settings');
    await enterKey('openai', 'sk-proj-made-up-for-this-test');
    await badge('openai', 'Connected');
    assert.equal(await text(`${row('openai')} .os-ai-detail`), '2 models');
    assert.equal(await run(() => window.api.store.get('kv', 'secret:openai-api-key')), 'sk-proj-made-up-for-this-test');
    assert.deepEqual(await run(() => window.api.store.get('kv', 'ai:default').then((at) => at.providerId)), 'anthropic', 'the first one stays the default');
    await run(() => { const select = document.querySelector('[aria-label="Default model"]'); select.value = 'openai|gpt-6-luna'; select.dispatchEvent(new Event('change')); });
    await until(() => run(() => window.api.store.get('kv', 'ai:default').then((at) => at.modelId === 'gpt-6-luna')), 'the new default');
    await model('anthropic|' + await run(() => window.providers.get('anthropic').describe().models[0].id));
    await run((s) => document.querySelector(`${s} .os-ai-head`).click(), row('anthropic'));
    await shoot('providers');
    await click('Remove key', row('anthropic'));
    await badge('anthropic', 'Not connected');
    assert.match(await run(() => window.asked.title), /Disconnect Claude/);
    await settings(false);
    await until(() => run(() => document.querySelector('select[aria-label="Model"]').value === 'openai|gpt-6-luna'), 'the default in the project');
    assert.deepEqual(await run(() => [...document.querySelector('optgroup[label="ChatGPT (OpenAI)"]').children].map((option) => option.textContent)), ['GPT-6.3 Astra', 'GPT-6 Luna']);
    assert.equal(await run(() => document.querySelector('optgroup[label^="Gemini"]')), null, 'only what is connected is offered');
    await type('Say hello');
    await until(async () => (await text('.wb-sending summary')).includes('Sent to api.openai.com'), 'where it goes');
    await click('Send');
    await shows('.wb-consent');
    await click('Send and start');
    await until(async () => (await text()).includes('Hello from the other service.'), 'the answer');
    const sent = await run(() => window.openaiRequests.at(-1));
    assert.deepEqual([sent.url, sent.auth, sent.body.model], ['https://api.openai.com/v1/responses', 'Bearer sk-proj-made-up-for-this-test', 'gpt-6-luna']);
  });
});
