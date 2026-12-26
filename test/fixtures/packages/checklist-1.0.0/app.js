// Version 1 reads checklists: lines of "[ ] open" and "[x] finished".
const $ = (id) => document.getElementById(id);
const parse = (bytes) => new TextDecoder().decode(bytes).split('\n').map((line) => /^\[( |x)\] (.+)$/i.exec(line)).filter(Boolean)
  .map(([, mark, text]) => ({ done: mark !== ' ', text }));

function show(name, items) {
  $('name').textContent = name;
  $('status').textContent = `${items.filter((item) => !item.done).length} left of ${items.length}`;
  $('items').replaceChildren(...items.map((item) => {
    const row = document.createElement('li');
    row.className = item.done ? 'done' : '';
    row.textContent = item.text;
    return row;
  }));
}

Phy.documents.onOpen(async (document) => {
  const { bytes } = await Phy.documents.read(document.handle);
  show(document.name, parse(bytes));
  Phy.store.set('recent', document.name);
});

Phy.commands.register('count', async (_params, { document }) => {
  const { bytes } = await Phy.documents.read(document.handle);
  const items = parse(bytes);
  const open = items.filter((item) => !item.done).length;
  return { open, finished: items.length - open };
});

Phy.store.get('recent').then((name) => { if (name) $('recent').textContent = `Last opened: ${name}`; });
