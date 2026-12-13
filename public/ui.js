import { ICON_SVGS } from './icons.js';

const STATUS_LABELS = {
  connected: 'DB connected',
  unconfigured: 'DB unconfigured',
  error: 'DB disconnected',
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
