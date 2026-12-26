/* The companion extension, prepared for a test. */
import { cpSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** An extension that answers the test desktop and may load the test site. */
export function testExtension(source, desktop, site, permissions = []) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'phygineer-extension-'));
  cpSync(new URL(source, import.meta.url), folder, { recursive: true });
  const file = path.join(folder, 'manifest.json'), manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.content_scripts[0].matches = [`${desktop}/*`];
  manifest.permissions.push(...permissions);
  delete manifest.optional_permissions;
  writeFileSync(file, JSON.stringify(manifest));
  renameSync(path.join(folder, 'features/address.js'), path.join(folder, 'features/real-address.js'));
  writeFileSync(path.join(folder, 'features/address.js'), `import * as real from './real-address.js';
    export const isPublicAddress = (ip) => ip === '127.0.0.1' || real.isPublicAddress(ip);
    export const checkTarget = (raw) => { const url = new URL(raw); return url.origin === '${site}' ? url : real.checkTarget(raw); };`);
  return folder;
}
