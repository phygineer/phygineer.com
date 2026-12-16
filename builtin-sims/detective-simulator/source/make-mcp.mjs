// Writes ../mcp.json (the session MCP tools). Run: node make-mcp.mjs
import { writeFileSync } from 'node:fs';
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const time = (d) => str(`${d} A time as HH:MM, e.g. "21:00".`);
const step = { type: 'object', properties: { who: str('Person id or name.'), where: str('Room id or name.'), when: time('When.'), did: str('took, used or hid.', { enum: ['took', 'used', 'hid'] }), what: str('Item id, e.g. "crowbar".') }, required: ['who', 'did'] };
const tool = (name, title, description, properties = null, readOnly = false, required) => ({
  name, title, description, method: name, args: properties ? ['$'] : [], readOnly,
  inputSchema: { type: 'object', properties: properties || {}, ...(required ? { required } : {}) },
});
const tools = [
  tool('describe', 'How the game works', 'The rules, every tool, the scoring and the levels, plus the case on the table. Call this first.', null, true),
  tool('reset', 'Start a case', 'Start a fresh investigation. With no arguments it uses the case and level the person dealt on the table. Returns the case file.', {
    level: { type: 'integer', minimum: 1, maximum: 4, description: '1 Rookie, 2 Detective, 3 Inspector, 4 Sherlock.' },
    case: str('Optional: a library case code, or a quick code "D{level}-{seed}" for a generated case.'),
    deal: { type: 'integer', minimum: 0, description: 'Optional deal number.' },
    model: str('Your model name, shown to the watcher and saved in the run file.'),
  }),
  tool('case_file', 'Read the case file', 'Everything you can see now: brief, rooms, items, people with what they said, found cards, your board, events so far and the clock. Free.', null, true),
  tool('search', 'Search a room', 'Search one room for physical clues. Costs 10 minutes.', { room: str('Room id or name.') }, false, ['room']),
  tool('examine', 'Examine a card', 'Look closely at a found card; some cards reveal a detail. Costs 5 minutes.', { clue: str('Card id, e.g. "C07".') }, false, ['clue']),
  tool('records', 'Pull records', 'Pull records for a time range of at most one hour. Costs 10 minutes.', {
    kind: str('door, phone, cctv or register.', { enum: ['door', 'phone', 'cctv', 'register'] }), from: time('Start.'), to: time('End (at most one hour after from).'),
  }, false, ['kind']),
  tool('interrogate', 'Question a person', 'Ask one question. where and seen need a time; about needs a card. People can lie about where they were. Costs 5 minutes.', {
    person: str('Person id or name.'), question: str('where, seen, unusual, relation or about.', { enum: ['where', 'seen', 'unusual', 'relation', 'about'] }), time: time('For where and seen.'), clue: str('For about: a found card id.'),
  }, false, ['person', 'question']),
  tool('confront', 'Confront a suspect', 'Show a suspect a found card that contradicts what they told you. If it really does, their story cracks. Costs 10 minutes.', { person: str('Suspect id or name.'), clue: str('Card id.') }, false, ['person', 'clue']),
  tool('arrange', 'Sort the board', 'Move cards on the table so the watcher can follow your thinking. Free.', {
    moves: { type: 'array', items: { type: 'object', properties: { card: str('A suspect (id or name) or a card id.'), zone: str('For a suspect: prime, question or cleared. For a card: unexplained.'), onto: str('For a card: the suspect it points to.'), motive: str('Optional: pin a motive on the suspect.'), reason: str('Optional.') } } },
  }, false, ['moves']),
  tool('theory', 'Share your theory', 'Say who you think did it and how, as often as you like. The watcher sees it on the table and on the map. Free.', {
    suspect: str('Who you think did it.'), motive: str('Why.'), steps: { type: 'array', items: step }, still_possible: { type: 'array', items: { type: 'string' }, description: 'Everyone you haven\'t ruled out yet.' }, confidence: { type: 'integer', minimum: 0, maximum: 100 }, reason: str('One or two sentences.'),
  }),
  tool('note', 'Pin a note', 'Pin a short note on the table. Free.', { text: str('Up to 280 characters.') }, false, ['text']),
  tool('accuse', 'Accuse', 'Name the culprit and reconstruct what happened. Ends the case and returns the score and the truth.', {
    culprit: str('Suspect id or name.'), motive: str('money, inheritance, revenge, jealousy, blackmail or ambition, or your words.'), method: str('What was used, in a few words.'),
    steps: { type: 'array', items: step, description: 'In order: took the item, used it at the scene, hid it.' }, evidence: { type: 'array', items: { type: 'string' }, description: 'Ids of the found cards that prove it.' }, explanation: str('Your reasoning.'),
  }, false, ['culprit']),
];
const manifest = {
  format: 'phygineer-session-mcp@1',
  enabled: true,
  instructions: 'You are the detective in a live card-table mystery open in someone\'s browser; they watch every move. Call describe, then reset (pass your model name), then case_file. Investigate with search, records, interrogate, examine and confront; each costs minutes of a limited shift. Share your thinking with theory and sort the board with arrange (both free) so the watcher can follow. People may lie and events may change the table. When you are sure, call accuse with the culprit, motive, the steps (took, used, hid) and the card ids that prove it.',
  tools,
};
writeFileSync(new URL('../mcp.json', import.meta.url), JSON.stringify(manifest, null, 2) + '\n');
console.log(`wrote mcp.json with ${tools.length} tools`);
