/*
 * The Agent pane: write a task, watch it run, review what it proposes, look back at earlier runs.
 *
 * createAgentPane() keeps one agent per project, so a run goes on when the pane is closed. The
 * pane itself fits a side panel, a window or a phone. Text from models and files is only ever
 * shown as text (agent-markdown.js builds the formatting), never as HTML.
 */
import { renderMarkdown } from './agent-markdown.js';
import { computeLineDiff, createAgentController } from './workbench-core.js';

const CONTEXT_LINES = 3;
const MAX_DIFF_LINES = 2000;

/* ---------------------------------- elements -------------------------------- */

/** h('div.a.b', { onclick, 'aria-label': '…' }, 'text', node, null) */
function h(spec, props, ...children) {
  const [tag, ...classes] = spec.split('.');
  const node = document.createElement(tag);
  if (classes.length) node.className = classes.join(' ');
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) node[key] = value;
    else if (key in node && !key.startsWith('aria') && key !== 'list') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}
const button = (label, onclick, { kind = '', ...props } = {}) =>
  h(`button.wb-btn${kind ? `.is-${kind}` : ''}`, { type: 'button', onclick, 'data-key': label, ...props }, label);

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
const number = (n) => new Intl.NumberFormat().format(n);
function when(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date().toDateString() === date.toDateString();
  return date.toLocaleString([], today ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/* ------------------------------------ words ---------------------------------- */

const RUN_LABEL = { running: 'Working', completed: 'Finished', failed: 'Failed', cancelled: 'Stopped', interrupted: 'Interrupted' };
const RUN_TONE = { running: 'accent', completed: 'ok', failed: 'danger', cancelled: 'neutral', interrupted: 'warn' };
const OP_LABEL = { create: 'New file', write: 'Edit', move: 'Move', delete: 'Delete' };
const OP_STATUS = { pending: 'To review', applied: 'Applied', declined: 'Declined', conflict: 'Conflict', failed: 'Not applied', undone: 'Undone' };
const OP_TONE = { pending: 'accent', applied: 'ok', declined: 'neutral', conflict: 'warn', failed: 'danger', undone: 'neutral' };
const KEPT_LABEL = { kept: 'Kept the current file', replaced: 'Used the proposed version', copied: 'Saved as a copy' };

/** What a stopped run means and what to do about it. */
const ERRORS = {
  no_key: ['{name} is not connected.', 'key'],
  bad_key: ['{company} did not accept your key. It may have been removed or mistyped.', 'key'],
  permission: ['Your key does not allow this.', 'key'],
  quota: ['Your {company} account is out of credit or has reached its spending limit.', 'billing'],
  rate_limited: ['Too many requests in a short time. Wait a minute, then try again.', 'retry'],
  overloaded: ['{company} is busy right now. Try again in a moment.', 'retry'],
  server: ['{company} had a problem. Try again in a moment.', 'retry'],
  network: ['The connection failed before the answer was complete.', 'retry'],
  offline: ['You are offline. {name} needs a connection.', 'retry'],
  context_too_long: ['The files are too long for this model. Pick fewer files, or shorter excerpts.'],
  max_tokens: ['The answer was longer than the model may write at once. Ask for something smaller.'],
  refusal: ['The model declined this request.'],
  unsupported: ['This device cannot run the on-device model.'],
  not_downloaded: ['The on-device model is not downloaded.'],
  busy: ['The model is still working on another project.', 'retry'],
  local_failed: ['The on-device model stopped.', 'retry'],
  stuck: ['The model kept repeating a step that does not work. Try again, or word the task differently.', 'retry'],
  access: ['Access to this project ended while the task was running. Nothing was changed.'],
  denied: ['The changes were not allowed in this project.'],
};
/** The words for an error code, about the service that gave it: [text, action]. */
function explain(code, service) {
  const [text, action] = ERRORS[code] ?? [null];
  return text ? [text.replaceAll('{name}', service?.name ?? 'The model').replaceAll('{company}', service?.company ?? 'The service'), action] : null;
}

/** How to let this site talk to the Ollama app, which refuses pages it does not know. */
function ollamaSteps() {
  const { origin, hostname } = location;
  if (['localhost', '127.0.0.1'].includes(hostname)) return null;
  const where = `${navigator.userAgentData?.platform ?? ''} ${navigator.userAgent}`;
  if (/mac/i.test(where)) return ['In Terminal, run this. Then quit Ollama and open it again.', `launchctl setenv OLLAMA_ORIGINS "${origin}"`];
  if (/win/i.test(where)) return ['Quit Ollama, run this in a terminal, then start Ollama again.', `setx OLLAMA_ORIGINS "${origin}"`];
  return ['Start Ollama like this, or set the variable for its service.', `OLLAMA_ORIGINS="${origin}" ollama serve`];
}

const SHOW_DETAIL = new Set(['permission', 'refusal', 'unsupported', 'local_failed', 'denied']);

const STEP = {
  'workspace.list_files': ['Listed', 'files', 'list'],
  'workspace.search': ['Searched for', '', 'search for'],
  'workspace.read_file': ['Read', '', 'read'],
  'workspace.read_pdf': ['Read', '', 'read'],
  'workspace.write_file': ['Drafted', '', 'draft'],
  'workspace.edit_file': ['Drafted changes to', '', 'change'],
  'workspace.move_file': ['Drafted moving', '', 'move'],
  'workspace.delete_file': ['Drafted deleting', '', 'delete'],
};
function stepWords({ name, target, ok, error, pages, change }) {
  const [past, plain, verb] = STEP[change === 'write' ? 'workspace.edit_file' : name] ?? ['Used', name, 'use'];
  const what = target || plain || 'a file';
  if (ok === null) return `${past} ${what}…`;
  if (!ok) return `Could not ${verb} ${what}: ${error?.message ?? 'it did not work'}`;
  return `${past} ${what}${pages ? `, ${String(pages).includes('–') ? 'pages' : 'page'} ${pages}` : ''}`;
}

/* ------------------------------------ view ----------------------------------- */

let seq = 0;

/**
 * Show one agent. Returns { showReview(), destroy() }.
 *   agent         from createAgentController()
 *   providers     from createProviderRegistry()
 *   openDocument  ({ workspaceId, path, page, placement }) => opens a cited file
 */
export function mountAgentView({ container, agent, providers, openDocument = null }) {
  const uid = `wb${++seq}`;
  const status = new Map(); // provider id -> its status()
  const expanded = new Map(); // change id -> shown or not
  const compared = new Map(); // change id + status -> compare() result
  let tab = 'task';
  let shownRun = null; // The run open in History.
  let picker = null; // { path, items, cursor, error }
  let consent = null; // { sending, go }
  let setup = null; // Provider whose settings are open.
  let keyState = { busy: false, error: null };
  let notice = null;
  let armed = null; // A delete button that was pressed once.
  let gone = false;
  let frame = 0;

  /* ---- fixed parts, so that typing and focus survive updates ---- */
  const tabs = ['task', 'review', 'history'].map((id) => h('button.wb-tab', {
    type: 'button', role: 'tab', id: `${uid}-${id}`, 'aria-controls': `${uid}-panel`, 'data-tab': id, onclick: () => go(id),
  }));
  const tabList = h('div.wb-tabs', { role: 'tablist', 'aria-label': 'Agent' }, tabs);
  tabList.onkeydown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[(tabs.findIndex((node) => node.dataset.tab === tab) + step + tabs.length) % tabs.length];
    go(next.dataset.tab);
    next.focus();
  };
  const live = h('p.wb-live', { role: 'status', 'aria-live': 'polite' });
  const noticeBox = h('div');
  const main = h('div.wb-main', { id: `${uid}-panel`, role: 'tabpanel', tabIndex: -1 });
  const textarea = h('textarea.wb-textarea', {
    id: `${uid}-task`, rows: 3, placeholder: 'What should the agent do?', 'aria-label': 'Task',
    oninput: () => { textarea.style.height = 'auto'; textarea.style.height = `${Math.min(textarea.scrollHeight + 2, 220)}px`; schedule(); },
    onkeydown: (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); }
    },
  });
  const above = h('div');
  const chips = h('div');
  const controls = h('div');
  const composer = h('section.wb-composer', { 'aria-label': 'New task' }, above, h('div.wb-box', null, chips, textarea, controls));
  const root = h('section.wb-root', { 'aria-label': 'Agent' }, h('header.wb-header', null, tabList, live), noticeBox, main, composer);
  container.replaceChildren(root);

  /** Rebuild a part only when what it shows has changed, and put the focus back. */
  function part(host, key, build) {
    const text = JSON.stringify(key);
    if (host.dataset.shown === text) return;
    host.dataset.shown = text;
    const focused = host.contains(document.activeElement) ? document.activeElement : null;
    const at = focused?.dataset.key;
    const same = at ? [...host.querySelectorAll('[data-key]')].filter((node) => node.dataset.key === at).indexOf(focused) : 0;
    const open = new Set([...host.querySelectorAll('details[open]')].map((node) => node.dataset.key));
    const drafts = new Map([...host.querySelectorAll('input[data-key]')].map((node) => [node.dataset.key, node.value]));
    host.replaceChildren(...[build()].flat().filter(Boolean));
    for (const node of host.querySelectorAll('details[data-key]')) if (open.has(node.dataset.key)) node.open = true;
    for (const node of host.querySelectorAll('input[data-key][type=password]')) node.value = drafts.get(node.dataset.key) ?? '';
    if (at) [...host.querySelectorAll('[data-key]')].filter((node) => node.dataset.key === at)[same]?.focus();
  }

  const say = (message, tone = 'danger') => { notice = message ? { message, tone } : null; schedule(); };
  /** Run an action and show its failure instead of losing it. */
  const attempt = async (work) => {
    say(null);
    try { return await work(); } catch (err) {
      if (err?.name !== 'AbortError') say(err?.message || 'That did not work.');
      return null;
    }
  };
  function go(next, runId = null) {
    tab = next;
    shownRun = runId;
    armed = null;
    render();
    main.scrollTop = 0;
  }
  const cite = ({ path, page }) => void attempt(async () => {
    const full = agent.paths.full(path);
    if (!agent.paths.inside(full)) throw new Error('That file is not in this project.');
    if (!openDocument) throw new Error(`Files cannot be opened from here. This is in ${path}${page ? `, page ${page}` : ''}.`);
    await openDocument({ workspaceId: agent.workspace.id, path: full, ...(page ? { page } : {}), placement: 'split' });
  });

  /* ---- actions ---- */
  async function begin(options, message) {
    const started = await attempt(() => agent.start(options));
    if (!started) return;
    if (started.needsConsent) {
      consent = { sending: started.needsConsent, go: () => { consent = null; void begin({ ...options, consent: true }, message); } };
      render();
      above.querySelector('.wb-consent .is-primary')?.focus();
      return;
    }
    if (message === 'typed') { textarea.value = ''; textarea.style.height = ''; }
    go('task');
  }
  const submit = () => {
    const { running } = agent.getState();
    if (!running && textarea.value.trim() && isReady()) void begin({ task: textarea.value }, 'typed');
  };
  const again = (run) => {
    agent.choose({ providerId: run.provider.id, modelId: run.model.id });
    void begin({ task: run.task, context: run.context, scope: run.scope, providerId: run.provider.id, modelId: run.model.id, retryOf: run.id });
  };
  const isReady = () => status.get(agent.getState().provider.id)?.state === 'ready';

  async function browse(path, cursor = null) {
    const before = cursor ? picker.items : [];
    picker = { ...picker, path, busy: true };
    schedule();
    try {
      const { items, nextCursor } = await agent.browse(path, cursor);
      if (picker?.path !== path) return;
      picker = { path, items: [...before, ...items], cursor: nextCursor };
    } catch (err) {
      if (picker) picker = { path, items: before, error: err.message };
    }
    schedule();
  }

  async function connect(provider, input) {
    keyState = { busy: true, error: null };
    schedule();
    try {
      await provider.saveKey(await provider.checkKey(input.value));
      input.value = '';
      keyState = { busy: false, error: null };
      setup = null;
      await refreshStatus();
      textarea.focus();
    } catch (err) {
      keyState = { busy: false, error: ['permission', 'bad_key', 'network'].includes(err.code) ? err.message : explain(err.code, provider.setup())?.[0] ?? err.message };
      schedule();
    }
  }

  async function refreshStatus() {
    await Promise.all(providers.list().map(async (provider) => {
      const { id } = provider.describe();
      try { status.set(id, await provider.status()); } catch { status.set(id, { state: 'unsupported', message: 'This model is not available in this browser.' }); }
    }));
    schedule();
  }

  /* ---- setup of a model ---- */
  function useOther(id, label) {
    const other = providers.get(id);
    return other && status.get(id)?.state !== 'unsupported'
      ? button(label, () => { setup = null; agent.choose({ providerId: id }); }) : null;
  }

  /** A service that can be used right away. */
  const connected = () => providers.list().find((provider) => provider.setup && status.get(provider.describe().id)?.state === 'ready')?.describe().id;

  function setupPanel(state) {
    const { id } = state.provider;
    const now = status.get(id);
    const wanted = setup === id;
    if (!now || (now.state === 'ready' && !wanted)) return null;
    const close = now.state === 'ready' ? button('Close', () => { setup = null; schedule(); }) : null;

    const service = providers.get(id).setup?.();
    if (service && (now.state === 'needs_key' || wanted)) {
      const fresh = now.state === 'needs_key';
      const steps = service.keyless ? ollamaSteps() : null;
      const input = h('input.wb-input', {
        id: `${uid}-key`, type: service.keyless ? 'text' : 'password', autocomplete: 'off', spellcheck: false, 'data-key': `key-${id}`, placeholder: service.hint || (service.keyless ? 'gemma4:cloud' : ''), disabled: keyState.busy,
        'aria-describedby': `${uid}-key-note`,
      });
      return h('form.wb-panel', { 'aria-label': `Connect ${service.name}`, onsubmit: (event) => { event.preventDefault(); void connect(providers.get(id), input); } },
        h('h3', null, fresh ? `Connect ${service.name}` : `${service.name} is connected`),
        h('label', { htmlFor: `${uid}-service` }, 'Service'),
        h('select.wb-select', { id: `${uid}-service`, 'data-key': 'service', disabled: keyState.busy, onchange: ({ target }) => {
          keyState = { busy: false, error: null };
          setup = target.value;
          agent.choose({ providerId: target.value });
        } }, providers.list().filter((provider) => provider.setup || provider.info).map((provider) => {
          const info = provider.describe();
          return h('option', { value: info.id, selected: info.id === id }, `${info.label}${provider.setup && status.get(info.id)?.state !== 'needs_key' ? ' (connected)' : ''}`);
        })),
        service.keyless ? h('ol.wb-setup', null,
          h('li', null, 'Install ', h('a', { href: 'https://ollama.com/download', target: '_blank', rel: 'noopener noreferrer' }, 'Ollama'), ' on this computer and add a model to it.'),
          steps ? h('li', null, `Let this site use it. ${steps[0]}`, h('code', null, steps[1])) : null,
          h('li', null, 'For Ollama Cloud, also run ', h('code.is-short', null, 'ollama signin'), ' and give the name of a cloud model below.')) : null,
        h('label', { htmlFor: `${uid}-key` }, service.keyless ? 'Cloud model (optional)' : fresh ? `Your ${service.company} API key` : 'Replace the key'),
        h('div.wb-row', null, input, h('button.wb-btn.is-primary', { type: 'submit', disabled: keyState.busy, 'data-key': 'connect' }, keyState.busy ? 'Checking…' : service.keyless ? 'Connect' : 'Check and save')),
        keyState.error ? h('p.wb-error', { role: 'alert' }, keyState.error) : null,
        service.keyless
          ? h('p.wb-note', { id: `${uid}-key-note` }, 'The browser may ask whether this site may reach your computer’s network. Safari may refuse: use Chrome, Edge or Firefox there.')
          : h('p.wb-note', { id: `${uid}-key-note` }, `The key is kept in this browser and sent only to ${service.host}. Use of it is billed to you. `,
            h('a', { href: service.keys, target: '_blank', rel: 'noopener noreferrer' }, 'Get a key')),
        h('div.wb-row', null,
          fresh ? useOther('local', 'Use a model on this device') : button(armed === 'key' ? (service.keyless ? 'Disconnect Ollama?' : 'Remove the key?') : service.keyless ? 'Disconnect' : 'Remove key', () => {
            if (armed !== 'key') { armed = 'key'; schedule(); return; }
            armed = null;
            void attempt(async () => { await providers.get(id).removeKey(); setup = null; await refreshStatus(); });
          }, { kind: 'danger', 'data-key': 'remove-key' }), close));
    }
    if (now.state === 'offline') {
      return h('div.wb-panel', null, h('h3', null, 'You are offline'),
        h('p', null, `${service?.name ?? 'This model'} needs a connection. You can still review changes and read earlier tasks.`),
        h('div.wb-row', null, status.get('local')?.state === 'ready' ? useOther('local', 'Use the model on this device') : null));
    }
    if (now.state === 'unsupported') {
      return h('div.wb-panel', { 'data-state': 'unsupported' }, h('h3', null, 'This device cannot run the model'), h('p', null, now.message), h('div.wb-row', null, useOther('anthropic', 'Use another model')));
    }
    const model = providers.get(id);
    const info = model.info?.();
    if (!info) return null;
    if (now.state === 'downloading') {
      const part = now.total ? now.loaded / now.total : 0;
      return h('div.wb-panel', null, h('h3', null, `Downloading ${info.label}`),
        h('progress', { max: 1, value: part, 'aria-label': 'Download' }),
        h('p.wb-note', null, `${bytes(now.loaded)} of ${bytes(now.total)}. You can keep using the desktop. If it stops, it carries on from where it was.`),
        h('div.wb-row', null, button('Stop download', () => model.cancelDownload())));
    }
    const some = now.stored > 0;
    return h('div.wb-panel', null,
      h('h3', null, now.state === 'ready' ? `${info.label} is on this device` : `Run ${info.label} on this device`),
      h('p', null, now.state === 'ready'
        ? `It uses ${bytes(now.stored)} of this browser's storage and works without a connection.`
        : `A ${bytes(info.downloadBytes)} download from ${info.source}, kept in this browser until you delete it. After that it works without a connection, and your files stay on this device.`),
      h('p.wb-note', null, 'It is a small model: good for short summaries and drafts, slower and less exact than the large models. Check what it writes.'),
      h('div.wb-row', null,
        now.state === 'ready' ? null : button(some ? `Continue download (${bytes(now.stored)} done)` : `Download ${bytes(info.downloadBytes)}`,
          () => void attempt(() => model.download()), { kind: 'primary', 'data-key': 'download' }),
        some ? button(armed === 'model' ? 'Delete the model?' : 'Delete model', () => {
          if (armed !== 'model') { armed = 'model'; schedule(); return; }
          armed = null;
          setup = null;
          void attempt(() => model.remove());
        }, { kind: 'danger', 'data-key': 'delete-model' }) : null,
        now.state === 'needs_download' ? useOther(connected() ?? 'anthropic', 'Use another model') : null, close));
  }

  /* ---- composer ---- */
  function pickerPanel(state) {
    if (!picker) return null;
    const { paths } = agent;
    const atRoot = paths.roots.includes(picker.path);
    const chosen = new Set(state.context.filter((item) => item.kind === 'file').map((item) => item.path));
    const folders = picker.items?.filter((item) => item.type === 'folder') ?? [];
    const files = picker.items?.filter((item) => item.type !== 'folder') ?? [];
    const name = (path) => path.split('/').pop();
    return h('div.wb-panel.wb-picker', { role: 'group', 'aria-label': 'Pick files' },
      h('div.wb-row.wb-spread', null, h('h3', null, atRoot ? 'Pick files' : paths.short(picker.path)), button('Done', () => { picker = null; schedule(); textarea.focus(); })),
      picker.error ? h('p.wb-error', { role: 'alert' }, picker.error) : null,
      h('ul.wb-files', null,
        atRoot ? (picker.path === paths.roots[0] ? paths.roots.slice(1) : [paths.roots[0]]).map((path) => h('li', null, button(path, () => void browse(path), { kind: 'link' })))
          : h('li', null, button('Up one folder', () => void browse(picker.path.slice(0, picker.path.lastIndexOf('/')) || '/'), { kind: 'link' })),
        folders.map((item) => h('li', null, button(`${name(item.path)}/`, () => void browse(item.path), { kind: 'link', 'data-key': item.path }))),
        files.map((item) => h('li', null, h('label.wb-file', null, h('input', {
          type: 'checkbox', checked: chosen.has(item.path), 'data-key': item.path,
          onchange: ({ target }) => attempt(() => {
            if (target.checked) agent.addContext({ kind: 'file', path: item.path, revision: item.rev });
            else agent.removeContext(agent.getState().context.findIndex((other) => other.kind === 'file' && other.path === item.path));
          }),
        }), h('span', null, name(item.path))))),
        !picker.busy && !picker.error && !picker.items?.length ? h('li.wb-note', null, 'This folder is empty.') : null,
        picker.cursor ? h('li', null, button('Show more', () => void browse(picker.path, picker.cursor), { kind: 'link' })) : null));
  }

  function consentPanel() {
    if (!consent) return null;
    const { sending } = consent;
    return h('div.wb-panel.wb-consent', { role: 'group', 'aria-label': 'Before anything is sent' },
      h('h3', null, `Send this to ${sending.destination}?`),
      h('ul', null, sending.items.map((item) => h('li', null, item))),
      sending.notes.map((note) => h('p.wb-note', null, note)),
      h('div.wb-row', null, button('Send and start', () => consent?.go(), { kind: 'primary' }), button('Cancel', () => { consent = null; schedule(); textarea.focus(); })));
  }

  function chipRow(state) {
    return state.context.length ? h('ul.wb-chips', { 'aria-label': 'Files and excerpts for this task' }, state.context.map((item, i) => {
      const label = `${item.label}${item.kind === 'excerpt' ? ` (excerpt${item.page ? `, page ${item.page}` : ''})` : ''}`;
      return h('li.wb-chip', { title: item.kind === 'excerpt' ? item.text.slice(0, 400) : agent.paths.short(item.path) },
        h('span', null, label), h('button', { type: 'button', 'aria-label': `Remove ${label}`, 'data-key': 'remove-chip', onclick: () => agent.removeContext(i) }, '×'));
    })) : null;
  }

  function controlRow(state, hasTask) {
    const now = status.get(state.provider.id)?.state;
    const model = h('select.wb-select', {
      'aria-label': 'Model', 'data-key': 'model',
      onchange: ({ target }) => {
        if (target.value === 'connect') {
          setup = providers.get(state.provider.id).setup ? state.provider.id : 'anthropic';
          agent.choose({ providerId: setup });
          return;
        }
        const [providerId, modelId] = target.value.split('|');
        setup = null;
        consent = null;
        keyState = { busy: false, error: null };
        agent.choose({ providerId, modelId });
      },
    }, providers.list().filter((provider) => {
      // Services that are not connected are on the connect card, so this list stays short.
      const { id } = provider.describe();
      return id === state.provider.id || id === 'anthropic' || !provider.setup || !['needs_key', undefined].includes(status.get(id)?.state);
    }).map((provider) => {
      const info = provider.describe();
      return h('optgroup', { label: info.label }, info.models.map((entry) => h('option', {
        value: `${info.id}|${entry.id}`, selected: info.id === state.provider.id && entry.id === state.model.id,
      }, entry.label)));
    }), providers.list().filter((provider) => provider.setup).length > 1 ? h('option', { value: 'connect' }, 'Connect another service…') : null);
    const scope = h('select.wb-select', { 'aria-label': 'What the agent may read', 'data-key': 'scope', onchange: ({ target }) => agent.choose({ scope: target.value }) },
      h('option', { value: 'picked', selected: state.scope === 'picked' }, 'Only picked files'),
      h('option', { value: 'project', selected: state.scope === 'project' }, 'Any file in project'));
    const limit = (label, key, options) => h('label.wb-limit', null, label, h('select.wb-select', {
      'data-key': key, onchange: ({ target }) => agent.choose({ budget: { [key]: Number(target.value) } }),
    }, options.map((value) => h('option', { value, selected: state.budget[key] === value }, number(value)))));
    const { sending } = state;
    return [
      h('div.wb-controls', null,
        button('Add files', () => { if (picker) picker = null; else void browse(agent.paths.roots[0]); schedule(); }, { 'aria-expanded': String(Boolean(picker)) }),
        model, scope,
        state.running ? button('Stop', () => agent.cancel(state.running.id), { kind: 'danger' })
          : button('Run', submit, { kind: 'primary', disabled: !hasTask || now !== 'ready' || Boolean(consent) })),
      h('details.wb-sending', { 'data-key': 'sending' },
        h('summary', null, h(`span.wb-dot.${sending.remote ? 'is-remote' : 'is-local'}`), `${sending.headline}: ${sending.items.length > 4
          ? `${sending.items.slice(0, 3).join(', ')} and ${sending.items.length - 3} more` : sending.items.join(', ')}`),
        sending.items.length > 4 ? h('ul', null, sending.items.map((item) => h('li', null, item))) : null,
        sending.notes.map((note) => h('p.wb-note', null, note)),
        h('div.wb-row', null,
          limit('Steps', 'steps', [6, 12, 25, 50]), limit('Tokens', 'tokens', [100_000, 300_000, 1_000_000]), limit('Minutes', 'minutes', [5, 15, 60]),
          (state.provider.id === 'local' || providers.get(state.provider.id).setup) && now === 'ready'
            ? button(state.provider.id === 'local' ? 'Manage model' : providers.get(state.provider.id).setup().keyless ? 'Manage Ollama' : 'Manage key', () => { setup = state.provider.id; schedule(); }) : null)),
    ];
  }

  /* ---- a run ---- */
  /** A step in words. A file that was read opens from here, so answers can be checked against it. */
  function stepParts(step) {
    const words = stepWords(step);
    if (!step.ok || !step.name.startsWith('workspace.read_') || !words.includes(step.target)) return words;
    const [before, after] = [words.slice(0, words.indexOf(step.target)), words.slice(words.indexOf(step.target) + step.target.length)];
    const page = Number.parseInt(step.pages, 10) || null;
    return [before, h('button.wb-cite', { type: 'button', title: `Open ${step.target}`, onclick: () => cite({ path: step.target, page }) }, step.target), after];
  }

  function runView(run, state, { inHistory = false } = {}) {
    const isLive = state.running?.id === run.id;
    const waiting = state.reviews.filter((proposal) => proposal.runId === run.id).flatMap((proposal) => proposal.ops).filter((op) => needsYou(op, state)).length;
    const phase = isLive ? status.get(run.provider.id)?.phase : null;
    const answerFrom = isLive || run.status !== 'completed' ? -1 : run.steps.findLastIndex((step) => step.kind === 'text' && !step.note);
    const service = providers.get(run.provider.id)?.setup?.();
    const [words, action] = explain(run.error?.code, service) ?? ['The task could not finish.', 'retry'];
    const spent = [count(run.usage.steps, 'step'), run.usage.input + run.usage.output ? `${number(run.usage.input + run.usage.output)} tokens` : null,
      run.model?.label].filter(Boolean).join(' · ');
    const over = !isLive;
    return h('article.wb-run', { 'data-run': run.id, 'data-status': run.status },
      h('div.wb-task', null, h('p', null, run.task),
        run.context.length ? h('p.wb-note', null, run.context.map((item) => item.label).join(', ')) : null),
      h('div.wb-row.wb-meta', null,
        h(`span.wb-badge.is-${run.elsewhere && run.status === 'running' ? 'accent' : RUN_TONE[run.status]}`, null, run.elsewhere && run.status === 'running' ? 'Working in another tab' : RUN_LABEL[run.status]),
        h('span.wb-note', null, `${when(run.createdAt)} · ${spent}`)),
      run.plan.length ? h('ol.wb-plan', { 'aria-label': 'Plan' }, run.plan.map((step) => h(`li.is-${step.status}`, null,
        h('span', null, step.text), h('span.wb-sr', null, { done: ' (done)', active: ' (now)', pending: ' (to do)' }[step.status])))) : null,
      h('div.wb-steps', null, run.steps.map((step, i) => {
        if (step.kind === 'tool') return h(`p.wb-step${step.ok === false ? '.is-bad' : step.ok === null ? '.is-now' : ''}`, null, stepParts(step));
        if (step.kind === 'status') return h('p.wb-status', null, step.text);
        return h(step.note ? 'div.wb-say.is-note' : i === answerFrom ? 'div.wb-say.is-answer' : 'div.wb-say', null, renderMarkdown(step.text, { onCite: cite }));
      })),
      isLive ? h('p.wb-working', null, { loading: 'Starting the model…', reading: 'The model is reading…', thinking: 'Thinking…', writing: 'Writing…' }[phase] ?? 'Working…') : null,
      run.incomplete ? h('p.wb-status', null, `${run.incomplete}${run.proposalIds.length ? ' What it had prepared is ready to review, but may be incomplete.' : ''}`) : null,
      run.error ? h('div.wb-panel.is-error', { role: 'alert', 'data-error': run.error.code }, h('p', null, words),
        SHOW_DETAIL.has(run.error.code) || !ERRORS[run.error.code] ? h('p.wb-note', null, run.error.message) : null,
        action === 'billing' && service?.billing ? h('a', { href: service.billing, target: '_blank', rel: 'noopener noreferrer' }, 'Add credit') : null,
        action === 'key' ? button('Change key', () => { agent.choose({ providerId: run.provider.id }); setup = run.provider.id; go('task'); above.querySelector('input')?.focus(); }) : null) : null,
      over ? h('div.wb-row', null,
        waiting ? button(`Review ${count(waiting, 'change')}`, () => go('review'), { kind: 'primary', 'data-key': 'review' }) : null,
        run.status === 'running' || state.running ? null : button('Try again', () => again(run)),
        inHistory && run.status !== 'running' ? button(armed === run.id ? (waiting ? 'Delete, and decline its changes?' : 'Delete this task?') : 'Delete', () => {
          if (armed !== run.id) { armed = run.id; schedule(); return; }
          void attempt(async () => { await agent.deleteRun(run.id); go('history'); });
        }, { kind: 'danger', 'data-key': 'delete-run' }) : null) : null);
  }

  function taskTab(state) {
    const run = state.running ?? state.runs[0];
    if (!run) {
      return h('div.wb-empty', null, h('h2', null, `Work on ${agent.workspace.name}`),
        h('p', null, 'Pick files and say what you need: a summary, a comparison, a draft. The agent reads them and proposes changes. Nothing is saved until you approve it.'));
    }
    return runView(run, state);
  }

  /* ---- review ---- */
  const needsYou = (op, state) => op.status === 'pending' || (op.status === 'conflict' && !state.kept[op.id]);

  function diffView(rows) {
    // Long stretches without changes are folded away.
    const near = new Set();
    rows.forEach((row, i) => { if (row.type !== 'context') for (let k = i - CONTEXT_LINES; k <= i + CONTEXT_LINES; k++) near.add(k); });
    const out = [];
    let hidden = 0;
    const fold = () => { if (hidden) out.push(h('div.wb-fold', null, count(hidden, 'unchanged line'))); hidden = 0; };
    for (const [i, row] of rows.entries()) {
      if (out.length >= MAX_DIFF_LINES) { hidden = 0; out.push(h('div.wb-fold', null, `${number(rows.length - i)} more lines are not shown`)); break; }
      if (!near.has(i)) { hidden++; continue; }
      fold();
      const sign = { add: '+', remove: '−', context: ' ' }[row.type];
      out.push(h(`div.wb-line.is-${row.type}`, null, h('span.wb-num', { 'aria-hidden': 'true' }, String(row.newLine ?? row.oldLine)),
        h('span.wb-sign', { 'aria-label': { add: 'added', remove: 'removed' }[row.type] }, sign), h('span.wb-code', null, row.text)));
    }
    fold();
    if (!rows.some((row) => row.type !== 'context')) return h('p.wb-note', null, 'No difference in the text.');
    return h('div.wb-diff', { tabIndex: 0, role: 'group', 'aria-label': 'Changes' }, out);
  }

  /** Compare two texts. The line end most files finish with is not shown as an empty line. */
  const difference = (before, after) => {
    const both = [before, after].every((text) => !text || text.endsWith('\n'));
    return diffView(both ? computeLineDiff(before?.slice(0, -1) ?? null, after.slice(0, -1)) : computeLineDiff(before, after));
  };

  /** Shows the comparison of one change once it is there. */
  function changeBody(proposal, op) {
    const key = `${op.id}|${op.status}`;
    const box = h('div.wb-change-body');
    const fill = (seen) => {
      if (seen.error) return box.replaceChildren(h('p.wb-error', null, seen.error));
      if (op.kind === 'move') return box.replaceChildren(h('p', null, `From ${agent.paths.short(op.path)} to ${agent.paths.short(op.toPath)}`));
      if (op.kind === 'delete') return box.replaceChildren(h('p', null, 'The file moves to Trash, where you can restore it.'));
      const { before, after, current, changed } = seen;
      if (op.status === 'conflict') {
        const known = before !== undefined;
        const now = current?.text === null || !current ? h('p.wb-note', null, 'There is no file there now.')
          : known ? difference(before, current.text) : h('pre.wb-plain', { tabIndex: 0 }, current.text);
        return box.replaceChildren(h('div.wb-sides', null,
          h('section', null, h('h4', null, 'In the project now'), now),
          h('section', null, h('h4', null, 'Proposed'), known ? difference(before, after) : h('pre.wb-plain', { tabIndex: 0 }, after))));
      }
      return box.replaceChildren(...[
        changed ? h('p.wb-status', null, 'This file has changed since the agent read it. Applying will show both versions first.') : null,
        before === undefined ? h('p.wb-note', null, 'The version this started from was not kept, so only the new text is shown.') : null,
        before === undefined ? h('pre.wb-plain', { tabIndex: 0 }, after) : difference(before, after),
      ].filter(Boolean));
    };
    if (compared.has(key)) fill(compared.get(key));
    else {
      box.replaceChildren(h('p.wb-note', null, 'Loading…'));
      void agent.compare(proposal.id, op.id).catch((err) => ({ error: err?.message || 'This change could not be shown.' }))
        .then((seen) => { compared.set(key, seen); if (!gone) fill(seen); });
    }
    return box;
  }

  function changeCard(proposal, op, state) {
    const open = expanded.get(op.id) ?? (needsYou(op, state) && proposal.ops.length <= 5);
    const kept = state.kept[op.id];
    const act = (work) => () => void attempt(async () => {
      const result = await work();
      if (result?.error) say(result.error.code === 'conflict' ? 'The file changed again. Look at both versions once more.' : result.error.message);
      for (const key of compared.keys()) if (key.startsWith(op.id)) compared.delete(key);
      schedule();
    });
    const path = agent.paths.short(op.path);
    const id = op.id;
    return h('li.wb-change', { 'data-op': op.id, 'data-status': op.status, 'data-path': path },
      h('div.wb-row.wb-spread', null,
        h('button.wb-toggle', { type: 'button', 'aria-expanded': String(open), 'data-key': `open-${id}`, onclick: () => { expanded.set(id, !open); schedule(); } },
          h('span.wb-kind', null, OP_LABEL[op.kind]), h('span.wb-path', null, op.toPath ? `${path} → ${agent.paths.short(op.toPath)}` : path)),
        h(`span.wb-badge.is-${kept ? 'neutral' : OP_TONE[op.status]}`, null, kept ? KEPT_LABEL[kept] : OP_STATUS[op.status])),
      op.error && !kept && op.status !== 'pending' ? h('p.wb-error', null, op.status === 'conflict'
        ? (op.kind === 'create' ? 'A file with this name appeared after this was proposed. Nothing was overwritten.' : 'This file changed after the agent read it. Nothing was overwritten.')
        : op.status === 'applied' ? `Could not be undone: ${op.error.message}` : op.error.message) : null,
      open ? changeBody(proposal, op) : null,
      op.status === 'pending' ? h('div.wb-row', null,
        button('Apply', act(() => agent.approve(proposal.id, [id])), { kind: 'primary', 'data-key': `apply-${id}`, 'aria-label': `Apply ${path}` }),
        button('Decline', act(() => agent.decline(proposal.id, [id])), { 'data-key': `decline-${id}`, 'aria-label': `Decline ${path}` })) : null,
      op.status === 'conflict' && !kept ? h('div.wb-row', null,
        button('Keep current', act(() => agent.keepCurrent(id)), { 'data-key': `keep-${id}` }),
        op.content === undefined ? null : button('Use proposed', act(async () => {
          const seen = compared.get(`${id}|conflict`) ?? await agent.compare(proposal.id, id);
          return agent.useProposed(proposal.id, id, seen.current?.rev ?? null);
        }), { 'data-key': `use-${id}`, disabled: !open, title: open ? null : 'Open both versions first' }),
        op.content === undefined ? null : button('Save as a copy', act(() => agent.saveCopy(proposal.id, id)), { 'data-key': `copy-${id}` })) : null,
      op.status === 'applied' ? h('div.wb-row', null, button('Undo', act(() => agent.undo(proposal.id, id)), { 'data-key': `undo-${id}`, 'aria-label': `Undo ${path}` })) : null);
  }

  function proposalCard(proposal, state) {
    const run = state.runs.find(({ id }) => id === proposal.runId);
    const open = proposal.ops.filter((op) => op.status === 'pending').map((op) => op.id);
    return h('section.wb-proposal', { 'data-proposal': proposal.id, 'data-status': proposal.status },
      h('h3', null, proposal.summary || run?.task || 'Proposed changes'),
      h('p.wb-note', null, [proposal.origin?.name, when(proposal.createdAt), count(proposal.ops.length, 'change')].filter(Boolean).join(' · ')),
      run?.incomplete ? h('p.wb-status', null, `${run.incomplete} These changes may be incomplete.`) : null,
      h('ul.wb-changes', null, proposal.ops.map((op) => changeCard(proposal, op, state))),
      open.length > 1 ? h('div.wb-row.wb-all', null,
        button(`Apply all ${open.length}`, () => void attempt(() => agent.approve(proposal.id, open)), { kind: 'primary', 'data-key': `all-${proposal.id}` }),
        button('Decline all', () => void attempt(() => agent.decline(proposal.id, open)), { 'data-key': `none-${proposal.id}` })) : null);
  }

  function reviewTab(state) {
    const waiting = state.reviews.filter((proposal) => proposal.ops.some((op) => needsYou(op, state)));
    const settled = state.reviews.filter((proposal) => !waiting.includes(proposal)).slice(0, 20);
    return [
      waiting.length ? waiting.map((proposal) => proposalCard(proposal, state))
        : h('div.wb-empty', null, h('h2', null, 'Nothing to review'), h('p', null, 'Changes the agent proposes wait here until you apply or decline them.')),
      settled.length ? h('details.wb-settled', { 'data-key': 'settled', open: !waiting.length }, h('summary', null, `Earlier changes (${settled.length})`),
        settled.map((proposal) => proposalCard(proposal, state))) : null,
    ].flat();
  }

  /* ---- history ---- */
  function historyTab(state) {
    const run = shownRun && state.runs.find(({ id }) => id === shownRun);
    if (run) return [h('div.wb-row', null, button('All tasks', () => go('history'), { kind: 'link' })), runView(run, state, { inHistory: true })];
    if (!state.runs.length) return h('div.wb-empty', null, h('h2', null, 'No tasks yet'), h('p', null, 'Tasks you run in this project are kept here, in this browser.'));
    return h('ul.wb-history', null, state.runs.map((entry) => {
      const changes = state.reviews.filter((proposal) => proposal.runId === entry.id).flatMap((proposal) => proposal.ops)
        .filter((op) => !['replaced', 'copied'].includes(state.kept[op.id]));
      const applied = changes.filter((op) => op.status === 'applied').length;
      return h('li', null, h('button.wb-history-row', { type: 'button', 'data-key': entry.id, 'data-status': entry.status, onclick: () => go('history', entry.id) },
        h('span.wb-history-task', null, entry.task || '(No task text)'),
        h(`span.wb-badge.is-${RUN_TONE[entry.status]}`, null, RUN_LABEL[entry.status]),
        h('span.wb-note', null, [when(entry.createdAt), entry.model?.label, changes.length ? `${applied} of ${count(changes.length, 'change')} applied` : null].filter(Boolean).join(' · '))));
    }));
  }

  /* ---- drawing ---- */
  function render() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (gone) return;
    const state = agent.getState();
    const waiting = state.reviews.flatMap((proposal) => proposal.ops).filter((op) => needsYou(op, state)).length;
    for (const node of tabs) {
      const id = node.dataset.tab;
      const label = { task: 'Task', review: waiting ? `Review (${waiting})` : 'Review', history: 'History' }[id];
      if (node.textContent !== label) node.textContent = label;
      node.setAttribute('aria-selected', String(id === tab));
      node.tabIndex = id === tab ? 0 : -1;
    }
    main.setAttribute('aria-labelledby', `${uid}-${tab}`);
    root.dataset.tab = tab;
    composer.hidden = tab !== 'task';

    part(noticeBox, notice, () => (notice ? h(`div.wb-notice.is-${notice.tone}`, { role: 'alert' }, h('span', null, notice.message),
      h('button', { type: 'button', 'aria-label': 'Close', onclick: () => say(null) }, '×')) : null));

    const latest = state.running ?? state.runs[0];
    const words = latest ? (state.running ? 'Working' : `${RUN_LABEL[latest.status]}${waiting ? `. ${count(waiting, 'change')} to review` : ''}`) : '';
    if (live.textContent !== words) live.textContent = words;

    const atEnd = main.scrollHeight - main.scrollTop - main.clientHeight < 60;
    const statuses = [...status].map(([id, now]) => [id, now.state, now.phase]);
    if (tab === 'task') part(main, ['task', latest, state.running?.id, waiting, statuses, armed], () => taskTab(state));
    else if (tab === 'review') part(main, ['review', state.reviews, state.kept, [...expanded]], () => reviewTab(state));
    else part(main, ['history', shownRun, state.runs, state.reviews.map((proposal) => proposal.status), state.running?.id, armed], () => historyTab(state));
    if (tab === 'task' && state.running && atEnd) main.scrollTop = main.scrollHeight;

    const now = status.get(state.provider.id);
    const loaded = now?.loaded ? Math.round(now.loaded / 2e6) : 0;
    part(above, [picker, picker && state.context, Boolean(consent), consent?.sending, state.provider.id, statuses, now?.stored, now?.message, loaded, setup, keyState, armed],
      () => [setupPanel(state), pickerPanel(state), consentPanel()]);
    part(chips, state.context, () => chipRow(state));
    const hasTask = Boolean(textarea.value.trim());
    part(controls, [state.provider.id, state.model.id, state.scope, state.budget, state.sending, state.running?.id, now?.state, hasTask, Boolean(consent), Boolean(picker)],
      () => controlRow(state, hasTask));
  }
  function schedule() { if (!frame && !gone) frame = requestAnimationFrame(render); }

  let checking = null;
  const recheck = () => { checking ??= setTimeout(() => { checking = null; void refreshStatus(); }, 100); };
  const back = () => { recheck(); void agent.refresh().catch(() => {}); };
  const stops = [agent.subscribe(schedule), providers.subscribe?.(recheck)];
  for (const name of ['online', 'offline']) window.addEventListener(name, recheck);
  window.addEventListener('focus', back);
  render();
  void refreshStatus();
  agent.ready.then(schedule, () => say('Earlier tasks could not be loaded from this browser\'s storage.'));

  return {
    showReview: () => go('review'),
    focus: () => { go('task'); textarea.focus(); },
    destroy() {
      gone = true;
      cancelAnimationFrame(frame);
      clearTimeout(checking);
      for (const stop of stops) stop?.();
      for (const name of ['online', 'offline']) window.removeEventListener(name, recheck);
      window.removeEventListener('focus', back);
      if (root.parentNode === container) root.remove();
    },
  };
}

/* ------------------------------------ pane ----------------------------------- */

/**
 * The Agent for every project, as one pane.
 *   workspaces    { get(id), getActive() }
 *   grants        the live grant store; each run gets its own short-lived access
 *   openDocument  used when the pane is mounted without one in its context
 * Returns a spec for registerPane() ({ id, title, icon, mount }) with more on it:
 *   addContext(item)  add a file or excerpt from another app to that project's next task
 *   agentFor(id)      the controller of one project
 */
export function createAgentPane({ storage, dispatcher, proposals, providers, workspaces, grants, openDocument = null }) {
  const agents = new Map();

  function agentFor(workspaceId) {
    const workspace = workspaces.get(workspaceId);
    if (!workspace?.roots?.length) return null;
    const folders = JSON.stringify(workspace.roots);
    const existing = agents.get(workspaceId);
    if (existing && (existing.folders === folders || existing.agent.getState().running)) return existing.agent;
    existing?.agent.destroy();
    const agent = createAgentController({
      storage, dispatcher, proposals, providers,
      workspace: { id: workspace.id, name: workspace.name, roots: [...workspace.roots] },
      access: {
        grant: (callerId, access) => { for (const root of workspace.roots) grants.grant({ callerId, workspaceId, root, access }); },
        revoke: (callerId) => grants.revoke({ callerId, workspaceId }),
      },
    });
    agents.set(workspaceId, { agent, folders });
    return agent;
  }

  return {
    id: 'agent',
    title: 'Agent',
    icon: 'bolt',
    agentFor,
    async addContext(item) {
      const agent = agentFor(item?.workspaceId ?? workspaces.getActive?.()?.id);
      if (!agent) throw new Error('Open a project first.');
      await agent.ready;
      agent.addContext(item);
    },
    mount(el, ctx = {}) {
      const agent = agentFor(ctx.workspaceId ?? workspaces.getActive?.()?.id);
      if (!agent) {
        const empty = h('section.wb-root', { 'aria-label': 'Agent' }, h('div.wb-empty', null, h('h2', null, 'No project is open'),
          h('p', null, 'The agent works on the files of a project. Open one to start.'),
          ctx.openProjects ? button('Choose a project', () => ctx.openProjects(), { kind: 'primary' }) : null));
        el.replaceChildren(empty);
        return () => empty.remove();
      }
      const view = mountAgentView({ container: el, agent, providers, openDocument: ctx.openDocument ?? openDocument });
      if (ctx.params?.view === 'review') view.showReview();
      return () => view.destroy();
    },
    destroy() {
      for (const { agent } of agents.values()) agent.destroy();
      agents.clear();
    },
  };
}
