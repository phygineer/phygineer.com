/*
 * Illustrated rules for games. Classic script, exposes window.GameHelp.
 *
 *   GameHelp.init({ en: { title, steps: [{ art, title, text }] }, hi: { ... } })
 *
 * `steps` may be a function, so the pages can follow the house rules in play. Any element with
 * data-help opens the guide. New players see it once; the game underneath keeps its state.
 */
(function () {
  'use strict';
  const UI = {
    en: { open: 'How to play', skip: 'Skip', back: 'Back', next: 'Next', done: 'Got it', step: 'Step' },
    hi: { open: 'कैसे खेलें', skip: 'छोड़ें', back: 'पीछे', next: 'आगे', done: 'समझ गया', step: 'चरण' },
  };
  // On the desktop the window already carries the game's name.
  if (window.parent !== window) document.documentElement.dataset.desk = '';
  const CSS = `
html[data-desk] :is(.setup, .menu-card) h1{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.gh{border:1px solid var(--border);border-radius:20px;padding:0;width:min(430px,calc(100vw - 24px));max-height:calc(100dvh - 24px);background:var(--surface);color:var(--text);font-family:var(--sans);box-shadow:0 24px 70px #0008}
.gh::backdrop{background:#0009}
.gh-top{display:flex;align-items:center;gap:10px;padding:14px 16px 10px}
.gh-top h2{flex:1;margin:0;font-size:16px;font-weight:650}
.gh-lang{display:flex;border:1px solid var(--border);border-radius:999px;overflow:hidden}
.gh .gh-lang button{border:0;border-radius:0;background:none;color:var(--muted);padding:5px 11px;min-height:0;min-width:0;font-size:12.5px;cursor:pointer}
.gh .gh-lang button[aria-pressed=true]{background:var(--surface-3,#8883);color:var(--text)}
.gh-art{margin:0 16px;border-radius:14px;overflow:hidden;background:#26241f}
.gh-art svg{display:block;width:100%;height:auto}
.gh-body{padding:14px 18px 4px;min-height:104px}
.gh-body h3{margin:0 0 6px;font-size:17px;font-weight:650}
.gh-body p{margin:0;font-size:14.5px;line-height:1.55;color:var(--muted)}
.gh-dots{display:flex;justify-content:center;gap:6px;padding:8px 0}
.gh-dots i{width:7px;height:7px;border-radius:50%;background:var(--border)}
.gh-dots i.on{background:var(--action,var(--accent))}
.gh-foot{display:flex;gap:8px;padding:6px 16px 16px}
.gh .gh-foot button{min-height:40px;padding:0 16px;border-radius:11px;border:1px solid var(--border);background:none;color:var(--text);font-size:14px;font-weight:600;cursor:pointer}
.gh .gh-foot .gh-next{margin-left:auto;background:var(--action,var(--accent));color:var(--accent-ink,#1c1b19);border-color:transparent}
.gh .gh-foot button[hidden]{display:none}`;

  function init(content, { storeKey = 'help-seen' } = {}) {
    let lang = (navigator.language || '').toLowerCase().startsWith('hi') ? 'hi' : 'en';
    let at = 0;
    document.head.append(Object.assign(document.createElement('style'), { textContent: CSS }));
    const dialog = document.createElement('dialog');
    dialog.className = 'gh';
    dialog.setAttribute('aria-labelledby', 'gh-title');
    dialog.innerHTML = `<div class="gh-top"><h2 id="gh-title"></h2><div class="gh-lang" role="group" aria-label="Language / भाषा">
      <button type="button" data-lang="en">English</button><button type="button" data-lang="hi" lang="hi">हिन्दी</button></div></div>
      <div class="gh-art" aria-hidden="true"></div><div class="gh-body" aria-live="polite"><h3></h3><p></p></div>
      <div class="gh-dots" aria-hidden="true"></div>
      <div class="gh-foot"><button type="button" class="gh-skip"></button><button type="button" class="gh-back"></button><button type="button" class="gh-next"></button></div>`;
    document.body.append(dialog);
    const q = (selector) => dialog.querySelector(selector);

    const steps = () => {
      const list = content[lang].steps;
      return typeof list === 'function' ? list() : list;
    };
    function render() {
      const list = steps();
      const ui = UI[lang];
      at = Math.max(0, Math.min(at, list.length - 1));
      const last = at === list.length - 1;
      dialog.lang = lang;
      q('#gh-title').textContent = content[lang].title;
      q('.gh-art').innerHTML = `<svg viewBox="0 0 200 104">${list[at].art}</svg>`;
      q('.gh-body h3').textContent = list[at].title;
      q('.gh-body p').textContent = list[at].text;
      q('.gh-dots').innerHTML = list.map((_, i) => `<i class="${i === at ? 'on' : ''}"></i>`).join('');
      q('.gh-skip').textContent = ui.skip;
      q('.gh-skip').hidden = last;
      q('.gh-back').textContent = ui.back;
      q('.gh-back').hidden = at === 0;
      q('.gh-next').textContent = last ? ui.done : ui.next;
      for (const b of dialog.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
      for (const b of document.querySelectorAll('[data-help]')) {
        b.title = ui.open;
        b.setAttribute('aria-label', ui.open);
      }
    }
    function open() {
      if (dialog.open) return;
      at = 0;
      render();
      dialog.showModal();
      q('.gh-next').focus();
    }
    const move = (by) => {
      if (at + by >= steps().length) return dialog.close();
      at += by;
      render();
    };
    q('.gh-next').addEventListener('click', () => move(1));
    q('.gh-back').addEventListener('click', () => move(-1));
    q('.gh-skip').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      const picked = event.target.closest?.('[data-lang]')?.dataset.lang;
      if (picked) {
        lang = picked;
        window.Phy?.store?.set('help-lang', lang);
        render();
      } else if (event.target === dialog) dialog.close();
    });
    // Keep game shortcuts (Space rolls the die) from firing behind the guide.
    dialog.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'ArrowRight') move(1);
      else if (event.key === 'ArrowLeft') move(-1);
    });
    document.addEventListener('click', (event) => {
      if (event.target.closest?.('[data-help]')) open();
    });
    render();

    const start = async () => {
      const store = window.Phy?.store;
      if (!store) return;
      const saved = await store.get('help-lang');
      if (saved === 'en' || saved === 'hi') lang = saved;
      render();
      if (await store.get(storeKey)) return;
      store.set(storeKey, '1');
      open();
    };
    if (document.readyState === 'complete') start();
    else addEventListener('load', start, { once: true });
    return { open, close: () => dialog.close(), refresh: render };
  }

  window.GameHelp = { init };
})();
