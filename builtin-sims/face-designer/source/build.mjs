// Build dist/: index.html (inlined site styles), sim.js (esbuild bundle), assets/.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const live = 'web';
mkdirSync('dist', { recursive: true });
execFileSync('npx', ['esbuild', 'src/main.js', '--bundle', '--format=esm', '--minify', '--target=es2020', '--legal-comments=eof', '--outfile=dist/sim.js'], { stdio: 'inherit' });
let html = readFileSync('web/template.html', 'utf8');
html = html.replace('/*BASE_CSS*/', () => readFileSync(`${live}/base.css`, 'utf8'))
  .replace('/*MOBILE_CSS*/', () => readFileSync(`${live}/mobile.css`, 'utf8'))
  .replace('<script>/*LAB_JS*/</script>\n', '')
  .replace('/*MOBILE_JS*/', () => readFileSync(`${live}/mobile.js`, 'utf8'));
writeFileSync('dist/index.html', html);
console.log('built dist/');
