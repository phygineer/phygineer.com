import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DOCS_FILE, buildDocs, renderDocs } from '../scripts/docs-content.mjs';
import { OS_TOOLS } from '../public/os/agent-tools.js';
import { ALL_WORKSPACE_TOOLS } from '../public/os/workspace-tools.js';
import { createBuiltinSims } from '../src/builtin-sims.js';
import '../builtin-sims/docs/core.js';

const { example, fileName, fromFile, params, search, toFile } = globalThis.DocsCore;
const docs = buildDocs();

describe('Docs content', () => {
  it('is up to date', () => {
    assert.ok(readFileSync(DOCS_FILE, 'utf8') === renderDocs(), 'builtin-sims/docs/content.js is out of date: run `npm run docs`');
  });

  it('has every tool the desktop supports', () => {
    const sims = createBuiltinSims();
    const names = new Set(docs.tools.map((tool) => (tool.app ? `apps.${tool.app}.${tool.name}` : tool.name)));
    for (const tool of [...OS_TOOLS, ...ALL_WORKSPACE_TOOLS]) assert.ok(names.has(tool.name), tool.name);
    for (const slug of sims.list()) for (const tool of sims.mcp(slug)?.tools ?? []) assert.ok(names.has(`apps.${slug}.${tool.name}`), `${slug} ${tool.name}`);
    for (const name of ['pair', 'status', 'apps.tools', 'apps.call']) assert.ok(names.has(name), name);
    assert.equal(names.size, docs.tools.length, 'no tool is listed twice');
  });

  it('only links to pages that exist, and names only tools that exist', () => {
    const ids = new Set(['tools', ...docs.pages.map((page) => page.id), ...docs.sections.map((section) => `tools/${section.id}`)]);
    const names = new Set(docs.tools.map((tool) => tool.name));
    for (const page of docs.pages) {
      assert.ok(page.title && page.summary && page.markdown, page.id);
      assert.doesNotMatch(page.markdown, /\{\{|\]\(\.\.?\//, page.id);
      for (const [, id] of page.markdown.matchAll(/\]\(#([^)]+)\)/g)) {
        const heading = page.markdown.toLowerCase().includes(`## ${id.replace(/-/g, ' ')}`);
        assert.ok(ids.has(id) || heading, `${page.id} links to #${id}`);
      }
      for (const [, path] of page.markdown.matchAll(/\]\(https:\/\/github\.com\/phygineer\/phygineer\.com\/blob\/main\/([^)#]+)/g)) assert.ok(existsSync(path), `${page.id} links to ${path}`);
      for (const [, name] of page.markdown.matchAll(/`((?:workspace|files|windows|apps|desktop|dock|store|backup|notifications|settings|widgets)\.[a-z_]+)`/g)) assert.ok(names.has(name), `${page.id} names ${name}`);
    }
  });
});

describe('Docs core', () => {
  it('describes nested inputs and makes an example', () => {
    const tool = { name: 'go', app: 'x', schema: { type: 'object', required: ['kind', 'ops'], properties: {
      kind: { type: 'string', enum: ['a', 'b'] },
      ops: { type: 'array', maxItems: 3, items: { type: 'object', required: ['path'], properties: { path: { type: 'string' }, n: { type: 'integer', minimum: 2 } } } },
    } } };
    assert.deepEqual(params(tool.schema).map((row) => [row.name, row.type, row.required]), [
      ['kind', 'choice', true], ['ops', 'list of object', true], ['ops[].path', 'string', true], ['ops[].n', 'integer', false],
    ]);
    assert.deepEqual(example(tool), { name: 'apps.call', arguments: { slug: 'x', tool: 'go', arguments: { kind: 'a', ops: [{ path: '<path>' }] } } });
    for (const each of docs.tools) JSON.stringify([params(each.schema), example(each)]);
  });

  it('finds tools and pages, and needs every word', () => {
    assert.equal(search('files.read', docs)[0].name, 'files.read');
    assert.equal(search('make qr', docs)[0].name, 'make_qr');
    assert.ok(search('connect agent', docs).slice(0, 5).some((hit) => hit.id === 'connect'));
    assert.deepEqual(search('files zzzz', docs), []);
    assert.deepEqual(search('  ', docs), []);
    for (const hit of search('pairing code', docs)) assert.ok(hit.text.length <= 1000);
  });

  it('keeps a page through its file', () => {
    assert.equal(fileName('  Release: v1/2 नोट्स '), 'release-v1-2-नोट्स');
    assert.equal(fileName('***'), 'page');
    assert.throws(() => fileName(' '), /title/);
    const page = fromFile('a.md', toFile('My page', '## One\n\ntext'));
    assert.deepEqual([page.id, page.title, page.markdown], ['my/a', 'My page', '## One\n\ntext']);
    assert.equal(fromFile('plain.md', 'no heading').title, 'plain');
    assert.equal(fromFile('a.md', '## Not a title\n').title, 'a');
  });
});
