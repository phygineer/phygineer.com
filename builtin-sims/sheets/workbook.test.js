import test from 'node:test';
import assert from 'node:assert/strict';
import './csv.js';
import './formula.js';
import {
  WORKBOOK_FORMAT,
  createWorkbookState,
  csvLossy,
  parseWorkbook,
  serializeWorkbook,
} from './workbook.js';
import './charts.js';
import { chartModel, renderChartSvg } from './charts.js';
import { runCommand } from './commands.js';

test('workbook: round trip and unknown major version is rejected', () => {
  const state = createWorkbookState();
  state.set(0, 0, 'Region');
  state.set(1, 0, 'Sales');
  state.set(0, 1, 'North');
  state.set(1, 1, '10');
  state.set(1, 2, '=SUM(B2)');
  state.addSheet('Extra');
  state.addChart({ type: 'bar', categories: 'A2:A2', series: [{ name: 'Sales', range: 'B2:B2' }] });
  const text = state.serialize();
  const again = parseWorkbook(text);
  assert.equal(again.format, WORKBOOK_FORMAT);
  assert.equal(again.sheets.length, 2);
  assert.equal(again.sheets[0].cells['1:2'].f, '=SUM(B2)');
  const json = JSON.parse(serializeWorkbook(again));
  json.format = 'phygineer-workbook@2';
  assert.throws(() => parseWorkbook(JSON.stringify(json)), /format phygineer-workbook@2/);
});

test('workbook: CSV import keeps quoted multiline and leading zeros', () => {
  const csv = 'id,note\n"001","hello, ""world""\nstill"\n';
  const state = createWorkbookState();
  state.importCsvSheets([{ name: 'ids.csv', text: csv }]);
  assert.equal(state.active().cells['0:1'].v, '001');
  assert.match(String(state.active().cells['1:1'].v), /hello/);
});

test('workbook: formulas, cycles, cross-sheet, sort and filter', () => {
  const state = createWorkbookState();
  state.set(0, 0, '3');
  state.set(1, 0, '=A1*2');
  state.set(2, 0, '=SUM(A1:B1)');
  assert.equal(state.get(1, 0).v, 6);
  assert.equal(state.get(2, 0).v, 9);
  state.set(0, 1, '=B2');
  state.set(1, 1, '=A2');
  assert.equal(state.get(0, 1).t, 'e');
  assert.equal(state.get(0, 1).v, '#CIRCLE!');
  const other = state.addSheet('Data');
  state.set(0, 0, '5', other.id);
  state.setActive(state.book.sheets[0].id);
  state.set(3, 0, '=Data!A1');
  assert.equal(state.get(3, 0).v, 5);
  const sortSheet = state.addSheet('Sort');
  state.set(0, 0, 'b', sortSheet.id);
  state.set(0, 1, 'a', sortSheet.id);
  state.set(1, 0, '2', sortSheet.id);
  state.set(1, 1, '1', sortSheet.id);
  state.sort(0, 'asc', { header: false }, sortSheet.id);
  assert.equal(state.get(0, 0, sortSheet.id).v, 'a');
  state.filter([{ col: 0, op: 'equals', value: 'a' }], sortSheet.id);
  assert.ok(state.sheet(sortSheet.id).hiddenRows.includes(1));
});

test('workbook: insert rows adjusts formulas', () => {
  const state = createWorkbookState();
  state.set(0, 0, '1');
  state.set(0, 1, '=A1+1');
  state.insertRows(1, 1);
  assert.equal(state.get(0, 2).f, '=A1+1');
});

test('workbook: CSV export is lossy when formulas and extra sheets exist', () => {
  const state = createWorkbookState();
  state.set(0, 0, '=1+1');
  state.addSheet('Two');
  const reasons = csvLossy(state.book);
  assert.ok(reasons.includes('formulas'));
  assert.ok(reasons.includes('multiple sheets'));
});

test('workbook: agent write commands propose and do not mutate the live book', () => {
  const state = createWorkbookState();
  state.set(0, 0, 'x');
  const before = state.serialize();
  const result = runCommand(state, 'propose_sheet', { name: 'From CSVs', rows: [['a', 'b'], [1, 2]] }, { path: '/data/work.physheet', rev: 'r1' });
  assert.equal(state.serialize(), before);
  assert.equal(result.operations[0].kind, 'write');
  assert.equal(result.operations[0].baseRevision, 'r1');
  assert.match(result.operations[0].content, /From CSVs/);
  const listed = runCommand(state, 'list_sheets');
  assert.equal(listed.sheets.length, 1);
});

test('charts: bar svg includes accessible text', () => {
  const state = createWorkbookState();
  state.set(0, 0, 'N');
  state.set(1, 0, '10');
  state.set(0, 1, 'S');
  state.set(1, 1, '4');
  const chart = state.addChart({ type: 'bar', title: 'Sales', categories: 'A1:A2', series: [{ name: 'Amt', range: 'B1:B2' }], xLabel: 'Region', yLabel: 'Value' });
  const model = chartModel(state, chart);
  const svg = renderChartSvg(model);
  assert.match(svg, /role="img"/);
  assert.match(svg, /Sales/);
  assert.match(svg, /<rect /);
});
