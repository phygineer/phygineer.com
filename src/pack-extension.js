/* The browser extension (extension/) as a ZIP file, for the download button. Its files are small, so they are stored uncompressed. */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const FOLDER = fileURLToPath(new URL('../extension/', import.meta.url));
const DATE = 0x5c21; // 1 January 2026, so that the same files always make the same ZIP.

export function zipFiles(files) {
  const parts = [], index = [];
  let at = 0;
  for (const [name, data] of files) {
    const label = Buffer.from(name), fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0); // Version needed
    fields.writeUInt16LE(0x800, 2); // Names are UTF-8
    fields.writeUInt16LE(DATE, 8);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(data.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(label.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), fields, tail, label);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), fields, label, data);
    at += 30 + label.length + data.length;
  }
  const list = Buffer.concat(index), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

export function packExtension(folder = FOLDER) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.') && !entry.name.endsWith('.md'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => [path.relative(folder, file).split(path.sep).join('/'), readFileSync(file)])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const { version } = JSON.parse(readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
  return { version, zip: zipFiles(files) };
}
