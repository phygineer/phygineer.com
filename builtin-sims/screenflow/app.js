// ScreenFlow: capture screenshots, annotate them, save the frames.
(() => {
  'use strict';
  const { $, $$, h, toast, pick, onDrop, host } = Studio;
  const frames = [];
  let cap = null, hasLive = false, selected = -1, tool = 'pen', drawing = null, autoTimer = null, nextIn = 0;
  const live = document.createElement('canvas');

  const preview = $('#preview'), edit = $('#edit'), grab = $('#grab');

  function stamp() {
    return new Date().toTimeString().slice(0, 8).replaceAll(':', '-');
  }

  function showLive() {
    $('#empty').hidden = Boolean(cap) || frames.length > 0;
    preview.hidden = !cap || selected >= 0;
    $('#editor').hidden = selected < 0;
    $('#capture').disabled = !cap;
    $('#stop').hidden = !cap;
    $('#save').disabled = !frames.length;
    $('#status').textContent = cap ? ( $('#auto').checked ? `Capturing in ${nextIn}s` : 'Screen shared. Press Capture or Space.') : (frames.length ? `${frames.length} frame${frames.length === 1 ? '' : 's'}` : 'No screen shared yet.');
  }

  function renderFrames() {
    $('#frames').replaceChildren(...frames.map((frame, i) => {
      const row = h('div', { class: 'frame', 'aria-current': i === selected ? 'true' : 'false' });
      row.append(h('img', { src: frame.url, alt: '' }), h('div', {}, h('b', { text: `Frame ${i + 1}` }), h('small', { text: frame.marks.length ? `${frame.marks.length} mark${frame.marks.length === 1 ? '' : 's'}` : 'No marks' })));
      row.append(h('button', { class: 'btn sm ghost danger', type: 'button', text: 'Delete', onclick: (e) => { e.stopPropagation(); URL.revokeObjectURL(frame.url); frames.splice(i, 1); if (selected === i) selected = -1; else if (selected > i) selected--; renderFrames(); showLive(); if (selected >= 0) drawEditor(); } }));
      row.addEventListener('click', () => { selected = i; renderFrames(); showLive(); drawEditor(); });
      return row;
    }));
  }

  function addFrame(canvas) {
    canvas.toBlob((blob) => {
      if (!blob) return;
      frames.push({ blob, url: URL.createObjectURL(blob), marks: [], w: canvas.width, h: canvas.height });
      selected = frames.length - 1;
      renderFrames();
      showLive();
      drawEditor();
    }, 'image/png');
  }

  function captureNow() {
    if (!hasLive) return toast('No screen frame yet', 'error');
    grab.width = live.width;
    grab.height = live.height;
    grab.getContext('2d').drawImage(live, 0, 0);
    addFrame(grab);
  }

  async function start() {
    try {
      cap = await host.capture('screen', {
        onframe(frame) {
          live.width = frame.width;
          live.height = frame.height;
          live.getContext('2d').drawImage(frame, 0, 0);
          hasLive = true;
          if (selected < 0) {
            preview.width = frame.width;
            preview.height = frame.height;
            preview.getContext('2d').drawImage(live, 0, 0);
          }
        },
        onend() { cap = null; hasLive = false; stopAuto(); showLive(); },
      });
      showLive();
      startAuto();
    } catch (err) {
      toast(/cancel|abort|denied|not allowed|permission/i.test(`${err.code} ${err.message}`) ? 'Screen sharing was not allowed' : `Could not share the screen: ${err.message}`, 'error');
    }
  }

  function startAuto() {
    stopAuto();
    if (!$('#auto').checked || !cap) return;
    nextIn = +$('#interval').value;
    autoTimer = setInterval(() => {
      nextIn--;
      if (nextIn <= 0) { captureNow(); nextIn = +$('#interval').value; }
      showLive();
    }, 1000);
  }
  function stopAuto() { clearInterval(autoTimer); autoTimer = null; }

  function current() { return frames[selected]; }

  function drawMarks(ctx, frame, scale = 1) {
    for (const mark of frame.marks) {
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle = mark.color;
      ctx.lineWidth = mark.size * scale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (mark.type === 'pen') {
        ctx.beginPath();
        mark.points.forEach((p, i) => i ? ctx.lineTo(p.x * scale, p.y * scale) : ctx.moveTo(p.x * scale, p.y * scale));
        ctx.stroke();
      } else if (mark.type === 'rect') {
        ctx.strokeRect(mark.x * scale, mark.y * scale, mark.w * scale, mark.h * scale);
      } else if (mark.type === 'arrow') {
        const x1 = mark.x1 * scale, y1 = mark.y1 * scale, x2 = mark.x2 * scale, y2 = mark.y2 * scale;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        const a = Math.atan2(y2 - y1, x2 - x1), s = 10 * scale + mark.size;
        ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - s * Math.cos(a - 0.4), y2 - s * Math.sin(a - 0.4)); ctx.lineTo(x2 - s * Math.cos(a + 0.4), y2 - s * Math.sin(a + 0.4)); ctx.closePath(); ctx.fill();
      } else if (mark.type === 'text') {
        ctx.font = `${Math.max(14, mark.size * 4) * scale}px Inter, sans-serif`;
        ctx.fillText(mark.text, mark.x * scale, mark.y * scale);
      }
      ctx.restore();
    }
  }

  function drawEditor() {
    const frame = current();
    if (!frame) return;
    const img = new Image();
    img.onload = () => {
      edit.width = frame.w;
      edit.height = frame.h;
      const ctx = edit.getContext('2d');
      ctx.drawImage(img, 0, 0);
      drawMarks(ctx, frame);
    };
    img.src = frame.url;
  }

  function point(e) {
    const box = edit.getBoundingClientRect();
    return { x: (e.clientX - box.left) * (edit.width / box.width), y: (e.clientY - box.top) * (edit.height / box.height) };
  }

  edit.addEventListener('pointerdown', (e) => {
    const frame = current();
    if (!frame) return;
    const p = point(e);
    const color = $('#color').value, size = +$('#size').value;
    if (tool === 'text') {
      const text = prompt('Text');
      if (text) { frame.marks.push({ type: 'text', x: p.x, y: p.y, text, color, size }); drawEditor(); renderFrames(); }
      return;
    }
    drawing = tool === 'pen' ? { type: 'pen', points: [p], color, size }
      : tool === 'rect' ? { type: 'rect', x: p.x, y: p.y, w: 0, h: 0, color, size, ox: p.x, oy: p.y }
        : { type: 'arrow', x1: p.x, y1: p.y, x2: p.x, y2: p.y, color, size };
    edit.setPointerCapture(e.pointerId);
  });
  edit.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = point(e);
    if (drawing.type === 'pen') drawing.points.push(p);
    else if (drawing.type === 'rect') { drawing.x = Math.min(drawing.ox, p.x); drawing.y = Math.min(drawing.oy, p.y); drawing.w = Math.abs(p.x - drawing.ox); drawing.h = Math.abs(p.y - drawing.oy); }
    else { drawing.x2 = p.x; drawing.y2 = p.y; }
    const frame = current();
    drawEditor();
    const ctx = edit.getContext('2d');
    drawMarks(ctx, { marks: [drawing] });
  });
  edit.addEventListener('pointerup', () => {
    const frame = current();
    if (drawing && frame) { frame.marks.push(drawing); drawing = null; drawEditor(); renderFrames(); }
  });

  async function flatten(frame) {
    const img = await createImageBitmap(frame.blob);
    const canvas = document.createElement('canvas');
    canvas.width = frame.w; canvas.height = frame.h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    drawMarks(ctx, frame);
    img.close();
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  }

  async function saveAll() {
    if (!frames.length) return;
    await Studio.task('Could not save', async () => {
      for (let i = 0; i < frames.length; i++) {
        const blob = await flatten(frames[i]);
        await Studio.output(blob, `screenshot-${stamp()}-${i + 1}.png`, { document: false });
      }
    });
  }

  async function openFiles(files) {
    for (const file of files) {
      const bmp = await createImageBitmap(file);
      grab.width = bmp.width; grab.height = bmp.height;
      grab.getContext('2d').drawImage(bmp, 0, 0);
      bmp.close();
      addFrame(grab);
    }
  }

  $('#start').onclick = $('#start-empty').onclick = start;
  $('#stop').onclick = () => cap?.stop();
  $('#capture').onclick = captureNow;
  $('#save').onclick = saveAll;
  $('#open').onclick = async () => openFiles(await pick({ accept: 'image/*', multiple: true }));
  $('#undo').onclick = () => { const frame = current(); if (frame?.marks.length) { frame.marks.pop(); drawEditor(); renderFrames(); } };
  $('#auto').onchange = startAuto;
  $('#interval').oninput = () => { $('#interval-out').textContent = `${$('#interval').value}s`; startAuto(); };
  $('#size').oninput = () => { $('#size-out').textContent = $('#size').value; };
  $('#tools').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    tool = btn.dataset.tool;
    for (const b of $$('#tools button')) b.setAttribute('aria-pressed', String(b === btn));
  });
  addEventListener('keydown', (e) => { if (e.code === 'Space' && cap && e.target === document.body) { e.preventDefault(); captureNow(); } });
  onDrop(openFiles, { accept: 'image/*', label: 'Drop pictures to annotate' });
  host.onOpen((file) => { if (/^image\//.test(file.type)) openFiles([file]); });
  showLive();
})();
