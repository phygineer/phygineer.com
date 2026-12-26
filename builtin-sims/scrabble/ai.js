/*
 * Scrabble AI — lazy Trie + Appel-Jacobson anchor/cross-check move generator.
 * Three levels: 'easy', 'medium', 'hard'.
 * Supports async chunked execution so the UI never freezes.
 * Wrapped in an IIFE and published to window.AI and module.exports.
 */
(function () {
  'use strict';

  var SIZE = 15;
  var CENTER = 7;
  var ALL_LETTERS_MASK = (1 << 26) - 1;

  // Flat typed-array Trie for fast, low-GC dictionary lookup
  var trieDictRef = null;
  var trieChildren = null; // Int32Array: node * 26 + ch -> childNode (0 = none)
  var trieIsWord = null;   // Uint8Array: node -> 0/1
  var trieNodeCount = 1;
  var trieCap = 0;
  var trieReady = false;
  var trieBuildState = null; // { words, idx } for chunked building

  function allocTrie(cap) {
    trieCap = cap;
    trieChildren = new Int32Array(cap * 26);
    trieIsWord = new Uint8Array(cap);
    trieNodeCount = 1;
  }

  function growTrie() {
    var newCap = trieCap * 2;
    var nc = new Int32Array(newCap * 26);
    nc.set(trieChildren);
    var nw = new Uint8Array(newCap);
    nw.set(trieIsWord);
    trieChildren = nc;
    trieIsWord = nw;
    trieCap = newCap;
  }

  function insertWord(w) {
    var node = 0;
    for (var i = 0; i < w.length; i++) {
      var code = w.charCodeAt(i) - 65;
      if (code < 0 || code >= 26) return;
      var idx = node * 26 + code;
      var next = trieChildren[idx];
      if (next === 0) {
        if (trieNodeCount >= trieCap) growTrie();
        next = trieNodeCount++;
        trieChildren[idx] = next;
      }
      node = next;
    }
    trieIsWord[node] = 1;
  }

  function initTrieBuild(dict) {
    if (trieDictRef === dict && trieReady) return;
    if (trieDictRef === dict && trieBuildState) return;
    trieDictRef = dict;
    trieReady = false;
    var words = Array.isArray(dict) ? dict : Array.from(dict);
    allocTrie(Math.max(1024, Math.min(800000, words.length * 2)));
    trieBuildState = { words: words, idx: 0 };
  }

  function ensureTrieSync(dict) {
    initTrieBuild(dict);
    if (trieReady) return;
    var words = trieBuildState.words;
    for (var i = trieBuildState.idx; i < words.length; i++) {
      insertWord(words[i]);
    }
    trieBuildState = null;
    trieReady = true;
  }

  function yieldTick() {
    return new Promise(function (resolve) {
      setTimeout(resolve, 0);
    });
  }

  async function ensureTrieAsync(dict, shouldCancel) {
    initTrieBuild(dict);
    if (trieReady) return true;
    var CHUNK = 15000;
    while (trieBuildState && trieBuildState.idx < trieBuildState.words.length) {
      if (shouldCancel && shouldCancel()) return false;
      var end = Math.min(trieBuildState.idx + CHUNK, trieBuildState.words.length);
      var words = trieBuildState.words;
      for (var i = trieBuildState.idx; i < end; i++) {
        insertWord(words[i]);
      }
      trieBuildState.idx = end;
      if (end < words.length) {
        await yieldTick();
      }
    }
    if (shouldCancel && shouldCancel()) return false;
    trieBuildState = null;
    trieReady = true;
    return true;
  }

  function hasWordInTrie(w) {
    var node = 0;
    for (var i = 0; i < w.length; i++) {
      var code = w.charCodeAt(i) - 65;
      if (code < 0 || code >= 26) return false;
      node = trieChildren[node * 26 + code];
      if (node === 0) return false;
    }
    return trieIsWord[node] === 1;
  }

  function getRules() {
    if (typeof window !== 'undefined' && window.Rules) return window.Rules;
    if (typeof require !== 'undefined') return require('./rules.js');
    return null;
  }

  function generateMovesForBoard(board, rack, Rules, transposed) {
    var moves = [];
    var TILE_VALUES = Rules.TILE_VALUES;
    var PREMIUM = Rules.PREMIUM;

    // Check if board is empty
    var empty = true;
    for (var r = 0; r < SIZE && empty; r++) {
      for (var c = 0; c < SIZE; c++) {
        if (board[r][c]) { empty = false; break; }
      }
    }

    // Count rack tiles
    var rackCounts = new Int32Array(27); // 0..25 = A..Z, 26 = '_'
    for (var i = 0; i < rack.length; i++) {
      var ch = rack[i];
      if (ch === '_') rackCounts[26]++;
      else {
        var code = ch.charCodeAt(0) - 65;
        if (code >= 0 && code < 26) rackCounts[code]++;
      }
    }

    // Compute anchors & cross-checks for each row
    for (var r = 0; r < SIZE; r++) {
      var anchors = new Uint8Array(SIZE);
      var crossMask = new Int32Array(SIZE);
      var crossBaseScore = new Int32Array(SIZE);

      for (var c = 0; c < SIZE; c++) {
        if (board[r][c]) {
          crossMask[c] = 0;
          continue;
        }
        if (empty) {
          if (r === CENTER && c === CENTER) anchors[c] = 1;
          crossMask[c] = ALL_LETTERS_MASK;
          crossBaseScore[c] = -1;
          continue;
        }
        var hasHoriz = (c > 0 && board[r][c - 1]) || (c < SIZE - 1 && board[r][c + 1]);
        var hasUp = r > 0 && board[r - 1][c];
        var hasDown = r < SIZE - 1 && board[r + 1][c];
        if (hasHoriz || hasUp || hasDown) anchors[c] = 1;

        if (!hasUp && !hasDown) {
          crossMask[c] = ALL_LETTERS_MASK;
          crossBaseScore[c] = -1; // flag: no cross word
        } else {
          var above = '';
          var ar = r - 1;
          var cScore = 0;
          while (ar >= 0 && board[ar][c]) {
            var cellA = board[ar][c];
            above = cellA.letter + above;
            cScore += cellA.blank ? 0 : (TILE_VALUES[cellA.letter] || 0);
            ar--;
          }
          var below = '';
          var br = r + 1;
          while (br < SIZE && board[br][c]) {
            var cellB = board[br][c];
            below += cellB.letter;
            cScore += cellB.blank ? 0 : (TILE_VALUES[cellB.letter] || 0);
            br++;
          }
          var mask = 0;
          for (var code = 0; code < 26; code++) {
            var word = above + String.fromCharCode(65 + code) + below;
            if (hasWordInTrie(word)) mask |= (1 << code);
          }
          crossMask[c] = mask;
          crossBaseScore[c] = cScore;
        }
      }

      // Generate moves anchored at each anchor in row r
      for (var c = 0; c < SIZE; c++) {
        if (!anchors[c]) continue;

        var placements = [];

        function recordMove() {
          if (placements.length === 0) return;
          if (empty && placements.length < 2) return;

          // Score the move
          var startC = placements[0].c;
          while (startC > 0 && (board[r][startC - 1] || hasPlacedAt(startC - 1))) {
            startC--;
          }
          var mainScore = 0;
          var mainMult = 1;
          var crossTotal = 0;
          var col = startC;
          while (col < SIZE) {
            var pl = getPlacedAt(col);
            var bc = board[r][col];
            if (!pl && !bc) break;
            if (pl) {
              var lv = pl.blank ? 0 : (TILE_VALUES[pl.letter] || 0);
              var pr = transposed ? PREMIUM[col][r] : PREMIUM[r][col];
              var lMult = pr === 'DL' ? 2 : pr === 'TL' ? 3 : 1;
              var wMult = pr === 'DW' ? 2 : pr === 'TW' ? 3 : 1;
              mainScore += lv * lMult;
              mainMult *= wMult;
              if (crossBaseScore[col] >= 0) {
                crossTotal += (crossBaseScore[col] + lv * lMult) * wMult;
              }
            } else {
              mainScore += bc.blank ? 0 : (TILE_VALUES[bc.letter] || 0);
            }
            col++;
          }
          var total = mainScore * mainMult + crossTotal;
          if (placements.length === 7) total += Rules.BINGO_BONUS;

          var outPlacements = placements.map(function (p) {
            return transposed
              ? { r: p.c, c: r, tile: p.tile, letter: p.letter }
              : { r: r, c: p.c, tile: p.tile, letter: p.letter };
          });
          moves.push({ placements: outPlacements, score: total });
        }

        function hasPlacedAt(col) {
          for (var i = 0; i < placements.length; i++) {
            if (placements[i].c === col) return true;
          }
          return false;
        }

        function getPlacedAt(col) {
          for (var i = 0; i < placements.length; i++) {
            if (placements[i].c === col) return placements[i];
          }
          return null;
        }

        function extendRight(col, node, coveredAnchor) {
          if (col === SIZE) {
            if (coveredAnchor && trieIsWord[node] && placements.length > 0) {
              recordMove();
            }
            return;
          }
          var bc = board[r][col];
          if (!bc) {
            if (coveredAnchor && trieIsWord[node] && placements.length > 0) {
              recordMove();
            }
            var mask = crossMask[col];
            if (mask === 0) return;
            var baseIdx = node * 26;
            for (var code = 0; code < 26; code++) {
              if ((mask & (1 << code)) === 0) continue;
              var child = trieChildren[baseIdx + code];
              if (child === 0) continue;
              var letter = String.fromCharCode(65 + code);
              if (rackCounts[code] > 0) {
                rackCounts[code]--;
                placements.push({ c: col, tile: letter, letter: letter, blank: false });
                extendRight(col + 1, child, coveredAnchor || col === c);
                placements.pop();
                rackCounts[code]++;
              }
              if (rackCounts[26] > 0) {
                rackCounts[26]--;
                placements.push({ c: col, tile: '_', letter: letter, blank: true });
                extendRight(col + 1, child, coveredAnchor || col === c);
                placements.pop();
                rackCounts[26]++;
              }
            }
          } else {
            var code = bc.letter.charCodeAt(0) - 65;
            var child = trieChildren[node * 26 + code];
            if (child !== 0) {
              extendRight(col + 1, child, coveredAnchor);
            }
          }
        }

        function leftPart(partialLen, maxLen, node, startCol) {
          // Place the partial left part into placements[startCol .. c-1]
          extendRight(c, node, false);
          if (partialLen < maxLen) {
            var targetCol = startCol - 1;
            var mask = crossMask[targetCol];
            if (mask === 0) return;
            var baseIdx = node * 26;
            for (var code = 0; code < 26; code++) {
              var child = trieChildren[baseIdx + code];
              if (child === 0) continue;
              var letter = String.fromCharCode(65 + code);
              if (rackCounts[code] > 0) {
                rackCounts[code]--;
                placements.unshift({ c: targetCol, tile: letter, letter: letter, blank: false });
                // Wait: leftPart builds prefix from left-to-right in trie!
                // Using unshift wouldn't match trie order. Instead, we should build left part
                // left-to-right by knowing its length, OR simpler: only recurse if targetCol is valid.
                placements.shift();
                rackCounts[code]++;
              }
            }
          }
        }

        // Clean left-part generator: for each left-extension length L from 0..maxLeft,
        // fill columns (c - L) .. (c - 1) left-to-right following the trie!
        if (c > 0 && board[r][c - 1]) {
          // Existing tiles to the left: trace them in the trie
          var sc = c - 1;
          while (sc > 0 && board[r][sc - 1]) sc--;
          var node = 0;
          var ok = true;
          for (var col = sc; col < c; col++) {
            var code = board[r][col].letter.charCodeAt(0) - 65;
            node = trieChildren[node * 26 + code];
            if (node === 0) { ok = false; break; }
          }
          if (ok) extendRight(c, node, false);
        } else {
          var maxLeft = 0;
          var lc = c - 1;
          while (lc >= 0 && !board[r][lc] && !anchors[lc]) {
            maxLeft++;
            lc--;
          }
          maxLeft = Math.min(maxLeft, rack.length - 1);

          // Length 0 left part
          extendRight(c, 0, false);

          // Length 1..maxLeft left parts, filled left-to-right from (c - len) to (c - 1)
          for (var len = 1; len <= maxLeft; len++) {
            fillLeft(c - len, c, 0);
          }
        }

        function fillLeft(col, endCol, node) {
          if (col === endCol) {
            extendRight(c, node, false);
            return;
          }
          var mask = crossMask[col];
          if (mask === 0) return;
          var baseIdx = node * 26;
          for (var code = 0; code < 26; code++) {
            if ((mask & (1 << code)) === 0) continue;
            var child = trieChildren[baseIdx + code];
            if (child === 0) continue;
            var letter = String.fromCharCode(65 + code);
            if (rackCounts[code] > 0) {
              rackCounts[code]--;
              placements.push({ c: col, tile: letter, letter: letter, blank: false });
              fillLeft(col + 1, endCol, child);
              placements.pop();
              rackCounts[code]++;
            }
            if (rackCounts[26] > 0) {
              rackCounts[26]--;
              placements.push({ c: col, tile: '_', letter: letter, blank: true });
              fillLeft(col + 1, endCol, child);
              placements.pop();
              rackCounts[26]++;
            }
          }
        }
      }
    }
    return moves;
  }

  function transposeBoard(board) {
    var t = Array.from({ length: SIZE }, function () {
      return Array(SIZE).fill(null);
    });
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        t[c][r] = board[r][c];
      }
    }
    return t;
  }

  function generateAllMoves(state, dict) {
    var Rules = getRules();
    ensureTrieSync(dict);
    var rack = state.players[state.turn].rack;
    var horiz = generateMovesForBoard(state.board, rack, Rules, false);
    var vert = generateMovesForBoard(transposeBoard(state.board), rack, Rules, true);

    // Deduplicate by sorted placement signature
    var seen = new Set();
    var all = [];
    function addList(list) {
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        var sig = m.placements
          .map(function (p) { return p.r + ',' + p.c + ':' + p.tile + '=' + p.letter; })
          .sort()
          .join('|');
        if (!seen.has(sig)) {
          seen.add(sig);
          all.push(m);
        }
      }
    }
    addList(horiz);
    addList(vert);
    return all;
  }

  // Heuristic rack-leave evaluation for Hard AI
  var LEAVE_WEIGHTS = {
    _: 22, S: 8, E: 3.5, R: 3, T: 2.5, N: 2.5, A: 2, I: 1.5, L: 1.5, O: 1,
    D: 0.5, U: -1, C: 0, M: 0, P: 0, H: 1, Y: 0, G: -0.5, B: -1, F: -1.5,
    W: -2, K: -1.5, V: -3.5, X: 2, J: -2, Z: 1, Q: -6
  };

  function evaluateLeave(rack, placements) {
    var rem = rack.slice();
    for (var i = 0; i < placements.length; i++) {
      var idx = rem.indexOf(placements[i].tile);
      if (idx !== -1) rem.splice(idx, 1);
    }
    var val = 0;
    var vowels = 0;
    var cons = 0;
    var counts = {};
    for (var i = 0; i < rem.length; i++) {
      var ch = rem[i];
      val += LEAVE_WEIGHTS[ch] || 0;
      if (ch === 'A' || ch === 'E' || ch === 'I' || ch === 'O' || ch === 'U') vowels++;
      else if (ch !== '_') cons++;
      counts[ch] = (counts[ch] || 0) + 1;
      if (counts[ch] > 1) val -= 2.5 * (counts[ch] - 1);
    }
    if (counts.Q && !counts.U) val -= 5;
    if (rem.length >= 2) {
      var diff = Math.abs(vowels - cons);
      if (diff >= 3) val -= diff * 1.2;
    }
    return val;
  }

  function openingPenalty(board, placements, Rules) {
    // Penalize leaving an open tile adjacent to an unused TW or DW
    var penalty = 0;
    var dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (var i = 0; i < placements.length; i++) {
      var r = placements[i].r;
      var c = placements[i].c;
      for (var d = 0; d < 4; d++) {
        var nr = r + dirs[d][0];
        var nc = c + dirs[d][1];
        if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && !board[nr][nc]) {
          var pr = Rules.PREMIUM[nr][nc];
          if (pr === 'TW') penalty += 5;
          else if (pr === 'DW') penalty += 2.5;
        }
      }
    }
    return penalty;
  }

  function pickMoveFromList(state, moves, level, rng) {
    var Rules = getRules();
    var fn = rng || Math.random;
    var rack = state.players[state.turn].rack;

    if (moves.length === 0) {
      // Exchange bad tiles if bag has >= 7
      if (state.bag.length >= Rules.MIN_BAG_EXCHANGE && rack.length > 0) {
        var exIndices = [];
        for (var i = 0; i < rack.length; i++) {
          var ch = rack[i];
          if (ch === 'Q' || ch === 'V' || ch === 'W' || ch === 'J' || ch === 'K' || exIndices.length < 3) {
            if (ch !== '_') exIndices.push(i);
          }
        }
        if (exIndices.length > 0) {
          return { type: 'exchange', indices: exIndices.slice(0, Math.min(4, exIndices.length)) };
        }
      }
      return { type: 'pass' };
    }

    // Sort by score ascending
    moves.sort(function (a, b) { return a.score - b.score; });

    if (level === 'easy') {
      // Prefer shorter words and 20th-60th percentile scores
      var pool = moves.filter(function (m) {
        return !m.placements.some(function (p) { return p.tile === '_'; });
      });
      if (pool.length === 0) pool = moves;
      var lo = Math.floor(pool.length * 0.15);
      var hi = Math.max(lo + 1, Math.floor(pool.length * 0.6));
      var chosen = pool[lo + Math.floor(fn() * (hi - lo))];
      return { type: 'play', placements: chosen.placements, score: chosen.score };
    }

    if (level === 'medium') {
      // Pick from top 30%, avoiding wasting blanks for tiny scores
      var start = Math.floor(moves.length * 0.7);
      var candidates = moves.slice(start);
      var nonBlank = candidates.filter(function (m) {
        return m.score >= 16 || !m.placements.some(function (p) { return p.tile === '_'; });
      });
      var pool = nonBlank.length > 0 ? nonBlank : candidates;
      var chosen = pool[Math.floor(fn() * pool.length)];
      return { type: 'play', placements: chosen.placements, score: chosen.score };
    }

    // Hard: weigh score + rack leave - opening penalty
    var best = null;
    var bestVal = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      var val = m.score + evaluateLeave(rack, m.placements) - openingPenalty(state.board, m.placements, Rules);
      if (val > bestVal) {
        bestVal = val;
        best = m;
      }
    }
    return { type: 'play', placements: best.placements, score: best.score };
  }

  function chooseMoveSync(state, dict, level, rng) {
    var moves = generateAllMoves(state, dict);
    return pickMoveFromList(state, moves, level || 'medium', rng);
  }

  async function chooseMove(state, dict, level, options) {
    var opts = options || {};
    var ok = await ensureTrieAsync(dict, opts.shouldCancel);
    if (!ok) return null;
    if (opts.shouldCancel && opts.shouldCancel()) return null;
    await yieldTick();
    if (opts.shouldCancel && opts.shouldCancel()) return null;
    var moves = generateAllMoves(state, dict);
    if (opts.shouldCancel && opts.shouldCancel()) return null;
    return pickMoveFromList(state, moves, level || 'medium', opts.rng);
  }

  function shouldChallenge(state, dict, level, rng) {
    if (!state.lastMove || !state.lastMove.challengeable) return false;
    var Rules = getRules();
    var hasInvalid = state.lastMove.words.some(function (w) {
      return !Rules.hasWord(dict, w.word);
    });
    if (!hasInvalid) return false;
    var fn = rng || Math.random;
    if (level === 'hard') return true;
    if (level === 'medium') return fn() < 0.8;
    return fn() < 0.4;
  }

  var AI = {
    ensureTrieSync: ensureTrieSync,
    ensureTrieAsync: ensureTrieAsync,
    generateAllMoves: generateAllMoves,
    chooseMoveSync: chooseMoveSync,
    chooseMove: chooseMove,
    shouldChallenge: shouldChallenge
  };

  if (typeof window !== 'undefined') window.AI = AI;
  if (typeof module !== 'undefined') module.exports = AI;
})();
