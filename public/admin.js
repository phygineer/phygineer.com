import { ICON_NAMES } from './icons.js';
import { escapeHtml, refreshHealth, renderIcon } from './ui.js';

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
const expMeta = document.getElementById('exp-meta');
const expPagination = document.getElementById('exp-pagination');
const expFilters = document.getElementById('exp-filters');
const filterQ = document.getElementById('exp-filter-q');
const filterCat = document.getElementById('exp-filter-cat');
const filterVisibility = document.getElementById('exp-filter-visibility');
const filterStatus = document.getElementById('exp-filter-status');

const catEditor = document.getElementById('cat-editor');
const catEditorLabel = document.getElementById('cat-editor-label');
const expEditor = document.getElementById('exp-editor');
const expEditorLabel = document.getElementById('exp-editor-label');

const confirmDialog = document.getElementById('confirm-dialog');
const confirmTitle = document.getElementById('confirm-title');
const confirmMessage = document.getElementById('confirm-message');
const confirmHideBtn = document.getElementById('confirm-hide');
const confirmDeleteBtn = document.getElementById('confirm-delete');
const confirmTypeWrap = document.getElementById('confirm-type-wrap');
const confirmTypeInput = document.getElementById('confirm-type');

const selectPage = document.getElementById('exp-select-page');
const bulkCount = document.getElementById('exp-bulk-count');
const selectAllBtn = document.getElementById('exp-select-all');
const selectClearBtn = document.getElementById('exp-select-clear');
const bulkActions = document.getElementById('exp-bulk-actions');

const expImportFile = document.getElementById('exp-import-file');
const expImportCat = document.getElementById('exp-import-cat');
const expBundleInput = document.getElementById('exp-bundle');
const expBundleStatus = document.getElementById('exp-bundle-status');

const EXP_PAGE_SIZE = 20;

let categoriesCache = [];
let experimentsCache = [];
let expPage = 1;
let expTotal = 0;
// Bulk selection: explicit ids, or every experiment matching the current filters.
const selectedIds = new Set();
let selectAllMatching = false;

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

  let res;
  try {
    res = await fetch(url, { ...options, headers });
  } catch {
    // The browser got no response at all (server down, restarting, or the connection dropped).
    throw new Error('No response from the server: it may be restarting or down. Check the server log and try again.');
  }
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

function simUrl(exp) {
  return `/experiments/${encodeURIComponent(exp.slug)}/sim`;
}

function renderBundleStatus(exp) {
  if (!exp?.bundle_entry) {
    expBundleStatus.textContent = exp ? 'No simulation uploaded.' : 'Choose a file to upload it when you save.';
    return;
  }
  const when = exp.bundle_updated_at ? new Date(exp.bundle_updated_at).toLocaleString() : '';
  expBundleStatus.innerHTML = `
    Current: <strong>${escapeHtml(exp.bundle_entry)}</strong>${when ? ` · uploaded ${escapeHtml(when)}` : ''}
    · <a href="${simUrl(exp)}" target="_blank" rel="noopener">Open ↗</a>
    · <button type="button" class="link-btn mono" data-remove-bundle="${exp.id}">Remove</button>
    <span class="muted">— choosing a new file replaces it.</span>`;
}

async function uploadBundle(id, file) {
  return apiFetch(`/rest/experiments/${id}/bundle`, {
    method: 'PUT',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name),
    },
    body: file,
  });
}

// Icon fields: a text input (icon name, image URL or /path) with a live preview and a grid of
// the built-in icons. Call syncIconField after setting the input's value from code.
function setupIconField(prefix) {
  const input = document.getElementById(`${prefix}-icon`);
  const grid = document.getElementById(`${prefix}-icon-grid`);
  grid.innerHTML = ICON_NAMES.map(
    (name) => `<button type="button" class="icon-choice" data-icon="${name}" title="${name}" aria-label="${name}" aria-pressed="false">
        ${renderIcon(name)}<span class="mono">${name}</span>
      </button>`,
  ).join('');
  grid.addEventListener('click', (event) => {
    const choice = event.target.closest('[data-icon]');
    if (!choice) return;
    input.value = choice.dataset.icon;
    syncIconField(prefix);
  });
  input.addEventListener('input', () => syncIconField(prefix));
  syncIconField(prefix);
}

function syncIconField(prefix) {
  const value = document.getElementById(`${prefix}-icon`).value.trim();
  document.getElementById(`${prefix}-icon-preview`).innerHTML = value ? renderIcon(value) : '';
  for (const choice of document.querySelectorAll(`#${prefix}-icon-grid [data-icon]`)) {
    choice.setAttribute('aria-pressed', String(choice.dataset.icon === value));
  }
}

setupIconField('cat');
setupIconField('exp');

function resetCategoryForm() {
  catForm.reset();
  document.getElementById('cat-id').value = '';
  document.getElementById('cat-icon').value = 'atom';
  syncIconField('cat');
  document.getElementById('cat-enabled').checked = true;
  setCategoryColor('#22c55e');
  document.getElementById('cat-order').value = '0';
  catEditorLabel.textContent = '+ New category';
  catEditor.open = false;
}

function resetExperimentForm() {
  expForm.reset();
  document.getElementById('exp-id').value = '';
  document.getElementById('exp-icon').value = 'wave';
  syncIconField('exp');
  document.getElementById('exp-status').value = 'active';
  document.getElementById('exp-difficulty').value = 'intermediate';
  document.getElementById('exp-order').value = '0';
  document.getElementById('exp-enabled').checked = true;
  renderBundleStatus(null);
  expEditorLabel.textContent = '+ New experiment';
  expEditor.open = false;
}

/**
 * Ask the admin to confirm a delete. Resolves to 'delete', 'hide' or 'cancel'.
 * "Hide instead" is offered only while the item is still visible.
 */
function confirmDelete({ title, message, canHide, requireTyping = false }) {
  confirmTitle.textContent = title;
  confirmMessage.textContent = message;
  confirmHideBtn.hidden = !canHide;
  confirmTypeWrap.hidden = !requireTyping;
  confirmTypeInput.value = '';
  confirmDeleteBtn.disabled = requireTyping;
  confirmDialog.returnValue = 'cancel';
  confirmDialog.showModal();
  return new Promise((resolve) => {
    confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue || 'cancel'), {
      once: true,
    });
  });
}

confirmTypeInput.addEventListener('input', () => {
  confirmDeleteBtn.disabled = confirmTypeInput.value.trim().toUpperCase() !== 'DELETE';
});

function currentFilters() {
  return {
    q: filterQ.value.trim(),
    category: filterCat.value,
    visibility: filterVisibility.value,
    status: filterStatus.value,
  };
}

function selectionCount() {
  return selectAllMatching ? expTotal : selectedIds.size;
}

function clearSelection() {
  selectedIds.clear();
  selectAllMatching = false;
}

function renderBulkBar() {
  const count = selectionCount();
  const pageIds = experimentsCache.map((e) => String(e.id));
  const pageSelected = pageIds.filter((id) => selectAllMatching || selectedIds.has(id)).length;

  selectPage.checked = pageIds.length > 0 && pageSelected === pageIds.length;
  selectPage.indeterminate = pageSelected > 0 && pageSelected < pageIds.length;
  selectPage.disabled = pageIds.length === 0;

  if (selectAllMatching) bulkCount.textContent = `All ${count} matching selected`;
  else bulkCount.textContent = count ? `${count} selected` : 'Select page';

  const canSelectAll = !selectAllMatching && count > 0 && expTotal > count;
  selectAllBtn.hidden = !canSelectAll;
  selectAllBtn.textContent = `Select all ${expTotal} matching`;
  selectClearBtn.hidden = count === 0;
  bulkActions.hidden = count === 0;

  for (const box of expList.querySelectorAll('[data-select-exp]')) {
    box.checked = selectAllMatching || selectedIds.has(box.dataset.selectExp);
  }
}

function visibilitySwitch({ kind, id, enabled, label }) {
  return `
    <label class="switch" title="${enabled ? 'Visible — click to hide' : 'Hidden — click to show'}">
      <input type="checkbox" data-toggle-${kind}="${id}" ${enabled ? 'checked' : ''}
        aria-label="${escapeHtml(label)} visible on site" />
      <span class="switch-track" aria-hidden="true"></span>
      <span class="mono switch-label">${enabled ? 'Visible' : 'Hidden'}</span>
    </label>`;
}

function renderCategories() {
  const options = categoriesCache.map(
    (c) => `<option value="${c.id}">${escapeHtml(c.name)}${c.enabled ? '' : ' (hidden)'}</option>`,
  );
  const selectedFormCat = expCatSelect.value;
  expCatSelect.innerHTML = options.join('');
  if (selectedFormCat) expCatSelect.value = selectedFormCat;

  const selectedImport = expImportCat.value;
  expImportCat.innerHTML = `<option value="">category from experiment.json</option>${options.join('')}`;
  expImportCat.value = categoriesCache.some((c) => String(c.id) === selectedImport) ? selectedImport : '';

  const selectedFilter = filterCat.value;
  filterCat.innerHTML = `<option value="">all categories</option>${options.join('')}`;
  filterCat.value = categoriesCache.some((c) => String(c.id) === selectedFilter) ? selectedFilter : '';

  if (categoriesCache.length === 0) {
    catList.innerHTML = '<p class="muted">No categories yet.</p>';
    return;
  }

  catList.innerHTML = categoriesCache
    .map(
      (c) => `
      <div class="admin-row${c.enabled ? '' : ' is-hidden'}">
        <div>
          <span class="color-dot" style="background: ${escapeHtml(c.accent || '#22c55e')}"></span>
          <strong>${escapeHtml(c.name)}</strong>
          <span class="mono muted">/${escapeHtml(c.slug)} · ${escapeHtml(c.icon)}</span>
          <button type="button" class="link-btn mono" data-filter-cat="${c.id}"
            title="Show this category's experiments">
            ${c.visible_experiment_count}/${c.experiment_count} exp visible
          </button>
        </div>
        <div class="admin-row-actions">
          ${visibilitySwitch({ kind: 'cat', id: c.id, enabled: c.enabled, label: c.name })}
          <button type="button" class="btn btn-ghost mono" data-edit-cat="${c.id}">Edit</button>
          <button type="button" class="btn btn-ghost btn-danger-ghost mono" data-del-cat="${c.id}">Delete</button>
        </div>
      </div>
    `,
    )
    .join('');
}

function renderExperiments(items, pagination) {
  expMeta.textContent = `${pagination.total} ${pagination.total === 1 ? 'experiment' : 'experiments'}`;

  if (items.length === 0) {
    expList.innerHTML = '<p class="muted">No experiments match these filters.</p>';
  } else {
    expList.innerHTML = items
      .map((e) => {
        const hiddenByCategory = e.enabled && !e.category_enabled;
        return `
      <div class="admin-row${e.visible ? '' : ' is-hidden'}">
        <div>
          <input type="checkbox" class="row-check" data-select-exp="${e.id}"
            aria-label="Select ${escapeHtml(e.name)} ${escapeHtml(e.title)}" />
          <strong class="mono">${escapeHtml(e.name)}</strong>
          <span>${escapeHtml(e.title)}</span>
          <span class="mono muted">
            <span class="color-dot inline" style="background: ${escapeHtml(e.category_accent || '#22c55e')}"></span>
            ${escapeHtml(e.category_name)} · ${escapeHtml(e.status)} · ${escapeHtml(e.difficulty)}
          </span>
          ${e.bundle_entry ? `<a class="badge mono" href="${simUrl(e)}" target="_blank" rel="noopener" title="Open uploaded simulation">sim ↗</a>` : ''}
          ${hiddenByCategory ? '<span class="badge mono" title="Its category is hidden">hidden by category</span>' : ''}
        </div>
        <div class="admin-row-actions">
          ${visibilitySwitch({ kind: 'exp', id: e.id, enabled: e.enabled, label: e.title })}
          <button type="button" class="btn btn-ghost mono" data-edit-exp="${e.id}">Edit</button>
          <button type="button" class="btn btn-ghost mono" data-export-exp="${e.id}" title="Download as importable .zip">Export</button>
          <button type="button" class="btn btn-ghost btn-danger-ghost mono" data-del-exp="${e.id}">Delete</button>
        </div>
      </div>`;
      })
      .join('');
  }

  renderPagination(pagination);
}

function renderPagination({ page, totalPages }) {
  if (totalPages <= 1) {
    expPagination.innerHTML = '';
    return;
  }

  const pages = new Set([1, totalPages, page - 1, page, page + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  const buttons = [];
  let prev = 0;
  for (const p of sorted) {
    if (p - prev > 1) buttons.push('<span class="mono muted">…</span>');
    buttons.push(
      `<button type="button" class="page-btn mono${p === page ? ' is-active' : ''}" data-page="${p}"
        ${p === page ? 'aria-current="page"' : ''}>${p}</button>`,
    );
    prev = p;
  }

  expPagination.innerHTML = `
    <button type="button" class="page-btn mono" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>← Prev</button>
    ${buttons.join('')}
    <button type="button" class="page-btn mono" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>Next →</button>`;
}

async function loadCategories() {
  const cats = await apiFetch('/rest/categories?include_hidden=1');
  categoriesCache = cats.items || [];
  renderCategories();
}

async function loadExperiments() {
  const params = new URLSearchParams({
    include_hidden: '1',
    page: String(expPage),
    limit: String(EXP_PAGE_SIZE),
  });
  if (filterQ.value.trim()) params.set('q', filterQ.value.trim());
  if (filterCat.value) params.set('category', filterCat.value);
  if (filterVisibility.value) params.set('visibility', filterVisibility.value);
  if (filterStatus.value) params.set('status', filterStatus.value);

  const data = await apiFetch(`/rest/experiments?${params.toString()}`);
  if (data.pagination.page > data.pagination.totalPages) {
    expPage = data.pagination.totalPages;
    return loadExperiments();
  }
  experimentsCache = data.items || [];
  expTotal = data.pagination.total;
  renderExperiments(experimentsCache, data.pagination);
  renderBulkBar();
}

async function loadCatalog() {
  await loadCategories();
  await loadExperiments();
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
    enabled: document.getElementById('cat-enabled').checked,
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
    // Blank: a new experiment gets the category's next code; an existing one keeps its code.
    name: document.getElementById('exp-name').value.trim() || undefined,
    title: document.getElementById('exp-title').value,
    slug: document.getElementById('exp-slug').value || undefined,
    icon: document.getElementById('exp-icon').value,
    status: document.getElementById('exp-status').value,
    difficulty: document.getElementById('exp-difficulty').value,
    equation: document.getElementById('exp-equation').value || null,
    sort_order: Number(document.getElementById('exp-order').value || 0),
    summary: document.getElementById('exp-summary').value,
    enabled: document.getElementById('exp-enabled').checked,
  };

  let saved;
  try {
    saved = id
      ? await apiFetch(`/rest/experiments/${id}`, { method: 'PATCH', body: JSON.stringify(payload) })
      : await apiFetch('/rest/experiments', { method: 'POST', body: JSON.stringify(payload) });
  } catch (err) {
    expMsg.textContent = err.message;
    return;
  }

  const file = expBundleInput.files[0];
  if (file) {
    // Keep the saved id in the form so retrying the upload updates instead of creating a duplicate.
    document.getElementById('exp-id').value = String(saved.id);
    expEditorLabel.textContent = `Editing experiment: ${saved.name} — ${saved.title}`;
    expMsg.textContent = `Saved. Uploading ${file.name}…`;
    try {
      await uploadBundle(saved.id, file);
    } catch (err) {
      expMsg.textContent = `Saved, but the upload failed: ${err.message}`;
      renderBundleStatus(saved);
      await loadCatalog();
      return;
    }
  }

  resetExperimentForm();
  expMsg.textContent = file ? 'Saved and uploaded.' : 'Saved.';
  await loadCatalog();
});

expBundleStatus.addEventListener('click', async (event) => {
  const removeId = event.target.closest('[data-remove-bundle]')?.dataset.removeBundle;
  if (!removeId) return;
  const choice = await confirmDelete({
    title: 'Remove the uploaded simulation?',
    message: 'This deletes the uploaded files. The experiment itself stays.',
    canHide: false,
  });
  if (choice !== 'delete') return;
  try {
    const updated = await apiFetch(`/rest/experiments/${removeId}/bundle`, { method: 'DELETE' });
    renderBundleStatus(updated);
    expMsg.textContent = 'Simulation removed.';
  } catch (err) {
    expMsg.textContent = err.message;
  }
  await loadExperiments();
});

document.getElementById('cat-reset').addEventListener('click', resetCategoryForm);
document.getElementById('exp-reset').addEventListener('click', resetExperimentForm);

async function setEnabled(kind, id, enabled, msgEl) {
  const path = kind === 'cat' ? 'categories' : 'experiments';
  try {
    await apiFetch(`/rest/${path}/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
    msgEl.textContent = '';
  } catch (err) {
    msgEl.textContent = err.message;
  }
  // A category toggle changes which experiments are visible, so refresh both lists.
  await loadCatalog();
}

catList.addEventListener('change', (event) => {
  const toggleId = event.target.dataset?.toggleCat;
  if (toggleId) setEnabled('cat', toggleId, event.target.checked, catMsg);
});

expList.addEventListener('change', (event) => {
  const toggleId = event.target.dataset?.toggleExp;
  if (toggleId) setEnabled('exp', toggleId, event.target.checked, expMsg);
});

catList.addEventListener('click', async (event) => {
  const editId = event.target.closest('[data-edit-cat]')?.dataset.editCat;
  const delId = event.target.closest('[data-del-cat]')?.dataset.delCat;
  const filterId = event.target.closest('[data-filter-cat]')?.dataset.filterCat;

  if (filterId) {
    filterCat.value = filterId;
    expPage = 1;
    await loadExperiments();
    expFilters.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (editId) {
    const cat = categoriesCache.find((c) => String(c.id) === editId);
    if (!cat) return;
    document.getElementById('cat-id').value = String(cat.id);
    document.getElementById('cat-name').value = cat.name;
    document.getElementById('cat-slug').value = cat.slug;
    document.getElementById('cat-title').value = cat.title;
    document.getElementById('cat-icon').value = cat.icon;
    syncIconField('cat');
    setCategoryColor(cat.accent);
    document.getElementById('cat-order').value = String(cat.sort_order ?? 0);
    document.getElementById('cat-desc').value = cat.description ?? '';
    document.getElementById('cat-enabled').checked = cat.enabled;
    catEditorLabel.textContent = `Editing category: ${cat.name}`;
    catEditor.open = true;
    catEditor.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (delId) {
    const cat = categoriesCache.find((c) => String(c.id) === delId);
    if (!cat) return;
    const count = cat.experiment_count;
    const choice = await confirmDelete({
      title: `Delete category “${cat.name}”?`,
      message:
        count > 0
          ? `This permanently deletes the category and all ${count} of its experiments. This cannot be undone.`
          : 'This permanently deletes the category. This cannot be undone.',
      canHide: cat.enabled,
    });
    if (choice === 'hide') {
      await setEnabled('cat', delId, false, catMsg);
    } else if (choice === 'delete') {
      try {
        await apiFetch(`/rest/categories/${delId}`, { method: 'DELETE' });
        if (document.getElementById('cat-id').value === delId) resetCategoryForm();
        catMsg.textContent = `Deleted ${cat.name}.`;
      } catch (err) {
        catMsg.textContent = err.message;
      }
      await loadCatalog();
    }
  }
});

expList.addEventListener('click', async (event) => {
  const editId = event.target.closest('[data-edit-exp]')?.dataset.editExp;
  const delId = event.target.closest('[data-del-exp]')?.dataset.delExp;
  const exportId = event.target.closest('[data-export-exp]')?.dataset.exportExp;

  if (exportId) {
    const exp = experimentsCache.find((e) => String(e.id) === exportId);
    try {
      await downloadExport(exportId, exp?.slug ?? `experiment-${exportId}`);
    } catch (err) {
      expMsg.textContent = err.message;
    }
  } else if (editId) {
    const exp = experimentsCache.find((e) => String(e.id) === editId);
    if (!exp) return;
    document.getElementById('exp-id').value = String(exp.id);
    expCatSelect.value = String(exp.category_id);
    document.getElementById('exp-name').value = exp.name;
    document.getElementById('exp-title').value = exp.title;
    document.getElementById('exp-slug').value = exp.slug;
    document.getElementById('exp-icon').value = exp.icon;
    syncIconField('exp');
    document.getElementById('exp-status').value = exp.status;
    document.getElementById('exp-difficulty').value = exp.difficulty;
    document.getElementById('exp-equation').value = exp.equation ?? '';
    document.getElementById('exp-order').value = String(exp.sort_order ?? 0);
    document.getElementById('exp-summary').value = exp.summary ?? '';
    document.getElementById('exp-enabled').checked = exp.enabled;
    expBundleInput.value = '';
    renderBundleStatus(exp);
    expEditorLabel.textContent = `Editing experiment: ${exp.name} — ${exp.title}`;
    expEditor.open = true;
    expEditor.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (delId) {
    const exp = experimentsCache.find((e) => String(e.id) === delId);
    if (!exp) return;
    const choice = await confirmDelete({
      title: `Delete experiment “${exp.title}”?`,
      message: `This permanently deletes ${exp.name} from ${exp.category_name}. This cannot be undone.`,
      canHide: exp.enabled,
    });
    if (choice === 'hide') {
      await setEnabled('exp', delId, false, expMsg);
    } else if (choice === 'delete') {
      try {
        await apiFetch(`/rest/experiments/${delId}`, { method: 'DELETE' });
        if (document.getElementById('exp-id').value === delId) resetExperimentForm();
        expMsg.textContent = `Deleted ${exp.name}.`;
      } catch (err) {
        expMsg.textContent = err.message;
      }
      await loadCatalog();
    }
  }
});

async function downloadExport(id, slug) {
  const res = await fetch(`/rest/experiments/${id}/export`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) showSignedOut('Session expired. Please sign in again.');
    throw new Error(data.error || `Export failed (${res.status})`);
  }
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}.zip`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

expImportFile.addEventListener('change', async () => {
  const files = [...expImportFile.files];
  expImportFile.value = '';
  if (files.length === 0) return;

  const query = expImportCat.value ? `?category=${encodeURIComponent(expImportCat.value)}` : '';
  const results = [];
  for (const [i, file] of files.entries()) {
    expMsg.textContent = `Importing ${file.name} (${i + 1}/${files.length})…`;
    try {
      const { experiment, created } = await apiFetch(`/rest/experiments/import${query}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: file,
      });
      results.push(`${created ? 'Added' : 'Updated'} ${experiment.name}`);
    } catch (err) {
      results.push(`${file.name}: ${err.message}`);
    }
  }
  expMsg.textContent = results.join(' · ');
  await loadCatalog();
});

expList.addEventListener('change', (event) => {
  const id = event.target.dataset?.selectExp;
  if (!id) return;
  if (selectAllMatching) {
    // Leaving "all matching" mode: keep this page's rows except the one just unticked.
    selectAllMatching = false;
    experimentsCache.forEach((e) => selectedIds.add(String(e.id)));
  }
  if (event.target.checked) selectedIds.add(id);
  else selectedIds.delete(id);
  renderBulkBar();
});

selectPage.addEventListener('change', () => {
  const pageIds = experimentsCache.map((e) => String(e.id));
  if (selectPage.checked) {
    pageIds.forEach((id) => selectedIds.add(id));
  } else {
    if (selectAllMatching) clearSelection();
    pageIds.forEach((id) => selectedIds.delete(id));
  }
  renderBulkBar();
});

selectAllBtn.addEventListener('click', () => {
  selectAllMatching = true;
  renderBulkBar();
});

selectClearBtn.addEventListener('click', () => {
  clearSelection();
  renderBulkBar();
});

bulkActions.addEventListener('click', async (event) => {
  const action = event.target.closest('[data-bulk]')?.dataset.bulk;
  if (!action) return;
  const count = selectionCount();
  if (count === 0) return;
  const noun = count === 1 ? 'experiment' : 'experiments';

  if (action === 'delete') {
    const choice = await confirmDelete({
      title: `Delete ${count} ${noun}?`,
      message: `This permanently deletes ${selectAllMatching ? 'every experiment matching the current filters' : `the ${count} selected ${noun}`}, including uploaded simulation files. This cannot be undone.`,
      canHide: true,
      requireTyping: count >= 10 || selectAllMatching,
    });
    if (choice === 'cancel') return;
    if (choice === 'hide') return runBulk('hide', count);
  }
  return runBulk(action, count);
});

async function runBulk(action, count) {
  const body = selectAllMatching
    ? { action, filter: currentFilters() }
    : { action, ids: [...selectedIds].map(Number) };
  const verb = { delete: 'Deleting', hide: 'Hiding', show: 'Showing' }[action];
  expMsg.textContent = `${verb} ${count}…`;
  try {
    const { affected } = await apiFetch('/rest/experiments/bulk', { method: 'POST', body: JSON.stringify(body) });
    const done = { delete: 'Deleted', hide: 'Hid', show: 'Showed' }[action];
    expMsg.textContent = `${done} ${affected} ${affected === 1 ? 'experiment' : 'experiments'}.`;
    if (action === 'delete' && selectedIds.has(document.getElementById('exp-id').value)) resetExperimentForm();
    if (action === 'delete' && selectAllMatching) resetExperimentForm();
    clearSelection();
  } catch (err) {
    expMsg.textContent = err.message;
  }
  await loadCatalog();
}

let searchTimer;
filterQ.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    clearSelection();
    expPage = 1;
    loadExperiments().catch((err) => {
      expMsg.textContent = err.message;
    });
  }, 250);
});

for (const select of [filterCat, filterVisibility, filterStatus]) {
  select.addEventListener('change', () => {
    clearSelection();
    expPage = 1;
    loadExperiments().catch((err) => {
      expMsg.textContent = err.message;
    });
  });
}

expFilters.addEventListener('submit', (event) => event.preventDefault());

expPagination.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-page]');
  if (!btn || btn.disabled) return;
  expPage = Number(btn.dataset.page);
  loadExperiments()
    .then(() => expFilters.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    .catch((err) => {
      expMsg.textContent = err.message;
    });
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
