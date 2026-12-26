import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('./rules.js');
await import('./ai.js');

const Rules = window.Rules;
const AI = window.AI;

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function fixedFleet() {
  return [
    { id: 'carrier', name: 'Carrier', length: 5, r: 0, c: 0, dir: 'H' },
    { id: 'battleship', name: 'Battleship', length: 4, r: 2, c: 0, dir: 'H' },
    { id: 'cruiser', name: 'Cruiser', length: 3, r: 4, c: 0, dir: 'H' },
    { id: 'submarine', name: 'Submarine', length: 3, r: 6, c: 0, dir: 'H' },
    { id: 'destroyer', name: 'Destroyer', length: 2, r: 8, c: 0, dir: 'H' },
  ];
}

test('placement validates bounds, overlap, and touching', () => {
  const placed = [{ id: 'carrier', name: 'Carrier', length: 5, r: 0, c: 0, dir: 'H' }];

  // Out of bounds
  const oob = Rules.validatePlacement(placed, { id: 'battleship', name: 'Battleship', length: 4, r: 0, c: 8, dir: 'H' }, { shipsMayTouch: true });
  assert.equal(oob.valid, false);
  assert.equal(oob.code, 'bounds');

  // Overlap
  const ov = Rules.validatePlacement(placed, { id: 'battleship', name: 'Battleship', length: 4, r: 0, c: 2, dir: 'V' }, { shipsMayTouch: true });
  assert.equal(ov.valid, false);
  assert.equal(ov.code, 'overlap');

  // Touching allowed when shipsMayTouch is true
  const touchOk = Rules.validatePlacement(placed, { id: 'battleship', name: 'Battleship', length: 4, r: 1, c: 0, dir: 'H' }, { shipsMayTouch: true });
  assert.equal(touchOk.valid, true);

  // Touching rejected (orthogonally and diagonally) when shipsMayTouch is false
  const touchEdge = Rules.validatePlacement(placed, { id: 'battleship', name: 'Battleship', length: 4, r: 1, c: 0, dir: 'H' }, { shipsMayTouch: false });
  assert.equal(touchEdge.valid, false);
  assert.equal(touchEdge.code, 'touch');

  const touchDiag = Rules.validatePlacement(placed, { id: 'destroyer', name: 'Destroyer', length: 2, r: 1, c: 5, dir: 'H' }, { shipsMayTouch: false });
  assert.equal(touchDiag.valid, false);
  assert.equal(touchDiag.code, 'touch');
});

test('randomFleet produces valid fleets across many seeds for both touch rules', () => {
  for (const shipsMayTouch of [true, false]) {
    const rules = { ...Rules.DEFAULT_RULES, shipsMayTouch };
    for (let seed = 1; seed <= 100; seed++) {
      const fleet = Rules.randomFleet(rules, makeRng(seed));
      assert.equal(Rules.isFleetComplete(fleet, rules), true, `invalid fleet at seed ${seed}, touch=${shipsMayTouch}`);
    }
  }
});

test('hit, miss, sunk results, and repeated shots rejected', () => {
  const f0 = fixedFleet();
  const f1 = fixedFleet();
  let s = Rules.createState(null, { ...Rules.DEFAULT_RULES, announceSunk: true }, [f0, f1]);

  // Miss
  let res = Rules.fireShot(s, 0, { r: 9, c: 9 });
  assert.equal(res.ok, true);
  assert.equal(res.results[0].hit, false);
  assert.equal(res.results[0].sunkName, null);
  s = res.state;
  assert.equal(s.turn, 1);

  // Player 1 shoots
  res = Rules.fireShot(s, 1, { r: 9, c: 9 });
  assert.equal(res.ok, true);
  s = res.state;
  assert.equal(s.turn, 0);

  // Repeated shot by player 0 rejected
  const dup = Rules.fireShot(s, 0, { r: 9, c: 9 });
  assert.equal(dup.ok, false);

  // Hit & sink destroyer at (8,0) and (8,1)
  res = Rules.fireShot(s, 0, { r: 8, c: 0 });
  assert.equal(res.ok, true);
  assert.equal(res.results[0].hit, true);
  assert.equal(res.results[0].sunkName, null);
  s = Rules.fireShot(res.state, 1, { r: 9, c: 8 }).state;

  res = Rules.fireShot(s, 0, { r: 8, c: 1 });
  assert.equal(res.ok, true);
  assert.equal(res.results[0].hit, true);
  assert.equal(res.results[0].sunkName, 'Destroyer');
  assert.equal(res.sunkShips.length, 1);
});

test('win detection cleanly with unique P1 shots', () => {
  const f0 = fixedFleet();
  const f1 = fixedFleet();
  let s = Rules.createState(null, Rules.DEFAULT_RULES, [f0, f1]);
  const oppCells = f1.flatMap((sh) => Rules.shipCells(sh));
  let p1Idx = 0;

  for (let i = 0; i < oppCells.length; i++) {
    const res = Rules.fireShot(s, 0, oppCells[i]);
    assert.equal(res.ok, true);
    s = res.state;
    if (i < oppCells.length - 1) {
      assert.equal(s.phase, 'play');
      const r = 1 + Math.floor(p1Idx / 10) * 2; // odd rows 1,3,5,7,9 are empty in fixedFleet
      const c = p1Idx % 10;
      p1Idx++;
      s = Rules.fireShot(s, 1, { r, c }).state;
    } else {
      assert.equal(res.gameOver, true);
      assert.equal(s.phase, 'finished');
      assert.equal(s.winner, 0);
    }
  }
});

test('shoot-again and salvo turn order, plus mutual exclusion', () => {
  assert.equal(Rules.validateRules({ shootAgainOnHit: true, salvoMode: true }).valid, false);
  const norm = Rules.normalizeRules({ shootAgainOnHit: true, salvoMode: true });
  assert.equal(norm.salvoMode, true);
  assert.equal(norm.shootAgainOnHit, false);

  // Shoot-again on hit
  let s = Rules.createState(null, { shootAgainOnHit: true, salvoMode: false }, [fixedFleet(), fixedFleet()]);
  let res = Rules.fireShot(s, 0, { r: 0, c: 0 }); // Hit
  assert.equal(res.ok, true);
  assert.equal(res.state.turn, 0); // Still player 0
  res = Rules.fireShot(res.state, 0, { r: 9, c: 9 }); // Miss
  assert.equal(res.ok, true);
  assert.equal(res.state.turn, 1); // Now player 1

  // Salvo mode: 5 surviving ships -> 5 shots required
  s = Rules.createState(null, { salvoMode: true }, [fixedFleet(), fixedFleet()]);
  assert.equal(Rules.getExpectedSalvoSize(s, 0), 5);
  const bad = Rules.fireSalvo(s, 0, [{ r: 9, c: 0 }]);
  assert.equal(bad.ok, false);

  const good = Rules.fireSalvo(s, 0, [
    { r: 8, c: 0 }, { r: 8, c: 1 }, { r: 9, c: 0 }, { r: 9, c: 1 }, { r: 9, c: 2 },
  ]);
  assert.equal(good.ok, true);
  assert.equal(good.state.turn, 1);
  // Player 0 sank Player 1's Destroyer at (8,0)-(8,1), so Player 1 has 4 surviving ships
  assert.equal(Rules.getExpectedSalvoSize(good.state, 1), 4);
});

test('final salvo with fewer remaining squares than surviving ships', () => {
  let s = Rules.createState(null, { salvoMode: true }, [fixedFleet(), fixedFleet()]);
  // Pre-fill 98 shots for player 0, leaving only 2 unshot cells (9,8) and (9,9)
  // Avoid sinking all of P1's fleet by leaving (8,1) unhit? Wait: let's leave (8,0) and (8,1) unhit!
  const shots = [];
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 10; c++) {
      if (r === 8 && (c === 0 || c === 1)) continue;
      shots.push({ r, c, hit: false, sunkId: null, sunkName: null, sunkLength: null, turnNumber: 1 });
    }
  }
  s.shots[0] = shots;
  assert.equal(Rules.getRemainingTargets(s, 0).length, 2);
  assert.equal(Rules.getSurvivingShips(s, 0).length, 5);
  assert.equal(Rules.getExpectedSalvoSize(s, 0), 2);

  const res = Rules.fireSalvo(s, 0, [{ r: 8, c: 0 }, { r: 8, c: 1 }]);
  assert.equal(res.ok, true);
});

test('public views contain no hidden fleet data and respect announceSunk', () => {
  const s = Rules.createState(null, { announceSunk: false }, [fixedFleet(), fixedFleet()]);
  // Sink P1's destroyer
  let cur = Rules.fireShot(s, 0, { r: 8, c: 0 }).state;
  cur = Rules.fireShot(cur, 1, { r: 9, c: 0 }).state;
  cur = Rules.fireShot(cur, 0, { r: 8, c: 1 }).state;

  const pub = Rules.getPublicView(cur, 0);
  assert.equal(pub.opponentFleet, null);
  assert.deepEqual(pub.announcedSunkShips, []);
  assert.equal(pub.myShots[1].hit, true);
  assert.equal(pub.myShots[1].sunkId, null);
  assert.equal(pub.myShots[1].sunkName, null);
});

test('computer shots are always legal under every rule combination', () => {
  const combos = [];
  for (const shipsMayTouch of [true, false]) {
    for (const announceSunk of [true, false]) {
      combos.push({ shipsMayTouch, announceSunk, shootAgainOnHit: false, salvoMode: false });
      combos.push({ shipsMayTouch, announceSunk, shootAgainOnHit: true, salvoMode: false });
      combos.push({ shipsMayTouch, announceSunk, shootAgainOnHit: false, salvoMode: true });
    }
  }

  let seed = 1000;
  for (const rules of combos) {
    for (const diff of ['easy', 'medium', 'hard']) {
      const rng = makeRng(seed++);
      const f0 = Rules.randomFleet(rules, rng);
      const f1 = Rules.randomFleet(rules, rng);
      let s = Rules.createState(
        [
          { name: 'CPU 1', type: 'computer', difficulty: diff },
          { name: 'CPU 2', type: 'computer', difficulty: diff },
        ],
        rules,
        [f0, f1]
      );

      let safety = 0;
      while (s.phase === 'play' && safety < 250) {
        safety++;
        const turn = s.turn;
        const pub = Rules.getPublicView(s, turn);
        const count = Rules.getExpectedSalvoSize(s, turn);
        const targets = AI.chooseSalvo(pub, s.rules, diff, count, rng);
        const res = Rules.fireSalvo(s, turn, targets);
        assert.equal(res.ok, true, `illegal AI move under ${JSON.stringify(rules)} diff=${diff}: ${res.reason}`);
        s = res.state;
      }
      assert.equal(s.phase, 'finished');
    }
  }
});

test('Hard AI uses clearly fewer average shots than Easy AI over 200 seeded games', () => {
  const GAMES = 200;
  const rules = { ...Rules.DEFAULT_RULES, shipsMayTouch: true, announceSunk: true };

  function playSolo(difficulty) {
    let totalShots = 0;
    for (let g = 0; g < GAMES; g++) {
      const rng = makeRng(5000 + g);
      const f0 = Rules.randomFleet(rules, rng);
      const f1 = Rules.randomFleet(rules, rng);
      let s = Rules.createState(null, rules, [f0, f1]);

      while (s.phase === 'play') {
        if (s.turn === 0) {
          const pub = Rules.getPublicView(s, 0);
          const targets = AI.chooseSalvo(pub, s.rules, difficulty, 1, rng);
          s = Rules.fireSalvo(s, 0, targets).state;
        } else {
          // Opponent fires legally without interfering in P0's shot count, or skip by firing at empty
          const rem = Rules.getRemainingTargets(s, 1);
          // Pick a guaranteed miss first if possible so P0 always finishes
          const nonShip = rem.find((c) => !f0.some((sh) => Rules.shipCells(sh).some((p) => p.r === c.r && p.c === c.c)));
          const pick = nonShip || rem[0];
          s = Rules.fireShot(s, 1, pick).state;
        }
      }
      totalShots += s.stats[0].shots;
    }
    return totalShots / GAMES;
  }

  const easyAvg = playSolo('easy');
  const hardAvg = playSolo('hard');
  console.log(`AI benchmark (${GAMES} games): Easy avg = ${easyAvg.toFixed(2)} shots, Hard avg = ${hardAvg.toFixed(2)} shots`);
  assert.ok(hardAvg < easyAvg - 20, `Expected Hard (${hardAvg.toFixed(2)}) to beat Easy (${easyAvg.toFixed(2)}) by >20 shots`);
});
