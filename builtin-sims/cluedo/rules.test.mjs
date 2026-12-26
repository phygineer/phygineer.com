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

test('dealing for 3, 4, 5 and 6 players distributes 18 cards evenly and never deals the solution', () => {
  for (const count of [3, 4, 5, 6]) {
    const specs = Rules.SUSPECTS.slice(0, count).map((s) => s.id);
    const state = Rules.createState(specs, {}, makeRng(100 + count));

    const solSet = new Set([state.solution.suspect, state.solution.weapon, state.solution.room]);
    assert.equal(solSet.size, 3);
    assert.equal(Rules.CARD_MAP[state.solution.suspect].category, 'suspect');
    assert.equal(Rules.CARD_MAP[state.solution.weapon].category, 'weapon');
    assert.equal(Rules.CARD_MAP[state.solution.room].category, 'room');

    const dealt = state.hands.flat();
    assert.equal(dealt.length, 18);
    assert.equal(new Set(dealt).size, 18);

    for (const c of dealt) {
      assert.equal(solSet.has(c), false, `Solution card ${c} was dealt!`);
    }

    const sizes = state.hands.map((h) => h.length);
    const min = Math.min(...sizes);
    const max = Math.max(...sizes);
    assert.ok(max - min <= 1, `Uneven deal for ${count} players: ${sizes}`);
  }
});

test('map geometry: every room and every start square is reachable via corridors and doors', () => {
  // BFS from crimson's start square across all corridors (ignoring pawns) with large step count
  const state = Rules.createState(['crimson', 'ochre', 'ivory'], {}, makeRng(1));
  // Move all pawns off corridors temporarily to test pure map topology
  for (const s of Rules.SUSPECTS) {
    state.positions[s.id] = { type: 'room', roomId: 'hall' };
  }
  state.positions.crimson = { type: 'corridor', r: Rules.START_POSITIONS.crimson.r, c: Rules.START_POSITIONS.crimson.c };

  const reach = Rules.computeReachable(state, 'crimson', 100);
  const reachedRooms = new Set(reach.rooms);
  for (const room of Rules.ROOMS) {
    assert.ok(reachedRooms.has(room.id), `Room ${room.id} is not reachable from crimson start`);
  }

  const reachedCells = new Set(reach.cells.map(([r, c]) => `${r},${c}`));
  // Also check reachability from ochre's start (0,16) so crimson's own start square is verified as a destination
  state.positions.crimson = { type: 'room', roomId: 'hall' };
  state.positions.ochre = { type: 'corridor', r: Rules.START_POSITIONS.ochre.r, c: Rules.START_POSITIONS.ochre.c };
  const reachFromOchre = Rules.computeReachable(state, 'ochre', 100);
  const reachedFromOchre = new Set(reachFromOchre.cells.map(([r, c]) => `${r},${c}`));
  for (const s of Rules.SUSPECTS) {
    const sp = Rules.START_POSITIONS[s.id];
    const ok = reachedCells.has(`${sp.r},${sp.c}`) || reachedFromOchre.has(`${sp.r},${sp.c}`);
    assert.ok(ok, `Start square for ${s.id} (${sp.r},${sp.c}) is not reachable`);
  }
});

test('doors, corridor blocking, room capacity, no re-entry, and secret passages', () => {
  let state = Rules.createState(['crimson', 'ochre', 'ivory'], {}, makeRng(7));

  // Place crimson in Study, which has 1 door at (3,6)<->(4,6) and secret passage to Kitchen
  state.positions.crimson = { type: 'room', roomId: 'study' };
  // Block the only door of Study with ochre
  state.positions.ochre = { type: 'corridor', r: 4, c: 6 };

  // Roll 6: crimson should have 0 reachable cells and 0 reachable rooms (cannot re-enter study)
  const rolledBlocked = Rules.rollDice(state, [3, 3]);
  assert.equal(rolledBlocked.reachable.cells.length, 0);
  assert.equal(rolledBlocked.reachable.rooms.length, 0);

  // Blocked player can still end turn
  const afterEnd = Rules.endTurn(rolledBlocked);
  assert.equal(afterEnd.turn, 1);

  // Secret passage from Study -> Kitchen works even when door is blocked
  const afterPassage = Rules.useSecretPassage(state);
  assert.deepEqual(afterPassage.positions.crimson, { type: 'room', roomId: 'kitchen' });
  assert.equal(afterPassage.phase, 'post_move');

  // Unblock Study door and verify crimson cannot leave and re-enter Study in the same turn
  state.positions.ochre = { type: 'corridor', r: 24, c: 7 };
  const rolledOpen = Rules.rollDice(state, [4, 4]);
  assert.equal(rolledOpen.reachable.rooms.includes('study'), false);
  assert.ok(rolledOpen.reachable.cells.some(([r, c]) => r === 4 && c === 6));

  // Rooms hold any number of pawns: put all 6 suspects in Hall
  for (const s of Rules.SUSPECTS) {
    state.positions[s.id] = { type: 'room', roomId: 'hall' };
  }
  // Place crimson outside Hall door (7,11) and verify Hall is still reachable
  state.positions.crimson = { type: 'corridor', r: 7, c: 11 };
  const rolledEnter = Rules.rollDice(state, [1, 1]);
  assert.ok(rolledEnter.reachable.rooms.includes('hall'));
  const entered = Rules.moveTo(rolledEnter, { type: 'room', roomId: 'hall' });
  assert.deepEqual(entered.positions.crimson, { type: 'room', roomId: 'hall' });
  assert.equal(entered.phase, 'post_move');
});

test('suggestion order, choice of shown card, and eliminated players still answering', () => {
  let state = Rules.createState(['crimson', 'ochre', 'ivory'], {}, makeRng(12));
  // Deterministic hands
  state.solution = { suspect: 'violet', weapon: 'rope', room: 'study' };
  state.hands = [
    ['crimson', 'candlestick'],        // P0: crimson
    ['ochre', 'dagger'],               // P1: ochre
    ['ivory', 'lead_pipe', 'lounge'],  // P2: ivory
  ];
  state.positions.crimson = { type: 'room', roomId: 'lounge' };
  state.phase = 'post_move';

  // P0 suggests ochre + lead_pipe in lounge -> P1 has ochre, so P1 must answer first
  let s1 = Rules.makeSuggestion(state, 'ochre', 'lead_pipe');
  assert.equal(s1.phase, 'await_show');
  assert.equal(s1.pendingSuggestion.responder, 1);
  assert.deepEqual(s1.pendingSuggestion.matchingCards, ['ochre']);
  assert.deepEqual(s1.pendingSuggestion.passedPlayers, []);
  // Suggested suspect and weapon moved to lounge
  assert.deepEqual(s1.positions.ochre, { type: 'room', roomId: 'lounge' });
  assert.equal(s1.weaponRooms.lead_pipe, 'lounge');
  assert.equal(s1.movedBySuggestion[1], true);

  // P1 shows 'ochre'
  s1 = Rules.resolveShowCard(s1, 'ochre');
  assert.equal(s1.phase, 'post_move');
  assert.equal(s1.privateReveals.length, 1);
  assert.equal(s1.privateReveals[0].card, 'ochre');

  // Now test choice of shown card & eliminated player still answering:
  // Eliminate P2 via wrong accusation, then P0 suggests ivory + lead_pipe in lounge
  let s2 = Rules.endTurn(s1); // P1's turn
  s2 = Rules.makeAccusation(s2, 'crimson', 'dagger', 'hall'); // wrong -> P1 eliminated, turn -> P2
  assert.equal(s2.eliminated[1], true);
  s2 = Rules.makeAccusation(s2, 'crimson', 'dagger', 'hall'); // wrong -> P2 eliminated, turn -> P0
  assert.equal(s2.eliminated[2], true);
  assert.equal(s2.turn, 0);

  s2.positions.crimson = { type: 'room', roomId: 'lounge' };
  s2.phase = 'post_move';
  const s3 = Rules.makeSuggestion(s2, 'ivory', 'lead_pipe');
  // P1 passes (has neither ivory, lead_pipe, nor lounge), P2 is eliminated but still answers with 3 matches!
  assert.equal(s3.phase, 'await_show');
  assert.equal(s3.pendingSuggestion.responder, 2);
  assert.deepEqual(s3.pendingSuggestion.passedPlayers, [1]);
  assert.deepEqual(s3.pendingSuggestion.matchingCards.sort(), ['ivory', 'lead_pipe', 'lounge'].sort());

  // Reject invalid card
  assert.throws(() => Rules.resolveShowCard(s3, 'ochre'));
  // P2 chooses 'lead_pipe'
  const s4 = Rules.resolveShowCard(s3, 'lead_pipe');
  assert.equal(s4.privateReveals.at(-1).card, 'lead_pipe');
});

test('correct accusation wins, wrong accusation eliminates, and all-eliminated ends game', () => {
  let state = Rules.createState(['crimson', 'ochre', 'ivory'], {}, makeRng(42));
  state.solution = { suspect: 'violet', weapon: 'rope', room: 'study' };

  // P0 wrong accusation
  state = Rules.makeAccusation(state, 'crimson', 'rope', 'study');
  assert.equal(state.eliminated[0], true);
  assert.equal(state.phase, 'action');
  assert.equal(state.turn, 1);

  // P1 wrong accusation
  state = Rules.makeAccusation(state, 'crimson', 'dagger', 'hall');
  assert.equal(state.eliminated[1], true);
  assert.equal(state.turn, 2);

  // P2 correct accusation wins
  const winState = Rules.makeAccusation(state, 'violet', 'rope', 'study');
  assert.equal(winState.phase, 'gameover');
  assert.equal(winState.winner, 2);
  assert.equal(winState.endReason, 'accusation');

  // Alternative: P2 also makes wrong accusation -> all eliminated
  const allElim = Rules.makeAccusation(state, 'azure', 'wrench', 'kitchen');
  assert.equal(allElim.phase, 'gameover');
  assert.equal(allElim.winner, null);
  assert.equal(allElim.endReason, 'all_eliminated');
});

test('getObservation contains no hidden information', () => {
  let state = Rules.createState(['crimson', 'ochre', 'ivory', 'emerald'], {}, makeRng(99));
  state.positions.crimson = { type: 'room', roomId: 'hall' };
  state.phase = 'post_move';
  const sug = Rules.makeSuggestion(state, state.solution.suspect, state.solution.weapon);
  let afterSug = sug;
  if (sug.phase === 'await_show') {
    afterSug = Rules.resolveShowCard(sug, sug.pendingSuggestion.matchingCards[0]);
  }

  // Check observation for player 2 (neither suggester P0 nor responder)
  const obs2 = Rules.getObservation(afterSug, 2);
  assert.equal(obs2.solution, undefined);
  assert.equal(obs2.hands, undefined);
  assert.deepEqual(obs2.hand, afterSug.hands[2]);
  // Should not see private reveal between P0 and responder (unless P2 was responder)
  for (const rev of obs2.privateReveals) {
    assert.ok(rev.toPlayer === 2 || rev.fromPlayer === 2);
  }
  const serialized = JSON.stringify(obs2);
  assert.equal(serialized.includes('"solution"'), false);
});

test('deduction soundness across seeded games', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const rng = makeRng(seed * 31);
    const specs = Rules.SUSPECTS.slice(0, 4).map((s, i) => ({
      id: s.id,
      suspectId: s.id,
      type: 'computer',
      difficulty: 'hard',
      name: s.name,
    }));
    let state = Rules.createState(specs, {}, rng);

    // Run 40 turns and verify at every step that AI.analyze never rules out the true holder or true solution
    for (let step = 0; step < 40 && state.phase !== 'gameover'; step++) {
      for (let p = 0; p < 4; p++) {
        const obs = Rules.getObservation(state, p);
        const info = AI.analyze(obs, 'hard', rng);

        assert.ok(info.possible[state.solution.suspect].has('case'), 'Suspect solution falsely ruled out');
        assert.ok(info.possible[state.solution.weapon].has('case'), 'Weapon solution falsely ruled out');
        assert.ok(info.possible[state.solution.room].has('case'), 'Room solution falsely ruled out');

        for (let h = 0; h < 4; h++) {
          for (const cardId of state.hands[h]) {
            assert.ok(info.possible[cardId].has(h), `True holder ${h} for ${cardId} falsely ruled out`);
          }
        }
      }

      const obs = Rules.getObservation(state, state.turn);
      const act = AI.chooseAction(obs, rng);
      if (act.type === 'accuse') {
        state = Rules.makeAccusation(state, act.suspect, act.weapon, act.room);
      } else if (act.type === 'suggest') {
        state = Rules.makeSuggestion(state, act.suspect, act.weapon);
      } else if (act.type === 'passage') {
        state = Rules.useSecretPassage(state);
      } else {
        state = Rules.rollDice(state, rng);
        const mv = AI.chooseMove(Rules.getObservation(state, state.turn), rng);
        state = mv.type === 'endTurn' ? Rules.endTurn(state) : Rules.moveTo(state, mv.target);
      }

      if (state.phase === 'await_show') {
        const resp = state.pendingSuggestion.responder;
        const card = AI.chooseShowCard(Rules.getObservation(state, resp), rng);
        state = Rules.resolveShowCard(state, card);
      }

      if (state.phase === 'post_move') {
        const post = AI.choosePostMove(Rules.getObservation(state, state.turn), rng);
        if (post.type === 'accuse') {
          state = Rules.makeAccusation(state, post.suspect, post.weapon, post.room);
        } else if (post.type === 'suggest') {
          state = Rules.makeSuggestion(state, post.suspect, post.weapon);
          if (state.phase === 'await_show') {
            const resp = state.pendingSuggestion.responder;
            const card = AI.chooseShowCard(Rules.getObservation(state, resp), rng);
            state = Rules.resolveShowCard(state, card);
          }
        }
        if (state.phase !== 'gameover' && state.phase !== 'action') {
          state = Rules.endTurn(state);
        }
      }
    }
  }
});

test('complete all-computer games finish within a reasonable turn limit', () => {
  for (const count of [3, 4, 5, 6]) {
    const rng = makeRng(500 + count);
    const specs = Rules.SUSPECTS.slice(0, count).map((s) => ({
      id: s.id,
      suspectId: s.id,
      type: 'computer',
      difficulty: 'hard',
      name: s.name,
    }));
    let state = Rules.createState(specs, { cpuAccuseCertain: true }, rng);
    let safety = 0;

    while (state.phase !== 'gameover' && safety < 250) {
      safety++;
      const obs = Rules.getObservation(state, state.turn);
      const act = AI.chooseAction(obs, rng);

      if (act.type === 'accuse') {
        state = Rules.makeAccusation(state, act.suspect, act.weapon, act.room);
      } else if (act.type === 'suggest') {
        state = Rules.makeSuggestion(state, act.suspect, act.weapon);
      } else if (act.type === 'passage') {
        state = Rules.useSecretPassage(state);
      } else {
        state = Rules.rollDice(state, rng);
        const mv = AI.chooseMove(Rules.getObservation(state, state.turn), rng);
        state = mv.type === 'endTurn' ? Rules.endTurn(state) : Rules.moveTo(state, mv.target);
      }

      if (state.phase === 'await_show') {
        const resp = state.pendingSuggestion.responder;
        const card = AI.chooseShowCard(Rules.getObservation(state, resp), rng);
        state = Rules.resolveShowCard(state, card);
      }

      if (state.phase === 'post_move') {
        const post = AI.choosePostMove(Rules.getObservation(state, state.turn), rng);
        if (post.type === 'accuse') {
          state = Rules.makeAccusation(state, post.suspect, post.weapon, post.room);
        } else if (post.type === 'suggest') {
          state = Rules.makeSuggestion(state, post.suspect, post.weapon);
          if (state.phase === 'await_show') {
            const resp = state.pendingSuggestion.responder;
            const card = AI.chooseShowCard(Rules.getObservation(state, resp), rng);
            state = Rules.resolveShowCard(state, card);
          }
        }
        if (state.phase !== 'gameover' && state.phase !== 'action') {
          state = Rules.endTurn(state);
        }
      }
    }

    assert.equal(state.phase, 'gameover', `${count}-player AI game did not finish in 250 turns`);
    assert.equal(state.endReason, 'accusation');
    assert.notEqual(state.winner, null);
  }
});
