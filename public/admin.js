import { escapeHtml, refreshHealth } from './ui.js';

const TOKEN_KEY = 'phygineer_pb_admin_token';

const loginPanel = document.getElementById('login-panel');
const consoleEl = document.getElementById('admin-console');
const signoutBtn = document.getElementById('signout-btn');
const loginForm = document.getElementById('login-form');
const loginMsg = document.getElementById('login-msg');
const emailBadge = document.getElementById('admin-email-badge');

const catForm = document.getElementById('cat-form');
const catMsg = document.getElementById('cat-msg');
const catList = document.getElementById('admin-cat-list');
const catAccentInput = document.getElementById('cat-accent');
const catAccentPicker = document.getElementById('cat-accent-picker');

const expForm = document.getElementById('exp-form');
const expMsg = document.getElementById('exp-msg');
const expList = document.getElementById('admin-exp-list');
const expCatSelect = document.getElementById('exp-cat-id');

let categoriesCache = [];
let experimentsCache = [];

function getToken() {
  return sessionStorage.getItem(TOKEN_KEY) || '';
}

function setToken(token) {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

async function apiFetch(url, options = {}) {
  const token = getToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  const res = await fetch(url, { ...options, headers });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) showSignedOut('Session expired. Please sign in again.');
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function showSignedOut(message = '') {
  setToken('');
  loginPanel.hidden = false;
  consoleEl.hidden = true;
  signoutBtn.hidden = true;
  loginMsg.textContent = message;
}

function showSignedIn(admin) {
  loginPanel.hidden = true;
  consoleEl.hidden = false;
  signoutBtn.hidden = false;
  emailBadge.textContent = admin?.email || 'Authenticated admin';
}

function setCategoryColor(hex) {
  const validHex = /^#[0-9a-fA-F]{6}$/.test(String(hex || '').trim())
    ? String(hex).trim()
    : '#22c55e';
  catAccentInput.value = validHex;
  catAccentPicker.value = validHex;
}

catAccentPicker.addEventListener('input', () => {
  catAccentInput.value = catAccentPicker.value;
});

catAccentInput.addEventListener('input', () => {
  if (/^#[0-9a-fA-F]{6}$/.test(catAccentInput.value.trim())) {
    catAccentPicker.value = catAccentInput.value.trim();
  }
});

function resetCategoryForm() {
  catForm.reset();
  document.getElementById('cat-id').value = '';
  document.getElementById('cat-icon').value = 'atom';
  setCategoryColor('#22c55e');
  document.getElementById('cat-order').value = '0';
}

function resetExperimentForm() {
  expForm.reset();
  document.getElementById('exp-id').value = '';
  document.getElementById('exp-icon').value = 'wave';
  document.getElementById('exp-status').value = 'active';
  document.getElementById('exp-difficulty').value = 'intermediate';
  document.getElementById('exp-order').value = '0';
}

async function loadCatalog() {
  const [cats, exps] = await Promise.all([
    apiFetch('/rest/categories'),
    apiFetch('/rest/experiments?limit=50&page=1'),
  ]);

  categoriesCache = cats.items || [];
  experimentsCache = exps.items || [];

  expCatSelect.innerHTML = categoriesCache
    .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
    .join('');

  catList.innerHTML = categoriesCache
    .map(
      (c) => `
      <div class="admin-row">
        <div>
          <span class="color-dot" style="background: ${escapeHtml(c.accent || '#22c55e')}"></span>
          <strong>${escapeHtml(c.name)}</strong>
          <span class="mono muted">/${escapeHtml(c.slug)} · ${escapeHtml(c.icon)} · ${c.experiment_count} exp</span>
        </div>
        <div class="admin-row-actions">
          <button type="button" class="btn btn-ghost mono" data-edit-cat="${c.id}">Edit</button>
          <button type="button" class="btn btn-ghost mono" data-del-cat="${c.id}">Delete</button>
        </div>
      </div>
    `,
    )
    .join('');

  expList.innerHTML = experimentsCache
    .map(
      (e) => `
      <div class="admin-row">
        <div>
          <strong class="mono">${escapeHtml(e.name)}</strong>
          <span>${escapeHtml(e.title)}</span>
          <span class="mono muted">${escapeHtml(e.category_name)} · ${escapeHtml(e.status)}</span>
        </div>
        <div class="admin-row-actions">
          <button type="button" class="btn btn-ghost mono" data-edit-exp="${e.id}">Edit</button>
          <button type="button" class="btn btn-ghost mono" data-del-exp="${e.id}">Delete</button>
        </div>
      </div>
    `,
    )
    .join('');
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginMsg.textContent = 'Signing in…';
  try {
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;
    const data = await apiFetch('/rest/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setToken(data.token);
    loginMsg.textContent = '';
    showSignedIn(data.admin);
    await loadCatalog();
  } catch (err) {
    loginMsg.textContent = err.message;
  }
});

signoutBtn.addEventListener('click', () => showSignedOut());

catForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  catMsg.textContent = 'Saving…';
  const id = document.getElementById('cat-id').value;
  const payload = {
    name: document.getElementById('cat-name').value,
    slug: document.getElementById('cat-slug').value || undefined,
    title: document.getElementById('cat-title').value,
    icon: document.getElementById('cat-icon').value,
    accent: document.getElementById('cat-accent').value,
    sort_order: Number(document.getElementById('cat-order').value || 0),
    description: document.getElementById('cat-desc').value,
  };

  try {
    if (id) {
      await apiFetch(`/rest/categories/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    } else {
      await apiFetch('/rest/categories', { method: 'POST', body: JSON.stringify(payload) });
    }
    resetCategoryForm();
    catMsg.textContent = 'Saved.';
    await loadCatalog();
  } catch (err) {
    catMsg.textContent = err.message;
  }
});

expForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  expMsg.textContent = 'Saving…';
  const id = document.getElementById('exp-id').value;
  const payload = {
    category_id: Number(expCatSelect.value),
    name: document.getElementById('exp-name').value,
    title: document.getElementById('exp-title').value,
    slug: document.getElementById('exp-slug').value || undefined,
    icon: document.getElementById('exp-icon').value,
    status: document.getElementById('exp-status').value,
    difficulty: document.getElementById('exp-difficulty').value,
    equation: document.getElementById('exp-equation').value || null,
    sort_order: Number(document.getElementById('exp-order').value || 0),
    summary: document.getElementById('exp-summary').value,
  };

  try {
    if (id) {
      await apiFetch(`/rest/experiments/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    } else {
      await apiFetch('/rest/experiments', { method: 'POST', body: JSON.stringify(payload) });
    }
    resetExperimentForm();
    expMsg.textContent = 'Saved.';
    await loadCatalog();
  } catch (err) {
    expMsg.textContent = err.message;
  }
});

document.getElementById('cat-reset').addEventListener('click', resetCategoryForm);
document.getElementById('exp-reset').addEventListener('click', resetExperimentForm);

catList.addEventListener('click', async (event) => {
  const editId = event.target.closest('[data-edit-cat]')?.dataset.editCat;
  const delId = event.target.closest('[data-del-cat]')?.dataset.delCat;

  if (editId) {
    const cat = categoriesCache.find((c) => String(c.id) === editId);
    if (!cat) return;
    document.getElementById('cat-id').value = String(cat.id);
    document.getElementById('cat-name').value = cat.name;
    document.getElementById('cat-slug').value = cat.slug;
    document.getElementById('cat-title').value = cat.title;
    document.getElementById('cat-icon').value = cat.icon;
    setCategoryColor(cat.accent);
    document.getElementById('cat-order').value = String(cat.sort_order ?? 0);
    document.getElementById('cat-desc').value = cat.description ?? '';
  } else if (delId) {
    await apiFetch(`/rest/categories/${delId}`, { method: 'DELETE' });
    await loadCatalog();
  }
});

expList.addEventListener('click', async (event) => {
  const editId = event.target.closest('[data-edit-exp]')?.dataset.editExp;
  const delId = event.target.closest('[data-del-exp]')?.dataset.delExp;

  if (editId) {
    const exp = experimentsCache.find((e) => String(e.id) === editId);
    if (!exp) return;
    document.getElementById('exp-id').value = String(exp.id);
    expCatSelect.value = String(exp.category_id);
    document.getElementById('exp-name').value = exp.name;
    document.getElementById('exp-title').value = exp.title;
    document.getElementById('exp-slug').value = exp.slug;
    document.getElementById('exp-icon').value = exp.icon;
    document.getElementById('exp-status').value = exp.status;
    document.getElementById('exp-difficulty').value = exp.difficulty;
    document.getElementById('exp-equation').value = exp.equation ?? '';
    document.getElementById('exp-order').value = String(exp.sort_order ?? 0);
    document.getElementById('exp-summary').value = exp.summary ?? '';
  } else if (delId) {
    await apiFetch(`/rest/experiments/${delId}`, { method: 'DELETE' });
    await loadCatalog();
  }
});

async function bootstrap() {
  refreshHealth();
  if (!getToken()) return;
  try {
    const session = await apiFetch('/rest/auth/session');
    if (session?.token) setToken(session.token);
    showSignedIn(session?.admin);
    await loadCatalog();
  } catch {
    showSignedOut();
  }
}

bootstrap();
