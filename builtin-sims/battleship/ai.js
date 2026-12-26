'use strict';
/* Battleship Computer AI & Public-Information Probability Heatmap.
   Receives ONLY public shot history, announced sunk events, and rules. */
(() => {
  const R = (typeof window !== 'undefined' && window.Rules)
    || (typeof require !== 'undefined' ? require('./rules.js') : null);

  const DIRS = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  function makeGrid(val = 0) {
    return Array.from({ length: R.GRID_SIZE }, () => Array(R.GRID_SIZE).fill(val));
  }

  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function cellsConflict(cellsA, cellsB, shipsMayTouch) {
    for (let i = 0; i < cellsA.length; i++) {
      const a = cellsA[i];
      for (let j = 0; j < cellsB.length; j++) {
        const b = cellsB[j];
        if (shipsMayTouch) {
          if (a.r === b.r && a.c === b.c) return true;
        } else {
          if (Math.abs(a.r - b.r) <= 1 && Math.abs(a.c - b.c) <= 1) return true;
        }
      }
    }
    return false;
  }

  /**
   * Generate all valid placements of a ship of `length` that do not hit `missGrid`
   * or `blockedGrid`.
   */
  function validPlacementsForLength(length, missGrid, blockedGrid) {
    const out = [];
    for (const dir of ['H', 'V']) {
      const maxR = dir === 'V' ? R.GRID_SIZE - length : R.GRID_SIZE - 1;
      const maxC = dir === 'H' ? R.GRID_SIZE - length : R.GRID_SIZE - 1;
      const dr = dir === 'V' ? 1 : 0;
      const dc = dir === 'H' ? 1 : 0;
      for (let r = 0; r <= maxR; r++) {
        for (let c = 0; c <= maxC; c++) {
          let ok = true;
          const cells = [];
          for (let i = 0; i < length; i++) {
            const rr = r + dr * i;
            const cc = c + dc * i;
            if (missGrid[rr][cc] || (blockedGrid && blockedGrid[rr][cc])) {
              ok = false;
              break;
            }
            cells.push({ r: rr, c: cc });
          }
          if (ok) out.push(cells);
        }
      }
    }
    return out;
  }

  /**
   * When announceSunk is true, try to assign each announced sunk ship to a contiguous
   * line of hit cells passing through its sinking shot.
   */
  function explainSunkShips(sunkEvents, hitGrid, shipsMayTouch) {
    if (!sunkEvents.length) return { explainedGrid: makeGrid(false), blockedGrid: makeGrid(false) };

    const candidatesPerEvent = sunkEvents.map((ev) => {
      const cands = [];
      for (const dir of ['H', 'V']) {
        const dr = dir === 'V' ? 1 : 0;
        const dc = dir === 'H' ? 1 : 0;
        for (let offset = 0; offset < ev.length; offset++) {
          const sr = ev.r - dr * offset;
          const sc = ev.c - dc * offset;
          const er = sr + dr * (ev.length - 1);
          const ec = sc + dc * (ev.length - 1);
          if (!R.inBounds(sr, sc) || !R.inBounds(er, ec)) continue;
          let allHits = true;
          const cells = [];
          for (let i = 0; i < ev.length; i++) {
            const rr = sr + dr * i;
            const cc = sc + dc * i;
            if (!hitGrid[rr][cc]) {
              allHits = false;
              break;
            }
            cells.push({ r: rr, c: cc });
          }
          if (allHits) cands.push(cells);
        }
      }
      return cands;
    });

    const chosen = [];
    function solve(idx) {
      if (idx === sunkEvents.length) return true;
      for (const cells of candidatesPerEvent[idx]) {
        let conflict = false;
        for (const prev of chosen) {
          if (cellsConflict(cells, prev, shipsMayTouch)) {
            conflict = true;
            break;
          }
        }
        if (!conflict) {
          chosen.push(cells);
          if (solve(idx + 1)) return true;
          chosen.pop();
        }
      }
      return false;
    }

    const explainedGrid = makeGrid(false);
    const blockedGrid = makeGrid(false);

    if (solve(0)) {
      for (const cells of chosen) {
        for (const cell of cells) {
          explainedGrid[cell.r][cell.c] = true;
          blockedGrid[cell.r][cell.c] = true;
          if (!shipsMayTouch) {
            for (let dr = -1; dr <= 1; dr++) {
              for (let dc = -1; dc <= 1; dc++) {
                const nr = cell.r + dr;
                const nc = cell.c + dc;
                if (R.inBounds(nr, nc)) blockedGrid[nr][nc] = true;
              }
            }
          }
        }
      }
    } else {
      // Fallback: mark the exact sinking cells as explained
      for (const ev of sunkEvents) {
        explainedGrid[ev.r][ev.c] = true;
        blockedGrid[ev.r][ev.c] = true;
      }
    }

    return { explainedGrid, blockedGrid };
  }

  /**
   * Compute a probability heatmap over the 10x10 grid using ONLY public shot history
   * and house rules.
   */
  function computeHeatmap(shots, rules = R.DEFAULT_RULES, rng = Math.random) {
    const normRules = R.normalizeRules(rules);
    const shotGrid = makeGrid(false);
    const missGrid = makeGrid(false);
    const hitGrid = makeGrid(false);
    const sunkEvents = [];

    for (const s of shots || []) {
      shotGrid[s.r][s.c] = true;
      if (s.hit) {
        hitGrid[s.r][s.c] = true;
        if (normRules.announceSunk && s.sunkId) {
          const spec = R.SHIPS.find((sp) => sp.id === s.sunkId);
          sunkEvents.push({
            id: s.sunkId,
            length: s.sunkLength || (spec ? spec.length : 3),
            r: s.r,
            c: s.c,
          });
        }
      } else {
        missGrid[s.r][s.c] = true;
      }
    }

    const sunkIds = new Set(sunkEvents.map((e) => e.id));
    const unsunkShips = R.SHIPS.filter((s) => !sunkIds.has(s.id));

    const { explainedGrid, blockedGrid } = explainSunkShips(
      sunkEvents,
      hitGrid,
      normRules.shipsMayTouch
    );

    const unexplainedHits = [];
    for (let r = 0; r < R.GRID_SIZE; r++) {
      for (let c = 0; c < R.GRID_SIZE; c++) {
        if (hitGrid[r][c] && !explainedGrid[r][c]) {
          unexplainedHits.push({ r, c });
        }
      }
    }

    const heatmap = makeGrid(0);

    // Precompute valid placements per unsunk ship length
    const placementsById = {};
    for (const ship of unsunkShips) {
      placementsById[ship.id] = validPlacementsForLength(ship.length, missGrid, blockedGrid);
    }

    if (unexplainedHits.length === 0) {
      // Pure hunt mode: count all valid placements of all unsunk ships
      for (const ship of unsunkShips) {
        for (const cells of placementsById[ship.id]) {
          for (const cell of cells) {
            if (!shotGrid[cell.r][cell.c]) {
              heatmap[cell.r][cell.c] += 1;
            }
          }
        }
      }
    } else {
      // Target mode: sample valid configurations of unsunkShips that cover ALL unexplainedHits
      const hitCoveringByShip = {};
      for (const ship of unsunkShips) {
        hitCoveringByShip[ship.id] = placementsById[ship.id].filter((cells) =>
          cells.some((c) => hitGrid[c.r][c.c] && !explainedGrid[c.r][c.c])
        );
      }

      const SAMPLES = 100;
      let successfulSamples = 0;

      for (let sample = 0; sample < SAMPLES; sample++) {
        const covered = new Set();
        const usedShips = new Set();
        const placedList = [];
        let steps = 0;
        const MAX_STEPS = 45;

        function coverNext() {
          if (covered.size === unexplainedHits.length) return true;
          if (steps >= MAX_STEPS) return false;

          // Pick uncovered hit with fewest valid covering options (MRV)
          let bestHit = null;
          let bestOptions = null;

          for (const h of unexplainedHits) {
            const key = `${h.r},${h.c}`;
            if (covered.has(key)) continue;

            const opts = [];
            for (const ship of unsunkShips) {
              if (usedShips.has(ship.id)) continue;
              for (const cells of hitCoveringByShip[ship.id]) {
                if (!cells.some((c) => c.r === h.r && c.c === h.c)) continue;
                let conflict = false;
                for (const prev of placedList) {
                  if (cellsConflict(cells, prev, normRules.shipsMayTouch)) {
                    conflict = true;
                    break;
                  }
                }
                if (!conflict) opts.push({ shipId: ship.id, cells });
              }
            }

            if (opts.length === 0) return false;
            if (!bestOptions || opts.length < bestOptions.length) {
              bestHit = h;
              bestOptions = opts;
              if (opts.length === 1) break;
            }
          }

          if (!bestHit) return true;
          shuffle(bestOptions, rng);

          for (const opt of bestOptions) {
            steps++;
            usedShips.add(opt.shipId);
            placedList.push(opt.cells);
            const newlyCovered = [];
            for (const c of opt.cells) {
              if (hitGrid[c.r][c.c] && !explainedGrid[c.r][c.c]) {
                const k = `${c.r},${c.c}`;
                if (!covered.has(k)) {
                  covered.add(k);
                  newlyCovered.push(k);
                }
              }
            }

            if (coverNext()) return true;

            for (const k of newlyCovered) covered.delete(k);
            placedList.pop();
            usedShips.delete(opt.shipId);
            if (steps >= MAX_STEPS) return false;
          }
          return false;
        }

        if (coverNext()) {
          successfulSamples++;
          for (const cells of placedList) {
            for (const cell of cells) {
              if (!shotGrid[cell.r][cell.c]) {
                heatmap[cell.r][cell.c] += 10;
              }
            }
          }
        }
      }

      // Fallback if sampling couldn't cover all hits within budget
      if (successfulSamples === 0) {
        for (const ship of unsunkShips) {
          for (const cells of hitCoveringByShip[ship.id]) {
            let hitsCovered = 0;
            for (const c of cells) {
              if (hitGrid[c.r][c.c] && !explainedGrid[c.r][c.c]) hitsCovered++;
            }
            const weight = Math.pow(4, hitsCovered);
            for (const c of cells) {
              if (!shotGrid[c.r][c.c]) heatmap[c.r][c.c] += weight;
            }
          }
        }
      }
    }

    // Final safety fallback: if all unshot cells have 0 score, assign 1 to all unshot cells
    let maxScore = 0;
    let totalScore = 0;
    for (let r = 0; r < R.GRID_SIZE; r++) {
      for (let c = 0; c < R.GRID_SIZE; c++) {
        if (shotGrid[r][c]) {
          heatmap[r][c] = 0;
        } else {
          if (heatmap[r][c] > maxScore) maxScore = heatmap[r][c];
          totalScore += heatmap[r][c];
        }
      }
    }

    if (totalScore === 0) {
      for (let r = 0; r < R.GRID_SIZE; r++) {
        for (let c = 0; c < R.GRID_SIZE; c++) {
          if (!shotGrid[r][c]) {
            heatmap[r][c] = 1;
            maxScore = 1;
            totalScore += 1;
          }
        }
      }
    }

    return { grid: heatmap, maxScore, totalScore };
  }

  /**
   * Extract unexplained hits (when announceSunk is true, exclude hits explained by sunk ships).
   */
  function getUnexplainedHits(shots, rules) {
    const normRules = R.normalizeRules(rules);
    const hitGrid = makeGrid(false);
    const sunkEvents = [];
    for (const s of shots || []) {
      if (s.hit) {
        hitGrid[s.r][s.c] = true;
        if (normRules.announceSunk && s.sunkId) {
          const spec = R.SHIPS.find((sp) => sp.id === s.sunkId);
          sunkEvents.push({
            id: s.sunkId,
            length: s.sunkLength || (spec ? spec.length : 3),
            r: s.r,
            c: s.c,
          });
        }
      }
    }
    const { explainedGrid } = explainSunkShips(sunkEvents, hitGrid, normRules.shipsMayTouch);
    const out = [];
    for (let r = 0; r < R.GRID_SIZE; r++) {
      for (let c = 0; c < R.GRID_SIZE; c++) {
        if (hitGrid[r][c] && !explainedGrid[r][c]) out.push({ r, c });
      }
    }
    return out;
  }

  function pickRandom(arr, rng) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function chooseEasy(unshot, shotSet, unexplainedHits, count, rng) {
    const chosen = [];
    const chosenKeys = new Set();

    const hitNeighbors = [];
    for (const h of unexplainedHits) {
      for (const [dr, dc] of DIRS) {
        const nr = h.r + dr;
        const nc = h.c + dc;
        const key = `${nr},${nc}`;
        if (R.inBounds(nr, nc) && !shotSet.has(key)) {
          hitNeighbors.push({ r: nr, c: nc, key });
        }
      }
    }

    const pool = [...unshot];
    shuffle(pool, rng);

    while (chosen.length < count && pool.length > 0) {
      // Loosely follow up hits ~45% of the time
      const availNeighbors = hitNeighbors.filter((n) => !chosenKeys.has(n.key));
      if (availNeighbors.length > 0 && rng() < 0.45) {
        const pick = pickRandom(availNeighbors, rng);
        chosen.push({ r: pick.r, c: pick.c });
        chosenKeys.add(pick.key);
      } else {
        const pick = pool.pop();
        const key = `${pick.r},${pick.c}`;
        if (!chosenKeys.has(key)) {
          chosen.push({ r: pick.r, c: pick.c });
          chosenKeys.add(key);
        }
      }
    }
    return chosen;
  }

  function chooseMedium(unshot, shotSet, unexplainedHits, count, rng) {
    const chosen = [];
    const chosenKeys = new Set();
    const hitKeySet = new Set(unexplainedHits.map((h) => `${h.r},${h.c}`));

    // Priority 1: collinear extensions of 2+ adjacent unexplained hits
    const lineTargets = [];
    const adjTargets = [];

    for (const h of unexplainedHits) {
      for (const [dr, dc] of DIRS) {
        const nr = h.r + dr;
        const nc = h.c + dc;
        const nKey = `${nr},${nc}`;
        if (R.inBounds(nr, nc) && !shotSet.has(nKey)) {
          // Check if opposite side is also an unexplained hit (meaning 2+ in a line)
          const pr = h.r - dr;
          const pc = h.c - dc;
          if (R.inBounds(pr, pc) && hitKeySet.has(`${pr},${pc}`)) {
            lineTargets.push({ r: nr, c: nc, key: nKey });
          } else {
            adjTargets.push({ r: nr, c: nc, key: nKey });
          }
        }
      }
    }

    shuffle(lineTargets, rng);
    shuffle(adjTargets, rng);

    for (const t of [...lineTargets, ...adjTargets]) {
      if (chosen.length >= count) break;
      if (!chosenKeys.has(t.key)) {
        chosen.push({ r: t.r, c: t.c });
        chosenKeys.add(t.key);
      }
    }

    // Priority 2: checkerboard parity hunt
    if (chosen.length < count) {
      const parity = unshot.filter((c) => (c.r + c.c) % 2 === 0 && !chosenKeys.has(`${c.r},${c.c}`));
      shuffle(parity, rng);
      for (const c of parity) {
        if (chosen.length >= count) break;
        chosen.push({ r: c.r, c: c.c });
        chosenKeys.add(`${c.r},${c.c}`);
      }
    }

    // Priority 3: any remaining unshot cell
    if (chosen.length < count) {
      const rest = unshot.filter((c) => !chosenKeys.has(`${c.r},${c.c}`));
      shuffle(rest, rng);
      for (const c of rest) {
        if (chosen.length >= count) break;
        chosen.push({ r: c.r, c: c.c });
        chosenKeys.add(`${c.r},${c.c}`);
      }
    }

    return chosen;
  }

  function chooseHard(publicInfo, rules, unshot, count, rng) {
    const { grid } = computeHeatmap(publicInfo.myShots, rules, rng);
    // Sort unshot cells by descending heatmap score, with random tie-break
    const scored = unshot.map((c) => ({
      r: c.r,
      c: c.c,
      score: grid[c.r][c.c],
      tie: rng(),
    }));
    scored.sort((a, b) => (b.score - a.score) || (a.tie - b.tie));
    return scored.slice(0, count).map(({ r, c }) => ({ r, c }));
  }

  /**
   * Choose `count` legal targets using ONLY `publicInfo` (from Rules.getPublicView)
   * and `rules`.
   */
  function chooseSalvo(publicInfo, rules, difficulty = 'medium', count = 1, rng = Math.random) {
    const shots = publicInfo.myShots || [];
    const shotSet = new Set(shots.map((s) => `${s.r},${s.c}`));
    const unshot = [];
    for (let r = 0; r < R.GRID_SIZE; r++) {
      for (let c = 0; c < R.GRID_SIZE; c++) {
        if (!shotSet.has(`${r},${c}`)) unshot.push({ r, c });
      }
    }
    const targetCount = Math.min(count, unshot.length);
    if (targetCount <= 0) return [];

    if (difficulty === 'hard') {
      return chooseHard(publicInfo, rules, unshot, targetCount, rng);
    }
    const unexplainedHits = getUnexplainedHits(shots, rules);
    if (difficulty === 'easy') {
      return chooseEasy(unshot, shotSet, unexplainedHits, targetCount, rng);
    }
    return chooseMedium(unshot, shotSet, unexplainedHits, targetCount, rng);
  }

  const AI = {
    computeHeatmap,
    chooseSalvo,
  };

  if (typeof window !== 'undefined') window.AI = AI;
  if (typeof module !== 'undefined') module.exports = AI;
})();
