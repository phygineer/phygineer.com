import { mountOscillator } from './oscillator.js';
import { mountSessionPanel, parseExperimentPath } from './session-bridge.js';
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

if (document.fullscreenEnabled && fsBtn) {
  fsBtn.hidden = false;
  fsBtn.addEventListener('click', async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen();
    }
  });

  document.addEventListener('fullscreenchange', () => {
    fsBtn.textContent = document.fullscreenElement ? 'Exit Fullscreen' : 'Fullscreen';
  });
}

/**
 * Show an uploaded simulation in a sandboxed iframe. No allow-same-origin: its scripts get an
 * opaque origin and cannot read this site's storage or call the API with admin credentials.
 */
function mountBundle(exp, entry = exp.bundle_entry) {
  const entryPath = entry.split('/').map(encodeURIComponent).join('/');
  const version =
    exp.bundle_entry && exp.bundle_updated_at
      ? `?v=${encodeURIComponent(new Date(exp.bundle_updated_at).getTime())}`
      : '';
  const frame = document.createElement('iframe');
  frame.className = 'sim-frame';
  frame.title = `${exp.title} simulation`;
  frame.src = `/experiments/${encodeURIComponent(exp.slug)}/sim/${entryPath}${version}`;
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads',
  );
  frame.allow = 'fullscreen; accelerometer; gyroscope';
  frame.allowFullscreen = true;
  workspaceEl.classList.add('has-sim');
  workspaceEl.replaceChildren(frame);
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
    } else if (exp.bundle_entry) {
      mountBundle(exp);
    } else if (exp.builtin_sim) {
      // Ships with the site in builtin-sims/<slug>/ and is served sandboxed like an upload.
      const frame = mountBundle(exp, 'index.html');
      // builtin-sims/<slug>/mcp.json makes the page an MCP server for one AI session.
      if (exp.mcp_enabled) mountSessionPanel({ container: detailEl, exp, frame, guid: sessionGuid });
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
