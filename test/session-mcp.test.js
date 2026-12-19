import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { createBuiltinSims, parseMcpManifest } from '../src/builtin-sims.js';
import { toToolContent } from '../src/session-mcp.js';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

const manifest = {
  format: 'phygineer-session-mcp@1',
  enabled: true,
  instructions: 'Drive the toy.',
  tools: [
    { name: 'observe', description: 'Read state', method: 'observe', args: ['$'], readOnly: true },
    {
      name: 'act',
      description: 'Do something',
      method: 'act',
      args: ['action'],
      inputSchema: { type: 'object', properties: { action: { type: 'object' } }, required: ['action'] },
    },
    { name: 'screenshot', description: 'Picture', method: 'png', args: [] },
  ],
};

describe('session MCP manifests', () => {
  it('accepts a valid manifest and rejects broken ones', () => {
    const parsed = parseMcpManifest(JSON.stringify(manifest));
    assert.equal(parsed.enabled, true);
    assert.deepEqual(parsed.tools.map((t) => t.name), ['observe', 'act', 'screenshot']);
    assert.deepEqual(parsed.tools[2].inputSchema, { type: 'object', properties: {} });
    assert.equal(parsed.tools[0].readOnly, true);

    const broken = (patch) => () => parseMcpManifest({ ...manifest, ...patch });
    assert.throws(broken({ format: 'other' }), /format/);
    assert.throws(broken({ tools: [] }), /non-empty/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], name: 'Bad Name' }] }), /name/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], name: 'session_status' }] }), /reserved/);
    assert.throws(broken({ tools: [manifest.tools[0], manifest.tools[0]] }), /repeated/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], method: 'a.b' }] }), /method/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], args: [1] }] }), /args/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], inputSchema: { type: 'array' } }] }), /inputSchema/);
    assert.throws(broken({ tools: [{ ...manifest.tools[0], description: '' }] }), /description/);
  });

  it('ships a valid manifest for the face designer', async () => {
    const sims = createBuiltinSims();
    assert.ok(sims.list().includes('face-designer'));
    const face = sims.mcp('face-designer');
    assert.ok(face, 'face-designer/mcp.json should be enabled');
    for (const name of ['describe', 'reset', 'observe', 'act', 'screenshot']) {
      assert.ok(face.tools.some((t) => t.name === name), name);
    }
  });

  it('ships a valid manifest for the humanoid simulator that matches its page', async () => {
    const sims = createBuiltinSims();
    assert.ok(sims.list().includes('humanoid-simulator'));
    const robot = sims.mcp('humanoid-simulator');
    assert.ok(robot, 'humanoid-simulator/mcp.json should be enabled');
    for (const name of ['describe', 'reset', 'observe', 'act', 'screenshot', 'dance', 'record', 'record_routine', 'save_sequence', 'play_sequence', 'stop_sequence']) {
      assert.ok(robot.tools.some((t) => t.name === name), name);
    }

    // Every tool's method must be on the page's window.sim, which answers {sim_call} messages.
    const html = await readFile(sims.resolve('humanoid-simulator', 'index.html'), 'utf8');
    assert.match(html, /window\.addEventListener\("message"/);
    const api = /(?:\b(?:let|const|var) |,)([\w$]+)=Object\.freeze\(\{(.*?)\}\);window\.sim=\1\b/s.exec(html);
    assert.ok(api, 'window.sim object not found');
    for (const tool of robot.tools) {
      assert.match(api[2], new RegExp(`(^|,)${tool.method}:`), `window.sim.${tool.method} (tool ${tool.name})`);
    }

    // Clips are recorded in the browser and downloaded by hand from the page; nothing is sent anywhere.
    for (const id of ['tool-record', 'clip-panel', 'clip-download', 'loop-stop']) assert.match(html, new RegExp(`id="${id}"`), id);
    const appScript = /<script data-app>([\s\S]*?)<\/script>/.exec(html)[1];
    assert.doesNotMatch(appScript, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket\(/);

    // The page checks its own app script against this build stamp; keep them in step.
    const stamp = JSON.parse(/window\.__SIM_INTEGRITY=(\{.*?\});/.exec(html)[1]);
    const app = /<script data-app>([\s\S]*?)<\/script>/.exec(html)[1];
    let hash = 2166136261;
    for (let i = 0; i < app.length; i++) hash = Math.imul(hash ^ app.charCodeAt(i), 16777619) >>> 0;
    assert.equal(app.length, stamp.chars);
    assert.equal(hash.toString(16).padStart(8, '0'), stamp.fnv1a);
  });
});

describe('session MCP results', () => {
  it('turns image data URLs into image content', () => {
    assert.deepEqual(toToolContent(PNG), [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }]);
    assert.deepEqual(toToolContent('plain'), [{ type: 'text', text: 'plain' }]);

    const [textPart, image] = toToolContent({ ok: true, observation: { image: PNG, params: { age: 30 } } });
    assert.deepEqual(JSON.parse(textPart.text), { ok: true, observation: { image: '[image 1 attached]', params: { age: 30 } } });
    assert.equal(image.type, 'image');
    assert.equal(JSON.parse(toToolContent(undefined)[0].text), null);
  });
});
