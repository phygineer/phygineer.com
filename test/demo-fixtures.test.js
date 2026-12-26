import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parsePackageArchive } from '../public/os/packages.js';

const demo = (name) => readFile(new URL(`./fixtures/demo/${name}`, import.meta.url));

test('demo app packages are valid and ordered versions of one app', async () => {
  const [first, second] = await Promise.all(['1.0.0', '1.1.0'].map(async (version) =>
    parsePackageArchive(new Uint8Array(await demo(`packages/reading-list-${version}.zip`)))));
  assert.equal(first.manifest.id, second.manifest.id);
  assert.deepEqual([first.manifest.version, second.manifest.version], ['1.0.0', '1.1.0']);
  assert.equal(first.manifest.fileHandlers.length, 1);
});

test('demo provider responses end every turn and cite with phy-doc links', async () => {
  const responses = JSON.parse(await demo('provider-responses.json'));
  for (const turn of responses.brief) assert.equal(turn.at(-1).type, 'done');
  assert.match(responses.brief[1][1].args.content, /\(phy-doc:%2FResearch%2Fsurvey\.pdf#page=2\)/);
});

test('demo PDF has the pages the brief cites', async () => {
  const { PDFDocument } = await import('pdf-lib');
  assert.equal((await PDFDocument.load(await demo('survey.pdf'))).getPageCount(), 3);
});
