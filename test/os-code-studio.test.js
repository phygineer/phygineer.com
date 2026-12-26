import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zipSync, strToU8, unzipSync } from 'fflate';
import {
  PREVIEW_CSP,
  PREVIEW_SANDBOX,
  buildPreviewDocument,
  isPreviewSandboxSafe,
  lookupPreviewFile,
  normalizePreviewConsoleMessage,
  resolvePreviewPath,
} from '../public/os/code-preview.js';
import {
  bumpSemver,
  buildCodePackageManifest,
  buildPackageFileMap,
  collectPackageAssets,
  validatePackageDraft,
} from '../public/os/code-package.js';
import { parsePackageArchive, parsePackageFiles } from '../public/os/packages.js';
import { STARTER_FILES } from '../builtin-sims/code-studio/template.js';
import { createFolderGrantState, resolveFolderAccess } from '../public/os/project-folder.js';
import { createMemoryBackend, createStore } from '../public/os/storage.js';
import { createFs } from '../public/os/fs.js';
import { createAppMessageHandler } from '../public/os/app-frame.js';

test('preview path resolution rejects traversal and absolute paths', () => {
  assert.equal(resolvePreviewPath('styles.css', { from: 'index.html' }).path, 'styles.css');
  assert.equal(resolvePreviewPath('../lib/app.js', { from: 'src/index.html' }).path, 'lib/app.js');
  assert.throws(() => resolvePreviewPath('../secret.js', { from: 'index.html' }), /traversal/i);
  assert.throws(() => resolvePreviewPath('/etc/passwd', { from: 'index.html' }), /traversal|absolute/i);
  assert.throws(() => resolvePreviewPath('C:\\windows', { from: 'index.html' }));
  assert.equal(resolvePreviewPath('https://example.com/x.js').kind, 'external');
  const hit = lookupPreviewFile({ 'app.js': 'ok' }, './app.js', { from: 'index.html' });
  assert.equal(hit.missing, false);
});

test('preview document uses opaque sandbox CSP and does not grant parent APIs', () => {
  assert.equal(isPreviewSandboxSafe(PREVIEW_SANDBOX), true);
  assert.equal(PREVIEW_SANDBOX.includes('allow-same-origin'), false);
  assert.match(PREVIEW_CSP, /connect-src blob: data:/);
  const html = buildPreviewDocument(STARTER_FILES, { entry: 'index.html' });
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /Network is disabled in Code Studio preview/);
  assert.doesNotMatch(html, /Phy\.(fs|store|folder)/);
  assert.doesNotMatch(html, /allow-same-origin/);
});

test('preview console messages are treated as untrusted text', () => {
  const entry = normalizePreviewConsoleMessage({
    phy: 'preview-console',
    level: 'error',
    args: ['<img src=x>', { nope: true }],
    file: 'app.js',
    line: 4,
  });
  assert.equal(entry.level, 'error');
  assert.equal(entry.line, 4);
  assert.equal(entry.args[0], '<img src=x>');
});

test('package authoring output parses with the real phygineer-package@1 parser', async () => {
  const files = { ...STARTER_FILES };
  const draft = {
    id: 'org.phygineer.starter-site',
    version: '1.0.0',
    title: 'Starter site',
    summary: 'Three-file static site from Code Studio',
    icon: 'code',
    entry: 'index.html',
    assets: collectPackageAssets(files, 'index.html'),
    fileHandlers: [{ mime: 'text/html', extensions: ['.html', '.htm'], command: 'openPreview' }],
    commands: [
      {
        id: 'openPreview',
        title: 'Open preview',
        params: { type: 'object', properties: { path: { type: 'string' } } },
        effect: 'read',
      },
    ],
  };
  const { ok, fieldErrors } = validatePackageDraft(draft);
  assert.equal(ok, true, JSON.stringify(fieldErrors));
  const manifest = buildCodePackageManifest(draft);
  const map = buildPackageFileMap(files, manifest);
  const parsed = parsePackageFiles(map);
  assert.equal(parsed.manifest.id, 'org.phygineer.starter-site');
  assert.equal(parsed.manifest.fileHandlers[0].command, 'openPreview');
  assert.equal(parsed.manifest.commands[0].name, 'openPreview');
  const zip = zipSync(Object.fromEntries(Object.entries(map).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])));
  const fromZip = await parsePackageArchive(zip, { unzip: unzipSync });
  assert.equal(fromZip.manifest.version, '1.0.0');
  assert.equal(bumpSemver('1.0.0'), '1.0.1');
});

test('invalid package fields stay next to the field', () => {
  const { ok, fieldErrors } = validatePackageDraft({
    id: 'Nope',
    version: '1',
    title: '',
    entry: 'app.js',
    commands: [{ id: '', title: '', params: [], effect: 'maybe' }],
  });
  assert.equal(ok, false);
  assert.ok(fieldErrors.id || fieldErrors.version);
  assert.ok(fieldErrors.title);
  assert.ok(fieldErrors.entry);
  assert.ok(fieldErrors['commands.0.id']);
});

test('folder grants reject paths outside the granted folder', async () => {
  assert.equal(resolveFolderAccess('/Projects/demo', 'src/app.js', 'read').path, '/Projects/demo/src/app.js');
  assert.throws(() => resolveFolderAccess('/Projects/demo', '../secret', 'read'), /outside|traversal|denied/i);
  assert.throws(() => resolveFolderAccess('/Projects/demo', '/etc/passwd', 'read'), /outside|denied/i);
  assert.throws(() => resolveFolderAccess('/', 'x', 'read'), /root/i);

  const store = createStore(createMemoryBackend());
  const fs = createFs(store);
  await fs.mkdir('/Projects/demo');
  await fs.writeFile('/Projects/demo/index.html', '<p>hi</p>');
  await fs.writeFile('/secret.txt', 'nope');

  const frameWindow = { messages: [], postMessage(data) { this.messages.push(data); } };
  const handle = createAppMessageHandler({
    slug: 'code-studio',
    fs,
    getFrameWindow: () => frameWindow,
    onChooseFolder: async () => ({ path: '/Projects/demo' }),
  });

  await handle({ source: frameWindow, data: { phy: 'folder.request', id: 1 } });
  assert.equal(frameWindow.messages.at(-1).ok, true);

  await handle({ source: frameWindow, data: { phy: 'folder.read', id: 2, path: 'index.html' } });
  assert.equal(frameWindow.messages.at(-1).ok, true);
  assert.match(frameWindow.messages.at(-1).data.content, /hi/);

  await handle({ source: frameWindow, data: { phy: 'folder.read', id: 3, path: '/secret.txt' } });
  assert.equal(frameWindow.messages.at(-1).ok, false);
  assert.equal(frameWindow.messages.at(-1).error.code, 'denied');

  const grant = createFolderGrantState();
  grant.grant('/Projects/demo');
  assert.throws(() => grant.resolve('../x', 'write'), /denied|traversal/i);
});
