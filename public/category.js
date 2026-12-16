import { debounce, escapeHtml, refreshHealth, renderIcon } from './ui.js';

const slug = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).pop() || '');
const urlParams = new URLSearchParams(window.location.search);

const state = {
  q: urlParams.get('q') || '',
  status: urlParams.get('status') || 'all',
  difficulty: urlParams.get('difficulty') || 'all',
  page: Math.max(1, Number.parseInt(urlParams.get('page') || '1', 10) || 1),
  limit: 4,
};

const heroEl = document.getElementById('category-hero');
const searchInput = document.getElementById('cat-search');
const clearBtn = document.getElementById('cat-search-clear');
const statusSelect = document.getElementById('status-filter');
const diffSelect = document.getElementById('difficulty-filter');
const resultsMeta = document.getElementById('results-meta');
const gridEl = document.getElementById('experiments-grid');
const paginationEl = document.getElementById('pagination');

searchInput.value = state.q;
clearBtn.hidden = !state.q;
statusSelect.value = state.status;
diffSelect.value = state.difficulty;

function syncUrl() {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set('q', state.q.trim());
  if (state.status !== 'all') params.set('status', state.status);
  if (state.difficulty !== 'all') params.set('difficulty', state.difficulty);
  if (state.page > 1) params.set('page', String(state.page));
  const qs = params.toString();
  history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
}

async function loadCategoryHeader() {
  try {
    const res = await fetch(`/rest/categories/${encodeURIComponent(slug)}`);
    if (!res.ok) {
      heroEl.innerHTML = '<h1>Category not found</h1>';
      return;
    }
    const cat = await res.json();
    document.title = `${cat.name} — phygineer.com`;
    document.documentElement.style.setProperty('--cat-accent', cat.accent || '#22c55e');

    heroEl.innerHTML = `
      <div class="cat-badge-row">
        <div class="topic-icon" style="--card-accent: ${escapeHtml(cat.accent || '#22c55e')}">${renderIcon(cat.icon)}</div>
        <div>
          <p class="eyebrow mono">${escapeHtml(cat.title)}</p>
          <h1>${escapeHtml(cat.name)}</h1>
        </div>
      </div>
      <p class="lead">${escapeHtml(cat.description ?? '')}</p>
    `;
  } catch {
    heroEl.innerHTML = '<p class="empty-state mono">Unable to load category metadata.</p>';
  }
}

function renderExperiments(items, pagination) {
  resultsMeta.textContent = `${pagination.total} ${pagination.total === 1 ? 'experiment' : 'experiments'} · page ${pagination.page} of ${pagination.totalPages}`;

  if (items.length === 0) {
    gridEl.innerHTML =
      '<div class="empty-state mono">No experiments match the current search or filters.</div>';
    paginationEl.innerHTML = '';
    return;
  }

  gridEl.innerHTML = items
    .map(
      (exp, index) => `
      <a class="exp-card" href="/experiments/${encodeURIComponent(exp.slug)}" style="--stagger: ${index * 50}ms">
        <div class="exp-card-top">
          <div class="exp-icon-title">
            <span class="exp-icon">${renderIcon(exp.icon)}</span>
            <span class="mono exp-code">${escapeHtml(exp.name)}</span>
          </div>
          <div class="exp-pills mono">
            <span class="pill pill-${escapeHtml(exp.status)}">${escapeHtml(exp.status)}</span>
            <span class="pill">${escapeHtml(exp.difficulty)}</span>
          </div>
        </div>
        <h3>${escapeHtml(exp.title)}</h3>
        <p class="exp-summary">${escapeHtml(exp.summary ?? '')}</p>
        ${exp.key_idea ? `<p class="exp-idea"><span class="ki-i" aria-hidden="true">i</span>${escapeHtml(exp.key_idea.plain)}</p>` : ''}
      </a>
    `,
    )
    .join('');

  renderPagination(pagination);
}

function renderPagination({ page, totalPages }) {
  if (totalPages <= 1) {
    paginationEl.innerHTML = '';
    return;
  }

  const buttons = [];
  buttons.push(
    `<button type="button" class="page-btn mono" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>← Prev</button>`,
  );

  for (let p = 1; p <= totalPages; p += 1) {
    buttons.push(
      `<button type="button" class="page-btn mono ${p === page ? 'is-active' : ''}" data-page="${p}">${p}</button>`,
    );
  }

  buttons.push(
    `<button type="button" class="page-btn mono" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>Next →</button>`,
  );

  paginationEl.innerHTML = buttons.join('');
}

async function loadExperiments() {
  syncUrl();
  const params = new URLSearchParams({
    category: slug,
    page: String(state.page),
    limit: String(state.limit),
  });
  if (state.q.trim()) params.set('q', state.q.trim());
  if (state.status !== 'all') params.set('status', state.status);
  if (state.difficulty !== 'all') params.set('difficulty', state.difficulty);

  try {
    const res = await fetch(`/rest/experiments?${params.toString()}`);
    if (!res.ok) throw new Error('Failed to load experiments');
    const data = await res.json();
    renderExperiments(data.items ?? [], data.pagination ?? { page: 1, total: 0, totalPages: 1 });
  } catch {
    gridEl.innerHTML = '<div class="empty-state mono">Unable to load experiments from database.</div>';
    paginationEl.innerHTML = '';
  }
}

searchInput.addEventListener(
  'input',
  debounce(() => {
    state.q = searchInput.value;
    state.page = 1;
    clearBtn.hidden = !state.q;
    loadExperiments();
  }, 180),
);

clearBtn.addEventListener('click', () => {
  searchInput.value = '';
  state.q = '';
  state.page = 1;
  clearBtn.hidden = true;
  loadExperiments();
  searchInput.focus();
});

statusSelect.addEventListener('change', () => {
  state.status = statusSelect.value;
  state.page = 1;
  loadExperiments();
});

diffSelect.addEventListener('change', () => {
  state.difficulty = diffSelect.value;
  state.page = 1;
  loadExperiments();
});

paginationEl.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-page]');
  if (!btn || btn.disabled) return;
  state.page = Number(btn.dataset.page);
  loadExperiments();
});

refreshHealth();
loadCategoryHeader();
loadExperiments();
