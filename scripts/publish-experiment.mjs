/**
 * Publish experiment zips to the live site through its MCP endpoint (import_experiment_zip).
 * Reads MCP_API_KEY (and optional SITE_URL) from .env; the key is never printed.
 *
 *   node scripts/publish-experiment.mjs sample-experiments/dist/ludo.zip [more.zip ...]
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const key = process.env.MCP_API_KEY;
const site = (process.env.SITE_URL || 'https://phygineer.com').replace(/\/$/, '');
const zips = process.argv.slice(2);

if (!key) {
  console.error('MCP_API_KEY is not set in .env');
  process.exit(1);
}
if (!zips.length || zips.some((z) => !z.endsWith('.zip'))) {
  console.error('Usage: node scripts/publish-experiment.mjs <file.zip> [more.zip ...]');
  process.exit(1);
}

async function callTool(name, args) {
  const res = await fetch(`${site}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.slice(0, 300)}`);
  // Streamable HTTP may answer as an SSE stream: take the last data line.
  const data = raw.split('\n').filter((l) => l.startsWith('data:')).pop();
  const message = JSON.parse(data ? data.slice(5) : raw);
  if (message.error) throw new Error(message.error.message);
  const text = message.result?.content?.find((c) => c.type === 'text')?.text ?? '';
  if (message.result?.isError) throw new Error(text);
  return JSON.parse(text);
}

let failed = 0;
for (const zip of zips) {
  try {
    const zipBase64 = (await readFile(zip)).toString('base64');
    const out = await callTool('import_experiment_zip', { zip_base64: zipBase64 });
    const e = out.experiment ?? out;
    console.log(
      `${path.basename(zip)}: ${e.name} "${e.title}" → ${e.category_slug} · id ${e.id} · ` +
        `${e.visible ? 'visible' : 'hidden'} · ${site}/experiments/${e.slug}`,
    );
  } catch (err) {
    failed++;
    console.error(`${path.basename(zip)}: FAILED: ${err.message}`);
  }
}
process.exit(failed ? 1 : 0);
