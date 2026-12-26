(function () {
  'use strict';

  const Rules = (typeof window !== 'undefined' && window.Rules) ||
    (typeof require !== 'undefined' ? require('./rules.js') : null);

  function getRules(obsRules) {
    return obsRules || Rules;
  }

  /**
   * Sound constraint-propagation deduction engine.
   * Built strictly from `obs` (never sees hidden state).
   */
  function analyze(obs, difficulty = 'normal', rng = Math.random) {
    const R = getRules();
    const n = obs.playerCount;
    const allHolders = [];
    for (let i = 0; i < n; i++) allHolders.push(i);
    allHolders.push('case');

    const possible = {};
    for (const c of R.ALL_CARDS) {
      possible[c.id] = new Set(allHolders);
    }

    const setExact = (cardId, holder) => {
      const s = possible[cardId];
      if (s.size === 1 && s.has(holder)) return false;
      possible[cardId] = new Set([holder]);
      return true;
    };

    const removeHolder = (cardId, holder) => {
      return possible[cardId].delete(holder);
    };

    // 1. Own hand
    const ownSet = new Set(obs.hand);
    for (const c of R.ALL_CARDS) {
      if (ownSet.has(c.id)) {
        setExact(c.id, obs.playerIndex);
      } else {
        removeHolder(c.id, obs.playerIndex);
      }
    }

    // 2. Private reveals (cards shown to us or by us)
    for (const rev of obs.privateReveals) {
      setExact(rev.card, rev.fromPlayer);
    }

    // 3. Public events
    const disjunctions = [];
    const wrongAccusations = [];
    for (const ev of obs.publicEvents) {
      if (ev.type === 'suggestion') {
        const trio = [ev.suspect, ev.weapon, ev.room];
        for (const p of ev.passedPlayers) {
          // Easy AI occasionally forgets pass inferences
          if (difficulty === 'easy' && rng() < 0.35) continue;
          for (const cardId of trio) {
            removeHolder(cardId, p);
          }
        }
        if (ev.shown && ev.responder !== null && ev.responder !== obs.playerIndex) {
          if (difficulty !== 'easy') {
            disjunctions.push({ player: ev.responder, cards: trio });
          }
        }
      } else if (ev.type === 'accusation' && !ev.correct) {
        wrongAccusations.push([ev.suspect, ev.weapon, ev.room]);
      }
    }

    // 4. Constraint propagation loop
    const maxIters = difficulty === 'easy' ? 1 : 30;
    for (let iter = 0; iter < maxIters; iter++) {
      let changed = false;

      // 4a. Category rules: exactly 1 card per category is in 'case'
      for (const cat of ['suspect', 'weapon', 'room']) {
        const cards = R.ALL_CARDS.filter((c) => c.category === cat).map((c) => c.id);
        const caseCards = cards.filter((id) => possible[id].has('case'));
        const exactCase = cards.find((id) => possible[id].size === 1 && possible[id].has('case'));

        if (exactCase) {
          for (const id of cards) {
            if (id !== exactCase && removeHolder(id, 'case')) changed = true;
          }
        } else if (caseCards.length === 1) {
          if (setExact(caseCards[0], 'case')) changed = true;
        }
      }

      // 4b. Disjunctions: player holds at least one of `cards`
      if (difficulty !== 'easy') {
        for (const d of disjunctions) {
          const alreadyHolds = d.cards.some((id) => possible[id].size === 1 && possible[id].has(d.player));
          if (alreadyHolds) continue;
          const remaining = d.cards.filter((id) => possible[id].has(d.player));
          if (remaining.length === 1) {
            if (setExact(remaining[0], d.player)) changed = true;
          }
        }
      }

      // 4c. Wrong accusations: if 2 of the 3 are known 'case', the 3rd cannot be 'case'
      if (difficulty === 'hard') {
        for (const trio of wrongAccusations) {
          const knownCase = trio.filter((id) => possible[id].size === 1 && possible[id].has('case'));
          if (knownCase.length === 2) {
            const third = trio.find((id) => !(possible[id].size === 1 && possible[id].has('case')));
            if (third && removeHolder(third, 'case')) changed = true;
          }
        }
      }

      // 4d. Hand-size propagation (Hard AI)
      if (difficulty === 'hard') {
        for (let p = 0; p < n; p++) {
          const targetSize = obs.handSizes[p];
          const known = [];
          const candidates = [];
          for (const c of R.ALL_CARDS) {
            const s = possible[c.id];
            if (s.size === 1 && s.has(p)) known.push(c.id);
            else if (s.has(p)) candidates.push(c.id);
          }
          if (known.length === targetSize && candidates.length > 0) {
            for (const id of candidates) {
              if (removeHolder(id, p)) changed = true;
            }
          } else if (known.length + candidates.length === targetSize && candidates.length > 0) {
            for (const id of candidates) {
              if (setExact(id, p)) changed = true;
            }
          }
        }
      }

      if (!changed) break;
    }

    const knownHolder = {};
    for (const c of R.ALL_CARDS) {
      knownHolder[c.id] = possible[c.id].size === 1 ? Array.from(possible[c.id])[0] : null;
    }

    const candidates = {
      suspect: R.SUSPECTS.map((s) => s.id).filter((id) => possible[id].has('case')),
      weapon: R.WEAPONS.map((w) => w.id).filter((id) => possible[id].has('case')),
      room: R.ROOMS.map((r) => r.id).filter((id) => possible[id].has('case')),
    };

    const knownSolution = {
      suspect: candidates.suspect.length === 1 ? candidates.suspect[0] : null,
      weapon: candidates.weapon.length === 1 ? candidates.weapon[0] : null,
      room: candidates.room.length === 1 ? candidates.room[0] : null,
    };

    const isCertain = Boolean(knownSolution.suspect && knownSolution.weapon && knownSolution.room);

    return { possible, knownHolder, candidates, knownSolution, isCertain };
  }

  /**
   * Estimate grid distance from a corridor cell or room to a target room.
   */
  function distToRoom(r, c, targetRoomId) {
    const R = getRules();
    const doors = R.DOORS_OF_ROOM[targetRoomId];
    let best = Infinity;
    for (const d of doors) {
      const [dr, dc] = d.corridorCell;
      const dist = Math.abs(r - dr) + Math.abs(c - dc) + 1;
      if (dist < best) best = dist;
    }
    return best;
  }

  function currentRoomOf(obs) {
    const me = obs.players[obs.playerIndex];
    const pos = obs.positions[me.suspectId];
    return pos.type === 'room' ? pos.roomId : null;
  }

  function chooseSuggestion(obs, difficulty = 'normal', rng = Math.random) {
    const R = getRules();
    const info = analyze(obs, difficulty, rng);

    const pickFrom = (arr) => arr[Math.floor(rng() * arr.length)];

    let suspect;
    if (info.candidates.suspect.length > 0) {
      suspect = pickFrom(info.candidates.suspect);
    } else {
      suspect = pickFrom(R.SUSPECTS.map((s) => s.id));
    }

    let weapon;
    if (info.candidates.weapon.length > 0) {
      weapon = pickFrom(info.candidates.weapon);
    } else {
      weapon = pickFrom(R.WEAPONS.map((w) => w.id));
    }

    // Hard AI bluff: if we already know the solution suspect (or weapon) with certainty,
    // occasionally name a card from our own hand so we don't accidentally get shown a known card
    if (difficulty === 'hard') {
      if (info.knownSolution.suspect && info.candidates.weapon.length > 1) {
        const ownSuspect = obs.hand.find((id) => R.CARD_MAP[id].category === 'suspect');
        if (ownSuspect && rng() < 0.7) suspect = ownSuspect;
      }
      if (info.knownSolution.weapon && info.candidates.suspect.length > 1) {
        const ownWeapon = obs.hand.find((id) => R.CARD_MAP[id].category === 'weapon');
        if (ownWeapon && rng() < 0.7) weapon = ownWeapon;
      }
    }

    return { suspect, weapon };
  }

  function shouldAccuse(obs, info, difficulty, rng) {
    if (info.isCertain) {
      return {
        suspect: info.knownSolution.suspect,
        weapon: info.knownSolution.weapon,
        room: info.knownSolution.room,
      };
    }
    if (!obs.rules.cpuAccuseCertain && difficulty === 'hard') {
      const { suspect, weapon, room } = info.candidates;
      if (suspect.length * weapon.length * room.length <= 2 && rng() < 0.6) {
        return {
          suspect: suspect[0],
          weapon: weapon[0],
          room: room[0],
        };
      }
    }
    return null;
  }

  function chooseAction(obs, rng = Math.random) {
    const R = getRules();
    const me = obs.players[obs.playerIndex];
    const difficulty = me.difficulty || 'normal';
    const info = analyze(obs, difficulty, rng);

    const acc = shouldAccuse(obs, info, difficulty, rng);
    if (acc) return { type: 'accuse', ...acc };

    const roomId = currentRoomOf(obs);
    // If moved here by another player's suggestion, prefer suggesting if this room is a candidate
    if (roomId && obs.movedBySuggestion && !obs.suggestedThisTurn) {
      if (info.candidates.room.includes(roomId) || difficulty === 'easy') {
        const { suspect, weapon } = chooseSuggestion(obs, difficulty, rng);
        return { type: 'suggest', suspect, weapon };
      }
    }

    // Check secret passage
    if (roomId) {
      const passageDest = R.ROOM_MAP[roomId].passage;
      if (passageDest && info.candidates.room.includes(passageDest)) {
        return { type: 'passage' };
      }
    }

    return { type: 'roll' };
  }

  function chooseMove(obs, rng = Math.random) {
    const R = getRules();
    const me = obs.players[obs.playerIndex];
    const difficulty = me.difficulty || 'normal';
    const info = analyze(obs, difficulty, rng);
    const { cells, rooms } = obs.reachable;

    if (cells.length === 0 && rooms.length === 0) {
      return { type: 'endTurn' };
    }

    // 1. Prefer reachable rooms that are still candidates
    const candRooms = rooms.filter((r) => info.candidates.room.includes(r));
    if (candRooms.length > 0) {
      const chosen = candRooms[Math.floor(rng() * candRooms.length)];
      return { type: 'move', target: { type: 'room', roomId: chosen } };
    }

    // 2. If any room is reachable and we have unknown suspects/weapons to test, enter it
    if (rooms.length > 0 && (info.candidates.suspect.length > 1 || info.candidates.weapon.length > 1)) {
      if (difficulty !== 'easy' || rng() < 0.7) {
        const chosen = rooms[Math.floor(rng() * rooms.length)];
        return { type: 'move', target: { type: 'room', roomId: chosen } };
      }
    }

    // 3. Move along corridor toward nearest candidate room
    if (cells.length > 0) {
      const targetRooms = info.candidates.room.length > 0 ? info.candidates.room : R.ROOMS.map((r) => r.id);
      let bestCell = cells[0];
      let bestScore = Infinity;

      for (const [r, c] of cells) {
        let minD = Infinity;
        for (const tr of targetRooms) {
          const d = distToRoom(r, c, tr);
          if (d < minD) minD = d;
        }
        // Slight tie-breaker noise
        const score = minD + rng() * (difficulty === 'easy' ? 4 : 0.25);
        if (score < bestScore) {
          bestScore = score;
          bestCell = [r, c];
        }
      }
      return { type: 'move', target: { type: 'corridor', r: bestCell[0], c: bestCell[1] } };
    }

    // Fallback to any reachable room
    return { type: 'move', target: { type: 'room', roomId: rooms[0] } };
  }

  function choosePostMove(obs, rng = Math.random) {
    const me = obs.players[obs.playerIndex];
    const difficulty = me.difficulty || 'normal';
    const info = analyze(obs, difficulty, rng);

    const acc = shouldAccuse(obs, info, difficulty, rng);
    if (acc) return { type: 'accuse', ...acc };

    const roomId = currentRoomOf(obs);
    if (roomId && !obs.suggestedThisTurn) {
      const { suspect, weapon } = chooseSuggestion(obs, difficulty, rng);
      return { type: 'suggest', suspect, weapon };
    }

    return { type: 'endTurn' };
  }

  function chooseShowCard(obs, rng = Math.random) {
    const pending = obs.pendingResponse;
    if (!pending || !pending.matchingCards.length) {
      throw new Error('No pending card to show.');
    }
    const matches = pending.matchingCards;
    if (matches.length === 1) return matches[0];

    // If we already showed one of these cards to this suggester before, show the same one
    for (const rev of obs.privateReveals) {
      if (rev.fromPlayer === obs.playerIndex && rev.toPlayer === pending.suggester && matches.includes(rev.card)) {
        return rev.card;
      }
    }

    return matches[Math.floor(rng() * matches.length)];
  }

  const AI = {
    analyze,
    chooseAction,
    chooseMove,
    choosePostMove,
    chooseSuggestion,
    chooseShowCard,
  };

  if (typeof window !== 'undefined') window.AI = AI;
  if (typeof module !== 'undefined') module.exports = AI;
})();
