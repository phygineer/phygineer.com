/* The Browser app end to end: an MCP client browses a small local site on a real desktop. */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../../src/app.js';
import { createOsMcpHub } from '../../src/os-mcp.js';
import { findChrome, launchChrome, until } from './chrome.mjs';

const chromePath = findChrome();
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const long = 'Plain words that the server sent with the page. '.repeat(12);
const PAGES = {
  '/': `<title>Shop</title><meta http-equiv="Content-Security-Policy" content="script-src 'none'">
    <nav aria-label="Main"><a href="/about">About us</a> <a href="/away" target="_blank">New window</a></nav>
    <main><h1>Garden shop</h1><p>Fresh <b>tomato</b> plants.</p><img src="/pixel.png" alt="A red dot" width="60" height="60">
    <form action="/search"><input name="q" aria-label="Search plants"><select name="kind" aria-label="Kind"><option value="a">Any</option><option value="h">Herbs</option></select><label><input type="checkbox" name="stock" value="1">In stock</label><button>Find</button></form>
    <form action="/order" method="post"><input name="item" aria-label="Item"><button>Order</button></form>
    <button id="more" onclick="document.getElementById('out').textContent='Clicked '+event.clientX+' at '+location.protocol">Show more</button><p id="out"></p>
    <div style="display:none">Hidden words</div><div style="height:3000px"></div><a href="/file">Price list</a></main>`,
  '/about': '<title>About</title><h1>About the shop</h1><a href="/">Home</a>',
  '/away': '<title>Away</title><h1>Somewhere else</h1>',
  '/app': `<title>App</title><h1>Live</h1><button id="next">Next view</button><output id="o"></output><script>
    localStorage.setItem('n', 5); document.cookie = 'js=1; path=/';
    fetch('/data').then(r => r.json()).then(d => { o.textContent = 'Loaded ' + d.cookie + ' ' + localStorage.getItem('n'); });
    const x = new XMLHttpRequest(); x.open('GET', '/data'); x.onload = () => { document.title = 'XHR ' + x.status; }; x.send();
    next.onclick = () => { history.pushState({ v: 2 }, '', '/app/two'); o.textContent = 'Second view'; };
    onpopstate = () => { o.textContent = 'First view'; };</script>`,
  '/jump': '<title>Jump</title><p>Wait</p><script>setTimeout(() => { location.href = "/about?from=script"; }, 100)</script>',
  '/jump-file': '<title>Jump from a file</title><p>Wait</p><script src="/jump.js"></script>',
  '/jump-hidden': '<title>Jump in disguise</title><p>Wait</p><script>setTimeout(() => { window["loc" + "ation"].href = "/about"; }, 100)</script>',
  '/files': `<title>Files</title><p id="a"></p><p id="b"></p><p id="c"></p><p id="d"></p><script src="/js/classic.js"></script>
    <script type="importmap">{"imports":{"kit":"/js/kit.js"}}</script><script type="module" src="/js/main.js"></script>`,
  '/host': `<title>Host</title><h1>Outer</h1><iframe src="/inner" width="400" height="200" title="Booking" style="border:0;position:absolute;left:20px;top:100px"></iframe>
    <script>setTimeout(() => { const f = document.createElement('iframe'); f.width = 300; f.height = 120; f.src = '/late'; document.body.append(f); }, 50)</script>`,
  '/inner': `<title>Inner</title><body style="margin:0;background:#00f"><button style="position:absolute;left:10px;top:10px;width:100px;height:40px" onclick="this.textContent='Booked by '+(document.cookie||'nobody')">Book</button><input aria-label="Guest" style="position:absolute;top:80px"><a href="/late" style="position:absolute;top:120px">Next step</a>`,
  '/late': '<title>Late</title><h2>Added later</h2>',
  '/marks': '<title>Marks</title><style>body{margin:0;background:#fff;height:3000px}</style><button id="t" style="position:absolute;left:200px;top:150px;width:120px;height:40px">Target</button>',
  '/noisy': '<title>Noisy</title><script>console.warn("careful", { a: 1 }); fetch("/data"); setTimeout(() => { throw new Error("broke here"); }, 10)</script>',
  '/refresh': '<meta http-equiv="refresh" content="0; url=/about">',
  '/wipe': `<title>Wipes itself</title><p>${long}</p><script>history.replaceState(null, '', '/wrong'); document.body.innerHTML = '';</script>`,
  '/login': '<title>Sign in</title><form method="post" action="/order"><input name="item" aria-label="User"><input type="password" aria-label="Password"><button>Go</button></form>',
  '/covered': '<title>Covered</title><button id="b" style="margin:40px" onclick="document.title=\'Got it\'">Under</button><div id="c" style="position:fixed;inset:0;background:#0008">Cookie wall <button onclick="c.remove()">Accept</button></div>',
  '/evil': `<title>Evil</title><h1>Evil</h1><script>
    const got = []; addEventListener('message', (e) => got.push(JSON.stringify(e.data)));
    parent.postMessage({ sim_call: 'x', method: 'tabs', args: [{ action: 'new' }] }, '*');
    top.postMessage({ sim_call: 'x', method: 'tabs', args: [{ action: 'new' }] }, '*');
    top.postMessage({ phy: 'store-get', id: 1, key: 'bookmarks' }, '*');
    parent.postMessage({ phy: 'fs.result', id: 'studio-1', ok: true, data: {} }, '*');
    let reached = []; for (const w of [parent, top]) { try { reached.push(w.document.title); } catch { reached.push('blocked'); } }
    try { top['location'] = 'https://example.com/'; } catch {}
    window.report = () => ({ got: got.filter((g) => !g.includes('browserApp')), reached });</script>`,
};

/** The extension as shipped, except that it also answers the test desktop and may reach the test site. */
function testExtension(desktop, site) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'phygineer-extension-'));
  cpSync(new URL('../../extension/', import.meta.url), folder, { recursive: true });
  const file = path.join(folder, 'manifest.json'), manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.content_scripts[0].matches = [`${desktop}/*`];
  writeFileSync(file, JSON.stringify(manifest));
  renameSync(path.join(folder, 'features/address.js'), path.join(folder, 'features/real-address.js'));
  writeFileSync(path.join(folder, 'features/address.js'), `import * as real from './real-address.js';
    const port = '${new URL(site).port}';
    export const isPublicAddress = (ip) => ip === '127.0.0.1' || real.isPublicAddress(ip);
    export const checkTarget = (raw) => { const url = new URL(raw); return url.port === port && ['127.0.0.1', 'sneaky.example'].includes(url.hostname) ? url : real.checkTarget(raw); };`);
  return folder;
}

describe('Browser app', { skip: chromePath ? false : 'set CHROME_PATH to run browser tests' }, () => {
  const refused = [];
  let site, sneaky, sneakyHits = 0, extension, server, chrome, page, client, base;
  const inPage = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);
  const clickText = (text) => until(() => inPage((label) => { const b = [...document.querySelectorAll('button')].find((n) => n.textContent.trim() === label); b?.click(); return Boolean(b); }, text), `the ${text} button`);
  const raw = (name, args = {}) => client.callTool({ name, arguments: args });
  async function call(name, args = {}) {
    const result = await raw(name, args);
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  const use = (tool, args = {}) => call(`apps.browser.${tool}`, args);
  const goTo = (path) => use('navigate', { url: base + path });
  const refFor = async (words) => { const { matches } = await use('find', { query: words }); assert.ok(matches.length, `${words} is on the page`); return /\[(e\d+)\]/.exec(matches[0])[1]; };

  const pixel = (image, x, y) => inPage(async (src, px, py) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(px, py, 1, 1).data.slice(0, 3)];
  }, `data:image/jpeg;base64,${image.data}`, x, y);

  before(async () => {
    site = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.endsWith('.js') && req.headers.origin === 'null') refused.push(url.pathname); // Chrome reports these as CORS errors.
      const html = (text, headers = {}) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', ...headers }).end(text);
      if (url.pathname === '/pixel.png') return res.writeHead(200, { 'Content-Type': 'image/png' }).end(PIXEL);
      if (url.pathname === '/jump.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end("setTimeout(() => { location.href = '/about'; }, 100)");
      const script = {
        '/js/classic.js': "document.getElementById('a').textContent = location.pathname + ' ' + document.currentScript.src.endsWith('/js/classic.js'); const s = document.createElement('script'); s.src = '/js/late.js'; document.head.appendChild(s);",
        '/js/late.js': "document.getElementById('b').textContent = 'late ' + window.location.pathname;",
        '/js/main.js': "import { name } from 'kit'; import * as self from './main.js'; document.getElementById('c').textContent = name + ' ' + new URL(import.meta.url).pathname; import('./extra.js').then((m) => { document.getElementById('d').textContent = m.default; });",
        '/js/kit.js': "export const name = 'kit on ' + location.pathname;",
        '/js/extra.js': "import { name } from './kit.js'; export default 'extra and ' + name;",
      }[url.pathname];
      if (script) return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(script);
      if (url.pathname === '/data') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ cookie: req.headers.cookie || 'none' }));
      if (url.pathname === '/robot') return res.writeHead(403, { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' }).end('<title>Just a moment...</title><p>Checking that you are not a robot, please wait a little.</p>');
      if (url.pathname === '/file') return res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="prices.csv"' }).end('a,1');
      if (url.pathname === '/search') return html(`<title>Results</title><h1>Results for ${url.search}</h1>`);
      if (url.pathname === '/order') {
        let body = '';
        req.on('data', (c) => { body += c; }).on('end', () => html(`<title>Ordered</title><h1>Got ${body} with ${req.headers.cookie}</h1>`));
        return undefined;
      }
      if (url.pathname === '/late') return void setTimeout(() => html(PAGES['/late']), 1500); // Embedded pages can be slow.
      if (url.pathname === '/old') return res.writeHead(301, { Location: '/about' }).end();
      return PAGES[url.pathname] ? html(PAGES[url.pathname], url.pathname === '/' ? { 'Set-Cookie': 'visit=7; Path=/; HttpOnly' } : {}) : res.writeHead(404, { 'Content-Type': 'text/html' }).end('<title>Lost</title><h1>There is nothing at this address</h1>');
    }).listen(0, '127.0.0.1');
    await new Promise((resolve) => site.once('listening', resolve));
    base = `http://127.0.0.1:${site.address().port}`;
    server = createApp({ osMcpHub: createOsMcpHub({ callsPerMinute: 2000 }) }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    // A public name that leads to a private address: this computer, by IPv6.
    sneaky = http.createServer((req, res) => { sneakyHits++; res.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Router</title><h1>Private settings of the router at home</h1>'); }).listen(site.address().port, '::1');
    await new Promise((resolve) => sneaky.once('listening', resolve));
    extension = testExtension(origin, base);
    chrome = await launchChrome(chromePath, { extension, args: ['--host-resolver-rules=MAP sneaky.example [::1]'] });
    page = await chrome.open(`${origin}/?store=tools`);
    await until(() => inPage(() => Boolean(document.querySelector('.os-store'))), 'the desktop');
    client = new Client({ name: 'browser-test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp/code`)));
    const { code } = await call('pair', { agent_name: 'Tester' });
    await until(() => inPage(() => Boolean(document.querySelector('.os-pair-code-input'))), 'the pairing dialog');
    await inPage((value) => {
      const input = document.querySelector('.os-pair-code-input');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.os-pair-modal input[type=radio][value=use_apps]').click();
    }, code);
    await clickText('Approve pairing');
    await until(async () => (await call('status').catch(() => null))?.paired, 'pairing'); // An error until then.
    await call('apps.open', { slug: 'browser' });
    await until(async () => (await client.listTools()).tools.some((t) => t.name === 'apps.browser.navigate'), 'the Browser tools');
  });
  after(async () => {
    await client?.close();
    await chrome?.close();
    if (extension) rmSync(extension, { recursive: true, force: true });
    for (const s of [site, sneaky, server]) { s?.closeAllConnections(); s?.close(); }
  });

  it('opens a page that refuses to be framed, and outlines it', async () => {
    const at = await goTo('/');
    assert.equal(at.title, 'Shop');
    const { outline, viewport } = await use('snapshot');
    assert.ok(viewport.width > 300);
    assert.match(outline, /heading 1 "Garden shop" \[e\d+\]/);
    assert.match(outline, /navigation "Main"/);
    assert.match(outline, /link "About us" \[e\d+\] → \/about/);
    assert.match(outline, /text: Fresh tomato plants\./);
    assert.match(outline, /combobox "Kind" .*selected: "Any"/);
    assert.match(outline, /checkbox "In stock" .*not checked/);
    assert.doesNotMatch(outline, /Hidden words/);
    assert.match((await use('read_text')).text, /Fresh tomato plants/);
    const first = await use('snapshot', { max_chars: 500 });
    assert.ok(first.next_offset > 0);
    assert.ok(!(await use('snapshot', { offset: first.next_offset })).outline.includes('About us'));
  });

  it('clicks, runs the page’s own handlers, and follows links, history and redirects', async () => {
    await use('click', { ref: await refFor('Show more') });
    assert.match((await use('read_text')).text, /Clicked \d+ at http:/);
    const about = await use('click', { ref: await refFor('About us') });
    assert.equal(about.title, 'About');
    assert.equal(about.changed_address, true);
    assert.equal((await use('history', { action: 'back' })).title, 'Shop');
    assert.equal((await use('history', { action: 'forward' })).title, 'About');
    await assert.rejects(use('history', { action: 'forward' }), /no page to go forward/);
    assert.equal((await goTo('/old')).url, `${base}/about`);
    assert.equal((await goTo('/refresh')).title, 'About');
    assert.match((await use('navigate', { url: `${base}/nowhere` })).title, /Lost/);
  });

  it('opens new tabs from links and manages them', async () => {
    await goTo('/');
    const { opened_tab: away } = await use('click', { ref: await refFor('New window') });
    assert.equal(away.title, 'Away');
    const { tabs } = await use('tabs');
    assert.equal(tabs.length, 2);
    assert.equal((await use('tabs', { action: 'close', tab: away.tab })).tabs.length, 1);
    await assert.rejects(use('snapshot', { tab: 't99' }), /no tab t99/);
  });

  it('fills in and sends forms with the site’s cookies', async () => {
    await goTo('/');
    await use('set_field', { ref: await refFor('combobox "Kind"'), value: 'Herbs' });
    await use('set_field', { ref: await refFor('checkbox "In stock"'), checked: true });
    const found = await use('type', { ref: await refFor('Search plants'), text: 'mint & sage', submit: true });
    assert.equal(found.url, `${base}/search?q=mint+%26+sage&kind=h&stock=1`);
    await goTo('/');
    await use('type', { ref: await refFor('textbox "Item"'), text: 'seeds' });
    await use('click', { ref: await refFor('button "Order"') });
    assert.match((await use('read_text')).text, /Got item=seeds with .*visit=7/);
  });

  it('gives page scripts storage, cookies, requests and history', async () => {
    await goTo('/app');
    await use('wait_for', { text: 'Loaded' });
    const { text } = await use('read_text');
    assert.match(text, /js=1/);
    assert.match(text, / 5$/m);
    assert.equal((await use('run_script', { code: 'document.title' })).result, 'XHR 200');
    const next = await use('click', { ref: await refFor('Next view') });
    assert.equal(next.url, `${base}/app/two`);
    assert.equal((await use('history', { action: 'back' })).url, `${base}/app`);
    await use('wait_for', { text: 'First view' });
  });

  it('follows a script that moves to another address', async () => {
    await goTo('/jump');
    await until(async () => (await use('tabs')).tabs[0].title === 'About', 'the new page');
    assert.equal((await use('tabs')).tabs[0].url, `${base}/about?from=script`);
    await goTo('/jump-file');
    await until(async () => (await use('tabs')).tabs[0].title === 'About', 'the page its script file opened');
    await goTo('/jump-hidden');
    await until(async () => /moved on by itself/.test((await use('tabs')).tabs[0].problem), 'the explanation');
    assert.match((await use('navigate', { url: `${base}/jump-hidden`, page_scripts: false })).title, /Jump in disguise/);
  });

  it('runs script files, modules and scripts added later at the page’s own address', async () => {
    await goTo('/files');
    await use('wait_for', { text: 'extra and' });
    const { text } = await use('read_text');
    for (const line of ['/files true', 'late /files', 'kit on /files /js/main.js', 'extra and kit on /files']) assert.ok(text.includes(line), `${line} in ${text}`);
    assert.deepEqual(refused, [], 'nothing is asked for in a way the site refuses');
  });

  it('works inside embedded pages, by ref and by point, without cookies', async () => {
    await goTo('/');
    await goTo('/host');
    await until(async () => (await use('snapshot', { frame: 'f1' }).catch(() => null))?.outline.includes('Book'), 'the embedded page');
    assert.match((await use('snapshot')).outline, /embedded page "Booking" \[frame f1\]/);
    const { outline } = await use('snapshot', { frame: 'f1' });
    const book = /button "Book" \[(f1:e\d+)\]/.exec(outline)[1];
    await use('annotate', { ref: book, text: 'This one' });
    assert.equal((await use('annotations')).in_embedded_pages[0].marks[0].text, 'This one');
    await use('annotations', { action: 'clear' });
    const image = (await raw('apps.browser.screenshot')).content.find((c) => c.type === 'image');
    const [r, g, b] = await pixel(image, 20 + 300, 100 + 150);
    assert.ok(b > 220 && r < 40 && g < 40, `the embedded page is in the screenshot: ${[r, g, b]}`);
    const clicked = await use('click', { x: 20 + 50, y: 100 + 30 });
    assert.equal(clicked.frame, 'f1');
    assert.match((await use('read_text', { frame: 'f1' })).text, /Booked by nobody/);
    await use('type', { ref: /textbox "Guest" \[(f1:e\d+)\]/.exec(outline)[1], text: 'Ada' });
    assert.equal((await use('run_script', { frame: 'f1', code: 'document.querySelector("input").value + location.pathname' })).result, 'Ada/inner');
    const { in_embedded_pages: found } = await use('find', { query: 'Added later' });
    assert.equal(found[0].frame, 'f2');
    await use('click', { ref: /link "Next step" \[(f1:e\d+)\]/.exec(outline)[1] });
    assert.match((await use('read_text', { frame: 'f1' })).text, /Added later/);
    assert.equal((await use('tabs')).tabs[0].url, `${base}/host`);
  });

  it('marks up the page where the person and screenshots see it', async () => {
    await goTo('/marks');
    const mark = await use('annotate', { ref: await refFor('Target'), kind: 'highlight', color: 'red', text: 'Press this' });
    assert.deepEqual([mark.x, mark.y, mark.width, mark.height, mark.by], [200, 150, 120, 40, 'agent']);
    assert.match(mark.element, /button "Target"/);
    await use('annotate', { x: 400, y: 100, to_x: 500, to_y: 200 });
    await use('annotate', { x: 600, y: 200, width: 100, height: 60, color: 'green' });
    const shot = async () => (await raw('apps.browser.screenshot')).content.find((c) => c.type === 'image');
    const isGreen = ([r, g, b]) => g > r + 40 && g > b + 25;
    assert.ok(isGreen(await pixel(await shot(), 650, 264)), 'the box is drawn');
    await use('scroll', { direction: 'down', pages: 0.1 });
    const moved = (await use('annotations')).marks;
    assert.ok(moved[0].y < 150 && moved[2].y - moved[0].y === 50, 'marks move with the page');
    assert.ok(isGreen(await pixel(await shot(), 650, moved[2].y + 64)), 'and are drawn there');
    assert.equal((await use('annotate', { id: '3', text: 'Changed' })).text, 'Changed');
    await assert.rejects(use('annotate', { kind: 'arrow', x: 1, y: 1 }), /needs a ref/);
    assert.equal((await use('annotations', { action: 'clear', id: '1' })).left, 2);
    assert.equal((await use('annotations', { action: 'clear' })).left, 0);
    assert.doesNotMatch((await use('snapshot')).outline, /marks/);
  });

  it('lets the person mark things for the agent', async () => {
    await goTo('/marks');
    const app = await chrome.frame((url) => url.includes('/experiments/browser/sim'));
    await app.evaluate("document.querySelector('#mark').click()");
    const at = await app.evaluate("(() => { const r = document.querySelector('.pages iframe[data-on]').getBoundingClientRect(); return [r.x, r.y]; })()");
    const window = await inPage(() => { const r = document.querySelector('.os-window[data-slug="browser"] iframe').getBoundingClientRect(); return [r.x, r.y]; });
    const mouse = (type, x, y) => page.send('Input.dispatchMouseEvent', { type, x: window[0] + at[0] + x, y: window[1] + at[1] + y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await until(() => use('annotations').then(() => true), 'the page');
    await mouse('mousePressed', 250, 170);
    await mouse('mouseReleased', 250, 170);
    await until(async () => (await use('annotations')).marks.length === 1, 'the mark');
    await until(() => app.evaluate("!document.querySelector('#mark-form').hidden"), 'the note field');
    await app.evaluate("document.querySelector('#mark-text').value = 'Make it bigger'; document.querySelector('#mark-form').requestSubmit()");
    await until(async () => (await use('annotations')).marks[0].text === 'Make it bigger', 'the note');
    const [mark] = (await use('annotations')).marks;
    assert.equal(mark.by, 'person');
    assert.match(mark.element, /button "Target" \[e\d+\]/);
    await mouse('mousePressed', 400, 100); await mouse('mouseMoved', 480, 160); await mouse('mouseReleased', 480, 160);
    await until(async () => (await use('annotations')).marks.length === 2, 'the box');
    const box = (await use('annotations')).marks[1];
    assert.deepEqual([box.kind, box.x, box.y, box.width, box.height], ['box', 400, 100, 80, 60]);
    await app.evaluate("document.querySelector('#mark-done').click()");
    assert.equal(await app.evaluate("document.querySelector('#mark-bar').hidden"), true);
  });

  it('shows the console and the requests of a page', async () => {
    await goTo('/noisy');
    await until(async () => (await use('console', { query: 'broke here' })).total, 'the error');
    const { messages } = await use('console');
    assert.ok(messages.some((m) => m.level === 'warn' && m.text === 'careful {"a":1}'));
    const { page: own, requests } = await use('network');
    assert.equal(own.status, 200);
    assert.equal(requests[0].url, `${base}/data`);
    assert.match((await use('network', { id: requests[0].id })).body, /cookie/);
  });

  it('stops while the person has paused it', async () => {
    const app = await chrome.frame((url) => url.includes('/experiments/browser/sim'));
    await app.evaluate("document.querySelector('#agent').click()");
    await assert.rejects(use('run_script', { code: '1' }), /paused/);
    await assert.rejects(use('annotate', { x: 1, y: 1 }), /paused/);
    await app.evaluate("document.querySelector('#agent').click()");
    assert.ok((await use('tabs')).tabs.length);
  });

  it('shows a page without its scripts when they wipe it', async () => {
    await goTo('/wipe');
    await use('wait_for', { text: 'Plain words', seconds: 8 });
    assert.equal((await use('tabs')).tabs[0].page_scripts, 'off');
    assert.equal((await use('tabs')).tabs[0].url, `${base}/wipe`);
    assert.equal((await use('run_script', { code: '1 + 1' })).result, '2');
  });

  it('says so when a site answers with a robot check', async () => {
    const at = await goTo('/robot');
    assert.match(at.problem, /check for robots/);
    assert.equal(at.url, `${base}/robot`);
  });

  it('hands back nothing from a private address, whatever its name', async () => {
    const at = await use('navigate', { url: `http://sneaky.example:${site.address().port}/` });
    assert.match(at.problem, /private network/);
    assert.ok(sneakyHits > 0, 'the name did lead there');
    for (const url of ['http://192.168.1.1/', 'http://localhost/', `http://127.0.0.1:${server.address().port}/`]) assert.ok((await use('navigate', { url })).problem, url);
  });

  it('answers the desktop only, not apps or their pages', async () => {
    const app = await chrome.frame((url) => url.includes('/experiments/browser/sim'));
    assert.equal(await app.evaluate(`new Promise((resolve) => {
      addEventListener('message', (e) => { if (e.data?.phyExt === 'answer') resolve('answered'); });
      for (const w of [window, parent]) w.postMessage({ phyExt: 'ask', id: 'x', method: 'web.fetch', params: { url: '${base}/about' } }, '*');
      setTimeout(() => resolve('silence'), 600);
    })`), 'silence');
  });

  it('refuses passwords and covered buttons', async () => {
    await goTo('/login');
    await assert.rejects(use('type', { ref: await refFor('password'), text: 'x' }), /Passwords cannot/);
    const sent = await use('click', { ref: await refFor('button "Go"') });
    assert.match(sent.notice, /not sent/);
    assert.equal(sent.title, 'Sign in');
    await goTo('/covered');
    const under = await refFor('button "Under"');
    await assert.rejects(use('click', { ref: under }), /covers it/);
    await use('click', { ref: await refFor('button "Accept"') });
    assert.equal((await use('click', { ref: under })).title, 'Got it');
  });

  it('takes a screenshot whose pixels match the page', async () => {
    await goTo('/');
    const result = await raw('apps.browser.screenshot');
    const image = result.content.find((c) => c.type === 'image');
    assert.equal(image.mimeType, 'image/jpeg');
    if (process.env.SHOTS) (await import('node:fs')).writeFileSync(`${process.env.SHOTS}/page.jpg`, Buffer.from(image.data, 'base64'));
    const info = JSON.parse(result.content.find((c) => c.type === 'text').text);
    const box = JSON.parse((await use('run_script', { code: 'const r = document.querySelector("img").getBoundingClientRect(); return [r.x, r.y, r.width, r.height, innerWidth, innerHeight];' })).result);
    const [r, g, b, w, h] = await inPage(async (src, x, y) => {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3), img.width, img.height];
    }, `data:image/jpeg;base64,${image.data}`, box[0] + 30, box[1] + 30);
    const red = JSON.parse((await use('run_script', { code: 'const b = await (await fetch("/pixel.png")).blob(); const i = await createImageBitmap(b); const c = new OffscreenCanvas(1, 1).getContext("2d"); c.drawImage(i, 0, 0); const [red, green, blue, a] = c.getImageData(0, 0, 1, 1).data; return [red, green, blue].map((v) => Math.round(v * a / 255 + 255 - a));' })).result); // On white.
    assert.deepEqual([w, h], [box[4], box[5]]);
    assert.equal(info.viewport.width, w);
    assert.ok(Math.abs(r - red[0]) < 12 && Math.abs(g - red[1]) < 12 && Math.abs(b - red[2]) < 12, `${[r, g, b]} is like ${red}`);
  });

  it('saves a file into Files', async () => {
    const at = await goTo('/file');
    assert.equal(at.file.name, 'prices.csv');
    assert.match((await use('save_file')).path, /\/apps\/browser\/prices\.csv$/);
  });

  it('keeps a hostile page inside its frame', async () => {
    const before = (await use('tabs')).tabs.length;
    await goTo('/evil');
    await use('wait_for', { seconds: 1 });
    const { got, reached } = JSON.parse((await use('run_script', { code: 'report()' })).result);
    assert.deepEqual(got, [], 'neither the app nor the desktop answered the page');
    assert.deepEqual(reached, ['blocked', 'blocked']);
    assert.equal((await use('tabs')).tabs.length, before);
    assert.ok(await inPage(() => Boolean(document.querySelector('.os-window[data-slug="browser"]'))), 'the desktop is still there');
  });
});
