import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createBuiltinSims } from '../src/builtin-sims.js';
import * as E from '../builtin-sims/detective-simulator/source/engine.js';

describe('detective simulator', () => {
  it('ships a valid manifest whose methods are on the page\'s window.sim', async () => {
    const sims = createBuiltinSims();
    assert.ok(sims.list().includes('detective-simulator'));
    const mcp = sims.mcp('detective-simulator');
    assert.ok(mcp, 'detective-simulator/mcp.json should be enabled');
    const html = await readFile(sims.resolve('detective-simulator', 'index.html'), 'utf8');
    assert.match(html, /window\.sim = sim;/);
    const api = /const sim = \{([\s\S]*?)\n\};\nfunction need/.exec(html);
    assert.ok(api, 'window.sim object not found');
    for (const tool of mcp.tools) assert.match(api[1], new RegExp(`\\n  ${tool.method}(\\(|:)`), `window.sim.${tool.method} (tool ${tool.name})`);
  });

  it('generates cases with one true story and several ways to prove it at every level', () => {
    for (let seed = 1; seed <= 120; seed++) {
      const c = E.generateCase(seed);
      const rep = E.checkCase(c);
      assert.ok(rep.ok, `seed ${seed}: ${rep.problems.join('; ')}`);
      for (const lv of [2, 3, 4]) assert.ok(rep.levels[lv].chainsAfterEvents.length >= 1);
      assert.ok(c.order.slice(0, 3).includes(c.truth.culprit));
    }
  });

  it('scores a run that follows one evidence chain highly, and a wrong accusation low', () => {
    const c = E.generateCase(2402, { setting: 'house' });
    const g = E.newGame(c, 2);
    const V = E.levelView(c, 2);
    // The records chain alone: phone and register for when and what, CCTV for who was elsewhere.
    E.act(c, g, 'records', { kind: 'phone', from: E.slotLabel(c, c.truth.slot), to: E.slotLabel(c, c.truth.slot) });
    E.act(c, g, 'records', { kind: 'register', from: E.slotLabel(c, c.truth.slot - 1), to: E.slotLabel(c, c.truth.slot - 1) });
    E.act(c, g, 'records', { kind: 'cctv', from: E.slotLabel(c, c.truth.slot), to: E.slotLabel(c, c.truth.slot) });
    E.act(c, g, 'records', { kind: 'door', from: E.slotLabel(c, Math.max(1, c.truth.slot - 3)), to: E.slotLabel(c, c.truth.slot) });
    const found = Object.keys(g.clues).filter((id) => g.clues[id].state === 'found');
    const steps = c.truth.steps.map((s) => ({ ...s, when: E.slotLabel(c, s.when) }));
    const right = E.act(c, g, 'accuse', { culprit: c.truth.culprit, motive: c.truth.motive, steps, evidence: found });
    assert.ok(right.score >= 85, `score ${right.score} ${JSON.stringify(right.breakdown)}`);
    assert.equal(E.mapState(c, g).storiesLeft, 1);

    const g2 = E.newGame(c, 2);
    const wrong = E.act(c, g2, 'accuse', { culprit: V.people.find((p) => p !== c.truth.culprit), steps: [], evidence: ['C99'] });
    assert.ok(wrong.score < 20);
    assert.equal(E.act(c, g2, 'search', { room: 'study' }).ok, false, 'the case is closed after an accusation');
  });

  it('replays a run file to the same state', () => {
    const c = E.generateCase(77);
    const g = E.newGame(c, 4);
    for (const r of c.rooms) E.act(c, g, 'search', { room: r.id });
    E.act(c, g, 'interrogate', { person: c.order[0], question: 'where', time: E.slotLabel(c, c.truth.slot) });
    const run = E.runFile(c, g, 'test');
    const again = E.replay(c, run);
    assert.deepEqual(again.clues, g.clues);
    assert.equal(again.clock, g.clock);
  });
});
