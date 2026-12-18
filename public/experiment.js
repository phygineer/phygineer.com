import { mountOscillator } from './oscillator.js';
import { createConsoleToggle, mountAgentConsole } from './agent-console.js';
import { parseExperimentPath } from './session-bridge.js';
import { escapeHtml, refreshHealth, renderIcon } from './ui.js';

const EXPERIMENT_MODULES = {
  'damped-harmonic-oscillator': (root) => mountOscillator(root, { fullScreen: true }),
};

// /experiments/<slug>, or /experiments/<slug>/s/<guid> for a live MCP session.
const { slug, guid: sessionGuid } = parseExperimentPath(window.location.pathname);
const breadcrumbEl = document.getElementById('exp-breadcrumb');
const detailEl = document.getElementById('exp-detail');
const workspaceEl = document.getElementById('exp-workspace');
const fsBtn = document.getElementById('fullscreen-btn');

/*
 * Full screen for every experiment. "Focus" hides the site header and title bar so the
 * simulation fills the window (this works everywhere, including iPhone, which has no element
 * Fullscreen API); where the browser allows it, the page also goes truly full screen.
 * Simulations built on the lab kit ask for it with postMessage({ phy: 'fullscreen', on }).
 */
const focusExit = document.createElement('button');
focusExit.type = 'button';
focusExit.className = 'focus-exit';
focusExit.setAttribute('aria-label', 'Exit full screen');
focusExit.innerHTML =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
document.body.append(focusExit);

let simWindow = null;

function isFocused() {
  return document.body.classList.contains('is-focus');
}

function tellSim() {
  simWindow?.postMessage({ phy: 'fullscreen-state', on: isFocused() }, '*');
}

async function setFocus(on) {
  document.body.classList.toggle('is-focus', on);
  if (fsBtn) {
    fsBtn.textContent = on ? 'Exit full screen' : 'Full screen';
    fsBtn.setAttribute('aria-pressed', String(on));
  }
  try {
    if (on && document.fullscreenEnabled && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } else if (!on && document.fullscreenElement) {
      await document.exitFullscreen();
    }
  } catch {
    /* Focus mode alone is fine. */
  }
  tellSim();
}

if (fsBtn) {
  fsBtn.hidden = false;
  fsBtn.textContent = 'Full screen';
  fsBtn.addEventListener('click', () => setFocus(!isFocused()));
}
focusExit.addEventListener('click', () => setFocus(false));

document.addEventListener('fullscreenchange', () => {
  // Leaving browser full screen (Esc, swipe) also leaves focus mode.
  if (!document.fullscreenElement && isFocused()) setFocus(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && isFocused() && !document.fullscreenElement) setFocus(false);
});

/*
 * Small key-value storage for the simulation, which is sandboxed and has none of its own.
 * Each experiment gets its own namespace, so one simulation cannot read another's values.
 */
const SIM_KEY = /^[\w.:-]{1,80}$/;
const SIM_VALUE_MAX = 512 * 1024;
const simStoreKey = (key) => `phy-sim:${slug}:${key}`;
function simStoreGet(key) {
  if (typeof key !== 'string' || !SIM_KEY.test(key)) return null;
  try {
    return localStorage.getItem(simStoreKey(key));
  } catch {
    return null;
  }
}
function simStoreSet(key, value) {
  if (typeof key !== 'string' || !SIM_KEY.test(key) || typeof value !== 'string' || value.length > SIM_VALUE_MAX) return;
  try {
    localStorage.setItem(simStoreKey(key), value);
  } catch {
    /* Storage full or blocked: the simulation simply forgets. */
  }
}

window.addEventListener('message', (event) => {
  if (!simWindow || event.source !== simWindow || !event.data || typeof event.data !== 'object') return;
  if (event.data.phy === 'store-get') {
    simWindow.postMessage({ phy: 'store-value', id: event.data.id, value: simStoreGet(event.data.key) }, '*');
  }
  if (event.data.phy === 'store-set') simStoreSet(event.data.key, event.data.value);
  if (event.data.phy === 'fullscreen') setFocus(event.data.on ?? !isFocused());
  if (event.data.phy === 'hello') {
    document.body.classList.add('sim-has-kit');
    tellSim();
  }
});

/**
 * Show a built-in simulation in a sandboxed iframe. No allow-same-origin: its scripts get an
 * opaque origin and cannot read this site's storage or call its API.
 */
function mountSim(exp) {
  const frame = document.createElement('iframe');
  frame.className = 'sim-frame';
  frame.title = `${exp.title} simulation`;
  frame.src = `/experiments/${encodeURIComponent(exp.slug)}/sim/index.html`;
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads',
  );
  frame.allow = 'fullscreen; accelerometer; gyroscope';
  frame.allowFullscreen = true;
  workspaceEl.classList.add('has-sim');
  workspaceEl.replaceChildren(frame);
  simWindow = frame.contentWindow;
  return frame;
}

async function loadExperiment() {
  try {
    const res = await fetch(`/rest/experiments/${encodeURIComponent(slug)}`);
    if (!res.ok) {
      detailEl.innerHTML = '<h1>Experiment not found</h1>';
      return;
    }

    const exp = await res.json();
    document.title = `${exp.name}: ${exp.title} — phygineer.com`;
    document.documentElement.style.setProperty('--cat-accent', exp.category_accent || '#22c55e');

    breadcrumbEl.innerHTML = `
      <a href="/">Topics</a>
      <span>/</span>
      <a href="/categories/${encodeURIComponent(exp.category_slug)}">${escapeHtml(exp.category_name)}</a>
      <span>/</span>
      <span>${escapeHtml(exp.name)}</span>
    `;

    detailEl.innerHTML = `
      <div class="fs-title-group">
        <div class="topic-icon fs-icon" style="--card-accent: ${escapeHtml(exp.category_accent || '#22c55e')}">${renderIcon(exp.icon)}</div>
        <div>
          <div class="fs-kicker mono">
            <span>${escapeHtml(exp.name)}</span>
            <span>·</span>
            <span>${escapeHtml(exp.category_name)}</span>
          </div>
          <h1>${escapeHtml(exp.title)}</h1>
        </div>
      </div>
      <div class="exp-meta-row mono">
        <span class="pill pill-${escapeHtml(exp.status)}">${escapeHtml(exp.status)}</span>
        <span class="pill">${escapeHtml(exp.difficulty)}</span>
        ${renderKeyIdea(exp)}
      </div>
    `;
    wireKeyIdea(detailEl);

    const mount = EXPERIMENT_MODULES[exp.slug];
    if (mount) {
      mount(workspaceEl, exp);
    } else if (exp.builtin_sim) {
      // Ships with the site in builtin-sims/<slug>/ and is served sandboxed.
      const frame = mountSim(exp);
      // builtin-sims/<slug>/mcp.json makes the page an MCP server for one AI session.
      if (exp.mcp_enabled) {
        // MCP-enabled simulators get the IDE dock: the live log of every tool call a model makes.
        const toggle = createConsoleToggle();
        detailEl.querySelector('.exp-meta-row')?.append(toggle);
        workspaceEl.classList.add('has-console');
        mountAgentConsole({ host: workspaceEl, toggle, exp, frame, guid: sessionGuid });
      }
    } else {
      workspaceEl.innerHTML = `
        <div class="placeholder-lab fs-placeholder">
          <p class="lead">${escapeHtml(exp.summary ?? '')}</p>
          <p class="mono muted">Simulation module slot ready for <strong>${escapeHtml(exp.slug)}</strong></p>
        </div>
      `;
    }
  } catch {
    detailEl.innerHTML = '<p class="empty-state mono">Unable to load experiment details.</p>';
  }
}

/** The ⓘ Key idea chip: a plain-English line, the formula and a short explanation in a popover. */
function renderKeyIdea(exp) {
  const idea = exp.key_idea;
  if (!idea && !exp.equation) return '';
  return `
    <span class="ki">
      <button type="button" class="ki-chip" aria-expanded="false" aria-controls="ki-pop">
        <span class="ki-i" aria-hidden="true">i</span><span class="ki-label">Key idea</span>
      </button>
      <div class="ki-pop" id="ki-pop" role="dialog" aria-label="Key idea" hidden>
        <div class="ki-head">
          <span class="ki-kicker mono"><span class="ki-dot"></span>Key idea</span>
          <button type="button" class="ki-x" aria-label="Close">✕</button>
        </div>
        ${idea ? `<p class="ki-plain">${escapeHtml(idea.plain)}</p>` : ''}
        ${exp.equation ? `<code class="ki-eq mono">${escapeHtml(exp.equation)}</code>` : ''}
        ${idea?.explain ? `<p class="ki-explain">${escapeHtml(idea.explain)}</p>` : ''}
      </div>
    </span>`;
}

function wireKeyIdea(root) {
  const chip = root.querySelector('.ki-chip');
  const pop = root.querySelector('.ki-pop');
  if (!chip || !pop) return;
  const set = (open) => {
    pop.hidden = !open;
    chip.setAttribute('aria-expanded', String(open));
  };
  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    set(pop.hidden);
  });
  pop.querySelector('.ki-x').addEventListener('click', () => {
    set(false);
    chip.focus();
  });
  pop.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => set(false));
  // The sim lives in an iframe: clicks there never reach this document, but the page loses focus.
  window.addEventListener('blur', () => set(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden) {
      set(false);
      chip.focus();
    }
  });
}

refreshHealth();
loadExperiment();
