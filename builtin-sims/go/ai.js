/* Go: the computer player. Monte Carlo tree search with UCT and RAVE over a fast board.
   The engine is one self-contained function so it can run inside a Worker built from a Blob URL;
   when workers are unavailable the same search runs in short time slices on the page. */
(function () {
  'use strict';

  /* ======================================================================================
     The engine. Everything it needs lives inside this function: it is also turned into
     source text for the worker, so it must not refer to anything outside itself.
     ====================================================================================== */
  function engineFactory() {
    const EMPTY = 0, BLACK = 1, WHITE = 2, EDGE = 3, PASS = 0;

    function makeRng(seed) {
      let s = (seed >>> 0) || 0x9e3779b9;
      return function () {
        s ^= s << 13; s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5; s >>>= 0;
        return s / 4294967296;
      };
    }

    /* A board with a one-point frame of EDGE cells. Chains are circular linked lists; each chain head keeps
       pseudo-liberties (count, sum and sum of squares), which tells in O(1) whether a chain is in atari. */
    class Board {
      constructor(N) {
        const W = N + 2;
        const len = W * W;
        this.N = N; this.W = W; this.len = len;
        this.color = new Uint8Array(len);
        this.head = new Int32Array(len);
        this.next = new Int32Array(len);
        this.csize = new Int32Array(len);
        this.plibs = new Int32Array(len);
        this.lsum = new Float64Array(len);
        this.lsq = new Float64Array(len);
        this.empty = new Int32Array(len);
        this.epos = new Int32Array(len);
        this.mark = new Int32Array(len);
        this.stamp = 0;
        this.ne = 0;
        this.ko = -1;
        this.toPlay = BLACK;
        this.passes = 0;
        this.last = -1;
        this.moves = 0;
        this.dirs = [1, -1, W, -W];
        this.diags = [W + 1, W - 1, -W + 1, -W - 1];
        this.color.fill(EDGE);
        for (let y = 1; y <= N; y++) for (let x = 1; x <= N; x++) { const p = y * W + x; this.color[p] = EMPTY; this.addEmpty(p); }
      }
      copyFrom(b) {
        this.color.set(b.color); this.head.set(b.head); this.next.set(b.next); this.csize.set(b.csize);
        this.plibs.set(b.plibs); this.lsum.set(b.lsum); this.lsq.set(b.lsq); this.empty.set(b.empty); this.epos.set(b.epos);
        this.ne = b.ne; this.ko = b.ko; this.toPlay = b.toPlay; this.passes = b.passes; this.last = b.last; this.moves = b.moves;
      }
      addEmpty(p) { this.epos[p] = this.ne; this.empty[this.ne++] = p; }
      removeEmpty(p) { const i = this.epos[p]; const last = this.empty[--this.ne]; this.empty[i] = last; this.epos[last] = i; }
      addLib(h, p) { this.plibs[h]++; this.lsum[h] += p; this.lsq[h] += p * p; }
      remLib(h, p) { this.plibs[h]--; this.lsum[h] -= p; this.lsq[h] -= p * p; }
      inAtari(h) { const n = this.plibs[h]; return n > 0 && this.lsum[h] * this.lsum[h] === n * this.lsq[h]; }
      atariLib(h) { return this.lsum[h] / this.plibs[h]; }

      place(p, c) {
        const { color, head, dirs } = this;
        color[p] = c; head[p] = p; this.next[p] = p; this.csize[p] = 1; this.plibs[p] = 0; this.lsum[p] = 0; this.lsq[p] = 0;
        this.removeEmpty(p);
        for (let i = 0; i < 4; i++) {
          const q = p + dirs[i];
          const cq = color[q];
          if (cq === EMPTY) this.addLib(p, q);
          else if (cq === BLACK || cq === WHITE) this.remLib(head[q], p);
        }
        for (let i = 0; i < 4; i++) {
          const q = p + dirs[i];
          if (color[q] === c && head[q] !== head[p]) this.merge(head[p], head[q]);
        }
      }
      merge(a, b) {
        if (this.csize[a] < this.csize[b]) { const t = a; a = b; b = t; }
        const { head, next } = this;
        let s = b;
        do { head[s] = a; s = next[s]; } while (s !== b);
        const t = next[a]; next[a] = next[b]; next[b] = t;
        this.csize[a] += this.csize[b];
        this.plibs[a] += this.plibs[b]; this.lsum[a] += this.lsum[b]; this.lsq[a] += this.lsq[b];
      }
      removeChain(h) {
        const { color, next, head, dirs } = this;
        let s = h, n = 0;
        do { color[s] = EMPTY; this.addEmpty(s); n++; s = next[s]; } while (s !== h);
        s = h;
        do {
          for (let i = 0; i < 4; i++) {
            const q = s + dirs[i];
            const cq = color[q];
            if (cq === BLACK || cq === WHITE) this.addLib(head[q], s);
          }
          s = next[s];
        } while (s !== h);
        return n;
      }
      /** Play for the side to move (assumed legal). Returns the number of stones captured. */
      play(p) {
        const c = this.toPlay, o = 3 - c;
        this.moves++;
        this.toPlay = o;
        this.last = p;
        if (p === PASS) { this.passes++; this.ko = -1; return 0; }
        this.passes = 0;
        this.place(p, c);
        const { color, head, dirs } = this;
        let captured = 0, capPoint = -1;
        for (let i = 0; i < 4; i++) {
          const q = p + dirs[i];
          if (color[q] === o && this.plibs[head[q]] === 0) { captured += this.removeChain(head[q]); capPoint = q; }
        }
        const h = head[p];
        this.ko = captured === 1 && this.csize[h] === 1 && this.inAtari(h) ? capPoint : -1;
        return captured;
      }
      isLegal(p, c) {
        const { color, head, dirs } = this;
        if (color[p] !== EMPTY || p === this.ko) return false;
        for (let i = 0; i < 4; i++) if (color[p + dirs[i]] === EMPTY) return true;
        const o = 3 - c;
        for (let i = 0; i < 4; i++) {
          const q = p + dirs[i];
          const cq = color[q];
          if (cq === c) { if (!this.inAtari(head[q])) return true; } else if (cq === o) { if (this.inAtari(head[q])) return true; }
        }
        return false;
      }
      /** An empty point surrounded by c whose diagonals are not too weak: filling it would be silly. */
      isEyeish(p, c) {
        const { color, dirs, diags } = this;
        for (let i = 0; i < 4; i++) { const cq = color[p + dirs[i]]; if (cq !== c && cq !== EDGE) return false; }
        let bad = 0, edge = 0;
        const o = 3 - c;
        for (let i = 0; i < 4; i++) { const cq = color[p + diags[i]]; if (cq === EDGE) edge = 1; else if (cq === o) bad++; }
        return edge ? bad === 0 : bad <= 1;
      }
      libCount(h, max) {
        const { color, next, dirs, mark } = this;
        const st = ++this.stamp;
        let n = 0, s = h;
        do {
          for (let i = 0; i < 4; i++) {
            const q = s + dirs[i];
            if (color[q] === EMPTY && mark[q] !== st) { mark[q] = st; if (++n >= max) return n; }
          }
          s = next[s];
        } while (s !== h);
        return n;
      }
      /** Liberties the chain at p would have after c plays there (capped at max; a capture counts as max). */
      libsAfter(p, c, max) {
        const { color, head, next, dirs, mark } = this;
        const o = 3 - c;
        const st = ++this.stamp;
        mark[p] = st;
        let n = 0;
        for (let i = 0; i < 4; i++) {
          const q = p + dirs[i];
          const cq = color[q];
          if (cq === EMPTY) { if (mark[q] !== st) { mark[q] = st; n++; } } else if (cq === o && this.inAtari(head[q])) return max;
        }
        if (n >= max) return n;
        for (let i = 0; i < 4; i++) {
          const q = p + dirs[i];
          if (color[q] !== c) continue;
          const h = head[q];
          let s = h;
          do {
            for (let k = 0; k < 4; k++) {
              const r = s + dirs[k];
              if (color[r] === EMPTY && mark[r] !== st) { mark[r] = st; if (++n >= max) return n; }
            }
            s = next[s];
          } while (s !== h);
        }
        return n;
      }
      /** Size of the own chain p would join, including p. */
      joinedSize(p, c) {
        let n = 1;
        const seen = [];
        for (let i = 0; i < 4; i++) {
          const q = p + this.dirs[i];
          if (this.color[q] === c) { const h = this.head[q]; if (!seen.includes(h)) { seen.push(h); n += this.csize[h]; } }
        }
        return n;
      }
      /** Area score from Black's view once a playout has filled the board: stones plus single-colour empty points. */
      scoreArea(komi, own) {
        const { color, dirs, N, W } = this;
        let s = 0;
        for (let y = 1; y <= N; y++) {
          for (let x = 1; x <= N; x++) {
            const p = y * W + x;
            let c = color[p];
            if (c === EMPTY) {
              let b = 0, w = 0;
              for (let i = 0; i < 4; i++) { const cq = color[p + dirs[i]]; if (cq === BLACK) b = 1; else if (cq === WHITE) w = 1; }
              c = b && !w ? BLACK : w && !b ? WHITE : EMPTY;
            }
            if (c === BLACK) { s++; if (own) own[p]++; } else if (c === WHITE) { s--; if (own) own[p]--; }
          }
        }
        return s - komi;
      }
    }

    function boardFromInput(input) {
      const N = input.size;
      const b = new Board(N);
      for (let i = 0; i < input.board.length; i++) {
        const c = input.board[i];
        if (!c) continue;
        const x = i % N, y = (i - x) / N;
        b.place((y + 1) * b.W + x + 1, c);
      }
      b.toPlay = input.toPlay;
      b.passes = input.passes || 0;
      b.moves = input.moveCount || 0;
      b.last = input.lastMove >= 0 ? toPad(input.lastMove, N) : input.lastMove === -2 ? PASS : -1;
      b.ko = -1;
      return b;
    }
    const toPad = (i, N) => { const x = i % N, y = (i - x) / N; return (y + 1) * (N + 2) + x + 1; };
    const fromPad = (p, N) => { const W = N + 2; const x = (p % W) - 1, y = Math.floor(p / W) - 1; return y * N + x; };

    /* ---------- playouts ---------- */
    function playoutMove(b, rng) {
      const c = b.toPlay, o = 3 - c;
      const { color, head, dirs } = b;
      const last = b.last;
      if (last > 0) {
        // capture a chain next to the last move that is in atari (including the stone just played)
        if (color[last] === o && b.inAtari(head[last])) { const l = b.atariLib(head[last]); if (b.isLegal(l, c)) return l; }
        for (let i = 0; i < 4; i++) {
          const q = last + dirs[i];
          if (color[q] === c && b.inAtari(head[q])) {
            // our chain was put in atari: run if running gains liberties
            const l = b.atariLib(head[q]);
            if (b.isLegal(l, c) && b.libsAfter(l, c, 3) >= 2) return l;
          } else if (color[q] === o && b.inAtari(head[q]) && rng() < 0.7) {
            const l = b.atariLib(head[q]);
            if (b.isLegal(l, c)) return l;
          }
        }
      }
      const n = b.ne;
      if (!n) return PASS;
      const start = Math.floor(rng() * n);
      for (let i = 0; i < n; i++) {
        const p = b.empty[(start + i) % n];
        if (!b.isLegal(p, c) || b.isEyeish(p, c)) continue;
        // avoid self-atari of chains that already have two or more stones
        if (b.libsAfter(p, c, 2) < 2 && b.joinedSize(p, c) > 1 && rng() < 0.9) continue;
        return p;
      }
      return PASS;
    }

    /* ---------- the tree ---------- */
    function Node(move, color, n0, w0) {
      this.move = move; this.color = color;
      this.N = n0; this.W = w0; this.n0 = n0;
      this.aN = n0; this.aW = w0;
      this.children = null;
    }

    function lineOf(p, N, W) {
      const x = (p % W) - 1, y = Math.floor(p / W) - 1;
      return Math.min(x, y, N - 1 - x, N - 1 - y);
    }

    function stonesNear(b, p, r) {
      const { W, color } = b;
      let n = 0;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const q = p + dy * W + dx;
        if (q > 0 && q < b.len) { const c = color[q]; if (c === BLACK || c === WHITE) n++; }
      }
      return n;
    }

    /** Candidate moves for the side to move, with heuristic priors expressed as virtual visits and wins. */
    function candidates(b, opts, rootList) {
      const c = b.toPlay, o = 3 - c;
      const { N, W, color, head, dirs } = b;
      const list = rootList || [];
      if (!rootList) for (let i = 0; i < b.ne; i++) { const p = b.empty[i]; if (b.isLegal(p, c)) list.push(p); }
      const stones = N * N - b.ne;
      const restrict = N >= 19 || (N >= 13 && opts.restrict);
      const out = [];
      for (const p of list) {
        if (b.isEyeish(p, c) && b.libsAfter(p, c, 3) >= 2) {
          // filling a real eye of our own is never useful
          let ownEye = true;
          for (let i = 0; i < 4; i++) { const q = p + dirs[i]; if (color[q] === c && b.inAtari(head[q])) ownEye = false; }
          if (ownEye) continue;
        }
        const line = lineOf(p, N, W);
        if (restrict && stones > 0) {
          const near = stonesNear(b, p, 2);
          const opening = (line === 2 || line === 3) && stones < 40;
          if (!near && !opening) continue;
        }
        let n = 10, w = 5;
        const bonus = (k) => { n += k; w += k; };
        const malus = (k) => { n += k; };
        // captures and atari escapes
        let tactical = false;
        for (let i = 0; i < 4; i++) {
          const q = p + dirs[i];
          const cq = color[q];
          if (cq === o && b.inAtari(head[q])) { bonus(12 + 3 * Math.min(b.csize[head[q]], 8)); tactical = true; }
          else if (cq === c && b.inAtari(head[q])) {
            const libs = b.libsAfter(p, c, 3);
            if (libs >= 3) bonus(10 + 3 * Math.min(b.csize[head[q]], 8));
            else if (libs === 2) bonus(4);
            tactical = true;
          } else if (cq === o && b.libCount(head[q], 3) === 2) bonus(3); // atari
        }
        if (!tactical) {
          const libs = b.libsAfter(p, c, 2);
          if (libs < 2) malus(b.joinedSize(p, c) > 1 ? 30 : 12);
        }
        // locality
        if (b.last > 0) {
          const lx = b.last % W, ly = Math.floor(b.last / W), px = p % W, py = Math.floor(p / W);
          if (Math.max(Math.abs(lx - px), Math.abs(ly - py)) <= 2) bonus(4);
        }
        // shape of the opening: the first line is poor early, the third and fourth are good
        const near3 = stonesNear(b, p, 2);
        if (line === 0) malus(near3 ? 4 : 14);
        else if (line === 1 && !near3) malus(5);
        if (stones < N * 1.5 && (line === 2 || (line === 3 && N > 9) || (N === 9 && line === 4))) bonus(5);
        out.push([p, n, w]);
      }
      if (!out.length && list.length) {
        // nothing passed the filters (only eyes or far points left): keep the legal list as is
        for (const p of list) if (!b.isEyeish(p, c)) out.push([p, 10, 5]);
      }
      return out;
    }

    function expand(node, b, opts, rootList) {
      const c = b.toPlay;
      node.children = candidates(b, opts, rootList).map(([p, n, w]) => new Node(p, c, n, w));
    }

    // RAVE weight from Silver's minimum-MSE schedule: beta = aN / (aN + N + 4 b^2 aN N)
    const RAVE_B2x4 = 4 * 0.025 * 0.025 * 4;
    function selectChild(node) {
      let best = null, bestV = -1;
      const logN = Math.log(node.N + 1);
      for (const ch of node.children) {
        const q = ch.W / ch.N;
        const beta = ch.aN / (ch.aN + ch.N + RAVE_B2x4 * ch.aN * ch.N);
        const v = (1 - beta) * q + beta * (ch.aW / ch.aN) + 0.2 * Math.sqrt(logN / ch.N);
        if (v > bestV) { bestV = v; best = ch; }
      }
      return best;
    }

    /** A search object that can be advanced a few simulations at a time. */
    function createSearch(input, opts = {}) {
      const rng = makeRng(opts.seed || ((Math.random() * 4294967296) >>> 0));
      const root = boardFromInput(input);
      const N = input.size;
      const b = new Board(N);
      const komi = input.komi;
      const rootNode = new Node(-1, 3 - root.toPlay, 0, 0);
      const rootList = (input.legal || []).map((i) => toPad(i, N));
      expand(rootNode, root, opts, rootList);
      const own = new Float64Array(root.len);
      const seqP = new Int32Array(root.len * 4 + 64);
      const seqC = new Uint8Array(root.len * 4 + 64);
      const first = new Uint8Array(root.len);
      const firstStamp = new Int32Array(root.len);
      let stampAmaf = 0;
      let sims = 0;
      const maxSims = opts.playouts || 1e9;
      const cap = N * N * 3;
      const path = [];
      const EXPAND = opts.expand || 6;

      function simulate() {
        b.copyFrom(root);
        let node = rootNode;
        path.length = 0;
        path.push(node);
        let len = 0;
        while (node.children && node.children.length) {
          const ch = selectChild(node);
          seqP[len] = ch.move; seqC[len++] = b.toPlay;
          b.play(ch.move);
          path.push(ch);
          node = ch;
          if (!node.children && node.N - node.n0 >= EXPAND && b.passes < 2) {
            expand(node, b, opts, null);
            if (!node.children.length) break;
          }
        }
        const treeLen = len;
        while (b.passes < 2 && b.moves < cap && len < seqP.length) {
          const p = playoutMove(b, rng);
          seqP[len] = p; seqC[len++] = b.toPlay;
          b.play(p);
        }
        const margin = b.scoreArea(komi, own);
        const winner = margin > 0 ? BLACK : WHITE;
        for (const nd of path) { nd.N++; if (nd.color === winner) nd.W++; }
        // RAVE: credit each child whose move its colour played first anywhere later in this simulation
        stampAmaf++;
        for (let j = len - 1; j >= 0; j--) {
          const p = seqP[j];
          if (p !== PASS) { first[p] = seqC[j]; firstStamp[p] = stampAmaf; }
          if (j < treeLen || j === 0) {
            const nd = path[j];
            if (nd && nd.children) {
              const mover = seqC[j];
              for (const ch of nd.children) {
                if (firstStamp[ch.move] === stampAmaf && first[ch.move] === mover) { ch.aN++; if (mover === winner) ch.aW++; }
              }
            }
          }
        }
        sims++;
      }

      return {
        step(n) { for (let i = 0; i < n && sims < maxSims; i++) simulate(); return sims; },
        done() { return sims >= maxSims || !rootNode.children.length; },
        get sims() { return sims; },
        result(level) {
          const own2 = new Array(N * N);
          for (let i = 0; i < N * N; i++) own2[i] = sims ? own[toPad(i, N)] / sims : 0;
          const kids = rootNode.children.slice().sort((x, y) => (y.N - y.n0) - (x.N - x.n0));
          const cands = kids.slice(0, 8).map((k) => ({ move: fromPad(k.move, N), visits: k.N - k.n0, winrate: k.W / k.N }));
          let pick = kids[0];
          if (pick && opts.temperature) {
            // weaker play: choose among the better moves with probability growing with visits
            const pool = kids.filter((k) => k.N - k.n0 >= Math.max(1, 0.15 * (pick.N - pick.n0)));
            let total = 0;
            const weights = pool.map((k) => { const w = Math.pow(k.N - k.n0 + 1, 1 / opts.temperature); total += w; return w; });
            let r = rng() * total;
            for (let i = 0; i < pool.length; i++) { r -= weights[i]; if (r <= 0) { pick = pool[i]; break; } }
          }
          return {
            move: pick ? fromPad(pick.move, N) : null,
            winrate: pick ? pick.W / pick.N : 0.5,
            bestWinrate: kids[0] ? kids[0].W / kids[0].N : 0.5,
            visits: pick ? pick.N - pick.n0 : 0,
            playouts: sims,
            ownership: own2,
            candidates: cands,
          };
        },
      };
    }

    function run(input, opts) {
      const s = createSearch(input, opts);
      const t0 = Date.now();
      const limit = opts.timeMs || 1e12;
      while (!s.done() && Date.now() - t0 < limit) s.step(32);
      return s.result();
    }

    /** Average final ownership from plain playouts (no tree); +1 always Black, -1 always White. */
    function ownership(input, playouts, seed) {
      const rng = makeRng(seed || 12345);
      const root = boardFromInput(input);
      const b = new Board(input.size);
      const own = new Float64Array(root.len);
      const cap = input.size * input.size * 3;
      for (let i = 0; i < playouts; i++) {
        b.copyFrom(root);
        b.toPlay = i % 2 ? BLACK : WHITE;
        b.passes = 0;
        b.last = -1;
        b.moves = 0;
        while (b.passes < 2 && b.moves < cap) b.play(playoutMove(b, rng));
        b.scoreArea(0, own);
      }
      const N = input.size;
      const out = new Array(N * N);
      for (let i = 0; i < N * N; i++) out[i] = own[toPad(i, N)] / playouts;
      return out;
    }

    return { createSearch, run, ownership, Board, makeRng };
  }

  /* ======================================================================================
     The page-side wrapper: levels, pass and resign decisions, worker management.
     ====================================================================================== */
  const Rules = (typeof window !== 'undefined' && window.Rules) || (typeof require === 'function' ? require('./rules.js') : null);
  const Engine = engineFactory();

  // Playout budgets are capped both by count and by time, so slow devices stay responsive.
  const LEVELS = {
    easy: { label: 'Easy', time: 400, playouts: { 9: 600, 13: 500, 19: 400 }, temperature: 0.8 },
    medium: { label: 'Medium', time: 1500, playouts: { 9: 15000, 13: 15000, 19: 12000 }, temperature: 0 },
    hard: { label: 'Hard', time: 4000, playouts: { 9: 200000, 13: 120000, 19: 60000 }, temperature: 0 },
  };

  function toInput(state) {
    const last = state.moves.length ? state.moves[state.moves.length - 1] : null;
    return {
      size: state.size,
      board: state.board.slice(),
      toPlay: state.toPlay,
      komi: state.komi,
      passes: state.passes,
      moveCount: state.moves.length,
      lastMove: last ? (last.point === null ? -2 : last.point) : -1,
      legal: Rules.legalMoves(state),
    };
  }

  function searchOptions(state, levelName, extra = {}) {
    const L = LEVELS[levelName] || LEVELS.medium;
    const scale = state.size === 19 ? 1.6 : state.size === 13 ? 1.25 : 1;
    return {
      playouts: extra.playouts || L.playouts[state.size],
      timeMs: extra.timeMs !== undefined ? extra.timeMs : L.time * scale,
      temperature: extra.temperature !== undefined ? extra.temperature : L.temperature,
      seed: extra.seed,
      restrict: state.size >= 13,
    };
  }

  /** Turn a raw search result into a decision: play, pass or resign. */
  function decide(state, res) {
    const me = state.toPlay;
    const sign = me === Rules.BLACK ? 1 : -1;
    const N = state.size;
    if (res.move === null) return { ...res, action: 'pass', why: 'no useful moves' };
    let est = 0;
    for (const o of res.ownership) est += o;
    const myMargin = sign * (est - state.komi);
    const last = state.moves[state.moves.length - 1];
    const opponentPassed = last && last.point === null;
    let stones = 0;
    for (const c of state.board) if (c) stones++;
    const filled = state.moves.length >= (N * N) / 4 || stones >= (N * N) / 3;
    // resign only when the game is clearly lost
    if (filled && res.bestWinrate < 0.03 && res.playouts >= 400 && myMargin < -Math.max(12, (N * N) / 7) && state.moves.length >= (N * N) / 3) {
      return { ...res, action: 'resign', estimate: myMargin };
    }
    if (opponentPassed && filled && myMargin > 0 && res.bestWinrate > 0.6) return { ...res, action: 'pass', why: 'ahead after a pass', estimate: myMargin };
    let atariNow = false;
    for (const g of Rules.chains(state.board, N)) if (g.liberties.length === 1) { atariNow = true; break; }
    // after the opponent passes: if every empty point already belongs to one side (once the suggested dead stones
    // are removed) and nothing is in atari, the borders are closed and there is nothing left to gain
    if (opponentPassed && !atariNow && stones > 0) {
      const sc = Rules.score(state, deadFromOwnership(state, res.ownership));
      if (!sc.kind.includes('neutral')) return { ...res, action: 'pass', why: 'borders closed', estimate: myMargin };
    }
    // after the opponent passes, do not keep playing into points that are already settled
    if (opponentPassed && filled && Math.abs(res.ownership[res.move]) > 0.85) return { ...res, action: 'pass', why: 'settled after a pass', estimate: myMargin };
    // nothing useful left: the best move lands on a point already settled for one side and nothing is in atari
    const certain = Math.abs(res.ownership[res.move]);
    let unsettled = 0;
    for (let p = 0; p < state.board.length; p++) if (!state.board[p] && Math.abs(res.ownership[p]) < 0.7) unsettled++;
    let atari = false;
    for (const g of Rules.chains(state.board, N)) if (g.liberties.length === 1) { atari = true; break; }
    if (filled && !atari && certain > 0.85 && unsettled === 0) return { ...res, action: 'pass', why: 'settled', estimate: myMargin };
    return { ...res, action: 'play', estimate: myMargin };
  }

  /** Synchronous choice, used by tests and as a last resort. */
  function chooseMove(state, opts = {}) {
    const o = searchOptions(state, opts.level || 'medium', opts);
    if (opts.timeMs === undefined) o.timeMs = 0;
    if (!o.timeMs) o.timeMs = 1e12;
    const res = Engine.run(toInput(state), o);
    return decide(state, res);
  }

  /* ---------- the worker, built from this file's own engine source ---------- */
  let worker = null;
  let workerBroken = false;
  let jobId = 0;
  const jobs = new Map();

  function getWorker() {
    if (worker || workerBroken) return worker;
    try {
      if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') throw new Error('no workers');
      const src = `const E = (${engineFactory.toString()})();
onmessage = (e) => {
  const d = e.data;
  try { postMessage({ id: d.id, result: d.kind === 'own' ? E.ownership(d.input, d.playouts, d.seed) : E.run(d.input, d.opts) }); }
  catch (err) { postMessage({ id: d.id, error: String(err && err.message || err) }); }
};`;
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = (e) => {
        const job = jobs.get(e.data.id);
        if (!job) return;
        jobs.delete(e.data.id);
        if (e.data.error) job.fallback(); else job.resolve(e.data.result);
      };
      worker.onerror = (ev) => {
        if (ev && ev.preventDefault) ev.preventDefault();
        workerBroken = true;
        const pending = [...jobs.values()];
        jobs.clear();
        try { worker.terminate(); } catch (err) { /* already gone */ }
        worker = null;
        for (const j of pending) j.fallback();
      };
    } catch (err) {
      workerBroken = true;
      worker = null;
    }
    return worker;
  }

  /** The time-sliced fallback: the same search, a few milliseconds at a time. */
  function sliced(input, opts, isCancelled) {
    return new Promise((resolve) => {
      const s = Engine.createSearch(input, opts);
      const t0 = Date.now();
      const tick = () => {
        if (isCancelled()) { resolve(null); return; }
        const slice = Date.now();
        while (!s.done() && Date.now() - slice < 12) s.step(8);
        if (s.done() || Date.now() - t0 >= opts.timeMs) resolve(s.result());
        else setTimeout(tick, 0);
      };
      setTimeout(tick, 0);
    });
  }

  let epoch = 0;
  /** Cancel every search in flight; their promises resolve to null. */
  function cancel() {
    epoch++;
    if (jobs.size && worker) {
      for (const j of jobs.values()) j.resolve(null);
      jobs.clear();
      try { worker.terminate(); } catch (err) { /* already gone */ }
      worker = null;
    }
  }

  function runAsync(kind, payload) {
    const myEpoch = epoch;
    const isCancelled = () => epoch !== myEpoch;
    const fallback = () => (kind === 'own'
      ? new Promise((r) => setTimeout(() => r(isCancelled() ? null : Engine.ownership(payload.input, payload.playouts, payload.seed)), 0))
      : sliced(payload.input, payload.opts, isCancelled));
    const w = getWorker();
    if (!w) return fallback();
    return new Promise((resolve) => {
      const id = ++jobId;
      jobs.set(id, { resolve, fallback: () => fallback().then(resolve) });
      w.postMessage({ id, kind, ...payload });
    });
  }

  /** Think about the position without blocking the page. Resolves to a decision, or null if cancelled. */
  async function think(state, levelName, extra = {}) {
    const opts = searchOptions(state, levelName, extra);
    const res = await runAsync('search', { input: toInput(state), opts });
    if (!res) return null;
    return decide(state, res);
  }

  /** Suggest dead stones after two passes. A chain is dead when the playouts give it to the other side, or when it
      is not clearly alive and the empty points it can reach (through empty points and its own stones) mostly belong
      to the other side. */
  function deadFromOwnership(state, own) {
    const { board, size } = state;
    const nb = Rules.neighbors(size);
    const dead = [];
    const done = new Uint8Array(board.length);
    for (const g of Rules.chains(board, size)) {
      const sign = g.color === Rules.BLACK ? 1 : -1;
      let sum = 0;
      for (const s of g.stones) sum += own[s];
      const mine = (sign * sum) / g.stones.length;
      let regionMine = 0;
      if (mine < 0.25) {
        const seen = new Uint8Array(board.length);
        const queue = g.stones.slice();
        for (const s of queue) seen[s] = 1;
        let total = 0, count = 0;
        for (let i = 0; i < queue.length; i++) {
          for (const q of nb[queue[i]]) {
            if (seen[q] || (board[q] && board[q] !== g.color)) continue;
            seen[q] = 1;
            queue.push(q);
            if (!board[q]) { total += sign * own[q]; count++; }
          }
        }
        regionMine = count ? total / count : -1;
      }
      if ((mine < -0.3 || (mine < 0.25 && regionMine < -0.12)) && clearEyes(state, g) < 2) for (const s of g.stones) if (!done[s]) { done[s] = 1; dead.push(s); }
    }
    return dead;
  }
  /** Empty points whose every neighbour is a stone of this chain (or the edge) and whose diagonals are sound. */
  function clearEyes(state, g) {
    const { board, size } = state;
    const nb = Rules.neighbors(size);
    const mine = new Set(g.stones);
    const opp = Rules.other(g.color);
    const seen = new Set();
    let eyes = 0;
    for (const s of g.stones) {
      for (const e of nb[s]) {
        if (board[e] || seen.has(e)) continue;
        seen.add(e);
        if (!nb[e].every((q) => mine.has(q))) continue;
        const x = e % size, y = Math.floor(e / size);
        let bad = 0, edge = false;
        for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= size || yy >= size) edge = true;
          else if (board[yy * size + xx] === opp) bad++;
        }
        if (edge ? bad === 0 : bad <= 1) eyes++;
      }
    }
    return eyes;
  }
  const deadPlayouts = (size) => (size === 9 ? 600 : size === 13 ? 400 : 250);
  function suggestDead(state, seed) {
    return deadFromOwnership(state, Engine.ownership(toInput(state), deadPlayouts(state.size), seed));
  }
  async function suggestDeadAsync(state, seed) {
    const own = await runAsync('own', { input: toInput(state), playouts: deadPlayouts(state.size), seed: seed || 4242 });
    return own ? deadFromOwnership(state, own) : null;
  }

  /** Whether searches run in a worker (true), on the page in time slices (false), or not yet decided (null). */
  const usesWorker = () => (worker ? true : workerBroken ? false : null);

  const GoAI = { usesWorker, LEVELS, Engine, engineFactory, toInput, chooseMove, think, cancel, suggestDead, suggestDeadAsync, deadFromOwnership, decide };
  if (typeof window !== 'undefined') window.GoAI = GoAI;
  if (typeof module !== 'undefined') module.exports = GoAI;
})();
