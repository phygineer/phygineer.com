/*
 * Settings, AI providers: connect services once, for every project. A key goes from this page to
 * the store of its provider and nowhere else.
 */
import { button, el, formatBytes } from './pane-kit.js';
import { explain } from './providers/errors.js';

const LABELS = {
  ready: ['Connected', 'ok'], offline: ['Offline', 'warn'], needs_key: ['Not connected', ''], needs_download: ['Not downloaded', ''],
  downloading: ['Downloading', 'warn'], unsupported: ['Not available here', ''],
};

/** How to let this site talk to the Ollama app, which refuses pages it does not know. */
function ollamaSteps() {
  const { origin, hostname } = location;
  if (['localhost', '127.0.0.1'].includes(hostname)) return null;
  const where = `${navigator.userAgentData?.platform ?? ''} ${navigator.userAgent}`;
  if (/mac/i.test(where)) return ['In Terminal, run this. Then quit Ollama and open it again.', `launchctl setenv OLLAMA_ORIGINS "${origin}"`];
  if (/win/i.test(where)) return ['Quit Ollama, run this in a terminal, then start Ollama again.', `setx OLLAMA_ORIGINS "${origin}"`];
  return ['Start Ollama like this, or set the variable for its service.', `OLLAMA_ORIGINS="${origin}" ollama serve`];
}

const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', textContent: text });

/** Returns { element, destroy() }. `providers` is from createProviderRegistry(). */
export function createProvidersPane({ providers, confirm }) {
  const status = new Map();
  const rows = new Map();
  let openId = null;
  let gone = false;

  const defaultSelect = el('select', { className: 'os-ai-input', 'aria-label': 'Default model', onchange: () => {
    const [providerId, modelId] = defaultSelect.value.split('|');
    void providers.setDefault({ providerId, modelId });
  } });
  const defaultCard = el('section', { className: 'os-settings-card' },
    el('h3', { className: 'os-settings-card-title', textContent: 'Default model' }),
    el('p', { className: 'os-settings-card-desc', textContent: 'Projects use this model until you choose another one in their Agent.' }), defaultSelect);
  const list = el('ul', { className: 'os-ai-list' });
  const element = el('div', { className: 'os-ai' }, defaultCard, list);

  const isReady = (id) => ['ready', 'offline'].includes(status.get(id)?.state);
  const shown = providers.list().filter((provider) => provider.setup || provider.info);

  /** One provider. Its body is only rebuilt when its state changes, so a half-typed key stays. */
  function createRow(provider) {
    const { id, label } = provider.describe();
    const badge = el('span', { className: 'os-settings-badge' });
    const detail = el('span', { className: 'os-ai-detail' });
    const head = el('button', { type: 'button', className: 'os-ai-head', 'aria-expanded': 'false', 'aria-controls': `os-ai-${id}`, onclick: () => { openId = openId === id ? null : id; render(); if (openId) row.body.parentNode.scrollIntoView({ block: 'nearest' }); } },
      el('span', { className: 'os-ai-name', textContent: label }), detail, badge);
    const body = el('div', { className: 'os-ai-body', id: `os-ai-${id}`, hidden: true });
    const row = { id, provider, badge, detail, head, body, built: null, busy: false, error: '' };
    list.append(el('li', { className: 'os-ai-row', 'data-provider': id }, head, body));
    return row;
  }

  async function connect(row, value) {
    if (row.busy) return;
    row.busy = true;
    row.error = '';
    row.body.querySelector('[type=submit]').textContent = 'Checking…';
    row.body.querySelector('[type=submit]').disabled = true;
    try {
      await row.provider.saveKey(await row.provider.checkKey(value));
      const { id, models } = row.provider.describe();
      if (!isReady(providers.getDefault()?.providerId)) await providers.setDefault({ providerId: id, modelId: models[0].id });
      row.head.focus();
      openId = null;
    } catch (err) {
      row.error = ['permission', 'bad_key', 'network'].includes(err.code) ? err.message : explain(err.code, row.provider.setup())?.[0] ?? err.message;
    }
    row.busy = false;
    if (row.error) {
      const field = row.body.querySelector('input');
      row.body.querySelector('.os-ai-error').textContent = row.error;
      const submit = row.body.querySelector('[type=submit]');
      submit.disabled = false;
      submit.textContent = submit.dataset.label;
      field.focus();
    } else providers.changed();
  }

  function serviceBody(row, now) {
    const { id, provider } = row;
    const service = provider.setup();
    const fresh = now.state === 'needs_key';
    const steps = service.keyless ? ollamaSteps() : null;
    const input = el('input', {
      className: 'os-ai-input', id: `os-ai-key-${id}`, type: service.keyless ? 'text' : 'password', autocomplete: 'off', spellcheck: false,
      placeholder: service.hint || (service.keyless ? 'gemma4:cloud' : ''), 'aria-describedby': `os-ai-note-${id}`,
    });
    const action = service.keyless ? 'Connect' : 'Check and save';
    return [
      service.keyless ? el('ol', { className: 'os-ai-steps' },
        el('li', {}, 'Install ', link('https://ollama.com/download', 'Ollama'), ' on this computer and add a model to it.'),
        steps ? el('li', {}, `Let this site use it. ${steps[0]}`, el('code', { textContent: steps[1] })) : null,
        el('li', {}, 'For Ollama Cloud, also run ', el('code', { className: 'is-short', textContent: 'ollama signin' }), ' and give the name of a cloud model below.')) : null,
      el('form', { className: 'os-ai-form', 'aria-label': `Connect ${service.name}`, onsubmit: (event) => { event.preventDefault(); void connect(row, input.value); } },
        el('label', { htmlFor: input.id, textContent: service.keyless ? 'Cloud model (optional)' : fresh ? `Your ${service.company} API key` : 'Replace the key' }),
        el('div', { className: 'os-ai-fields' }, input, el('button', { type: 'submit', className: 'os-btn os-btn-primary', textContent: action, 'data-label': action }))),
      el('p', { className: 'os-ai-error', role: 'alert' }),
      service.keyless
        ? el('p', { className: 'os-ai-note', id: `os-ai-note-${id}`, textContent: 'The browser may ask whether this site may reach your computer’s network. Safari may refuse: use Chrome, Edge or Firefox there.' })
        : el('p', { className: 'os-ai-note', id: `os-ai-note-${id}` }, `The key is kept in this browser and sent only to ${service.host}. Use of it is billed to you. `, link(service.keys, 'Get a key')),
      fresh ? null : button(service.keyless ? 'Disconnect' : 'Remove key', async () => {
        const ok = await confirm({
          title: `Disconnect ${service.name}?`, confirmLabel: 'Disconnect', danger: true,
          message: service.keyless ? 'Projects can no longer use its models. Ollama itself stays as it is.' : 'The key is deleted from this browser, and projects can no longer use its models.',
        });
        if (!ok) return;
        await provider.removeKey();
        providers.changed();
      }),
    ];
  }

  function localBody({ provider }, now) {
    const info = provider.info();
    const run = (work) => () => void Promise.resolve(work()).catch((err) => { const at = rows.get('local').body.querySelector('.os-ai-error'); if (at) at.textContent = err?.message ?? 'That did not work.'; });
    if (now.state === 'unsupported') return [el('p', { className: 'os-ai-note', textContent: now.message })];
    if (now.state === 'downloading') {
      return [el('progress', { max: 1, value: now.total ? now.loaded / now.total : 0, 'aria-label': 'Download' }),
        el('p', { className: 'os-ai-note', textContent: `${formatBytes(now.loaded)} of ${formatBytes(now.total)}. You can keep using the desktop. If it stops, it carries on from where it was.` }),
        el('div', { className: 'os-ai-fields' }, button('Stop download', run(() => provider.cancelDownload())))];
    }
    return [
      el('p', { className: 'os-ai-note', textContent: now.state === 'ready'
        ? `${info.label} uses ${formatBytes(now.stored)} of this browser’s storage and works without a connection.`
        : `${info.label} is a ${formatBytes(info.downloadBytes)} download from ${info.source}. After that it works without a connection, and your files stay on this device.` }),
      el('p', { className: 'os-ai-note', textContent: 'It is a small model: good for short summaries and drafts, slower and less exact than the large models. Check what it writes.' }),
      el('div', { className: 'os-ai-fields' },
        now.state === 'ready' ? null : button(now.stored > 0 ? `Continue download (${formatBytes(now.stored)} done)` : `Download ${formatBytes(info.downloadBytes)}`, run(() => provider.download()), 'primary'),
        now.stored > 0 ? button('Delete model', run(async () => {
          if (await confirm({ title: 'Delete the model?', message: 'It can be downloaded again later.', confirmLabel: 'Delete', danger: true })) await provider.remove();
        })) : null),
      el('p', { className: 'os-ai-error', role: 'alert' }),
    ];
  }

  function render() {
    if (gone) return;
    for (const row of rows.values()) {
      const now = status.get(row.id);
      if (!now) continue;
      const [label, tone] = LABELS[now.state] ?? LABELS.unsupported;
      row.badge.textContent = row.id === 'local' && now.state === 'ready' ? 'Ready' : label;
      if (tone) row.badge.dataset.tone = tone;
      else delete row.badge.dataset.tone;
      const { models } = row.provider.describe();
      row.detail.textContent = isReady(row.id) ? `${models.length} ${models.length === 1 ? 'model' : 'models'}` : '';
      const open = openId === row.id;
      row.head.setAttribute('aria-expanded', String(open));
      row.body.hidden = !open;
      const key = JSON.stringify([now.state === 'offline' ? 'ready' : now.state, now.stored, now.loaded && Math.round(now.loaded / 2e6), now.message]);
      if (open && row.built !== key && !row.busy) {
        const had = row.body.contains(document.activeElement);
        row.built = key;
        row.body.replaceChildren(...(row.provider.setup ? serviceBody(row, now) : localBody(row, now)).filter(Boolean));
        if (had) row.head.focus();
      }
      if (!open) row.built = null; // Closing forgets what was typed.
    }
    const usable = shown.filter((provider) => isReady(provider.describe().id)).map((provider) => provider.describe());
    const chosen = providers.getDefault();
    const at = usable.some((info) => info.id === chosen?.providerId) ? chosen : usable[0] && { providerId: usable[0].id };
    defaultSelect.disabled = !usable.length;
    const options = JSON.stringify([usable.map((info) => [info.id, info.models.map((model) => model.id)]), at]);
    if (defaultSelect.dataset.shown === options) return;
    defaultSelect.dataset.shown = options;
    defaultSelect.replaceChildren(...(usable.length ? usable.map((info) => el('optgroup', { label: info.label }, info.models.map((model, i) => el('option', {
      value: `${info.id}|${model.id}`, textContent: model.label,
      selected: info.id === at.providerId && (at.modelId ? model.id === at.modelId : i === 0),
    })))) : [el('option', { textContent: 'Connect a provider first' })]));
  }

  let turn = 0;
  async function refresh() {
    const mine = ++turn;
    const all = await Promise.all(shown.map(async (provider) => [provider.describe().id, await provider.status().catch(() => ({ state: 'unsupported', message: 'This model is not available in this browser.' }))]));
    if (gone || mine !== turn) return;
    for (const [id, now] of all) status.set(id, now);
    render();
  }

  for (const provider of shown) {
    const row = createRow(provider);
    rows.set(row.id, row);
  }
  let timer = null;
  const recheck = () => { timer ??= setTimeout(() => { timer = null; void refresh(); }, 60); };
  const stop = providers.subscribe(recheck);
  for (const name of ['online', 'offline', 'focus']) window.addEventListener(name, recheck);
  void refresh();

  return {
    element,
    destroy() {
      gone = true;
      clearTimeout(timer);
      stop();
      for (const name of ['online', 'offline', 'focus']) window.removeEventListener(name, recheck);
    },
  };
}
