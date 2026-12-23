/**
 * Camera, microphone and screen for the built-in apps.
 * Browsers refuse these to sandboxed pages, so the desktop opens them, shows what is in use with a
 * Stop button, and passes pictures or sound to the app that asked.
 */
const KINDS = { camera: 'Camera', mic: 'Microphone', screen: 'Screen' };

export function createCapture({ title, getFrameWindow, media = globalThis.navigator?.mediaDevices, doc = globalThis.document } = {}) {
  let active = null;
  let turn = 0;

  const post = (target, message, transfer = []) => {
    try {
      target.postMessage(message, '*', transfer);
      return true;
    } catch {
      return false;
    }
  };

  function stop() {
    turn += 1; // A start still waiting for permission is dropped too.
    const was = active;
    active = null;
    if (!was) return;
    for (const track of was.stream.getTracks()) track.stop();
    was.sign?.remove();
    was.clean?.();
    post(was.target, { phy: 'capture.end', capture: was.id });
  }

  function sign(kind) {
    const el = doc.createElement('div');
    el.className = 'os-capture-sign';
    el.setAttribute('role', 'status');
    const text = doc.createElement('span');
    text.textContent = `${KINDS[kind]} in use by ${title}`;
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = 'Stop';
    button.addEventListener('click', stop);
    el.append(text, button);
    doc.body.append(el);
    return el;
  }

  /** Resolves to what the app needs to know. Pictures and sound follow as capture.data messages. */
  async function start({ id, kind, facing }) {
    if (!Object.hasOwn(KINDS, kind)) throw Object.assign(new Error('Unknown kind of capture'), { code: 'EINVAL' });
    if (!media) throw Object.assign(new Error('This browser cannot do that'), { code: 'ENOTSUP' });
    stop();
    const mine = turn;
    const target = getFrameWindow();
    const stream = kind === 'screen'
      ? await media.getDisplayMedia({ video: true, audio: false })
      : await media.getUserMedia(kind === 'mic'
        ? { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }
        : { video: { facingMode: facing === 'environment' ? 'environment' : 'user', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    if (mine !== turn || getFrameWindow() !== target) {
      for (const track of stream.getTracks()) track.stop();
      throw Object.assign(new Error('Stopped'), { code: 'ECANCELED' });
    }
    const current = { id, stream, target, sign: null, clean: null, ack: null };
    active = current;
    for (const track of stream.getTracks()) track.addEventListener('ended', () => active === current && stop());
    current.sign = sign(kind);
    try {
      return await (kind === 'mic' ? sound(current) : pictures(current));
    } catch (err) {
      if (active === current) stop();
      throw err;
    }
  }

  async function pictures(current) {
    const video = doc.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = current.stream;
    await video.play();
    current.clean = () => { video.srcObject = null; };
    // One picture at a time: the next is sent once the app has taken the last.
    const send = async () => {
      if (active !== current) return;
      if (!video.videoWidth) { setTimeout(send, 40); return; }
      const frame = await createImageBitmap(video);
      if (active !== current) { frame.close(); return; }
      post(current.target, { phy: 'capture.data', capture: current.id, frame }, [frame]);
    };
    current.ack = () => setTimeout(send, 25);
    setTimeout(send, 0);
    return { width: video.videoWidth, height: video.videoHeight };
  }

  async function sound(current) {
    const ctx = new AudioContext();
    current.clean = () => void ctx.close();
    await ctx.audioWorklet.addModule('/os/capture-worklet.js');
    const node = new AudioWorkletNode(ctx, 'phy-capture', { numberOfOutputs: 0 });
    node.port.onmessage = ({ data }) => {
      if (active === current) post(current.target, { phy: 'capture.data', capture: current.id, samples: data }, data.map((c) => c.buffer));
    };
    ctx.createMediaStreamSource(current.stream).connect(node);
    await ctx.resume();
    return { rate: ctx.sampleRate };
  }

  return {
    start,
    stop,
    ack: (id) => { if (active?.id === id) active.ack?.(); },
    stopById: (id) => { if (active?.id === id) stop(); },
  };
}
