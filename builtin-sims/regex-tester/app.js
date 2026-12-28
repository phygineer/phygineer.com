// Regex Tester: live matching, replace and a pattern cheatsheet.
(() => {
  'use strict';
  const { $, $$, h, toast, host } = Studio;
  const FLAGS = [['g', 'Global'], ['i', 'Ignore case'], ['m', 'Multiline'], ['s', 'Dot all'], ['u', 'Unicode'], ['y', 'Sticky']];
  const CHEAT = [
    ['Email', '[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}', 'g', 'Simple email address'],
    ['URL', 'https?:\\/\\/[^\\s<>"{}|\\^`\\[\\]]+', 'gi', 'HTTP or HTTPS URL'],
    ['IPv4', '\\b(?:(?:25[0-5]|2[0-4]\\d|[01]?\\d\\d?)\\.){3}(?:25[0-5]|2[0-4]\\d|[01]?\\d\\d?)\\b', 'g', 'Strict IPv4 address'],
    ['UUID', '\\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\b', 'g', 'GUID or UUID'],
    ['ISO date', '\\b\\d{4}-\\d{2}-\\d{2}\\b', 'g', 'YYYY-MM-DD'],
    ['Hex colour', '#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\\b', 'g', '3 or 6 digit hex colour'],
    ['Whole words', '\\b\\w+\\b', 'g', 'Any complete word'],
    ['Duplicate spaces', ' {2,}', 'g', 'Two or more spaces'],
    ['Empty lines', '^\\s*$', 'gm', 'Lines with only whitespace'],
    ['US phone', '\\b(?:\\+1[-\\s]?)?\\(?\\d{3}\\)?[-.\\s]?\\d{3}[-.\\s]?\\d{4}\\b', 'g', 'US or Canada phone'],
    ['JSON key', '"((?:\\\\.|[^"\\\\])*)"\\s*:', 'g', 'Property names in JSON'],
    ['HTML tag', '<\\/?[a-zA-Z][^>]*>', 'g', 'Any HTML tag'],
    ['Hashtag', '#[A-Za-z0-9_]+', 'g', 'Social hashtag'],
    ['Repeated word', '\\b(\\w+)\\s+\\1\\b', 'gi', 'Same word twice in a row'],
    ['Slug', '^[a-z0-9]+(?:-[a-z0-9]+)*$', '', 'URL-friendly slug'],
  ];

  function run() {
    const pattern = $('#pattern').value;
    const flags = $('#flags').value.replace(/[^gimsuy]/g, '');
    $('#flags').value = flags;
    const text = $('#text').value;
    const error = $('#error');
    let re;
    try { re = new RegExp(pattern || '(?:)', flags); }
    catch (e) {
      error.hidden = false; error.textContent = e.message;
      $('#highlight').textContent = text; $('#matches').replaceChildren(); $('#count').textContent = 'Invalid pattern'; $('#replaced').textContent = '';
      return;
    }
    error.hidden = true;
    const matches = [];
    if (flags.includes('g') || flags.includes('y')) {
      let m, guard = 0;
      while ((m = re.exec(text)) && guard++ < 1000) {
        matches.push(m);
        if (m[0] === '') re.lastIndex++;
      }
    } else {
      const m = re.exec(text);
      if (m) matches.push(m);
    }
    $('#count').textContent = `${matches.length} match${matches.length === 1 ? '' : 'es'}`;
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const m of matches) {
      if (m.index > at) frag.append(text.slice(at, m.index));
      frag.append(h('mark', { text: m[0] || '∅' }));
      at = m.index + m[0].length;
    }
    frag.append(text.slice(at));
    $('#highlight').replaceChildren(frag);
    $('#matches').replaceChildren(...matches.slice(0, 50).map((m, i) => h('div', { class: 'match' }, h('b', { text: `#${i + 1} ${m[0] || '(empty)'}` }), h('small', { text: `index ${m.index}${m.length > 1 ? ' · groups ' + m.slice(1).map((g) => g ?? '').join(', ') : ''}` }))));
    try { $('#replaced').textContent = text.replace(re, $('#replace').value); }
    catch (e) { $('#replaced').textContent = e.message; }
    persist();
  }

  function persist() {
    host.keep('pattern', $('#pattern').value);
    host.keep('flags', $('#flags').value);
    host.keep('text', $('#text').value);
    host.keep('replace', $('#replace').value);
  }

  function renderFlags() {
    const flags = $('#flags').value;
    $('#flag-chips').replaceChildren(...FLAGS.map(([ch, label]) => h('button', { type: 'button', text: `${ch} ${label}`, 'aria-pressed': flags.includes(ch) ? 'true' : 'false', onclick: () => {
      $('#flags').value = flags.includes(ch) ? flags.replace(ch, '') : flags + ch;
      renderFlags(); run();
    } })));
  }

  function renderCheat() {
    const q = $('#cheat-q').value.trim().toLowerCase();
    $('#cheat').replaceChildren(...CHEAT.filter((row) => !q || row.join(' ').toLowerCase().includes(q)).map(([name, pattern, flags, description]) => {
      const btn = h('button', { type: 'button' }, h('b', { text: name }), h('small', { text: description }));
      btn.onclick = () => { $('#pattern').value = pattern; $('#flags').value = flags; renderFlags(); run(); };
      return btn;
    }));
  }

  for (const id of ['pattern', 'flags', 'text', 'replace']) $(`#${id}`).addEventListener('input', () => { if (id === 'flags') renderFlags(); run(); });
  $('#cheat-q').addEventListener('input', renderCheat);
  $('#copy-pattern').onclick = async () => { try { await navigator.clipboard.writeText(`/${$('#pattern').value}/${$('#flags').value}`); toast('Copied'); } catch { toast('Copy failed', 'error'); } };

  (async () => {
    try {
      for (const key of ['pattern', 'flags', 'text', 'replace']) {
        const v = await host.recall(key);
        if (v != null) $(`#${key}`).value = v;
      }
    } catch { /* first run */ }
    renderFlags();
    renderCheat();
    run();
  })();
})();
