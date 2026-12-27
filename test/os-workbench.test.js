import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFixtureProvider } from '../public/os/provider-fixture.js';
import { INVALID_JSON } from '../public/os/providers/shared.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { checkArgs, computeLineDiff, createPaths, importLegacy, toolsFor } from '../public/os/workbench-core.js';
import { WORKSPACE, project, say, use } from './helpers-agent.js';

const file = (path) => ({ kind: 'file', path });
const lastResult = (provider) => provider.requests.at(-1).messages.at(-1);
const KEY = 'sk-ant-api03-TESTONLYNOTAREALKEY';

describe('line diff', () => {
  it('compares, and rebuilds both sides exactly', () => {
    const cases = [['a\nb\nc', 'a\nX\nc'], [null, 'a\nb'], ['a\nb', ''], ['a\nb\nc\nd', 'b\nc\nz\nd'], ['same', 'same'], ['x\n', 'x']];
    for (const [before, after] of cases) {
      const diff = computeLineDiff(before, after);
      const side = (skip) => diff.filter((row) => row.type !== skip).map((row) => row.text).join('\n');
      assert.equal(side('add'), before ?? '');
      assert.equal(side('remove'), after);
    }
    assert.deepEqual(computeLineDiff('a\nb\nc', 'a\nX\nc').map((row) => row.type), ['context', 'remove', 'add', 'context']);
  });
  it('stays fast on long files', () => {
    const long = Array.from({ length: 20_000 }, (_, i) => `line ${i}`);
    const other = long.map((line, i) => (i % 2 ? line : `${line}!`));
    const started = Date.now();
    computeLineDiff(long.join('\n'), other.join('\n'));
    assert.ok(Date.now() - started < 1500);
  });
});

describe('paths, tools and arguments', () => {
  it('keeps paths inside the project', () => {
    const paths = createPaths(['/Research', '/Other']);
    assert.equal(paths.full('a/b.md'), '/Research/a/b.md');
    assert.equal(paths.full('/Research/a.md'), '/Research/a.md');
    assert.equal(paths.full('/notes.md'), '/Research/notes.md');
    assert.equal(paths.full('/Other/x.md'), '/Other/x.md');
    assert.equal(paths.full('phy-doc:a%20b.pdf#page=2'), '/Research/a b.pdf');
    assert.equal(paths.short('/Research/a/b.md'), 'a/b.md');
    assert.equal(paths.short('/Other/x.md'), '/Other/x.md');
    assert.throws(() => paths.full('../secret'));
  });
  it('offers only what the scope and the model allow', () => {
    const names = (info, scope) => toolsFor(info, scope).map(({ name }) => name.replace('workspace.', ''));
    assert.ok(!names({ kind: 'remote', capabilities: { plan: true } }, 'picked').some((n) => ['list_files', 'search'].includes(n)));
    assert.ok(names({ kind: 'remote', capabilities: { plan: true } }, 'project').includes('search'));
    assert.deepEqual(names({ kind: 'local', capabilities: {} }, 'project'), ['list_files', 'read_file', 'read_pdf', 'write_file', 'append_file']);
  });
  it('checks arguments', () => {
    const { inputSchema } = toolsFor({ capabilities: { plan: true } }, 'picked').find(({ name }) => name === 'plan.update');
    assert.equal(checkArgs(inputSchema, { steps: [{ text: 'a', status: 'done' }] }), null);
    assert.match(checkArgs(inputSchema, { steps: [{ text: 'a', status: 'x' }] }), /one of/);
    assert.match(checkArgs(inputSchema, {}), /missing/);
    assert.match(checkArgs(inputSchema, { steps: 'a' }), /must be array/);
    assert.match(checkArgs(inputSchema, { steps: [], extra: 1 }), /not known/);
  });
});

describe('a run', () => {
  it('reads, proposes several changes and writes nothing before approval', async () => {
    const p = await project({
      files: { '/Research/a.md': 'one\ntwo\n', '/Research/old.md': 'old', '/Research/gone.md': 'gone' },
      turns: [
        [say('Reading.'), use('read_file', { path: 'a.md' })],
        [use('edit_file', { path: 'a.md', old_text: 'two', new_text: 'TWO' }), use('write_file', { path: 'sub/new.md', content: 'new' }),
          use('move_file', { path: 'old.md', to: 'kept.md' }), use('delete_file', { path: 'gone.md' }),
          use('plan.update', { steps: [{ text: 'Edit', status: 'done' }] }), { type: 'usage', input: 5, output: 7 }],
        [say('Four changes proposed.')],
      ],
    });
    const run = await p.run({ context: [file('/Research/a.md'), file('/Research/old.md'), file('/Research/gone.md')] });
    assert.equal(run.status, 'completed', JSON.stringify(run.error));
    assert.deepEqual(run.plan, [{ text: 'Edit', status: 'done' }]);
    assert.deepEqual(run.usage, { steps: 3, input: 5, output: 7 });
    const { reviews: [proposal] } = p.agent.getState();
    assert.deepEqual(proposal.ops.map(({ kind, path, status }) => [kind, path, status]), [
      ['write', '/Research/a.md', 'pending'], ['create', '/Research/sub/new.md', 'pending'],
      ['move', '/Research/old.md', 'pending'], ['delete', '/Research/gone.md', 'pending'],
    ]);
    assert.equal(await p.read('/Research/a.md'), 'one\ntwo\n');
    assert.equal(await p.read('/Research/sub/new.md'), null);
    assert.ok(!p.seen.some(({ tool }) => tool === 'workspace.write_file'));
    assert.deepEqual(p.grants.list(), [], 'no access is left behind');

    const [write, create, move, remove] = proposal.ops;
    const { before, after } = await p.agent.compare(proposal.id, write.id);
    assert.deepEqual([before, after], ['one\ntwo\n', 'one\nTWO\n']);
    await p.agent.decline(proposal.id, [create.id]);
    await p.agent.approve(proposal.id, [write.id, move.id, remove.id]);
    assert.deepEqual(p.agent.getState().reviews[0].ops.map((op) => op.status), ['applied', 'declined', 'applied', 'applied']);
    assert.equal(await p.read('/Research/a.md'), 'one\nTWO\n');
    assert.equal(await p.read('/Research/kept.md'), 'old');
    assert.equal(await p.read('/Research/gone.md'), null);
    assert.equal(await p.read('/Research/sub/new.md'), null);
    await p.agent.undo(proposal.id, write.id);
    await p.agent.undo(proposal.id, remove.id);
    assert.equal(await p.read('/Research/a.md'), 'one\ntwo\n');
    assert.equal(await p.read('/Research/gone.md'), 'gone');
    assert.deepEqual(p.grants.list(), []);
  });

  it('gives the model only picked files, and nothing outside the project', async () => {
    const p = await project({
      files: { '/Research/a.md': 'A', '/Research/private.md': 'PRIVATE', '/Elsewhere/x.md': 'X' },
      turns: [
        [use('read_file', { path: 'private.md' }), use('read_file', { path: '../Elsewhere/x.md' }), use('list_files', {}),
          use('write_file', { path: 'private.md', content: 'x' }), use('edit_file', { path: 'private.md', old_text: 'P', new_text: 'Q' }),
          use('delete_file', { path: 'private.md' }), use('move_file', { path: 'a.md', to: 'private.md' })],
        [say('Cannot.')],
      ],
    });
    const run = await p.run({ context: [file('/Research/a.md'), { kind: 'excerpt', path: '/Research/private.md', text: 'just this' }] });
    assert.equal(run.status, 'completed');
    const answers = p.provider.requests[1].messages.filter((m) => m.role === 'tool');
    assert.ok(answers.every((m) => !m.ok), JSON.stringify(answers));
    assert.ok(!JSON.stringify(p.provider.requests).includes('PRIVATE'));
    assert.match(p.provider.requests[0].messages[1].content, /just this/);
    assert.equal(p.agent.getState().reviews.length, 0);
  });

  it('answers malformed and unknown calls with an error and carries on', async () => {
    const p = await project({
      turns: [
        [use('read_file', { [INVALID_JSON]: '{"pa' }), use('read_file', {}), use('read_file', { path: 7 }), use('format_disk', {}),
          use('read_file', { path: 'missing.md' }), use('read_file', { path: 'a\0b' })],
        [say('ok')],
      ],
    });
    const run = await p.run({ scope: 'project', context: [] });
    assert.equal(run.status, 'completed');
    const codes = p.provider.requests[1].messages.filter((m) => m.role === 'tool').map((m) => m.error.code);
    assert.deepEqual(codes, ['invalid_args', 'invalid_args', 'invalid_args', 'not_found', 'not_found', 'invalid_args']);
  });

  it('will not replace a file that was not read to the end', async () => {
    const long = Array.from({ length: 4000 }, (_, i) => `line ${i} é✓`).join('\n');
    const p = await project({
      files: { '/Research/long.md': long },
      turns: [
        [use('read_file', { path: 'long.md' })], [use('write_file', { path: 'long.md', content: 'short' })],
        ...Array.from({ length: 5 }, (_, i) => [use('read_file', { path: 'long.md', start: 12_000 * (i + 1) })]),
        [use('write_file', { path: 'long.md', content: 'short' })], [say('ok')],
      ],
    });
    const run = await p.run({ context: [file('/Research/long.md')] });
    const tools = p.provider.requests.at(-1).messages.filter((m) => m.role === 'tool');
    assert.equal(tools[1].ok, false);
    assert.match(tools[1].error.message, /Continue at start 12000/);
    assert.equal(tools.filter((m) => m.name === 'workspace.read_file').map((m) => m.result.text).join(''), long);
    assert.equal(tools.at(-1).ok, true);
    assert.equal(run.proposalIds.length, 1);
  });

  it('reads PDFs page by page so that pages can be cited', async () => {
    const p = await project({ files: { '/Research/p.pdf': '%PDF' }, turns: [[use('read_pdf', { path: 'p.pdf' })], [say('ok')]] });
    const run = await p.run({ context: [file('/Research/p.pdf')] });
    assert.match(lastResult(p.provider).result.text, /phy-doc:p.pdf#page=1\)\nText of page 1\n\n\[Page 2\]\nCitation: .*phy-doc:p.pdf#page=2\)/);
    assert.equal(run.steps[0].pages, '1–3');
  });

  it('requires a citation to a PDF page returned to the model when requested', async () => {
    const p = await project({
      files: { '/Research/p.pdf': '%PDF' },
      turns: [
        [use('read_pdf', { path: 'p.pdf', fromPage: 2, toPage: 2 })],
        [use('write_file', { path: 'brief.md', content: 'A claim [page](phy-doc:p.pdf#page=1).' })],
        [use('write_file', { path: 'brief.md', content: 'A claim [page](phy-doc:p.pdf#page=2).' })],
        [say('ok')],
      ],
    });
    const run = await p.run({ task: 'Write a brief with a citation.', context: [file('/Research/p.pdf')] });
    const answers = p.provider.requests.at(-1).messages.filter((message) => message.name === 'workspace.write_file');
    assert.deepEqual(answers.map((answer) => answer.ok), [false, true]);
    assert.equal(run.proposalIds.length, 1);
  });

  it('leaves citations that were already in a file alone, and asks for a missing one only twice', async () => {
    const old = 'Old [q](phy-doc:other.pdf#page=9).\nEnd.\n';
    const p = await project({
      files: { '/Research/p.pdf': '%PDF', '/Research/old.md': old },
      turns: [
        [use('read_pdf', { path: 'p.pdf' }), use('read_file', { path: 'old.md' })],
        [use('edit_file', { path: 'old.md', old_text: 'End.', new_text: 'The end.' })],
        [use('write_file', { path: 'list.md', content: 'a' })],
        [use('write_file', { path: 'list.md', content: 'b' })],
        [use('write_file', { path: 'list.md', content: 'c' })],
        [say('ok')],
      ],
    });
    await p.run({ task: 'Tidy the citations.', context: [file('/Research/p.pdf'), file('/Research/old.md')] });
    const answers = p.provider.requests.at(-1).messages.filter((m) => /write_file|edit_file/.test(m.name));
    assert.deepEqual(answers.map((m) => m.ok), [true, false, false, true]);
  });

  it('stops a small model that keeps rewriting a finished file, and keeps the last version', async () => {
    const p = await project({
      info: { kind: 'local', capabilities: {} },
      turns: Array.from({ length: 6 }, (_, i) => [use('write_file', { path: 'a.md', content: `draft ${i + 1}` })]),
    });
    const run = await p.run({});
    assert.deepEqual([run.status, run.usage.steps, run.incomplete ?? null], ['completed', 3, null]);
    assert.match(run.steps.at(-1).text, /kept rewriting a\.md/);
    const { reviews: [proposal] } = p.agent.getState();
    assert.equal(proposal.ops.length, 1);
    assert.equal(proposal.ops[0].content, 'draft 3');
  });

  it('puts changes to one path together', async () => {
    const p = await project({
      turns: [
        [use('write_file', { path: 'n.md', content: 'one' }), use('edit_file', { path: 'n.md', old_text: 'one', new_text: 'two' }), use('read_file', { path: 'n.md' }),
          use('move_file', { path: 'n.md', to: 'm.md' }), use('write_file', { path: 'x.md', content: 'x' }), use('delete_file', { path: 'x.md' }),
          use('write_file', { path: 'm.md/inner.md', content: 'x' })],
        [say('ok')],
      ],
    });
    await p.run();
    const { ops } = p.agent.getState().reviews[0];
    assert.deepEqual(ops.map(({ kind, path, content }) => [kind, path, content]), [['create', '/Research/m.md', 'two']]);
    assert.equal(p.provider.requests[1].messages.findLast((m) => m.name === 'workspace.read_file').result.text, 'two');
  });

  it('stops at each budget, and keeps what was proposed, marked as unfinished', async () => {
    const endless = Array.from({ length: 50 }, (_, i) => [use('write_file', { path: `f${i}.md`, content: 'x' }), { type: 'usage', input: 100, output: 100 }]);
    const cases = [[{ steps: 3 }, 3, /3 steps/], [{ tokens: 500 }, 3, /token limit/], [{ minutes: 2 }, null, /2 minutes/]];
    for (const [budget, steps, reason] of cases) {
      let t = Date.now();
      const p = await project({ turns: endless, now: () => (t += 10_000) });
      p.agent.choose({ budget: { steps: 40, tokens: 1e6, minutes: 60, ...budget } });
      const run = await p.run();
      assert.equal(run.status, 'completed');
      assert.match(run.incomplete, reason);
      if (steps) assert.equal(p.provider.requests.length, steps);
      assert.equal(p.agent.getState().reviews[0].ops.length, p.provider.requests.length);
    }
  });

  it('cancels while the model is answering, and keeps nothing', async () => {
    const p = await project({
      turns: [
        [use('write_file', { path: 'n.md', content: 'x' })],
        async function* ({ signal }) {
          yield say('Working');
          await new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' }))));
        },
      ],
    });
    const { runId, finished } = await p.agent.start({ task: 'Do it' });
    await assert.rejects(p.agent.start({ task: 'Another' }), { code: 'busy' });
    while (!p.agent.getState().runs[0].steps.some((s) => s.text === 'Working')) await new Promise((r) => setTimeout(r, 5));
    p.agent.cancel(runId);
    const run = await finished;
    assert.equal(run.status, 'cancelled');
    assert.equal(p.agent.getState().reviews.length, 0);
    assert.equal(p.agent.getState().running, null);
  });

  it('says why a run failed, and can try it again', async () => {
    const p = await project({ turns: [[{ type: 'error', code: 'quota', message: 'No credit' }], [say('fine')]] });
    const run = await p.run({ context: [] });
    assert.deepEqual([run.status, run.error.code], ['failed', 'quota']);
    const again = await p.agent.retry(run.id);
    const second = await again.finished;
    assert.deepEqual([second.status, second.retryOf, second.task], ['completed', run.id, run.task]);
  });

  it('stops a model that repeats the same failing step', async () => {
    const p = await project({ turns: Array.from({ length: 9 }, () => [use('read_file', { path: 'nope.md' })]) });
    const run = await p.run();
    assert.deepEqual([run.status, run.error.code, p.provider.requests.length], ['failed', 'stuck', 3]);
  });

  it('stops when its access is taken away', async () => {
    const p = await project({
      files: { '/Research/a.md': 'A' },
      turns: [
        [use('write_file', { path: 'n.md', content: 'x' })],
        () => { p.grants.revoke({ all: true }); return [use('read_file', { path: 'a.md' })]; },
      ],
    });
    const run = await p.run({ context: [file('/Research/a.md')] });
    assert.deepEqual([run.status, run.error.code], ['failed', 'access']);
    assert.equal(p.agent.getState().reviews.length, 0);
  });
});

describe('conflicts', () => {
  async function conflicted() {
    const p = await project({
      files: { '/Research/a.md': 'base' },
      turns: [[use('read_file', { path: 'a.md' })], [use('write_file', { path: 'a.md', content: 'proposed' })], [say('ok')]],
    });
    await p.run({ context: [file('/Research/a.md')] });
    await p.fs.writeFile('/Research/a.md', 'edited since', { overwrite: true });
    const [proposal] = p.agent.getState().reviews;
    const opId = proposal.ops[0].id;
    await p.agent.approve(proposal.id, [opId]);
    assert.equal(p.agent.getState().reviews[0].ops[0].status, 'conflict');
    assert.equal(await p.read('/Research/a.md'), 'edited since');
    const seen = await p.agent.compare(proposal.id, opId);
    assert.deepEqual([seen.before, seen.after, seen.current.text], ['base', 'proposed', 'edited since']);
    return { p, proposal, opId, seen };
  }
  it('shows both versions and can use the proposed one', async () => {
    const { p, proposal, opId, seen } = await conflicted();
    assert.equal((await p.agent.useProposed(proposal.id, opId, seen.current.rev)).status, 'applied');
    assert.equal(await p.read('/Research/a.md'), 'proposed');
    assert.equal(p.agent.getState().kept[opId], 'replaced');
    await assert.rejects(p.agent.useProposed(proposal.id, opId, seen.current.rev), { code: 'invalid' });
  });
  it('never overwrites a version the person has not seen', async () => {
    const { p, proposal, opId, seen } = await conflicted();
    await p.fs.writeFile('/Research/a.md', 'edited again', { overwrite: true });
    assert.equal((await p.agent.useProposed(proposal.id, opId, seen.current.rev)).status, 'conflict');
    assert.equal(await p.read('/Research/a.md'), 'edited again');
  });
  it('can keep both', async () => {
    const { p, proposal, opId } = await conflicted();
    await p.agent.saveCopy(proposal.id, opId);
    assert.equal(await p.read('/Research/a.md'), 'edited since');
    assert.equal(await p.read('/Research/a (proposed).md'), 'proposed');
  });
});

describe('history', () => {
  it('survives a reload and marks a run that was cut off', async () => {
    const p = await project({
      turns: [[say('first')], [use('write_file', { path: 'n.md', content: 'x' })], async function* () { yield say('Thinking'); await new Promise(() => {}); }],
    });
    await p.run();
    void p.agent.start({ task: 'Never ends' });
    while (p.provider.requests.length < 3) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 20));
    const reloaded = p.make();
    await reloaded.ready;
    const [cut, first] = reloaded.getState().runs;
    assert.equal(cut.status, 'interrupted');
    assert.equal(cut.task, 'Never ends');
    assert.equal(first.status, 'completed');
    assert.equal(reloaded.getState().reviews.length, 0);
    assert.equal(reloaded.getState().running, null);
  });

  it('does not call a run in another tab interrupted, and settles it when that tab goes', async () => {
    const held = new Set(['x']);
    let release;
    const locks = {
      query: async () => ({ held: [...held].map((name) => ({ name })) }),
      request: async (name, options, work) => {
        const fn = work ?? options;
        if (work) await new Promise((resolve) => { release = resolve; });
        return fn();
      },
    };
    const p = await project();
    await p.store.set('kv', 'workbench:run:ws1:r1', { id: 'r1', workspaceId: 'ws1', task: 'T', status: 'running', createdAt: '2026-01-01T00:00:00Z' });
    held.add('phy-agent-run:r1');
    const other = p.make({ locks });
    await other.ready;
    assert.deepEqual([other.getState().runs[0].status, other.getState().runs[0].elsewhere], ['running', true]);
    release();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(other.getState().runs[0].status, 'interrupted');
  });

  it('keeps an API key out of history, errors and proposals metadata', async () => {
    const p = await project({ turns: [[say(`Your key is ${KEY}`), { type: 'error', code: 'server', message: `bad ${KEY}` }]] });
    await p.run({ task: `Use ${KEY}` });
    p.agent.addContext({ kind: 'excerpt', path: 'a.md', text: `x ${KEY}` });
    await new Promise((r) => setTimeout(r, 10));
    const everything = JSON.stringify(await Promise.all((await p.store.keys('kv')).map((k) => p.store.get('kv', k))));
    assert.ok(everything.includes('[key removed]'));
    assert.ok(!everything.includes(KEY));
  });

  it('keeps 200 runs, but never drops one with changes to review', async () => {
    const store = createStore(createMemoryBackend());
    for (let i = 0; i < 210; i++) {
      await store.set('kv', `workbench:run:ws1:r${i}`, { id: `r${i}`, workspaceId: 'ws1', task: 'T', status: 'completed', createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() });
    }
    const p = await project({ store });
    assert.equal(p.agent.getState().runs.length, 200);
    p.access.grant('r11', 'write');
    await p.proposals.create({ runId: 'r11', workspaceId: 'ws1', ops: [{ kind: 'create', path: '/Research/n.md', baseRevision: null, content: 'x' }] });
    await p.run();
    const ids = p.agent.getState().runs.map(({ id }) => id);
    assert.ok(ids.includes('r11') && !ids.includes('r10'));
  });

  it('reads runs of the first version, once', async () => {
    const [run] = importLegacy({ runs: [{ id: 'old', task: 'T', status: 'awaiting_approval', text: 'Hi', createdAt: 'x' }, null, { status: 'odd' }] }, 'ws1');
    assert.deepEqual([run.id, run.status, run.steps[0].text], ['old', 'completed', 'Hi']);
  });

  it('deletes a run and turns down its waiting changes', async () => {
    const p = await project({ turns: [[use('write_file', { path: 'n.md', content: 'x' })], [say('ok')]] });
    const run = await p.run();
    await p.agent.deleteRun(run.id);
    assert.equal(p.agent.getState().runs.length, 0);
    assert.equal(p.agent.getState().reviews[0].status, 'declined');
  });
});

describe('a conversation', () => {
  const later = () => { let at = Date.UTC(2026, 0, 1); return () => (at += 1000); };
  const text = (request) => request.messages.map((message) => `${message.role}: ${message.content}`).join('\n');

  it('remembers what was said, and starts fresh without a thread', async () => {
    const p = await project({ now: later(), turns: [[say('An essay about tides.')], [say('Added.')], [say('Hello.')]] });
    const first = await p.agent.start({ task: 'Write an essay' });
    await first.finished;
    const second = await p.agent.start({ task: 'just add it', threadId: first.threadId });
    await second.finished;
    assert.deepEqual(p.provider.requests[1].messages.map(({ role }) => role), ['system', 'user', 'assistant', 'user']);
    assert.match(text(p.provider.requests[1]), /user: Write an essay\nassistant: An essay about tides\./);
    await (await p.agent.start({ task: 'hi' })).finished;
    assert.ok(!text(p.provider.requests[2]).includes('tides'));
    assert.deepEqual(p.agent.threads().map(({ title, turns }) => [title, turns.length]), [['hi', 1], ['Write an essay', 2]]);
    assert.equal(p.agent.getState({ threadId: first.threadId }).thread.length, 2);
    await p.agent.deleteThread(first.threadId);
    assert.deepEqual(p.agent.threads().map(({ title }) => title), ['hi']);
  });

  it('knows the document on the screen, and can add to it', async () => {
    const p = await project({
      files: { '/Research/Untitled.md': '# Untitled\n', '/Research/b.md': 'other' },
      turns: [[use('append_file', { path: 'Untitled.md', content: '# Untitled\n\nTides rise.' })], [say('Proposed.')]],
    });
    let open = ['/Research/Untitled.md', '/Elsewhere/x.md'];
    const agent = p.make({ openPaths: () => open });
    await agent.ready;
    assert.deepEqual(agent.getState().open.map(({ label }) => label), ['Untitled.md']);
    await (await agent.start({ task: 'add an essay', withOpen: true })).finished;
    assert.match(p.provider.requests[0].messages.at(-1).content, /open now is Untitled\.md[\s\S]*# Untitled/);
    const [{ ops: [op] }] = agent.getState().reviews;
    assert.deepEqual([op.kind, op.content], ['write', '# Untitled\n\nTides rise.\n']);
    agent.hideOpen('/Research/Untitled.md');
    assert.deepEqual(agent.getState().open, []);
    open = ['/Research/b.md'];
    assert.deepEqual(agent.getState().open.map(({ label }) => label), ['b.md']);
    agent.destroy();
  });

  it('asks once for the change when a model only describes it', async () => {
    const p = await project({
      files: { '/Research/a.md': 'A\n' },
      turns: [[say('I propose adding this to `a.md`: Tides.')], [use('append_file', { path: 'a.md', content: 'Tides.' })], [say('Done.')],
        [say('I could add it to a.md if you like.')], [say('OK')]],
    });
    const run = await p.run({ context: [file('/Research/a.md')] });
    assert.equal(p.agent.getState().reviews[0].ops[0].content, 'A\n\nTides.\n');
    assert.equal(run.status, 'completed');
    const other = await p.run({ context: [file('/Research/a.md')] });
    assert.deepEqual(other.steps.map((step) => step.text), ['I could add it to a.md if you like.'], 'the question behind it is not shown');
  });

  it('goes on with a draft that was not approved, and replaces it', async () => {
    const p = await project({
      now: later(),
      turns: [[use('write_file', { path: 'essay.md', content: '# Essay\n' })], [say('Proposed.')], [use('append_file', { path: 'essay.md', content: 'More.' })], [say('Longer now.')]],
    });
    const first = await p.agent.start({ task: 'essay' });
    await first.finished;
    await (await p.agent.start({ task: 'longer', threadId: first.threadId })).finished;
    assert.match(p.provider.requests[2].messages.at(-1).content, /You proposed essay\.md earlier/);
    const { reviews, kept } = p.agent.getState();
    const [next, old] = reviews[0].ops[0].status === 'pending' ? reviews : reviews.toReversed();
    assert.deepEqual([next.ops[0].kind, next.ops[0].content, old.ops[0].status, kept[old.ops[0].id]], ['create', '# Essay\n\nMore.\n', 'declined', 'newer']);
  });

  it('puts an answer in a document when the person asks, and can undo it', async () => {
    const p = await project({ files: { '/Research/a.md': 'A\n' }, turns: [[say('## Tides\n\nThey rise.')]] });
    const run = await p.run();
    const { op } = await p.agent.keepAnswer(run.id, '/Research/a.md');
    assert.equal(op.status, 'applied');
    assert.equal(await p.read('/Research/a.md'), 'A\n\n## Tides\n\nThey rise.\n');
    assert.equal((await p.agent.keepAnswer(run.id)).path, '/Research/Tides.md');
    assert.equal(await p.read('/Research/Tides.md'), '## Tides\n\nThey rise.\n');
    await p.agent.undo(p.agent.getState().reviews.find(({ ops }) => ops[0].path === '/Research/a.md').id, op.id);
    assert.equal(await p.read('/Research/a.md'), 'A\n');
    assert.deepEqual(p.grants.list(), []);
  });

  it('shows pictures to models that can see them, and says when one cannot', async () => {
    const files = { '/Research/a.png': 'x' };
    const p = await project({ files, turns: [[say('A cat.')]] });
    const agent = p.make({ readPicture: async (path) => ({ mime: 'image/png', data: path }) });
    await agent.ready;
    await (await agent.start({ task: 'What is it?', context: [file('/Research/a.png')] })).finished;
    assert.deepEqual(p.provider.requests[0].messages.at(-1).pictures, [{ mime: 'image/png', data: '/Research/a.png' }]);
    agent.destroy();
    const blind = await project({ files, info: { capabilities: { tools: true, plan: true, pictures: false } } });
    await assert.rejects(blind.agent.start({ task: 'What is it?', context: [file('/Research/a.png')] }), /cannot look at pictures/);
  });
});

describe('sending', () => {
  it('asks before the first remote request, per destination and scope', async () => {
    const p = await project({ turns: [[say('a')], [say('b')], [say('c')]], info: { kind: 'remote', destination: 'api.example.com' } });
    p.agent.addContext({ kind: 'file', workspaceId: 'ws1', path: 'a.md', label: 'a.md' });
    const asked = await p.agent.start({ task: 'Do it' });
    assert.equal(p.provider.requests.length, 0);
    assert.equal(asked.needsConsent.destination, 'api.example.com');
    assert.deepEqual(asked.needsConsent.items, ['Your message', 'a.md']);
    await (await p.agent.start({ task: 'Do it', consent: true })).finished;
    assert.deepEqual(p.agent.getState().context, [], 'what was attached went with the message');
    await (await p.agent.start({ task: 'Again' })).finished;
    assert.equal(p.provider.requests.length, 2);
    const wider = await p.agent.start({ task: 'Do it', scope: 'project' });
    assert.match(wider.needsConsent.items.at(-1), /Any other file/);
  });

  it('refuses context from another project or outside this one', async () => {
    const p = await project();
    assert.throws(() => p.agent.addContext({ kind: 'file', workspaceId: 'other', path: 'a.md' }), { code: 'invalid' });
    assert.throws(() => p.agent.addContext({ kind: 'file', path: '../a.md' }));
    assert.throws(() => p.agent.addContext({ kind: 'excerpt', path: 'a.md', text: ' ' }), { code: 'invalid' });
    p.agent.addContext({ kind: 'file', path: 'a.md' });
    p.agent.addContext({ kind: 'file', path: '/Research/a.md' });
    assert.equal(p.agent.getState().context.length, 1);
    p.agent.removeContext(0);
    assert.equal(p.agent.getState().context.length, 0);
  });
});

describe('scripted demo', () => {
  it('follows the provider contract through a whole task', async () => {
    const demo = createFixtureProvider();
    const p = await project({ files: { '/Research/notes.md': 'Some notes\n', '/Research/p.pdf': '%PDF' } });
    const agent = p.make({ providers: { list: () => [demo], get: () => demo } });
    const { finished } = await agent.start({ task: 'Summarize', context: [file('/Research/p.pdf'), file('/Research/notes.md')] });
    const run = await finished;
    assert.equal(run.status, 'completed', JSON.stringify(run));
    assert.deepEqual(agent.getState().reviews[0].ops.map(({ kind, path }) => [kind, path.replace(`${WORKSPACE.roots[0]}/`, '')]),
      [['create', 'p-brief.md'], ['create', 'p-checklist.md'], ['write', 'notes.md']]);
    assert.ok(run.plan.every((step) => step.status === 'done'));
    assert.match(run.steps.findLast((s) => s.kind === 'text').text, /\(phy-doc:p\.pdf#page=1\)/);
  });
});
