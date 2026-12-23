/* The studio around a character: camera, lights, blinking, talking and pictures. */
(function () {
  'use strict';
  const { PALETTE, EXPRESSIONS, GAZE, UNITS, clamp } = Face;
  const CAMERAS = { portrait: [0, 0.06, 8.9, -0.12], bust: [0.18, 0.02, 11.5, -1.0], three_quarter_left: [0.62, 0.08, 8.9, -0.12], three_quarter_right: [-0.62, 0.08, 8.9, -0.12], profile_left: [Math.PI / 2, 0.02, 8.9, -0.12], profile_right: [-Math.PI / 2, 0.02, 8.9, -0.12], closeup: [0, 0.02, 5.4, 0], low_angle: [0.2, -0.38, 8.9, -0.1], high_angle: [0.25, 0.62, 8.9, -0.1], back: [Math.PI, 0.1, 8.9, -0.12] };
  // key, fill and rim: colour, strength, position; and how bright the surroundings are.
  const LIGHTS = {
    studio: [['#fff', 1.75, 3, 4, 5], ['#dfeaff', 0.35, -4, 1, 3], ['#fff', 0.9, -2, 3, -5], 0.36], soft: [['#fff', 0.95, 1, 4, 5], ['#fff', 0.6, -3, 2, 4], ['#fff', 0.4, 0, 3, -5], 0.5], dramatic: [['#fff3e0', 3.6, 5, 3, 1.5], ['#5a78b8', 0.25, -4, 0, 3], ['#9cc0ff', 1.6, -3, 3, -4], 0.16], rim: [['#fff', 0.7, 1, 2, 5], ['#ff7ad0', 3.2, -5, 2, -3], ['#54c8ff', 3.4, 5, 2, -3], 0.3],
    golden_hour: [['#ffb066', 2.5, 5, 2, 3.5], ['#ff8f9a', 0.6, -4, 1, 3], ['#ffd28a', 2, -3, 2, -4], 0.3], cool: [['#cfe4ff', 1.8, -3, 4, 5], ['#7aa0ff', 0.7, 4, 1, 3], ['#aee6ff', 1.2, 3, 3, -5], 0.32], noir: [['#fff', 3.2, 5, 5, 2], ['#fff', 0.08, -4, 0, 3], ['#fff', 1.2, -4, 3, -4], 0.08],
  };
  const VISEME = (c) => (/[aáà]/.test(c) ? [0.85, 0] : /[eiy]/.test(c) ? [0.42, 0] : /[ouw]/.test(c) ? [0.5, 0.85] : /[mbp]/.test(c) ? [0, 0] : /[fv]/.test(c) ? [0.12, 0] : /[a-z]/.test(c) ? [0.26, 0] : /[.,!?;:]/.test(c) ? [0, 0] : [0.06, 0]);

  class Stage {
    constructor(canvas) {
      this.canvas = canvas; const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.setClearColor(0, 0);
      this.scene = new THREE.Scene(); const pm = new THREE.PMREMGenerator(r); this.scene.environment = pm.fromScene(new THREE.RoomEnvironment(), 0.04).texture; pm.dispose();
      this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 60); this.controls = new THREE.OrbitControls(this.camera, canvas); Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.1, minDistance: 3.4, maxDistance: 18, screenSpacePanning: true, keyPanSpeed: 14 });
      this.lights = [0, 1, 2].map(() => { const l = new THREE.DirectionalLight(); this.scene.add(l, l.target); return l; }); const k = this.lights[0]; k.castShadow = true; k.shadow.mapSize.set(1024, 1024); Object.assign(k.shadow.camera, { left: -3.4, right: 3.4, top: 2.8, bottom: -4.2, near: 0.5, far: 20 }); k.shadow.bias = -0.0008; k.shadow.normalBias = 0.03; k.shadow.radius = 5;
      this.character = new Character(); this.scene.add(this.character.root);
      this.units = Object.fromEntries(UNITS.map((u) => [u, 0])); this.gaze = [0, 0]; this.custom = null; this.idle = true; this.talk = null; this.time = 0; this.nextBlink = 2; this.blink = 0; this.dart = [0, 0]; this.nextDart = 1.5; this.dirty = true; this.move = null; this.seen = ''; this.controls.addEventListener('change', () => { this.dirty = true; });
    }
    set(p) { const old = this.p; this.p = { ...p }; this.character.set(p); if (!old || old.lighting !== p.lighting) this.light(p.lighting); if (!old || old.camera !== p.camera) this.view(p.camera, Boolean(old)); if (old && old.expression !== p.expression) this.custom = null; this.seen = ''; this.dirty = true; }
    light(name) { const L = LIGHTS[name]; this.lights.forEach((l, i) => { const [c, s, x, y, z] = L[i]; l.color.set(c); l.intensity = s; l.position.set(x * 1.4, y * 1.4, z * 1.4); }); this.scene.environmentIntensity = L[3]; }
    spot(name) { const [yaw, pitch, dist, y] = CAMERAS[name], d = dist * Math.max(1, 0.86 / Math.max(0.3, this.camera.aspect)); return { p: new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch) * d, y + Math.sin(pitch) * d, Math.cos(yaw) * Math.cos(pitch) * d), t: new THREE.Vector3(0, y, 0) }; }
    view(name, animate = true) { const v = this.spot(name); this.go(v.p, v.t, animate); }
    go(p, t, animate = true) { if (animate) this.move = { p, t, p0: this.camera.position.clone(), t0: this.controls.target.clone(), k: 0 }; else { this.move = null; this.camera.position.copy(p); this.controls.target.copy(t); this.controls.update(); } this.dirty = true; }
    orbit(yaw, pitch, dist) { const t = this.controls.target.clone(), d = clamp(dist ?? this.camera.position.distanceTo(t), 3.4, 18), q = clamp(pitch, -1.2, 1.2); this.go(new THREE.Vector3(Math.sin(yaw) * Math.cos(q) * d, Math.sin(q) * d, Math.cos(yaw) * Math.cos(q) * d).add(t), t); }
    pan(x, y) { this.camera.updateMatrixWorld(); const r = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0), u = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1), d = r.multiplyScalar(-clamp(x, -3, 3) * 2.4).add(u.multiplyScalar(-clamp(y, -3, 3) * 2.4)); this.go(this.camera.position.clone().add(d), this.controls.target.clone().add(d)); }
    resize(w, h) { this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1)); this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.dirty = true; }
    /** Moves the mouth along with the text and returns how long it takes. Nothing is heard. */
    speak(text) { const seq = [...text.toLowerCase().slice(0, 2000)].map((c) => [...VISEME(c), /[.!?]/.test(c) ? 0.34 : /[,;:]/.test(c) ? 0.2 : c === ' ' ? 0.07 : 0.072]); this.talk = { seq, i: 0, t: 0 }; return Math.round(seq.reduce((a, x) => a + x[2], 0) * 1000); }
    target() { const p = this.p, base = this.custom || EXPRESSIONS[p.expression], k = this.custom ? 1 : p.expression_intensity, u = Object.fromEntries(UNITS.map((n) => [n, (base[n] || 0) * k])), g = GAZE[p.expression] || [0, 0]; return { u, g: [clamp(p.gaze_x + g[0] * k * !this.custom, -1, 1), clamp(p.gaze_y + g[1] * k * !this.custom, -1, 1)] }; }
    step(dt, settle) {
      this.time += dt; const { u, g } = this.target(), ease = settle ? 1 : 1 - Math.exp(-dt * 13);
      for (const n of UNITS) { this.units[n] += (u[n] - this.units[n]) * ease; if (Math.abs(u[n] - this.units[n]) < 0.002) this.units[n] = u[n]; } for (const i of [0, 1]) { this.gaze[i] += (g[i] - this.gaze[i]) * ease; if (Math.abs(g[i] - this.gaze[i]) < 0.002) this.gaze[i] = g[i]; }
      const f = { ...this.units }, look = [...this.gaze];
      if (!settle && this.idle) { if ((this.nextBlink -= dt) < 0) { this.blink = 0.16; this.nextBlink = 1.8 + Math.random() * 3.6; } if (this.blink > 0) { this.blink -= dt; const b = Math.sin(clamp(this.blink / 0.16) * Math.PI); f.blink_left = Math.max(f.blink_left, b); f.blink_right = Math.max(f.blink_right, b); } if ((this.nextDart -= dt) < 0) { this.dart = Math.random() < 0.5 ? [0, 0] : [(Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.2]; this.nextDart = 0.8 + Math.random() * 2.4; } look[0] += this.dart[0]; look[1] += this.dart[1]; }
      let nod = 0;
      if (this.talk && !settle) { const t = this.talk; t.t += dt; while (t.i < t.seq.length && t.t > t.seq[t.i][2]) { t.t -= t.seq[t.i][2]; t.i++; } if (t.i >= t.seq.length) this.talk = null; else { const a = t.seq[t.i], b = t.seq[t.i + 1] || [0, 0], k = t.t / a[2]; f.mouth_open = Math.max(f.mouth_open * 0.5, a[0] + (b[0] - a[0]) * k); f.mouth_round = Math.max(f.mouth_round * 0.4, a[1] + (b[1] - a[1]) * k); nod = Math.sin(this.time * 5) * 0.025; } }
      const root = this.character.root, br = this.idle && !settle ? Math.sin(this.time * 1.6) * 0.012 : 0; for (const k of ['head', 'hair', 'extras']) { this.character.parts[k].position.y = br; this.character.parts[k].rotation.x = nod; this.character.parts[k].rotation.z = settle ? 0 : nod * 0.6; } void root;
      const sig = UNITS.map((n) => Math.round(f[n] * 200)).join() + look.map((x) => Math.round(x * 120)).join() + (f.wobble > 0.05 && !settle ? this.time : ''); if (sig !== this.seen) { this.seen = sig; this.character.face(f, look, this.time); this.dirty = true; } if (br || nod) this.dirty = true;
      if (this.move) { const m = this.move; m.k = Math.min(1, m.k + (settle ? 1 : dt * 2.6)); const e = 1 - (1 - m.k) ** 3; this.controls.target.lerpVectors(m.t0, m.t, e); const a = new THREE.Spherical().setFromVector3(m.p0.clone().sub(m.t0)), b = new THREE.Spherical().setFromVector3(m.p.clone().sub(m.t)); let d = b.theta - a.theta; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; this.camera.position.setFromSpherical(new THREE.Spherical(a.radius + (b.radius - a.radius) * e, a.phi + (b.phi - a.phi) * e, a.theta + d * e)).add(this.controls.target); if (m.k >= 1) this.move = null; this.dirty = true; }
    }
    tick(dt) { this.step(dt); this.controls.update(); if (!this.dirty) return; this.dirty = false; this.renderer.render(this.scene, this.camera); }
    /** A picture as a canvas. Another character may be drawn in place of the one on stage. */
    picture({ width = 768, height = 768, camera, transparent = false, character, params = this.p, view, mark = true, pixelRatio = 1 } = {}) {
      const r = this.renderer, w = Math.round(clamp(width, 32, 4096)), h = Math.round(clamp(height, 32, 4096)), size = r.getSize(new THREE.Vector2()), ratio = r.getPixelRatio(), cam = this.camera.clone(), own = this.character;
      if (character) { this.scene.remove(own.root); this.scene.add(character.root); this.light('soft'); } else this.step(0, true);
      cam.aspect = w / h; if (view) { cam.position.set(...view.p); cam.lookAt(...view.t); } else if (camera && CAMERAS[camera]) { const old = this.camera.aspect; this.camera.aspect = w / h; const v = this.spot(camera); this.camera.aspect = old; cam.position.copy(v.p); cam.lookAt(v.t); } cam.updateProjectionMatrix();
      r.setPixelRatio(pixelRatio); r.setSize(w, h, false); r.render(this.scene, cam);
      const out = document.createElement('canvas'); out.width = w; out.height = h; const g = out.getContext('2d'); if (!transparent) { const [a, b] = PALETTE.background[params.background], q = g.createRadialGradient(w / 2, h * 0.36, 0, w / 2, h * 0.36, Math.max(w, h) * 0.8); q.addColorStop(0, a); q.addColorStop(1, b); g.fillStyle = q; g.fillRect(0, 0, w, h); } g.drawImage(r.domElement, 0, 0, w, h);
      if (mark && !character) { g.font = `500 ${Math.round(h * 0.02)}px system-ui, sans-serif`; g.fillStyle = 'rgba(255,255,255,.6)'; g.textAlign = 'right'; g.fillText('Face Designer', w - h * 0.02, h - h * 0.02); }
      if (character) { this.scene.remove(character.root); this.scene.add(own.root); this.light(this.p.lighting); } r.setPixelRatio(ratio); r.setSize(size.x, size.y, false); this.seen = ''; this.dirty = true; return out;
    }
    hit(x, y) { const b = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(((x - b.left) / b.width) * 2 - 1, -((y - b.top) / b.height) * 2 + 1), this.camera); const hit = ray.intersectObject(this.character.root, true)[0]; if (!hit) return null; const tag = hit.object.userData.part; return tag === 'face' ? this.character.partAt(hit.point) : tag; }
  }
  globalThis.Stage = Stage; globalThis.Stage.CAMERAS = CAMERAS;
})();
