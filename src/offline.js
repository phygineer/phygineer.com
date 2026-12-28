import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const kit = new Set(['/kit/phy.js', '/kit/phy.css', '/kit/studio.css', '/kit/app.css', '/kit/appearance.js', '/kit/studio-ui.css', '/kit/studio-ui.js', '/kit/game-help.js', '/kit/titlebar.js', '/kit/studio-library.js', '/kit/file-meta.js', '/kit/file-info.js', '/kit/project.js', '/kit/watermark.js', '/kit/layers.js', '/kit/sound.js', '/kit/speech.js', '/kit/three.js']);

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
    return script(name);
  }

  const html = String(await read('index.html'));
  const refs = /(<(?:script|link)\b[^>]*?\b(?:src|href)=["'])([\w./-]+\.(?:js|css))(["'])/gi;
  const names = new Set(Array.from(html.matchAll(refs), match => match[2]));
  const urls = new Map(await Promise.all([...names].map(async name => [name, await asset(name)])));
  const page = html.replace(refs, (_, start, name, end) => start + urls.get(name) + end);

  // Files under assets/ (meshes, workers, WebAssembly) are fetched at runtime,
  // so serve them from data URLs through a fetch shim.
  const files = await listAssets(path.join(path.dirname(sims.resolve(slug, 'index.html')), 'assets'));
  if (!files.length) return page;
  const local = {};
  for (const file of files) local[file] = data(mimeType(file), await read(file));
  const bootstrap = `<base href="/experiments/${slug}/sim/"><script>
    (() => {
      const files = new Map(Object.entries(${JSON.stringify(local)}).map(([key, url]) => [new URL(key, document.baseURI).href, url]));
      const network = window.fetch.bind(window);
      window.fetch = (input, init) => network(files.get(new URL(input.url || input, document.baseURI).href) || input, init);
    })();
  </script>`;
  return page.replace(/<head>/i, () => '<head>' + bootstrap);
}

const MIME = { '.json': 'application/json', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg' };
const mimeType = (file) => MIME[path.extname(file)] || 'application/octet-stream';

async function listAssets(dir, prefix = 'assets/') {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) out.push(...await listAssets(path.join(dir, entry.name), prefix + entry.name + '/'));
    else out.push(prefix + entry.name);
  }
  return out.sort();
}
