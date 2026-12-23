import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as PDFLib from 'pdf-lib';
import './marks.js';
import './write.js';

const { PDFDocument, PDFName, PDFRawStream, PDFString, decodePDFRawStream, degrees } = PDFLib;
const { build } = globalThis.PdfWrite;
const { findText, toPage, apply, rectToPage, moveBy, bounds, fitTo } = globalThis.Marks;
const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

/** Three pages with the words ONE, TWO and THREE; page 1 links to page 2. */
async function sample({ rotate = 0, form = false } = {}) {
  const doc = await PDFDocument.create();
  for (const word of ['ONE', 'TWO', 'THREE']) {
    const page = doc.addPage([400, 600]);
    page.drawText(word, { x: 50, y: 500 });
    page.setRotation(degrees(rotate));
  }
  const [a, b] = doc.getPages();
  a.node.set(PDFName.of('Annots'), doc.context.obj([
    doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], Dest: [b.ref, 'Fit'] })),
    doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], P: b.ref, A: { S: 'URI', URI: PDFString.of('https://example.com') } })),
  ]));
  if (form) doc.getForm().createTextField('who').addToPage(b, { x: 10, y: 10, width: 100, height: 20 });
  const bytes = await doc.save();
  return new Map([['s1', { kind: 'pdf', name: 'a.pdf', bytes, sizes: Array(3).fill(rotate % 180 ? [600, 400] : [400, 600]) }]]);
}
/** Everything in a PDF, with streams unpacked, as one string. */
async function insides(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  let out = '';
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    out += obj.toString();
    if (obj instanceof PDFRawStream && !/DCTDecode|Image/.test(obj.dict.toString())) out += Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1');
  }
  return out;
}
const hex = (word) => Buffer.from(word).toString('hex').toUpperCase();
const page = (index, more) => ({ src: 's1', index, rot: 0, ...more });
const raster = async () => ({ bytes: PIXEL, mime: 'image/png' });

test('write: a deleted page is gone from the file, also when a link pointed to it', async () => {
  const text = await insides(await build(PDFLib, { pages: [page(0), page(2)], sources: await sample() }));
  assert.ok(text.includes(hex('ONE')) && text.includes(hex('THREE')));
  assert.ok(!text.includes(hex('TWO')));
  assert.ok(text.includes('example.com'), 'web links stay');
});

test('write: redaction leaves none of the page text, own marks included', async () => {
  let seen;
  const bytes = await build(PDFLib, {
    sources: await sample({ form: true }),
    pages: [page(0), page(1, { marks: [
      { type: 'text', x: 10, y: 10, text: 'MINE', size: 12, color: '#000000' },
      { type: 'note', x: 60, y: 60, text: 'HIDDEN NOTE', color: '#ffcc00' },
      { type: 'note', x: 300, y: 300, text: 'open', color: '#ffcc00' },
      { type: 'redact', x: 40, y: 40, w: 100, h: 60 }] }), page(2)],
    raster: async (flat, rects) => { seen = { flat, rects }; return raster(); },
  });
  const text = await insides(bytes);
  assert.ok(!text.includes(hex('TWO')) && !text.includes(hex('MINE')));
  assert.ok(!text.includes(Buffer.from('HIDDEN', 'utf16le').swap16().toString('hex').toUpperCase()));
  assert.ok(text.includes(Buffer.from('open', 'utf16le').swap16().toString('hex').toUpperCase()));
  assert.deepEqual(seen.rects, [{ x: 40, y: 40, w: 100, h: 60 }]);
  assert.ok((await insides(seen.flat)).includes(hex('MINE')), 'marks are part of the picture');
});

test('write: a whole marked PDF keeps links and a form that can still be filled', async () => {
  const sources = await sample({ form: true });
  sources.get('s1').form = { who: 'Asha', missing: 'x' };
  const bytes = await build(PDFLib, { pages: [page(2), page(0), page(1)], sources, info: { title: 'T', keywords: 'a, b' } });
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getForm().getTextField('who').getText(), 'Asha');
  assert.equal(doc.getTitle(), 'T');
  assert.ok((await insides(bytes)).includes('/Dest'));
  assert.equal(doc.getPage(1).node.Annots().size(), 2);
});

test('write: a filled form becomes plain text when pages are picked', async () => {
  const sources = await sample({ form: true });
  sources.get('s1').form = { who: 'Asha' };
  const bytes = await build(PDFLib, { pages: [page(1)], sources });
  assert.ok((await insides(bytes)).includes(hex('Asha')));
  assert.equal((await PDFDocument.load(bytes)).getForm().getFields().length, 0);
});

test('write: crop and rotation follow the page as shown', async () => {
  const bytes = await build(PDFLib, { pages: [page(0, { rot: 90, crop: { x: 10, y: 20, w: 100, h: 50 } })], sources: await sample({ rotate: 90 }) });
  const out = (await PDFDocument.load(bytes)).getPage(0);
  assert.equal(out.getRotation().angle, 180);
  // Shown 600 x 400 after its own quarter turn: left edge is the bottom, top edge is the left.
  assert.deepEqual(out.getCropBox(), { x: 20, y: 10, width: 50, height: 100 });
});

test('write: every mark, numbers, header and watermark on blank and picture pages', async () => {
  const sources = new Map([
    ['b', { kind: 'blank', sizes: [[200, 300]] }],
    ['i', { kind: 'image', bytes: PIXEL, mime: 'image/png', sizes: [[50, 50]] }],
  ]);
  const stroke = { color: '#ff0000', width: 2 };
  const marks = [
    { type: 'text', x: 5, y: 5, text: 'héllo\nthere', size: 12, color: '#112233', bold: true, angle: -90 },
    { type: 'text', x: 5, y: 5, text: 'नमस्ते', size: 12, color: '#112233' },
    { type: 'highlight', rects: [{ x: 1, y: 1, w: 9, h: 9 }], color: '#ffff00' },
    { type: 'highlight', style: 'strike', rects: [{ x: 1, y: 1, w: 9, h: 9 }], color: '#ffff00' },
    { type: 'ink', strokes: [[[1, 1], [2, 2]], [[4, 4]]], ...stroke }, { type: 'arrow', x: 0, y: 0, x2: 50, y2: 50, ...stroke },
    { type: 'rect', x: 1, y: 1, w: 5, h: 5, ...stroke, fill: '#00ff00' }, { type: 'ellipse', x: 1, y: 1, w: 5, h: 5, ...stroke },
    { type: 'image', x: 1, y: 1, w: 5, h: 5, asset: 'a1' },
  ];
  const asked = [];
  const bytes = await build(PDFLib, {
    pages: [{ src: 'b', index: 0, rot: 0, marks }, { src: 'i', index: 0, rot: 90 }], sources, assets: new Map([['a1', { bytes: PIXEL, mime: 'image/png' }]]),
    setup: { header: 'Report', footer: 'x', numbers: 'bottom-center', numberText: '{page} / {pages}', start: 3, watermark: { text: 'DRAFT', opacity: 0.2 } },
    textImage: async (m) => { asked.push(m.text); return { bytes: PIXEL, w: 10, h: 10 }; },
  });
  const text = await insides(bytes);
  assert.deepEqual(asked, ['नमस्ते']);
  for (const word of ['Report', '3 / 4', '4 / 4', 'DRAFT']) assert.ok(text.includes(hex(word)), word);
});

test('write: pages can be put on another paper size', async () => {
  const sources = await sample(), bytes = await build(PDFLib, { pages: [page(0), page(1, { rot: 90 }), page(2, { crop: { x: 0, y: 0, w: 300, h: 100 } })], sources, setup: { paper: 'a4', margin: 36, footer: 'Same size' } });
  const doc = await PDFLib.PDFDocument.load(bytes), sizes = doc.getPages().map((p) => { const b = p.getCropBox(); return [Math.round(b.width), Math.round(b.height)]; });
  assert.deepEqual(sizes, [[595, 842], [595, 842], [842, 595]]);
  assert.ok((await insides(bytes)).includes('re'), 'what was outside a crop stays hidden');
});

test('marks: page matrices send the shown corner to the right page corner', () => {
  const box = { x: 10, y: 20, width: 100, height: 200 };
  const corner = (r) => apply(toPage(r, box), 0, 0);
  assert.deepEqual([0, 90, 180, 270].map(corner), [[10, 20], [110, 20], [110, 220], [10, 220]]);
  assert.deepEqual(rectToPage(toPage(0, box), { x: 0, y: 0, w: 10, h: 5 }, 200), { x: 10, y: 215, width: 10, height: 5 });
});

test('marks: text search spans items and lines, and ignores case', () => {
  const item = (str, x, y, eol) => ({ str, tx: [10, 0, 0, -10, x, y], width: str.length * 5, eol });
  const items = [item('Account num', 0, 100), item('ber 42', 55, 100, true), item('is private (secret)', 0, 120)];
  const [hit] = findText(items, 'account  NUMBER');
  assert.equal(hit.rects.length, 2);
  assert.deepEqual(hit.rects[1], { x: 55, y: 90.5, w: 15, h: 12 });
  assert.equal(findText(items, '42 is private')[0].rects.length, 2);
  assert.equal(findText(items, '(secret)').length, 1);
  assert.equal(findText(items, ' ').length, 0);
  assert.equal(findText(items, 'ACCOUNT', { matchCase: true }).length, 0);
});

test('marks: move and resize keep ink in shape', () => {
  const ink = { type: 'ink', strokes: [[[0, 0], [10, 20]]] };
  moveBy(ink, 5, 5);
  fitTo(ink, { x: 5, y: 5, w: 20, h: 40 });
  assert.deepEqual(ink.strokes, [[[5, 5], [25, 45]]]);
  assert.deepEqual(bounds(ink), { x: 5, y: 5, w: 20, h: 40 });
});
