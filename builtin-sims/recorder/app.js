// Recorder: audio, camera and screen, using the desktop capture bridge.
(() => {
  'use strict';
  const { $, $$, h, toast, fmtTime, fmtBytes, host } = Studio;
  const MB = Mediabunny;
  let mode = 'audio', rec = null, paused = false, t0 = 0, elapsed = 0, timer = null;
  const takes = [];

  function setMode(next) {
    if (rec) return;
    mode = next;
    for (const btn of $$('#mode button')) btn.setAttribute('aria-pressed', String(btn.dataset.v === mode));
    $('#mic-wrap').hidden = mode === 'audio';
    $('#mic').checked = mode !== 'audio' ? $('#mic').checked : true;
  }

  function tick() {
    const now = paused ? elapsed : elapsed + (performance.now() - t0) / 1000;
    $('#timer').textContent = fmtTime(now);
  }

  function showIdle() {
    $('#empty').hidden = takes.length > 0 || Boolean(rec);
    $('#view').hidden = mode === 'audio' || !rec;
    $('#meter').hidden = mode !== 'audio' || !rec;
    $('#timer').hidden = !rec;
    $('#record').hidden = Boolean(rec);
    $('#pause').hidden = !rec;
    $('#stop').hidden = !rec;
    $('#pause').textContent = paused ? 'Resume' : 'Pause';
  }

  function renderTakes() {
    $('#takes').replaceChildren(...takes.map((take, i) => {
      const box = h('div', { class: 'take' });
      const meta = h('div', {}, h('b', { text: take.name }), h('small', { text: `${fmtTime(take.duration)} · ${fmtBytes(take.blob.size)}` }));
      const media = take.blob.type.startsWith('audio/') ? h('audio', { controls: true, src: take.url }) : h('video', { controls: true, src: take.url });
      meta.append(media);
      const acts = h('div', { class: 'group' });
      acts.append(h('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: () => Studio.output(take.blob, take.name, { document: false }) }));
      acts.append(h('button', { class: 'btn ghost danger', type: 'button', text: 'Delete', onclick: () => { URL.revokeObjectURL(take.url); takes.splice(i, 1); renderTakes(); showIdle(); } }));
      box.append(meta, acts);
      return box;
    }));
  }

  function addTake(blob, duration) {
    const ext = blob.type.includes('wav') ? 'wav' : blob.type.includes('mp4') ? 'mp4' : 'webm';
    const name = `${mode === 'audio' ? 'Audio' : mode === 'camera' ? 'Camera' : 'Screen'} ${new Date().toTimeString().slice(0, 8).replaceAll(':', '-')}.${ext}`;
    takes.unshift({ name, blob, url: URL.createObjectURL(blob), duration });
    renderTakes();
    showIdle();
  }

  async function recordAudio() {
    const blocks = [];
    let rate = 48000, peak = 0;
    rec = await host.capture('mic', {
      onsound(ch) {
        if (paused) return;
        blocks.push(ch);
        peak = Math.max(...ch[0].map(Math.abs), peak * 0.9);
        $('#meter i').style.width = `${Math.min(100, peak * 140)}%`;
      },
      onend: () => finishAudio(blocks, rate),
    });
    rate = rec.rate || rate;
  }

  function finishAudio(blocks, rate) {
    rec = null; stopClock();
    if (!blocks.length) { showIdle(); return toast('Nothing was recorded', 'error'); }
    const n = blocks.reduce((a, b) => a + b[0].length, 0);
    const channels = blocks[0].map((_, c) => { const d = new Float32Array(n); let at = 0; for (const b of blocks) { d.set(b[c] || b[0], at); at += b[c]?.length || b[0].length; } return d; });
    addTake(Sound.wav(channels, rate), n / rate);
  }

  async function recordVideo(kind) {
    const canvas = $('#view');
    const g = canvas.getContext('2d', { alpha: false });
    let out = null, vs = null, as = null, last = -1, rate = 48000, queue = Promise.resolve(), failed = null, started = 0;
    rec = await host.capture(kind, {
      withMic: $('#mic').checked,
      async onframe(frame) {
        if (!rec || failed || paused) return;
        if (!out) {
          const k = Math.min(1, 1920 / Math.max(frame.width, frame.height));
          canvas.width = Math.round((frame.width * k) / 2) * 2;
          canvas.height = Math.round((frame.height * k) / 2) * 2;
          out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
          vs = new MB.CanvasSource(canvas, { codec: await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9'], { width: canvas.width, height: canvas.height }), bitrate: MB.QUALITY_HIGH });
          if ($('#mic').checked) {
            const audio = await MB.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 1, sampleRate: rate });
            if (audio) { as = new MB.AudioBufferSource({ codec: audio, bitrate: 128000 }); out.addAudioTrack(as); }
          }
          out.addVideoTrack(vs);
          await out.start();
          started = performance.now();
        }
        const t = (paused ? elapsed : elapsed + (performance.now() - t0) / 1000);
        if (t - last < 0.015) return;
        last = t;
        g.drawImage(frame, 0, 0, canvas.width, canvas.height);
        await vs.add(t);
      },
      onsound(ch) {
        if (!as || paused || failed) return;
        const buf = new AudioBuffer({ length: ch[0].length, numberOfChannels: 1, sampleRate: rate });
        buf.copyToChannel(ch[0], 0);
        queue = queue.then(() => as.add(buf)).catch((err) => { failed = err; });
      },
      onend: () => finishVideo(out, queue, failed, last),
    });
    rate = rec.rate || rate;
  }

  async function finishVideo(out, queue, failed, last) {
    rec = null; stopClock();
    try {
      await queue;
      if (failed) throw failed;
      if (!out || last <= 0) throw new Error('Nothing was recorded');
      await out.finalize();
      addTake(new Blob([out.target.buffer], { type: 'video/mp4' }), last);
    } catch (err) {
      showIdle();
      toast(`Could not use the recording: ${err.message}`, 'error');
    }
  }

  function startClock() {
    elapsed = 0; paused = false; t0 = performance.now();
    timer = setInterval(tick, 200);
    tick();
  }
  function stopClock() { clearInterval(timer); timer = null; $('#timer').hidden = true; }

  $('#mode').addEventListener('click', (e) => { const v = e.target.closest('button')?.dataset.v; if (v) setMode(v); });
  $('#record').onclick = async () => {
    try {
      startClock();
      showIdle();
      if (mode === 'audio') await recordAudio();
      else await recordVideo(mode);
      showIdle();
    } catch (err) {
      rec = null; stopClock(); showIdle();
      toast(/cancel|abort|denied|not allowed|permission/i.test(`${err.code} ${err.message}`) ? 'Recording was not allowed' : `Could not record: ${err.message}`, 'error');
    }
  };
  $('#pause').onclick = () => {
    if (!rec) return;
    if (paused) { paused = false; t0 = performance.now(); }
    else { elapsed += (performance.now() - t0) / 1000; paused = true; }
    showIdle();
  };
  $('#stop').onclick = () => rec?.stop();
  setMode('audio');
  showIdle();
})();
