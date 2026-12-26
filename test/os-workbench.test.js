import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createFixtureProvider } from '../public/os/provider-fixture.js';
import {
  applyProposal,
  computeLineDiff,
  createStorageAdapter,
  declineProposal,
  runWorkbenchTask,
} from '../public/os/workbench-core.js';

function createMockDispatcher({
  files = {},
  pdfs = {},
  allowedRoots = [''],
  revoked = false,
  expired = false,
} = {}) {
  const fileMap = new Map(
    Object.entries(files).map(([p, v]) => [p, { text: v.text, rev: v.rev || 'rev-1' }]),
  );
  const pdfMap = new Map(
    Object.entries(pdfs).map(([p, v]) => [p, { text: v.text, rev: v.rev || 'pdf-rev-1', pages: v.pages || [1, 2] }]),
  );
  const calls = [];
  let revCounter = 10;

  const state = { revoked, expired, allowedRoots };

  function isAllowed(path) {
    if (state.revoked) return { ok: false, error: { code: 'denied', message: 'Access revoked' } };
    if (state.expired) return { ok: false, error: { code: 'expired', message: 'Grant expired' } };
    if (state.allowedRoots.some((root) => root === '' || path === root || path.startsWith(root))) {
      return { ok: true };
    }
    return { ok: false, error: { code: 'denied', message: `Out of scope: ${path}` } };
  }

  return {
    calls,
    files: fileMap,
    setRevoked(v) { state.revoked = v; },
    setExpired(v) { state.expired = v; },
    setAllowedRoots(roots) { state.allowedRoots = roots; },
    externalEdit(path, text, rev = `rev-ext-${++revCounter}`) {
      fileMap.set(path, { text, rev });
    },
    async dispatch({ tool, args = {}, caller, signal }) {
      calls.push({ tool, args, caller });
      if (signal?.aborted) {
        return { ok: false, error: { code: 'cancelled', message: 'Aborted' } };
      }

      if (tool === 'workspace.list_files') {
        const access = isAllowed('');
        if (!access.ok) return access;
        const list = [
          ...[...fileMap.entries()].map(([p, v]) => ({ path: p, rev: v.rev, mime: 'text/markdown' })),
          ...[...pdfMap.entries()].map(([p, v]) => ({ path: p, rev: v.rev, mime: 'application/pdf' })),
        ];
        return { ok: true, result: { files: list, truncated: false } };
      }

      if (tool === 'workspace.read_pdf') {
        const access = isAllowed(args.path || '');
        if (!access.ok) return access;
        const entry = pdfMap.get(args.path);
        if (!entry) return { ok: false, error: { code: 'not_found', message: `Missing PDF: ${args.path}` } };
        return {
          ok: true,
          result: { text: entry.text, rev: entry.rev, pages: entry.pages, truncated: false },
        };
      }

      if (tool === 'workspace.read_file') {
        const access = isAllowed(args.path || '');
        if (!access.ok) return access;
        const entry = fileMap.get(args.path);
        if (!entry) return { ok: false, error: { code: 'not_found', message: `Missing file: ${args.path}` } };
        const start = args.start ?? 0;
        const end = args.end ?? entry.text.length;
        return {
          ok: true,
          result: {
            text: entry.text.slice(start, end),
            rev: entry.rev,
            truncated: end < entry.text.length,
            nextStart: end < entry.text.length ? end : null,
          },
        };
      }

      if (tool === 'workspace.write_file') {
        const access = isAllowed(args.path || '');
        if (!access.ok) return access;
        const existing = fileMap.get(args.path);
        if (args.expectedRev === null) {
          if (existing) {
            return {
              ok: false,
              error: {
                code: 'conflict',
                message: `File already exists: ${args.path}`,
                details: { currentRev: existing.rev },
              },
            };
          }
        } else if (!existing || existing.rev !== args.expectedRev) {
          return {
            ok: false,
            error: {
              code: 'conflict',
              message: `Revision mismatch on ${args.path}`,
              details: { expectedRev: args.expectedRev, currentRev: existing?.rev ?? null },
            },
          };
        }
        const nextRev = `rev-${++revCounter}`;
        fileMap.set(args.path, { text: args.content, rev: nextRev });
        return { ok: true, result: { path: args.path, rev: nextRev } };
      }

      return { ok: false, error: { code: 'unknown_tool', message: `Unknown tool: ${tool}` } };
    },
  };
}

describe('A08 Agent Workbench core', () => {
  it('reads an allowed PDF excerpt and stages a Markdown brief without writing before approval', async () => {
    const store = createStore(createMemoryBackend());
    const storageAdapter = createStorageAdapter(store);
    const state = await storageAdapter.load('ws-research');
    const dispatcher = createMockDispatcher({
      pdfs: {
        'papers/optics.pdf': {
          text: 'Snell law relates angles of incidence and refraction.',
          rev: 'pdf-1',
          pages: [1, 2],
        },
      },
    });
    const provider = createFixtureProvider();

    const { run, proposal } = await runWorkbenchTask({
      task: 'Summarize the optics PDF into a brief',
      contextPaths: ['papers/optics.pdf'],
      dispatcher,
      provider,
      workspace: { id: 'ws-research' },
      state,
      storageAdapter,
    });

    assert.equal(run.status, 'awaiting_approval');
    assert.ok(proposal);
    assert.equal(proposal.status, 'pending');
    assert.equal(proposal.operations.length, 1);
    assert.equal(proposal.operations[0].kind, 'create');
    assert.equal(proposal.operations[0].path, 'papers/optics-brief.md');
    assert.equal(proposal.operations[0].baseRev, null);
    assert.match(proposal.operations[0].content, /Snell law relates angles/);

    // No write_file occurred during the model run!
    const writeCallsDuringRun = dispatcher.calls.filter((c) => c.tool === 'workspace.write_file');
    assert.equal(writeCallsDuringRun.length, 0);
    assert.equal(dispatcher.files.has('papers/optics-brief.md'), false);

    // Approve & apply
    const applied = await applyProposal({
      proposalId: proposal.id,
      state,
      dispatcher,
      storageAdapter,
    });

    assert.equal(applied.ok, true);
    assert.equal(proposal.status, 'applied');
    assert.equal(dispatcher.files.has('papers/optics-brief.md'), true);
    assert.match(dispatcher.files.get('papers/optics-brief.md').text, /Snell law relates angles/);
  });

  it('leaves proposals inert on cancel and refuses to apply declined proposals', async () => {
    const store = createStore(createMemoryBackend());
    const storageAdapter = createStorageAdapter(store);
    const state = await storageAdapter.load('ws-cancel');
    const dispatcher = createMockDispatcher({
      pdfs: {
        'doc.pdf': { text: 'Important data.', rev: 'p1', pages: [1] },
      },
    });
    const provider = createFixtureProvider({ stepDelayMs: 25 });
    const ac = new AbortController();

    const runPromise = runWorkbenchTask({
      task: 'Create brief',
      contextPaths: ['doc.pdf'],
      dispatcher,
      provider,
      workspace: { id: 'ws-cancel' },
      state,
      storageAdapter,
      signal: ac.signal,
    });

    setTimeout(() => ac.abort(), 10);
    const { run } = await runPromise;

    assert.equal(run.status, 'cancelled');
    assert.equal(dispatcher.files.has('doc-brief.md'), false);

    // Even if a proposal was cancelled or declined, applyProposal refuses to write.
    const inertProposal = {
      id: 'prop_inert',
      runId: run.id,
      workspaceId: 'ws-cancel',
      status: 'cancelled',
      operations: [
        { id: 'op_1', kind: 'create', path: 'doc-brief.md', content: '# Hi', baseRev: null, summary: 'Create' },
      ],
      outcomes: {},
    };
    state.proposals[inertProposal.id] = inertProposal;

    const res = await applyProposal({
      proposalId: inertProposal.id,
      state,
      dispatcher,
      storageAdapter,
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'cancelled');
    assert.equal(dispatcher.files.has('doc-brief.md'), false);

    // Test decline flow
    const pendingProp = {
      id: 'prop_decline',
      runId: run.id,
      workspaceId: 'ws-cancel',
      status: 'pending',
      operations: [
        { id: 'op_2', kind: 'create', path: 'declined.md', content: '# No', baseRev: null, summary: 'Create' },
      ],
      outcomes: {},
    };
    state.proposals[pendingProp.id] = pendingProp;
    await declineProposal({ proposalId: pendingProp.id, state, storageAdapter });
    assert.equal(pendingProp.status, 'declined');

    const resDeclined = await applyProposal({
      proposalId: pendingProp.id,
      state,
      dispatcher,
      storageAdapter,
    });
    assert.equal(resDeclined.ok, false);
    assert.equal(dispatcher.files.has('declined.md'), false);
  });

  it('detects an intervening edit as a conflict without overwriting', async () => {
    const store = createStore(createMemoryBackend());
    const storageAdapter = createStorageAdapter(store);
    const state = await storageAdapter.load('ws-conflict');
    const dispatcher = createMockDispatcher({
      files: {
        'notes.md': { text: 'Initial notes', rev: 'rev-1' },
      },
    });
    const provider = createFixtureProvider({ targetPath: 'notes.md', expectedRev: 'rev-1' });

    const { proposal } = await runWorkbenchTask({
      task: 'Update notes.md',
      contextPaths: ['notes.md'],
      dispatcher,
      provider,
      workspace: { id: 'ws-conflict' },
      state,
      storageAdapter,
    });

    assert.equal(proposal.operations[0].kind, 'write');
    assert.equal(proposal.operations[0].baseRev, 'rev-1');

    // Intervening edit changes rev to rev-ext-99
    dispatcher.externalEdit('notes.md', 'User edited this manually', 'rev-ext-99');

    const res = await applyProposal({
      proposalId: proposal.id,
      state,
      dispatcher,
      storageAdapter,
    });

    assert.equal(res.ok, false);
    assert.equal(res.conflictCount, 1);
    assert.equal(proposal.status, 'conflict');
    const opId = proposal.operations[0].id;
    assert.equal(proposal.outcomes[opId].status, 'conflict');
    assert.equal(dispatcher.files.get('notes.md').text, 'User edited this manually');
  });

  it('fails at execution when access is revoked or out-of-scope', async () => {
    const store = createStore(createMemoryBackend());
    const storageAdapter = createStorageAdapter(store);
    const state = await storageAdapter.load('ws-auth');
    const dispatcher = createMockDispatcher({
      pdfs: {
        'allowed/paper.pdf': { text: 'Excerpt', rev: 'p1', pages: [1] },
      },
      allowedRoots: ['allowed/'],
    });
    const provider = createFixtureProvider({ targetPath: 'allowed/brief.md' });

    const { proposal } = await runWorkbenchTask({
      task: 'Draft brief',
      contextPaths: ['allowed/paper.pdf'],
      dispatcher,
      provider,
      workspace: { id: 'ws-auth' },
      state,
      storageAdapter,
    });

    assert.equal(proposal.status, 'pending');

    // Revoke access before apply
    dispatcher.setRevoked(true);
    const res = await applyProposal({
      proposalId: proposal.id,
      state,
      dispatcher,
      storageAdapter,
    });

    assert.equal(res.ok, false);
    assert.equal(proposal.status, 'failed');
    const opId = proposal.operations[0].id;
    assert.equal(proposal.outcomes[opId].status, 'denied');
    assert.equal(dispatcher.files.has('allowed/brief.md'), false);
  });

  it('persists history across reload and never duplicates writes on retry', async () => {
    const backend = createMemoryBackend();
    const store1 = createStore(backend);
    const storage1 = createStorageAdapter(store1);
    const state1 = await storage1.load('ws-persist');

    const dispatcher = createMockDispatcher();
    const proposal = {
      id: 'prop_multi',
      runId: 'run_multi',
      workspaceId: 'ws-persist',
      status: 'pending',
      createdAt: new Date().toISOString(),
      operations: [
        { id: 'op_a', kind: 'create', path: 'a.md', content: '# A', baseRev: null, summary: 'Create a.md' },
        { id: 'op_b', kind: 'create', path: 'b.md', content: '# B', baseRev: null, summary: 'Create b.md' },
      ],
      outcomes: {},
    };
    state1.runs.push({
      id: 'run_multi',
      workspaceId: 'ws-persist',
      task: 'Create two files',
      contextPaths: [],
      status: 'awaiting_approval',
      createdAt: new Date().toISOString(),
      text: 'Proposed two files.',
      activities: [],
      proposalId: 'prop_multi',
    });
    state1.proposals[proposal.id] = proposal;

    // Fail op_b via expired grant after op_a succeeds
    let writeCount = 0;
    const flakyDispatcher = {
      async dispatch(req) {
        if (req.tool === 'workspace.write_file') {
          writeCount++;
          if (req.args.path === 'b.md' && dispatcher.calls.filter((c) => c.args?.path === 'b.md' && c.tool === 'workspace.write_file').length === 0) {
            dispatcher.calls.push(req);
            return { ok: false, error: { code: 'expired', message: 'Grant expired mid-apply' } };
          }
        }
        return dispatcher.dispatch(req);
      },
    };

    const firstApply = await applyProposal({
      proposalId: 'prop_multi',
      state: state1,
      dispatcher: flakyDispatcher,
      storageAdapter: storage1,
    });

    assert.equal(firstApply.ok, false);
    assert.equal(proposal.status, 'partial');
    assert.equal(proposal.outcomes.op_a.status, 'applied');
    assert.equal(proposal.outcomes.op_b.status, 'expired');
    assert.equal(writeCount, 2); // tried op_a and op_b

    // Simulate reload with a fresh store instance backed by same IndexedDB/memory backend
    const store2 = createStore(backend);
    const storage2 = createStorageAdapter(store2);
    const state2 = await storage2.load('ws-persist');

    assert.equal(state2.runs.length, 1);
    assert.equal(state2.proposals.prop_multi.status, 'partial');

    // Retry apply after reload: op_a must NOT be written again!
    const retryApply = await applyProposal({
      proposalId: 'prop_multi',
      state: state2,
      dispatcher: flakyDispatcher,
      storageAdapter: storage2,
    });

    assert.equal(retryApply.ok, true);
    assert.equal(state2.proposals.prop_multi.status, 'applied');
    assert.equal(writeCount, 3); // only op_b was written on retry!

    // Applying again is a complete no-op
    const noopApply = await applyProposal({
      proposalId: 'prop_multi',
      state: state2,
      dispatcher: flakyDispatcher,
      storageAdapter: storage2,
    });
    assert.equal(noopApply.ok, true);
    assert.equal(noopApply.alreadyApplied, true);
    assert.equal(writeCount, 3);
  });

  it('computes line diffs for create and write operations', () => {
    const createDiff = computeLineDiff(null, 'line 1\nline 2');
    assert.deepEqual(
      createDiff.map((l) => [l.type, l.text]),
      [
        ['add', 'line 1'],
        ['add', 'line 2'],
      ],
    );

    const editDiff = computeLineDiff('a\nb\nc', 'a\nx\nc\nd');
    assert.deepEqual(
      editDiff.map((l) => [l.type, l.text]),
      [
        ['context', 'a'],
        ['remove', 'b'],
        ['add', 'x'],
        ['context', 'c'],
        ['add', 'd'],
      ],
    );
  });
});
