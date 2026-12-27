/* An agent at /tools/mcp drives Code Studio, Project Board and Archive Manager on a real desktop, each from closed. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { unzipSync } from 'fflate';
import { createApp } from '../../src/app.js';
import { findChrome, launchChrome, until } from './chrome.mjs';
import { driver, startServer } from './desktop.mjs';

const chromePath = findChrome();
const shots = process.env.WEBOS_SHOTS;

describe('Apps driven by an agent of /tools/mcp', { skip: !chromePath && 'set CHROME_PATH to run browser tests', timeout: 90_000 }, () => {
  let server;
  let chrome;
  let desktop;
  let client;
  const shot = async (name) => { if (shots) await desktop.screenshot(path.join(shots, `agent-${name}.png`)); };
  async function raw(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    return { error: result.isError, text: result.content[0].text };
  }
  const on = (app) => async (tool, args) => {
    const { error, text } = await raw(`apps.${app}.${tool}`, args);
    if (error) throw new Error(text);
    return JSON.parse(text);
  };

  before(async () => {
    server = await startServer(createApp({ publicUrl: 'http://localhost', oauthOptions: { rateLimit: false } }));
    chrome = await launchChrome(chromePath);
    const page = await chrome.open(`${server.origin}/`);
    desktop = driver(page, () => chrome);
    await desktop.skipIntro().catch(() => {});
    client = new Client({ name: 'apps-test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${server.origin}/tools/mcp/code`)));
    const { code } = JSON.parse((await raw('pair', { agent_name: 'Helper' })).text);
    await until(() => desktop.run((value) => {
      const input = document.querySelector('.os-pair-code-input');
      if (!input) return false;
      input.value = value;
      return true;
    }, code), 'the pairing dialog');
    assert.match(await desktop.run(() => document.querySelector('.os-pair-modal').textContent), /access to the Tools apps only/);
    assert.equal(await desktop.run(() => document.querySelectorAll('.os-pair-modal input[type=radio]').length), 0, 'there is no level to choose');
    await shot('pairing');
    await desktop.click('Approve pairing');
    await until(async () => { const { error, text } = await raw('status'); return !error && JSON.parse(text).paired; }, 'pairing');
  });
  after(async () => {
    await client?.close().catch(() => {});
    await chrome?.close();
    await server?.close();
  });

  it('lists the tools of every closed app, and nothing of the desktop', async () => {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    for (const name of ['apps.code-studio.edit_file', 'apps.project-board.create_card', 'apps.archive-manager.extract', 'apps.notes.create_note']) assert.ok(names.includes(name), name);
    assert.equal(names.some((name) => /^(files|windows|desktop|workspace)\./.test(name)), false);
    assert.equal((await raw('files.list')).error, true);
  });

  it('keeps a board: cards, columns and boards', async () => {
    const board = on('project-board');
    const first = await board('create_card', { title: 'Write brief', labels: ['docs'], due: '2027-01-05', links: ['/Research/brief.md'] });
    assert.deepEqual([first.column, first.position, first.links[0].title], ['To do', 0, 'brief.md']);
    const second = await board('create_card', { title: 'Ship it', column: 'Doing' });
    await board('update_card', { id: first.id, description: 'Two pages', title: 'Write the brief' });
    assert.deepEqual((await board('move_card', { id: first.id, column: 'doing', position: 0 })).position, 0);
    const review = await board('create_column', { title: 'Review', position: 2 });
    await board('move_card', { id: second.id, column: review.id });
    await assert.rejects(board('delete_column', { column: 'Review' }), /1 cards/);
    await board('update_column', { column: 'Review', title: 'Checking' });
    assert.deepEqual((await board('get_board')).columns.map((col) => [col.title, col.cards.length]), [['To do', 0], ['Doing', 1], ['Checking', 1], ['Done', 0]]);
    await shot('board');
    assert.equal((await board('delete_column', { column: 'Checking', move_cards_to: 'Done' })).moved_cards, 1);
    assert.equal((await board('list_cards', { query: 'brief', due_before: '2027-02-01' })).cards[0].description, 'Two pages');
    await board('delete_card', { id: second.id });
    await assert.rejects(board('move_card', { id: second.id }), /no card/);
    await assert.rejects(board('update_card', { id: first.id, due: 'soon' }), /YYYY-MM-DD/);
    const saved = JSON.parse(await desktop.fileText('/apps/project-board/board.phyboard'));
    assert.deepEqual(saved.cards.map((card) => card.title), ['Write the brief']);

    const made = await board('create_board', { title: 'Home', columns: ['Later', 'Now'] });
    assert.deepEqual(made.columns.map((col) => col.title), ['Later', 'Now']);
    await board('rename_board', { title: 'House' });
    assert.equal((await board('list_boards')).boards.length, 2);
    await board('delete_board', { path: 'home.phyboard' });
    assert.equal((await board('get_board')).columns.length, 3, 'back to the other board');
  });

  it('builds a site and sees what the preview says', async () => {
    const code = on('code-studio');
    assert.deepEqual((await code('list_files')).files.map((file) => file.path), ['app.js', 'index.html', 'styles.css']);
    const made = await code('write_file', { path: 'extra.js', content: "console.log('extra runs');\nmissing();\n" });
    assert.equal(made.created, true);
    await code('edit_file', { path: 'index.html', edits: [{ old_text: '<script src="app.js"></script>', new_text: '<script src="extra.js"></script>' }] });
    await assert.rejects(code('edit_file', { path: 'index.html', edits: [{ old_text: 'nowhere', new_text: 'x' }] }), /found 0 times/);
    let run = await code('run_preview');
    assert.equal(run.errors, 1, JSON.stringify(run));
    assert.ok(run.console.some((line) => line.text.includes('extra runs')));
    await code('edit_file', { path: 'extra.js', edits: [{ old_text: 'missing();\n', new_text: '' }] });
    run = await code('run_preview', { entry: 'index.html' });
    assert.equal(run.errors, 0, JSON.stringify(run));
    await shot('code');
    assert.deepEqual((await code('search', { query: 'EXTRA' })).matches.map((match) => match.path).sort(), ['extra.js', 'index.html']);
    await code('rename_file', { path: 'extra.js', to: 'main.js' });
    assert.match((await code('read_file', { path: 'main.js', to_line: 1 })).content, /extra runs/);
    await code('write_file', { path: 'pages/about.html', content: '<h1>About</h1>' });
    assert.equal(await desktop.fileText('/apps/code-studio/pages/about.html'), '<h1>About</h1>');
    await code('delete_file', { path: 'main.js' });
    // An image leaves in the ZIP byte for byte.
    const png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 254];
    await desktop.run(async (bytes) => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      await createFs(await openStorage()).writeFile('/apps/code-studio/dot.png', new Uint8Array(bytes));
    }, png);
    await assert.rejects(code('read_file', { path: 'main.js' }), /no file/);
    await assert.rejects(code('write_file', { path: '../notes/x.html', content: '' }), /inside the site/);
    const exported = await code('export_zip');
    assert.equal(exported.path, 'site.zip');
    assert.ok(exported.files.includes('dot.png'));
    const packed = await desktop.run(async () => {
      const { openStorage } = await import('/os/storage.js');
      const { createFs } = await import('/os/fs.js');
      return createFs(await openStorage()).readFile('/apps/code-studio/site.zip').then((file) => file.content);
    });
    assert.deepEqual([...unzipSync(Buffer.from(packed, 'base64'))['dot.png']], png);
    assert.match((await code('make_package', { id: 'org.example.site', version: '1.0.0', title: 'Site' })).path, /org\.example\.site-1\.0\.0\.zip/);
    await assert.rejects(code('make_package', { id: 'bad id', version: '1.0.0', title: 'Site' }));

    // What the person is typing is never overwritten.
    const frame = await desktop.app('code-studio');
    await frame.run(() => { const { files } = window.CodeStudio; files.get('index.html'); document.querySelector('[data-path="index.html"]').click(); });
    await frame.run(() => { const view = document.querySelector('.cm-content'); view.focus(); document.execCommand('insertText', false, 'typed by hand '); });
    await assert.rejects(code('write_file', { path: 'index.html', content: 'gone' }), /unsaved edits/);
  });

  it('makes, reads, changes and extracts archives', async () => {
    const zip = on('archive-manager');
    const made = await zip('create_archive', { name: 'pack', texts: [{ path: 'a.txt', text: 'one' }, { path: 'docs/b.txt', text: 'two' }] });
    assert.deepEqual(made, { path: 'pack.zip', files: ['a.txt', 'docs/b.txt'] });
    assert.deepEqual((await zip('open_archive', { path: 'pack.zip' })).files.map((file) => file.size), [3, 3]);
    assert.equal((await zip('read_entry', { path: 'docs/b.txt' })).text, 'two');
    assert.deepEqual((await zip('extract', { paths: ['a.txt'] })).extracted, ['pack/a.txt']);
    assert.deepEqual((await zip('extract', { to: 'pack' })).extracted, ['pack/a (2).txt', 'pack/docs/b.txt'], 'nothing is replaced');
    assert.equal(await desktop.fileText('/apps/archive-manager/pack/docs/b.txt'), 'two');
    const changed = await zip('update_archive', { path: 'pack.zip', add: ['pack/a.txt'], texts: [{ path: 'a.txt', text: 'new' }], remove: ['docs/b.txt'] });
    assert.deepEqual(changed.files, ['a.txt', 'pack/a.txt']);
    assert.equal((await zip('read_entry', { path: 'a.txt' })).text, 'new', 'the open archive is read again');
    await shot('archive');
    // A binary file comes out of an archive as it went in.
    await zip('create_archive', { name: 'outer', paths: ['pack.zip'] });
    await zip('open_archive', { path: 'outer.zip' });
    const [copy] = (await zip('extract', { to: 'copy' })).extracted;
    assert.deepEqual((await zip('open_archive', { path: copy })).files.map((file) => file.path), ['a.txt', 'pack/a.txt']);
    await zip('open_archive', { path: 'pack.zip' });
    await assert.rejects(zip('create_archive', { name: 'x', texts: [{ path: '../evil', text: '' }] }), /Unsafe/);
    await assert.rejects(zip('delete_archive', { path: 'pack/a.txt' }), /\.zip/);
    await zip('delete_archive', { path: 'pack.zip' });
    await assert.rejects(zip('list_archive'), /No archive is open/);
    assert.equal((await zip('list_files')).files.some((file) => file.path === 'pack.zip'), false);
  });

  it('signs in for one app, which a call opens', async () => {
    const REDIRECT = 'http://127.0.0.1:9/callback';
    const resource = 'http://localhost/tools/notes/mcp';
    const post = (at, body, type) => fetch(server.origin + at, { method: 'POST', headers: { 'Content-Type': type }, body }).then((r) => r.json());
    const reg = await post('/register', JSON.stringify({ client_name: 'Writer', redirect_uris: [REDIRECT] }), 'application/json');
    const verifier = randomBytes(32).toString('base64url');
    const query = new URLSearchParams({
      response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), resource,
    });
    const location = (await fetch(`${server.origin}/authorize?${query}`, { redirect: 'manual' })).headers.get('location');
    const consent = driver(await chrome.open(server.origin + location), () => chrome);
    const asked = await until(() => consent.run(() => document.querySelector('.os-pair-modal')?.textContent), 'the consent dialog');
    assert.match(asked, /Connect Writer to Notes\?.*Nothing else is open to it/);
    if (shots) await consent.screenshot(path.join(shots, 'agent-connect.png'));
    await consent.run(() => {
      const real = window.fetch;
      window.fetch = async (...args) => {
        const res = await real(...args);
        if (String(args[0]).includes('/oauth/approve')) window.approved = await res.clone().json();
        return res;
      };
      window.navigation?.addEventListener('navigate', (event) => { if (!event.destination.url.startsWith(window.location.origin)) event.preventDefault(); });
    });
    await consent.click('Connect');
    const redirect = await until(() => consent.run(() => window.approved?.redirect ?? null), 'the approval');
    const tokens = await post('/token', new URLSearchParams({
      grant_type: 'authorization_code', client_id: reg.client_id, code: new URL(redirect).searchParams.get('code'),
      code_verifier: verifier, redirect_uri: REDIRECT, resource,
    }).toString(), 'application/x-www-form-urlencoded');
    const open = async (at) => {
      const agent = new Client({ name: 'writer', version: '1' });
      await agent.connect(new StreamableHTTPClientTransport(new URL(server.origin + at), { requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } }));
      return agent;
    };
    await assert.rejects(open('/mcp'));
    const agent = await open('/tools/notes/mcp');
    try {
      const made = await until(async () => {
        const result = await agent.callTool({ name: 'apps.notes.create_note', arguments: { text: '# From outside' } });
        return !result.isError && result;
      }, 'the note');
      assert.match(made.content[0].text, /From outside/);
      assert.equal((await agent.callTool({ name: 'apps.project-board.get_board', arguments: {} })).isError, true);
    } finally { await agent.close(); }
  });
});
