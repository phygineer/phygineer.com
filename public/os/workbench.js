/*
 * Phygineer Agent Workbench UI (A08).
 * Exports mount({ container, dispatcher, provider, storage, workspace }).
 * Security: all file, path, error, and model content is rendered strictly as text data, never HTML.
 */
import {
  applyProposal,
  computeLineDiff,
  createStorageAdapter,
  declineProposal,
  normalizeWorkspaceId,
  runWorkbenchTask,
} from './workbench-core.js';

function el(tag, className, text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

function statusTone(status) {
  switch (status) {
    case 'applied':
    case 'completed':
      return 'ok';
    case 'awaiting_approval':
    case 'pending':
    case 'running':
      return 'accent';
    case 'partial':
    case 'conflict':
    case 'declined':
    case 'cancelled':
      return 'warn';
    case 'failed':
    case 'denied':
    case 'expired':
    case 'error':
      return 'danger';
    default:
      return 'neutral';
  }
}

function formatStatusLabel(status) {
  return String(status || 'idle').replace(/_/g, ' ');
}

export function mount({ container, dispatcher, provider, storage, workspace } = {}) {
  if (!container) {
    throw new TypeError('workbench.mount requires a container element');
  }

  const workspaceId = normalizeWorkspaceId(workspace);
  const workspaceLabel = workspace?.name || workspace?.label || workspaceId;
  const storageAdapter = createStorageAdapter(storage);

  let state = { workspaceId, runs: [], proposals: {} };
  let activeRunId = null;
  let activeAbort = null;
  let isApplying = false;
  let availableFiles = [];
  let filesError = null;
  const selectedPaths = new Set();
  let destroyed = false;

  // Build static shell once; update dynamic regions safely via textContent.
  container.textContent = '';
  const root = el('section', 'wb-root');
  root.setAttribute('aria-label', 'Agent Workbench');

  // Header
  const header = el('header', 'wb-header');
  const titleGroup = el('div', 'wb-title-group');
  const title = el('h1', 'wb-title', 'Agent Workbench');
  const wsBadge = el('span', 'wb-badge', workspaceLabel);
  titleGroup.append(title, wsBadge);

  const runStatusBadge = el('span', 'wb-badge', 'idle');
  runStatusBadge.setAttribute('aria-live', 'polite');
  header.append(titleGroup, runStatusBadge);

  const grid = el('div', 'wb-grid');
  const leftCol = el('div', 'wb-col');
  const rightCol = el('div', 'wb-col');

  // 1. Context selector card
  const contextCard = el('section', 'wb-card');
  contextCard.setAttribute('aria-label', 'Selected Context');
  const contextHead = el('div', 'wb-card-head');
  contextHead.append(el('h2', 'wb-card-title', 'Context Files'));
  const refreshBtn = el('button', 'wb-btn wb-btn-sm', 'Refresh');
  refreshBtn.type = 'button';
  contextHead.append(refreshBtn);
  const contextList = el('div', 'wb-context-list');
  contextList.setAttribute('role', 'group');
  contextList.setAttribute('aria-label', 'Workspace files');
  contextCard.append(contextHead, contextList);

  // 2. Task composer card
  const composerCard = el('section', 'wb-card');
  composerCard.setAttribute('aria-label', 'Task Input');
  const composerHead = el('div', 'wb-card-head');
  const taskLabel = el('label', 'wb-card-title', 'Task');
  const taskId = `wb-task-${Math.random().toString(36).slice(2, 8)}`;
  taskLabel.setAttribute('for', taskId);
  composerHead.append(taskLabel);

  const taskInput = el('textarea', 'wb-textarea');
  taskInput.id = taskId;
  taskInput.placeholder = 'Describe a bounded task (e.g., Summarize the selected PDF into a Markdown brief)...';
  taskInput.rows = 3;

  const actionsRow = el('div', 'wb-actions');
  const runBtn = el('button', 'wb-btn wb-btn-primary', 'Run Task');
  runBtn.type = 'button';
  const cancelBtn = el('button', 'wb-btn wb-btn-danger', 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.hidden = true;
  actionsRow.append(runBtn, cancelBtn);
  composerCard.append(composerHead, taskInput, actionsRow);

  // 3. History card
  const historyCard = el('section', 'wb-card wb-card-scroll');
  historyCard.setAttribute('aria-label', 'Run History');
  const historyHead = el('div', 'wb-card-head');
  historyHead.append(el('h2', 'wb-card-title', 'History'));
  const historyList = el('ul', 'wb-history-list');
  historyCard.append(historyHead, historyList);

  leftCol.append(contextCard, composerCard, historyCard);

  // 4. Activity & streaming output card
  const activityCard = el('section', 'wb-card wb-card-scroll');
  activityCard.setAttribute('aria-label', 'Activity');
  const activityHead = el('div', 'wb-card-head');
  activityHead.append(el('h2', 'wb-card-title', 'Activity & Output'));
  const streamText = el('pre', 'wb-stream-text');
  streamText.hidden = true;
  const activityList = el('ul', 'wb-activity-list');
  activityCard.append(activityHead, streamText, activityList);

  // 5. Staged changes & diff review card
  const proposalCard = el('section', 'wb-card wb-card-scroll');
  proposalCard.setAttribute('aria-label', 'Staged Changes');
  const proposalHead = el('div', 'wb-card-head');
  proposalHead.append(el('h2', 'wb-card-title', 'Staged Changes & Diff'));
  const proposalBadge = el('span', 'wb-badge', 'none');
  proposalHead.append(proposalBadge);
  const proposalBody = el('div', 'wb-col');
  const proposalActions = el('div', 'wb-actions');
  const applyBtn = el('button', 'wb-btn wb-btn-primary', 'Approve & Apply');
  applyBtn.type = 'button';
  const declineBtn = el('button', 'wb-btn', 'Decline');
  declineBtn.type = 'button';
  proposalActions.append(applyBtn, declineBtn);
  proposalActions.hidden = true;
  proposalCard.append(proposalHead, proposalBody, proposalActions);

  rightCol.append(activityCard, proposalCard);
  grid.append(leftCol, rightCol);
  root.append(header, grid);
  container.append(root);

  function getActiveRun() {
    if (activeRunId) {
      const found = state.runs.find((r) => r.id === activeRunId);
      if (found) return found;
    }
    return state.runs[0] || null;
  }

  function renderContextFiles() {
    contextList.textContent = '';
    if (filesError) {
      contextList.append(el('p', 'wb-empty', `Could not list files: ${filesError}`));
      return;
    }
    if (availableFiles.length === 0) {
      contextList.append(el('p', 'wb-empty', 'No workspace files found.'));
      return;
    }
    for (const file of availableFiles) {
      const filePath = typeof file === 'string' ? file : file.path;
      if (!filePath) continue;
      const item = el('label', 'wb-context-item');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selectedPaths.has(filePath);
      cb.disabled = Boolean(activeAbort);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedPaths.add(filePath);
        else selectedPaths.delete(filePath);
      });
      const pathSpan = el('span', 'wb-context-path', filePath);
      pathSpan.title = filePath;
      item.append(cb, pathSpan);
      contextList.append(item);
    }
  }

  function renderHistory() {
    historyList.textContent = '';
    if (state.runs.length === 0) {
      historyList.append(el('li', 'wb-empty', 'No runs yet.'));
      return;
    }
    const active = getActiveRun();
    for (const run of state.runs) {
      const li = document.createElement('li');
      const btn = el('button', 'wb-history-btn');
      btn.type = 'button';
      if (active && active.id === run.id) {
        btn.setAttribute('aria-current', 'true');
      }
      const taskSpan = el('span', 'wb-history-task', run.task || '(untitled task)');
      const badge = el('span', 'wb-badge', formatStatusLabel(run.status));
      badge.dataset.tone = statusTone(run.status);
      btn.append(taskSpan, badge);
      btn.addEventListener('click', () => {
        activeRunId = run.id;
        render();
      });
      li.append(btn);
      historyList.append(li);
    }
  }

  function renderActivity(run) {
    activityList.textContent = '';
    if (!run) {
      streamText.hidden = true;
      streamText.textContent = '';
      activityList.append(el('li', 'wb-empty', 'Select context and run a task to see live activity.'));
      return;
    }
    if (run.text) {
      streamText.hidden = false;
      streamText.textContent = run.text;
    } else {
      streamText.hidden = true;
      streamText.textContent = '';
    }
    if (!Array.isArray(run.activities) || run.activities.length === 0) {
      activityList.append(el('li', 'wb-empty', run.status === 'running' ? 'Starting run...' : 'No tool activity.'));
      return;
    }
    for (const act of run.activities) {
      const li = el('li', 'wb-activity-item');
      const badge = el('span', 'wb-badge', act.ok ? 'ok' : 'err');
      badge.dataset.tone = act.ok ? 'ok' : 'danger';
      const msg = el('span', null, act.summary || act.tool || 'activity');
      li.append(badge, msg);
      activityList.append(li);
    }
  }

  function renderProposal(run) {
    proposalBody.textContent = '';
    const proposal = run?.proposalId ? state.proposals[run.proposalId] : null;
    if (!proposal) {
      proposalBadge.textContent = 'none';
      proposalBadge.dataset.tone = 'neutral';
      proposalActions.hidden = true;
      applyBtn.disabled = true;
      declineBtn.disabled = true;
      proposalBody.append(el('p', 'wb-empty', 'No staged changes for this run.'));
      return;
    }

    proposalBadge.textContent = formatStatusLabel(proposal.status);
    proposalBadge.dataset.tone = statusTone(proposal.status);

    for (const op of proposal.operations) {
      const opCard = el('article', 'wb-op');
      const opHead = el('div', 'wb-op-head');
      const pathSpan = el('span', 'wb-op-path', `${op.kind.toUpperCase()}: ${op.path}`);
      const outcome = proposal.outcomes?.[op.id];
      const opBadgeText = outcome ? outcome.status : proposal.status;
      const opBadge = el('span', 'wb-badge', formatStatusLabel(opBadgeText));
      opBadge.dataset.tone = statusTone(opBadgeText);
      opHead.append(pathSpan, opBadge);
      opCard.append(opHead);

      if (op.summary) {
        opCard.append(el('div', 'wb-empty', op.summary));
      }

      if (outcome?.error?.message) {
        opCard.append(el('p', 'wb-op-error', `${outcome.error.code || 'error'}: ${outcome.error.message}`));
      }

      // Diff view (strictly text nodes, never HTML)
      const diffBox = el('div', 'wb-diff');
      diffBox.setAttribute('role', 'region');
      diffBox.setAttribute('aria-label', `Diff for ${op.path}`);
      const lines = computeLineDiff(op.kind === 'create' ? null : op.baseContent, op.content);
      for (const line of lines) {
        const row = el('div', `wb-diff-line is-${line.type}`);
        const marker = line.type === 'add' ? '+' : (line.type === 'remove' ? '-' : ' ');
        row.append(
          el('span', 'wb-diff-marker', marker),
          el('span', null, line.text),
        );
        diffBox.append(row);
      }
      opCard.append(diffBox);
      proposalBody.append(opCard);
    }

    const isInert = proposal.status === 'cancelled' || proposal.status === 'declined' || proposal.status === 'applied';
    const isRunning = Boolean(activeAbort);
    proposalActions.hidden = isInert;
    applyBtn.disabled = isInert || isRunning || isApplying;
    declineBtn.disabled = isInert || isRunning || isApplying;
    applyBtn.textContent = (proposal.status === 'partial' || proposal.status === 'failed' || proposal.status === 'conflict')
      ? 'Retry Apply'
      : 'Approve & Apply';
  }

  function render() {
    if (destroyed) return;
    const run = getActiveRun();
    const isRunning = Boolean(activeAbort);
    const statusText = run ? formatStatusLabel(run.status) : 'idle';
    runStatusBadge.textContent = statusText;
    runStatusBadge.dataset.tone = run ? statusTone(run.status) : 'neutral';

    runBtn.disabled = isRunning || isApplying;
    taskInput.disabled = isRunning;
    cancelBtn.hidden = !isRunning;
    cancelBtn.disabled = !isRunning;
    refreshBtn.disabled = isRunning;

    renderContextFiles();
    renderHistory();
    renderActivity(run);
    renderProposal(run);
  }

  async function refreshFiles() {
    if (!dispatcher || typeof dispatcher.dispatch !== 'function') {
      availableFiles = [];
      renderContextFiles();
      return;
    }
    const res = await dispatcher.dispatch({
      tool: 'workspace.list_files',
      args: { path: '', limit: 100 },
      caller: { id: 'workbench-ui', kind: 'workbench', workspaceId },
    });
    if (res.ok) {
      filesError = null;
      availableFiles = (res.result?.items ?? res.result?.files ?? []).filter((file) => file?.type !== 'folder');
    } else {
      filesError = res.error?.message || res.error?.code || 'Error';
      availableFiles = [];
    }
    renderContextFiles();
  }

  async function handleRun() {
    if (activeAbort || isApplying) return;
    const task = taskInput.value.trim();
    if (!task) {
      taskInput.focus();
      return;
    }
    if (!provider || !dispatcher) return;

    const controller = new AbortController();
    activeAbort = controller;
    render();

    try {
      const { run } = await runWorkbenchTask({
        task,
        contextPaths: [...selectedPaths],
        dispatcher,
        provider,
        workspace,
        state,
        storageAdapter,
        signal: controller.signal,
        onUpdate: () => {
          if (state.runs[0]) activeRunId = state.runs[0].id;
          render();
        },
      });
      activeRunId = run.id;
    } finally {
      activeAbort = null;
      render();
    }
  }

  function handleCancel() {
    if (activeAbort) {
      activeAbort.abort();
    }
  }

  async function handleApply() {
    const run = getActiveRun();
    const proposal = run?.proposalId ? state.proposals[run.proposalId] : null;
    if (!proposal || isApplying || activeAbort) return;

    isApplying = true;
    render();
    try {
      await applyProposal({
        proposalId: proposal.id,
        state,
        dispatcher,
        storageAdapter,
        onUpdate: render,
      });
      await refreshFiles();
    } finally {
      isApplying = false;
      render();
    }
  }

  async function handleDecline() {
    const run = getActiveRun();
    const proposal = run?.proposalId ? state.proposals[run.proposalId] : null;
    if (!proposal || isApplying || activeAbort) return;
    await declineProposal({
      proposalId: proposal.id,
      state,
      storageAdapter,
      onUpdate: render,
    });
  }

  refreshBtn.addEventListener('click', () => { void refreshFiles(); });
  runBtn.addEventListener('click', () => { void handleRun(); });
  cancelBtn.addEventListener('click', handleCancel);
  applyBtn.addEventListener('click', () => { void handleApply(); });
  declineBtn.addEventListener('click', () => { void handleDecline(); });

  taskInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleRun();
    } else if (e.key === 'Escape' && activeAbort) {
      e.preventDefault();
      handleCancel();
    }
  });

  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeAbort) {
      e.preventDefault();
      handleCancel();
    }
  });

  const ready = (async () => {
    state = await storageAdapter.load(workspaceId);
    if (state.runs.length > 0) {
      activeRunId = state.runs[0].id;
    }
    await refreshFiles();
    render();
  })();

  render();

  return {
    ready,
    refreshFiles,
    runTask: handleRun,
    cancel: handleCancel,
    getState: () => state,
    destroy() {
      destroyed = true;
      activeAbort?.abort();
      container.textContent = '';
    },
  };
}

export {
  applyProposal,
  computeLineDiff,
  createStorageAdapter,
  declineProposal,
  runWorkbenchTask,
} from './workbench-core.js';
