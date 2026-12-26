import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { writeFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './csv.js';
import './formula.js';
import { createWorkbookState } from './workbook.js';

test('workbook: recalculate about 50,000 cells and record hardware', async () => {
  const cols = 50;
  const rows = 1000;
  const state = createWorkbookState();
  const t0 = performance.now();
  const grid = [];
  for (let r = 0; r < rows; r++) {
    const line = [];
    for (let c = 0; c < cols; c++) line.push(c === cols - 1 ? `=SUM(${'A'}${r + 1}:${globalThis.SheetsFormula.colToLetters(cols - 2)}${r + 1})` : String((r + c) % 97));
    grid.push(line);
  }
  state.setRange(0, 0, grid);
  const ms = performance.now() - t0;
  const cells = cols * rows;
  assert.equal(Object.keys(state.active().cells).length, cells);
  const formula = state.get(cols - 1, 0);
  assert.equal(formula.t, 'n');
  const cpus = os.cpus();
  const report = {
    cells,
    recalcMs: Math.round(ms),
    hardware: {
      platform: `${os.platform()} ${os.arch()} ${os.release()}`,
      model: cpus[0]?.model || 'unknown',
      cores: cpus.length,
      totalMemGiB: Math.round((os.totalmem() / 1024 / 1024 / 1024) * 10) / 10,
    },
  };
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../docs/webos/lanes');
  if (process.env.LANE_SHOTS) await mkdir(dir, { recursive: true });
  if (process.env.LANE_SHOTS) await writeFile(path.join(dir, 'w04-perf.json'), `${JSON.stringify(report, null, 2)}\n`);
  assert.ok(ms < 30_000, `recalc took ${ms}ms`);
});
