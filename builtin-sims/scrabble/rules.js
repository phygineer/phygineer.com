/*
 * Scrabble Rules — pure game logic. No DOM, no timers, no global RNG.
 * Wrapped in an IIFE and published to window.Rules and module.exports.
 */
(function () {
  'use strict';

  var SIZE = 15;
  var CENTER = 7;
  var BINGO_BONUS = 50;
  var MAX_SCORELESS = 6;
  var MIN_BAG_EXCHANGE = 7;

  var TILE_COUNTS = {
    A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9,
    J: 1, K: 1, L: 4, M: 2, N: 6, O: 8, P: 2, Q: 1, R: 6,
    S: 4, T: 6, U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1, _: 2
  };

  var TILE_VALUES = {
    A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1,
    J: 8, K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1,
    S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10, _: 0
  };

  // Standard 15x15 Scrabble premium layout
  var PREMIUM = (function () {
    var g = Array.from({ length: SIZE }, function () {
      return Array(SIZE).fill('');
    });
    function setAll(coords, type) {
      for (var i = 0; i < coords.length; i++) {
        g[coords[i][0]][coords[i][1]] = type;
      }
    }
    setAll([
      [0, 0], [0, 7], [0, 14], [7, 0], [7, 14], [14, 0], [14, 7], [14, 14]
    ], 'TW');
    setAll([
      [1, 1], [2, 2], [3, 3], [4, 4],
      [1, 13], [2, 12], [3, 11], [4, 10],
      [13, 1], [12, 2], [11, 3], [10, 4],
      [13, 13], [12, 12], [11, 11], [10, 10],
      [7, 7]
    ], 'DW');
    setAll([
      [1, 5], [1, 9],
      [5, 1], [5, 5], [5, 9], [5, 13],
      [9, 1], [9, 5], [9, 9], [9, 13],
      [13, 5], [13, 9]
    ], 'TL');
    setAll([
      [0, 3], [0, 11],
      [2, 6], [2, 8],
      [3, 0], [3, 7], [3, 14],
      [6, 2], [6, 6], [6, 8], [6, 12],
      [7, 3], [7, 11],
      [8, 2], [8, 6], [8, 8], [8, 12],
      [11, 0], [11, 7], [11, 14],
      [12, 6], [12, 8],
      [14, 3], [14, 11]
    ], 'DL');
    return g;
  })();

  var DEFAULT_RULES = {
    autoCheck: true,
    turnTimer: 0
  };

  function defaultRng() {
    return Math.random();
  }

  function shuffle(arr, rng) {
    var fn = rng || defaultRng;
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(fn() * (i + 1));
      var tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function createBag(rng) {
    var bag = [];
    var keys = Object.keys(TILE_COUNTS);
    for (var i = 0; i < keys.length; i++) {
      var ch = keys[i];
      var n = TILE_COUNTS[ch];
      for (var k = 0; k < n; k++) bag.push(ch);
    }
    return shuffle(bag, rng);
  }

  function cloneBoard(board) {
    return board.map(function (row) {
      return row.map(function (cell) {
        return cell ? { letter: cell.letter, blank: cell.blank, player: cell.player } : null;
      });
    });
  }

  function cloneState(state) {
    return {
      board: cloneBoard(state.board),
      bag: state.bag.slice(),
      players: state.players.map(function (p) {
        return { name: p.name, rack: p.rack.slice(), score: p.score };
      }),
      turn: state.turn,
      scorelessTurns: state.scorelessTurns,
      moveNumber: state.moveNumber,
      lastMove: state.lastMove ? JSON.parse(JSON.stringify(state.lastMove)) : null,
      finished: state.finished,
      endReason: state.endReason,
      finalAdjustments: state.finalAdjustments ? state.finalAdjustments.slice() : null,
      winnerOrder: state.winnerOrder ? state.winnerOrder.slice() : null,
      rules: Object.assign({}, state.rules)
    };
  }

  function createState(playerNames, rules, rng) {
    var bag = createBag(rng);
    var players = playerNames.map(function (name) {
      var rack = bag.splice(0, 7);
      return { name: name, rack: rack, score: 0 };
    });
    var board = Array.from({ length: SIZE }, function () {
      return Array(SIZE).fill(null);
    });
    return {
      board: board,
      bag: bag,
      players: players,
      turn: 0,
      scorelessTurns: 0,
      moveNumber: 0,
      lastMove: null,
      finished: false,
      endReason: null,
      finalAdjustments: null,
      winnerOrder: null,
      rules: Object.assign({}, DEFAULT_RULES, rules || {})
    };
  }

  function isBoardEmpty(board) {
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        if (board[r][c]) return false;
      }
    }
    return true;
  }

  function tileValue(tile, isBlank) {
    if (isBlank || tile === '_') return 0;
    return TILE_VALUES[tile] || 0;
  }

  function rackValue(rack) {
    var sum = 0;
    for (var i = 0; i < rack.length; i++) {
      sum += tileValue(rack[i], rack[i] === '_');
    }
    return sum;
  }

  function hasWord(dict, word) {
    if (!dict) return true;
    if (typeof dict.has === 'function') return dict.has(word);
    if (Array.isArray(dict)) return dict.indexOf(word) !== -1;
    return !!dict[word];
  }

  function validateMove(state, placements, dict) {
    if (state.finished) {
      return { valid: false, reason: 'The game is already over.' };
    }
    if (!placements || placements.length === 0) {
      return { valid: false, reason: 'Place at least one tile on the board.' };
    }

    var player = state.players[state.turn];
    var rackAvail = {};
    for (var i = 0; i < player.rack.length; i++) {
      var rt = player.rack[i];
      rackAvail[rt] = (rackAvail[rt] || 0) + 1;
    }

    var placedMap = {};
    for (var i = 0; i < placements.length; i++) {
      var p = placements[i];
      if (p.r < 0 || p.r >= SIZE || p.c < 0 || p.c >= SIZE) {
        return { valid: false, reason: 'Tile placement is outside the board.' };
      }
      if (state.board[p.r][p.c]) {
        return { valid: false, reason: 'Cannot place a tile on an occupied square.' };
      }
      var key = p.r + ',' + p.c;
      if (placedMap[key]) {
        return { valid: false, reason: 'Two tiles cannot occupy the same square.' };
      }
      var tileChar = p.tile || (p.blank ? '_' : p.letter);
      if (!rackAvail[tileChar]) {
        return { valid: false, reason: 'Your rack does not have the required tile.' };
      }
      rackAvail[tileChar]--;
      var letter = (p.letter || '').toUpperCase();
      if (!/^[A-Z]$/.test(letter)) {
        return { valid: false, reason: 'Every placed tile must represent a letter A-Z.' };
      }
      placedMap[key] = {
        r: p.r,
        c: p.c,
        tile: tileChar,
        letter: letter,
        blank: tileChar === '_'
      };
    }

    // Check alignment: all in one row or all in one column
    var sameRow = true;
    var sameCol = true;
    var r0 = placements[0].r;
    var c0 = placements[0].c;
    for (var i = 1; i < placements.length; i++) {
      if (placements[i].r !== r0) sameRow = false;
      if (placements[i].c !== c0) sameCol = false;
    }
    if (!sameRow && !sameCol) {
      return { valid: false, reason: 'Tiles must be placed in a single row or column.' };
    }

    var empty = isBoardEmpty(state.board);
    if (empty) {
      if (!placedMap[CENTER + ',' + CENTER]) {
        return { valid: false, reason: 'The first word must cover the centre star square.' };
      }
      if (placements.length < 2) {
        return { valid: false, reason: 'The first word must be at least two letters long.' };
      }
    }

    function cellAt(r, c) {
      if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return null;
      var pm = placedMap[r + ',' + c];
      if (pm) return { letter: pm.letter, blank: pm.blank, isNew: true };
      var b = state.board[r][c];
      if (b) return { letter: b.letter, blank: b.blank, isNew: false };
      return null;
    }

    // Check contiguity along the line of placement
    if (placements.length > 1) {
      if (sameRow) {
        var minC = SIZE, maxC = -1;
        for (var i = 0; i < placements.length; i++) {
          if (placements[i].c < minC) minC = placements[i].c;
          if (placements[i].c > maxC) maxC = placements[i].c;
        }
        for (var c = minC; c <= maxC; c++) {
          if (!cellAt(r0, c)) {
            return { valid: false, reason: 'Tiles in a word must be contiguous without gaps.' };
          }
        }
      } else {
        var minR = SIZE, maxR = -1;
        for (var i = 0; i < placements.length; i++) {
          if (placements[i].r < minR) minR = placements[i].r;
          if (placements[i].r > maxR) maxR = placements[i].r;
        }
        for (var r = minR; r <= maxR; r++) {
          if (!cellAt(r, c0)) {
            return { valid: false, reason: 'Tiles in a word must be contiguous without gaps.' };
          }
        }
      }
    }

    // If board is not empty, at least one placed tile must touch an existing tile
    if (!empty) {
      var connected = false;
      var dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      for (var i = 0; i < placements.length; i++) {
        var pr = placements[i].r;
        var pc = placements[i].c;
        for (var d = 0; d < 4; d++) {
          var nr = pr + dirs[d][0];
          var nc = pc + dirs[d][1];
          if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && state.board[nr][nc]) {
            connected = true;
            break;
          }
        }
        if (connected) break;
      }
      if (!connected) {
        return { valid: false, reason: 'New tiles must connect to existing tiles on the board.' };
      }
    }

    function extractWord(startR, startC, dr, dc) {
      var r = startR;
      var c = startC;
      while (cellAt(r - dr, c - dc)) {
        r -= dr;
        c -= dc;
      }
      var cells = [];
      var wordStr = '';
      var wordScore = 0;
      var wordMult = 1;
      while (true) {
        var cell = cellAt(r, c);
        if (!cell) break;
        cells.push({ r: r, c: c, letter: cell.letter, blank: cell.blank, isNew: cell.isNew });
        wordStr += cell.letter;
        var lv = cell.blank ? 0 : (TILE_VALUES[cell.letter] || 0);
        if (cell.isNew) {
          var prem = PREMIUM[r][c];
          if (prem === 'DL') lv *= 2;
          else if (prem === 'TL') lv *= 3;
          else if (prem === 'DW') wordMult *= 2;
          else if (prem === 'TW') wordMult *= 3;
        }
        wordScore += lv;
        r += dr;
        c += dc;
      }
      if (cells.length < 2) return null;
      return { word: wordStr, score: wordScore * wordMult, cells: cells };
    }

    var words = [];
    // Determine primary direction
    var horizontal = true;
    if (placements.length > 1) {
      horizontal = sameRow;
    } else {
      // Single tile: if it has horizontal neighbors, main is horizontal; else vertical
      if (cellAt(r0, c0 - 1) || cellAt(r0, c0 + 1)) {
        horizontal = true;
      } else {
        horizontal = false;
      }
    }

    var mainWord = extractWord(r0, c0, horizontal ? 0 : 1, horizontal ? 1 : 0);
    if (mainWord) words.push(mainWord);

    // Cross words for each placed tile
    for (var i = 0; i < placements.length; i++) {
      var cw = extractWord(placements[i].r, placements[i].c, horizontal ? 1 : 0, horizontal ? 0 : 1);
      if (cw) words.push(cw);
    }

    if (words.length === 0) {
      return { valid: false, reason: 'Play must form at least one word of two or more letters.' };
    }

    var totalScore = 0;
    var invalidWords = [];
    for (var i = 0; i < words.length; i++) {
      totalScore += words[i].score;
      if (dict && !hasWord(dict, words[i].word)) {
        invalidWords.push(words[i].word);
      }
    }
    var bingo = placements.length === 7;
    if (bingo) totalScore += BINGO_BONUS;

    if (state.rules.autoCheck && invalidWords.length > 0) {
      return {
        valid: false,
        reason: 'Not in dictionary: ' + invalidWords.join(', '),
        invalidWords: invalidWords,
        words: words,
        score: totalScore,
        bingo: bingo
      };
    }

    return {
      valid: true,
      words: words,
      score: totalScore,
      bingo: bingo,
      invalidWords: invalidWords
    };
  }

  function finalizeGame(next, reason, wentOutPlayer) {
    next.finished = true;
    next.endReason = reason;
    var adjustments = [];
    if (reason === 'out' && wentOutPlayer !== undefined) {
      var bonus = 0;
      for (var i = 0; i < next.players.length; i++) {
        if (i === wentOutPlayer) continue;
        var rv = rackValue(next.players[i].rack);
        next.players[i].score -= rv;
        bonus += rv;
        adjustments.push({ player: i, delta: -rv, rackSum: rv });
      }
      next.players[wentOutPlayer].score += bonus;
      adjustments.push({ player: wentOutPlayer, delta: bonus, rackSum: 0 });
    } else {
      for (var i = 0; i < next.players.length; i++) {
        var rv = rackValue(next.players[i].rack);
        next.players[i].score -= rv;
        adjustments.push({ player: i, delta: -rv, rackSum: rv });
      }
    }
    next.finalAdjustments = adjustments;
    next.winnerOrder = next.players
      .map(function (_, idx) { return idx; })
      .sort(function (a, b) {
        return next.players[b].score - next.players[a].score;
      });
  }

  function applyPlay(state, placements, dict) {
    var check = validateMove(state, placements, dict);
    if (!check.valid) {
      return { ok: false, reason: check.reason };
    }

    var next = cloneState(state);
    var pIdx = next.turn;
    var player = next.players[pIdx];

    // Place tiles and remove from rack
    var placedNorm = placements.map(function (p) {
      var tileChar = p.tile || (p.blank ? '_' : p.letter);
      var letter = p.letter.toUpperCase();
      var blank = tileChar === '_';
      next.board[p.r][p.c] = { letter: letter, blank: blank, player: pIdx };
      var idx = player.rack.indexOf(tileChar);
      player.rack.splice(idx, 1);
      return { r: p.r, c: p.c, tile: tileChar, letter: letter, blank: blank };
    });

    // Draw replacements
    var drawCount = Math.min(7 - player.rack.length, next.bag.length);
    var drawnTiles = next.bag.splice(0, drawCount);
    for (var i = 0; i < drawnTiles.length; i++) {
      player.rack.push(drawnTiles[i]);
    }

    player.score += check.score;
    var prevScoreless = next.scorelessTurns;
    next.scorelessTurns = 0;
    next.moveNumber += 1;

    next.lastMove = {
      type: 'play',
      player: pIdx,
      placements: placedNorm,
      drawnTiles: drawnTiles,
      words: check.words,
      score: check.score,
      bingo: check.bingo,
      invalidWords: check.invalidWords,
      prevScoreless: prevScoreless,
      challengeable: !next.rules.autoCheck
    };

    if (player.rack.length === 0 && next.bag.length === 0) {
      finalizeGame(next, 'out', pIdx);
    } else {
      next.turn = (pIdx + 1) % next.players.length;
    }

    return { ok: true, state: next, result: check };
  }

  function applyPass(state) {
    if (state.finished) return { ok: false, reason: 'The game is already over.' };
    var next = cloneState(state);
    var pIdx = next.turn;
    next.scorelessTurns += 1;
    next.moveNumber += 1;
    next.lastMove = {
      type: 'pass',
      player: pIdx,
      challengeable: false
    };
    if (next.scorelessTurns >= MAX_SCORELESS) {
      finalizeGame(next, 'scoreless');
    } else {
      next.turn = (pIdx + 1) % next.players.length;
    }
    return { ok: true, state: next };
  }

  function applyExchange(state, rackIndices, rng) {
    if (state.finished) return { ok: false, reason: 'The game is already over.' };
    if (state.bag.length < MIN_BAG_EXCHANGE) {
      return { ok: false, reason: 'At least 7 tiles must remain in the bag to exchange.' };
    }
    if (!rackIndices || rackIndices.length === 0) {
      return { ok: false, reason: 'Select at least one tile to exchange.' };
    }
    var next = cloneState(state);
    var pIdx = next.turn;
    var player = next.players[pIdx];

    // Deduplicate and sort descending to splice safely
    var unique = Array.from(new Set(rackIndices)).sort(function (a, b) { return b - a; });
    for (var i = 0; i < unique.length; i++) {
      if (unique[i] < 0 || unique[i] >= player.rack.length) {
        return { ok: false, reason: 'Invalid tile selection for exchange.' };
      }
    }

    var returned = [];
    for (var i = 0; i < unique.length; i++) {
      returned.push(player.rack.splice(unique[i], 1)[0]);
    }
    var drawn = next.bag.splice(0, returned.length);
    for (var i = 0; i < drawn.length; i++) {
      player.rack.push(drawn[i]);
    }
    for (var i = 0; i < returned.length; i++) {
      next.bag.push(returned[i]);
    }
    next.bag = shuffle(next.bag, rng);

    next.scorelessTurns += 1;
    next.moveNumber += 1;
    next.lastMove = {
      type: 'exchange',
      player: pIdx,
      count: returned.length,
      challengeable: false
    };

    if (next.scorelessTurns >= MAX_SCORELESS) {
      finalizeGame(next, 'scoreless');
    } else {
      next.turn = (pIdx + 1) % next.players.length;
    }
    return { ok: true, state: next, count: returned.length };
  }

  function applyChallenge(state, dict, rng) {
    if (state.finished) return { ok: false, reason: 'The game is already over.' };
    if (state.rules.autoCheck) {
      return { ok: false, reason: 'Challenges are only available in challenge mode.' };
    }
    var lm = state.lastMove;
    if (!lm || lm.type !== 'play' || !lm.challengeable) {
      return { ok: false, reason: 'There is no recent word play to challenge.' };
    }

    var invalidWords = [];
    for (var i = 0; i < lm.words.length; i++) {
      if (!hasWord(dict, lm.words[i].word)) {
        invalidWords.push(lm.words[i].word);
      }
    }

    var next = cloneState(state);
    var challenger = next.turn;
    var offender = lm.player;

    if (invalidWords.length > 0) {
      // Challenge succeeds: undo offender's play
      var offPlayer = next.players[offender];
      offPlayer.score -= lm.score;
      // Return drawn tiles from rack to bag
      for (var i = 0; i < lm.drawnTiles.length; i++) {
        var dt = lm.drawnTiles[i];
        var idx = offPlayer.rack.indexOf(dt);
        if (idx !== -1) offPlayer.rack.splice(idx, 1);
        next.bag.push(dt);
      }
      next.bag = shuffle(next.bag, rng);
      // Remove placed tiles from board and return to offender's rack
      for (var i = 0; i < lm.placements.length; i++) {
        var pl = lm.placements[i];
        next.board[pl.r][pl.c] = null;
        offPlayer.rack.push(pl.tile);
      }
      next.scorelessTurns = lm.prevScoreless;
      next.lastMove = {
        type: 'challenge-win',
        player: challenger,
        offender: offender,
        invalidWords: invalidWords,
        challengeable: false
      };
      // Challenger keeps their turn
      return { ok: true, state: next, upheld: true, invalidWords: invalidWords };
    } else {
      // Challenge fails: challenger loses turn
      next.scorelessTurns += 1;
      next.lastMove = {
        type: 'challenge-fail',
        player: challenger,
        offender: offender,
        challengeable: false
      };
      if (next.scorelessTurns >= MAX_SCORELESS) {
        finalizeGame(next, 'scoreless');
      } else {
        next.turn = (challenger + 1) % next.players.length;
      }
      return { ok: true, state: next, upheld: false, invalidWords: [] };
    }
  }

  function unseenTiles(state, viewerIndex) {
    var counts = {};
    var keys = Object.keys(TILE_COUNTS);
    for (var i = 0; i < keys.length; i++) counts[keys[i]] = TILE_COUNTS[keys[i]];

    // Subtract board tiles
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        var cell = state.board[r][c];
        if (cell) {
          var ch = cell.blank ? '_' : cell.letter;
          counts[ch] = Math.max(0, (counts[ch] || 0) - 1);
        }
      }
    }
    // Subtract viewer's rack if specified
    if (viewerIndex !== undefined && viewerIndex !== null && state.players[viewerIndex]) {
      var rack = state.players[viewerIndex].rack;
      for (var i = 0; i < rack.length; i++) {
        counts[rack[i]] = Math.max(0, (counts[rack[i]] || 0) - 1);
      }
    }
    return counts;
  }

  var Rules = {
    SIZE: SIZE,
    CENTER: CENTER,
    BINGO_BONUS: BINGO_BONUS,
    MAX_SCORELESS: MAX_SCORELESS,
    MIN_BAG_EXCHANGE: MIN_BAG_EXCHANGE,
    TILE_COUNTS: TILE_COUNTS,
    TILE_VALUES: TILE_VALUES,
    PREMIUM: PREMIUM,
    DEFAULT_RULES: DEFAULT_RULES,
    createBag: createBag,
    createState: createState,
    cloneState: cloneState,
    isBoardEmpty: isBoardEmpty,
    tileValue: tileValue,
    rackValue: rackValue,
    hasWord: hasWord,
    validateMove: validateMove,
    applyPlay: applyPlay,
    applyPass: applyPass,
    applyExchange: applyExchange,
    applyChallenge: applyChallenge,
    unseenTiles: unseenTiles
  };

  if (typeof window !== 'undefined') window.Rules = Rules;
  if (typeof module !== 'undefined') module.exports = Rules;
})();
