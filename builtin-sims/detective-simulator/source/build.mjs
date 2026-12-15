// Build ../index.html: one self-contained page with the engine, the UI and the styles inlined.
// Run from this folder: node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(here, f), 'utf8');
const engine = read('engine.js').replace(/^export (const|function|let) /gm, '$1 ');
if (/^\s*(import|export)\b/m.test(engine)) throw new Error('engine.js must have no imports and only plain exports');
const js = `(() => {\n'use strict';\n${engine}\n${read('ui.js')}\n})();`;
const html = read('template.html').replace('/*CSS*/', () => read('style.css')).replace('/*JS*/', () => js.replace(/<\/script/gi, '<\\/script'));
writeFileSync(join(here, '..', 'index.html'), html);
console.log(`built index.html (${(html.length / 1024).toFixed(0)} KB)`);
