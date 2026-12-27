/*
 * Everything on this desktop as one ZIP: the files as ordinary files, what each app saved as JSON, and a
 * full backup that can bring the desktop back. Safe to import in Node.
 */
import { KV } from './keys.js';
import { buildBackupFile, recordLastBackup, saveToComputer } from './backup.js';

const MAX_32 = 0xffffffff;
const CHUNK = 1024 * 1024;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crcOf = (bytes, crc) => {
  for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return crc;
};

async function* pieces(data) {
  if (data instanceof Uint8Array) { yield data; return; }
  for (let at = 0; at < data.size; at += CHUNK) yield new Uint8Array(await data.slice(at, at + CHUNK).arrayBuffer());
}

/** Little-endian numbers: [bytes, value] pairs. */
function record(fields) {
  const out = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true);
    at += size;
  }
  return out;
}

function dosTime(date) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return [date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1, (year - 1980) << 9 | (date.getMonth() + 1) << 5 | date.getDate()];
}

/** The bytes of a ZIP without compression. `entries` yields { name, data: Uint8Array | Blob, date }. */
export async function* zipStream(entries) {
  const index = [];
  let offset = 0;
  let count = 0;
  for await (const { name, data, date = new Date() } of entries) {
    const label = new TextEncoder().encode(name);
    const size = data instanceof Uint8Array ? data.length : data.size;
    let crc = MAX_32;
    for await (const piece of pieces(data)) crc = crcOf(piece, crc);
    crc = (crc ^ MAX_32) >>> 0;
    if (offset + size > MAX_32 - CHUNK || count >= 65_000) throw new Error('This is too much for one ZIP file. Export projects one by one in Storage and recovery.');
    const [time, day] = dosTime(date);
    // Version 2.0, names in UTF-8, stored without compression.
    const common = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, day], [4, crc], [4, size], [4, size], [2, label.length], [2, 0]];
    const head = record([[4, 0x04034b50], ...common]);
    yield head;
    yield label;
    yield* pieces(data);
    index.push(record([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), label);
    offset += head.length + label.length + size;
    count++;
  }
  const length = index.reduce((sum, part) => sum + part.length, 0);
  yield* index;
  yield record([[4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count], [4, length], [4, offset], [2, 0]]);
}

const README = `Your Phygineer data

Files            Your files and folders, as they are on the desktop.
App data         What each app saved, as JSON.
Desktop.phybackup  Everything together. To bring it all back, open Phygineer, go to
                 Settings, Backup, choose "Import backup" and pick this file.

Sign-in keys and API keys are never exported. Files in Trash are only in the backup file.
`;

/** Names Windows and macOS both accept. Two that become the same get a number. */
function safeName(path, used) {
  const clean = path.split('/').map((part) => part.replace(/[<>:"|?*\\\x00-\x1f]/g, '_').replace(/[. ]+$/, '_') || '_').join('/');
  const dot = clean.lastIndexOf('.') > clean.lastIndexOf('/') + 1 ? clean.lastIndexOf('.') : clean.length;
  let name = clean;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${clean.slice(0, dot)} (${n})${clean.slice(dot)}`;
  used.add(name.toLowerCase());
  return name;
}

/** What goes into the ZIP, one entry at a time. `skipped` collects files that could not be read. */
export async function* exportEntries({ store, blobs, fs, now = () => Date.now(), skipped = [] }) {
  const text = (value) => new TextEncoder().encode(value);
  const used = new Set();
  const date = new Date(now());
  yield { name: 'READ ME.txt', data: text(README), date };
  const folders = ['/'];
  while (folders.length) {
    for (const item of await fs.list(folders.pop())) {
      if (item.type === 'folder') { folders.push(item.path); continue; }
      let data;
      try { data = (await fs.readFile(item.path, { as: 'blob' })).content; } catch { skipped.push(item.path); continue; }
      yield { name: safeName(`Files${item.path}`, used), data, date: new Date(item.modifiedAt ?? item.updatedAt ?? now()) };
    }
  }
  for (const key of await store.keys(KV, 'kv:')) {
    const [, slug, ...rest] = key.split(':');
    const value = await store.get(KV, key);
    if (value !== undefined) yield { name: safeName(`App data/${slug}/${rest.join('_')}.json`, used), data: text(JSON.stringify(value, null, 2) ?? 'null'), date };
  }
  if (skipped.length) yield { name: 'Not exported.txt', data: text(`These files could not be read:\n${skipped.join('\n')}\n`), date };
  yield { name: 'Desktop.phybackup', data: await buildBackupFile({ store, blobs, now, name: 'Desktop.phybackup' }), date };
}

/** Build the ZIP and hand it to the browser's downloads. */
export async function downloadZip({ store, blobs, fs, now = () => Date.now(), doc = document }) {
  const filename = `phygineer-data-${new Date(now()).toISOString().slice(0, 10)}.zip`;
  const skipped = [];
  const chunks = zipStream(exportEntries({ store, blobs, fs, now, skipped }));
  let file;
  if (blobs?.writeExport) file = await blobs.writeExport(`${now()}-${filename}`, chunks);
  else {
    const parts = [];
    for await (const chunk of chunks) parts.push(chunk);
    file = new Blob(parts, { type: 'application/zip' });
  }
  saveToComputer(doc, file, filename);
  await recordLastBackup(store, 'file', now);
  return { filename, size: file.size, skipped };
}
