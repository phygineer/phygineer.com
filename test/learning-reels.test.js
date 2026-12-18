import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Load the page's scripts the way the browser does: classic scripts sharing one global.
const dir = new URL('../builtin-sims/learning-reels/', import.meta.url);
const read = (path) => readFileSync(new URL(path, dir), 'utf8');

vm.runInThisContext(read('run.js'));
const Runner = globalThis.ReelRunner;

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(read('topics/catalog.js'), sandbox);
const catalog = sandbox.window.ReelsCatalog;

function loadTopic(topic) {
  const chapters = [];
  const ctx = vm.createContext({ Reels: { chapter: (id, ch) => { assert.equal(id, topic.id); chapters.push(ch); } } });
  for (const file of topic.files) vm.runInContext(read(file), ctx, { filename: file });
  return chapters;
}

async function runCard(code) {
  const lines = [];
  // Wait for timers only when the snippet can schedule any.
  const settleMs = /setTimeout|Promise|await|queueMicrotask/.test(code) ? 700 : 0;
  await Runner.run(code, (text) => lines.push(text), { settleMs });
  return lines.join('\n');
}

test('the catalog lists topics with files', () => {
  assert.ok(catalog.length >= 1);
  for (const t of catalog) {
    assert.match(t.id, /^[a-z0-9-]+$/);
    assert.ok(t.title && t.blurb && t.files.length, `${t.id} has a title, blurb and files`);
  }
});

for (const topic of catalog) {
  const chapters = loadTopic(topic);

  test(`${topic.id}: every chapter and card is well formed`, () => {
    assert.equal(chapters.length, topic.files.length, 'one chapter per file');
    const ids = new Set();
    for (const ch of chapters) {
      assert.ok(ch.id && ch.title, 'chapter has id and title');
      assert.ok(!ids.has(ch.id), `chapter id ${ch.id} is unique`);
      ids.add(ch.id);
      assert.ok(ch.cards.length >= 8, `${ch.id} has at least 8 cards`);
      ch.cards.forEach((card, n) => {
        const where = `${ch.id} card ${n + 1}`;
        if (card.quiz) {
          const q = card.quiz;
          assert.ok(q.ask && q.why, `${where}: quiz has ask and why`);
          assert.ok(Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 4, `${where}: 2–4 options`);
          assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length, `${where}: answer index`);
        } else {
          assert.ok(card.t && card.b, `${where}: lesson has a title and body`);
        }
        if (card.out != null) assert.ok(card.code, `${where}: out needs code`);
      });
    }
  });

  test(`${topic.id}: every graph, point and readout evaluates`, () => {
    const problems = [];
    const compile = (expr, names) => new Function(...names, 'with (Math) { return (' + expr + '); }');
    for (const ch of chapters) {
      for (const [n, card] of ch.cards.entries()) {
        const g = card.graph;
        if (!g) continue;
        const where = `${ch.id} card ${n + 1}`;
        const params = Object.keys(g.params || {});
        const args = params.map((k) => {
          const [min, max, step, value] = g.params[k];
          if (!(min < max) || !(step > 0)) problems.push(`${where}: param ${k} has a bad range`);
          const v = value ?? min;
          if (v < min || v > max) problems.push(`${where}: param ${k} starts outside its range`);
          return v;
        });
        const [x0, x1] = g.x || [-10, 10];
        for (const f of g.fns || []) {
          const expr = typeof f === 'string' ? f : f.f;
          try {
            const fn = compile(expr, ['x', ...params]);
            let finite = 0;
            for (let i = 0; i <= 40; i++) if (Number.isFinite(fn(x0 + ((x1 - x0) * i) / 40, ...args))) finite++;
            if (finite < 5) problems.push(`${where}: ${expr} is almost never finite on the view`);
          } catch (err) {
            problems.push(`${where}: ${expr}: ${err.message}`);
          }
        }
        for (const pt of g.points || []) {
          try {
            const px = compile(String(pt[0]), params)(...args);
            const py = compile(String(pt[1]), params)(...args);
            if (!Number.isFinite(px) || !Number.isFinite(py)) problems.push(`${where}: point ${pt} is not finite at the defaults`);
          } catch (err) {
            problems.push(`${where}: point ${pt}: ${err.message}`);
          }
        }
        for (const [, expr] of (g.readout || '').matchAll(/\{([^}]+)\}/g)) {
          try {
            compile(expr, params)(...args);
          } catch (err) {
            problems.push(`${where}: readout {${expr}}: ${err.message}`);
          }
        }
      }
    }
    assert.equal(problems.length, 0, problems.join('\n'));
  });

  if (topic.lang === 'py') {
    const python = spawnSync('python3', ['--version'], { encoding: 'utf8' });
    test(`${topic.id}: every Python snippet prints exactly what its card says`, { skip: python.status !== 0 && 'python3 is not installed' }, () => {
      const cwd = mkdtempSync(path.join(tmpdir(), 'reels-py-'));
      const failures = [];
      for (const ch of chapters) {
        for (const [n, card] of ch.cards.entries()) {
          if (!card.code || card.run === false) continue;
          const r = spawnSync('python3', ['-c', card.code], { encoding: 'utf8', cwd, timeout: 20000 });
          const got = r.stdout.replace(/\n$/, '');
          if (r.status !== 0 || got !== card.out) {
            failures.push(`${ch.id} card ${n + 1} (${card.t || card.quiz.ask})\n  expected: ${JSON.stringify(card.out)}\n  got:      ${JSON.stringify(got)}\n  ${r.stderr.trim().split('\n').pop() || ''}`);
          }
        }
      }
      assert.equal(failures.length, 0, failures.join('\n'));
    });
  }

  if (topic.runnable) {
    test(`${topic.id}: every runnable snippet prints exactly what its card says`, async () => {
      const failures = [];
      for (const ch of chapters) {
        for (const [n, card] of ch.cards.entries()) {
          if (!card.code || card.run === false) continue;
          const got = await runCard(card.code);
          if (card.out != null && got !== card.out) {
            failures.push(`${ch.id} card ${n + 1} (${card.t || card.quiz.ask})\n  expected: ${JSON.stringify(card.out)}\n  got:      ${JSON.stringify(got)}`);
          } else if (card.out == null && /^Uncaught /m.test(got)) {
            failures.push(`${ch.id} card ${n + 1}: threw ${got}`);
          }
        }
      }
      assert.equal(failures.length, 0, failures.join('\n'));
    });
  }
}

test('the formatter matches a browser console for common values', () => {
  const f = (v) => Runner.format(v);
  assert.equal(f('hi'), 'hi');
  assert.equal(f(['a', 1, null]), "['a', 1, null]");
  assert.equal(f({ a: 1, 'b-c': 'x' }), "{ a: 1, 'b-c': 'x' }");
  assert.equal(f(new Map([['k', 1]])), "Map(1) { 'k' => 1 }");
  assert.equal(f(new Set([1, 2])), 'Set(2) { 1, 2 }');
  assert.equal(f(-0), '-0');
  assert.equal(f(10n), '10n');
  assert.equal(f(function named() {}), '[Function: named]');
  assert.equal(f(class Foo {}), '[class Foo]');
  assert.equal(f(new TypeError('x')), 'TypeError: x');
  assert.equal(f([1, , 3]), '[1, <1 empty item>, 3]');
});
