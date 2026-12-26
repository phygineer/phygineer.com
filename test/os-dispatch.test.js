import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createAuditLog,
  createDispatcher,
  createGrants,
  DISPATCH_ERROR_CODES,
} from '../public/os/dispatch.js';
import {
  accessLevelToGrantAccess,
  createActivityLog,
  summarizeArgs,
  toolAccessToGrantAccess,
} from '../public/os/agent-tools.js';
import { createAgentCallRunner } from '../public/os/agent.js';
import {
  AUTHORIZED_CASES,
  DENIED_CASES,
  FIXTURE_CALLERS,
  FIXTURE_NOW,
  createDispatchFixture,
} from './fixtures/dispatch-auth-fixtures.js';

describe('A06 authorization and action dispatch', () => {
  it('runs table-driven authorized fixture cases', async () => {
    const fx = createDispatchFixture();
    for (const tc of AUTHORIZED_CASES) {
      const res = await fx.dispatcher.dispatch({
        tool: tc.tool,
        args: tc.args,
        caller: tc.caller,
      });
      assert.equal(res.ok, true, `Expected ok for "${tc.name}", got ${JSON.stringify(res)}`);
    }
  });

  it('runs table-driven denied and invalid-path fixture cases without side effects', async () => {
    const fx = createDispatchFixture();
    const before = await fx.docStore.stat('/research/docs/source.md');

    for (const tc of DENIED_CASES) {
      const res = await fx.dispatcher.dispatch({
        tool: tc.tool,
        args: tc.args,
        caller: tc.caller,
      });
      assert.equal(res.ok, false, `Expected failure for "${tc.name}"`);
      assert.equal(res.error.code, tc.expectedCode, `Mismatch for "${tc.name}"`);
    }

    const after = await fx.docStore.stat('/research/docs/source.md');
    assert.equal(after.rev, before.rev);
  });

  it('table-driven path canonicalization and traversal protection', async () => {
    const cases = [
      { path: '/research/docs//sub///file.md', expectedOk: true },
      { path: '/research/docs/./file.md', expectedOk: true },
      { path: '/research/docs', expectedOk: true },
      { path: '/research/docs/../secret.md', expectedOk: false, code: 'invalid_args' },
      { path: '/research/docs\\secret.md', expectedOk: false, code: 'invalid_args' },
      { path: 'research/docs/file.md', expectedOk: false, code: 'invalid_args' },
      { path: '/research/docs/bad\u0000name.md', expectedOk: false, code: 'invalid_args' },
      { path: '/research/docs2/file.md', expectedOk: false, code: 'denied' },
    ];

    const grants = createGrants();
    const caller = FIXTURE_CALLERS.mcpReader;
    grants.grant({
      callerId: caller.id,
      workspaceId: caller.workspaceId,
      root: '/research/docs',
      access: 'read',
      expiresAt: null,
    });

    const dispatcher = createDispatcher({ grants });
    let ran = 0;
    dispatcher.registerTool('probe', {
      access: 'read',
      paths: (args) => [args.path],
      run: (_args, ctx) => {
        ran += 1;
        return { ok: true, callerId: ctx.caller.id };
      },
    });

    for (const tc of cases) {
      const prevRan = ran;
      const res = await dispatcher.dispatch({ tool: 'probe', args: { path: tc.path }, caller });
      assert.equal(res.ok, tc.expectedOk, `Path "${tc.path}"`);
      if (!tc.expectedOk) {
        assert.equal(res.error.code, tc.code, `Path "${tc.path}"`);
        assert.equal(ran, prevRan, 'Tool handler must not run on denied/invalid path');
      }
    }
  });

  it('enforces grant expiry and revocation', async () => {
    const fx = createDispatchFixture();

    const okBefore = await fx.dispatcher.dispatch({
      tool: 'doc.stat',
      args: { path: '/research/docs/source.md' },
      caller: FIXTURE_CALLERS.mcpReader,
    });
    assert.equal(okBefore.ok, true);

    // Advance past 60s expiry
    fx.advanceTime(61_000);
    const expiredRes = await fx.dispatcher.dispatch({
      tool: 'doc.stat',
      args: { path: '/research/docs/source.md' },
      caller: FIXTURE_CALLERS.mcpReader,
    });
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.error.code, 'expired');

    // Re-grant then revoke
    fx.grants.grant({
      callerId: FIXTURE_CALLERS.mcpReader.id,
      workspaceId: FIXTURE_CALLERS.mcpReader.workspaceId,
      root: '/research/docs',
      access: 'read',
      expiresAt: FIXTURE_NOW + 200_000,
    });
    const okRegranted = await fx.dispatcher.dispatch({
      tool: 'doc.stat',
      args: { path: '/research/docs/source.md' },
      caller: FIXTURE_CALLERS.mcpReader,
    });
    assert.equal(okRegranted.ok, true);

    const revoked = fx.grants.revoke({
      callerId: FIXTURE_CALLERS.mcpReader.id,
      root: '/research/docs',
    });
    assert.equal(revoked.revoked, 1);

    const afterRevoke = await fx.dispatcher.dispatch({
      tool: 'doc.stat',
      args: { path: '/research/docs/source.md' },
      caller: FIXTURE_CALLERS.mcpReader,
    });
    assert.equal(afterRevoke.ok, false);
    assert.equal(afterRevoke.error.code, 'denied');
  });

  it('reauthorizes staged actions at apply time after revocation or expiry', async () => {
    const fx = createDispatchFixture();

    const stagedOk = await fx.dispatcher.stage({
      tool: 'doc.write',
      args: { path: '/research/briefs/staged.md', content: 'Staged content', expectedRev: null },
      caller: FIXTURE_CALLERS.mcpWriter,
    });
    assert.equal(stagedOk.ok, true);

    // Revoke before apply()
    fx.grants.revoke(FIXTURE_CALLERS.mcpWriter.id);
    const applyAfterRevoke = await stagedOk.staged.apply();
    assert.equal(applyAfterRevoke.ok, false);
    assert.equal(applyAfterRevoke.error.code, 'denied');

    // Ensure file was never written
    const statAfter = await fx.dispatcher.dispatch({
      tool: 'doc.stat',
      args: { path: '/research/briefs/staged.md' },
      caller: FIXTURE_CALLERS.mcpWriter,
    });
    assert.equal(statAfter.ok, false);
  });

  it('reauthorizes after async confirmation before executing tool', async () => {
    const grants = createGrants();
    const caller = FIXTURE_CALLERS.workbench;
    grants.grant({
      callerId: caller.id,
      workspaceId: caller.workspaceId,
      root: '/research/briefs',
      access: 'write',
      expiresAt: null,
    });

    let executed = false;
    const dispatcher = createDispatcher({
      grants,
      confirm: async () => {
        // Simulate user revoking the grant while confirmation prompt is open
        grants.revoke(caller.id);
        return true;
      },
    });
    dispatcher.registerTool('brief.write', {
      access: 'write',
      requiresConfirmation: true,
      paths: (args) => [args.path],
      run: () => {
        executed = true;
        return { saved: true };
      },
    });

    const res = await dispatcher.dispatch({
      tool: 'brief.write',
      args: { path: '/research/briefs/final.md' },
      caller,
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'denied');
    assert.equal(executed, false);
  });

  it('handles mounted roots becoming unavailable', async () => {
    const fx = createDispatchFixture();

    const okMounted = await fx.dispatcher.dispatch({
      tool: 'doc.read',
      args: { path: '/apps/notes/journal.md' },
      caller: FIXTURE_CALLERS.workbench,
    });
    assert.equal(okMounted.ok, true);

    fx.setRootAvailable('/apps/notes', false);
    const detached = await fx.dispatcher.dispatch({
      tool: 'doc.read',
      args: { path: '/apps/notes/journal.md' },
      caller: FIXTURE_CALLERS.workbench,
    });
    assert.equal(detached.ok, false);
    assert.equal(detached.error.code, 'unavailable');
  });

  it('propagates doc-store revision conflicts, output limits, and cancellation', async () => {
    const fx = createDispatchFixture({ maxOutputBytes: 120 });

    // Conflict on stale expectedRev
    const conflict = await fx.dispatcher.dispatch({
      tool: 'doc.write',
      args: { path: '/research/briefs/draft.md', content: 'new', expectedRev: 'rev-stale' },
      caller: FIXTURE_CALLERS.mcpWriter,
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.error.code, 'conflict');
    assert.equal(conflict.error.details.current.path, '/research/briefs/draft.md');

    // Output limit (too_large)
    await fx.docStore.write('/research/briefs/big.md', 'x'.repeat(500));
    const tooLarge = await fx.dispatcher.dispatch({
      tool: 'doc.read',
      args: { path: '/research/briefs/big.md' },
      caller: FIXTURE_CALLERS.mcpWriter,
    });
    assert.equal(tooLarge.ok, false);
    assert.equal(tooLarge.error.code, 'too_large');

    // Cancellation
    const ac = new AbortController();
    ac.abort();
    const cancelled = await fx.dispatcher.dispatch({
      tool: 'doc.stat',
      args: { path: '/research/briefs/draft.md' },
      caller: FIXTURE_CALLERS.mcpWriter,
      signal: ac.signal,
    });
    assert.equal(cancelled.ok, false);
    assert.equal(cancelled.error.code, 'cancelled');
  });

  it('ignores caller spoofing in args and enforces trusted caller context', async () => {
    const fx = createDispatchFixture();
    const res = await fx.dispatcher.dispatch({
      tool: 'doc.read',
      args: {
        path: '/research/docs/source.md',
        caller: FIXTURE_CALLERS.mcpReader,
        callerId: FIXTURE_CALLERS.mcpReader.id,
      },
      caller: FIXTURE_CALLERS.ungrantedMcp,
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'denied');
  });

  it('records audit entries without raw document text or secrets', async () => {
    const fx = createDispatchFixture();
    const secretBody = 'TOP_SECRET_DOCUMENT_TEXT_DO_NOT_LOG_12345';

    await fx.dispatcher.dispatch({
      tool: 'doc.write',
      args: {
        path: '/research/briefs/secret-brief.md',
        content: secretBody,
        token: 'super-secret-token',
        expectedRev: null,
      },
      caller: FIXTURE_CALLERS.mcpWriter,
    });
    await fx.dispatcher.dispatch({
      tool: 'doc.read',
      args: { path: '/research/docs/source.md' },
      caller: FIXTURE_CALLERS.mcpReader,
    });
    await fx.dispatcher.dispatch({
      tool: 'doc.read',
      args: { path: '/research/docs-secret/keys.md' },
      caller: FIXTURE_CALLERS.mcpReader,
    });

    const records = fx.audit.list();
    assert.equal(records.length, 3);
    const serialized = JSON.stringify(records);
    assert.equal(serialized.includes(secretBody), false);
    assert.equal(serialized.includes('super-secret-token'), false);
    assert.equal(serialized.includes('CONFIDENTIAL_SOURCE_EXCERPT'), false);
    assert.equal(records[0].outcome, 'denied');
    assert.equal(records[2].outcome, 'ok');
    assert.deepEqual(records[2].targets, ['/research/briefs/secret-brief.md']);

    // Verify legacy summarizeArgs / createActivityLog also redact raw content
    const actLog = createActivityLog();
    actLog.add({
      tool: 'doc.write',
      args: { path: '/research/briefs/a.md', content: secretBody },
      result: { text: 'RAW_RESULT_TEXT_SHOULD_BE_REDACTED' },
    });
    const actSerialized = JSON.stringify(actLog.list());
    assert.equal(actSerialized.includes(secretBody), false);
    assert.equal(actSerialized.includes('RAW_RESULT_TEXT_SHOULD_BE_REDACTED'), false);
    assert.equal(summarizeArgs({ path: '/a.md', content: secretBody }).includes(secretBody), false);
  });

  it('maintains access-level compatibility with legacy runner and dispatcher', async () => {
    assert.equal(accessLevelToGrantAccess('view'), 'read');
    assert.equal(accessLevelToGrantAccess('use_apps'), 'write');
    assert.equal(accessLevelToGrantAccess('full'), 'write');
    assert.equal(accessLevelToGrantAccess('unknown'), null);
    assert.equal(toolAccessToGrantAccess({ readOnly: true, minAccess: 'full' }), 'read');
    assert.equal(toolAccessToGrantAccess({ readOnly: false, minAccess: 'full' }), 'write');

    const grants = createGrants();
    const caller = FIXTURE_CALLERS.mcpWriter;
    grants.grant({
      callerId: caller.id,
      workspaceId: caller.workspaceId,
      root: '/research/briefs',
      access: 'write',
      expiresAt: null,
    });
    const dispatcher = createDispatcher({ grants });
    dispatcher.registerTool('files.write', {
      access: 'write',
      paths: (args) => [args.path],
      run: (args) => ({ written: args.path }),
    });

    const runner = createAgentCallRunner({
      dispatcher,
      resolveCaller: () => caller,
    });

    // Legacy access_level check still blocks view-only agent from calling files.write
    await assert.rejects(
      () => runner({ tool: 'files.write', access_level: 'view', input: { path: '/research/briefs/a.md' } }),
      /requires "full" access/,
    );

    // With full access_level, runner delegates to dispatcher and enforces grants
    const okRes = await runner({
      tool: 'files.write',
      access_level: 'full',
      input: { path: '/research/briefs/a.md' },
    });
    assert.deepEqual(okRes, { written: '/research/briefs/a.md' });

    await assert.rejects(
      () => runner({ tool: 'files.write', access_level: 'full', input: { path: '/other/a.md' } }),
      (err) => err.code === 'denied',
    );
  });

  it('exports all 8 canonical dispatch error codes', () => {
    assert.deepEqual(DISPATCH_ERROR_CODES, [
      'invalid_args',
      'not_found',
      'conflict',
      'denied',
      'expired',
      'cancelled',
      'too_large',
      'unavailable',
    ]);
  });
});
