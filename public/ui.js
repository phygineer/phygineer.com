const STATUS_LABELS = {
  connected: 'DB connected',
  unconfigured: 'DB unconfigured',
  error: 'DB disconnected',
};

const ICON_SVGS = {
  atom: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <circle cx="24" cy="24" r="19" stroke="currentColor" stroke-opacity="0.14" stroke-width="1"/>
    <circle cx="24" cy="24" r="7.5" fill="currentColor" fill-opacity="0.16" class="ico-pulse"/>
    <circle cx="24" cy="24" r="3.2" fill="currentColor"/>
    <g class="ico-orbit-a">
      <ellipse cx="24" cy="24" rx="19" ry="7.2" stroke="currentColor" stroke-width="1.6"/>
      <circle cx="43" cy="24" r="2.1" fill="currentColor"/>
    </g>
    <g class="ico-orbit-b">
      <ellipse cx="24" cy="24" rx="19" ry="7.2" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.82" transform="rotate(60 24 24)"/>
      <circle cx="14.5" cy="7.5" r="1.9" fill="currentColor"/>
    </g>
    <ellipse cx="24" cy="24" rx="19" ry="7.2" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.65" transform="rotate(120 24 24)" class="ico-orbit-c"/>
  </svg>`,
  flask: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <path d="M18 9h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M20 9v10.2l-8.4 14.5A3.4 3.4 0 0 0 14.5 39h19a3.4 3.4 0 0 0 2.9-5.3L28 19.2V9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14.2 29.2h19.6l2.6 4.5A3.4 3.4 0 0 1 33.5 39h-19a3.4 3.4 0 0 1-2.9-5.3l2.6-4.5Z" fill="currentColor" fill-opacity="0.22"/>
    <path d="M14.5 29.2c3-.9 6.2.9 9.5 0s6.5-.9 9.5 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M22.5 16h3M22 22h4" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.4" stroke-linecap="round"/>
    <circle cx="20.5" cy="33.5" r="1.6" fill="currentColor" class="ico-float-a"/>
    <circle cx="27" cy="31.8" r="1.3" fill="currentColor" class="ico-float-b"/>
    <circle cx="24" cy="26.5" r="1.1" fill="currentColor" class="ico-float-c"/>
  </svg>`,
  dna: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <g class="ico-pulse">
      <path d="M16 8c0 8 16 8 16 16s-16 8-16 16" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M32 8c0 8-16 8-16 16s16 8 16 16" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-opacity="0.68"/>
      <path d="M18 12.5h12M18 35.5h12M17 17.5h14M17 30.5h14M20.5 24h7" stroke="currentColor" stroke-width="1.5" stroke-opacity="0.65" stroke-linecap="round"/>
      <circle cx="16" cy="12.5" r="1.8" fill="currentColor"/>
      <circle cx="32" cy="12.5" r="1.8" fill="currentColor"/>
      <circle cx="32" cy="35.5" r="1.8" fill="currentColor"/>
      <circle cx="16" cy="35.5" r="1.8" fill="currentColor"/>
    </g>
  </svg>`,
  sigma: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <rect x="8" y="8" width="32" height="32" rx="8" stroke="currentColor" stroke-opacity="0.18" stroke-width="1.2" stroke-dasharray="3 3"/>
    <path d="M24 10v28M10 24h28" stroke="currentColor" stroke-opacity="0.14" stroke-width="1"/>
    <path d="M32.5 14.5H16.2l9.4 9.5-9.4 9.5h16.3" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="ico-draw"/>
    <circle cx="32.5" cy="14.5" r="1.9" fill="currentColor" class="ico-pulse"/>
    <circle cx="32.5" cy="33.5" r="1.9" fill="currentColor" class="ico-pulse"/>
  </svg>`,
  wave: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <path d="M6 24h36" stroke="currentColor" stroke-opacity="0.2" stroke-width="1.2" stroke-dasharray="3 3"/>
    <path d="M6 24c4-11 8-11 12 0s8 11 12 0 8-11 12 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="ico-pulse"/>
    <circle cx="12" cy="15.8" r="1.9" fill="currentColor" class="ico-float-a"/>
    <circle cx="36" cy="15.8" r="1.9" fill="currentColor" class="ico-float-b"/>
  </svg>`,
  orbit: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <circle cx="24" cy="24" r="7" fill="currentColor" fill-opacity="0.16"/>
    <circle cx="24" cy="24" r="3.6" fill="currentColor"/>
    <g class="ico-spin">
      <circle cx="24" cy="24" r="16" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 4"/>
      <circle cx="40" cy="24" r="2.4" fill="currentColor"/>
    </g>
  </svg>`,
  cpu: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <rect x="13" y="13" width="22" height="22" rx="4" stroke="currentColor" stroke-width="1.7"/>
    <rect x="19" y="19" width="10" height="10" rx="2" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.5" class="ico-pulse"/>
    <path d="M19 8v5M29 8v5M19 35v5M29 35v5M8 19h5M8 29h5M35 19h5M35 29h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`,
  gamepad: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <path d="M17 14h14c3.8 0 6.2 2.2 7.4 5.9l3 9.8c1.3 4.4-4.2 7.1-6.9 3.5l-3.4-4.5a4 4 0 0 0-3.2-1.5h-7.8a4 4 0 0 0-3.2 1.5l-3.4 4.5c-2.7 3.6-8.2.9-6.9-3.5l3-9.8C10.8 16.2 13.2 14 17 14Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M16 20v8M12 24h8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
    <circle cx="31.5" cy="21.5" r="1.8" fill="currentColor" class="ico-pulse"/>
    <circle cx="35.5" cy="25.5" r="1.8" fill="currentColor" class="ico-pulse"/>
  </svg>`,
  phi: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <circle cx="24" cy="24" r="19" stroke="currentColor" stroke-opacity="0.16" stroke-width="1.2" stroke-dasharray="3 3"/>
    <ellipse cx="24" cy="24" rx="13.5" ry="9.5" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.9" class="ico-pulse"/>
    <path d="M24 8v32M20 8.5h8M20 39.5h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="24" cy="24" r="2.6" fill="currentColor" class="ico-pulse"/>
  </svg>`,
  compass: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <circle cx="24" cy="24" r="17" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.4"/>
    <circle cx="24" cy="24" r="13" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 4"/>
    <path d="m29.5 18.5-3.4 8.9-8.9 3.4 3.4-8.9 8.9-3.4Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" class="ico-pulse"/>
    <circle cx="24" cy="24" r="2" fill="currentColor"/>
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

let menuInitialized = false;

export function initHeaderMenu() {
  if (menuInitialized) return;
  const headerRight = document.querySelector('.header-right');
  if (!headerRight) return;
  menuInitialized = true;

  const currentPath = window.location.pathname;
  const wrapper = document.createElement('div');
  wrapper.className = 'header-menu';
  wrapper.innerHTML = `
    <button type="button" class="menu-trigger mono" aria-haspopup="true" aria-expanded="false">
      <span>Menu</span>
      <svg class="menu-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </button>
    <div class="menu-dropdown" role="menu" hidden>
      <a class="menu-item" href="/" role="menuitem" ${currentPath === '/' ? 'aria-current="page"' : ''}>
        <span class="menu-item-title">Topics</span>
        <span class="menu-item-sub mono">Research home</span>
      </a>
      <a class="menu-item" href="/about" role="menuitem" ${currentPath === '/about' ? 'aria-current="page"' : ''}>
        <span class="menu-item-title">About</span>
        <span class="menu-item-sub mono">Open source research lab</span>
      </a>
      <a class="menu-item" href="/support" role="menuitem" ${currentPath === '/support' ? 'aria-current="page"' : ''}>
        <span class="menu-item-title">Support</span>
        <span class="menu-item-sub mono">support@phygineer.com</span>
      </a>
      <a class="menu-item" href="https://github.com/phygineer/phygineer.com" role="menuitem" target="_blank" rel="noopener">
        <span class="menu-item-title">GitHub ↗</span>
        <span class="menu-item-sub mono">Open source code</span>
      </a>
      <a class="menu-item" href="/admin" role="menuitem" ${currentPath === '/admin' ? 'aria-current="page"' : ''}>
        <span class="menu-item-title">Admin Login</span>
        <span class="menu-item-sub mono">Manage catalog</span>
      </a>
    </div>
  `;

  headerRight.appendChild(wrapper);

  const trigger = wrapper.querySelector('.menu-trigger');
  const dropdown = wrapper.querySelector('.menu-dropdown');

  function setOpen(open) {
    dropdown.hidden = !open;
    wrapper.classList.toggle('is-open', open);
    trigger.setAttribute('aria-expanded', String(open));
  }

  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    setOpen(dropdown.hidden);
  });

  document.addEventListener('click', (event) => {
    if (!wrapper.contains(event.target)) {
      setOpen(false);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      setOpen(false);
    }
  });
}

export async function refreshHealth(onData) {
  initHeaderMenu();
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
