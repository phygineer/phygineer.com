/*
 * The Agent pane: a chat about a project. It reads, writes and proposes changes; earlier chats are kept.
 *
 * createAgentPane() keeps one agent per project, so a run goes on when the pane is closed. The
 * pane itself fits a side panel, a window or a phone. Text from models and files is only ever
 * shown as text (agent-markdown.js builds the formatting), never as HTML.
 */
import { renderMarkdown } from './agent-markdown.js';
import { explain } from './providers/errors.js';
import { importFiles, isTextMime } from './files.js';
import { guessMime } from './fs.js';
import { computeLineDiff, createAgentController, isPicture, threadOf } from './workbench-core.js';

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

const ICONS = {
  plus: 'M12 5v14M5 12h14',
  send: 'M12 19V5M6 11l6-6 6 6',
  stop: 'M8 8h8v8H8z',
  chat: 'M4 6.5A2.5 2.5 0 0 1 6.5 4H13M20 11v5.5a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3v-3A2.5 2.5 0 0 1 4 16.5v-10M18 3v6M15 6h6',
  copy: 'M9 9h10v11H9zM15 9V4H5v11h4',
  again: 'M19 12a7 7 0 1 1-2-4.9L19 9M19 4v5h-5',
  keep: 'M7 3h7l5 5v13H7zM14 3v5h5M13 11v6M10 14h6',
  doc: 'M7 3h7l5 5v13H7zM14 3v5h5',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', class: 'wb-icon', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
/** A small button with a picture; its name shows on hover and is read aloud. */
const iconButton = (name, label, onclick, { kind = '', ...props } = {}) =>
  h(`button.wb-icon-btn${kind ? `.is-${kind}` : ''}`, { type: 'button', onclick, title: label, 'aria-label': label, 'data-key': label, ...props }, icon(name));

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
const KEPT_LABEL = { kept: 'Kept the current file', replaced: 'Used the proposed version', copied: 'Saved as a copy', newer: 'Replaced by a newer version' };

const SHOW_DETAIL = new Set(['permission', 'refusal', 'unsupported', 'local_failed', 'denied']);

const STEP = {
  'workspace.list_files': ['Listed', 'files', 'list'],
  'workspace.search': ['Searched for', '', 'search for'],
  'workspace.read_file': ['Read', '', 'read'],
  'workspace.read_pdf': ['Read', '', 'read'],
  'workspace.write_file': ['Drafted', '', 'draft'],
  'workspace.append_file': ['Drafted an addition to', '', 'add to'],
  'workspace.edit_file': ['Drafted changes to', '', 'change'],
  'workspace.move_file': ['Drafted moving', '', 'move'],
  'workspace.delete_file': ['Drafted deleting', '', 'delete'],
};
function stepWords({ name, target, ok, error, pages, change }) {
  const [past, plain, verb] = STEP[change === 'write' && name === 'workspace.write_file' ? 'workspace.edit_file' : name] ?? ['Used', name, 'use'];
  const what = target || plain || 'a file';
  if (ok === null) return `${past} ${what}…`;
  if (!ok) return `Could not ${verb} ${what}: ${error?.message ?? 'it did not work'}`;
  return `${past} ${what}${pages ? `, ${String(pages).includes('–') ? 'pages' : 'page'} ${pages}` : ''}`;
}

/* ------------------------------------ view ----------------------------------- */

let seq = 0;

/**
 * Show one agent. Returns { showReview(), startOver(), redraw(), destroy() }.
 *   agent         from createAgentController()
 *   providers     from createProviderRegistry()
 *   openDocument  ({ workspaceId, path, page, placement }) => opens a cited file
 *   openProviders () => shows Settings, AI providers, where services are connected
 *   addFiles      (files) => saves files from the computer in the project and returns their paths, or null
 *   thumbnail     (path) => a URL of a small picture, or null
 *   chat          { get(), set(id) } remembers the conversation shown, or null to start with a new one
 */
export function mountAgentView({ container, agent, providers, openDocument = null, openProviders = null, addFiles = null, thumbnail = null, chat = null }) {
  const uid = `wb${++seq}`;
  const status = new Map(); // provider id -> its status()
  const expanded = new Map(); // change id -> shown or not
  const compared = new Map(); // change id + status -> compare() result
  let tab = 'chat';
  let chatId = chat?.get() ?? null; // The conversation shown. Null is a new one.
  let toEnd = false; // Scroll to the newest words at the next drawing.
  let wasLive = false;
  let copied = null; // The run whose answer was just copied.
  let picker = null; // { path, items, cursor, error }
  let consent = null; // { sending, go }
  let notice = null;
  let armed = null; // A delete button that was pressed once.
  let gone = false;
  let frame = 0;

  /* ---- fixed parts, so that typing and focus survive updates ---- */
  const tabs = ['chat', 'review', 'history'].map((id) => h('button.wb-tab', {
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
    id: `${uid}-task`, rows: 1, placeholder: 'Ask, or say what to write', 'aria-label': 'Message',
    oninput: () => { textarea.style.height = 'auto'; textarea.style.height = `${Math.min(textarea.scrollHeight + 2, 220)}px`; schedule(); },
    onkeydown: (event) => {
      // Enter that ends a word in Japanese or Chinese input is not meant to send.
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); }
    },
    onpaste: (event) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (!files.length || !addFiles) return;
      event.preventDefault();
      void attach(files);
    },
  });
  const above = h('div');
  const chips = h('div');
  const controls = h('div');
  const sendingLine = h('div');
  const thread = h('div.wb-thread');
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, 'aria-label': 'Attach files from this computer', onchange: () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    void attach(files);
  } });
  const composer = h('section.wb-composer', { 'aria-label': 'New message' }, above, h('div.wb-box', { onclick: (event) => { if (event.target === event.currentTarget) textarea.focus(); } }, chips, textarea, controls), sendingLine, fileInput);
  const root = h('section.wb-root', { 'aria-label': 'Agent' },
    h('header.wb-header', null, tabList, iconButton('chat', 'New chat', () => { startOver(); textarea.focus(); }), live), noticeBox, main, composer);
  const holdsFiles = (event) => addFiles && event.dataTransfer?.types.includes('Files');
  root.ondragover = (event) => { if (holdsFiles(event)) { event.preventDefault(); root.classList.add('is-drop'); } };
  root.ondragleave = (event) => { if (!root.contains(event.relatedTarget)) root.classList.remove('is-drop'); };
  root.ondrop = (event) => {
    root.classList.remove('is-drop');
    if (!holdsFiles(event)) return;
    event.preventDefault();
    void attach([...event.dataTransfer.files]);
  };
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
  function go(next) {
    tab = next;
    armed = null;
    toEnd = next === 'chat';
    render();
    if (next !== 'chat') main.scrollTop = 0;
  }
  function openChat(id) {
    chatId = id;
    chat?.set(id);
    consent = null;
    go('chat');
  }
  /** A new, empty conversation. The one before is in History. */
  function startOver() {
    picker = null;
    notice = null;
    agent.clearContext();
    openChat(null);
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
    picker = null;
    openChat(started.threadId);
  }
  /** Save files from the computer in the project, and add them to this message. */
  const attach = (files) => attempt(async () => {
    const readable = files.filter((file) => /\.pdf$/i.test(file.name) || isPicture(file.name) || isTextMime(file.type || guessMime(file.name), file.name));
    if (readable.length) for (const path of await addFiles(readable)) agent.addContext({ kind: 'file', path });
    const left = files.filter((file) => !readable.includes(file));
    if (left.length) throw new Error(`${left.map((file) => file.name).join(', ')} cannot be read here. The Agent reads text, PDF files and pictures.`);
    textarea.focus();
  });
  const submit = () => {
    const { running } = agent.getState();
    if (!running && textarea.value.trim() && isReady() && !consent) void begin({ task: textarea.value, withOpen: true, threadId: chatId }, 'typed');
  };
  const again = (run) => {
    agent.choose({ providerId: run.provider.id, modelId: run.model.id });
    void begin({ task: run.task, context: run.context, scope: run.scope, providerId: run.provider.id, modelId: run.model.id, retryOf: run.id, threadId: threadOf(run) });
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

  async function refreshStatus() {
    await Promise.all(providers.list().map(async (provider) => {
      const { id } = provider.describe();
      try { status.set(id, await provider.status()); } catch { status.set(id, { state: 'unsupported', message: 'This model is not available in this browser.' }); }
    }));
    await agent.ready.catch(() => {});
    if (gone) return;
    // The project's service is not connected, but another one is: use that.
    const { provider, running } = agent.getState();
    if (!running && status.get(provider.id)?.state === 'needs_key') {
      const other = connected();
      if (other) agent.choose({ providerId: other });
    }
    schedule();
  }

  /* ---- when the model cannot be used yet ---- */
  /** A service that can be used right away: the default one if possible. */
  function connected() {
    const usable = providers.list().filter((provider) => provider.setup && status.get(provider.describe().id)?.state === 'ready').map((provider) => provider.describe().id);
    const preferred = providers.getDefault?.()?.providerId;
    return usable.includes(preferred) ? preferred : usable[0] ?? null;
  }
  const useOther = (id, label) => (id && status.get(id)?.state === 'ready' ? button(label, () => agent.choose({ providerId: id })) : null);

  function setupPanel(state) {
    const { id } = state.provider;
    const now = status.get(id);
    if (!now || now.state === 'ready') return null;
    const service = providers.get(id).setup?.();
    const info = providers.get(id).info?.();
    const settings = (label, kind) => (openProviders ? button(label, () => openProviders(), { kind, 'data-key': 'providers' }) : null);
    const panel = (title, text, ...actions) => h('div.wb-panel', { 'data-state': now.state }, h('h3', null, title), h('p', null, text), h('div.wb-row', null, ...actions));
    if (now.state === 'offline') {
      return panel('You are offline', `${service?.name ?? 'This model'} needs a connection. You can still review changes and read earlier tasks.`, useOther('local', 'Use the model on this device'));
    }
    if (now.state === 'downloading') {
      return h('div.wb-panel', { 'data-state': now.state }, h('h3', null, `Downloading ${info?.label ?? 'the model'}`),
        h('progress', { max: 1, value: now.total ? now.loaded / now.total : 0, 'aria-label': 'Download' }),
        h('div.wb-row', null, settings('AI providers')));
    }
    if (now.state === 'unsupported') return panel('This device cannot run the model', now.message, useOther(connected(), 'Use another model'), settings('AI providers'));
    return panel('Connect an AI provider', 'The Agent works with Claude, ChatGPT, Gemini, Grok, Ollama and others, or with a small model on this device. Set one up once, and every project can use it.',
      settings('Set up AI providers', 'primary'), useOther('local', 'Use the model on this device'));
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
      h('div.wb-row.wb-spread', null, h('h3', null, atRoot ? 'Files in this project' : paths.short(picker.path)), h('div.wb-row', null,
        addFiles ? button('From this computer', () => fileInput.click()) : null, button('Done', () => { picker = null; schedule(); textarea.focus(); }))),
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
    const chip = (item, remove) => {
      const label = `${item.label}${item.kind === 'excerpt' ? ` (excerpt${item.page ? `, page ${item.page}` : ''})` : ''}`;
      const url = item.kind === 'file' && isPicture(item.path) ? picture(item.path) : null;
      return h(`li.wb-chip${item.open ? '.is-open' : ''}`, { title: item.kind === 'excerpt' ? item.text.slice(0, 400) : `${agent.paths.short(item.path)}${item.open ? ', open now' : ''}` },
        url ? h('img', { src: url, alt: '' }) : icon('doc'), h('span', null, label), item.open ? h('em', null, 'open') : null,
        h('button', { type: 'button', 'aria-label': `Remove ${label}`, 'data-key': 'remove-chip', onclick: remove }, '×'));
    };
    const all = [...state.open.map((item) => chip(item, () => agent.hideOpen(item.path))), ...state.context.map((item, i) => chip(item, () => agent.removeContext(i)))];
    return all.length ? h('ul.wb-chips', { 'aria-label': 'With this message' }, all) : null;
  }
  const pictures = new Map(); // path -> URL, or null while it loads
  function picture(path) {
    if (!thumbnail) return null;
    if (!pictures.has(path)) {
      pictures.set(path, null);
      void thumbnail(path).then((url) => { pictures.set(path, url); schedule(); }, () => {});
    }
    return pictures.get(path);
  }

  function controlRow(state, hasTask) {
    const now = status.get(state.provider.id)?.state;
    const model = h('select.wb-select', {
      'aria-label': 'Model', 'data-key': 'model',
      onchange: ({ target }) => {
        if (target.value === 'providers') {
          target.value = now === 'needs_key' ? '' : `${state.provider.id}|${state.model.id}`; // Back to the model in use.
          openProviders();
          return;
        }
        const [providerId, modelId] = target.value.split('|');
        consent = null;
        agent.choose({ providerId, modelId });
      },
    }, now === 'needs_key' ? h('option', { value: '', disabled: true, selected: true }, 'No model connected') : null, providers.list().filter((provider) => {
      // The others are in Settings, so this list has only what works.
      const { id } = provider.describe();
      return (id === state.provider.id && now !== 'needs_key') || !['needs_key', 'needs_download', 'unsupported', undefined].includes(status.get(id)?.state);
    }).map((provider) => {
      const info = provider.describe();
      return h('optgroup', { label: info.label }, info.models.map((entry) => h('option', {
        value: `${info.id}|${entry.id}`, selected: info.id === state.provider.id && entry.id === state.model.id,
      }, entry.label)));
    }), openProviders ? h('option', { value: 'providers' }, 'AI providers…') : null);
    const scope = h('select.wb-select', { 'aria-label': 'What the agent may read', 'data-key': 'scope', onchange: ({ target }) => agent.choose({ scope: target.value }) },
      h('option', { value: 'picked', selected: state.scope === 'picked' }, 'Attached files'),
      h('option', { value: 'project', selected: state.scope === 'project' }, 'Whole project'));
    return h('div.wb-controls', null,
      iconButton('plus', 'Attach files', () => { if (picker) picker = null; else void browse(agent.paths.roots[0]); schedule(); }, { 'aria-expanded': String(Boolean(picker)) }),
      h('div.wb-pills', null, model, scope),
      state.running && threadOf(state.running) === chatId ? iconButton('stop', 'Stop', () => agent.cancel(state.running.id), { kind: 'send' })
        : iconButton('send', 'Send', submit, { kind: 'send', disabled: !hasTask || now !== 'ready' || Boolean(consent) || Boolean(state.running) }));
  }

  /** One quiet line under the box: where the message goes and what goes with it. */
  function sendingView(state) {
    const { sending } = state;
    if (status.get(state.provider.id)?.state === 'needs_key') return null;
    const limit = (label, key, options) => h('label.wb-limit', null, label, h('select.wb-select', {
      'data-key': key, onchange: ({ target }) => agent.choose({ budget: { [key]: Number(target.value) } }),
    }, options.map((value) => h('option', { value, selected: state.budget[key] === value }, number(value)))));
    return h('details.wb-sending', { 'data-key': 'sending' },
      h('summary', null, h(`span.wb-dot.${sending.remote ? 'is-remote' : 'is-local'}`), h('span', null, `${sending.headline}: ${sending.items.join(', ')}`)),
      h('ul', null, sending.items.map((item) => h('li', null, item))),
      sending.notes.map((note) => h('p.wb-note', null, note)),
      h('div.wb-row', null,
        limit('Steps', 'steps', [6, 12, 25, 50]), limit('Tokens', 'tokens', [100_000, 300_000, 1_000_000]), limit('Minutes', 'minutes', [5, 15, 60]),
        openProviders ? button('AI providers', () => openProviders()) : null));
  }

  function elsewherePanel(state) {
    if (!state.running || threadOf(state.running) === chatId) return null;
    return h('div.wb-panel.wb-row.wb-spread', null, h('p', null, 'The agent is still working in another chat.'), button('Show it', () => openChat(threadOf(state.running))));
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

  const answerOf = (run) => run.steps.findLast((step) => step.kind === 'text' && !step.note)?.text.trim() ?? '';
  /** The document an answer can be put in: the text file on the screen. */
  const openText = () => agent.getState().open.concat(agent.getState().context).find((item) => item.open && !/\.pdf$/i.test(item.path) && !isPicture(item.path));

  function turnView(run, state) {
    const isLive = state.running?.id === run.id;
    const theirs = state.reviews.filter((proposal) => proposal.runId === run.id).reverse();
    const ops = theirs.flatMap((proposal) => proposal.ops.map((op) => ({ proposal, op })));
    const waiting = ops.filter(({ op }) => needsYou(op, state));
    const phase = isLive ? status.get(run.provider.id)?.phase : null;
    const service = providers.get(run.provider.id)?.setup?.();
    const [words, action] = explain(run.error?.code, service) ?? ['The task could not finish.', 'retry'];
    const spent = [count(run.usage.steps, 'step'), run.usage.input + run.usage.output ? `${number(run.usage.input + run.usage.output)} tokens` : null].filter(Boolean).join(' · ');
    const over = !isLive && run.status !== 'running';
    const answer = over ? answerOf(run) : '';
    const target = over && answer && !ops.length ? openText() : null;
    const work = run.steps.filter((step) => step.kind === 'tool' || step.quiet || step.note);
    const stepView = (step) => {
      if (step.kind === 'tool') return h(`p.wb-step${step.ok === false ? '.is-bad' : step.ok === null ? '.is-now' : ''}`, null, stepParts(step));
      if (step.kind === 'status') return h(step.quiet ? 'p.wb-step' : 'p.wb-status', null, step.text);
      return h(step.note ? 'div.wb-say.is-note' : 'div.wb-say', null, renderMarkdown(step.text, { onCite: cite }));
    };
    const pending = waiting.filter(({ op }) => op.status === 'pending');
    // Once it is done, the way there folds away and the answer stays.
    const folded = over && work.length > 0;
    const plan = run.plan.length ? h('ol.wb-plan', { 'aria-label': 'Plan' }, run.plan.map((step) => h(`li.is-${step.status}`, null,
      h('span', null, step.text), h('span.wb-sr', null, { done: ' (done)', active: ' (now)', pending: ' (to do)' }[step.status])))) : null;
    return [
      h('div.wb-task', null, h('p', null, run.task),
        run.context.length ? h('p.wb-note', null, run.context.map((item) => item.label).join(', ')) : null),
      folded ? h('details.wb-work', { 'data-key': `work-${run.id}` }, h('summary', null, workWords(work)), plan, h('div.wb-steps', null, work.map(stepView))) : plan,
      h('div.wb-steps', null, run.steps.filter((step) => !folded || !work.includes(step)).map(stepView)),
      isLive ? h('p.wb-working', null, { loading: 'Starting the model…', reading: 'Reading…', thinking: 'Thinking…', writing: 'Writing…' }[phase] ?? 'Working…') : null,
      run.elsewhere && run.status === 'running' ? h('p.wb-working', null, 'Working in another tab…') : null,
      run.incomplete ? h('p.wb-status', null, `${run.incomplete}${run.proposalIds.length ? ' What it had prepared is ready to review, but may be incomplete.' : ''}`) : null,
      run.error ? h('div.wb-panel.is-error', { role: 'alert', 'data-error': run.error.code }, h('p', null, words),
        SHOW_DETAIL.has(run.error.code) || !explain(run.error.code) ? h('p.wb-note', null, run.error.message) : null,
        action === 'billing' && service?.billing ? h('a', { href: service.billing, target: '_blank', rel: 'noopener noreferrer' }, 'Add credit') : null,
        action === 'key' && openProviders ? button('Change key', () => openProviders()) : null) : null,
      ops.length ? h('ul.wb-changes', { 'aria-label': 'Proposed changes' }, ops.map(({ proposal, op }) => changeCard(proposal, op, state, { inChat: true }))) : null,
      waiting.length > 1 ? h('div.wb-row', null,
        pending.length > 1 ? button(`Apply all ${pending.length}`, () => void attempt(async () => {
          for (const proposal of theirs) {
            const ids = proposal.ops.filter((op) => op.status === 'pending').map((op) => op.id);
            if (ids.length) await agent.approve(proposal.id, ids);
          }
        }), { kind: 'primary', 'data-key': 'apply-all' }) : null,
        button(`Review ${count(waiting.length, 'change')}`, () => go('review'), { 'data-key': 'review' })) : null,
      over ? h('div.wb-foot', null,
        run.status === 'completed' ? null : h(`span.wb-badge.is-${RUN_TONE[run.status]}`, null, RUN_LABEL[run.status]),
        answer ? iconButton('copy', copied === run.id ? 'Copied' : 'Copy', () => void attempt(async () => {
          await navigator.clipboard.writeText(answer);
          copied = run.id;
          setTimeout(() => { copied = null; schedule(); }, 1500);
          schedule();
        }), { 'data-key': 'copy' }) : null,
        state.running ? null : iconButton('again', 'Try again', () => again(run)),
        answer.length > 200 && !ops.length ? h('button.wb-quiet', {
          type: 'button', 'data-key': 'keep', onclick: () => void attempt(async () => {
            const { op } = await agent.keepAnswer(run.id, target?.path ?? null);
            if (op.status !== 'applied') throw new Error(op.error?.message ?? 'The document could not be changed.');
          }),
        }, icon('keep'), target ? `Add to ${target.label}` : 'Save as document') : null,
        h('span.wb-note', { title: spent }, [copied === run.id ? 'Copied' : null, run.model?.label, when(run.createdAt)].filter(Boolean).join(' · '))) : null,
    ];
  }
  /** What a finished turn did, in a few words. */
  function workWords(work) {
    const done = (test) => new Set(work.filter((step) => step.kind === 'tool' && step.ok && test(step)).map((step) => step.target)).size;
    const read = done((step) => step.name.startsWith('workspace.read_'));
    const drafted = done((step) => step.change);
    const failed = work.filter((step) => step.ok === false).length;
    const parts = [read ? `read ${count(read, 'file')}` : null, drafted ? `drafted ${count(drafted, 'change')}` : null, failed ? `${count(failed, 'step')} did not work` : null].filter(Boolean);
    const said = parts.join(', ') || 'worked on it';
    return said[0].toUpperCase() + said.slice(1);
  }

  /** What a new conversation shows. */
  function welcome(state) {
    const doc = state.open[0];
    const fill = (label, words) => h('button.wb-idea', {
      type: 'button', onclick: () => { textarea.value = words; textarea.oninput(); textarea.focus(); textarea.setSelectionRange(words.length, words.length); },
    }, label);
    const recent = agent.threads().slice(0, 3);
    return h('div.wb-empty', null,
      h('h2', null, doc ? `Working on ${doc.label}` : 'What would you like to do?'),
      h('p', null, doc ? 'The agent sees this document. Ask about it, or say what to write in it. You approve every change.'
        : `Ask a question, or have something written in ${agent.workspace.name}. You approve every change to your files.`),
      h('div.wb-ideas', null, doc
        ? [fill('Write a draft in it', 'Write a draft in this document about '), fill('Summarize it', 'Summarize this document in a few points.'), fill('Improve the writing', 'Improve the writing of this document. Keep the meaning.')]
        : [fill('Write an essay', 'Write a short essay about '), fill('Make a plan', 'Make a step-by-step plan for '), fill('Explain something', 'Explain in simple words: ')]),
      recent.length ? h('div.wb-recent', null, h('h3', null, 'Recent chats'), recent.map((entry) => h('button.wb-quiet', { type: 'button', onclick: () => openChat(entry.id) }, h('span', null, entry.title), h('small', null, when(entry.last.createdAt))))) : null);
  }

  /** The conversation. Each turn is redrawn on its own, so a long chat stays quick while one answer grows. */
  function drawChat(state, statuses) {
    if (main.dataset.shown !== 'chat') {
      main.dataset.shown = 'chat';
      main.replaceChildren(thread);
    }
    const turns = state.thread;
    const old = new Map([...thread.children].map((node) => [node.dataset.run, node]));
    if (!turns.length) {
      part(thread, ['new', state.open, agent.threads().slice(0, 3).map((entry) => [entry.id, entry.last.id])], () => welcome(state));
      return;
    }
    if (thread.dataset.shown) { delete thread.dataset.shown; thread.replaceChildren(); old.clear(); }
    const nodes = turns.map((run) => old.get(run.id) ?? h('article.wb-run', { 'data-run': run.id }));
    if (nodes.length !== thread.children.length || nodes.some((node, i) => thread.children[i] !== node)) thread.replaceChildren(...nodes);
    turns.forEach((run, i) => {
      const isLive = state.running?.id === run.id;
      const theirs = state.reviews.filter((proposal) => proposal.runId === run.id);
      nodes[i].dataset.status = run.status;
      part(nodes[i], [isLive ? run : [run.id, run.status, run.finishedAt, run.steps.length, run.elsewhere], theirs, theirs.flatMap(({ ops }) => ops).map(({ id }) => [state.kept[id], expanded.get(id)]),
        Boolean(state.running), copied === run.id, state.open.map(({ path }) => path), isLive ? statuses : null], () => turnView(run, state));
    });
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

  function changeCard(proposal, op, state, { inChat = false } = {}) {
    const open = expanded.get(op.id) ?? (needsYou(op, state) && proposal.ops.length <= (inChat ? 1 : 5));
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
    const threads = agent.threads();
    if (!threads.length) return h('div.wb-empty', null, h('h2', null, 'No chats yet'), h('p', null, 'Your chats in this project are kept here, in this browser.'));
    return h('ul.wb-history', null, threads.map(({ id, title, turns, last }) => {
      const runs = new Set(turns.map((run) => run.id));
      const changes = state.reviews.filter((proposal) => runs.has(proposal.runId)).flatMap((proposal) => proposal.ops)
        .filter((op) => !['replaced', 'copied', 'newer'].includes(state.kept[op.id]));
      const applied = changes.filter((op) => op.status === 'applied').length;
      const busy = turns.some((run) => run.status === 'running');
      return h('li', { 'data-chat': id }, h('button.wb-history-row', { type: 'button', 'data-key': id, 'data-status': last.status, onclick: () => openChat(id) },
        h('span.wb-history-task', null, title || '(No text)'),
        h('span.wb-note', null, [last.status === 'completed' ? null : RUN_LABEL[last.status], when(last.createdAt), turns.length > 1 ? `${turns.length} messages` : null,
          changes.length ? `${applied} of ${count(changes.length, 'change')} applied` : null].filter(Boolean).join(' · '))),
      busy ? null : armed === id ? button('Delete', () => void attempt(async () => {
        await agent.deleteThread(id);
        if (chatId === id) { chatId = null; chat?.set(null); }
        go('history');
      }), { kind: 'danger', 'data-key': `delete-${id}` })
        : iconButton('trash', `Delete ${title.slice(0, 40)}`, () => { armed = id; schedule(); }, { 'data-key': `delete-${id}` }));
    }));
  }

  /* ---- drawing ---- */
  function render() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (gone) return;
    const state = agent.getState({ threadId: chatId });
    const waiting = state.reviews.flatMap((proposal) => proposal.ops).filter((op) => needsYou(op, state)).length;
    for (const node of tabs) {
      const id = node.dataset.tab;
      const label = { chat: 'Chat', review: waiting ? `Review (${waiting})` : 'Review', history: 'History' }[id];
      if (node.textContent !== label) node.textContent = label;
      node.setAttribute('aria-selected', String(id === tab));
      node.tabIndex = id === tab ? 0 : -1;
    }
    main.setAttribute('aria-labelledby', `${uid}-${tab}`);
    root.dataset.tab = tab;
    composer.hidden = tab !== 'chat';

    part(noticeBox, notice, () => (notice ? h(`div.wb-notice.is-${notice.tone}`, { role: 'alert' }, h('span', null, notice.message),
      h('button', { type: 'button', 'aria-label': 'Close', onclick: () => say(null) }, '×')) : null));

    const latest = state.thread.at(-1);
    const words = latest ? (state.running ? 'Working' : `${RUN_LABEL[latest.status]}${waiting ? `. ${count(waiting, 'change')} to review` : ''}`) : '';
    if (live.textContent !== words) live.textContent = words;

    const atEnd = main.scrollHeight - main.scrollTop - main.clientHeight < 60;
    const statuses = [...status].map(([id, now]) => [id, now.state, now.phase]);
    if (tab === 'chat') drawChat(state, statuses);
    else if (tab === 'review') part(main, ['review', state.reviews, state.kept, [...expanded]], () => reviewTab(state));
    else part(main, ['history', state.runs.map((run) => [run.id, run.status]), state.reviews.map((proposal) => proposal.status), armed], () => historyTab(state));
    if (tab === 'chat' && (toEnd || (atEnd && (state.running || wasLive)))) main.scrollTop = main.scrollHeight;
    toEnd = false;
    wasLive = Boolean(state.running);

    const now = status.get(state.provider.id);
    const loaded = now?.loaded ? Math.round(now.loaded / 2e6) : 0;
    part(above, [picker, picker && state.context, Boolean(consent), consent?.sending, state.provider.id, statuses, now?.message, loaded, state.running?.id, chatId],
      () => [setupPanel(state), elsewherePanel(state), pickerPanel(state), consentPanel()]);
    part(chips, [state.context, state.open, [...pictures]], () => chipRow(state));
    const hasTask = Boolean(textarea.value.trim());
    part(sendingLine, [state.sending, state.budget, state.provider.id, statuses], () => sendingView(state));
    part(controls, [state.provider.id, state.model.id, state.scope, state.provider.models, state.running?.id, chatId, statuses, hasTask, Boolean(consent), Boolean(picker)],
      () => controlRow(state, hasTask));
  }
  function schedule() { if (!frame && !gone) frame = requestAnimationFrame(render); }

  let checking = null;
  const recheck = () => { checking ??= setTimeout(() => { checking = null; void refreshStatus(); }, 100); };
  const back = () => { recheck(); void agent.refresh().catch(() => {}); };
  const stops = [agent.subscribe(schedule), providers.subscribe?.(recheck)];
  for (const name of ['online', 'offline']) window.addEventListener(name, recheck);
  window.addEventListener('focus', back);
  const { running: already } = agent.getState();
  if (!chatId && already) chatId = threadOf(already);
  toEnd = true;
  render();
  void refreshStatus();
  agent.ready.then(() => { toEnd = true; schedule(); }, () => say('Earlier tasks could not be loaded from this browser\'s storage.'));

  return {
    showReview: () => go('review'),
    focus: () => { go('chat'); textarea.focus(); },
    /** Begin a new conversation, unless the agent is at work in this one. */
    startOver() {
      const { running } = agent.getState();
      if (!running || threadOf(running) !== chatId) startOver();
    },
    redraw: schedule,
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

/** A picture in a size every service takes, as { mime, data }. */
async function shrinkPicture(blob, max = 1568) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  let out = blob;
  if (scale < 1 || blob.size > 3e6 || !/png|jpeg|webp/.test(blob.type)) {
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff'; // JPEG has no transparency.
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  }
  bitmap.close();
  const bytes = new Uint8Array(await out.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { mime: out.type, data: btoa(text) };
}

/* ------------------------------------ pane ----------------------------------- */

/**
 * The Agent for every project, as one pane.
 *   workspaces    { get(id), getActive() }
 *   grants        the live grant store; each run gets its own short-lived access
 *   openDocument  used when the pane is mounted without one in its context
 *   fs            the files, for attaching files from the computer and looking at pictures
 *   getOpenPaths  (workspaceId) => the documents on the person's screen in that project
 * Returns a spec for registerPane() ({ id, title, icon, mount }) with more on it:
 *   addContext(item)  add a file or excerpt from another app to that project's next task
 *   agentFor(id)      the controller of one project
 *   startOver(id)     the project was closed: its views begin a new conversation
 *   refreshOpen(id)   other documents are on the screen now
 */
export function createAgentPane({ storage, dispatcher, proposals, providers, workspaces, grants, openDocument = null, fs = null, getOpenPaths = () => [] }) {
  const agents = new Map();
  const views = new Set(); // { workspaceId, view }
  const sideChats = new Map(); // project -> the conversation in the panel beside its documents
  const viewsOf = (id) => [...views].filter((entry) => entry.workspaceId === id).map((entry) => entry.view);
  async function pictureOf(path) {
    const { content } = await fs.readFile(path, { as: 'blob' });
    return content.type ? content : new Blob([content], { type: guessMime(path) });
  }

  function agentFor(workspaceId) {
    const workspace = workspaces.get(workspaceId);
    if (!workspace?.roots?.length) return null;
    const folders = JSON.stringify(workspace.roots);
    const existing = agents.get(workspaceId);
    if (existing && (existing.folders === folders || existing.agent.getState().running)) return existing.agent;
    existing?.agent.destroy();
    const agent = createAgentController({
      storage, dispatcher, proposals, providers,
      openPaths: () => getOpenPaths(workspaceId).filter((path) => /\.pdf$/i.test(path) || isPicture(path) || isTextMime(guessMime(path), path)),
      readPicture: fs ? async (path) => shrinkPicture(await pictureOf(path)) : null,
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
    startOver(workspaceId) {
      sideChats.delete(workspaceId);
      const known = agents.get(workspaceId)?.agent;
      if (known) void known.ready.then(() => known.clearContext(), () => {});
      for (const view of viewsOf(workspaceId)) view.startOver();
    },
    refreshOpen(workspaceId) { for (const view of viewsOf(workspaceId)) view.redraw(); },
    mount(el, ctx = {}) {
      const workspaceId = ctx.workspaceId ?? workspaces.getActive?.()?.id;
      const agent = agentFor(workspaceId);
      if (!agent) {
        const empty = h('section.wb-root', { 'aria-label': 'Agent' }, h('div.wb-empty', null, h('h2', null, 'No project is open'),
          h('p', null, 'The agent works on the files of a project. Open one to start.'),
          ctx.openProjects ? button('Choose a project', () => ctx.openProjects(), { kind: 'primary' }) : null));
        el.replaceChildren(empty);
        return () => empty.remove();
      }
      const view = mountAgentView({ container: el, agent, providers, openDocument: ctx.openDocument ?? openDocument, openProviders: ctx.openSettings ? () => ctx.openSettings('ai') : null,
        // The panel goes on with its chat after a switch to another project and back. A window starts a new one.
        chat: ctx.compact ? { get: () => sideChats.get(workspaceId) ?? null, set: (id) => (id ? sideChats.set(workspaceId, id) : sideChats.delete(workspaceId)) } : null,
        addFiles: fs ? async (files) => {
          const { imported, failed } = await importFiles(fs, files, `${agent.paths.roots[0].replace(/\/$/, '')}/Attachments`);
          if (failed.length && !imported.length) throw new Error(`${failed[0].name}: ${failed[0].message}`);
          return imported;
        } : null,
        thumbnail: fs ? async (path) => URL.createObjectURL(await pictureOf(path)) : null });
      const entry = { workspaceId, view };
      views.add(entry);
      if (ctx.params?.view === 'review') view.showReview();
      return () => { views.delete(entry); view.destroy(); };
    },
    destroy() {
      for (const { agent } of agents.values()) agent.destroy();
      agents.clear();
    },
  };
}
