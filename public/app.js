const statusEl = document.getElementById('db-status');
const labelEl = document.getElementById('db-label');

const LABELS = {
  connected: 'DB connected',
  unconfigured: 'DB unconfigured',
  error: 'DB disconnected',
};

async function refreshDbStatus() {
  try {
    const res = await fetch('/health', { cache: 'no-store' });
    const data = await res.json();
    const state = data.db && LABELS[data.db] ? data.db : 'error';
    statusEl.dataset.state = state;
    labelEl.textContent = LABELS[state];
  } catch {
    statusEl.dataset.state = 'error';
    labelEl.textContent = LABELS.error;
  }
}

refreshDbStatus();
