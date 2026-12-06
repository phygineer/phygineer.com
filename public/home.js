import { debounce, escapeHtml, formatUptime, refreshHealth, renderIcon } from './ui.js';

const searchInput = document.getElementById('global-search');
const clearBtn = document.getElementById('search-clear');
const topicsGrid = document.getElementById('topics-grid');
const topicsCount = document.getElementById('topics-count');
const matchesBox = document.getElementById('search-matches');
const tStatus = document.getElementById('t-status');
const tNode = document.getElementById('t-node');
const tUptime = document.getElementById('t-uptime');
const pingBtn = document.getElementById('ping-btn');

function updateTelemetry(data) {
  if (tStatus) tStatus.textContent = data.status ?? '—';
  if (tNode) tNode.textContent = data.node ?? '—';
  if (tUptime) tUptime.textContent = formatUptime(data.uptime);
}

function renderCategories(items, query) {
  if (topicsCount) {
    topicsCount.textContent = `${items.length} ${items.length === 1 ? 'topic' : 'topics'}`;
  }

  if (items.length === 0) {
    topicsGrid.innerHTML = `<div class="empty-state mono">No topics matched "${escapeHtml(query)}".</div>`;
    return;
  }

  topicsGrid.innerHTML = items
    .map(
      (cat, index) => `
      <a class="topic-card" href="/categories/${encodeURIComponent(cat.slug)}" style="--card-accent: ${escapeHtml(cat.accent || '#22c55e')}; --stagger: ${index * 60}ms">
        <div class="topic-top">
          <div class="topic-icon">${renderIcon(cat.icon)}</div>
          <span class="topic-count mono">${cat.experiment_count} exp</span>
        </div>
        <h3>${escapeHtml(cat.name)}</h3>
        <p class="topic-title">${escapeHtml(cat.title)}</p>
        <p class="topic-desc">${escapeHtml(cat.description ?? '')}</p>
        <span class="topic-link mono">Explore →</span>
      </a>
    `,
    )
    .join('');
}

function renderExperimentMatches(items, query) {
  if (!query.trim()) {
    matchesBox.hidden = true;
    matchesBox.innerHTML = '';
    return;
  }

  matchesBox.hidden = false;
  if (items.length === 0) {
    matchesBox.innerHTML = `<div class="matches-head mono">No experiments matching "${escapeHtml(query)}"</div>`;
    return;
  }

  matchesBox.innerHTML = `
    <div class="matches-head mono">Matching experiments</div>
    <div class="matches-list">
      ${items
        .map(
          (exp) => `
          <a class="match-row" href="/experiments/${encodeURIComponent(exp.slug)}">
            <span class="mono match-code">${escapeHtml(exp.name)}</span>
            <span class="match-title">${escapeHtml(exp.title)}</span>
            <span class="mono match-cat">${escapeHtml(exp.category_name)}</span>
          </a>
        `,
        )
        .join('')}
    </div>
  `;
}

async function loadHomeCatalog(query = '') {
  try {
    const qParam = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    const [catRes, expRes] = await Promise.all([
      fetch(`/rest/categories${qParam}`),
      query.trim()
        ? fetch(`/rest/experiments?q=${encodeURIComponent(query.trim())}&limit=5`)
        : Promise.resolve(null),
    ]);

    if (!catRes.ok) {
      throw new Error('Catalog unavailable');
    }

    const catData = await catRes.json();
    renderCategories(catData.items ?? [], query);

    if (expRes && expRes.ok) {
      const expData = await expRes.json();
      renderExperimentMatches(expData.items ?? [], query);
    } else {
      renderExperimentMatches([], '');
    }
  } catch {
    topicsGrid.innerHTML =
      '<div class="empty-state mono">Connect MySQL and run migrations to load research topics.</div>';
    renderExperimentMatches([], '');
  }
}

const handleSearch = debounce(() => {
  const q = searchInput.value;
  clearBtn.hidden = !q.length;
  loadHomeCatalog(q);
}, 180);

searchInput.addEventListener('input', handleSearch);
clearBtn.addEventListener('click', () => {
  searchInput.value = '';
  clearBtn.hidden = true;
  loadHomeCatalog('');
  searchInput.focus();
});

window.addEventListener('keydown', (event) => {
  if ((event.key === '/' || ((event.metaKey || event.ctrlKey) && event.key === 'k')) && document.activeElement !== searchInput) {
    event.preventDefault();
    searchInput.focus();
  }
});

topicsGrid.addEventListener('pointermove', (event) => {
  const card = event.target.closest('.topic-card');
  if (!card) return;
  const rect = card.getBoundingClientRect();
  card.style.setProperty('--mx', `${((event.clientX - rect.left) / rect.width) * 100}%`);
  card.style.setProperty('--my', `${((event.clientY - rect.top) / rect.height) * 100}%`);
});

pingBtn?.addEventListener('click', () => refreshHealth(updateTelemetry));

refreshHealth(updateTelemetry);
loadHomeCatalog();
