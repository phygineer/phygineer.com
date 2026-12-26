/*
 * The workflows of the job center: PDF indexing, asset export, and CSV clean-up.
 * Pure module: no DOM or IndexedDB access at import time.
 *
 * A workflow writes only into a folder or file it made itself. Its name is saved in the checkpoint
 * before it is created, and each file is written with `expectedRev: null`, so a resumed job finds
 * its own earlier output instead of making a second one, and never overwrites anything. Contents
 * hold no dates or ids, so that a repeated step makes the same bytes.
 */
import { FILE_BLOB_MAX, FILE_SIZE_MAX } from './keys.js';
import { baseName, joinPath, parentPath } from './fs.js';
import { crc32 } from './backup-format.js';
import { JobError } from './jobs.js';

const CHUNK = 4 * 1024 * 1024;

/* ------------------------------- Safe outputs ------------------------------- */

const splitName = (name) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
};
const numbered = (path, n) => {
  if (n < 2) return path;
  const [stem, ext] = splitName(baseName(path));
  return joinPath(parentPath(path), `${stem} ${n}${ext}`);
};

/** Reserve a new folder for a job. Continues with the one in the checkpoint after a restart. */
async function claimFolder(fs, base, state, save) {
  if (state.outDir && state.claimed) return state.outDir;
  await fs.mkdir(parentPath(base), { recursive: true });
  for (let n = state.tryName ?? 1; ; n++) {
    const path = numbered(base, n);
    const resumed = state.outDir === path;
    if (!resumed) {
      if (await fs.stat(path)) continue;
      Object.assign(state, { outDir: path, tryName: n });
      await save();
    }
    try {
      await fs.mkdir(path, { recursive: false }); // Fails when another job was faster.
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      if (!resumed || (await fs.list(path)).length) continue;
    }
    state.claimed = true;
    await save();
    return path;
  }
}

async function digest(blob) {
  let crc = 0;
  for (let at = 0; at < blob.size; at += CHUNK) crc = crc32(new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer()), crc);
  return crc;
}

const asBlob = async (fs, path) => (await fs.readFile(path, { as: 'blob' })).content;

/**
 * Create a file, or recognize the one this job made before it was interrupted.
 * `edited` means someone changed that file since: it is left as it is.
 */
export async function writeOnce(fs, path, content, options = {}) {
  try {
    const meta = await fs.writeFile(path, content, { ...options, expectedRev: null, createParents: true });
    return { path, size: meta.size, edited: false };
  } catch (err) {
    if (err?.code !== 'ECONFLICT') throw err;
    const wanted = options.encoding === 'base64' ? new Blob([Uint8Array.from(atob(content), (c) => c.charCodeAt(0))]) : new Blob([content]);
    const found = await asBlob(fs, path);
    const same = found.size === wanted.size && (await digest(found)) === (await digest(wanted));
    return { path, size: found.size, edited: !same };
  }
}

/** Give every source its own output name. */
function outputNames(paths, rename) {
  const used = new Set();
  return paths.map((path) => {
    const name = rename(path.slice(path.lastIndexOf('/') + 1));
    const [stem, ext] = splitName(name);
    let next = name;
    for (let n = 2; used.has(next.toLowerCase()); n++) next = `${stem} ${n}${ext}`;
    used.add(next.toLowerCase());
    return next;
  });
}

const fileOutput = ({ path, size, edited }, label) => ({ kind: 'file', path, size, label: label ?? baseName(path), ...(edited ? { note: 'Changed since this job made it. Your version was kept.' } : {}) });
const reasonOf = (err) => (err?.code === 'ENOENT' ? 'The file is no longer there.' : String(err?.message ?? 'Could not be read.').slice(0, 200));

/** Problems with one source must not stop the others, but these stop the whole job. */
const isFatal = (err, signal) => signal.aborted || err instanceof JobError || err?.name === 'QuotaExceededError' || ['ENOSPC', 'ELOCKED', 'EACCES'].includes(err?.code);

/* ------------------------------- PDF index ------------------------------- */

/** Pages as `[{page, text}]`, from either shape pdf-text.js has: that list, or text with a page range. */
export async function readPdfPages(extract, bytes, { signal, onPage = () => {} } = {}) {
  const pagesOf = (result) => (Array.isArray(result) ? result : Array.isArray(result?.pageTexts) ? result.pageTexts : null);
  const first = await extract(bytes, { signal, fromPage: 1, toPage: 1 });
  const total = Array.isArray(first) ? first[0]?.pages ?? null : first?.pages ?? null;
  if (Array.isArray(first) || pagesOf(first)) {
    const all = pagesOf(await extract(bytes, { signal, onProgress: ({ page, pages }) => onPage(page, pages) }));
    return all.map(({ page, text }) => ({ page, text: String(text ?? '') }));
  }
  const pages = [{ page: 1, text: first.text }];
  onPage(1, total);
  for (let page = 2; page <= total; page++) {
    signal?.throwIfAborted();
    pages.push({ page, text: (await extract(bytes, { signal, fromPage: page, toPage: page })).text });
    onPage(page, total);
  }
  return pages;
}

function pdfIndexRunner({ fs, extractPdfText }) {
  return async ({ params, checkpoint, signal, saveCheckpoint, report }) => {
    const state = checkpoint ?? { step: 'find', items: null };
    const save = () => saveCheckpoint(state);
    if (!state.items) {
      const names = outputNames(params.files, (name) => `${splitName(name)[0]}.md`);
      state.items = params.files.map((path, i) => ({ path, name: names[i], status: 'waiting' }));
      await save();
    }
    const total = state.items.length;
    const outDir = await claimFolder(fs, params.outDir, state, save);
    state.step = 'read';
    for (const [i, item] of state.items.entries()) {
      if (item.status !== 'waiting') continue;
      signal.throwIfAborted();
      const name = baseName(item.path);
      report({ done: i, total, label: `Reading ${name}` });
      try {
        const bytes = new Uint8Array(await (await asBlob(fs, item.path)).arrayBuffer());
        const pages = await readPdfPages(extractPdfText, bytes, {
          signal, onPage: (page, count) => report({ done: i + page / (count + 1), total, label: `Reading ${name}: page ${page} of ${count}` }),
        });
        const body = pages.map(({ page, text }) => `## Page ${page}\n\n${text.trim() || '_No text on this page._'}\n`).join('\n');
        const written = await writeOnce(fs, joinPath(outDir, item.name), `# ${name}\n\nSource: ${item.path}\n\n${body}`, { mime: 'text/markdown' });
        Object.assign(item, { status: 'done', pages: pages.length, empty: pages.every(({ text }) => !text.trim()), size: written.size, edited: written.edited });
      } catch (err) {
        if (isFatal(err, signal)) throw err;
        Object.assign(item, { status: 'failed', reason: err?.code === 'ENOENT' ? reasonOf(err) : 'This PDF could not be read. It may be damaged or need a password.' });
      }
      await save();
    }
    const done = state.items.filter((item) => item.status === 'done');
    if (!done.length) throw new JobError('no_input', `None of the PDFs could be read. ${state.items[0].reason}`);
    state.step = 'save';
    await save();
    report({ done: total, total, label: 'Saving the index' });
    const lines = state.items.map((item) => (item.status === 'done'
      ? `- [${item.path}](${encodeURI(item.name)}): ${item.pages} page${item.pages === 1 ? '' : 's'}${item.empty ? ', no text found (it may be a scan)' : ''}`
      : `- ${item.path}: skipped. ${item.reason}`));
    const index = await writeOnce(fs, joinPath(outDir, 'Index.md'), `# PDF index\n\n${lines.join('\n')}\n`, { mime: 'text/markdown' });
    return {
      outputs: [
        fileOutput(index, 'PDF index'),
        ...done.map((item) => fileOutput({ path: joinPath(outDir, item.name), size: item.size, edited: item.edited })),
        ...state.items.filter((item) => item.status === 'failed').map((item) => ({ kind: 'skipped', path: item.path, label: baseName(item.path), note: item.reason })),
      ],
    };
  };
}

/* ------------------------------- Asset export ------------------------------- */

const utf8 = new TextEncoder();

/** ZIP headers for files stored without compression: images, audio and video are compressed already. */
function zipHeaders(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, size, crc, at } of entries) {
    const title = utf8.encode(name);
    const date = new Date(at || 0);
    const year = Math.min(Math.max(date.getUTCFullYear(), 1980), 2107);
    const day = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
    const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
    const common = (view, p) => {
      view.setUint16(p, 20, true); view.setUint16(p + 2, 0x0800, true); // UTF-8 names
      view.setUint16(p + 6, time, true); view.setUint16(p + 8, day, true);
      view.setUint32(p + 10, crc, true); view.setUint32(p + 14, size, true); view.setUint32(p + 18, size, true);
      view.setUint16(p + 22, title.length, true);
    };
    const local = new Uint8Array(30 + title.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    common(localView, 4);
    local.set(title, 30);
    locals.push(local);
    const row = new Uint8Array(46 + title.length);
    const rowView = new DataView(row.buffer);
    rowView.setUint32(0, 0x02014b50, true);
    rowView.setUint16(4, 20, true);
    common(rowView, 6);
    rowView.setUint32(42, offset, true);
    row.set(title, 46);
    central.push(row);
    offset += local.length + size;
  }
  const length = central.reduce((sum, row) => sum + row.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, length, true);
  endView.setUint32(16, offset, true);
  return { locals, tail: [...central, end], size: offset + length + end.length };
}

/** The longest folder that holds every path. */
function commonFolder(paths) {
  let parts = parentPath(paths[0]).split('/').filter(Boolean);
  for (const path of paths) {
    const other = parentPath(path).split('/').filter(Boolean);
    let n = 0;
    while (n < parts.length && parts[n] === other[n]) n++;
    parts = parts.slice(0, n);
  }
  return `/${parts.join('/')}`;
}

function exportRunner({ fs, maxFileSize }) {
  return async ({ params, checkpoint, signal, saveCheckpoint, report }) => {
    const state = checkpoint ?? { step: 'check', items: null };
    const save = () => saveCheckpoint(state);
    const total = params.files.length;
    if (!state.items) {
      const root = commonFolder(params.files);
      const skip = root === '/' ? 1 : root.length + 1;
      state.items = params.files.map((path) => ({ path, name: path.slice(skip), status: 'waiting' }));
      await save();
    }
    const outDir = await claimFolder(fs, params.outDir, state, save);
    const zip = params.format === 'zip';
    state.step = 'pack';
    for (const [i, item] of state.items.entries()) {
      if (item.status !== 'waiting') continue;
      signal.throwIfAborted();
      report({ done: i, total, label: `${zip ? 'Packing' : 'Copying'} ${baseName(item.path)}` });
      try {
        const meta = await fs.stat(item.path);
        if (!meta) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        Object.assign(item, { rev: meta.rev, at: meta.updatedAt, size: meta.size });
        if (zip) item.crc = await digest(await asBlob(fs, item.path));
        else {
          const text = meta.encoding === 'utf8' ? (await fs.readFile(item.path)).content : null;
          const written = await writeOnce(fs, joinPath(outDir, item.name), text ?? await asBlob(fs, item.path), { mime: meta.mime });
          item.edited = written.edited;
        }
        item.status = 'done';
      } catch (err) {
        if (isFatal(err, signal)) throw err;
        Object.assign(item, { status: 'failed', reason: reasonOf(err) });
      }
      await save();
    }
    let done = state.items.filter((item) => item.status === 'done');
    if (!done.length) throw new JobError('no_input', 'None of the chosen files could be read.');
    const outputs = [];
    if (zip) {
      state.step = 'save';
      await save();
      report({ done: total, total, label: 'Saving the ZIP file' });
      const path = joinPath(outDir, `${baseName(params.outDir)}.zip`);
      const earlier = await fs.stat(path);
      if (earlier && state.zipSize === earlier.size) {
        outputs.push(fileOutput({ path, size: earlier.size }));
      } else {
        const blobs = [];
        for (const item of done) {
          signal.throwIfAborted();
          const meta = await fs.stat(item.path);
          const blob = meta && await asBlob(fs, item.path);
          if (!blob) { Object.assign(item, { status: 'failed', reason: 'The file is no longer there.' }); continue; }
          if (meta.rev !== item.rev) Object.assign(item, { rev: meta.rev, at: meta.updatedAt, size: blob.size, crc: await digest(blob) });
          blobs.push(blob);
        }
        done = done.filter((item) => item.status === 'done');
        const { locals, tail, size } = zipHeaders(done);
        if (size > maxFileSize) {
          throw Object.assign(new JobError('too_large', `The ZIP file would be ${Math.ceil(size / 1048576)} MB. The limit is ${Math.floor(maxFileSize / 1048576)} MB.`), { steps: ['Export to a folder instead, or choose fewer files.'] });
        }
        state.zipSize = size;
        await save();
        outputs.push(fileOutput(await writeOnce(fs, path, new Blob([...locals.flatMap((head, i) => [head, blobs[i]]), ...tail], { type: 'application/zip' }), { mime: 'application/zip' })));
      }
    } else outputs.push({ kind: 'folder', path: outDir, label: `${baseName(outDir)} (${done.length} file${done.length === 1 ? '' : 's'})` });
    return { outputs: [...outputs, ...state.items.filter((item) => item.status === 'failed').map((item) => ({ kind: 'skipped', path: item.path, label: baseName(item.path), note: item.reason }))] };
  };
}

/* ------------------------------- CSV clean-up ------------------------------- */

/** Parse CSV with quoted, multi-line and doubled-quote fields. */
export function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (source[i + 1] === '"') { field += '"'; i++; } else quoted = false;
    } else if (c === '"' && !field) quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (quoted) throw new JobError('invalid_csv', 'A quoted value is never closed.');
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const countRows = (count) => `${count.toLocaleString()} ${count === 1 ? 'row' : 'rows'}`;

export function formatCsv(rows, delimiter = ',') {
  const cell = (value) => (/["\r\n]/.test(value) || value.includes(delimiter) || /^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
  return rows.map((row) => `${row.map(cell).join(delimiter)}\n`).join('');
}

/** The separator that the first line uses most. */
function findDelimiter(text) {
  const line = text.slice(0, 10_000).split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
  const count = (c) => line.split(c).length - 1;
  return [',', ';', '\t'].reduce((best, c) => (count(c) > count(best) ? c : best));
}

/** Trim cells, name columns, make rows equally long, and drop empty and repeated rows. */
export function cleanRows(rows, { trim = true, dropEmpty = true, dedupe = true } = {}) {
  const tidy = rows.map((row) => (trim ? row.map((value) => value.trim()) : row));
  const start = tidy.findIndex((row) => row.some((value) => value.trim()));
  if (start < 0) return { header: [], rows: [], removed: rows.length };
  const width = tidy.reduce((max, row) => Math.max(max, row.length), 0);
  const used = new Set();
  const header = Array.from({ length: width }, (_, i) => {
    const base = tidy[start][i]?.trim() || `Column ${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base} ${n}`;
    used.add(name);
    return name;
  });
  const seen = new Set();
  const body = [];
  for (const row of tidy.slice(start + 1)) {
    if (dropEmpty && row.every((value) => !value.trim())) continue;
    const full = header.map((_, i) => row[i] ?? '');
    const id = JSON.stringify(full);
    if (dedupe && seen.has(id)) continue;
    seen.add(id);
    body.push(full);
  }
  return { header, rows: body, removed: rows.length - start - 1 - body.length };
}

/** The proposal store accepts this many changes at once. */
const REVIEW_MAX = 100;

function csvRunner({ fs, getProposals }) {
  return async ({ params, checkpoint, signal, saveCheckpoint, report }) => {
    const state = checkpoint ?? { step: 'read', items: null };
    const save = () => saveCheckpoint(state);
    const replace = params.mode === 'replace';
    const proposals = getProposals();
    if (replace && !proposals) throw new JobError('unavailable', 'Reviewed changes are not available in this version. Save to new files instead.');
    const total = params.files.length;
    if (replace && total > REVIEW_MAX) throw new JobError('too_many', `One review can hold up to ${REVIEW_MAX} files. Choose fewer files, or save to new files instead.`);
    if (!state.items) {
      const names = outputNames(params.files, (name) => `${splitName(name)[0]}.csv`);
      state.items = params.files.map((path, i) => ({ path, name: names[i], status: 'waiting' }));
      await save();
    }
    const outDir = replace ? null : await claimFolder(fs, params.outDir, state, save);
    state.step = 'clean';
    const ops = [];
    for (const [i, item] of state.items.entries()) {
      // A proposal is made in one piece at the end, so its files are read again after a restart.
      if (item.status === 'failed' || (item.status === 'done' && !replace)) continue;
      signal.throwIfAborted();
      report({ done: i, total, label: `Cleaning ${baseName(item.path)}` });
      try {
        const meta = await fs.stat(item.path);
        const text = await (await asBlob(fs, item.path)).text();
        const delimiter = findDelimiter(text);
        const { header, rows, removed } = cleanRows(parseCsv(text, delimiter), params.options);
        if (!header.length) throw new JobError('empty', 'The file has no rows.');
        Object.assign(item, { rows: rows.length, removed, status: 'done' });
        if (replace) {
          const content = formatCsv([header, ...rows], delimiter);
          if (content !== text) ops.push({ id: `${params.runId}-${i + 1}`, kind: 'write', path: item.path, baseRevision: meta.rev, content });
        } else {
          item.edited = (await writeOnce(fs, joinPath(outDir, item.name), formatCsv([header, ...rows]), { mime: 'text/csv' })).edited;
        }
      } catch (err) {
        if (isFatal(err, signal) && !['empty', 'invalid_csv'].includes(err?.code)) throw err;
        Object.assign(item, { status: 'failed', reason: reasonOf(err) });
      }
      await save();
    }
    const done = state.items.filter((item) => item.status === 'done');
    const skipped = state.items.filter((item) => item.status === 'failed').map((item) => ({ kind: 'skipped', path: item.path, label: baseName(item.path), note: item.reason }));
    if (!done.length) throw new JobError('no_input', `None of the files could be cleaned. ${state.items[0].reason}`);
    state.step = 'save';
    await save();
    signal.throwIfAborted();

    if (replace) {
      report({ done: total, total, label: 'Preparing the changes for review' });
      if (!ops.length) return { outputs: [{ kind: 'note', label: 'The files were already clean. Nothing needs to change.' }, ...skipped] };
      // After a crash between create() and the checkpoint, find the proposal instead of making another.
      let proposal = state.proposalId ? { id: state.proposalId } : null;
      if (!proposal && state.proposing) proposal = (await proposals.list?.() ?? []).find((item) => item.runId === params.runId) ?? null;
      if (!proposal) {
        state.proposing = true;
        await save();
        proposal = await proposals.create({ runId: params.runId, workspaceId: params.workspaceId, ops });
      }
      state.proposalId = proposal?.id ?? null;
      await save();
      return { outputs: [{ kind: 'proposal', id: state.proposalId, label: `${ops.length} file change${ops.length === 1 ? '' : 's'} to review` }, ...skipped] };
    }

    const outputs = done.map((item) => fileOutput({ path: joinPath(outDir, item.name), edited: item.edited }, `${item.name}: ${countRows(item.rows)}, ${item.removed} removed`));
    if (params.options?.combine && done.length > 1) {
      report({ done: total, total, label: 'Combining the files' });
      const columns = [];
      const tables = [];
      for (const item of done) {
        const [header, ...rows] = parseCsv(await (await asBlob(fs, joinPath(outDir, item.name))).text());
        for (const name of header) if (!columns.includes(name)) columns.push(name);
        tables.push({ item, header, rows });
      }
      const source = columns.includes('Source') ? 'Source file' : 'Source';
      const all = [[source, ...columns]];
      for (const { item, header, rows } of tables) {
        const at = columns.map((name) => header.indexOf(name));
        for (const row of rows) all.push([baseName(item.path), ...at.map((n) => (n < 0 ? '' : row[n] ?? ''))]);
      }
      const [name] = outputNames([...state.items.map((item) => item.name), 'Combined.csv'], (value) => value).slice(-1);
      outputs.unshift(fileOutput(await writeOnce(fs, joinPath(outDir, name), formatCsv(all), { mime: 'text/csv' }), `${name}: ${countRows(all.length - 1)}`));
    }
    return { outputs: [...outputs, ...skipped] };
  };
}

/* ------------------------------- Templates ------------------------------- */

const isPdf = (file) => file.mime === 'application/pdf' || /\.pdf$/i.test(file.name);
const isCsv = (file) => /\.(csv|tsv)$/i.test(file.name);

export const WORKFLOWS = Object.freeze([
  {
    id: 'pdf-index',
    title: 'Index PDFs',
    description: 'Read the text of each PDF, page by page, into notes you can search and cite.',
    noun: 'PDF',
    steps: [{ id: 'find', title: 'Find the PDFs' }, { id: 'read', title: 'Read each page' }, { id: 'save', title: 'Save the index' }],
    accepts: isPdf,
    options: [],
    folder: () => 'PDF index',
    runner: pdfIndexRunner,
  },
  {
    id: 'batch-export',
    title: 'Export files',
    description: 'Gather many files into one ZIP file or a new folder. The originals stay as they are.',
    noun: 'file',
    steps: [{ id: 'check', title: 'Check the files' }, { id: 'pack', title: 'Copy each file' }, { id: 'save', title: 'Save the export' }],
    accepts: () => true,
    options: [{ id: 'format', label: 'Save as', type: 'choice', value: 'zip', choices: [['zip', 'One ZIP file'], ['folder', 'A new folder']] }],
    folder: () => 'Exports',
    runner: exportRunner,
  },
  {
    id: 'csv-clean',
    title: 'Clean up CSV files',
    description: 'Trim cells, fix column names, and remove empty and repeated rows. Can combine the files too.',
    noun: 'CSV file',
    steps: [{ id: 'read', title: 'Read the files' }, { id: 'clean', title: 'Clean each file' }, { id: 'save', title: 'Save the results' }],
    accepts: isCsv,
    options: [
      { id: 'trim', label: 'Trim spaces around values', type: 'toggle', value: true },
      { id: 'dropEmpty', label: 'Remove empty rows', type: 'toggle', value: true },
      { id: 'dedupe', label: 'Remove repeated rows', type: 'toggle', value: true },
      { id: 'combine', label: 'Also combine them into one file', type: 'toggle', value: true },
      { id: 'mode', label: 'Results', type: 'choice', value: 'new', choices: [['new', 'Save to new files'], ['replace', 'Propose changes to the originals']], needsProposals: 'replace' },
    ],
    folder: () => 'Cleaned data',
    runner: csvRunner,
  },
]);

export const findWorkflow = (id) => WORKFLOWS.find((item) => item.id === id) ?? null;

/** Teach a jobs instance to run every workflow. `getProposals` may return null until that lane lands. */
export function registerWorkflows(jobs, { fs, extractPdfText, getProposals = () => null, largeFiles = false, maxFileSize = largeFiles ? FILE_BLOB_MAX : FILE_SIZE_MAX }) {
  const off = WORKFLOWS.map((item) => jobs.register(item.id, item.runner({ fs, extractPdfText, getProposals, maxFileSize })));
  return () => off.forEach((stop) => stop());
}

/** Files of a project that a workflow can use, without what earlier jobs made or hidden files. */
export async function findInputs(fs, roots, workflow, { limit = 2000, signal } = {}) {
  const made = new Set(WORKFLOWS.map((item) => item.folder()));
  const found = [];
  const queue = [...roots];
  while (queue.length && found.length < limit) {
    signal?.throwIfAborted();
    const entries = await fs.list(queue.shift()).catch((err) => { if (err?.code === 'ENOENT') return []; throw err; });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.type === 'folder') { if (!made.has(entry.name.replace(/ \d+$/, ''))) queue.push(entry.path); }
      else if (workflow.accepts(entry)) found.push(entry);
    }
  }
  return found.slice(0, limit);
}

/**
 * Start a workflow. `runId` identifies this start: pass the same one again, for example after a
 * double click, and no second job is made.
 */
export function startWorkflow(jobs, { workflow, workspaceId = null, root, files, options = {}, runId = crypto.randomUUID() }) {
  if (!files?.length) throw new JobError('no_input', `Choose at least one ${workflow.noun}.`);
  const { format, mode, ...rest } = options;
  const params = { runId, workspaceId, files: [...files], outDir: joinPath(root, workflow.folder()), options: rest };
  if (format) params.format = format;
  if (mode) params.mode = mode;
  return jobs.enqueue({ type: workflow.id, workspaceId, params, idempotencyKey: runId });
}
