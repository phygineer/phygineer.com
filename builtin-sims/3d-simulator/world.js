/* 3D Simulator: Three.js world, Rapier physics, gizmos, mirrors, characters and first-person controls. */
(function (root) {
  'use strict';
  const T = THREE, { DEFAULTS, SKINS, POSES, PHYSICS_SKIP, STRUCTURAL, sanitize } = root.SimTypes;
  const MOVE = 8, SPRINT = 16, FLY = 12, JUMP = 6, EYE = 1.7, RANGE = 20, G = 18;

  function parseSTL(buffer) {
    const bytes = new Uint8Array(buffer);
    const ascii = bytes.length > 5 && String.fromCharCode(...bytes.slice(0, 5)) === 'solid' && !bytes.slice(0, 80).includes(0);
    const geo = new T.BufferGeometry();
    if (ascii) {
      const text = new TextDecoder().decode(bytes), verts = [];
      for (const m of text.matchAll(/vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/g)) verts.push(+m[1], +m[2], +m[3]);
      if (verts.length < 9) throw new Error('This STL file has no triangles');
      geo.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
    } else {
      if (bytes.length < 84) throw new Error('This STL file is too small');
      const n = new DataView(buffer).getUint32(80, true);
      if (84 + n * 50 > bytes.length) throw new Error('This STL file is incomplete');
      const verts = new Float32Array(n * 9), view = new DataView(buffer);
      for (let i = 0; i < n; i++) {
        const o = 84 + i * 50 + 12;
        for (let k = 0; k < 9; k++) verts[i * 9 + k] = view.getFloat32(o + k * 4, true);
      }
      geo.setAttribute('position', new T.BufferAttribute(verts, 3));
    }
    geo.computeVertexNormals();
    return geo;
  }

  function lift(obj) {
    if (obj.type === 'character') return obj.scale.y * 0.45;
    if (obj.type === 'sphere') return obj.scale.x;
    if (obj.type === 'model') return 0;
    return obj.scale.y / 2;
  }

  function material(obj, selected) {
    const skin = obj.skin && SKINS[obj.skin];
    const opacity = obj.opacity ?? skin?.opacity;
    const mat = new T.MeshStandardMaterial({
      color: obj.color,
      roughness: skin?.roughness ?? 0.55,
      metalness: skin?.metalness ?? 0.08,
      transparent: opacity != null && opacity < 1,
      opacity: opacity ?? 1,
    });
    if (obj.skin === 'neon') { mat.emissive = new T.Color(obj.color); mat.emissiveIntensity = selected ? 3 : 2.2; mat.toneMapped = false; }
    else if (selected) { mat.emissive = new T.Color('#6366f1'); mat.emissiveIntensity = 0.28; }
    return mat;
  }

  function mesh(geo, mat, x, y, z, rx, ry, rz) {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx || 0, ry || 0, rz || 0);
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  function textMesh(text, color, size) {
    const c = document.createElement('canvas'), ctx = c.getContext('2d');
    c.width = 512; c.height = 128;
    ctx.fillStyle = '#fff'; ctx.font = '700 72px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(text || 'Text').slice(0, 28), 256, 64, 490);
    const data = ctx.getImageData(0, 0, 512, 128).data, geos = [], step = 8;
    const sx = (size * 4) / 512, sy = size / 128, depth = Math.max(0.04, size * 0.18);
    for (let y = 0; y < 128; y += step) {
      for (let x = 0; x < 512; x += step) {
        if (data[(y * 512 + x) * 4 + 3] < 80) continue;
        const box = new T.BoxGeometry(sx * step * 0.92, sy * step * 0.92, depth);
        box.translate((x - 256) * sx, (64 - y) * sy, 0);
        geos.push(box);
      }
    }
    const mat = new T.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.08 });
    if (!geos.length) return mesh(new T.BoxGeometry(size * 2, size, depth), mat, 0, 0, 0);
    const merged = T.mergeGeometries ? T.mergeGeometries(geos, false) : geos[0];
    geos.forEach((g) => { if (g !== merged) g.dispose(); });
    const m = new T.Mesh(merged, mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  function character(obj) {
    const face = obj.face || {};
    const g = new T.Group();
    const cloth = material(obj, false);
    const skin = new T.MeshStandardMaterial({ color: face.skinColor || '#e8d5c4', roughness: 0.7 });
    const hair = new T.MeshStandardMaterial({ color: face.hairColor || '#3B2817', roughness: 0.8 });
    const eye = new T.MeshStandardMaterial({ color: face.eyeColor || '#3B82F6', roughness: 0.3 });
    const add = (parent, geo, mat, x, y, z) => { const m = mesh(geo, mat, x, y, z); parent.add(m); return m; };
    const hips = new T.Group(); hips.position.y = 0.9; g.add(hips);
    add(hips, new T.BoxGeometry(0.32, 0.16, 0.2), cloth, 0, 0, 0);
    const spine = new T.Group(); spine.position.y = 0.12; hips.add(spine);
    add(spine, new T.BoxGeometry(0.3, 0.22, 0.18), cloth, 0, 0.12, 0);
    const chest = new T.Group(); chest.position.y = 0.28; spine.add(chest);
    add(chest, new T.BoxGeometry(0.34, 0.28, 0.2), cloth, 0, 0.12, 0);
    const neck = new T.Group(); neck.position.y = 0.3; chest.add(neck);
    const head = new T.Group(); head.position.y = 0.16; neck.add(head);
    const headScale = face.faceShape === 'square' ? [1.08, 0.96, 1] : face.faceShape === 'round' ? [1.05, 1.05, 1.05] : [1, 1.08, 0.96];
    const skull = add(head, new T.SphereGeometry(0.14, 16, 12), skin, 0, 0.08, 0);
    skull.scale.set(...headScale);
    const eyeR = 0.028 * (face.eyeSize || 1);
    add(head, new T.SphereGeometry(eyeR, 10, 8), eye, -0.045, 0.1, 0.11);
    add(head, new T.SphereGeometry(eyeR, 10, 8), eye, 0.045, 0.1, 0.11);
    add(head, new T.SphereGeometry(0.018 * (face.noseSize || 1), 8, 6), skin, 0, 0.06, 0.13);
    const browY = face.eyebrowShape === 'raised' ? 0.145 : 0.132;
    const browH = face.eyebrowShape === 'thick' ? 0.016 : 0.01;
    add(head, new T.BoxGeometry(0.05, browH, 0.012), hair, -0.045, browY, 0.12);
    add(head, new T.BoxGeometry(0.05, browH, 0.012), hair, 0.045, browY, 0.12);
    const mouth = face.expression === 'smile' ? 0.012 : face.expression === 'frown' || face.expression === 'sad' ? -0.01 : face.expression === 'surprised' ? 0.02 : 0.006;
    add(head, new T.BoxGeometry(0.06, Math.abs(mouth) + 0.006, 0.01), new T.MeshStandardMaterial({ color: '#9a4b4b' }), 0, 0.03, 0.12);
    if (face.glasses) {
      add(head, new T.TorusGeometry(0.032, 0.004, 6, 12), new T.MeshStandardMaterial({ color: '#1f2937', metalness: 0.4 }), -0.045, 0.1, 0.12);
      add(head, new T.TorusGeometry(0.032, 0.004, 6, 12), new T.MeshStandardMaterial({ color: '#1f2937', metalness: 0.4 }), 0.045, 0.1, 0.12);
    }
    if (face.beard) add(head, new T.SphereGeometry(0.07, 10, 8), hair, 0, 0.02, 0.08);
    if (face.hairStyle !== 'bald') {
      add(head, new T.SphereGeometry(0.145, 12, 10), hair, 0, 0.14, -0.01);
      if (face.hairStyle === 'long') add(head, new T.BoxGeometry(0.22, 0.22, 0.08), hair, 0, 0.02, -0.1);
      if (face.hairStyle === 'ponytail') add(head, new T.CapsuleGeometry(0.03, 0.16, 4, 8), hair, 0, 0.02, -0.16);
      if (face.hairStyle === 'mohawk') add(head, new T.BoxGeometry(0.04, 0.12, 0.18), hair, 0, 0.2, 0);
    }
    const limb = (parent, x, y, len, mat, r = 0.05) => { const j = new T.Group(); j.position.set(x, y, 0); parent.add(j); add(j, new T.CapsuleGeometry(r, len, 4, 8), mat, 0, -len / 2 - r, 0); return j; };
    const ls = limb(chest, -0.22, 0.2, 0.22, cloth), le = limb(ls, 0, -0.32, 0.2, skin), lw = limb(le, 0, -0.28, 0.08, skin, 0.035);
    const rs = limb(chest, 0.22, 0.2, 0.22, cloth), re = limb(rs, 0, -0.32, 0.2, skin), rw = limb(re, 0, -0.28, 0.08, skin, 0.035);
    const lh = limb(hips, -0.1, -0.06, 0.28, cloth), lk = limb(lh, 0, -0.4, 0.26, cloth), la = limb(lk, 0, -0.34, 0.06, cloth, 0.04);
    const rh = limb(hips, 0.1, -0.06, 0.28, cloth), rk = limb(rh, 0, -0.4, 0.26, cloth), ra = limb(rk, 0, -0.34, 0.06, cloth, 0.04);
    g.userData.joints = { hips, spine, chest, neck, head, leftShoulder: ls, leftElbow: le, leftWrist: lw, rightShoulder: rs, rightElbow: re, rightWrist: rw, leftHip: lh, leftKnee: lk, leftAnkle: la, rightHip: rh, rightKnee: rk, rightAnkle: ra };
    g.scale.setScalar(obj.scale.y);
    return g;
  }

  function applyPose(group, obj, t) {
    const joints = group.userData.joints; if (!joints) return;
    const pose = obj.pose === 'custom' ? { ...(obj.customPose || {}) } : { ...(POSES[obj.pose] || {}) };
    const walking = obj.pose === 'walk' || obj.pose === 'run' || obj.walkActive;
    if (walking) {
      const run = obj.pose === 'run' || (obj.walkSpeed || 3) > 4;
      const a = Math.sin(t * (run ? 10 : 6)) * (run ? 0.7 : 0.45);
      Object.assign(pose, { leftHip: [a, 0, 0], rightHip: [-a, 0, 0], leftKnee: [Math.max(0, -a), 0, 0], rightKnee: [Math.max(0, a), 0, 0], leftShoulder: [-a, 0, 0], rightShoulder: [a, 0, 0] });
    }
    if (obj.pose === 'wave') pose.rightElbow = [0, 0, -0.4 + Math.sin(t * 8) * 0.3];
    for (const [name, joint] of Object.entries(joints)) {
      const r = pose[name] || [0, 0, 0];
      joint.rotation.set(r[0], r[1], r[2]);
    }
  }

  function axisGizmo() {
    const g = new T.Group();
    g.userData.gizmo = true;
    const axes = [['x', 0xef4444, [1, 0, 0]], ['y', 0x22c55e, [0, 1, 0]], ['z', 0x3b82f6, [0, 0, 1]]];
    for (const [name, color, dir] of axes) {
      const mat = new T.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
      const shaft = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, 0.9, 8), mat);
      const head = new T.Mesh(new T.ConeGeometry(0.07, 0.18, 10), mat);
      const arrow = new T.Group();
      arrow.userData = { gizmo: true, axis: name, mode: 'translate' };
      shaft.position.y = 0.45; head.position.y = 0.98;
      shaft.userData = head.userData = arrow.userData;
      arrow.add(shaft, head);
      if (name === 'x') arrow.rotation.z = -Math.PI / 2;
      if (name === 'z') arrow.rotation.x = Math.PI / 2;
      g.add(arrow);
      const ring = new T.Mesh(new T.TorusGeometry(0.72, 0.022, 8, 40), mat.clone());
      ring.userData = { gizmo: true, axis: name, mode: 'rotate' };
      if (name === 'x') ring.rotation.y = Math.PI / 2;
      if (name === 'y') ring.rotation.x = Math.PI / 2;
      g.add(ring);
    }
    g.traverse((n) => { if (n.isMesh) n.renderOrder = 20; });
    return g;
  }

  class World {
    constructor(canvas) {
      this.canvas = canvas;
      this.renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = true;
      this.renderer.outputColorSpace = T.SRGBColorSpace;
      this.scene = new T.Scene();
      this.scene.background = new T.Color('#87b5d9');
      this.scene.fog = new T.Fog('#87b5d9', 40, 120);
      this.camera = new T.PerspectiveCamera(70, 1, 0.08, 250);
      this.hemi = new T.HemisphereLight('#dcebff', '#6b7280', 0.7);
      this.sun = new T.DirectionalLight('#fff4d6', 0.9);
      this.sun.position.set(18, 28, 10); this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(1024, 1024);
      this.scene.add(this.hemi, this.sun);
      this.ground = new T.Mesh(new T.PlaneGeometry(400, 400), new T.MeshStandardMaterial({ color: '#c3cfc4', roughness: 0.95 }));
      this.ground.rotation.x = -Math.PI / 2; this.ground.receiveShadow = true; this.scene.add(this.ground);
      this.grid = new T.GridHelper(100, 50, '#9aa89a', '#b7c4b6'); this.grid.position.y = 0.01; this.scene.add(this.grid);
      this.root = new T.Group(); this.scene.add(this.root);
      this.ghost = new T.Group(); this.scene.add(this.ghost);
      this.beams = new T.Group(); this.scene.add(this.beams);
      this.gizmo = axisGizmo(); this.gizmo.visible = false; this.scene.add(this.gizmo);
      this.ray = new T.Raycaster(); this.ray.far = RANGE;
      this.nodes = new Map(); this.models = new Map(); this.mirrors = [];
      this.objects = []; this.dimensions = { width: 100, depth: 100, height: 20, units: 'm' };
      this.cam = { x: 0, y: EYE, z: 8, yaw: 0, pitch: 0 };
      this.keys = {}; this.tool = 'select'; this.pending = null; this.selected = null;
      this.fly = false; this.snap = true; this.structural = false; this.level = null;
      this.look = false; this.vy = 0; this.onGround = true; this.noclip = false; this.viewOnly = false;
      this.gizmoMode = 'translate'; this.drag = null;
      this.lookSettings = { sensitivity: 1, smoothing: 0.2, invertY: false };
      this.touch = { moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, down: false };
      this.pad = { moveX: 0, moveY: 0, lookX: 0, lookY: 0, jump: false, down: false, sprint: false };
      this.time = 0; this.running = false; this.listeners = new Set();
      this.rapier = null; this.phys = null; this.physBodies = new Map();
      this.cubeRT = new T.WebGLCubeRenderTarget(128);
      this.cubeCam = new T.CubeCamera(0.1, 80, this.cubeRT);
      this.scene.add(this.cubeCam);
      this.bind();
      this.resize();
    }

    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    emit(type, data) { for (const fn of this.listeners) fn(type, data); }

    bind() {
      const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
      addEventListener('keydown', (e) => {
        if (typing(e)) return;
        const k = e.key === ' ' ? ' ' : e.key.toLowerCase();
        this.keys[k] = true;
        if (['w', 'a', 's', 'd', ' ', 'c', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
      });
      addEventListener('keyup', (e) => { this.keys[e.key === ' ' ? ' ' : e.key.toLowerCase()] = false; });
      this.canvas.addEventListener('pointerdown', (e) => {
        this.canvas.setPointerCapture(e.pointerId);
        this.aim(e);
        if (this.beginGizmo(e)) return;
        this.look = true; this.lx = e.clientX; this.ly = e.clientY; this.dragged = false;
      });
      this.canvas.addEventListener('pointermove', (e) => {
        this.aim(e);
        if (this.drag) { this.moveGizmo(e); return; }
        if (!this.look) return;
        const dx = e.clientX - this.lx, dy = e.clientY - this.ly;
        if (Math.hypot(dx, dy) > 3) this.dragged = true;
        if (this.dragged) this.turn(dx, dy);
        this.lx = e.clientX; this.ly = e.clientY;
      });
      this.canvas.addEventListener('pointerup', (e) => {
        if (this.drag) { this.endGizmo(); return; }
        this.look = false; if (!this.dragged) this.click(e);
      });
      this.canvas.addEventListener('pointerleave', () => { this.look = false; });
      this.canvas.addEventListener('wheel', (e) => {
        if (this.viewOnly || this.tool === 'select' || this.tool === 'hammer') return;
        e.preventDefault();
        const next = (this.level ?? 0) + (e.deltaY > 0 ? -3 : 3);
        this.level = Math.max(0, Math.min(this.dimensions.height, next));
        this.emit('level', this.level);
      }, { passive: false });
      addEventListener('resize', () => this.resize());
    }

    turn(dx, dy) {
      const s = 0.005 * (this.lookSettings.sensitivity || 1);
      const y = this.lookSettings.invertY ? -dy : dy;
      this.cam.yaw -= dx * s;
      this.cam.pitch = Math.max(-1.4, Math.min(1.4, this.cam.pitch - y * s));
    }

    resize() {
      const r = this.canvas.getBoundingClientRect();
      const w = Math.max(1, r.width), h = Math.max(1, r.height);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    }

    setLights(ambient, sun) { this.hemi.intensity = ambient; this.sun.intensity = sun; }
    setCamera(cam) { Object.assign(this.cam, cam); }
    setLook(settings) { Object.assign(this.lookSettings, settings); }

    async loadPhysics() {
      if (this.rapier) return this.rapier;
      const s = document.createElement('script');
      s.src = URL.createObjectURL(new Blob([await (await Studio.asset('assets/rapier.js')).text()], { type: 'text/javascript' }));
      await new Promise((ok, no) => { s.onload = ok; s.onerror = () => no(new Error('Physics could not start')); document.head.append(s); });
      await Rapier.default.init();
      this.rapier = Rapier.default;
      this.rebuildPhysics();
      return this.rapier;
    }

    load(universe) {
      this.dimensions = universe.dimensions;
      this.objects = universe.objects.map((o) => ({ ...o }));
      this.setCamera(universe.camera);
      this.setLights(universe.ambient, universe.sun);
      this.rebuild();
    }

    snapshot() {
      return { objects: this.objects.map((o) => ({ ...o, position: { ...o.position }, scale: { ...o.scale }, rotation: { ...o.rotation }, face: o.face ? { ...o.face } : undefined, customPose: o.customPose ? { ...o.customPose } : undefined })), camera: { ...this.cam } };
    }

    async addModel(id, buffer, format) {
      let obj;
      if (format === 'stl') {
        obj = new T.Mesh(parseSTL(buffer), new T.MeshStandardMaterial({ color: '#9CA3AF', roughness: 0.45, metalness: 0.15 }));
      } else {
        const gltf = await new Promise((ok, no) => new T.GLTFLoader().parse(buffer, '', ok, no));
        obj = gltf.scene;
      }
      const box = new T.Box3().setFromObject(obj), size = box.getSize(new T.Vector3()), mid = box.getCenter(new T.Vector3());
      if (!(size.x + size.y + size.z > 0)) throw new Error('This model is empty');
      obj.position.sub(mid); obj.position.y += size.y / 2;
      obj.traverse((n) => { if (n.isMesh) { n.castShadow = n.receiveShadow = true; } });
      this.models.set(id, { obj, size: [size.x, size.y, size.z] });
      this.rebuild();
      return [size.x, size.y, size.z];
    }

    rebuild() {
      for (const node of this.nodes.values()) this.root.remove(node);
      this.nodes.clear(); this.mirrors = [];
      for (const obj of this.objects) this.mount(obj);
      this.paintGhost();
      this.mirrors = this.mirrors.filter((m) => this.nodes.has(m.id));
      this.syncGizmo();
      this.rebuildPhysics();
    }

    mount(obj) {
      const g = this.make(obj);
      g.userData.id = obj.id;
      g.position.set(obj.position.x, obj.position.y, obj.position.z);
      g.rotation.set(obj.rotation.x, obj.rotation.y, obj.rotation.z);
      this.root.add(g); this.nodes.set(obj.id, g);
    }

    make(obj) {
      const g = new T.Group(), yo = lift(obj), mat = material(obj, obj.id === this.selected);
      const add = (...a) => g.add(mesh(...a));
      switch (obj.type) {
        case 'cube': case 'floor': add(new T.BoxGeometry(obj.scale.x, obj.scale.y, obj.scale.z), mat, 0, yo, 0); break;
        case 'sphere': add(new T.SphereGeometry(obj.scale.x, 20, 16), mat, 0, yo, 0); break;
        case 'cylinder': add(new T.CylinderGeometry(obj.scale.x, obj.scale.z, obj.scale.y, 18), mat, 0, yo, 0); break;
        case 'cone': add(new T.ConeGeometry(obj.scale.x, obj.scale.y, 18), mat, 0, yo, 0); break;
        case 'doorway':
          add(new T.BoxGeometry(obj.scale.z, obj.scale.y, obj.scale.z), mat, -(obj.scale.x / 2 - obj.scale.z / 2), yo, 0);
          add(new T.BoxGeometry(obj.scale.z, obj.scale.y, obj.scale.z), mat, obj.scale.x / 2 - obj.scale.z / 2, yo, 0);
          add(new T.BoxGeometry(obj.scale.x, obj.scale.z, obj.scale.z), mat, 0, obj.scale.y - obj.scale.z / 2, 0);
          break;
        case 'roof': add(new T.ConeGeometry(obj.scale.x * 0.71, obj.scale.y, 4), mat, 0, yo, 0, 0, Math.PI / 4, 0); break;
        case 'window':
          add(new T.BoxGeometry(obj.scale.x + obj.scale.z, obj.scale.y + obj.scale.z, obj.scale.z), mat, 0, yo, 0);
          add(new T.BoxGeometry(Math.max(0.05, obj.scale.x - obj.scale.z), Math.max(0.05, obj.scale.y - obj.scale.z), obj.scale.z + 0.01), new T.MeshStandardMaterial({ color: '#bfdbfe', transparent: true, opacity: 0.4 }), 0, yo, 0);
          break;
        case 'stairs':
          for (let i = 0; i < 5; i++) add(new T.BoxGeometry(obj.scale.x, obj.scale.y, obj.scale.z / 4), material({ ...obj, color: i % 2 ? '#9ca3af' : obj.color }, obj.id === this.selected), 0, i * obj.scale.y + obj.scale.y / 2, i * obj.scale.z / 4 - obj.scale.z / 2 + obj.scale.z / 8);
          break;
        case 'ramp': add(new T.BoxGeometry(obj.scale.x, obj.scale.y * 0.15, Math.hypot(obj.scale.y, obj.scale.z)), mat, 0, yo, 0, -Math.atan2(obj.scale.y, obj.scale.z), 0, 0); break;
        case 'fence':
          for (let i = 0; i < 3; i++) add(new T.BoxGeometry(obj.scale.z, obj.scale.y, obj.scale.z), mat, (i - 1) * obj.scale.x / 4, yo, 0);
          add(new T.BoxGeometry(obj.scale.x, obj.scale.z * 0.6, obj.scale.z * 0.6), mat, 0, yo + obj.scale.y * 0.35, 0);
          add(new T.BoxGeometry(obj.scale.x, obj.scale.z * 0.6, obj.scale.z * 0.6), mat, 0, yo - obj.scale.y * 0.35, 0);
          break;
        case 'light': {
          add(new T.SphereGeometry(0.12, 12, 10), new T.MeshStandardMaterial({ color: obj.color, emissive: obj.color, emissiveIntensity: 1.4 }), 0, yo, 0);
          const mode = obj.lightMode || 'point';
          const light = mode === 'spot' ? new T.SpotLight(obj.color, obj.lightIntensity ?? 15, obj.lightDistance ?? 20, obj.lightAngle ?? 0.5)
            : mode === 'directional' ? new T.DirectionalLight(obj.color, (obj.lightIntensity ?? 15) / 12)
              : new T.PointLight(obj.color, obj.lightIntensity ?? 15, obj.lightDistance ?? 20);
          light.position.set(0, yo, 0); g.add(light);
          break;
        }
        case 'mirror': {
          add(new T.BoxGeometry(obj.scale.x + 0.08, obj.scale.y + 0.08, obj.scale.z), new T.MeshStandardMaterial({ color: '#2a2a2a', metalness: 0.6, roughness: 0.4 }), 0, yo, 0);
          const glass = new T.MeshStandardMaterial({ color: obj.color, metalness: 1, roughness: 0.04, envMap: this.cubeRT.texture, envMapIntensity: obj.mirrorReflectivity ?? 0.85, side: T.DoubleSide });
          const pane = mesh(new T.PlaneGeometry(obj.scale.x, obj.scale.y), glass, 0, yo, obj.scale.z / 2 + 0.02);
          pane.userData.mirror = true;
          g.add(pane);
          this.mirrors.push({ id: obj.id, node: g, pane });
          break;
        }
        case 'laser':
          add(new T.CylinderGeometry(0.06, 0.08, obj.scale.z, 12), new T.MeshStandardMaterial({ color: '#3a3a3a', metalness: 0.7, roughness: 0.3 }), 0, yo, 0, Math.PI / 2, 0, 0);
          g.userData.laser = true;
          break;
        case 'text': { const t = textMesh(obj.text, obj.color, Math.max(0.2, obj.scale.y)); t.position.y = yo; g.add(t); break; }
        case 'character': g.add(character(obj)); break;
        case 'model': {
          const packed = this.models.get(obj.assetId);
          if (packed) { const clone = packed.obj.clone(true); clone.scale.set(obj.scale.x, obj.scale.y, obj.scale.z); g.add(clone); }
          else add(new T.BoxGeometry(obj.scale.x, obj.scale.y, obj.scale.z), mat, 0, obj.scale.y / 2, 0);
          break;
        }
        default: add(new T.BoxGeometry(1, 1, 1), mat, 0, 0.5, 0);
      }
      return g;
    }

    setTool(tool, pending, extra = {}) {
      this.tool = tool; this.pending = pending || null;
      this.structural = Boolean(extra.structural);
      if (tool === 'select' || tool === 'hammer') this.syncGizmo();
      else this.gizmo.visible = false;
      this.paintGhost();
    }

    select(id) {
      this.selected = id;
      this.rebuild();
      this.emit('select', id);
    }

    paintGhost() {
      while (this.ghost.children.length) this.ghost.remove(this.ghost.children[0]);
      if (!this.pending || this.tool === 'select' || this.tool === 'hammer' || this.viewOnly) return;
      const obj = sanitize({ ...this.pending, id: 'ghost' });
      if (!obj) return;
      const g = this.make(obj);
      g.traverse((n) => { if (n.isMesh) { n.material = n.material.clone(); n.material.transparent = true; n.material.opacity = 0.45; n.material.depthWrite = false; } });
      this.ghost.add(g);
    }

    hit() {
      this.ray.setFromCamera(new T.Vector2(this.nx || 0, this.ny || 0), this.camera);
      const nodes = [...this.nodes.values()];
      const hits = this.ray.intersectObjects(nodes, true);
      const ground = this.ray.intersectObject(this.ground)[0];
      const first = hits[0] && (!ground || hits[0].distance < ground.distance) ? hits[0] : ground;
      if (!first || first.distance > RANGE) return this.ahead();
      let id = null, n = first.object;
      while (n) { if (n.userData?.id) { id = n.userData.id; break; } n = n.parent; }
      const point = this.anchor(first.point);
      return point ? { point, id, distance: first.distance } : null;
    }

    ahead() {
      this.ray.setFromCamera(new T.Vector2(this.nx || 0, this.ny || 0), this.camera);
      const p = new T.Vector3();
      const plane = new T.Plane(new T.Vector3(0, 1, 0), 0);
      if (!this.ray.ray.intersectPlane(plane, p) || p.distanceTo(this.ray.ray.origin) > RANGE) {
        this.ray.ray.at(5, p);
        p.y = this.level ?? 0;
      }
      const point = this.anchor(p);
      return point ? { point, id: null, distance: p.distanceTo(this.ray.ray.origin) } : null;
    }

    anchor(surface) {
      const height = this.level ?? (surface ? surface.y : Math.max(0, this.cam.y - EYE));
      const base = surface ? surface.clone() : new T.Vector3(this.cam.x, height, this.cam.z);
      if (this.structural && this.pending && STRUCTURAL.has(this.pending.type)) {
        const quarter = Math.round((this.pending.rotation?.y || 0) / (Math.PI / 2));
        const edgeX = this.pending.type === 'cube' && Math.abs(quarter % 2) === 1 ? 1.5 : 0;
        const edgeZ = this.pending.type === 'cube' && Math.abs(quarter % 2) === 0 ? 1.5 : 0;
        base.x = Math.round((base.x - edgeX) / 3) * 3 + edgeX;
        base.z = Math.round((base.z - edgeZ) / 3) * 3 + edgeZ;
        base.y = Math.max(0, Math.round(height / 3) * 3);
      } else {
        const step = this.snap ? 0.5 : 0.1;
        base.x = Math.round(base.x / step) * step;
        base.z = Math.round(base.z / step) * step;
        base.y = Math.round(height * 10) / 10;
      }
      if (Math.abs(base.x) > this.dimensions.width / 2 || Math.abs(base.z) > this.dimensions.depth / 2 || base.y < 0 || base.y > this.dimensions.height) return null;
      return base;
    }

    aim(e) {
      const r = this.canvas.getBoundingClientRect();
      this.nx = ((e.clientX - r.left) / r.width) * 2 - 1;
      this.ny = -((e.clientY - r.top) / r.height) * 2 + 1;
    }

    click() {
      if (this.viewOnly) return;
      const hit = this.hit();
      if (this.tool === 'select' || this.tool === 'hammer') { this.select(hit?.id || null); return; }
      if (!hit || !this.pending) return;
      const halfX = this.pending.scale.x / 2, halfZ = this.pending.scale.z / 2;
      if (Math.abs(hit.point.x) + halfX > this.dimensions.width / 2 || Math.abs(hit.point.z) + halfZ > this.dimensions.depth / 2) { this.emit('note', 'Outside the world'); return; }
      this.emit('place', { ...hit.point });
    }

    find(id) { return this.objects.find((o) => o.id === id) || null; }
    replace(objects) { this.objects = objects.map((o) => sanitize(o)).filter(Boolean); this.rebuild(); }

    syncGizmo() {
      const obj = this.find(this.selected);
      const show = Boolean(obj) && (this.tool === 'select' || this.tool === 'hammer') && !this.viewOnly;
      this.gizmo.visible = show;
      if (!show) return;
      this.gizmo.position.set(obj.position.x, obj.position.y + lift(obj), obj.position.z);
      this.gizmo.rotation.set(obj.rotation.x, obj.rotation.y, obj.rotation.z);
      const dist = this.camera.position.distanceTo(this.gizmo.position);
      this.gizmo.scale.setScalar(Math.max(0.6, dist * 0.12));
      for (const child of this.gizmo.children) child.visible = child.userData.mode === this.gizmoMode;
    }

    beginGizmo() {
      if (!this.gizmo.visible) return false;
      this.ray.setFromCamera(new T.Vector2(this.nx || 0, this.ny || 0), this.camera);
      const hit = this.ray.intersectObject(this.gizmo, true)[0];
      if (!hit) return false;
      const obj = this.find(this.selected); if (!obj) return false;
      this.drag = { axis: hit.object.userData.axis, mode: hit.object.userData.mode, start: { ...obj.position }, rot: { ...obj.rotation }, x: this.nx, y: this.ny };
      this.emit('gizmo-start');
      return true;
    }

    moveGizmo() {
      const obj = this.find(this.selected); if (!obj || !this.drag) return;
      const axis = this.drag.axis;
      if (this.drag.mode === 'translate') {
        const delta = (this.nx - this.drag.x) * 8 + (this.drag.y - this.ny) * 6;
        obj.position[axis] = this.drag.start[axis] + (axis === 'y' ? (this.drag.y - this.ny) * 8 : delta);
        if (this.snap) obj.position[axis] = Math.round(obj.position[axis] * 2) / 2;
      } else {
        const delta = (this.nx - this.drag.x) * 2.4;
        obj.rotation[axis] = this.drag.rot[axis] + delta;
      }
      const node = this.nodes.get(obj.id);
      if (node) { node.position.set(obj.position.x, obj.position.y, obj.position.z); node.rotation.set(obj.rotation.x, obj.rotation.y, obj.rotation.z); }
      this.syncGizmo();
      this.emit('gizmo', obj);
    }

    endGizmo() {
      this.drag = null;
      this.emit('gizmo-end', this.find(this.selected));
    }

    rebuildPhysics() {
      if (!this.rapier) return;
      this.phys?.free();
      this.phys = new this.rapier.World({ x: 0, y: -9.81, z: 0 });
      this.physBodies.clear();
      const R = this.rapier;
      this.phys.createCollider(R.ColliderDesc.cuboid(this.dimensions.width / 2, 0.1, this.dimensions.depth / 2).setTranslation(0, -0.1, 0).setFriction(0.8).setRestitution(0.2));
      for (const obj of this.objects) {
        if (PHYSICS_SKIP.has(obj.type)) continue;
        const dynamic = obj.physics === 'dynamic';
        const body = this.phys.createRigidBody((dynamic ? R.RigidBodyDesc.dynamic() : R.RigidBodyDesc.fixed()).setTranslation(obj.position.x, obj.position.y + lift(obj), obj.position.z));
        const q = new T.Quaternion().setFromEuler(new T.Euler(obj.rotation.x, obj.rotation.y, obj.rotation.z));
        body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
        let desc;
        if (obj.type === 'sphere') desc = R.ColliderDesc.ball(obj.scale.x);
        else if (obj.type === 'cylinder' || obj.type === 'cone') desc = R.ColliderDesc.cylinder(obj.scale.y / 2, Math.max(obj.scale.x, obj.scale.z));
        else desc = R.ColliderDesc.cuboid(Math.max(0.02, obj.scale.x / 2), Math.max(0.02, obj.scale.y / 2), Math.max(0.02, obj.scale.z / 2));
        desc.setFriction(obj.friction ?? 0.6).setRestitution(obj.restitution ?? (dynamic ? 0.4 : 0.1));
        this.phys.createCollider(desc, body);
        this.physBodies.set(obj.id, body);
      }
    }

    stepPhysics() {
      if (!this.phys) return;
      this.phys.timestep = 1 / 60;
      this.phys.step();
      for (const obj of this.objects) {
        if (obj.physics !== 'dynamic') continue;
        const body = this.physBodies.get(obj.id); if (!body) continue;
        const p = body.translation(), q = body.rotation();
        obj.position.x = p.x; obj.position.z = p.z; obj.position.y = Math.max(0, p.y - lift(obj));
        const e = new T.Euler().setFromQuaternion(new T.Quaternion(q.x, q.y, q.z, q.w));
        obj.rotation.x = e.x; obj.rotation.y = e.y; obj.rotation.z = e.z;
        const node = this.nodes.get(obj.id);
        if (node) { node.position.set(obj.position.x, obj.position.y, obj.position.z); node.rotation.set(obj.rotation.x, obj.rotation.y, obj.rotation.z); }
      }
    }

    stepPlayer(dt) {
      const k = this.keys, sprint = k.shift || this.pad.sprint;
      const speed = this.fly ? FLY : k.control || this.touch.down || this.pad.down ? 3.5 : sprint ? SPRINT : MOVE;
      let f = 0, s = 0;
      if (k.w || k.arrowup) f += 1; if (k.s || k.arrowdown) f -= 1;
      if (k.d || k.arrowright) s += 1; if (k.a || k.arrowleft) s -= 1;
      f += -this.touch.moveY - this.pad.moveY;
      s += this.touch.moveX + this.pad.moveX;
      const lookX = this.touch.lookX + this.pad.lookX, lookY = this.touch.lookY + this.pad.lookY;
      if (lookX || lookY) this.turn(lookX * 18 * dt * 60, lookY * 18 * dt * 60);
      const cy = Math.cos(this.cam.yaw), sy = Math.sin(this.cam.yaw);
      this.cam.x += (sy * -f + cy * s) * speed * dt;
      this.cam.z += (cy * -f + sy * -s) * speed * dt;
      const jump = k[' '] || this.touch.jump || this.pad.jump;
      const down = k.c || this.touch.down || this.pad.down;
      if (this.fly) {
        if (jump) this.cam.y += speed * dt;
        if (down || k.control) this.cam.y -= speed * dt;
        this.cam.y = Math.max(0.4, Math.min(this.dimensions.height, this.cam.y));
      } else {
        if (jump && this.onGround) { this.vy = JUMP; this.onGround = false; }
        this.vy -= G * dt; this.cam.y += this.vy * dt;
        const eye = down ? 1.1 : EYE;
        if (this.cam.y <= eye) { this.cam.y = eye; this.vy = 0; this.onGround = true; }
      }
      const hw = this.dimensions.width / 2 - 0.4, hd = this.dimensions.depth / 2 - 0.4;
      this.cam.x = Math.max(-hw, Math.min(hw, this.cam.x));
      this.cam.z = Math.max(-hd, Math.min(hd, this.cam.z));
    }

    drawLasers() {
      while (this.beams.children.length) this.beams.remove(this.beams.children[0]);
      for (const obj of this.objects) {
        if (obj.type !== 'laser' || obj.laserOn === false) continue;
        const origin = new T.Vector3(obj.position.x, obj.position.y + lift(obj), obj.position.z);
        const dir = new T.Vector3(0, 0, 1).applyEuler(new T.Euler(obj.rotation.x, obj.rotation.y, obj.rotation.z));
        const pts = [origin.clone()];
        let from = origin.clone(), heading = dir.clone(), left = obj.laserBounces ?? 10;
        const meshes = [...this.nodes.values()].filter((n) => n.userData.id !== obj.id);
        for (let i = 0; i <= left; i++) {
          this.ray.set(from, heading); this.ray.far = 40;
          const hit = this.ray.intersectObjects(meshes, true)[0];
          if (!hit) { pts.push(from.clone().add(heading.clone().multiplyScalar(12))); break; }
          pts.push(hit.point.clone());
          if (i === left || !hit.face) break;
          const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
          heading = heading.clone().reflect(n).normalize();
          from = hit.point.clone().add(heading.clone().multiplyScalar(0.02));
        }
        this.beams.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), new T.LineBasicMaterial({ color: obj.color })));
      }
    }

    updateMirrors() {
      if (!this.mirrors.length) return;
      const ranked = this.mirrors.map((m) => ({ ...m, d: this.camera.position.distanceTo(m.node.position) })).sort((a, b) => a.d - b.d);
      const live = ranked[0];
      if (!live) return;
      live.pane.visible = false;
      this.cubeCam.position.copy(live.node.position);
      this.cubeCam.position.y += lift(this.find(live.id) || { type: 'mirror', scale: { y: 1 } });
      this.cubeCam.update(this.renderer, this.scene);
      live.pane.visible = true;
      live.pane.material.envMap = this.cubeRT.texture;
      live.pane.material.needsUpdate = true;
    }

    stepWalkers(dt) {
      for (const obj of this.objects) {
        if (obj.type !== 'character' || !obj.walkActive || !obj.walkTarget) continue;
        const dx = obj.walkTarget.x - obj.position.x, dz = obj.walkTarget.z - obj.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.08) { obj.walkActive = false; obj.pose = 'idle'; continue; }
        const speed = obj.walkSpeed || 3;
        obj.position.x += (dx / dist) * speed * dt;
        obj.position.z += (dz / dist) * speed * dt;
        obj.rotation.y = Math.atan2(dx, dz);
        const node = this.nodes.get(obj.id);
        if (node) { node.position.set(obj.position.x, obj.position.y, obj.position.z); node.rotation.y = obj.rotation.y; }
      }
    }

    tick(now) {
      const dt = Math.min(0.05, (now - (this.last || now)) / 1000); this.last = now; this.time += dt;
      this.stepPlayer(dt); this.stepPhysics(); this.stepWalkers(dt);
      const smooth = this.lookSettings.smoothing || 0;
      this.camera.position.lerp(new T.Vector3(this.cam.x, this.cam.y, this.cam.z), 1 - Math.min(0.8, smooth));
      if (!smooth) this.camera.position.set(this.cam.x, this.cam.y, this.cam.z);
      this.camera.rotation.set(this.cam.pitch, this.cam.yaw, 0, 'YXZ');
      if (this.ghost.children[0] && this.pending) {
        const hit = this.hit();
        this.ghost.visible = Boolean(hit);
        if (hit) { this.ghost.children[0].position.copy(hit.point); this.ghost.children[0].rotation.set(this.pending.rotation.x, this.pending.rotation.y, this.pending.rotation.z); }
      }
      for (const obj of this.objects) {
        const node = this.nodes.get(obj.id); if (!node) continue;
        if (obj.type === 'character') applyPose(node.children[0] || node, obj, this.time);
        const a = obj.animation; if (!a) continue;
        const s = this.time * (a.speed || 1);
        if (a.type === 'spin') node.rotation[a.axis || 'y'] = obj.rotation[a.axis || 'y'] + s;
        if (a.type === 'bounce') node.position.y = obj.position.y + Math.abs(Math.sin(s * 3)) * (a.amplitude || 0.25);
        if (a.type === 'float') node.position.y = obj.position.y + Math.sin(s * 2) * (a.amplitude || 0.25);
        if (a.type === 'pulse') node.scale.setScalar(1 + Math.sin(s * 3) * (a.amplitude || 0.08));
      }
      this.syncGizmo();
      this.drawLasers();
      this.updateMirrors();
      this.renderer.render(this.scene, this.camera);
    }

    start() {
      if (this.running) return; this.running = true;
      const loop = (t) => { if (!this.running) return; this.tick(t); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    }

    png() { this.renderer.render(this.scene, this.camera); return this.canvas.toDataURL('image/png'); }
    joints(id) { return this.nodes.get(id)?.children[0]?.userData.joints || null; }
  }

  root.SimWorld = World;
})(typeof window === 'undefined' ? globalThis : window);
