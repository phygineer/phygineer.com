/*
 * The "File details" panel shared by the studios: everything stored in a file, editable where that is safe.
 * Needs studio-ui.js and file-meta.js. PDFs need PDFLib and sound or video needs Mediabunny on the page.
 *
 *   Studio.useFileInfo({
 *     file: () => File | null,          the opened file
 *     onSaved: (file) => {},            the file was saved again with new details
 *     fields: () => ({}), apply: (changes) => {},   optional: the studio keeps the details itself (PDF Studio)
 *   });
 */
(function () {
  'use strict';
  const { $, h, icon, toast, task, fmtBytes, baseName, extOf, host } = window.Studio;
  const PICTURE = ['title', 'description', 'author', 'copyright', 'comment', 'date'];
  const MEDIA = ['title', 'author', 'album', 'albumArtist', 'trackNumber', 'genre', 'date', 'description', 'comment', 'lyrics'];
  const PDF = ['title', 'author', 'subject', 'keywords'];
  const LABELS = { title: 'Title', description: 'Description', author: 'Author', copyright: 'Copyright', comment: 'Comment', date: 'Date', album: 'Album', albumArtist: 'Album artist', trackNumber: 'Track number', genre: 'Genre', lyrics: 'Lyrics', subject: 'Subject', keywords: 'Keywords' };
  const row = (label, value, personal = false) => (value == null || value === '' ? null : { label, value: String(value), personal });
  const group = (name, rows) => ({ name, rows: rows.filter(Boolean) });
  const pad = (n) => String(n).padStart(2, '0');
  const localIso = (d) => (d instanceof Date && !Number.isNaN(+d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : '');
  const clock = (s) => `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${pad(Math.floor(s / 60) % 60)}:${pad(Math.floor(s) % 60)}.${String(Math.floor((s % 1) * 1000)).padStart(3, '0')}`;

  const kindOf = (file) => {
    const ext = extOf(file.name);
    if (ext === 'pdf' || file.type === 'application/pdf') return 'pdf';
    if (/^(audio|video)\//.test(file.type) || /^(mp3|m4a|aac|wav|ogg|opus|flac|mp4|mov|m4v|webm|mkv|ts)$/.test(ext)) return 'media';
    return /^image\//.test(file.type) || /^(jpe?g|png|webp|gif|avif|bmp|svg|heic)$/.test(ext) ? 'picture' : 'other';
  };
  const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());

  // ---------- Sound and video ----------
  const openMedia = (file) => new Mediabunny.Input({ source: new Mediabunny.BlobSource(file), formats: Mediabunny.ALL_FORMATS });
  async function readMedia(file) {
    const input = openMedia(file);
    try {
      const format = await input.getFormat(), tags = await input.getMetadataTags(), duration = await input.computeDuration(), groups = [];
      groups.push(group('Recording', [row('Container', format.name), row('Length', `${clock(duration)} (${Math.round(duration * 1000) / 1000} s)`), row('Overall bitrate', duration ? `${Math.round((file.size * 8) / duration / 1000)} kb/s` : ''), row('Type', await input.getMimeType().catch(() => ''))]));
      const safe = (p) => Promise.resolve(p).catch(() => null);
      for (const t of await input.getTracks()) {
        const video = t.isVideoTrack(), stats = await safe(t.computePacketStats(1500)), color = video && (await safe(t.getColorSpace()));
        const spin = video && (await safe(t.getRotation())), start = await safe(t.getFirstTimestamp()), ratio = video && (await safe(t.getPixelAspectRatio()));
        groups.push(group(`${video ? 'Picture' : 'Sound'} track ${t.number}`, [
          row('Codec', t.codec || 'Unknown'), row('Codec details', await safe(t.getCodecParameterString())), row('Can be played here', (await safe(t.canDecode())) ? 'Yes' : 'No'),
          ...(video ? [row('Size', `${t.displayWidth} × ${t.displayHeight} pixels`), row('Stored size', `${t.codedWidth} × ${t.codedHeight}`), ratio && row('Pixel shape', `${ratio.num}:${ratio.den}`), row('Turned', spin ? `${spin}°` : ''), row('Frame rate', stats && `${Math.round(stats.averagePacketRate * 1000) / 1000} per second`),
            row('Brightness range', (await safe(t.hasHighDynamicRange())) ? 'HDR' : 'Standard'), row('Colour', color && [color.primaries, color.transfer, color.matrix, color.fullRange ? 'full range' : ''].filter(Boolean).join(', '))]
            : [row('Sample rate', `${t.sampleRate} Hz`), row('Channels', { 1: '1 (mono)', 2: '2 (stereo)' }[t.numberOfChannels] || t.numberOfChannels)]),
          row('Average bitrate', stats && `${Math.round(stats.averageBitrate / 1000)} kb/s`), row('Starts at', start ? `${Math.round(start * 1000) / 1000} s` : ''), row('Language', t.languageCode === 'und' ? '' : t.languageCode), row('Name', t.name), row('Time units per second', t.timeResolution),
        ]));
      }
      const raw = Object.entries(tags.raw || {}).map(([k, v]) => {
        const value = v == null ? '' : typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v.join(', ') : v instanceof Uint8Array ? `${v.length} bytes` : v.data instanceof Uint8Array ? `${v.mimeType || 'File'}, ${v.data.length} bytes` : `${JSON.stringify(v)?.slice(0, 500)}`;
        return row(k, value.slice(0, 2000), /xyz|location|©aut|gps|owner|email|apID|ART|make|model/i.test(k));
      });
      groups.push(group('Stored tags', raw));
      groups.push(group('Dates and places in the track', [row('Created', tags.creationTime && localIso(tags.creationTime), true), row('Album artist', tags.albumArtist, true), row('Tracks in album', tags.tracksTotal), row('Disc', tags.discNumber), row('Beats per minute', tags.beatsPerMinute)]));
      const spot = Object.entries(tags.raw || {}).find(([k]) => /©xyz|ISO6709/i.test(k))?.[1];
      const at = spot && /([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(typeof spot === 'string' ? spot : spot instanceof Uint8Array ? String.fromCharCode(...spot.subarray(0, 80)) : '');
      const cover = tags.images?.find((i) => i.kind === 'coverFront') || tags.images?.[0];
      return {
        editable: Boolean(outputFor(format.name)), groups, location: at ? { lat: +at[1], lon: +at[2] } : null, cover: cover && new Blob([cover.data], { type: cover.mimeType }), names: MEDIA,
        fields: { ...Object.fromEntries(['title', 'album', 'albumArtist', 'genre', 'description', 'comment', 'lyrics'].map((k) => [k, tags[k] || ''])), author: tags.artist || '', trackNumber: tags.trackNumber ? String(tags.trackNumber) : '', date: tags.date && !Number.isNaN(+tags.date) ? tags.date.toISOString().slice(0, 19) : '' }, // Kept in UTC, as files store it, so the day never shifts.
      };
    } finally { input.dispose?.(); }
  }
  function outputFor(name) {
    const M = Mediabunny;
    return { MP4: M.Mp4OutputFormat, 'QuickTime File Format': M.MovOutputFormat, WebM: M.WebMOutputFormat, Matroska: M.MkvOutputFormat, MP3: M.Mp3OutputFormat, WAVE: M.WavOutputFormat, Ogg: M.OggOutputFormat, FLAC: M.FlacOutputFormat }[name];
  }
  /** Copies the sound and picture as they are into a new file with other tags. */
  async function writeMedia(file, makeTags, progress) {
    const M = Mediabunny, input = openMedia(file);
    try {
      const Format = outputFor((await input.getFormat()).name);
      if (!Format) throw new Error('Details in this kind of file cannot be changed');
      const output = new M.Output({ format: new Format(), target: new M.BufferTarget() });
      // Never compress again: a track that cannot be copied is reported instead. Sound often starts just before zero.
      const start = Math.min(0, await input.getFirstTimestamp());
      const job = await M.Conversion.init({ input, output, tags: makeTags(await input.getMetadataTags()), trim: { start }, copy: { mode: 'forced' }, showWarnings: false });
      if (!job.isValid || job.discardedTracks.length) throw new Error('Changing the details would lose a part of this file, so it was left alone');
      if (progress) job.onProgress = progress;
      await job.execute();
      return new Blob([output.target.buffer], { type: file.type });
    } finally { input.dispose?.(); }
  }
  const RAW = { // Names of these tags in MP4, MP3, Ogg/FLAC, WAV and Matroska files.
    title: /^(©nam|titl|TIT2|TITLE|INAM|com\.apple\.quicktime\.title)$/i, author: /^(©ART|perf|auth|TPE1|ARTIST|IART|com\.apple\.quicktime\.(artist|author))$/i, album: /^(©alb|albm|TALB|ALBUM|IPRD)$/i,
    albumArtist: /^(aART|TPE2|ALBUM_?ARTIST)$/i, trackNumber: /^(trkn|TRCK|TRACKNUMBER|PART_NUMBER|ITRK)$/i, genre: /^(©gen|gnre|TCON|GENRE|IGNR)$/i,
    date: /^(©day|TDRC|TYER|TDAT|TDRL|DATE|DATE_RE\w+|ICRD|com\.apple\.quicktime\.creationdate)$/i, description: /^(©des|desc|dscp|TIT3|DESCRIPTION|SUBTITLE|com\.apple\.quicktime\.description)$/i,
    comment: /^(©cmt|COMM|COMMENT|ICMT|com\.apple\.quicktime\.comment)$/i, lyrics: /^(©lyr|USLT|LYRICS)$/i, cover: /^(covr|APIC|METADATA_BLOCK_PICTURE)$/i, removeLocation: /©xyz|^loci$|location|gps/i,
  };
  function mediaTags(tags, c) {
    const out = { ...tags };
    // Raw tags hold the same values again, plus some only this kind of file knows. Drop just the replaced ones.
    const gone = [...Object.keys(c).filter((k) => RAW[k]).map((k) => RAW[k]), ...(Object.keys(c).length ? [/^TAG$/] : [])];
    if (tags.raw) out.raw = Object.fromEntries(Object.entries(tags.raw).filter(([k]) => !gone.some((x) => x.test(k))));
    for (const k of ['title', 'album', 'albumArtist', 'genre', 'description', 'comment', 'lyrics']) if (c[k] !== undefined) c[k] ? (out[k] = c[k]) : delete out[k];
    if (c.author !== undefined) c.author ? (out.artist = c.author) : delete out.artist;
    if (c.trackNumber !== undefined) { const n = parseInt(c.trackNumber, 10); n > 0 ? (out.trackNumber = n) : delete out.trackNumber; }
    if (c.date !== undefined) c.date ? (out.date = new Date(c.date.length > 10 ? `${c.date}Z` : c.date)) : delete out.date;
    if (c.cover !== undefined) out.images = c.cover ? [c.cover] : [];
    out.creationTime ??= null; // Do not invent one.
    return out;
  }

  // ---------- PDF ----------
  const loadPdf = async (file) => {
    const doc = await PDFLib.PDFDocument.load(await bytesOf(file), { updateMetadata: false, ignoreEncryption: true });
    return doc;
  };
  const quiet = (fn) => { try { return fn(); } catch { return undefined; } };
  async function readPdf(file) {
    const { PDFName, PDFRawStream, PDFDict, decodePDFRawStream } = PDFLib, doc = await loadPdf(file), ctx = doc.context, cat = doc.catalog, N = (s) => PDFName.of(s);
    const head = new TextDecoder('latin1').decode(new Uint8Array(await file.slice(0, 1024).arrayBuffer())), sizes = new Map();
    for (const p of doc.getPages()) { const { width, height } = p.getSize(), k = `${Math.round(width)} × ${Math.round(height)} pt (${Math.round(width / 2.8346)} × ${Math.round(height / 2.8346)} mm)`; sizes.set(k, (sizes.get(k) || 0) + 1); }
    let pictures = 0, fonts = new Set(), notes = 0;
    for (const [, o] of ctx.enumerateIndirectObjects()) {
      const d = o instanceof PDFDict ? o : o.dict;
      if (!d?.get) continue;
      if (d.get(N('Subtype')) === N('Image')) pictures++;
      if (d.get(N('Type')) === N('Font') && d.get(N('BaseFont'))) fonts.add(String(d.get(N('BaseFont'))).replace(/^\/([A-Z]{6}\+)?/, ''));
      if (d.get(N('Type')) === N('Annot') || d.has(N('Rect'))) notes++;
    }
    const meta = quiet(() => cat.lookup(N('Metadata'))), xmp = meta instanceof PDFRawStream ? quiet(() => new TextDecoder().decode(decodePDFRawStream(meta).decode())) : '';
    const info = quiet(() => ctx.lookup(ctx.trailerInfo.Info)), custom = [];
    if (info instanceof PDFDict) for (const [k, v] of info.entries()) custom.push(row(String(k).slice(1), quiet(() => v.decodeText()) ?? String(v), /Author|Creator|Company|Manager/i.test(String(k))));
    const names = quiet(() => cat.lookup(N('Names'))), form = quiet(() => doc.getForm().getFields().length) || 0;
    return {
      editable: !doc.isEncrypted, names: PDF, xmp,
      fields: { title: quiet(() => doc.getTitle()) || '', author: quiet(() => doc.getAuthor()) || '', subject: quiet(() => doc.getSubject()) || '', keywords: quiet(() => doc.getKeywords()) || '' },
      groups: [
        group('Document', [row('PDF version', /%PDF-(\d\.\d)/.exec(head)?.[1]), row('Pages', doc.getPageCount()), ...[...sizes].slice(0, 12).map(([k, n]) => row(n === doc.getPageCount() ? 'Page size' : `Page size (${n} page${n === 1 ? '' : 's'})`, k)), row('Locked', doc.isEncrypted ? 'Yes' : 'No'), row('Pictures', pictures), row('Fonts', [...fonts].sort().join(', ') || 'None'), row('Form fields', form), row('Links, notes and fields', notes), row('Contents list', cat.has(N('Outlines')) ? 'Yes' : 'No'), row('Attached files', names?.has?.(N('EmbeddedFiles')) ? 'Yes' : 'No'), row('Contains scripts', names?.has?.(N('JavaScript')) || cat.has(N('OpenAction')) ? 'Possibly' : 'No'), row('Tagged for screen readers', cat.has(N('MarkInfo')) ? 'Yes' : 'No'), row('Language', quiet(() => cat.lookup(N('Lang'))?.decodeText())), row('Objects', ctx.largestObjectNumber)]),
        group('Stored details', custom),
      ],
    };
  }
  async function writePdf(file, c) {
    const doc = await loadPdf(file);
    if (doc.isEncrypted) throw new Error('This PDF is locked, so its details cannot be changed');
    dropXmp(doc); // It would still hold the old values.
    if (c.title !== undefined) doc.setTitle(c.title);
    if (c.author !== undefined) doc.setAuthor(c.author);
    if (c.subject !== undefined) doc.setSubject(c.subject);
    if (c.keywords !== undefined) doc.setKeywords(c.keywords ? [c.keywords] : []);
    doc.setModificationDate(new Date());
    return new Blob([await doc.save()], { type: 'application/pdf' });
  }
  function dropXmp(doc, all = false) {
    const { PDFName, PDFDict, PDFRef } = PDFLib, keys = all ? ['Metadata', 'PieceInfo', 'LastModified'] : ['Metadata'];
    for (const [, o] of doc.context.enumerateIndirectObjects()) {
      const d = o instanceof PDFDict ? o : o.dict;
      if (!d?.get || (!all && d !== doc.catalog)) continue;
      for (const k of keys) { const v = d.get(PDFName.of(k)); if (v instanceof PDFRef) doc.context.delete(v); d.delete(PDFName.of(k)); }
    }
  }
  async function cleanPdf(file) {
    const doc = await loadPdf(file);
    if (doc.isEncrypted) throw new Error('This PDF is locked, so its details cannot be removed');
    dropXmp(doc, true);
    if (doc.context.trailerInfo.Info) doc.context.delete(doc.context.trailerInfo.Info);
    delete doc.context.trailerInfo.Info;
    delete doc.context.trailerInfo.ID;
    return new Blob([await doc.save()], { type: 'application/pdf' });
  }

  // ---------- Any file ----------
  async function read(file) {
    const kind = kindOf(file);
    let out = null, problem = '';
    try {
      if (kind === 'pdf' && window.PDFLib) out = await readPdf(file);
      else if (kind === 'media' && window.Mediabunny) out = await readMedia(file);
      else if (kind === 'picture') { out = FileMeta.read(await bytesOf(file)); if (out) out.names = PICTURE; }
    } catch (err) { problem = err.message || String(err); }
    const hash = crypto.subtle && file.size < 512e6 ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('') : '';
    const general = group('File', [row('Name', file.name), row('Kind', file.type || extOf(file.name).toUpperCase()), row('File size', `${fmtBytes(file.size)} (${file.size.toLocaleString('en')} bytes)`), row('Changed on disk', file.lastModified ? new Date(file.lastModified).toLocaleString() : ''), row('Fingerprint (SHA-256)', hash), row('Could not read more', problem)]);
    return { editable: false, fields: {}, names: [], location: null, xmp: '', ...out, groups: [general, ...(out?.groups || [])].filter((g) => g.rows.length) };
  }
  async function write(file, changes, progress) {
    const kind = kindOf(file);
    if (kind === 'pdf') return writePdf(file, changes);
    if (kind === 'media') return writeMedia(file, (t) => mediaTags(t, changes), progress);
    return new Blob([FileMeta.write(await bytesOf(file), changes)], { type: file.type });
  }
  /** The same file without details. Colour, orientation and quality stay. */
  async function clean(file, progress) {
    const kind = kindOf(file);
    if (kind === 'pdf') return cleanPdf(file);
    if (kind === 'media') return writeMedia(file, () => ({ creationTime: null }), progress);
    return new Blob([FileMeta.clean(await bytesOf(file))], { type: file.type });
  }
  const cleanName = (name) => `${baseName(name)}-clean.${extOf(name)}`;
  /** Title, artist and the like, for carrying over into an export. */
  async function tags(file) {
    if (kindOf(file) !== 'media') return {};
    const input = openMedia(file);
    try { return (({ raw, ...rest }) => rest)(await input.getMetadataTags()); } catch { return {}; } finally { input.dispose?.(); }
  }

  // ---------- The panel ----------
  function useFileInfo({ file: getFile, onSaved = () => {}, fields: ownFields = null, apply = null }) {
    let dialog = null, file = null, info = null, cover;
    const inputs = {};
    const button = $('#file-info');
    if (button) button.onclick = () => open();

    async function open() {
      file = getFile();
      if (!file) return toast('Save this first, then its details can be shown');
      await task('Could not read the details', async () => { info = await read(file); show(); });
    }
    const current = () => ({ ...info.fields, ...ownFields?.() });
    function field(name) {
      const v = current()[name] || '', long = ['description', 'comment', 'lyrics'].includes(name);
      const el = name === 'date' ? h('input', { class: 'input', type: 'datetime-local', step: 1 }) : long ? h('textarea', { class: 'input', rows: 2 }) : h('input', { class: 'input', maxlength: 2000 });
      el.id = `info-${name}`;
      el.value = v;
      inputs[name] = el;
      return h('div', { class: 'field' }, h('label', { for: el.id }, LABELS[name]), el);
    }
    const changes = () => {
      const now = current(), out = {};
      for (const [k, el] of Object.entries(inputs)) if (el.value !== (now[k] || '') && !(k === 'date' && `${el.value}:00` === now[k])) out[k] = el.value.trim();
      if (cover !== undefined) out.cover = cover;
      return out;
    };
    function show() {
      dialog?.remove();
      cover = undefined;
      for (const k of Object.keys(inputs)) delete inputs[k];
      const can = info.editable || Boolean(apply), found = h('p', { class: 'hint', hidden: true }, 'Nothing matches');
      const lists = info.groups.map((g) => h('details', { open: true }, h('summary', {}, g.name, h('small', {}, String(g.rows.length))),
        h('dl', {}, ...g.rows.map((r) => h('div', { class: r.personal ? 'personal' : '', 'data-find': `${r.label} ${r.value}`.toLowerCase() }, h('dt', {}, r.label), h('dd', {}, r.value))))));
      if (info.xmp) lists.push(h('details', {}, h('summary', {}, 'Raw editing details (XMP)'), h('pre', {}, info.xmp.trim())));
      const search = h('input', { class: 'input', type: 'search', placeholder: 'Search details', 'aria-label': 'Search details', oninput: () => {
        const q = search.value.trim().toLowerCase();
        let any = false;
        for (const d of lists) {
          let hit = !q || (d.querySelector('pre') && d.textContent.toLowerCase().includes(q));
          for (const r of d.querySelectorAll('dl > div')) { r.hidden = Boolean(q) && !r.dataset.find.includes(q); hit ||= !r.hidden; }
          d.hidden = !hit;
          any ||= hit;
        }
        found.hidden = any;
      } });
      const art = info.names === MEDIA && can ? h('div', { class: 'info-cover' }) : null;
      const drawArt = () => {
        const pic = cover === undefined ? info.cover : cover && new Blob([cover.data], { type: cover.mimeType });
        art.replaceChildren(pic ? h('img', { alt: 'Cover', src: URL.createObjectURL(pic), onload: (e) => URL.revokeObjectURL(e.target.src) }) : icon('image'),
          h('button', { class: 'btn sm', onclick: async () => { const [f] = await Studio.pick({ accept: 'image/jpeg,image/png' }); if (f) { cover = { data: await bytesOf(f), mimeType: f.type, kind: 'coverFront' }; drawArt(); } } }, pic ? 'Change cover' : 'Add a cover'),
          pic ? h('button', { class: 'btn sm ghost', onclick: () => { cover = null; drawArt(); } }, 'Remove') : '');
      };
      if (art) drawArt();
      const plain = () => info.groups.map((g) => `${g.name}\n${g.rows.map((r) => `  ${r.label}: ${r.value}`).join('\n')}`).join('\n\n');
      const act = (label, name, run, cls = '') => h('button', { class: `btn ${cls}`, 'data-save': 'files', onclick: run }, icon(name), label);
      dialog = h('dialog', { class: 'info-dialog', 'aria-label': 'File details' },
        h('header', {}, h('b', {}, file.name), h('button', { class: 'btn ghost icon', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('x'))),
        h('div', { class: 'info-body' },
          can ? h('section', { class: 'info-edit' }, ...info.names.map(field), art) : h('p', { class: 'hint' }, 'The details in this kind of file can be read but not changed.'),
          info.location ? h('p', { class: 'info-warn' }, `This file says where it was made: ${info.location.lat}, ${info.location.lon}.`, h('button', { class: 'btn sm', onclick: () => save({ removeLocation: true }) }, 'Remove location')) : null,
          search, found, ...lists),
        h('footer', {},
          h('button', { class: 'btn ghost icon', title: 'Copy all', onclick: async () => { await navigator.clipboard.writeText(plain()).then(() => toast('Copied'), () => toast('Copying is blocked here. Use Export instead.', 'error')); } }, icon('copy')),
          h('button', { class: 'btn ghost icon', title: 'Export as JSON', onclick: () => Studio.download(new Blob([JSON.stringify(report(info), null, 2)], { type: 'application/json' }), `${baseName(file.name)}-details.json`) }, icon('download')),
          h('span', { class: 'grow' }),
          info.editable ? act('Save a clean copy', 'wand', cleanCopy) : null,
          can ? act(apply ? 'Apply' : 'Save details', apply ? 'check' : 'save', () => save(changes()), 'primary') : null));
      dialog.addEventListener('close', () => dialog.remove());
      dialog.addEventListener('keydown', (e) => e.stopPropagation()); // Not the studio's shortcuts.
      dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
      document.body.append(dialog);
      dialog.showModal();
      search.blur();
    }
    async function save(c) {
      if (!Object.keys(c).length) return dialog.close();
      if (apply) { apply(c); dialog.close(); return; }
      await task('Could not save the details', async (progress) => {
        await saveOver(await write(file, c, progress));
        dialog.close();
      });
    }
    /** Put the changed file where the opened one came from, or next to it. Edits in the studio stay unsaved. */
    async function saveOver(blob) {
      const dirty = $('[data-titlebar]')?.hasAttribute('data-unsaved'), res = await Studio.output(blob, file.name);
      Studio.unsaved(Boolean(dirty));
      onSaved(new File([blob], (res.path || file.name).split('/').pop(), { type: file.type }));
    }
    const cleanCopy = () => task('Could not remove the details', async (progress) => {
      await Studio.output(await clean(file, progress), cleanName(file.name), { document: false });
      dialog.close();
    });

    const nameOf = (path) => path.split('/').pop();
    const saveNew = async (blob, name) => Studio.saveResult(blob, Studio.freeName(name, new Set((await host.list()).map((e) => e.name.toLowerCase()))));
    const target = async (path) => {
      if (path) return Studio.fileArg(path);
      const f = getFile();
      if (!f) throw new Error('No file is open. Give a path.');
      return f;
    };
    Object.assign(Studio.sharedTools, {
      async file_info({ path } = {}) { const i = await read(await target(path)); if (!path) Object.assign(i.fields, ownFields?.()); return report(i); },
      async set_file_info({ path, remove_location: gone, ...c }) {
        const f = await target(path), allowed = kindOf(f) === 'pdf' ? PDF : kindOf(f) === 'media' ? MEDIA : PICTURE, out = {};
        for (const [k, v] of Object.entries(c)) {
          const key = k.replace(/_(\w)/g, (_, x) => x.toUpperCase());
          if (!allowed.includes(key)) throw new Error(`This file has no "${k}". It can have: ${allowed.join(', ')}`);
          out[key] = String(v ?? '');
        }
        if (out.date && Number.isNaN(+new Date(out.date))) throw new Error('A date looks like 2026-12-23T10:30');
        if (gone) out.removeLocation = true;
        if (!Object.keys(out).length) throw new Error('Nothing to change');
        if (!path && apply) { apply(out); return { changed: Object.keys(out), note: 'Applied to the open document. Use save to write it.' }; }
        const blob = await write(f, out), open = Studio.library?.current(), home = path || (open && nameOf(open) === f.name ? open : null);
        // Back to where it came from. A file this app may only read gets a copy in the app's folder.
        const saved = (home && (await host.write(home, blob, { mime: f.type || undefined, overwrite: true }).then((rec) => ({ path: rec.path, name: rec.name, size: blob.size, type: f.type }), () => null))) || (await saveNew(blob, f.name));
        // Keep the open file in step, or the next save from the panel would undo this one.
        if (!path || saved.path === open) await onSaved(new File([blob], saved.name, { type: f.type }));
        return saved;
      },
      async remove_personal_info({ path } = {}) { const f = await target(path); return saveNew(await clean(f), cleanName(f.name)); },
    });
    return { open };
  }
  const report = (i) => ({ editable: i.editable, fields: i.fields, ...(i.location ? { location: i.location } : {}), details: Object.fromEntries(i.groups.map((g) => [g.name, g.rows.map((r) => ({ [r.label]: r.value }))])) });

  Object.assign(window.Studio, { useFileInfo, fileInfo: { read, write, clean, cleanName, kindOf, tags } });
})();
