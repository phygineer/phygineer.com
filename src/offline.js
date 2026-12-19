import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const kit = new Set(['/kit/phy.js', '/kit/phy.css', '/kit/studio.css', '/kit/app.css', '/kit/tools.css', '/kit/files.css', '/kit/appearance.js']);

// Opaque sandbox frames cannot rely on the parent service worker for subresources.
// Package local dependencies into the document without granting same-origin access.
export async function packageApp(slug, sims, publicDir) {
  const read = (name) => readFile(kit.has(name) ? path.join(publicDir, name) : sims.resolve(slug, name));
  const data = (type, bytes) => 'data:' + type + ';base64,' + Buffer.from(bytes).toString('base64');
  const script = async (name) => data('text/javascript', await read(name));
  async function asset(name) {
    if (name === '/kit/app.css') {
      let css = String(await read(name));
      for (const font of ['inter', 'geist']) {
        const url = '/os/fonts/' + font + '.woff2';
        css = css.replace(url, data('font/woff2', await readFile(path.join(publicDir, url))));
      }
      return data('text/css', css);
    }
    if (name.endsWith('.css')) return data('text/css', await read(name));
    if (name === 'app.js' && slug === 'chroma-construct') {
      const files = ['rules.js', 'codec.js', 'jobs.js'];
      const urls = Object.fromEntries(await Promise.all(files.map(async file => [file, await script(file)])));
      return data('text/javascript', String(await read(name)).replace('new URL(f, document.baseURI).href', () => '(' + JSON.stringify(urls) + ')[f]'));
    }
    return script(name);
  }

  const html = String(await read('index.html'));
  const refs = /(<(?:script|link)\b[^>]*?\b(?:src|href)=["'])([\w./-]+\.(?:js|css))(["'])/gi;
  const names = new Set(Array.from(html.matchAll(refs), match => match[2]));
  const urls = new Map(await Promise.all([...names].map(async name => [name, await asset(name)])));
  const page = html.replace(refs, (_, start, name, end) => start + urls.get(name) + end);

  // These apps fetch local data at runtime, including the face mesh and case files.
  const files = [];
  if (slug === 'face-designer') files.push('assets/head.json', 'assets/head.bin');
  if (slug === 'detective-simulator') {
    const dir = path.dirname(sims.resolve(slug, 'cases/index.json'));
    for (const file of await readdir(dir)) if (file.endsWith('.json')) files.push('cases/' + file);
  }
  if (!files.length) return page;
  const local = {};
  for (const file of files) {
    local[file] = data(file.endsWith('.json') ? 'application/json' : 'application/octet-stream', await read(file));
  }
  const bootstrap = `<base href="/experiments/${slug}/sim/"><script>
    (() => {
      const files = new Map(Object.entries(${JSON.stringify(local)}).map(([key, url]) => [new URL(key, document.baseURI).href, url]));
      const network = window.fetch.bind(window);
      window.fetch = (input, init) => network(files.get(new URL(input.url || input, document.baseURI).href) || input, init);
    })();
  </script>`;
  return page.replace(/<head>/i, () => '<head>' + bootstrap);
}
