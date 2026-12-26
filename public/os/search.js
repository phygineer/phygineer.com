/*
 * One search box for apps, files, settings and actions.
 * scoreItem() and rankItems() are pure; createSearch() draws the dialog.
 */
import { createIconNode } from './catalog.js';

const fold = (value) => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** How well one item answers the query: 0 is not at all. Every word must be found somewhere. */
export function scoreItem(item, query) {
  const q = fold(query);
  if (!q) return 1;
  const title = fold(item.title);
  const words = title.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const base = item.found ? 12 : 0; // Already matched by its source, such as words inside a note.
  if (title === q) return 100;
  if (title.startsWith(q)) return 85;
  if (words.some((word) => word.startsWith(q))) return 70;
  if (q.length > 1 && words.map((word) => word[0]).join('').startsWith(q)) return 55;
  if (title.includes(q)) return 45;
  const rest = `${title} ${fold(item.subtitle)} ${fold(item.keywords)}`;
  const terms = q.split(/\s+/);
  if (!terms.every((term) => rest.includes(term))) return base;
  return terms.every((term) => title.includes(term)) ? 40 : 25;
}

/**
 * Group and order items. Groups are ordered by their best match, and inside a group by score, then
 * by the order given. Returns [{ name, items }].
 */
export function rankItems(items, query, { perGroup = 6 } = {}) {
  const groups = new Map();
  items.forEach((item, order) => {
    const score = scoreItem(item, query) + (fold(query) ? item.boost || 0 : 0);
    if (scoreItem(item, query) <= 0) return;
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group).push({ item, score, order });
  });
  return [...groups]
    .map(([name, list]) => {
      list.sort((a, b) => b.score - a.score || a.order - b.order);
      return { name, best: list[0].score, items: list.slice(0, perGroup).map((entry) => entry.item) };
    })
    .sort((a, b) => b.best - a.best)
    .map(({ name, items: list }) => ({ name, items: list }));
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function keyCaps(keys) {
  const wrap = el('span', 'os-keys');
  for (const key of keys) wrap.append(el('kbd', '', key));
  return wrap;
}

/**
 * getItems(query) returns what is known at once; findFiles(query) resolves to more items.
 * An item is { id, group, title, subtitle, keywords, icon, keys, run }.
 * File hits from the local index may put a content snippet on subtitle; ranking is unchanged.
 */
export function createSearch({
  getItems,
  findFiles = null,
  host = document.body,
  scopes = [
    { id: 'project', label: 'This project' },
    { id: 'global', label: 'All files' },
  ],
  typeFilters = [
    { id: 'markdown', label: 'Markdown' },
    { id: 'text', label: 'Text' },
    { id: 'pdf', label: 'PDF' },
    { id: 'code', label: 'Code' },
    { id: 'csv', label: 'CSV' },
  ],
} = {}) {
  let overlay = null;
  let returnTo = null;
  let close = () => {};

  function open() {
    if (overlay) return close();
    returnTo = document.activeElement;
    overlay = el('div', 'os-search-overlay');
    const dialog = el('div', 'os-search');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Search everything');
    const input = el('input', 'os-search-box');
    input.type = 'search';
    input.placeholder = 'Search apps, files, settings and actions';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-label', 'Search everything');
    input.setAttribute('aria-controls', 'os-search-results');
    input.setAttribute('aria-expanded', 'true');
    // An app that finishes loading behind this dialog may take the focus, and then what is typed goes into its document.
    const keepFocus = () => setTimeout(() => {
      if (overlay && document.activeElement?.tagName === 'IFRAME') input.focus();
    });
    window.addEventListener('blur', keepFocus);
    input.setAttribute('aria-autocomplete', 'list');
    input.autocomplete = 'off';
    input.spellcheck = false;
    const filters = el('div', 'os-search-filters');
    let scope = 'project';
    const types = new Set();
    function paintFilters() {
      filters.replaceChildren();
      for (const item of scopes) {
        const chip = el('button', 'os-search-chip', item.label);
        chip.type = 'button';
        chip.classList.toggle('is-on', scope === item.id);
        chip.addEventListener('click', () => {
          scope = item.id;
          paintFilters();
          input.dispatchEvent(new Event('input'));
        });
        filters.append(chip);
      }
      for (const item of typeFilters) {
        const chip = el('button', 'os-search-chip', item.label);
        chip.type = 'button';
        chip.classList.toggle('is-on', types.has(item.id));
        chip.addEventListener('click', () => {
          if (types.has(item.id)) types.delete(item.id);
          else types.add(item.id);
          paintFilters();
          input.dispatchEvent(new Event('input'));
        });
        filters.append(chip);
      }
    }
    paintFilters();
    const list = el('div', 'os-search-results');
    list.id = 'os-search-results';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Results');
    const status = el('div', 'os-sr-only');
    status.setAttribute('role', 'status');
    dialog.append(input, filters, list, status);
    overlay.append(dialog);
    host.append(overlay);

    let rows = [];
    let active = 0;
    let files = [];
    let run = 0;
    let timer = null;

    function select(index, scroll = true) {
      active = rows.length ? (index + rows.length) % rows.length : 0;
      rows.forEach(({ node }, i) => node.setAttribute('aria-selected', String(i === active)));
      const row = rows[active];
      if (row) input.setAttribute('aria-activedescendant', row.node.id);
      else input.removeAttribute('aria-activedescendant');
      if (scroll) row?.node.scrollIntoView({ block: 'nearest' });
    }

    function choose(item) {
      close({ refocus: false });
      item.run();
    }

    function draw() {
      const query = input.value;
      const keep = rows[active]?.item.id;
      const groups = rankItems([...getItems(query), ...files], query);
      rows = [];
      list.replaceChildren();
      for (const group of groups) {
        const box = el('div', 'os-search-group');
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', group.name);
        const name = el('div', 'os-search-group-name', group.name);
        name.setAttribute('aria-hidden', 'true');
        box.append(name);
        for (const item of group.items) {
          const row = el('div', 'os-search-row');
          row.id = `os-search-row-${rows.length}`;
          row.setAttribute('role', 'option');
          const words = el('span', 'os-search-words');
          words.append(el('span', 'os-search-title', item.title));
          if (item.subtitle) words.append(el('span', 'os-search-sub', item.subtitle));
          row.append(createIconNode(item.icon || 'sparkles', 'os-search-icon'), words);
          if (item.keys) row.append(keyCaps(item.keys));
          const index = rows.length;
          row.addEventListener('pointermove', () => active !== index && select(index, false));
          row.addEventListener('click', () => choose(item));
          rows.push({ item, node: row });
          box.append(row);
        }
        list.append(box);
      }
      if (!rows.length) list.append(el('p', 'os-search-empty', `Nothing found for “${query.trim()}”.`));
      status.textContent = rows.length ? `${rows.length} results` : 'Nothing found';
      // Files arrive a moment later: stay on the row the person had moved to.
      const kept = moved ? rows.findIndex(({ item }) => item.id === keep) : 0;
      select(Math.max(0, kept));
    }

    let moved = false;
    input.addEventListener('input', () => {
      moved = false;
      files = [];
      draw();
      clearTimeout(timer);
      const query = input.value.trim();
      const mine = ++run;
      if (!findFiles || query.length < 2) return;
      timer = setTimeout(async () => {
        const found = await findFiles(query, {
          scope,
          types: types.size ? [...types] : undefined,
        }).catch(() => []);
        if (mine !== run || !overlay || !found.length) return;
        files = found;
        draw();
      }, 140);
    });

    const onKeyDown = (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') close();
      else if (event.key === 'ArrowDown') { moved = true; select(active + 1); }
      else if (event.key === 'ArrowUp') { moved = true; select(active - 1); }
      else if (event.key === 'Enter') { if (rows[active]) choose(rows[active].item); }
      else if (event.key === 'Tab') { /* The box is the only stop; rows follow the arrows. */ }
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    dialog.addEventListener('keydown', onKeyDown);
    list.addEventListener('pointerdown', (event) => event.preventDefault()); // Keep typing after a click.
    overlay.addEventListener('pointerdown', (event) => { if (event.target === overlay) close(); });

    close = ({ refocus = true } = {}) => {
      if (!overlay) return;
      run += 1;
      clearTimeout(timer);
      window.removeEventListener('blur', keepFocus);
      overlay.remove();
      overlay = null;
      if (refocus) returnTo?.focus?.();
    };
    draw();
    input.focus();
  }

  return { open, close: (options) => close(options), isOpen: () => Boolean(overlay) };
}
