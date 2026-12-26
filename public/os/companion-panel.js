/* The “Browser companion” view of App Library. Titles and addresses come from web pages: always text. */
import { button, el } from './app-library-ui.js';
import { parseTabList } from './companion.js';

const KIND_NAMES = { page: 'Page', selection: 'Selection', link: 'Link', download: 'File', tabs: 'Tab set' };
const WHY = { choose: 'Has no project yet.', gone: 'Its project is not there any more.' };

export function mountCompanionPanel(root, companion) {
  const { inbox } = companion;
  let live = true;
  let status = null;
  const say = el('p', { class: 'os-lib-meta', role: 'status', 'aria-live': 'polite' });
  const about = el('section', { class: 'os-lib-section' });
  const waiting = el('section', { class: 'os-lib-section' });
  const sets = el('section', { class: 'os-lib-section' });
  const attempt = async (work) => {
    try {
      say.classList.remove('os-lib-error');
      say.textContent = await work() ?? '';
    } catch (err) {
      say.classList.add('os-lib-error');
      say.textContent = err.message;
    }
  };

  const projectSelect = (label, selected = '') => {
    const select = el('select', { class: 'os-input-sm', 'aria-label': label });
    fill(select, selected);
    return select;
  };
  function fill(select, selected = select.value) {
    const projects = companion.projects();
    select.replaceChildren(el('option', { value: '' }, projects.length ? 'Choose a project…' : 'No projects yet'), ...projects.map(({ id, name }) => el('option', { value: id }, name)));
    select.value = projects.some((project) => project.id === selected) ? selected : '';
  }

  function showStatus() {
    const { state, version, latest, features } = status;
    const missing = features.filter((feature) => !feature.available);
    about.dataset.state = state;
    about.replaceChildren(
      el('h3', {}, state === 'none' ? 'The extension is not installed' : state === 'old' ? `Version ${version} works, and ${latest} is out` : `Version ${version} is installed`),
      el('p', {}, state === 'none' ? 'You can still save pages, links and tab sets by hand below. The extension for Chrome and Edge does it from any page, and Settings explains how to add it.'
        : state === 'old' ? 'What you have keeps working. The rest needs the new version: replace the files in its folder, press reload on its card in chrome://extensions, then reload this page.'
          : 'Press its button in the toolbar on any web page. Files and tab sets ask for a permission of their own there.'),
      el('ul', { class: 'os-lib-rows' }, features.map((feature) => el('li', { 'data-feature': feature.id, 'data-available': String(feature.available) }, el('span', {}, feature.title),
        el('span', { class: feature.available ? 'os-badge is-accent' : 'os-badge' }, feature.available ? 'Works' : state === 'none' ? 'Needs the extension' : 'Needs the update')))),
      ...(missing.length ? [el('div', {}, el('a', { class: 'os-btn os-btn-sm os-btn-secondary', href: '/extension.zip' }, `Download extension ${latest}`))] : []),
    );
  }

  function showWaiting() {
    const items = inbox.waiting();
    waiting.hidden = !items.length;
    waiting.replaceChildren(el('h3', {}, 'Waiting for you'), el('ul', { class: 'os-lib-rows' }, items.map((item) => {
      const select = projectSelect(`Project for ${item.title}`);
      return el('li', { 'data-clip': item.id }, el('span', {}, el('strong', {}, item.title), el('small', {}, `${KIND_NAMES[item.kind] ?? 'Clip'}. ${item.reason === 'gone' && item.workspaceName ? `Its project “${item.workspaceName}” is not there any more.` : WHY[item.reason] ?? item.message}`)),
        el('span', { class: 'os-lib-actions' }, select,
          button('Save', () => attempt(async () => {
            if (!select.value) return 'Choose a project first.';
            await inbox.resolve(item.id, select.value);
            return `Saved “${item.title}”.`;
          }), 'soft', { 'aria-label': `Save ${item.title}` }),
          button('Discard', () => attempt(async () => { await inbox.discard(item.id); return `Discarded “${item.title}”.`; }), 'danger-ghost', { 'aria-label': `Discard ${item.title}` })));
    })));
  }

  async function showSets() {
    const project = companion.project.get();
    const list = project ? await inbox.listTabSets({ workspaceId: project.id }) : [];
    if (!live) return;
    const canOpen = status?.features.find((feature) => feature.id === 'tabs').available;
    sets.replaceChildren(el('h3', {}, project ? `Tab sets in ${project.name}` : 'Tab sets'),
      list.length ? el('ul', { class: 'os-lib-rows' }, list.map((set) => el('li', { 'data-tab-set': set.id },
        el('details', {}, el('summary', {}, `${set.title} (${set.tabs.length})`), el('ul', { class: 'os-lib-list' }, set.tabs.map((tab) => el('li', {}, el('a', { href: tab.url, target: '_blank', rel: 'noopener noreferrer' }, tab.title))))),
        canOpen ? button('Open all', () => attempt(async () => { const count = await companion.openTabs(set.tabs); return `Opened ${count} ${count === 1 ? 'tab' : 'tabs'} in a new window.`; }), 'soft', { 'aria-label': `Open all tabs of ${set.title}` }) : null)))
        : el('p', { class: 'os-lib-meta' }, project ? 'None yet.' : 'Open a project to see its tab sets.'),
      ...(list.length && !canOpen ? [el('p', { class: 'os-lib-meta' }, 'Unfold a set to open its pages one by one. Opening all at once needs the current extension.')] : []));
  }

  function byHand() {
    const field = (label, control) => el('label', { class: 'os-lib-field' }, label, control);
    const kind = el('select', { class: 'os-input-sm' }, ['page', 'link', 'tabs'].map((id) => el('option', { value: id }, KIND_NAMES[id])));
    const url = el('input', { class: 'os-input-sm', type: 'url', placeholder: 'https://' });
    const title = el('input', { class: 'os-input-sm', type: 'text', maxLength: 300 });
    const text = el('textarea', { class: 'os-input-sm', rows: 4 });
    const tabs = el('textarea', { class: 'os-input-sm', rows: 5, placeholder: 'https://example.com' });
    const where = projectSelect('Project', companion.project.get()?.id);
    const rows = { url: field('Address', url), text: field('Text', text), tabs: field('Addresses, one per line', tabs) };
    const show = () => { rows.url.hidden = rows.text.hidden = kind.value === 'tabs'; rows.tabs.hidden = kind.value !== 'tabs'; };
    kind.addEventListener('change', show);
    show();
    const form = el('form', { class: 'os-lib-section', 'aria-label': 'Add by hand', onsubmit(event) {
      event.preventDefault();
      void attempt(async () => {
        if (!where.value) throw new Error('Choose a project first.');
        const draft = kind.value === 'tabs' ? { kind: 'tabs', title: title.value || 'Tab set', tabs: parseTabList(tabs.value) } : { kind: kind.value, url: url.value, title: title.value || url.value, text: text.value };
        if (kind.value === 'tabs' && !draft.tabs.length) throw new Error('Paste at least one web address.');
        if (kind.value !== 'tabs' && !/^https?:\/\/\S/i.test(url.value.trim())) throw new Error('Enter a web address that starts with https:// or http://.');
        const saved = await inbox.add(draft, where.value);
        for (const input of [url, title, text, tabs]) input.value = '';
        return `Saved to ${saved.path}.`;
      });
    } }, el('h3', {}, 'Add by hand'), field('Kind', kind), rows.url, field('Title', title), rows.text, rows.tabs, field('Project', where), el('div', {}, button('Save to project', undefined, 'primary', { type: 'submit' })));
    return { form, where };
  }

  const hand = byHand();
  root.append(el('div', { class: 'os-lib-panel' }, el('h2', {}, 'Browser companion'), say, waiting, about, hand.form, sets));
  about.append(el('p', {}, 'Looking for the extension…'));
  const refresh = () => { showWaiting(); void showSets().catch((err) => { say.textContent = err.message; }); };
  const stops = [inbox.subscribe(refresh), companion.onProjects(() => { fill(hand.where, hand.where.value || companion.project.get()?.id); refresh(); })];
  refresh();
  void companion.status().then((found) => {
    if (!live) return;
    status = found;
    showStatus();
    refresh();
  });
  return () => { live = false; for (const stop of stops) stop(); };
}
