// Morph engine for the MakeHuman head: macro interpolation, shape modifiers, expression units,
// and Catmull-Clark subdivision of the skin, all on the CPU so the agent API stays deterministic.

export async function loadHead(base) {
  const [manifest, bin] = await Promise.all([
    fetch(`${base}head.json`).then((r) => {
      if (!r.ok) throw new Error(`head.json: HTTP ${r.status}`);
      return r.json();
    }),
    fetch(`${base}head.bin`).then((r) => {
      if (!r.ok) throw new Error(`head.bin: HTTP ${r.status}`);
      return r.arrayBuffer();
    }),
  ]);
  return new Head(manifest, bin);
}

const RACES = ['african', 'asian', 'caucasian'];
const GENDERS = ['female', 'male'];
const AGES = ['baby', 'child', 'young', 'old'];

/** MakeHuman age interpolation: 0 = 1 year, 0.1875 = 11, 0.5 = 25, 1 = 90. */
export function yearsToAgeValue(y) {
  if (y < 11) return Math.max(0, ((y - 1) / 10) * 0.1875);
  if (y < 25) return 0.1875 + ((y - 11) / 14) * 0.3125;
  return Math.min(1, 0.5 + ((y - 25) / 65) * 0.5);
}

function ageWeights(a) {
  const w = { baby: 0, child: 0, young: 0, old: 0 };
  if (a < 0.1875) {
    w.baby = 1 - a / 0.1875;
    w.child = a / 0.1875;
  } else if (a < 0.5) {
    w.child = 1 - (a - 0.1875) / 0.3125;
    w.young = (a - 0.1875) / 0.3125;
  } else {
    w.young = 1 - (a - 0.5) / 0.5;
    w.old = (a - 0.5) / 0.5;
  }
  return w;
}

function triWeights(v, names) {
  // 0 -> names[0], 0.5 -> names[1], 1 -> names[2]
  const w = { [names[0]]: 0, [names[1]]: 0, [names[2]]: 0 };
  if (v < 0.5) {
    w[names[0]] = 1 - v / 0.5;
    w[names[1]] = v / 0.5;
  } else {
    w[names[1]] = 1 - (v - 0.5) / 0.5;
    w[names[2]] = (v - 0.5) / 0.5;
  }
  return w;
}

class Head {
  constructor(m, bin) {
    this.m = m;
    this.N = m.vertexCount;
    this.base = new Float32Array(bin, m.positions, this.N * 3);
    this.quads = new Uint16Array(bin, m.faces.offset, m.faces.quads * 4);
    this.masks = {};
    for (const [k, off] of Object.entries(m.masks)) this.masks[k] = new Uint8Array(bin, off, this.N);
    this.targets = m.targets.map((t) => ({
      key: t.key,
      idx: new Uint16Array(bin, t.i, t.n),
      d: new Int16Array(bin, t.d, t.n * 3),
    }));
    this.byKey = Object.fromEntries(this.targets.map((t, i) => [t.key, i]));
    this.scale = m.deltaScale;
    this.shape = new Float32Array(this.N * 3);
    this.pos = new Float32Array(this.N * 3);
    this.exprWeights = new Float32Array(m.expressions.length);
    this.raceW = { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 };
    this.parts = m.parts;
    this.buildSubdivision();
  }

  /** Quads of one part as indices into the full vertex array. */
  partQuads(name) {
    const p = this.parts[name];
    return this.quads.subarray(p.start * 4, (p.start + p.count) * 4);
  }

  partVertices(name) {
    return [...new Set(this.partQuads(name))];
  }

  addTarget(out, ti, w) {
    if (ti == null || ti < 0 || !w) return;
    const t = this.targets[ti];
    const k = w * this.scale;
    const { idx, d } = t;
    for (let j = 0; j < idx.length; j += 1) {
      const o = idx[j] * 3;
      out[o] += d[3 * j] * k;
      out[o + 1] += d[3 * j + 1] * k;
      out[o + 2] += d[3 * j + 2] * k;
    }
  }

  /**
   * macro: {gender 0..1, age 0..1 (MakeHuman), african, asian, caucasian, muscle 0..1, weight 0..1}
   * mods: [{targets:[{sign,t}], value}] value in [-1,1] (or [0,1] for single targets)
   */
  setShape(macro, mods) {
    const out = this.shape;
    out.set(this.base);
    const sum = macro.african + macro.asian + macro.caucasian || 1;
    const race = { african: macro.african / sum, asian: macro.asian / sum, caucasian: macro.caucasian / sum };
    this.raceW = race;
    const gw = { female: 1 - macro.gender, male: macro.gender };
    const aw = ageWeights(macro.age);
    const mw = triWeights(macro.muscle, ['minmuscle', 'averagemuscle', 'maxmuscle']);
    const ww = triWeights(macro.weight, ['minweight', 'averageweight', 'maxweight']);
    for (const r of RACES) for (const g of GENDERS) for (const a of AGES) {
      const w = race[r] * gw[g] * aw[a];
      if (w > 1e-4) this.addTarget(out, this.byKey[`race:${r}-${g}-${a}`], w);
    }
    for (const g of GENDERS) for (const a of AGES) for (const mu of Object.keys(mw)) for (const we of Object.keys(ww)) {
      const w = gw[g] * aw[a] * mw[mu] * ww[we];
      if (w > 1e-4) this.addTarget(out, this.byKey[`univ:${g}-${a}-${mu}-${we}`], w);
    }
    for (const { targets, value } of mods) {
      if (!value) continue;
      for (const { sign, t } of targets) {
        if (targets.length === 1) this.addTarget(out, t, value);
        else if (Math.sign(value) === sign) this.addTarget(out, t, Math.abs(value));
      }
    }
  }

  /** Expression unit weights (0..1 each, indexed like manifest.expressions). */
  applyExpressions(weights) {
    this.pos.set(this.shape);
    this.m.expressions.forEach((e, i) => {
      const w = weights[i];
      if (!w) return;
      for (const r of RACES) this.addTarget(this.pos, e.race[r], w * this.raceW[r]);
    });
    return this.pos;
  }

  /* ---------- Catmull-Clark subdivision of the skin, as a fixed sparse matrix ---------- */

  buildSubdivision() {
    const quads = this.partQuads('skin');
    const nq = quads.length / 4;
    const local = new Map();
    const ctrl = [];
    for (const v of quads) {
      if (!local.has(v)) {
        local.set(v, ctrl.length);
        ctrl.push(v);
      }
    }
    const nv = ctrl.length;
    const q = Uint32Array.from(quads, (v) => local.get(v));
    // edges
    const edgeMap = new Map();
    const edges = [];
    const edgeFaces = [];
    const key = (a, b) => (a < b ? a * 1048576 + b : b * 1048576 + a);
    for (let f = 0; f < nq; f += 1) {
      for (let k = 0; k < 4; k += 1) {
        const a = q[4 * f + k];
        const b = q[4 * f + ((k + 1) % 4)];
        if (a === b) continue;
        const kk = key(a, b);
        let e = edgeMap.get(kk);
        if (e === undefined) {
          e = edges.length;
          edgeMap.set(kk, e);
          edges.push([a, b]);
          edgeFaces.push([]);
        }
        edgeFaces[e].push(f);
      }
    }
    const vFaces = Array.from({ length: nv }, () => []);
    const vEdges = Array.from({ length: nv }, () => []);
    for (let f = 0; f < nq; f += 1) for (let k = 0; k < 4; k += 1) vFaces[q[4 * f + k]].push(f);
    edges.forEach(([a, b], e) => {
      vEdges[a].push(e);
      vEdges[b].push(e);
    });
    const isBoundaryEdge = (e) => edgeFaces[e].length < 2;

    // Rows: [face points][edge points][vertex points]; each row is a list of (ctrl, weight).
    const rows = [];
    const facePts = [];
    for (let f = 0; f < nq; f += 1) {
      facePts.push(rows.length);
      rows.push([0, 1, 2, 3].map((k) => [q[4 * f + k], 0.25]));
    }
    const addRow = (terms) => {
      const m = new Map();
      for (const [i, w] of terms) m.set(i, (m.get(i) || 0) + w);
      rows.push([...m]);
      return rows.length - 1;
    };
    const faceTerms = (f, w) => rows[facePts[f]].map(([i, ww]) => [i, ww * w]);
    const edgePts = edges.map(([a, b], e) => {
      if (isBoundaryEdge(e)) return addRow([[a, 0.5], [b, 0.5]]);
      const [f1, f2] = edgeFaces[e];
      return addRow([[a, 0.25], [b, 0.25], ...faceTerms(f1, 0.25), ...faceTerms(f2, 0.25)]);
    });
    const vertPts = [];
    for (let v = 0; v < nv; v += 1) {
      const bEdges = vEdges[v].filter(isBoundaryEdge);
      if (bEdges.length) {
        if (bEdges.length !== 2) {
          vertPts.push(addRow([[v, 1]]));
          continue;
        }
        const others = bEdges.map((e) => (edges[e][0] === v ? edges[e][1] : edges[e][0]));
        vertPts.push(addRow([[v, 0.75], [others[0], 0.125], [others[1], 0.125]]));
        continue;
      }
      const n = vFaces[v].length;
      const terms = [[v, (n - 3) / n]];
      for (const f of vFaces[v]) terms.push(...faceTerms(f, 1 / (n * n)));
      for (const e of vEdges[v]) {
        const [a, b] = edges[e];
        terms.push([a, 1 / (n * n)], [b, 1 / (n * n)]);
      }
      vertPts.push(addRow(terms));
    }
    // New quads
    const out = [];
    for (let f = 0; f < nq; f += 1) {
      for (let k = 0; k < 4; k += 1) {
        const a = q[4 * f + k];
        const b = q[4 * f + ((k + 1) % 4)];
        const p = q[4 * f + ((k + 3) % 4)];
        const eNext = edgeMap.get(key(a, b));
        const ePrev = edgeMap.get(key(p, a));
        if (eNext === undefined || ePrev === undefined) continue;
        out.push(vertPts[a], edgePts[eNext], facePts[f], edgePts[ePrev]);
      }
    }
    // CSR
    let nnz = 0;
    rows.forEach((r) => (nnz += r.length));
    const rowPtr = new Uint32Array(rows.length + 1);
    const col = new Uint32Array(nnz);
    const val = new Float32Array(nnz);
    let p = 0;
    rows.forEach((r, i) => {
      rowPtr[i] = p;
      for (const [c, w] of r) {
        col[p] = ctrl[c]; // index into the full vertex array
        val[p] = w;
        p += 1;
      }
    });
    rowPtr[rows.length] = p;
    // Triangulate output quads; orientation follows the input.
    const tris = new Uint32Array((out.length / 4) * 6);
    for (let i = 0, t = 0; i < out.length; i += 4) {
      tris[t++] = out[i];
      tris[t++] = out[i + 1];
      tris[t++] = out[i + 2];
      tris[t++] = out[i];
      tris[t++] = out[i + 2];
      tris[t++] = out[i + 3];
    }
    this.sub = { rowPtr, col, val, count: rows.length, tris };
    // Masks interpolated onto the subdivided mesh.
    this.subMasks = {};
    for (const [k, m] of Object.entries(this.masks)) {
      const o = new Float32Array(rows.length);
      for (let r = 0; r < rows.length; r += 1) {
        let s = 0;
        for (let j = rowPtr[r]; j < rowPtr[r + 1]; j += 1) s += val[j] * m[col[j]];
        o[r] = s / 255;
      }
      this.subMasks[k] = o;
    }
  }

  subdivide(pos, out) {
    const { rowPtr, col, val, count } = this.sub;
    for (let r = 0; r < count; r += 1) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (let j = rowPtr[r]; j < rowPtr[r + 1]; j += 1) {
        const o = col[j] * 3;
        const w = val[j];
        x += pos[o] * w;
        y += pos[o + 1] * w;
        z += pos[o + 2] * w;
      }
      out[3 * r] = x;
      out[3 * r + 1] = y;
      out[3 * r + 2] = z;
    }
    return out;
  }
}
