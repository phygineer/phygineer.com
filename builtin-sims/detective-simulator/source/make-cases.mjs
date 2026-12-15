// Writes the sample case library to ../cases/ (one checked case per setting). Run: node make-cases.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { generateCase, checkCase, SETTING_IDS } from './engine.js';
const out = new URL('../cases/', import.meta.url);
mkdirSync(out, { recursive: true });
const picks = [[2402, 'house'], [5150, 'museum'], [7788, 'theatre']];
const cases = [];
for (const [seed, setting] of picks) {
  if (!SETTING_IDS.includes(setting)) throw new Error(setting);
  const c = generateCase(seed, { setting });
  const rep = checkCase(c);
  if (!rep.ok) throw new Error(`${c.code}: ${rep.problems.join('; ')}`);
  const file = `${c.code.toLowerCase()}.json`;
  writeFileSync(new URL(file, out), JSON.stringify(c) + '\n');
  cases.push({ file, code: c.code, title: c.title, setting: c.setting.name, levels: Object.keys(c.levels).map(Number) });
}
writeFileSync(new URL('index.json', out), JSON.stringify({ format: 'phygineer-detective-library@1', cases }, null, 2) + '\n');
console.log(cases.map((c) => `${c.code} ${c.title}`).join('\n'));
