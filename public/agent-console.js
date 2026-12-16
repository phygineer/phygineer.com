/**
 * Agent console: the IDE-style dock beside an MCP-enabled simulation.
 *
 * - Activity: every tool call a model makes in the live session, as it happens: tool, input,
 *   duration, result (images shown inline) or error.
 * - Tools: what the model can call in this experiment.
 * - Connect: start a session, copy its MCP URL, end it.
 *
 * Nothing leaves the browser: the log lives in this tab only.
 */
import { createFrameCaller, parseExperimentPath, sessionPath, startBridge } from './session-bridge.js';
import { escapeHtml } from './ui.js';

const STATUS = {
  idle: { label: 'Not connected', tone: 'off' },
  connecting: { label: 'Connecting', tone: 'wait' },
  live: { label: 'Live', tone: 'live' },
  busy: { label: 'Working', tone: 'busy' },
  reconnecting: { label: 'Reconnecting', tone: 'wait' },
  replaced: { label: 'Opened in another tab', tone: 'off' },
  closed: { label: 'Ended', tone: 'off' },
};

const MAX_ENTRIES = 200;
const MAX_JSON = 6000;

const ICONS = {
  console:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
};

function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
}

function clock(at) {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Pull image data URLs out of a result (any depth) and replace them with a placeholder. */
function extractImages(value, found = [], depth = 0) {
  if (typeof value === 'string') {
    if (/^data:image\/(png|jpe?g|webp|gif);base64,/.test(value)) {
      found.push(value);
      return `[image ${found.length}]`;
    }
    return value;
  }
  if (!value || typeof value !== 'object' || depth > 6) return value;
  if (Array.isArray(value)) return value.map((v) => extractImages(v, found, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = extractImages(v, found, depth + 1);
  return out;
}

function pretty(value) {
  if (value === undefined) return '';
  let text;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  return text.length > MAX_JSON ? `${text.slice(0, MAX_JSON)}\n… (${text.length - MAX_JSON} more characters)` : text;
}

/** One line summary of a tool input: a=1 b="x" … */
function summarize(input) {
  if (!input || typeof input !== 'object') return '';
  const parts = [];
  for (const [k, v] of Object.entries(input)) {
    let shown = typeof v === 'string' ? `"${v.length > 24 ? `${v.slice(0, 24)}…` : v}"` : JSON.stringify(v);
    if (shown && shown.length > 28) shown = `${shown.slice(0, 28)}…`;
    parts.push(`${k}=${shown}`);
    if (parts.length >= 4) break;
  }
  return parts.join('  ');
}

/**
 * Mount the console. host: the workspace element (the console docks inside it).
 * toggle: the button in the title bar that opens and closes it.
 */
export function mountAgentConsole({ host, toggle, exp, frame, guid: initialGuid = null }) {
  const caller = createFrameCaller(frame);
  const tools = Array.isArray(exp.mcp_tools) ? exp.mcp_tools : [];

  const root = document.createElement('aside');
  root.className = 'agent-console';
  root.setAttribute('aria-label', 'Agent console');
  root.innerHTML = `
    <header class="ac-head">
      <div class="ac-title">
        <span class="ac-dot" data-tone="off" aria-hidden="true"></span>
        <div>
          <strong>Agent console</strong>
          <span class="ac-status mono" role="status">Not connected</span>
        </div>
      </div>
      <button type="button" class="ac-icon-btn ac-close" aria-label="Close the console">${ICONS.close}</button>
    </header>
    <dl class="ac-stats mono">
      <div><dt>Calls</dt><dd data-stat="calls">0</dd></div>
      <div><dt>Errors</dt><dd data-stat="errors">0</dd></div>
      <div><dt>Avg</dt><dd data-stat="avg">–</dd></div>
      <div><dt>Last</dt><dd data-stat="last">–</dd></div>
    </dl>
    <nav class="ac-tabs" role="tablist">
      <button type="button" role="tab" data-tab="activity" aria-selected="true">Activity</button>
      <button type="button" role="tab" data-tab="tools" aria-selected="false">Tools <span class="ac-count">${tools.length}</span></button>
      <button type="button" role="tab" data-tab="connect" aria-selected="false">Connect</button>
    </nav>
    <section class="ac-pane" data-pane="activity">
      <div class="ac-toolbar">
        <input type="search" class="ac-filter" placeholder="Filter by tool…" aria-label="Filter calls by tool" />
        <button type="button" class="ac-icon-btn ac-clear" aria-label="Clear the log" title="Clear the log">${ICONS.trash}</button>
      </div>
      <ol class="ac-log" aria-live="polite"></ol>
      <div class="ac-empty">
        <div class="ac-empty-icon">${ICONS.bolt}</div>
        <p><strong>No tool calls yet</strong></p>
        <p>Connect an AI to watch its calls here, live.</p>
        <button type="button" class="ac-btn ac-btn--primary ac-connect">Connect an AI</button>
      </div>
    </section>
    <section class="ac-pane" data-pane="tools" hidden>
      <ul class="ac-tools">
        ${tools
          .map(
            (t) => `<li><details>
              <summary class="ac-tool-head"><code>${escapeHtml(t.name)}</code>${
                t.read_only ? '<span class="ac-badge">reads</span>' : '<span class="ac-badge ac-badge--act">acts</span>'
              }</summary>
              <p>${escapeHtml(t.description)}</p>
            </details></li>`,
          )
          .join('')}
        <li><details><summary class="ac-tool-head"><code>session_status</code><span class="ac-badge">reads</span></summary><p>Whether this page is open, and its URL.</p></details></li>
      </ul>
    </section>
    <section class="ac-pane" data-pane="connect" hidden>
      <div class="ac-connect-body"></div>
    </section>`;
  host.append(root);

  // Drag the left edge to resize the docked console; the width is remembered.
  const grip = document.createElement('div');
  grip.className = 'ac-grip';
  grip.setAttribute('aria-hidden', 'true');
  root.prepend(grip);
  const saved = Number(localStorage.getItem('ac-width'));
  if (saved) root.style.setProperty('--ac-w', `${saved}px`);
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const w0 = root.getBoundingClientRect().width;
    document.body.classList.add('ac-resizing');
    const move = (ev) => {
      const w = Math.round(Math.max(320, Math.min(window.innerWidth * 0.6, w0 + x0 - ev.clientX)));
      root.style.setProperty('--ac-w', `${w}px`);
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      document.body.classList.remove('ac-resizing');
      localStorage.setItem('ac-width', String(Math.round(root.getBoundingClientRect().width)));
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
  });

  const $ = (sel) => root.querySelector(sel);
  const logEl = $('.ac-log');
  const emptyEl = $('.ac-empty');
  const filterEl = $('.ac-filter');
  const connectBody = $('.ac-connect-body');

  let bridge = null;
  let guid = null;
  let state = { status: 'idle', calls: 0 };
  const entries = new Map(); // call id -> { el, data }
  const stats = { calls: 0, errors: 0, totalMs: 0, done: 0, lastAt: null };

  /* ---------- open / close ---------- */
  function setOpen(open) {
    host.classList.toggle('console-open', open);
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', () => setOpen(!host.classList.contains('console-open')));
  $('.ac-close').addEventListener('click', () => setOpen(false));
  // Open by default only where the simulation keeps room to breathe; a connected AI opens it too.
  setOpen(window.innerWidth >= 1500 || Boolean(initialGuid));

  /* ---------- tabs ---------- */
  function selectTab(name) {
    for (const tab of root.querySelectorAll('.ac-tabs [data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === name));
    for (const pane of root.querySelectorAll('.ac-pane')) pane.hidden = pane.dataset.pane !== name;
  }
  for (const tab of root.querySelectorAll('.ac-tabs [data-tab]')) tab.addEventListener('click', () => selectTab(tab.dataset.tab));

  /* ---------- status ---------- */
  function paintStatus() {
    const info = STATUS[state.status] ?? STATUS.idle;
    $('.ac-dot').dataset.tone = info.tone;
    $('.ac-status').textContent = info.label;
    toggle.querySelector('.ac-toggle-dot').dataset.tone = info.tone;
    toggle.querySelector('.ac-toggle-count').textContent = stats.calls ? String(stats.calls) : '';
    root.dataset.status = state.status;
  }

  function paintStats() {
    root.querySelector('[data-stat="calls"]').textContent = String(stats.calls);
    root.querySelector('[data-stat="errors"]').textContent = String(stats.errors);
    root.querySelector('[data-stat="avg"]').textContent = stats.done ? `${Math.round(stats.totalMs / stats.done)} ms` : '–';
    root.querySelector('[data-stat="last"]').textContent = stats.lastAt ? ago(Date.now() - stats.lastAt) : '–';
    root.querySelector('[data-stat="errors"]').parentElement.classList.toggle('has-errors', stats.errors > 0);
    paintStatus();
  }
  setInterval(paintStats, 5000);

  /* ---------- activity log ---------- */
  function applyFilter() {
    const q = filterEl.value.trim().toLowerCase();
    for (const { el, data } of entries.values()) el.hidden = Boolean(q) && !data.tool.toLowerCase().includes(q);
  }
  filterEl.addEventListener('input', applyFilter);

  $('.ac-clear').addEventListener('click', () => {
    entries.clear();
    logEl.textContent = '';
    Object.assign(stats, { calls: 0, errors: 0, totalMs: 0, done: 0, lastAt: null });
    emptyEl.hidden = false;
    paintStats();
  });

  function startEntry({ id, tool, input, at }) {
    emptyEl.hidden = true;
    const el = document.createElement('li');
    el.className = 'ac-entry';
    el.dataset.state = 'running';
    const summary = summarize(input);
    el.innerHTML = `
      <details>
        <summary>
          <span class="ac-entry-dot" aria-hidden="true"></span>
          <code class="ac-entry-tool">${escapeHtml(tool)}</code>
          <span class="ac-entry-meta mono"><span class="ac-entry-ms">running…</span> · ${clock(at)}</span>
          ${summary ? `<span class="ac-entry-args mono">${escapeHtml(summary)}</span>` : ''}
        </summary>
        <div class="ac-entry-body">
          <div class="ac-block"><span class="ac-block-label">Input</span><pre>${escapeHtml(pretty(input) || '{}')}</pre></div>
          <div class="ac-result"></div>
        </div>
      </details>`;
    logEl.prepend(el);
    entries.set(id, { el, data: { tool, at } });
    while (entries.size > MAX_ENTRIES) {
      const [oldId, old] = entries.entries().next().value;
      old.el.remove();
      entries.delete(oldId);
    }
    stats.calls += 1;
    stats.lastAt = at;
    applyFilter();
    paintStats();
  }

  function endEntry({ id, ms, result, error }) {
    const entry = entries.get(id);
    stats.done += 1;
    stats.totalMs += ms;
    if (error != null) stats.errors += 1;
    paintStats();
    if (!entry) return;
    const { el } = entry;
    el.dataset.state = error != null ? 'error' : 'ok';
    el.querySelector('.ac-entry-ms').textContent = `${ms} ms`;
    const box = el.querySelector('.ac-result');
    if (error != null) {
      box.innerHTML = `<div class="ac-block ac-block--error"><span class="ac-block-label">Error</span><pre>${escapeHtml(String(error))}</pre></div>`;
      return;
    }
    // A tool that ran but refused the request ({ok:false, error}) is amber, not green.
    if (result && typeof result === 'object' && result.ok === false) el.dataset.state = 'warn';
    const images = [];
    const cleaned = extractImages(result, images);
    box.innerHTML = `
      ${images.length ? `<div class="ac-images">${images.map((src, i) => `<a href="${src}" target="_blank" rel="noopener" title="Open image ${i + 1}"><img src="${src}" alt="Image ${i + 1} returned by ${escapeHtml(entry.data.tool)}" loading="lazy" /></a>`).join('')}</div>` : ''}
      <div class="ac-block"><span class="ac-block-label">Result</span><pre>${escapeHtml(pretty(cleaned))}</pre></div>`;
    if (images.length) el.querySelector('summary').insertAdjacentHTML('beforeend', `<span class="ac-entry-img mono">${images.length} image${images.length > 1 ? 's' : ''}</span>`);
  }

  /* ---------- connect pane ---------- */
  function renderConnect() {
    if (!guid) {
      connectBody.innerHTML = `
        <p class="ac-lead">Give an AI ${tools.length} tools to drive this page.</p>
        <button type="button" class="ac-btn ac-btn--primary ac-btn--block ac-connect">Connect an AI</button>
        <ol class="ac-steps">
          <li>Copy the session URL.</li>
          <li>Add it to your AI as a custom MCP connector.</li>
          <li>Keep this tab open.</li>
        </ol>`;
      return;
    }
    const url = `${window.location.origin}${sessionPath(exp.slug, guid)}`;
    connectBody.innerHTML = `
      <label class="ac-block-label" for="ac-url">Session MCP URL</label>
      <div class="ac-url-row">
        <input id="ac-url" class="ac-url mono" type="text" readonly />
        <button type="button" class="ac-btn ac-copy">${ICONS.copy}<span>Copy</span></button>
      </div>
      <p class="ac-note">Add it as a custom MCP connector (Streamable HTTP). Anyone with the link can drive this page, so keep it private.</p>
      <button type="button" class="ac-btn ac-btn--danger ac-btn--block ac-end">End session</button>`;
    connectBody.querySelector('.ac-url').value = url;
    connectBody.querySelector('.ac-copy').addEventListener('click', async (ev) => {
      const label = ev.currentTarget.querySelector('span');
      try {
        await navigator.clipboard.writeText(url);
        label.textContent = 'Copied';
      } catch {
        connectBody.querySelector('.ac-url').select();
        label.textContent = 'Press Ctrl+C';
      }
      setTimeout(() => {
        label.textContent = 'Copy';
      }, 1600);
    });
    connectBody.querySelector('.ac-end').addEventListener('click', end);
  }

  root.addEventListener('click', (ev) => {
    if (ev.target.closest('.ac-connect')) {
      start(crypto.randomUUID(), true);
      selectTab('connect');
    }
  });

  /* ---------- session ---------- */
  function start(newGuid, push) {
    bridge?.stop();
    guid = newGuid;
    if (push) history.pushState({ session: guid }, '', sessionPath(exp.slug, guid));
    bridge = startBridge({
      slug: exp.slug,
      guid,
      caller,
      onState(next) {
        state = next;
        paintStatus();
      },
      onActivity(ev) {
        if (ev.phase === 'start') startEntry(ev);
        else endEntry(ev);
      },
    });
    for (const btn of root.querySelectorAll('.ac-empty .ac-connect')) btn.hidden = true;
    renderConnect();
    setOpen(true);
  }

  function stop() {
    bridge?.stop();
    bridge = null;
    guid = null;
    state = { status: 'idle', calls: 0 };
    for (const btn of root.querySelectorAll('.ac-empty .ac-connect')) btn.hidden = false;
    renderConnect();
    paintStatus();
  }

  function end() {
    stop();
    history.pushState({}, '', `/experiments/${encodeURIComponent(exp.slug)}`);
  }

  window.addEventListener('pagehide', () => bridge?.stop());
  window.addEventListener('popstate', () => {
    const next = parseExperimentPath(window.location.pathname).guid;
    if (next === guid) return;
    if (next) start(next, false);
    else stop();
  });

  renderConnect();
  paintStats();
  if (initialGuid) start(initialGuid, false);

  return { end, open: () => setOpen(true) };
}

/** The title-bar button that opens the console, with its live dot and call count. */
export function createConsoleToggle() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ac-toggle mono';
  btn.innerHTML = `<span class="ac-toggle-dot" data-tone="off" aria-hidden="true"></span>${ICONS.console}<span>Agent console</span><span class="ac-toggle-count"></span>`;
  return btn;
}
