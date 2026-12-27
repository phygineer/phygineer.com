import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { exportEntries, zipStream } from '../public/os/export-zip.js';
import { createFs } from '../public/os/fs.js';
import { createMemoryBlobStore } from '../public/os/opfs-blobs.js';
import { createMemoryBackend } from '../public/os/storage.js';

it('makes a ZIP that other programs open, with files, app data and a backup, and no keys', async () => {
  const store = createMemoryBackend();
  const blobs = createMemoryBlobStore();
  const fs = createFs(store, { blobs });
  await fs.mkdir('/Work');
  await fs.writeFile('/Work/été ✓.txt', 'héllo');
  await fs.writeFile('/Work/what?.txt', 'one');
  await fs.writeFile('/Work/what_.txt', 'two');
  await store.set('kv', 'kv:notes:prefs', { size: 2 });
  await store.set('kv', 'secret:openai-api-key', 'sk-proj-SECRET');
  const parts = [];
  for await (const part of zipStream(exportEntries({ store, blobs, fs }))) parts.push(part);
  const bytes = Buffer.concat(parts);
  assert.ok(!bytes.includes('sk-proj-SECRET'));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'phy-zip-'));
  try {
    writeFileSync(path.join(dir, 'a.zip'), bytes);
    execFileSync('python3', ['-I', '-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nz.extractall(sys.argv[2])', path.join(dir, 'a.zip'), path.join(dir, 'out')]);
    const read = (name) => readFileSync(path.join(dir, 'out', name), 'utf8');
    assert.equal(read('Files/Work/été ✓.txt'), 'héllo');
    assert.deepEqual([read('Files/Work/what_.txt'), read('Files/Work/what_ (2).txt')].sort(), ['one', 'two']);
    assert.deepEqual(JSON.parse(read('App data/notes/prefs.json')), { size: 2 });
    assert.ok(read('Desktop.phybackup').length > 100);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('clears a browser cache only when asked by the site itself', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  const url = `http://127.0.0.1:${server.address().port}/rest/clear-browser-cache`;
  try {
    const plain = await fetch(url, { method: 'POST' });
    assert.deepEqual([plain.status, plain.headers.get('clear-site-data')], [403, null]);
    const asked = await fetch(url, { method: 'POST', headers: { 'x-phygineer-format': '1' } });
    assert.deepEqual([asked.status, asked.headers.get('clear-site-data')], [204, '"cache"']);
  } finally { server.close(); }
});
