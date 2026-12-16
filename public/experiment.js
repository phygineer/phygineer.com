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

window.addEventListener('message', (event) => {
  if (!simWindow || event.source !== simWindow || !event.data || typeof event.data !== 'object') return;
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
        ${exp.equation ? `<code class="exp-eq">${escapeHtml(exp.equation)}</code>` : ''}
      </div>
    `;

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

refreshHealth();
loadExperiment();
