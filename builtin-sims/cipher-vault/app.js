(function () {
  'use strict';

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const SUBSTITUTION_ALPHABET = 'PHQGIUMEAYLNOFDXJKRCVSTZWB';
  const FINAL_ALPHABET = 'MKOZWLRQETUAYDHFXSCJGBPNVI';
  const METHOD_NAMES = { caesar: 'Caesar shift', vigenere: 'Vigenère cipher', substitution: 'Substitution cipher' };
  const THEORY = {
    caesar: {
      formula: 'c ≡ p + k (mod 26)',
      copy: 'Every letter moves by the same amount. Decryption applies the opposite shift: p ≡ c − k (mod 26). The dial shows that inverse mapping directly.',
    },
    vigenere: {
      formula: 'cᵢ ≡ pᵢ + kᵢ (mod 26)',
      copy: 'A keyword supplies a different shift for each letter (A = 0, B = 1 … Z = 25), then repeats. Decryption subtracts it: pᵢ ≡ cᵢ − kᵢ (mod 26). Spaces pass through without advancing the keyword. If you know some plaintext, each key letter is kᵢ ≡ cᵢ − pᵢ (mod 26).',
    },
    substitution: {
      formula: 'c = S(p),   p = S⁻¹(c)',
      copy: 'Each plaintext letter has one ciphertext partner, so there are 26! ≈ 4 × 10²⁶ possible keys, far too many to try. Repeated words and letter frequencies expose the map instead. Assigning a letter already in use swaps the two mappings.',
    },
  };

  function letterIndex(letter) {
    return ALPHABET.indexOf(letter);
  }

  function shiftLetter(letter, amount) {
    const index = letterIndex(letter);
    if (index < 0) return letter;
    return ALPHABET[(index + amount + 26) % 26];
  }

  function caesar(text, amount) {
    return Array.from(text, (letter) => shiftLetter(letter, amount)).join('');
  }

  function vigenere(text, keyword, decrypt = false) {
    let keyIndex = 0;
    return Array.from(text, (letter) => {
      if (letterIndex(letter) < 0) return letter;
      const keyLetter = keyword[keyIndex % keyword.length];
      const amount = letterIndex(keyLetter) * (decrypt ? -1 : 1);
      keyIndex += 1;
      return shiftLetter(letter, amount);
    }).join('');
  }

  function substitute(text, alphabet = SUBSTITUTION_ALPHABET) {
    return Array.from(text, (letter) => {
      const plainIndex = letterIndex(letter);
      return plainIndex < 0 ? letter : alphabet[plainIndex];
    }).join('');
  }

  function cipherFor(plaintextLetter, alphabet = SUBSTITUTION_ALPHABET) {
    return alphabet[letterIndex(plaintextLetter)];
  }

  const LEVELS = [
    {
      kind: 'caesar',
      name: 'A Roman Seal',
      story: 'Three small notches surround the first seal. Its alphabet has been turned forward.',
      plaintext: 'THE FIRST LOCK YIELDS TO CAESAR',
      shift: 3,
      hints: ['The Roman numeral III is the important part of the seal.', 'Encryption moved every letter three places forward. Reverse that motion.', 'Set the backshift to 3.'],
    },
    {
      kind: 'caesar',
      name: 'The Unmarked Rotor',
      story: 'The second rotor carries no number. Familiar word shapes are your only reference.',
      plaintext: 'A SMALL TURN CAN REVEAL A LARGE SECRET',
      shift: 11,
      hints: ['The message opens with a one-letter word, and one-letter English words are almost always A or I.', 'The commonest ciphertext letters are L (6 times) and P (5 times). A and E are the commonest English letters.', 'L decrypts to A and P to E: the backshift is 11.'],
    },
    {
      kind: 'vigenere',
      name: 'A Repeating Word',
      story: 'This lock changes its shift from letter to letter. A small metal object supplies the repeating word.',
      plaintext: 'THREE LETTERS MAKE THIS LOCK STRONGER',
      key: 'KEY',
      hints: ['The key has three letters and is something used to open a lock.', 'Enter the object named in the introduction, not its shape or material.', 'The keyword is KEY.'],
    },
    {
      kind: 'vigenere',
      name: 'The Known Opening',
      story: 'A longer keyword guards the archive. You know the transmission begins with the letters THE FI…',
      plaintext: 'THE FIRST ORBIT CARRIES US HOME',
      key: 'ORBIT',
      crib: 'THEFI',
      hints: ['Subtract each known plaintext letter from its ciphertext partner, counting A = 0. The five differences are the keyword letters.', 'First letter: ciphertext H (7) minus plaintext T (19) is −12 ≡ 14 (mod 26), which is O. Repeat for the next four letters.', 'The five-letter keyword is ORBIT.'],
    },
    {
      kind: 'substitution',
      name: 'The Scrambled Alphabet',
      story: 'Every letter now has a different partner. The opening word THE supplies your first three pairs.',
      plaintext: 'THE HUMAN MIND IS THE FINEST DECODER EVER MADE',
      crib: 'THE',
      hints: ['Repeated three-letter words are often THE, AND, or FOR. The known pairs will confirm them.', 'DECODER has a distinctive repeated pattern. Match its D, E, C, O, and R shapes.', `Ciphertext ${cipherFor('F')} represents plaintext F. The word FINEST may now be easier to spot.`],
    },
    {
      kind: 'substitution',
      name: 'The Final Ledger',
      story: 'The last lock uses a new letter map, different from the previous lock. Its opening word is CIPHER.',
      plaintext: 'CIPHER SOLVERS FIND PATTERNS WHERE OTHERS SEE ONLY NOISE',
      crib: 'CIPHER',
      alphabet: FINAL_ALPHABET,
      hints: ['The opening gives you C, I, P, H, E and R. E is the commonest letter in this message, so those pairs already decode a lot. Read the partly decoded words for shapes.', 'Use the repeated shapes in SOLVERS and PATTERNS. Their shared letters cross-check one another.', `Ciphertext ${cipherFor('S', FINAL_ALPHABET)} represents plaintext S and ${cipherFor('O', FINAL_ALPHABET)} represents O.`],
    },
  ].map((level) => ({
    ...level,
    ciphertext: level.kind === 'caesar'
      ? caesar(level.plaintext, level.shift)
      : level.kind === 'vigenere'
        ? vigenere(level.plaintext, level.key)
        : substitute(level.plaintext, level.alphabet),
  }));

  const ids = [
    'console', 'lock-label', 'reset', 'next', 'method-tag', 'ciphertext', 'plaintext',
    'caesar-panel', 'vigenere-panel', 'substitution-panel', 'dial', 'dial-outer', 'dial-inner',
    'dial-value', 'caesar-shift', 'shift-output', 'shift-minus', 'shift-plus', 'vigenere-key',
    'vigenere-crib', 'key-stream', 'sub-instruction', 'sub-crib', 'mapping-grid', 'sub-selected',
    'alphabet-keyboard', 'test-key', 'message', 'result', 'result-title', 'result-copy',
    'result-score', 'result-button', 'level-name', 'level-story', 'locks-open', 'hints-used',
    'attempts', 'level-list', 'level-detail', 'hint', 'hint-text', 'theory-title',
    'theory-formula', 'theory-copy',
  ];
  const ui = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));

  let levelIndex = 0;
  let level = LEVELS[0];
  let caesarShift = 0;
  let keyword = '';
  let mapping = {};
  let fixed = {};
  let selectedCipher = 'A';
  let highestUnlocked = 0;
  let completed = LEVELS.map(() => null);
  let totalHints = 0;
  let totalAttempts = 0;
  let levelHints = 0;
  let levelAttempts = 0;
  let solved = false;

  function setMessage(text, tone = 'info') {
    ui.message.textContent = text;
    ui.message.dataset.tone = tone;
  }

  function buildStaticControls() {
    for (const target of [ui['dial-outer'], ui['dial-inner']]) {
      Array.from(ALPHABET).forEach((letter, index) => {
        const span = document.createElement('span');
        span.className = 'dial-letter';
        span.style.setProperty('--i', index);
        span.textContent = letter;
        target.appendChild(span);
      });
    }

    LEVELS.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `level-${index}`;
      button.addEventListener('click', () => loadLevel(index));
      ui['level-list'].appendChild(button);
    });

    Array.from(ALPHABET).forEach((cipher) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mapping-chip';
      button.dataset.cipher = cipher;
      button.addEventListener('click', () => selectCipher(cipher));
      ui['mapping-grid'].appendChild(button);
    });

    Array.from(ALPHABET).forEach((plain) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.plain = plain;
      button.textContent = plain;
      button.setAttribute('aria-label', `Assign plaintext ${plain}`);
      button.addEventListener('click', () => assignLetter(plain));
      ui['alphabet-keyboard'].appendChild(button);
    });
  }

  function knownPairs(item) {
    if (!item.crib || item.kind !== 'substitution') return {};
    const cipherLetters = item.ciphertext.replace(/[^A-Z]/g, '');
    const pairs = {};
    Array.from(item.crib).forEach((plain, index) => {
      pairs[cipherLetters[index]] = plain;
    });
    return pairs;
  }

  function currentPlaintext() {
    if (level.kind === 'caesar') return caesar(level.ciphertext, -caesarShift);
    if (level.kind === 'vigenere') {
      if (!keyword) return level.ciphertext.replace(/[A-Z]/g, '·');
      return vigenere(level.ciphertext, keyword, true);
    }
    return Array.from(level.ciphertext, (letter) => letterIndex(letter) < 0 ? letter : mapping[letter] || '·').join('');
  }

  function renderCiphertext() {
    ui.ciphertext.replaceChildren();
    if (level.kind !== 'substitution') {
      ui.ciphertext.textContent = level.ciphertext;
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const letter of level.ciphertext) {
      if (letterIndex(letter) < 0) {
        fragment.appendChild(document.createTextNode(letter));
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cipher-char';
      button.dataset.cipher = letter;
      button.textContent = letter;
      button.setAttribute('aria-label', `Select ciphertext ${letter}`);
      button.addEventListener('click', () => selectCipher(letter));
      fragment.appendChild(button);
    }
    ui.ciphertext.appendChild(fragment);
  }

  function updateSelectedCipher() {
    ui['sub-selected'].textContent = `${selectedCipher} selected`;
    ui.ciphertext.querySelectorAll('.cipher-char').forEach((button) => {
      button.classList.toggle('selected', button.dataset.cipher === selectedCipher);
    });
    ui['mapping-grid'].querySelectorAll('.mapping-chip').forEach((button) => {
      const active = button.dataset.cipher === selectedCipher;
      button.classList.toggle('selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function updateSubstitutionUI() {
    ui['mapping-grid'].querySelectorAll('.mapping-chip').forEach((button) => {
      const cipher = button.dataset.cipher;
      const isFixed = Boolean(fixed[cipher]);
      button.innerHTML = `<strong>${cipher}</strong> → ${mapping[cipher] || '?'}`;
      button.classList.toggle('fixed', isFixed);
      button.dataset.fixed = String(isFixed);
      button.title = isFixed ? `Known pair: ${cipher} → ${fixed[cipher]}` : `Select ciphertext ${cipher}`;
      button.setAttribute('aria-label', `Ciphertext ${cipher} maps to ${mapping[cipher] || 'unknown'}${isFixed ? ', known pair' : ''}`);
    });
    updateSelectedCipher();
  }

  function updateKeyStream() {
    ui['key-stream'].replaceChildren();
    const cipherLetters = level.ciphertext.replace(/[^A-Z]/g, '').slice(0, 20);
    const decodedLetters = currentPlaintext().replace(/[^A-Z·]/g, '');
    Array.from(cipherLetters).forEach((cipher, index) => {
      const column = document.createElement('div');
      column.className = 'key-column';
      const key = keyword ? keyword[index % keyword.length] : '·';
      for (const [className, value] of [['', cipher], ['key-letter', key], ['result-letter', decodedLetters[index]]]) {
        const span = document.createElement('span');
        span.className = className;
        span.textContent = value;
        column.appendChild(span);
      }
      ui['key-stream'].appendChild(column);
    });
  }

  function updateDecryption() {
    ui.plaintext.textContent = currentPlaintext();
    if (level.kind === 'caesar') {
      ui['caesar-shift'].value = String(caesarShift);
      ui['shift-output'].textContent = `${caesarShift} ${caesarShift === 1 ? 'place' : 'places'}`;
      ui.dial.style.setProperty('--shift', caesarShift);
      ui['dial-value'].textContent = `−${caesarShift}`;
    } else if (level.kind === 'vigenere') {
      updateKeyStream();
    } else {
      updateSubstitutionUI();
    }
  }

  function updateStats() {
    ui['locks-open'].textContent = `${completed.filter(Boolean).length} / ${LEVELS.length}`;
    ui['hints-used'].textContent = String(totalHints);
    ui.attempts.textContent = String(totalAttempts);
  }

  function updateLevelUI() {
    ui['lock-label'].textContent = `Lock ${levelIndex + 1} / ${LEVELS.length}`;
    ui['level-name'].textContent = level.name;
    ui['level-story'].textContent = level.story;
    ui['method-tag'].textContent = METHOD_NAMES[level.kind];
    ui['theory-title'].textContent = METHOD_NAMES[level.kind];
    ui['theory-formula'].textContent = THEORY[level.kind].formula;
    ui['theory-copy'].textContent = THEORY[level.kind].copy;
    ui.next.disabled = levelIndex >= LEVELS.length - 1 || levelIndex + 1 > highestUnlocked;
    ui['level-detail'].textContent = `${METHOD_NAMES[level.kind]} · ${completed[levelIndex] ? 'Opened' : 'Unopened'}`;

    LEVELS.forEach((item, index) => {
      const button = document.getElementById(`level-${index}`);
      const locked = index > highestUnlocked;
      button.disabled = locked;
      button.classList.toggle('active', index === levelIndex);
      button.classList.toggle('complete', Boolean(completed[index]));
      button.setAttribute('aria-current', index === levelIndex ? 'step' : 'false');
      button.setAttribute('aria-label', `Lock ${index + 1}: ${item.name}${locked ? ', locked' : completed[index] ? ', opened' : ''}`);
      button.textContent = locked ? '·' : completed[index] ? '✓' : String(index + 1);
      button.title = item.name;
    });
  }

  function defaultMessage() {
    if (level.kind === 'caesar') return 'Turn the dial until the intercepted message makes sense.';
    if (level.kind === 'vigenere') return 'Enter a keyword to reveal the repeating shifts.';
    return 'Select a ciphertext letter above or in the map, then assign its plaintext partner.';
  }

  function loadLevel(index) {
    if (index > highestUnlocked || index < 0 || index >= LEVELS.length) return;
    levelIndex = index;
    level = LEVELS[index];
    caesarShift = 0;
    keyword = '';
    ui['vigenere-key'].value = '';
    fixed = knownPairs(level);
    mapping = Object.fromEntries(Array.from(ALPHABET, (letter) => [letter, fixed[letter] || '']));
    selectedCipher = level.ciphertext.match(/[A-Z]/)?.[0] || 'A';
    levelHints = 0;
    levelAttempts = 0;
    solved = false;
    ui.result.hidden = true;
    ui['caesar-panel'].hidden = level.kind !== 'caesar';
    ui['vigenere-panel'].hidden = level.kind !== 'vigenere';
    ui['substitution-panel'].hidden = level.kind !== 'substitution';
    ui['vigenere-crib'].innerHTML = level.crib ? `Known opening letters: <strong>${level.crib}</strong>` : 'The keyword repeats across letters only. Case and spaces do not affect it.';
    ui['sub-crib'].innerHTML = level.crib ? `Known opening: <strong>${level.crib}</strong> · brass-underlined pairs are fixed.` : '';
    ui.hint.disabled = false;
    ui.hint.textContent = 'Show a hint';
    ui['hint-text'].textContent = 'Hints start with a method and become more specific.';
    renderCiphertext();
    updateDecryption();
    updateLevelUI();
    updateStats();
    setMessage(defaultMessage());
  }

  function setCaesarShift(value) {
    if (solved) return;
    caesarShift = ((value % 26) + 26) % 26;
    updateDecryption();
  }

  function selectCipher(cipher) {
    if (level.kind !== 'substitution' || solved) return;
    selectedCipher = cipher;
    updateSelectedCipher();
  }

  function assignLetter(plain) {
    if (level.kind !== 'substitution' || solved) return;
    if (fixed[selectedCipher]) {
      setMessage(`${selectedCipher} → ${fixed[selectedCipher]} is a known pair. Select an open pair to edit.`);
      return;
    }
    const fixedOwner = Object.keys(fixed).find((cipher) => fixed[cipher] === plain);
    if (fixedOwner) {
      setMessage(`${plain} already belongs to the known pair ${fixedOwner} → ${plain}.`, 'error');
      return;
    }

    const previous = mapping[selectedCipher];
    const other = Array.from(ALPHABET).find((cipher) => cipher !== selectedCipher && mapping[cipher] === plain);
    mapping[selectedCipher] = plain;
    if (other) mapping[other] = previous || '';
    updateDecryption();

    if (other) setMessage(`${selectedCipher} → ${plain}. The previous partners were swapped to keep the map one-to-one.`);
    else setMessage(`${selectedCipher} → ${plain}. Continue with another ciphertext letter.`);

    if (!other) {
      const start = letterIndex(selectedCipher);
      for (let step = 1; step <= 26; step += 1) {
        const candidate = ALPHABET[(start + step) % 26];
        if (!mapping[candidate] && !fixed[candidate]) {
          selectedCipher = candidate;
          break;
        }
      }
    }
    updateSelectedCipher();
  }

  function clearSelectedMapping() {
    if (level.kind !== 'substitution' || solved || fixed[selectedCipher]) return;
    mapping[selectedCipher] = '';
    updateDecryption();
    setMessage(`${selectedCipher} is unassigned.`);
  }

  function rejectKey() {
    const decoded = currentPlaintext();
    if (decoded.includes('·')) setMessage('Some letters are still unknown. Complete the key before testing the lock.', 'error');
    else setMessage('The lock rejects this reading. Adjust the key and look for familiar words.', 'error');
    ui.console.classList.remove('reject');
    void ui.console.offsetWidth;
    ui.console.classList.add('reject');
  }

  function completeLevel() {
    solved = true;
    highestUnlocked = Math.max(highestUnlocked, Math.min(LEVELS.length - 1, levelIndex + 1));
    const previous = completed[levelIndex];
    completed[levelIndex] = {
      attempts: previous ? Math.min(previous.attempts, levelAttempts) : levelAttempts,
      hints: previous ? Math.min(previous.hints, levelHints) : levelHints,
    };
    const finalLock = levelIndex === LEVELS.length - 1;
    ui['result-title'].textContent = finalLock ? 'Cipher Vault open' : 'Lock opened';
    ui['result-copy'].textContent = `“${level.plaintext}”`;
    ui['result-score'].textContent = finalLock
      ? `${LEVELS.length} locks · ${totalAttempts} attempts · ${totalHints} hints`
      : `${levelAttempts} ${levelAttempts === 1 ? 'attempt' : 'attempts'} · ${levelHints} ${levelHints === 1 ? 'hint' : 'hints'}`;
    ui['result-button'].textContent = finalLock ? 'Play again' : 'Next lock';
    ui.result.hidden = false;
    setMessage(finalLock ? 'Every lock is open. You are a cryptographer.' : `${level.name} is open. The next seal is ready.`, 'success');
    updateLevelUI();
    updateStats();
    ui['result-button'].focus();
  }

  function testKey() {
    if (solved) return;
    levelAttempts += 1;
    totalAttempts += 1;
    if (currentPlaintext() === level.plaintext) completeLevel();
    else rejectKey();
    updateStats();
  }

  function restartCampaign() {
    highestUnlocked = 0;
    completed = LEVELS.map(() => null);
    totalHints = 0;
    totalAttempts = 0;
    loadLevel(0);
  }

  ui['caesar-shift'].addEventListener('input', () => setCaesarShift(Number(ui['caesar-shift'].value)));
  ui['shift-minus'].addEventListener('click', () => setCaesarShift(caesarShift - 1));
  ui['shift-plus'].addEventListener('click', () => setCaesarShift(caesarShift + 1));
  ui['vigenere-key'].addEventListener('input', () => {
    const clean = ui['vigenere-key'].value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 12);
    ui['vigenere-key'].value = clean;
    keyword = clean;
    updateDecryption();
  });
  ui['test-key'].addEventListener('click', testKey);
  ui.reset.addEventListener('click', () => loadLevel(levelIndex));
  ui.next.addEventListener('click', () => loadLevel(levelIndex + 1));
  ui['result-button'].addEventListener('click', () => {
    if (levelIndex === LEVELS.length - 1) restartCampaign();
    else loadLevel(levelIndex + 1);
  });
  ui.hint.addEventListener('click', () => {
    if (levelHints >= level.hints.length) return;
    ui['hint-text'].textContent = level.hints[levelHints];
    levelHints += 1;
    totalHints += 1;
    updateStats();
    if (levelHints === level.hints.length) {
      ui.hint.textContent = 'All hints shown';
      ui.hint.disabled = true;
    } else {
      ui.hint.textContent = 'Show a stronger hint';
    }
  });

  document.addEventListener('keydown', (event) => {
    if (level.kind !== 'substitution' || solved || event.ctrlKey || event.metaKey || event.altKey) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    if (/^[a-z]$/i.test(event.key)) {
      event.preventDefault();
      assignLetter(event.key.toUpperCase());
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      clearSelectedMapping();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      selectCipher(ALPHABET[(letterIndex(selectedCipher) + direction + 26) % 26]);
    }
  });

  buildStaticControls();
  loadLevel(0);
})();
