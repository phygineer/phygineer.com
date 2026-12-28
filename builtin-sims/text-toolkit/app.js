// Text Toolkit: transform, format and analyse text.
(() => {
  'use strict';
  const { $, h, toast, host } = Studio;
  const words = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const perLine = (fn) => (t) => t.split('\n').map(fn).join('\n');
  const cap = (w) => w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w;
  const safe = (fn) => (t) => { try { return fn(t); } catch (e) { return `Error: ${e.message}`; } };

  const T = {
    upper: (t) => t.toUpperCase(),
    lower: (t) => t.toLowerCase(),
    title: (t) => t.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()),
    sentence: (t) => t.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_, p, c) => p + c.toUpperCase()),
    camelCase: perLine((l) => { const w = words(l); return w.map((x, i) => i === 0 ? x.toLowerCase() : cap(x)).join(''); }),
    pascalCase: perLine((l) => words(l).map(cap).join('')),
    snakeCase: perLine((l) => words(l).map((x) => x.toLowerCase()).join('_')),
    kebabCase: perLine((l) => words(l).map((x) => x.toLowerCase()).join('-')),
    constantCase: perLine((l) => words(l).map((x) => x.toUpperCase()).join('_')),
    slugify: perLine((l) => l.normalize('NFKD').replace(/[\u0300-\u036F]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')),
    trimLines: (t) => t.split('\n').map((l) => l.trim()).join('\n'),
    removeBlanks: (t) => t.split('\n').filter((l) => l.trim()).join('\n'),
    removeDups: (t) => [...new Set(t.split('\n'))].join('\n'),
    sortAZ: (t) => t.split('\n').sort((a, b) => a.localeCompare(b)).join('\n'),
    sortZA: (t) => t.split('\n').sort((a, b) => b.localeCompare(a)).join('\n'),
    naturalSort: (t) => t.split('\n').sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })).join('\n'),
    reverse: (t) => t.split('\n').reverse().join('\n'),
    shuffle: (t) => { const a = t.split('\n'); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.join('\n'); },
    addLineNums: (t) => t.split('\n').map((l, i) => `${i + 1}\t${l}`).join('\n'),
    rmLineNums: (t) => t.split('\n').map((l) => l.replace(/^\d+\t/, '')).join('\n'),
    extractEmails: (t) => [...new Set(t.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [])].join('\n') || '(none found)',
    extractURLs: (t) => [...new Set(t.match(/https?:\/\/[^\s]+/g) || [])].join('\n') || '(none found)',
    extractNums: (t) => [...new Set(t.match(/-?\d+\.?\d*/g) || [])].join('\n') || '(none found)',
    jsonFormat: safe((t) => JSON.stringify(JSON.parse(t), null, 2)),
    jsonMinify: safe((t) => JSON.stringify(JSON.parse(t))),
    b64enc: safe((t) => btoa(unescape(encodeURIComponent(t)))),
    b64dec: safe((t) => decodeURIComponent(escape(atob(t)))),
    urlEnc: (t) => encodeURIComponent(t),
    urlDec: safe((t) => decodeURIComponent(t)),
    htmlEnc: (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    htmlDec: (t) => { const d = document.createElement('textarea'); d.innerHTML = t; return d.value; },
    stripHtml: (t) => t.replace(/<[^>]*>/g, ''),
    escStr: (t) => JSON.stringify(t).slice(1, -1),
    unescStr: safe((t) => JSON.parse(`"${t}"`)),
    extractIPs: (t) => [...new Set(t.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || [])].join('\n') || '(none found)',
    jwtDecode: safe((t) => {
      const p = t.trim().split('.');
      if (p.length !== 3) throw new Error('Not a valid JWT');
      const dec = (s) => JSON.parse(decodeURIComponent(atob(s.replace(/-/g, '+').replace(/_/g, '/')).split('').map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')));
      return JSON.stringify({ header: dec(p[0]), payload: dec(p[1]) }, null, 2);
    }),
    rot13: (t) => t.replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode((c.charCodeAt(0) - b + 13) % 26 + b); }),
    reverseChars: (t) => [...t].reverse().join(''),
    compressSpaces: (t) => t.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(),
    collapseNewlines: (t) => t.replace(/\n{2,}/g, '\n'),
    stripMarkdown: (t) => t.replace(/```[\s\S]*?```/g, '').replace(/`([^`]+)`/g, '$1').replace(/^\s*#{1,6}\s+/gm, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/_(.+?)_/g, '$1').replace(/~~(.+?)~~/g, '$1').replace(/\[(.+?)\]\([^)]+\)/g, '$1').replace(/!\[[^\]]*\]\([^)]+\)/g, '').replace(/^\s*[-*+]\s+/gm, '').replace(/^\s*\d+\.\s+/gm, '').replace(/^\s*>\s?/gm, '').replace(/^-{3,}$/gm, '').replace(/^\|.+\|$/gm, '').replace(/\n{3,}/g, '\n\n').trim(),
    removeComments: (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/gm, '').replace(/^\s*#.*$/gm, '').replace(/\n{3,}/g, '\n\n').trim(),
    straightenQuotes: (t) => t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\u00A0/g, ' '),
    removePunctuation: (t) => t.replace(/[^\w\s]/g, ''),
    removeDiacritics: (t) => t.normalize('NFD').replace(/[\u0300-\u036F]/g, ''),
  };

  const ACTIONS = {
    general: [
      ['upper', 'UPPER'], ['lower', 'lower'], ['title', 'Title'], ['sentence', 'Sentence'],
      ['camelCase', 'camelCase'], ['pascalCase', 'PascalCase'], ['snakeCase', 'snake_case'], ['kebabCase', 'kebab-case'], ['constantCase', 'CONSTANT'], ['slugify', 'slugify'],
      ['trimLines', 'Trim lines'], ['removeBlanks', 'Remove blanks'], ['removeDups', 'Remove duplicates'], ['sortAZ', 'Sort A→Z'], ['sortZA', 'Sort Z→A'], ['naturalSort', 'Sort 1→9'], ['reverse', 'Reverse'], ['shuffle', 'Shuffle'], ['addLineNums', 'Add line #'], ['rmLineNums', 'Remove line #'],
      ['extractEmails', 'Emails'], ['extractURLs', 'URLs'], ['extractNums', 'Numbers'],
    ],
    dev: [
      ['jsonFormat', 'JSON format'], ['jsonMinify', 'JSON minify'], ['b64enc', 'Base64 encode'], ['b64dec', 'Base64 decode'], ['urlEnc', 'URL encode'], ['urlDec', 'URL decode'], ['htmlEnc', 'HTML encode'], ['htmlDec', 'HTML decode'],
      ['stripHtml', 'Strip HTML'], ['escStr', 'Escape'], ['unescStr', 'Unescape'], ['jwtDecode', 'JWT decode'], ['rot13', 'ROT13'], ['reverseChars', 'Reverse chars'], ['extractIPs', 'Extract IPs'],
    ],
    ai: [
      ['compressSpaces', 'Compact spaces'], ['collapseNewlines', 'Compact lines'], ['removeBlanks', 'Remove blanks'], ['removeDups', 'Remove duplicates'],
      ['stripMarkdown', 'Strip Markdown'], ['stripHtml', 'Strip HTML'], ['removeComments', 'Remove comments'], ['removePunctuation', 'Remove punctuation'],
      ['straightenQuotes', 'Straighten quotes'], ['removeDiacritics', 'Strip accents'], ['lower', 'Lowercase'], ['trimLines', 'Trim lines'],
    ],
  };

  let mode = 'general';
  const text = $('#text');

  function stats() {
    const t = text.value;
    const wordsN = t.trim() ? t.trim().split(/\s+/).length : 0;
    const rows = [
      ['Characters', t.length],
      ['Without spaces', t.replace(/\s/g, '').length],
      ['Words', wordsN],
      ['Lines', t === '' ? 0 : t.split('\n').length],
      ['Paragraphs', t.trim() ? t.trim().split(/\n\s*\n+/).length : 0],
      ['Reading time', wordsN < 30 ? '< 1 min' : `~${Math.ceil(wordsN / 200)} min`],
      ['Bytes', new TextEncoder().encode(t).length],
    ];
    $('#stats').replaceChildren(...rows.map(([k, v]) => h('div', { class: 'stat' }, h('span', { text: k }), h('b', { text: String(v) }))));
  }

  function renderActions() {
    $('#actions').replaceChildren(...ACTIONS[mode].map(([key, label]) => h('button', { type: 'button', text: label, onclick: () => { text.value = T[key](text.value); stats(); persist(); } })));
  }

  function persist() { host.keep('text', text.value); host.keep('mode', mode); }

  $('#mode').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (!v) return;
    mode = v;
    for (const btn of document.querySelectorAll('#mode button')) btn.setAttribute('aria-pressed', String(btn.dataset.v === mode));
    renderActions(); persist();
  });
  text.addEventListener('input', () => { stats(); persist(); });
  $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(text.value); toast('Copied'); } catch { toast('Copy failed', 'error'); } };
  $('#clear').onclick = () => { text.value = ''; stats(); persist(); };
  $('#do-replace').onclick = () => {
    const find = $('#find').value;
    if (!find) return;
    text.value = text.value.split(find).join($('#replace').value);
    stats(); persist();
  };
  $('#save').onclick = () => Studio.output(new Blob([text.value], { type: 'text/plain' }), 'text.txt', { document: false });

  (async () => {
    try {
      const saved = await host.recall('text');
      if (saved) text.value = saved;
      const savedMode = await host.recall('mode');
      if (savedMode && ACTIONS[savedMode]) {
        mode = savedMode;
        for (const btn of document.querySelectorAll('#mode button')) btn.setAttribute('aria-pressed', String(btn.dataset.v === mode));
      }
    } catch { /* first run */ }
    renderActions();
    stats();
  })();
})();
