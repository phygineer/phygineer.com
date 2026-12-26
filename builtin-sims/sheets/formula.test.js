import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ERR,
  FormulaError,
  adjustFormula,
  colToLetters,
  collectRefs,
  evaluateFormula,
  formatA1,
  isError,
  lettersToCol,
  parseA1,
  parseFormula,
} from './formula.js';

function grid(map) {
  const cells = map;
  return {
    maxOps: 50_000,
    getCell(sheet, col, row) {
      const key = `${sheet || ''}!${col}:${row}`;
      if (!(key in cells) && !(`${col}:${row}` in cells)) return { value: '' };
      return { value: cells[key] ?? cells[`${col}:${row}`] };
    },
    getRange(sheet, c0, r0, c1, r1) {
      const out = [];
      for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
        for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) out.push(this.getCell(sheet, c, r).value);
      }
      return out;
    },
  };
}

test('formula: A1 helpers', () => {
  assert.equal(colToLetters(0), 'A');
  assert.equal(colToLetters(25), 'Z');
  assert.equal(colToLetters(26), 'AA');
  assert.equal(lettersToCol('AA'), 26);
  assert.deepEqual(parseA1('$B$3'), { col: 1, row: 2, absCol: true, absRow: true });
  assert.equal(formatA1(1, 2, true, true), '$B$3');
});

test('formula: precedence and unary', () => {
  const ctx = grid({});
  assert.equal(evaluateFormula('=1+2*3', ctx), 7);
  assert.equal(evaluateFormula('=(1+2)*3', ctx), 9);
  assert.equal(evaluateFormula('=2^3^2', ctx), 512);
  assert.equal(evaluateFormula('=2^3*2', ctx), 16);
  assert.equal(evaluateFormula('=-3+1', ctx), -2);
  assert.equal(evaluateFormula('=50%', ctx), 0.5);
  assert.equal(evaluateFormula('=1+2=3', ctx), true);
});

test('formula: functions, ranges, absolute and sheet refs', () => {
  const values = {
    '0:0': 1,
    '0:1': 2,
    '0:2': 3,
    'Data!0:0': 10,
    'Data!0:1': 20,
  };
  const ctx = {
    maxOps: 50_000,
    getCell(sheet, col, row) {
      const key = sheet ? `${sheet}!${col}:${row}` : `${col}:${row}`;
      return { value: values[key] ?? '' };
    },
    getRange(sheet, c0, r0, c1, r1) {
      const out = [];
      for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
        for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) out.push(this.getCell(sheet, c, r).value);
      }
      return out;
    },
  };
  assert.equal(evaluateFormula('=SUM(A1:A3)', ctx), 6);
  assert.equal(evaluateFormula('=AVERAGE(A1:A3)', ctx), 2);
  assert.equal(evaluateFormula('=MIN(A1:A3)', ctx), 1);
  assert.equal(evaluateFormula('=MAX(A1:A3)', ctx), 3);
  assert.equal(evaluateFormula('=COUNT(A1:A3)', ctx), 3);
  assert.equal(evaluateFormula('=COUNTA(A1:A3)', ctx), 3);
  assert.equal(evaluateFormula('=IF(A1>0, "yes", "no")', ctx), 'yes');
  assert.equal(evaluateFormula('=ROUND(1.26,1)', ctx), 1.3);
  assert.equal(evaluateFormula('=AND(TRUE, A1=1)', ctx), true);
  assert.equal(evaluateFormula('=OR(FALSE, A1=9)', ctx), false);
  assert.equal(evaluateFormula('=NOT(FALSE)', ctx), true);
  assert.equal(evaluateFormula('=CONCAT("A", A1)', ctx), 'A1');
  assert.equal(evaluateFormula('=SUM(Data!A1:A2)', ctx), 30);
  const ast = parseFormula('=$A$1+B2');
  const refs = collectRefs(ast);
  assert.equal(refs[0].col, 0);
  assert.equal(evaluateFormula('=1/0', ctx).code, ERR.DIV0);
  assert.equal(evaluateFormula('=UNKNOWN(1)', ctx).code, ERR.NAME);
});

test('formula: never uses eval or Function', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('./formula.js', import.meta.url), 'utf8');
  assert.equal(/\beval\s*\(/.test(src), false);
  assert.equal(/\bFunction\s*\(/.test(src), false);
});

test('formula: reference adjustment on insert and delete', () => {
  const change = { kind: 'rows', at: 1, count: 1, sheetName: 'Sheet1' };
  assert.equal(adjustFormula('=A1+A2', change), '=A1+A3');
  assert.equal(adjustFormula('=SUM(A1:A2)', change), '=SUM(A1:A3)');
  const del = { kind: 'rows', at: 1, count: -1, sheetName: 'Sheet1' };
  assert.equal(adjustFormula('=A2', del), '=#REF!');
  const cols = { kind: 'cols', at: 0, count: 1, sheetName: 'Sheet1' };
  assert.equal(adjustFormula('=A1', cols), '=B1');
});

test('formula: isError helper', () => {
  assert.equal(isError(new FormulaError(ERR.VALUE)), true);
  assert.equal(isError(1), false);
});
