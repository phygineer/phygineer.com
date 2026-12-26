import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extractPdfPages, extractPdfText, formatPdfBrief } from '../public/os/pdf-text.js';

const fixture = await readFile(new URL('./fixtures/a05-brief.pdf', import.meta.url));

test('extractPdfText reads a selected inclusive page range without detaching caller bytes', async () => {
  const bytes = new Uint8Array(fixture);
  const before = bytes.slice();
  const progress = [];
  const all = await extractPdfText(bytes, {
    onProgress: (p) => progress.push({ ...p }),
  });
  assert.equal(all.pages, 2);
  assert.equal(all.truncated, false);
  assert.equal(all.pageTexts.length, 2);
  assert.equal(all.pageTexts[0].page, 1);
  assert.match(all.pageTexts[0].text, /Alpha extract marker/);
  const asPages = await extractPdfPages(bytes);
  assert.deepEqual(asPages.map((p) => p.page), [1, 2]);
  assert.match(all.text, /Alpha extract marker/);
  assert.match(all.text, /Bravo extract marker/);
  assert.deepEqual([...bytes], [...before]);

  const page1 = await extractPdfText(bytes, { fromPage: 1, toPage: 1 });
  assert.match(page1.text, /page one/);
  assert.doesNotMatch(page1.text, /page two/);
  assert.equal(page1.pages, 2);

  const page2 = await extractPdfText(bytes, { fromPage: 2, toPage: 2 });
  assert.match(page2.text, /page two/);
  assert.doesNotMatch(page2.text, /page one/);

  assert.ok(progress.length >= 1);
  assert.equal(progress[0].pages, 2);
});

test('extractPdfText bounds output with maxChars and reports truncated', async () => {
  const bytes = new Uint8Array(fixture);
  const cut = await extractPdfText(bytes, { maxChars: 12 });
  assert.equal(cut.truncated, true);
  assert.ok(cut.text.length <= 12);
  assert.match(cut.text, /Phygineer/);
});

test('extractPdfText rejects cancellation with code cancelled', async () => {
  const bytes = new Uint8Array(fixture);
  const signal = AbortSignal.abort();
  await assert.rejects(() => extractPdfText(bytes, { signal }), (err) => {
    assert.equal(err.code, 'cancelled');
    return true;
  });

  const slow = new AbortController();
  const pending = extractPdfText(bytes, {
    signal: slow.signal,
    onProgress() { slow.abort(); },
  });
  await assert.rejects(() => pending, (err) => {
    assert.equal(err.code, 'cancelled');
    return true;
  });
});

test('formatPdfBrief writes a Markdown note for Notes', () => {
  const md = formatPdfBrief({
    title: 'Fixture brief',
    sourceName: 'a05-brief.pdf',
    fromPage: 1,
    toPage: 1,
    pages: 2,
    text: 'Alpha extract marker.',
  });
  assert.match(md, /^# Fixture brief/m);
  assert.match(md, /a05-brief.pdf \(page 1 of 2\)/);
  assert.match(md, /Alpha extract marker/);
});
