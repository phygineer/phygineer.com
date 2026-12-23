/*
 * Project files for the studios that work on several recordings at once (Video Studio, Audio Studio).
 * A project keeps the editing steps and the original files together, so it can be opened and changed later.
 *
 *   const project = Studio.useProject({ ext: 'videoproject', has(), name(), collect(), restore({ state, media, name }) });
 *   collect() -> { state, media: [{ id, blob, ...details }], thumb? }     restore gets the same, with file for blob
 *
 * File layout: "PHYPROJ1", the header's length (4 bytes, little endian), the header as JSON, then every file.
 * Opening only reads the header; the files stay slices of the project file until they are used.
 */
(() => {
  'use strict';
  const MAGIC = 'PHYPROJ1', HEAD_MAX = 64 * 1048576;

  function pack({ ext, name, state, media = [], thumb = null }) {
    const list = media.map(({ blob, ...details }) => ({ ...details, size: blob.size, type: blob.type || '' }));
    const head = new TextEncoder().encode(JSON.stringify({ kind: ext, name, saved: Date.now(), thumb, state, media: list })), size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, head.length, true);
    return new Blob([MAGIC, size, head, ...media.map((m) => m.blob)], { type: 'application/octet-stream' });
  }
  async function unpack(blob, ext = null) {
    const bad = () => new Error('This project file is damaged or was not made here');
    const start = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (start.length < 12 || new TextDecoder().decode(start.subarray(0, 8)) !== MAGIC) throw bad();
    const length = new DataView(start.buffer).getUint32(8, true);
    if (length > HEAD_MAX || 12 + length > blob.size) throw bad();
    let head, at = 12 + length;
    try { head = JSON.parse(await blob.slice(12, at).text()); } catch { throw bad(); }
    if (ext && head.kind !== ext) throw new Error('This project belongs to another studio');
    if (!head.state || !Array.isArray(head.media)) throw bad();
    const media = head.media.map(({ size, ...m }) => {
      if (!(size >= 0) || at + size > blob.size) throw bad();
      const file = new File([blob.slice(at, at + size, m.type)], String(m.name || 'file'), { type: m.type });
      at += size;
      return { ...m, file };
    });
    return { ...head, media };
  }

  /** Sound as plain numbers: 16 bit, or full precision when it is louder than 16 bit can hold. */
  function packSound(channels) {
    const loud = channels.some((d) => d.some((v) => v > 1 || v < -1));
    const parts = channels.map((d) => { if (loud) return d.slice(); const out = new Int16Array(d.length); for (let i = 0; i < d.length; i++) out[i] = Math.round(d[i] * 32767); return out; });
    return { blob: new Blob(parts), channels: channels.length, bits: loud ? 32 : 16 };
  }
  function unpackSound(buffer, { channels, bits }) {
    const all = bits === 32 ? new Float32Array(buffer) : new Int16Array(buffer), n = all.length / channels;
    if (!Number.isInteger(n) || !n) throw new Error('A recording in this project is damaged');
    return Array.from({ length: channels }, (_, c) => { const part = all.subarray(c * n, (c + 1) * n); return bits === 32 ? part.slice() : Float32Array.from(part, (v) => v / 32767); });
  }

  globalThis.Project = { pack, unpack, packSound, unpackSound };
  if (!globalThis.window?.Studio) return; // In tests.
  const Studio = window.Studio, { $, h, icon, toast, task, host } = Studio;

  function useProject({ ext, has, name, collect, restore }) {
    const AUTO = `Autosave.${ext}`, is = (f) => String(f?.name || f).toLowerCase().endsWith(`.${ext}`);
    let open = false, timer = 0, last = 0, wait = 15000, busy = false, told = false;
    const build = async () => { const label = name(), made = await collect(); return pack({ ext, name: label, ...made }); };

    async function load(file) {
      const p = await unpack(file, ext);
      clearTimeout(timer); timer = 0;
      await restore(p);
      open = true;
      Studio.unsaved(false);
    }
    const save = () => has() && task('Could not save the project', async () => { await Studio.output(await build(), `${name()}.${ext}`); open = true; });

    // A safety copy, written a little after changes. Bigger projects are written less often.
    async function keep() {
      timer = 0;
      if (busy) return plan();
      if (!has()) return;
      busy = true;
      try {
        const blob = await build();
        wait = 15000 + blob.size / 2000;
        await host.write(AUTO, blob, { mime: blob.type, overwrite: true });
        showLast(Date.now()); Studio.library?.refresh();
      } catch (err) {
        if (err.code !== 'EFBIG') console.warn('No safety copy', err);
        else if (!told) { told = true; toast('This project is too large for a safety copy in browser storage. Use Save project now and then.'); }
      } finally { busy = false; last = Date.now(); }
    }
    function plan() { if (host.embedded && !timer) timer = setTimeout(keep, Math.max(3000, last + wait - Date.now())); }
    const mark = Studio.unsaved;
    Studio.unsaved = (on) => { mark(on); if (on) plan(); };

    const again = h('button', { class: 'btn', hidden: true, onclick: () => task('Could not open', async () => load(await host.readFile(AUTO))) }, icon('undo'), h('span', {}));
    $('#empty .row')?.append(again);
    function showLast(at) { again.hidden = false; again.lastChild.textContent = `Continue from ${new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`; }
    if (host.embedded) host.list('').then((list) => { const e = list.find((x) => x.name === AUTO); if (e) showLast(e.updatedAt); }, () => {});

    return {
      ext, is, load, save, build,
      get open() { return open; },
      closed() { open = false; clearTimeout(timer); timer = 0; },
      thumb: async (f) => (is(f) ? (await unpack(f, ext)).thumb || null : null),
      async result(label) { need(); const blob = await build(), out = await Studio.saveResult(blob, `${String(label || name()).replace(/\.[a-z0-9]+$/i, '')}.${ext}`); open = true; mark(false); return out; },
    };
    function need() { if (!has()) throw new Error('Nothing is open'); }
  }
  Studio.useProject = useProject;
})();
