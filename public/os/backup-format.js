/*
 * The bytes of a backup file: reading, writing and checking. Nothing here touches saved data.
 * Pure module: no DOM or IndexedDB access at import time.
 *
 * PHYB2 stream: the 6 byte magic, then frames of [u32 length, u8 type, payload].
 *   type 1  JSON record: header, entry, blob-meta, omitted, end
 *   type 2  raw bytes of the file described by the blob-meta record before it
 * The end record carries `entries` and `crc32` of every byte before its own frame. Release 28ca6bc
 * wrote the same stream without those two fields, and ignores them when it reads one.
 */
export const STREAM_MAGIC = 'PHYB2\n';
export const FULL_FORMAT = 'phygineer-backup@2';
export const WORKSPACE_FORMAT = 'phygineer-workspace@1';
export const CHUNK_SIZE = 4 * 1024 * 1024;
const JSON_FRAME_MAX = 64 * 1024 * 1024; // A 16 MB file as base64 needs about 22 MB.
const WINDOW = 1024 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export class BackupError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

/* ------------------------------- Credentials ------------------------------ */

/** Keys that begin with `secret:` hold credentials, including an app's own `secret:` keys. */
export function isSecretKey(key) {
  return typeof key === 'string' && (key.startsWith('secret:') || /^kv:[^:]*:secret:/.test(key));
}

/** A plain JSON copy without any property named `secret:…`, at any depth. */
export function cloneWithoutSecrets(value) {
  const text = JSON.stringify(value, (key, item) => (isSecretKey(key) ? undefined : item));
  return text === undefined ? undefined : JSON.parse(text);
}

/* ------------------------------- CRC-32 ------------------------------- */

const TABLES = (() => {
  const tables = Array.from({ length: 8 }, () => new Uint32Array(256));
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    tables[0][i] = c >>> 0;
  }
  for (let i = 0; i < 256; i++) for (let t = 1; t < 8; t++) tables[t][i] = (tables[t - 1][i] >>> 8) ^ tables[0][tables[t - 1][i] & 255];
  return tables;
})();

/** CRC-32 as in ZIP. Pass the last result to continue over more bytes. */
export function crc32(bytes, previous = 0) {
  const [t0, t1, t2, t3, t4, t5, t6, t7] = TABLES;
  let c = ~previous;
  let i = 0;
  for (const end = bytes.length - 7; i < end; i += 8) {
    c ^= bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24);
    c = t7[c & 255] ^ t6[(c >>> 8) & 255] ^ t5[(c >>> 16) & 255] ^ t4[c >>> 24]
      ^ t3[bytes[i + 4]] ^ t2[bytes[i + 5]] ^ t1[bytes[i + 6]] ^ t0[bytes[i + 7]];
  }
  for (; i < bytes.length; i++) c = t0[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

/* ------------------------------- Writing ------------------------------- */

function frameHead(type, length) {
  const head = new Uint8Array(5);
  new DataView(head.buffer).setUint32(0, length, true);
  head[4] = type;
  return head;
}

/**
 * Write records as a PHYB2 stream. `records` yields JSON records; a `blob-meta` record also has
 * `blob`, a Blob whose bytes follow it. Only one chunk of a large file is in memory at a time.
 */
export async function* writeStream(header, records) {
  let crc = 0;
  let entries = 0;
  const track = (bytes) => { crc = crc32(bytes, crc); return bytes; };
  const json = function* json(record) {
    const body = encoder.encode(JSON.stringify(record));
    yield frameHead(1, body.length);
    yield body;
  };
  yield track(encoder.encode(STREAM_MAGIC));
  for (const part of json({ type: 'header', ...header })) yield track(part);
  for await (const { blob, ...record } of records) {
    if (record.type !== 'omitted') entries += 1;
    for (const part of json(record)) yield track(part);
    if (!blob) continue;
    yield track(frameHead(2, blob.size));
    for (let at = 0; at < blob.size; at += CHUNK_SIZE) {
      yield track(new Uint8Array(await blob.slice(at, at + CHUNK_SIZE).arrayBuffer()));
    }
  }
  yield* json({ type: 'end', entries, crc32: crc });
}

/** Join small pieces so a disk or a Blob does not get thousands of tiny writes. */
export async function* coalesce(chunks, size = WINDOW) {
  let held = [];
  let length = 0;
  const flush = () => {
    const out = held.length === 1 ? held[0] : new Uint8Array(length);
    if (held.length > 1) held.reduce((at, part) => { out.set(part, at); return at + part.length; }, 0);
    held = [];
    length = 0;
    return out;
  };
  for await (const chunk of chunks) {
    held.push(chunk);
    length += chunk.length;
    if (length >= size) yield flush();
  }
  if (length) yield flush();
}

/* ------------------------------- Reading ------------------------------- */

/** Random access over bytes or a Blob/File, with a read-ahead window so small reads stay cheap. */
function openSource(input) {
  if (input instanceof Uint8Array) {
    return { size: input.length, read: async (at, length) => input.subarray(at, at + length), slice: (at, length) => new Blob([input.subarray(at, at + length)]) };
  }
  let start = 0;
  let held = new Uint8Array(0);
  return {
    size: input.size,
    slice: (at, length) => input.slice(at, at + length),
    async read(at, length) {
      if (at < start || at + length > start + held.length) {
        held = new Uint8Array(await input.slice(at, at + Math.max(length, WINDOW)).arrayBuffer());
        start = at;
      }
      return held.subarray(at - start, at - start + length);
    },
  };
}

const bad = (message, code = 'INVALID_FORMAT') => new BackupError(code, message);

async function readJson(source, at, length) {
  if (length > JSON_FRAME_MAX) throw bad('Backup record is too large.');
  try {
    const record = JSON.parse(decoder.decode(await source.read(at, length)));
    if (record && typeof record === 'object' && !Array.isArray(record)) return record;
  } catch (err) {
    if (err?.name === 'NotReadableError' || err?.name === 'NotFoundError') throw bad('The backup file can no longer be read. Choose it again.', 'UNREADABLE');
  }
  throw bad('Backup stream JSON is invalid.', 'INVALID_JSON');
}

export async function isStream(input) {
  const head = input instanceof Uint8Array ? input.subarray(0, 6) : new Uint8Array(await input.slice(0, 6).arrayBuffer());
  return new TextDecoder().decode(head) === STREAM_MAGIC;
}

/**
 * Read a whole PHYB2 stream once and check it: structure, sizes, end marker and checksum.
 * Calls `onRecord(record, {size})` for each entry. Returns the header and a `records()` generator
 * that reads the checked entries again, with `blob` for large files.
 */
export async function checkStream(input, { onRecord = () => {}, onProgress = () => {}, signal } = {}) {
  const source = openSource(input);
  const index = [];
  const omitted = [];
  let at = STREAM_MAGIC.length;
  let crc = crc32(await source.read(0, at));
  let header = null;
  let pending = null;
  let end = null;

  while (at < source.size) {
    signal?.throwIfAborted();
    if (end) throw bad('Backup stream has data after its end.');
    if (at + 5 > source.size) throw bad('Truncated backup stream.');
    const head = (await source.read(at, 5)).slice();
    const length = new DataView(head.buffer).getUint32(0, true);
    const body = at + 5;
    if (body + length > source.size) throw bad('Truncated backup stream payload.');
    const crcBefore = crc;
    crc = crc32(head, crc);

    if (head[4] === 2) {
      if (!pending) throw bad('Blob payload without metadata.');
      if (length !== pending.value.size) throw bad('Binary payload length does not match its metadata.');
      for (let done = 0; done < length; done += CHUNK_SIZE) {
        signal?.throwIfAborted();
        crc = crc32(await source.read(body + done, Math.min(CHUNK_SIZE, length - done)), crc);
        onProgress({ done: body + done, total: source.size });
      }
      index.push({ at: pending.at, length: pending.length, blob: { at: body, length } });
      onRecord(pending.record, { size: length });
      pending = null;
    } else if (head[4] === 1) {
      const record = await readJson(source, body, length);
      crc = crc32(await source.read(body, length), crc);
      if (pending) throw bad('Blob metadata is missing its payload.');
      if (!header && record.type !== 'header') throw bad('Backup stream has no header.');
      if (record.type === 'header') {
        if (header) throw bad('Backup stream has two headers.');
        header = record;
      } else if (record.type === 'end') {
        end = { ...record, actual: crcBefore };
      } else if (record.type === 'blob-meta') {
        if (record.value?.type !== 'file' || record.value.encoding !== 'opfs' || record.store !== 'files') throw bad('Invalid binary file metadata.');
        pending = { at: body, length, value: record.value, record };
      } else if (record.type === 'entry') {
        index.push({ at: body, length });
        onRecord(record, { size: length });
      } else if (record.type === 'omitted') {
        omitted.push(record);
      } // Other record types come from a newer release and carry no data we know.
    } else {
      throw bad(`Unknown backup frame type ${head[4]}.`);
    }
    at = body + length;
    onProgress({ done: at, total: source.size });
  }
  if (pending) throw bad('Blob metadata is missing its payload.');
  if (!header) throw bad('Backup stream has no header.');
  if (!end) throw bad('This backup is incomplete: its end is missing.');
  if (end.crc32 !== undefined && end.crc32 !== end.actual) throw bad('This backup is damaged: its checksum does not match.', 'CHECKSUM');
  if (end.entries !== undefined && end.entries !== index.length) throw bad('This backup is damaged: items are missing.', 'CHECKSUM');

  return {
    header,
    omitted,
    verified: end.crc32 !== undefined,
    async *records() {
      for (const item of index) {
        const record = await readJson(source, item.at, item.length);
        yield item.blob ? { ...record, blob: source.slice(item.blob.at, item.blob.length) } : record;
      }
    },
  };
}
