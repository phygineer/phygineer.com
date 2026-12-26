/* Writes the binary demo fixtures. Fixed dates, so running it again gives the same bytes. */
import { readFile, writeFile } from 'node:fs/promises';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const here = (name) => new URL(name, import.meta.url);
const when = new Date('2026-01-01T00:00:00Z');

const pdf = await PDFDocument.create({ updateMetadata: false });
pdf.setTitle('Well survey (synthetic)');
pdf.setCreationDate(when);
pdf.setModificationDate(when);
const font = await pdf.embedFont(StandardFonts.Helvetica);
for (const lines of [
  ['Well survey', 'Synthetic data for Phygineer demos.', 'Four wells were visited in January and February.'],
  ['Findings', 'The east well is the deepest at 20.25 m.', 'The west well could not be measured.'],
  ['Method', 'Each reading was taken twice with a steel tape.'],
]) {
  const page = pdf.addPage([595, 842]);
  lines.forEach((text, i) => page.drawText(text, { x: 60, y: 760 - i * 28, size: i ? 12 : 20, font }));
}
await writeFile(here('survey.pdf'), await pdf.save());

const app = (version) => zipSync({
  'manifest.json': strToU8(JSON.stringify({
    format: 'phygineer-package@1',
    id: 'org.phygineer.reading-list',
    version,
    title: 'Reading List',
    summary: 'Opens .reading files and counts their lines.',
    icon: 'table',
    entry: 'index.html',
    assets: ['app.js'],
    fileHandlers: [{ mime: 'text/x-reading', extensions: ['.reading'], command: 'open' }],
    commands: [{
      name: 'open',
      description: 'Open a reading list',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    }],
    permissions: ['documents.read'],
    dataVersion: 1,
  }, null, 2)),
  'index.html': strToU8(`<!doctype html><meta charset="utf-8"><title>Reading List</title><h1>Reading List ${version}</h1><p id="status">No file</p><script src="app.js"></script>\n`),
  'app.js': strToU8(`document.documentElement.dataset.version = '${version}';\n`),
}, { mtime: new Date(2026, 0, 1) });
for (const version of ['1.0.0', '1.1.0']) await writeFile(here(`packages/reading-list-${version}.zip`), app(version));

const files = {};
for (const name of ['index.html', 'style.css', 'app.js']) files[name] = await readFile(here(`code-bundle/${name}`));
await writeFile(here('code-bundle.zip'), zipSync(files, { mtime: new Date(2026, 0, 1) }));
