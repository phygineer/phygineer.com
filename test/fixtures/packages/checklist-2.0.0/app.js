// Version 2 also ticks items, tidies a file, and remembers several recent files.
const $ = (id) => document.getElementById(id);
const parse = (bytes) => new TextDecoder().decode(bytes).split('\n').map((line) => /^\[( |x)\] (.+)$/i.exec(line)).filter(Boolean)
  .map(([, mark, text]) => ({ done: mark !== ' ', text }));
const write = (items) => items.map((item) => `[${item.done ? 'x' : ' '}] ${item.text}\n`).join('');
let current = null;

function show(name, items) {
  $('name').textContent = name;
  $('status').textContent = `${items.filter((item) => !item.done).length} left of ${items.length}`;
  $('items').replaceChildren(...items.map((item) => {
    const row = document.createElement('li');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: item.done, disabled: current.mode !== 'readwrite' });
    const label = document.createElement('label');
    label.append(box, ` ${item.text}`);
    row.className = item.done ? 'done' : '';
    row.append(label);
    box.addEventListener('change', async () => {
      item.done = box.checked;
      try {
        await Phy.documents.save(current.handle, write(items));
        show(name, items);
      } catch (error) {
        item.done = !item.done;
        show(name, items);
        $('status').textContent = error.code === 'conflict' ? 'This file changed elsewhere. Open it again.' : error.message;
      }
    });
    return row;
  }));
}

// The saved data of version 1 held one name under "recent". This is the app's own migration; the
// desktop kept a copy from before the update, which returns if someone rolls back.
async function recents() {
  const list = await Phy.store.get('recents');
  if (list) return JSON.parse(list);
  const one = await Phy.store.get('recent');
  const names = one ? [one] : [];
  Phy.store.set('recents', JSON.stringify(names));
  Phy.store.set('recent', '');
  return names;
}
const showRecents = (names) => { $('recent').textContent = names.length ? `Recent: ${names.join(', ')}` : ''; };

Phy.documents.onOpen(async (document) => {
  const { bytes } = await Phy.documents.read(document.handle);
  current = document;
  show(document.name, parse(bytes));
  const names = [document.name, ...(await recents()).filter((name) => name !== document.name)].slice(0, 5);
  Phy.store.set('recents', JSON.stringify(names));
  showRecents(names);
});

Phy.commands.register('count', async (_params, { document }) => {
  const { bytes } = await Phy.documents.read(document.handle);
  const items = parse(bytes);
  const open = items.filter((item) => !item.done).length;
  return { open, finished: items.length - open };
});

// A write command writes nothing. It returns the change, and the person decides.
Phy.commands.register('tidy', async ({ path }, { document }) => {
  const { bytes } = await Phy.documents.read(document.handle);
  const items = parse(bytes);
  const sorted = [...items.filter((item) => !item.done), ...items.filter((item) => item.done)];
  if (write(sorted) === write(items)) return { changes: [], summary: 'Finished items are already at the end.' };
  const done = items.filter((item) => item.done).length;
  return { changes: [{ path, content: write(sorted) }], summary: `Moves ${done} finished ${done === 1 ? 'item' : 'items'} to the end.` };
});

recents().then(showRecents);
