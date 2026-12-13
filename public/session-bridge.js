/**
 * Live MCP sessions on the experiment page.
 *
 * /experiments/<slug>/s/<guid> is the page and, for MCP clients, the MCP endpoint. This module
 * keeps an SSE stream open to …/bridge, runs each tool call it receives against the simulation in
 * the sandboxed iframe (postMessage {sim_call, method, args} → {sim_result, result | error}),
 * and posts the result back. Nothing is stored anywhere: closing the tab ends the session.
 */

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROBE = '__phygineer_ping';

/** { slug, guid } from /experiments/<slug> or /experiments/<slug>/s/<guid>. */
export function parseExperimentPath(pathname) {
  const parts = pathname.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const slug = parts[0] === 'experiments' ? parts[1] || '' : parts[parts.length - 1] || '';
  const guid = parts[2] === 's' && GUID.test(parts[3] || '') ? parts[3].toLowerCase() : null;
  return { slug, guid };
}

export const sessionPath = (slug, guid) => `/experiments/${encodeURIComponent(slug)}/s/${guid}`;

class FrameTimeout extends Error {}

/**
 * Call methods of the simulation in an iframe. Waits until the frame's message listener answers
 * (a probe with an unknown method gets an error reply), so no call is lost while it loads.
 */
export function createFrameCaller(frame) {
  let seq = 0;
  let ready = null;
  const waiting = new Map();

  window.addEventListener('message', (ev) => {
    if (ev.source !== frame.contentWindow) return;
    const msg = ev.data;
    if (!msg || typeof msg !== 'object' || msg.sim_result == null) return;
    const entry = waiting.get(msg.sim_result);
    if (!entry) return;
    waiting.delete(msg.sim_result);
    clearTimeout(entry.timer);
    if ('error' in msg) entry.reject(new Error(String(msg.error)));
    else entry.resolve(msg.result);
  });
  // A reloaded frame has to be probed again.
  frame.addEventListener('load', () => {
    ready = null;
  });

  function send(method, args, timeoutMs) {
    const id = `pg${++seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new FrameTimeout(`The simulation did not answer "${method}" in time.`));
      }, timeoutMs);
      waiting.set(id, { resolve, reject, timer });
      // The frame has an opaque origin (sandbox without allow-same-origin), so "*" is the only target.
      frame.contentWindow?.postMessage({ sim_call: id, method, args }, '*');
    });
  }

  function whenReady() {
    ready ??= (async () => {
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        try {
          await send(PROBE, [], 500);
          return;
        } catch (err) {
          if (!(err instanceof FrameTimeout)) return; // any reply means the listener is up
        }
      }
      ready = null;
      throw new Error('The simulation is still loading or does not support live sessions.');
    })();
    return ready;
  }

  return {
    async call(method, args) {
      await whenReady();
      return send(method, Array.isArray(args) ? args : [], 55_000);
    },
  };
}

/**
 * Hold the session open: receive calls on the SSE stream, run them, post results back.
 * onState gets { status: 'connecting' | 'live' | 'busy' | 'reconnecting' | 'replaced' | 'closed', … }.
 */
export function startBridge({ slug, guid, caller, onState = () => {} }) {
  const base = sessionPath(slug, guid);
  const source = new EventSource(`${base}/bridge`);
  let token = null;
  let running = 0;
  let calls = 0;
  let last = null;

  const report = (status) => onState({ status, calls, last });
  report('connecting');

  source.addEventListener('hello', (ev) => {
    token = JSON.parse(ev.data).token;
    report(running ? 'busy' : 'live');
  });

  source.addEventListener('call', async (ev) => {
    const { id, method, args } = JSON.parse(ev.data);
    const replyToken = token;
    running += 1;
    calls += 1;
    last = { method, at: Date.now() };
    report('busy');
    let reply;
    try {
      reply = { result: await caller.call(method, args) };
    } catch (err) {
      reply = { error: String(err?.message || err) };
    }
    try {
      await fetch(`${base}/bridge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: replyToken, id, ...reply }),
      });
    } catch {
      // The server times the call out if the reply cannot be delivered.
    }
    running -= 1;
    last = { method, at: Date.now(), error: reply.error };
    report(running ? 'busy' : 'live');
  });

  source.addEventListener('replaced', () => {
    source.close();
    report('replaced');
  });

  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) report('closed');
    else report('reconnecting');
  };

  return {
    stop() {
      source.close();
      report('closed');
    },
  };
}

const STATUS_TEXT = {
  connecting: 'Connecting…',
  live: 'Live: waiting for the AI',
  busy: 'AI is working…',
  reconnecting: 'Reconnecting…',
  replaced: 'Opened in another tab',
  closed: 'Ended',
};

function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

/**
 * The "Connect an AI" panel for an MCP-enabled experiment. Starts a session right away when the
 * page was opened at a session URL; otherwise offers a button that makes one.
 */
export function mountSessionPanel({ container, exp, frame, guid: initialGuid = null }) {
  const caller = createFrameCaller(frame);
  const panel = document.createElement('div');
  panel.className = 'session-panel mono';
  container.append(panel);

  let bridge = null;
  let guid = null;
  let state = { status: 'closed', calls: 0, last: null };
  let ticker = null;

  function renderIdle() {
    panel.dataset.status = 'idle';
    panel.innerHTML = `
      <button type="button" class="btn btn-primary session-connect" title="Make this page an MCP server for one AI session">
        🤖 Connect an AI
      </button>`;
    panel.querySelector('.session-connect').addEventListener('click', () => start(crypto.randomUUID(), true));
  }

  function renderLive() {
    const url = `${window.location.origin}${sessionPath(exp.slug, guid)}`;
    panel.dataset.status = state.status;
    panel.innerHTML = `
      <div class="session-row">
        <span class="session-dot" aria-hidden="true"></span>
        <strong>AI session</strong>
        <span class="session-status" role="status"></span>
      </div>
      <div class="session-row">
        <input class="session-url" type="text" readonly aria-label="Session MCP URL" />
        <button type="button" class="btn session-copy">Copy URL</button>
        <button type="button" class="btn btn-ghost session-end">End session</button>
      </div>
      <p class="session-help">
        Add this URL as a custom MCP connector (Streamable HTTP, no sign-in) in Claude or any MCP client,
        then ask it to work here. Keep this tab open. Anyone with the link can control this page while it is open.
      </p>`;
    panel.querySelector('.session-url').value = url;
    panel.querySelector('.session-copy').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      try {
        await navigator.clipboard.writeText(url);
        btn.textContent = 'Copied';
      } catch {
        panel.querySelector('.session-url').select();
        btn.textContent = 'Press Ctrl+C';
      }
      setTimeout(() => {
        btn.textContent = 'Copy URL';
      }, 1600);
    });
    panel.querySelector('.session-end').addEventListener('click', end);
    updateStatus();
  }

  function updateStatus() {
    const el = panel.querySelector('.session-status');
    if (!el) return;
    panel.dataset.status = state.status;
    let line = STATUS_TEXT[state.status] ?? state.status;
    if (state.last && (state.status === 'live' || state.status === 'busy')) {
      line += ` · ${state.calls} call${state.calls === 1 ? '' : 's'}, last: ${state.last.method} ${ago(Date.now() - state.last.at)}`;
      if (state.last.error) line += ' (failed)';
    }
    el.textContent = line;
  }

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
        updateStatus();
      },
    });
    renderLive();
    clearInterval(ticker);
    ticker = setInterval(updateStatus, 5000);
  }

  function stop() {
    bridge?.stop();
    bridge = null;
    guid = null;
    clearInterval(ticker);
    renderIdle();
  }

  function end() {
    stop();
    history.pushState({}, '', `/experiments/${encodeURIComponent(exp.slug)}`);
  }

  window.addEventListener('pagehide', () => bridge?.stop());
  // Back and forward move between the plain page and the session URL.
  window.addEventListener('popstate', () => {
    const next = parseExperimentPath(window.location.pathname).guid;
    if (next === guid) return;
    if (next) start(next, false);
    else stop();
  });

  if (initialGuid) start(initialGuid, false);
  else renderIdle();

  return { end };
}
