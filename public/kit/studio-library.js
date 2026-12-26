// Studio library: the left pane listing the files in this app's folder on the desktop.
// One implementation for every studio. Load after studio-ui.js, then:
//   Studio.useLibrary({ open(file, path), close(), accept: ['png', 'jpg'], thumb(file) });
// insert: { label, accepts(name), run(file, path) } adds a menu item that puts a file into the open document.
// Outside the desktop there is no folder, so nothing is shown.
(function () {
  'use strict';
  const { $, h, icon, host, toast, task, pick, download, fmtBytes, extOf } = window.Studio;
  const IMAGE = /^(png|jpe?g|webp|gif|avif|svg|bmp)$/;
  const VIDEO = /^(mp4|webm|mov|m4v|mkv)$/;
  const AUDIO = /^(mp3|wav|m4a|ogg|opus|flac|aac)$/;
  const THUMB_LIMIT = 40 * 1048576;

  const splitName = (name) => {
    const at = name.lastIndexOf('.');
    return at > 0 ? [name.slice(0, at), name.slice(at)] : [name, ''];
  };
  /** "photo.png" -> "photo 2.png" when the name is taken. */
  function freeName(name, taken) {
    if (!taken.has(name.toLowerCase())) return name;
    const [stem, ext] = splitName(name);
    const base = stem.replace(/ \d+$/, '');
    for (let n = 2; ; n++) if (!taken.has(`${base} ${n}${ext}`.toLowerCase())) return `${base} ${n}${ext}`;
  }

  // ---------- ZIP (stored, no compression: media files are already compressed) ----------
  const CRC = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  async function zip(files) {
    const parts = [], central = [];
    let offset = 0;
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    for (const { name, blob } of files) {
      const nameBytes = new TextEncoder().encode(name);
      const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
      const head = (signature, extra) => {
        const v = new DataView(new ArrayBuffer(extra ? 46 : 30));
        let p = 0;
        const u16 = (x) => { v.setUint16(p, x, true); p += 2; };
        const u32 = (x) => { v.setUint32(p, x, true); p += 4; };
        u32(signature);
        if (extra) u16(20);
        u16(20); u16(0x0800); u16(0); u16(time); u16(date); u32(crc); u32(blob.size); u32(blob.size); u16(nameBytes.length); u16(0);
        if (extra) { u16(0); u16(0); u16(0); u32(0); u32(offset); }
        return v.buffer;
      };
      central.push(head(0x02014b50, true), nameBytes);
      parts.push(head(0x04034b50, false), nameBytes, blob);
      offset += 30 + nameBytes.length + blob.size;
    }
    const centralBlob = new Blob(central);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralBlob.size, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, centralBlob, end.buffer], { type: 'application/zip' });
  }

  // ---------- Thumbnails ----------
  function shrink(source, w, hgt) {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const k = Math.max(96 / w, 96 / hgt);
    c.getContext('2d').drawImage(source, (96 - w * k) / 2, (96 - hgt * k) / 2, w * k, hgt * k);
    return c.toDataURL('image/webp', 0.8);
  }
  async function imageThumb(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return shrink(img, img.naturalWidth || 96, img.naturalHeight || 96);
    } finally { URL.revokeObjectURL(url); }
  }
  async function videoThumb(file) {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    try {
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
      await new Promise((resolve, reject) => {
        v.onerror = reject;
        v.onloadeddata = () => { v.currentTime = Math.min(1, (v.duration || 0) / 3); };
        v.onseeked = resolve;
        setTimeout(reject, 8000);
      });
      return shrink(v, v.videoWidth, v.videoHeight);
    } finally { v.removeAttribute('src'); URL.revokeObjectURL(url); }
  }

  function useLibrary({ open, close = null, accept = [], thumb = null, onRename = null, insert = null }) {
    if (!host.embedded) return null;
    const work = $('.work');
    const allowed = new Set(accept);
    let dir = '';            // folder inside the app's own folder, without slashes at the ends
    let root = '';           // the app's own folder, learned from the first entry
    let entries = [];
    let current = null;      // path of the open document, once it is a file
    let sort = 'new';
    let query = '';
    const picked = new Set();
    const thumbs = new Map();   // file version -> data URL, or null while it is drawn
    const faces = new Map();    // file version -> its element in the latest list
    const waiting = [];
    let drawing = 0;
    let disk = { state: 'unsupported', name: null };

    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search files', 'aria-label': 'Search files' });
    const crumbs = h('div', { class: 'lib-path' });
    const listEl = h('div', { class: 'lib-list', role: 'list' });
    const bulk = h('div', { class: 'lib-bulk', hidden: true });
    const foot = h('div', { class: 'lib-foot' });
    const scrim = h('div', { class: 'lib-scrim', onclick: () => toggle(false) });
    const pane = h('aside', { class: 'lib', 'aria-label': 'Library' },
      h('div', { class: 'lib-top' }, search,
        h('button', { class: 'btn ghost sm icon', title: 'New folder', onclick: newFolder }, icon('folder')),
        h('button', { class: 'btn ghost sm icon', title: 'Import files', onclick: importFiles }, icon('upload'))),
      crumbs, listEl, bulk, foot);

    const sortEl = h('select', { 'aria-label': 'Sort files' },
      ...[['new', 'Newest'], ['old', 'Oldest'], ['name', 'Name'], ['size', 'Largest']].map(([v, t]) => h('option', { value: v }, t)));
    sortEl.onchange = () => { sort = sortEl.value; draw(); };
    search.oninput = () => { query = search.value.trim().toLowerCase(); draw(); };

    const nameOf = (path) => path.split('/').pop();
    const inDir = (name) => (dir ? `${dir}/${name}` : name);
    const names = () => new Set(entries.map((e) => e.name.toLowerCase()));
    const usable = (e) => e.type === 'folder' || !allowed.size || allowed.has(extOf(e.name));

    async function refresh() {
      try {
        entries = await host.list(dir);
      } catch (err) {
        if (err.code === 'ENOENT' && dir) { dir = ''; return refresh(); }
        entries = [];
        draw();
        listEl.replaceChildren(h('div', { class: 'lib-none' }, err.message));
        return;
      }
      if (entries[0]) root = entries[0].parent.slice(0, entries[0].parent.length - (dir ? dir.length + 1 : 0));
      for (const path of picked) if (!entries.some((e) => e.path === path)) picked.delete(path);
      draw();
    }

    const order = {
      new: (a, b) => b.updatedAt - a.updatedAt, old: (a, b) => a.updatedAt - b.updatedAt,
      name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }), size: (a, b) => b.size - a.size,
    };
    const shown = () => entries
      .filter((e) => usable(e) && (!query || e.name.toLowerCase().includes(query)))
      .sort((a, b) => (a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : order[sort](a, b)));

    function draw() {
      crumbs.replaceChildren(
        h('button', { onclick: () => { dir = ''; refresh(); }, disabled: !dir }, dir ? '‹ All files' : 'All files'),
        dir ? h('span', {}, dir.split('/').pop()) : '', sortEl);
      const list = shown();
      faces.clear();
      listEl.replaceChildren(...list.map(row));
      if (!list.length) {
        listEl.append(h('div', { class: 'lib-none' }, query ? 'No files match.' : 'Files you save here appear in this list.'));
      }
      const files = entries.filter((e) => e.type === 'file' && usable(e));
      const connect = (text, title) => h('button', { class: 'btn ghost sm', title, onclick: () => parent.postMessage({ phy: 'disk-connect' }, '*') }, text);
      foot.replaceChildren(`${files.length} file${files.length === 1 ? '' : 's'} · ${fmtBytes(files.reduce((n, e) => n + e.size, 0)) || '0 B'}`,
        disk.state === 'on' ? h('span', { class: 'lib-disk', title: `Saved in the folder “${disk.name}” on this computer` }, icon('check'), disk.name)
          : disk.state === 'locked' ? connect('Reconnect folder', `Allow access to “${disk.name}” again`)
            : disk.state === 'off' ? connect('Save to disk…', 'Keep these files in a folder on this computer') : '');
      drawBulk();
    }

    function drawBulk() {
      pane.classList.toggle('picking', picked.size > 0);
      bulk.hidden = !picked.size;
      if (!picked.size) return;
      const act = (title, name, run, cls = '') => h('button', { class: `btn ghost sm icon ${cls}`, title, onclick: run }, icon(name));
      const all = shown().map((e) => e.path);
      bulk.replaceChildren(
        h('input', { type: 'checkbox', title: 'Select all', checked: all.every((p) => picked.has(p)), onchange: (e) => {
          picked.clear();
          if (e.target.checked) all.forEach((p) => picked.add(p));
          draw();
        } }),
        h('span', { title: `${picked.size} selected` }, String(picked.size)),
        act('Download as ZIP', 'download', () => downloadAll([...picked])),
        act('Duplicate', 'copy', () => duplicate([...picked])),
        act('Move to folder', 'folder', () => moveTo([...picked])),
        window.Studio.fileInfo ? act('Save copies without personal info', 'wand', () => cleanCopies([...picked])) : '',
        act('Delete', 'trash', () => remove([...picked]), 'danger'),
        act('Clear selection', 'x', () => { picked.clear(); draw(); }));
    }

    function row(e) {
      const folder = e.type === 'folder';
      const ext = extOf(e.name);
      const face = h('div', { class: 'lib-thumb' }, icon(folder ? 'folder' : IMAGE.test(ext) ? 'image' : VIDEO.test(ext) ? 'video' : AUDIO.test(ext) ? 'music' : 'file'));
      const label = h('div', {}, h('b', { title: e.name }, e.name),
        h('small', {}, folder ? 'Folder' : `${fmtBytes(e.size)} · ${new Date(e.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`));
      const act = (text, name, run, cls) => h('button', { type: 'button', class: cls, onclick: run }, icon(name), text);
      const el = h('div', { class: 'lib-item', role: 'listitem', tabindex: '0', 'aria-current': String(e.path === current) },
        face, label,
        h('div', { class: 'menu' },
          h('button', { class: 'btn ghost sm icon', title: `More for ${e.name}` }, icon('more')),
          h('div', { class: 'pop', hidden: true },
            insert && !folder && insert.accepts(e.name) ? act(insert.label, 'plus', () => insertFiles([e.path])) : null,
            act('Rename', 'edit', () => rename(e, label)),
            folder ? null : act('Duplicate', 'copy', () => duplicate([e.path])),
            act('Move to folder', 'folder', () => moveTo([e.path])),
            act(folder ? 'Download as ZIP' : 'Download', 'download', () => downloadAll([e.path])),
            act('Delete', 'trash', () => remove([e.path]), 'danger'))),
        h('input', { class: 'lib-pick', type: 'checkbox', 'aria-label': `Select ${e.name}`, checked: picked.has(e.path), onchange: (ev) => {
          ev.target.checked ? picked.add(e.path) : picked.delete(e.path);
          drawBulk();
        } }));
      const go = () => (folder ? enter(e) : openEntry(e.path));
      el.addEventListener('click', (ev) => {
        if (ev.target.closest('input, .menu')) return;
        if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
          picked.has(e.path) ? picked.delete(e.path) : picked.add(e.path);
          draw();
        } else go();
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.target !== el) return;
        if (ev.key === 'Enter') go();
        else if (ev.key === ' ') { ev.preventDefault(); picked.has(e.path) ? picked.delete(e.path) : picked.add(e.path); draw(); }
        else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.stopPropagation(); remove(picked.size ? [...picked] : [e.path]); }
        else if (ev.key === 'F2') rename(e, label);
        else if (ev.key === 'ArrowDown') el.nextElementSibling?.focus();
        else if (ev.key === 'ArrowUp') el.previousElementSibling?.focus();
        else return;
        ev.preventDefault();
      });
      if (!folder) paintThumb(e, face);
      return el;
    }

    // Read files for thumbnails a few at a time, newest list first.
    function paintThumb(e, face) {
      const key = `${e.path}:${e.updatedAt}:${e.size}`;
      const apply = (url) => { face.replaceChildren(); face.style.backgroundImage = `url("${url}")`; };
      faces.set(key, face);
      if (typeof thumbs.get(key) === 'string') return apply(thumbs.get(key));
      if (thumbs.has(key)) return;
      const ext = extOf(e.name);
      const make = thumb && !IMAGE.test(ext) && !VIDEO.test(ext) ? thumb : IMAGE.test(ext) ? imageThumb : VIDEO.test(ext) ? videoThumb : null;
      if (!make || e.size > THUMB_LIMIT) return;
      thumbs.set(key, null);
      waiting.push(async () => {
        if (!faces.get(key)?.isConnected) return void thumbs.delete(key);
        const url = await host.readFile(e.path).then(make).catch((err) => { console.warn('No thumbnail for', e.name, err); return null; });
        thumbs.set(key, url);
        const now = faces.get(key);
        if (url && now) { now.replaceChildren(); now.style.backgroundImage = `url("${url}")`; }
      });
      queueMicrotask(pump); // The row is not on the page yet.
    }
    function pump() {
      while (drawing < 2 && waiting.length) {
        drawing++;
        waiting.shift()().finally(() => { drawing--; pump(); });
      }
    }

    /** Put files into the open document instead of opening them in its place. */
    const insertFiles = (paths) => task('Could not add', async () => { for (const p of paths) await insert.run(await host.readFile(p), p); picked.clear(); draw(); });

    function enter(e) { dir = inDir(e.name); picked.clear(); refresh(); }
    async function openEntry(path, { rethrow = false } = {}) {
      if ($('[data-titlebar]')?.hasAttribute('data-unsaved') && !confirm('Open another file? Changes that are not saved will be lost.')) return;
      await task('Could not open', async () => {
        await open(await host.readFile(path), path);
        setCurrent(path);
        Studio.unsaved(false);
      }).catch((err) => { if (rethrow) throw err; });
      if (innerWidth <= 900) toggle(false);
    }

    function rename(e, label) {
      const [stem, ext] = e.type === 'folder' ? [e.name, ''] : splitName(e.name);
      const input = h('input', { class: 'input', value: stem, 'aria-label': 'New name' });
      const before = [...label.childNodes];
      label.replaceChildren(input);
      input.focus();
      input.select();
      let done = false;
      const finish = async (ok) => {
        if (done) return;
        done = true;
        const next = input.value.trim().replace(/[\\/]+/g, '_') + ext;
        label.replaceChildren(...before);
        if (!ok || next === ext || next === e.name) return;
        try {
          const rec = await host.move(e.path, inDir(next));
          if (current === e.path) { setCurrent(rec.path); onRename?.(splitName(next)[0]); }
        } catch (err) { toast(err.message, 'error'); }
        refresh();
      };
      input.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); else if (ev.key === 'Escape') finish(false); };
      input.onblur = () => finish(true);
      input.onclick = (ev) => ev.stopPropagation();
    }

    async function duplicate(paths) {
      await task('Could not duplicate', async (progress) => {
        const taken = names();
        for (const [i, path] of paths.entries()) {
          if (entries.find((e) => e.path === path)?.type === 'folder') continue;
          progress(i / paths.length);
          const name = freeName(nameOf(path), taken);
          taken.add(name.toLowerCase());
          const file = await host.readFile(path);
          await host.write(inDir(name), file, { mime: file.type || undefined, overwrite: false });
        }
      }).catch(() => {});
      refresh();
    }

    async function filesIn(paths) {
      const out = [];
      const add = async (path, prefix) => {
        const rec = entries.find((e) => e.path === path);
        if (rec?.type === 'folder' || prefix !== '') {
          const kids = await host.list(path).catch(() => null);
          if (kids) { for (const kid of kids) await addEntry(kid, `${prefix}${nameOf(path)}/`); return; }
        }
        out.push({ name: prefix + nameOf(path), blob: await host.readFile(path) });
      };
      const addEntry = async (kid, prefix) => {
        if (kid.type === 'folder') for (const sub of await host.list(kid.path)) await addEntry(sub, `${prefix}${kid.name}/`);
        else out.push({ name: prefix + kid.name, blob: await host.readFile(kid.path) });
      };
      for (const path of paths) await add(path, '');
      return out;
    }
    async function cleanCopies(paths) {
      await task('Could not remove the details', async (progress) => {
        const { clean, cleanName } = window.Studio.fileInfo, skipped = [];
        let done = 0;
        for (const path of paths) {
          progress(done / paths.length);
          if (entries.find((e) => e.path === path)?.type === 'folder') { skipped.push(nameOf(path)); continue; }
          try {
            const blob = await clean(await host.readFile(path)), name = freeName(cleanName(nameOf(path)), names());
            await host.write(inDir(name), blob, { mime: blob.type || undefined });
            done++;
            await refresh();
          } catch { skipped.push(nameOf(path)); }
        }
        picked.clear();
        draw();
        toast(`${done} clean cop${done === 1 ? 'y' : 'ies'} saved${skipped.length ? `. Left out: ${skipped.join(', ')}` : ''}`, skipped.length ? 'error' : undefined);
      });
    }
    async function downloadAll(paths) {
      await task('Could not download', async () => {
        const files = await filesIn(paths);
        if (files.length === 1) download(files[0].blob, files[0].name);
        else download(await zip(files), 'files.zip');
      }).catch(() => {});
    }

    async function newFolder() {
      const name = freeName('New folder', names());
      try {
        await host.mkdir(inDir(name));
        await refresh();
        const entry = entries.find((e) => e.name === name);
        const el = [...listEl.children].find((item) => item.querySelector('b')?.textContent === name);
        if (el && entry) rename(entry, el.children[1]);
      } catch (err) { toast(err.message, 'error'); }
    }

    // A small dialog listing the folders, instead of dragging in a narrow pane.
    async function moveTo(paths) {
      const folders = [''];
      const walk = async (path, depth) => {
        if (depth > 6) return;
        for (const e of await host.list(path).catch(() => [])) {
          if (e.type !== 'folder' || paths.includes(e.path)) continue;
          const rel = path ? `${path}/${e.name}` : e.name;
          folders.push(rel);
          await walk(rel, depth + 1);
        }
      };
      await walk('', 0);
      const dialog = h('dialog', { class: 'lib-move' }, h('h3', {}, 'Move to'));
      for (const folder of folders) {
        dialog.append(h('button', { class: 'btn ghost block', disabled: folder === dir, onclick: async () => {
          dialog.close();
          const taken = new Set((await host.list(folder).catch(() => [])).map((e) => e.name.toLowerCase()));
          for (const path of paths) {
            const name = freeName(nameOf(path), taken);
            taken.add(name.toLowerCase());
            try {
              const rec = await host.move(path, folder ? `${folder}/${name}` : name);
              if (path === current) setCurrent(rec.path);
            } catch (err) { toast(err.message, 'error'); }
          }
          picked.clear();
          refresh();
        } }, icon('folder'), folder || 'All files'));
      }
      dialog.append(h('button', { class: 'btn block', onclick: () => dialog.close() }, 'Cancel'));
      dialog.onclose = () => dialog.remove();
      document.body.append(dialog);
      dialog.showModal();
    }

    async function remove(paths) {
      const ids = [];
      const closing = paths.includes(current);
      for (const path of paths) {
        try { ids.push((await host.remove(path)).id); } catch (err) { toast(err.message, 'error'); }
      }
      picked.clear();
      if (closing) { setCurrent(null); Studio.unsaved(false); close?.(); }
      await refresh();
      if (!ids.length) return;
      toast(ids.length === 1 ? 'Moved to Trash' : `${ids.length} items moved to Trash`, null, { label: 'Undo', run: async () => {
        for (const id of ids) await host.restore(id).catch((err) => toast(err.message, 'error'));
        refresh();
      } });
    }

    async function importFiles() {
      const files = await pick({ accept: accept.map((ext) => `.${ext}`).join(','), multiple: true });
      if (files.length) await add(files);
    }
    async function add(files) {
      await task('Could not import', async (progress) => {
        const taken = names();
        for (const [i, file] of files.entries()) {
          progress(i / files.length);
          const name = freeName(file.name, taken);
          taken.add(name.toLowerCase());
          await host.write(inDir(name), file, { mime: file.type || undefined, overwrite: false });
        }
      }).catch(() => {});
      refresh();
    }

    function setCurrent(path) {
      current = path;
      const del = $('#doc-delete');
      if (del) del.hidden = !path;
      for (const el of listEl.children) el.setAttribute('aria-current', String(Boolean(path) && el.querySelector('b')?.title === nameOf(path)));
    }

    /** Write a result into the open folder. The open document is replaced; other files never are. */
    async function save(blob, name, { isDoc = true } = {}) {
      const target = entries.find((e) => e.name.toLowerCase() === name.toLowerCase());
      const mine = isDoc && target && target.path === current;
      const rec = await host.write(inDir(mine ? target.name : freeName(name, names())), blob, { mime: blob.type || undefined, overwrite: Boolean(mine) });
      if (isDoc) setCurrent(rec.path);
      await refresh();
      return rec.path;
    }

    function toggle(on = pane.hidden) {
      pane.hidden = scrim.hidden = !on;
      work.classList.toggle('has-lib', on);
      button?.setAttribute('aria-pressed', String(on));
      if (on) refresh();
    }
    const button = $('#lib-toggle');
    if (button) { button.hidden = false; button.onclick = () => toggle(); }
    const del = $('#doc-delete');
    if (del) del.onclick = () => current && remove([current]);

    work.prepend(pane, scrim);
    addEventListener('message', (e) => { if (e.source === parent && e.data?.phy === 'fs.changed') refresh(); });
    addEventListener('message', (e) => {
      if (e.source !== parent || e.data?.phy !== 'disk-state') return;
      disk = { state: e.data.state, name: e.data.name };
      if (e.data.error) toast(e.data.error, 'error');
      refresh();
    });
    toggle(innerWidth > 900);
    // Beside another file there is no room for the list: it would cover the work.
    matchMedia('(max-width: 900px)').addEventListener('change', (e) => toggle(!e.matches));
    refresh();

    return (window.Studio.library = {
      save, refresh, toggle, add,
      open: openEntry,
      setCurrent,
      current: () => current,
      list: async () => { await refresh(); return shown().map(({ path, name, type, size, updatedAt }) => ({ path, name, type, size, updatedAt })); },
      root: () => root,
    });
  }

  Object.assign(window.Studio, { useLibrary, freeName, zip });
})();
