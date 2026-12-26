/*
 * The toolbar popup: what to save, and the project it goes to. The page is read only when the popup
 * opens. Everything from a page is shown as text and checked again in background.js.
 */
const $ = (id) => document.getElementById(id);
const ask = async (popupAction, params = {}) => {
  const answer = await chrome.runtime.sendMessage({ popupAction, ...params }).catch((err) => ({ ok: false, error: err.message }));
  if (!answer?.ok) throw Object.assign(new Error(answer?.error || 'The extension did not answer. Open this popup again.'), { code: answer?.code });
  return answer;
};
const option = (value, label) => Object.assign(document.createElement('option'), { value, textContent: label });
const kindInputs = [...document.querySelectorAll('[name=kind]')];
const isWeb = (url) => /^https?:\/\//i.test(url ?? '');

let tab = null;
let page = null; // What readPage() found, or null when the page cannot be read.
let kind = 'page';
let busy = false;
let tabSets = false;

function say(message, look = '') {
  $('status').textContent = message;
  $('status').className = look;
}

/** Runs inside the page. */
function readPage() {
  const clean = (node) => (node?.innerText ?? '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 100_000);
  const selection = getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const part = range?.cloneContents();
  const picture = part?.querySelector('img');
  const links = [];
  for (const anchor of [...(part?.querySelectorAll('a[href]') ?? []), ...document.links]) {
    if (!/^https?:/i.test(anchor.href) || links.some((link) => link.url === anchor.href)) continue;
    links.push({ url: anchor.href, title: (anchor.innerText || anchor.textContent || anchor.title).replace(/\s+/g, ' ').trim().slice(0, 300) || anchor.href });
    if (links.length === 300) break;
  }
  return {
    url: location.href, title: document.title, links, selection: (selection?.toString() ?? '').trim().slice(0, 100_000),
    imageUrl: picture ? picture.currentSrc || picture.src : null,
    text: clean(document.querySelector('main, article') ?? document.body),
  };
}

const NOTES = {
  remembered: '',
  'only-open': 'The project that is open now.',
  ambiguous: 'Several projects could be meant. Choose one.',
  choose: 'Phygineer is closed. Choose where this goes when it opens.',
  gone: 'The project you used last is not there any more. Choose another one.',
  none: 'No project yet. The clip waits, and Phygineer asks where to put it.',
};
let options = [];

async function showDestinations({ keep = false } = {}) {
  const before = $('target').value;
  const answer = await ask('destinations');
  options = answer.options;
  tabSets = answer.tabSets;
  $('target').replaceChildren(
    ...(options.length ? [option('', 'Choose a project…')] : []),
    ...options.map((item) => option(item.key, item.kind === 'tab' ? `The project open in “${item.name}”` : `${item.name}${item.tabIds.length ? ' (open)' : ''}`)),
    option('later', 'Decide later in Phygineer'),
  );
  const selected = keep && [...$('target').options].some((item) => item.value === before) ? before : answer.selected ?? (options.length ? '' : 'later');
  $('target').value = selected;
  $('targetNote').textContent = keep && selected ? '' : NOTES[answer.reason] + (answer.silent && !options.length ? ' Reload the Phygineer tab to see its projects here.' : '');
  $('where').classList.toggle('ask', !selected);
  refresh();
}

function refresh() {
  for (const part of document.querySelectorAll('[data-for]')) part.hidden = !part.dataset.for.split(' ').includes(kind);
  $('titleRow').hidden = kind === 'download' || (kind === 'tabs' && !tabSets);
  $('url').hidden = kind === 'download' || kind === 'tabs';
  $('url').textContent = (kind === 'link' ? $('link').value : page?.url ?? tab?.url) || '';
  $('textLabel').textContent = kind === 'selection' ? 'Selected text' : 'Text of the page';
  $('imageNote').hidden = kind !== 'selection' || !page?.imageUrl;
  $('imageNote').textContent = 'The first selected picture is saved too, up to 2 MB.';
  $('tabsNote').textContent = tabSets
    ? 'Saves the addresses and titles of the web pages in this window. You can open them again from App Library in Phygineer.'
    : 'Save the tabs of a window to a project and open them again later. For this, Chrome lets the extension see the addresses and titles of your tabs.';
  $('tabsToggle').textContent = tabSets ? 'Turn off tab sets' : 'Turn on tab sets';
  const ready = kind === 'download' ? Boolean($('download').value) : kind === 'tabs' ? tabSets : Boolean(page) && (kind !== 'link' || Boolean($('link').value));
  $('save').disabled = busy || !ready || !$('target').value;
  const place = options.find((item) => item.key === $('target').value);
  $('save').textContent = place?.kind === 'project' ? `Save to ${place.name}` : 'Save';
}

function setKind(next) {
  kind = next;
  kindInputs.find((input) => input.value === kind).checked = true;
  if (kind === 'page' || kind === 'selection') $('text').value = page?.[kind === 'page' ? 'text' : 'selection'] ?? '';
  $('title').value = kind === 'link' ? page?.links.find((link) => link.url === $('link').value)?.title ?? ''
    : kind === 'tabs' ? `Tabs of ${new Date().toLocaleDateString(undefined, { dateStyle: 'medium' })}` : page?.title ?? '';
  say('');
  refresh();
}

async function showDownloads() {
  const items = (await chrome.downloads.search({ orderBy: ['-startTime'], state: 'complete', limit: 50 }))
    .filter((item) => isWeb(item.finalUrl || item.url) && !item.incognito).slice(0, 20);
  $('download').replaceChildren(...items.map((item) => option(item.id, `${item.filename.split(/[\\/]/).pop()} (${new URL(item.finalUrl || item.url).hostname})`)));
  $('downloadPick').hidden = !items.length;
  $('allowDownloads').parentElement.hidden = items.length > 0;
  if (!items.length) say('No finished downloads from a website.');
  refresh();
}

for (const input of kindInputs) input.addEventListener('change', () => setKind(input.value));
$('link').addEventListener('change', () => setKind('link'));
$('download').addEventListener('change', refresh);
$('target').addEventListener('change', async () => {
  $('targetNote').textContent = $('target').value === 'later' ? 'Phygineer asks where to put it.' : '';
  $('where').classList.toggle('ask', !$('target').value);
  say('');
  refresh();
  if ($('target').value !== 'later') await ask('destination.choose', { key: $('target').value }).catch((err) => say(err.message, 'error'));
});
$('allowDownloads').addEventListener('click', async () => {
  try {
    if (await chrome.permissions.request({ permissions: ['downloads'] })) await showDownloads();
    else say('Without that permission, drag files into Files in Phygineer.');
  } catch (err) { say(err.message, 'error'); }
});
$('tabsToggle').addEventListener('click', async () => {
  try {
    const on = !tabSets && await chrome.permissions.request({ permissions: ['tabs'] });
    if (tabSets) await chrome.permissions.remove({ permissions: ['tabs'] }).catch(() => {});
    await ask('tabsets.set', { on });
    tabSets = on;
    refresh();
  } catch (err) { say(err.message, 'error'); }
});

$('save').addEventListener('click', async () => {
  busy = true;
  refresh();
  say(kind === 'download' ? 'Fetching the file…' : 'Saving…');
  const from = page && { url: page.url, title: page.title };
  try {
    const { delivered, name } = await ask('clip.capture', {
      kind,
      destination: $('target').value,
      downloadId: Number($('download').value) || undefined,
      windowId: tab?.windowId,
      draft: {
        url: kind === 'link' ? $('link').value : page?.url,
        title: $('title').value,
        text: kind === 'page' || kind === 'selection' ? $('text').value : '',
        imageUrl: page?.imageUrl,
        ...(kind === 'link' ? { source: from } : {}),
      },
    });
    say(!name ? 'Saved. Phygineer asks where to put it.' : delivered ? `Sent to ${name}.` : `Saved. It goes to ${name} when Phygineer opens.`, 'ok');
    if (!document.body.classList.contains('is-page')) setTimeout(() => window.close(), 1200);
  } catch (err) {
    say(err.message, 'error');
    if (err.code === 'EGONE') await showDestinations().catch(() => {});
  }
  busy = false;
  refresh();
});

async function start() {
  // The popup can also be opened as a page of its own, for a given tab: popup.html?tabId=12
  const tabId = Number(new URLSearchParams(location.search).get('tabId'));
  document.body.classList.toggle('is-page', Boolean(tabId));
  tab = tabId ? await chrome.tabs.get(tabId) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  let problem = '';
  if (isWeb(tab?.url)) {
    try {
      [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
    } catch {
      problem = 'Chrome does not let extensions read this page.';
    }
  } else problem = 'Only web pages can be saved. Files and tabs still work.';
  $('link').replaceChildren(...(page?.links ?? []).map((link) => option(link.url, link.title)));
  for (const input of kindInputs) input.disabled = !page ? ['page', 'selection', 'link'].includes(input.value) : input.value === 'selection' ? !page.selection && !page.imageUrl : input.value === 'link' && !page.links.length;
  setKind(!page ? 'download' : page.selection || page.imageUrl ? 'selection' : 'page');
  await showDestinations();
  if (await chrome.permissions.contains({ permissions: ['downloads'] })) await showDownloads();
  // Projects opened or closed in Phygineer while the popup is up.
  chrome.storage.session.onChanged.addListener(() => { void showDestinations({ keep: true }).catch(() => {}); });
  say(problem, problem ? 'error' : '');
}
start().catch((err) => say(err.message, 'error'));
