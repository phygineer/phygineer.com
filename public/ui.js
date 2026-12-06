const STATUS_LABELS = {
  connected: 'DB connected',
  unconfigured: 'DB unconfigured',
  error: 'DB disconnected',
};

const ICON_SVGS = {
  atom: `<svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <circle cx="18" cy="18" r="2.6" fill="currentColor" class="ico-pulse"/>
    <ellipse cx="18" cy="18" rx="14" ry="5.5" stroke="currentColor" stroke-width="1.6" class="ico-orbit-a"/>
    <ellipse cx="18" cy="18" rx="14" ry="5.5" stroke="currentColor" stroke-width="1.6" transform="rotate(60 18 18)" class="ico-orbit-b"/>
    <ellipse cx="18" cy="18" rx="14" ry="5.5" stroke="currentColor" stroke-width="1.6" transform="rotate(120 18 18)" class="ico-orbit-c"/>
  </svg>`,
  flask: `<svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <path d="M14 6h8M15 6v8.2l-6.6 11.4A2.5 2.5 0 0 0 10.6 29h14.8a2.5 2.5 0 0 0 2.2-3.4L21 14.2V6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M10.5 23h15" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2 2"/>
    <circle cx="16" cy="25.5" r="1.3" fill="currentColor" class="ico-float-a"/>
    <circle cx="20.5" cy="24" r="1.1" fill="currentColor" class="ico-float-b"/>
  </svg>`,
  dna: `<svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <path d="M11 6c0 6 14 6 14 12s-14 6-14 12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" class="ico-pulse"/>
    <path d="M25 6c0 6-14 6-14 12s14 6 14 12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" opacity="0.72"/>
    <path d="M13 10h10M13 26h10M15 18h6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`,
  sigma: `<svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <path d="M26 9H11l8 9-8 9h15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="ico-draw"/>
  </svg>`,
  wave: `<svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <path d="M4 18c3-9 6-9 9 0s6 9 9 0 6-9 9 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,
  orbit: `<svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <circle cx="18" cy="18" r="3.2" fill="currentColor"/>
    <circle cx="18" cy="18" r="12" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 3" class="ico-spin"/>
    <circle cx="30" cy="18" r="2" fill="currentColor" class="ico-spin"/>
  </svg>`,
  cpu: `<svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <rect x="10" y="10" width="16" height="16" rx="3" stroke="currentColor" stroke-width="1.6"/>
    <rect x="14.5" y="14.5" width="7" height="7" rx="1" fill="currentColor" class="ico-pulse"/>
    <path d="M14 6v4M22 6v4M14 26v4M22 26v4M6 14h4M6 22h4M26 14h4M26 22h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`,
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderIcon(icon) {
  const key = String(icon ?? 'atom').trim();
  if (ICON_SVGS[key]) {
    return ICON_SVGS[key];
  }
  if (/^(https?:\/\/|\/)/.test(key)) {
    return `<img src="${escapeHtml(key)}" alt="" width="24" height="24" />`;
  }
  return `<span class="icon-glyph">${escapeHtml(key)}</span>`;
}

export function debounce(fn, delay = 220) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

export function formatUptime(seconds) {
  if (typeof seconds !== 'number') return '—';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export async function refreshHealth(onData) {
  const statusEl = document.getElementById('db-status');
  const labelEl = document.getElementById('db-label');
  const rttEl = document.getElementById('header-rtt');
  const started = performance.now();

  try {
    const res = await fetch('/rest/health', { cache: 'no-store' });
    const elapsed = Math.max(1, Math.round(performance.now() - started));
    const data = await res.json();
    const state = data.db && STATUS_LABELS[data.db] ? data.db : 'error';

    if (statusEl) statusEl.dataset.state = state;
    if (labelEl) labelEl.textContent = STATUS_LABELS[state];
    if (rttEl) rttEl.textContent = `${elapsed} ms`;
    if (onData) onData({ ...data, state, elapsed });
  } catch {
    if (statusEl) statusEl.dataset.state = 'error';
    if (labelEl) labelEl.textContent = STATUS_LABELS.error;
    if (rttEl) rttEl.textContent = 'offline';
    if (onData) onData({ status: 'offline', state: 'error', elapsed: null });
  }
}
