import test from 'node:test';
import assert from 'node:assert/strict';
import { detectDelimiter, keepAsText, looksNumeric, parseCsv, serializeCsv, stripBom } from './csv.js';

test('csv: quoted multiline field, embedded delimiter, BOM and CRLF', () => {
  const text = '\uFEFFName,Note\r\n"Ada","Line 1\r\nLine 2, still Ada"\r\nBob,"He said ""hello"""\r\n';
  const rows = parseCsv(text);
  assert.deepEqual(rows, [
    ['Name', 'Note'],
    ['Ada', 'Line 1\r\nLine 2, still Ada'],
    ['Bob', 'He said "hello"'],
  ]);
  const back = parseCsv(serializeCsv(rows));
  assert.deepEqual(back, rows);
});

test('csv: TSV detection and tabs inside quotes', () => {
  const text = 'a\tb\n"x\ty"\tz\n';
  assert.equal(detectDelimiter(text), '\t');
  assert.deepEqual(parseCsv(text), [
    ['a', 'b'],
    ['x\ty', 'z'],
  ]);
});

test('csv: keep leading zeros and long identifiers as text', () => {
  assert.equal(keepAsText('00123'), true);
  assert.equal(keepAsText('12345678901234567'), true);
  assert.equal(keepAsText('12'), false);
  assert.equal(looksNumeric('00123'), false);
  assert.equal(looksNumeric('12.5'), true);
  assert.equal(stripBom('\uFEFFhi'), 'hi');
});
