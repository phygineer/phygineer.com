// Optional: paint high-quality character portraits for a case with a local ComfyUI, and embed them in the case file.
// Without this, the page draws its own simple portraits from each person's look.
//
//   node scripts/draw-cards.mjs case.json --comfy http://127.0.0.1:8188 --ckpt sd_xl_base_1.0.safetensors [--out case-art.json]
//
// Uses ComfyUI's own HTTP API (/prompt, /history, /view) on the machine you name. Nothing else is contacted.
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const file = args.find((a) => a.endsWith('.json'));
if (!file) throw new Error('usage: node scripts/draw-cards.mjs case.json --comfy URL --ckpt MODEL [--out file]');
const comfy = opt('comfy', 'http://127.0.0.1:8188').replace(/\/$/, '');
const ckpt = opt('ckpt', 'sd_xl_base_1.0.safetensors');
const out = opt('out', file.replace(/\.json$/, '-art.json'));
const c = JSON.parse(readFileSync(file, 'utf8'));
if (c.format !== 'phygineer-detective-case@1') throw new Error('not a Detective Simulator case file');

const HAIR = ['black', 'dark brown', 'chestnut', 'blond', 'auburn', 'grey'];
const COAT = ['navy', 'burgundy', 'bottle green', 'plum', 'mustard', 'charcoal', 'mulberry', 'olive'];
const EXTRA = ['', 'round spectacles', 'a neat moustache', 'a felt hat', 'a red scarf'];
const style = 'illustrated character card portrait, painterly, warm lamplight, 1930s mystery, head and shoulders, plain backdrop, no text';

function workflow(prompt, seed) {
  return {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
    2: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
    3: { class_type: 'CLIPTextEncode', inputs: { text: 'text, watermark, signature, deformed, extra fingers, photo of a real person', clip: ['1', 1] } },
    4: { class_type: 'EmptyLatentImage', inputs: { width: 768, height: 896, batch_size: 1 } },
    5: { class_type: 'KSampler', inputs: { seed, steps: 28, cfg: 6.5, sampler_name: 'dpmpp_2m', scheduler: 'karras', denoise: 1, model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0] } },
    6: { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    7: { class_type: 'SaveImage', inputs: { filename_prefix: 'detective', images: ['6', 0] } },
  };
}
async function draw(prompt, seed) {
  const res = await fetch(`${comfy}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow(prompt, seed) }) });
  if (!res.ok) throw new Error(`ComfyUI /prompt: ${res.status}`);
  const { prompt_id: id } = await res.json();
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const h = await (await fetch(`${comfy}/history/${id}`)).json();
    const img = h[id]?.outputs?.['7']?.images?.[0];
    if (img) {
      const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder || '', type: img.type || 'output' });
      const bytes = Buffer.from(await (await fetch(`${comfy}/view?${q}`)).arrayBuffer());
      return `data:image/png;base64,${bytes.toString('base64')}`;
    }
  }
  throw new Error('ComfyUI took too long');
}
c.art = c.art || {};
const everyone = [...c.people, ...c.staff, { id: 'victim', ...c.victim, role: c.victim.role }];
for (const [i, p] of everyone.entries()) {
  const l = p.look || {};
  const prompt = `${style}, a ${p.trait || 'thoughtful'} ${p.role}, ${HAIR[l.hairColor % 6 || 0]} hair, wearing a ${COAT[l.coat % 8 || 0]} coat${EXTRA[l.extra % 5 || 0] ? `, ${EXTRA[l.extra % 5]}` : ''}`;
  process.stdout.write(`drawing ${p.name}… `);
  c.art[p.id] = await draw(prompt, 1000 + i);
  console.log('done');
}
writeFileSync(out, JSON.stringify(c));
console.log(`wrote ${out}; import it on the Investigation table or in the Case Studio`);
