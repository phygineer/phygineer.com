// Date & Time: clocks, parsing, conversion, calculation and countdowns.
(() => {
  'use strict';
  const { $, h, toast } = Studio;
  const ZONES = ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Sao_Paulo', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland', 'Africa/Johannesburg'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const pad = (n) => String(n).padStart(2, '0');
  const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const isoTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const localDT = (d = new Date()) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  let tab = 'now', frozen = false, frozenAt = new Date(), now = new Date(), countTo = '';

  function copy(v) { navigator.clipboard.writeText(String(v)).then(() => toast('Copied')).catch(() => toast('Copy failed', 'error')); }
  function rows(list) {
    return h('div', { class: 'rows' }, ...list.map(([label, value]) => h('div', { class: 'row' }, h('span', { text: label }), h('b', { text: String(value) }), h('button', { class: 'btn sm', type: 'button', text: 'Copy', onclick: () => copy(value) }))));
  }
  function parseAny(s) {
    if (!s.trim()) return null;
    const d = new Date(s);
    if (!isNaN(d.getTime())) return d;
    const n = Number(s.trim().replace(/[,_]/g, ''));
    if (!isNaN(n)) return new Date(n > 1e11 ? n : n * 1000);
    return null;
  }
  function isoWeek(d) {
    const dt = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = dt.getUTCDay() || 7;
    dt.setUTCDate(dt.getUTCDate() + 4 - day);
    return Math.ceil((((dt.getTime() - Date.UTC(dt.getUTCFullYear(), 0, 1)) / 86400000) + 1) / 7);
  }
  function dayOfYear(d) { return Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400000); }
  function fmtInTZ(d, tz) {
    try { return d.toLocaleString(undefined, { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'short' }); }
    catch { return 'Invalid zone'; }
  }
  function dateDiff(a, b) {
    const ms = Math.abs(b - a);
    return [
      [Math.floor(ms / 86400000), 'days'],
      [Math.floor(ms / 3600000), 'hours'],
      [Math.floor(ms / 60000), 'minutes'],
      [Math.floor(ms / 1000), 'seconds'],
    ];
  }

  function render() {
    const display = frozen ? frozenAt : now;
    const stage = $('#stage');
    if (tab === 'now') {
      stage.replaceChildren(h('div', { class: 'card' },
        h('h2', { text: 'Current date and time' }),
        h('div', { class: 'clock', text: display.toLocaleString() }),
        h('button', { class: 'btn', type: 'button', text: frozen ? 'Resume' : 'Freeze', onclick: () => { if (!frozen) frozenAt = now; frozen = !frozen; render(); } }),
        rows([
          ['ISO 8601', display.toISOString()],
          ['Local', display.toLocaleString()],
          ['UTC', display.toUTCString()],
          ['YYYY-MM-DD', isoDate(display)],
          ['HH:MM:SS', isoTime(display)],
          ['Unix seconds', Math.floor(display.getTime() / 1000)],
          ['Unix milliseconds', display.getTime()],
          ['Day of week', DAYS[display.getDay()]],
          ['ISO week', `W${pad(isoWeek(display))} ${display.getFullYear()}`],
          ['Day of year', dayOfYear(display)],
          ['Timezone', Intl.DateTimeFormat().resolvedOptions().timeZone],
        ]),
      ));
    } else if (tab === 'parse') {
      const input = h('input', { class: 'input', id: 'parse', placeholder: 'ISO 8601, a date string, or a Unix timestamp' });
      const out = h('div');
      const go = () => {
        const d = parseAny(input.value);
        out.replaceChildren(d ? rows([['ISO 8601', d.toISOString()], ['Local', d.toLocaleString()], ['UTC', d.toUTCString()], ['Unix seconds', Math.floor(d.getTime() / 1000)]]) : h('p', { class: 'hint', text: input.value ? 'Could not parse this date' : '' }));
      };
      input.addEventListener('input', go);
      stage.replaceChildren(h('div', { class: 'card' }, h('h2', { text: 'Parse and format' }), input, out));
    } else if (tab === 'convert') {
      const ts = h('input', { class: 'input', placeholder: 'Unix timestamp' });
      const tsOut = h('div');
      ts.addEventListener('input', () => {
        const n = Number(ts.value.trim());
        const d = ts.value.trim() && !isNaN(n) ? new Date(n > 1e11 ? n : n * 1000) : null;
        tsOut.replaceChildren(d && !isNaN(d) ? rows([['ISO 8601', d.toISOString()], ['Local', d.toLocaleString()]]) : '');
      });
      const dt = h('input', { class: 'input', type: 'datetime-local', value: localDT() });
      const zones = h('div', { class: 'rows' });
      const paintZones = () => {
        const d = new Date(dt.value);
        zones.replaceChildren(...ZONES.map((tz) => h('div', { class: 'row' }, h('span', { text: tz }), h('b', { text: fmtInTZ(d, tz) }), h('button', { class: 'btn sm', type: 'button', text: 'Copy', onclick: () => copy(fmtInTZ(d, tz)) }))));
      };
      dt.addEventListener('input', paintZones);
      paintZones();
      stage.replaceChildren(
        h('div', { class: 'card' }, h('h2', { text: 'Timestamp to date' }), ts, tsOut),
        h('div', { class: 'card' }, h('h2', { text: 'Time zones' }), dt, zones),
      );
    } else if (tab === 'calculate') {
      const a = h('input', { class: 'input', type: 'datetime-local', value: localDT(new Date(now.getTime() - 86400000 * 7)) });
      const b = h('input', { class: 'input', type: 'datetime-local', value: localDT() });
      const diff = h('div', { class: 'cards' });
      const paint = () => {
        const da = new Date(a.value), db = new Date(b.value);
        diff.replaceChildren(...(isNaN(da) || isNaN(db) ? [] : dateDiff(da, db).map(([n, label]) => h('div', { class: 'mini' }, h('b', { text: String(n) }), h('span', { text: label })))));
      };
      a.addEventListener('input', paint); b.addEventListener('input', paint); paint();
      const base = h('input', { class: 'input', type: 'datetime-local', value: localDT() });
      const amt = h('input', { class: 'input', type: 'number', value: '7' });
      const unit = h('select', { class: 'input' }, ...['seconds', 'minutes', 'hours', 'days', 'weeks'].map((u) => h('option', { value: u, text: u })));
      const added = h('p', { class: 'hint' });
      const paintAdd = () => {
        const d = new Date(base.value), n = Number(amt.value);
        if (isNaN(d) || isNaN(n)) { added.textContent = ''; return; }
        const mul = { seconds: 1000, minutes: 60000, hours: 3600000, days: 86400000, weeks: 604800000 }[unit.value];
        added.textContent = new Date(d.getTime() + n * mul).toLocaleString();
      };
      for (const el of [base, amt, unit]) el.addEventListener('input', paintAdd);
      paintAdd();
      stage.replaceChildren(
        h('div', { class: 'card' }, h('h2', { text: 'Difference' }), h('div', { class: 'grid2' }, a, b), diff),
        h('div', { class: 'card' }, h('h2', { text: 'Add or subtract' }), h('div', { class: 'grid2' }, base, amt), unit, added),
      );
    } else {
      const input = h('input', { class: 'input', type: 'datetime-local', value: countTo || localDT(new Date(now.getTime() + 3600000)) });
      const out = h('div', { class: 'clock' });
      const paint = () => {
        countTo = input.value;
        const d = new Date(input.value);
        if (isNaN(d)) { out.textContent = ''; return; }
        const ms = d - now;
        const sign = ms < 0 ? '-' : '';
        const s = Math.floor(Math.abs(ms) / 1000);
        out.textContent = `${sign}${Math.floor(s / 86400)}d ${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
      };
      input.addEventListener('input', paint); paint();
      stage.replaceChildren(h('div', { class: 'card' }, h('h2', { text: 'Countdown' }), input, out));
    }
  }

  $('#tabs').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (!v) return;
    tab = v;
    for (const btn of document.querySelectorAll('#tabs button')) btn.setAttribute('aria-pressed', String(btn.dataset.v === tab));
    render();
  });
  setInterval(() => {
    now = new Date();
    if (tab === 'now' && !frozen) render();
    if (tab === 'countdown') {
      const clock = document.querySelector('.clock');
      const input = document.querySelector('#stage input[type="datetime-local"]');
      if (!clock || !input) return;
      const d = new Date(input.value);
      if (isNaN(d)) return;
      const ms = d - now, sign = ms < 0 ? '-' : '', s = Math.floor(Math.abs(ms) / 1000);
      clock.textContent = `${sign}${Math.floor(s / 86400)}d ${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
    }
  }, 1000);
  render();
})();
