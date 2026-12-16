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

/** Reopen the bridge stream this often, under the 120 s request limit of shared hosts. */
const ROTATE_MS = 100_000;

/** One id per page load: the server gives calls that were waiting back to the same tab when it reconnects. */
const TAB_ID = crypto.randomUUID();
const KEEP_RESULTS = 50;

/**
 * Hold the session open: receive calls on the SSE stream, run them, post results back.
 * onState gets { status: 'connecting' | 'live' | 'busy' | 'reconnecting' | 'replaced' | 'closed', … }.
 *
 * Phones freeze background tabs and drop their connections. When the tab comes back the stream is
 * reopened at once with the same tab id, and the server re-sends calls that were waiting. A call
 * that already ran is answered from the kept result, so it never runs twice.
 */
export function startBridge({ slug, guid, caller, onState = () => {}, onActivity = () => {} }) {
  const base = sessionPath(slug, guid);
  let source = null;
  let rotateTimer = null;
  let token = null;
  let stopped = false;
  let calls = 0;
  let last = null;
  let hiddenAt = null;
  const running = new Set();
  const results = new Map(); // call id -> reply, for re-sent calls

  const report = (status) => onState({ status, calls, last });

  async function post(id, reply) {
    try {
      // Always the newest token: the stream may have reconnected while the call ran.
      const res = await fetch(`${base}/bridge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, id, ...reply }),
      });
      return res.ok;
    } catch {
      return false; // offline: the server re-sends the call when the tab reconnects
    }
  }

  async function run(id, method, args, tool, input) {
    if (running.has(id)) return; // still running; it answers when done
    if (results.has(id)) {
      await post(id, results.get(id));
      return;
    }
    running.add(id);
    calls += 1;
    const startedAt = Date.now();
    last = { method, tool, at: startedAt };
    report('busy');
    onActivity({ phase: 'start', id, tool: tool || method, method, input: input ?? args, at: startedAt });
    let reply;
    try {
      reply = { result: await caller.call(method, args) };
    } catch (err) {
      reply = { error: String(err?.message || err) };
    }
    onActivity({ phase: 'end', id, ms: Date.now() - startedAt, ...reply });
    results.set(id, reply);
    if (results.size > KEEP_RESULTS) results.delete(results.keys().next().value);
    running.delete(id);
    await post(id, reply);
    last = { method, at: Date.now(), error: reply.error };
    report(running.size ? 'busy' : 'live');
  }

  function connect({ quiet = false } = {}) {
    clearTimeout(rotateTimer);
    source?.close();
    if (!quiet) report('connecting');
    const es = new EventSource(`${base}/bridge?tab=${encodeURIComponent(TAB_ID)}`);
    source = es;
    // Shared hosts (Hostinger) cut any request at 120 s, so reopen the stream ourselves first.
    // The server knows this tab id and re-sends any call still waiting, so nothing is lost.
    rotateTimer = setTimeout(() => !stopped && es === source && connect({ quiet: true }), ROTATE_MS);
    es.addEventListener('hello', (ev) => {
      token = JSON.parse(ev.data).token;
      report(running.size ? 'busy' : 'live');
    });
    es.addEventListener('call', (ev) => {
      const { id, method, args, tool, input } = JSON.parse(ev.data);
      run(id, method, args, tool, input);
    });
    es.addEventListener('replaced', () => {
      stopped = true;
      es.close();
      report('replaced');
    });
    es.onerror = () => {
      if (es !== source) return;
      if (es.readyState === EventSource.CLOSED) {
        // The browser gave up (e.g. an error status); try again shortly.
        report('reconnecting');
        setTimeout(() => !stopped && es === source && connect(), 3000);
      } else {
        report('reconnecting');
      }
    };
  }

  function onVisibility() {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    // Back in front: a stream that sat frozen for a while may look open but be dead, so reopen it.
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = null;
    if (!stopped && (away > 3000 || source?.readyState !== EventSource.OPEN)) connect();
  }
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', () => !stopped && connect());

  connect();

  return {
    stop() {
      stopped = true;
      clearTimeout(rotateTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      source?.close();
      report('closed');
    },
  };
}
