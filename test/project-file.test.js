import test from 'node:test';
import assert from 'node:assert/strict';
await import('../public/kit/project.js');
const { pack, unpack, packSound, unpackSound } = globalThis.Project;

test('project files give back the state and every original file', async () => {
  const media = [{ id: 'm1', name: 'a.mp4', path: 'x/a.mp4', blob: new Blob(['first'], { type: 'video/mp4' }) }, { id: 'm2', name: 'b.png', blob: new Blob([new Uint8Array([0, 255, 7])], { type: 'image/png' }) }];
  const back = await unpack(pack({ ext: 'videoproject', name: 'Trip – दिन', state: { P: { w: 5 } }, media }), 'videoproject');
  assert.deepEqual([back.name, back.state], ['Trip – दिन', { P: { w: 5 } }]);
  assert.deepEqual(back.media.map((m) => [m.id, m.name, m.type, m.file.type]), [['m1', 'a.mp4', 'video/mp4', 'video/mp4'], ['m2', 'b.png', 'image/png', 'image/png']]);
  assert.equal(await back.media[0].file.text(), 'first');
  assert.deepEqual([...new Uint8Array(await back.media[1].file.arrayBuffer())], [0, 255, 7]);
});

test('project files that are cut short, foreign or from another studio are refused', async () => {
  const good = pack({ ext: 'audioproject', name: 'x', state: {}, media: [{ id: 'a', blob: new Blob(['12345']) }] });
  await assert.rejects(unpack(good.slice(0, good.size - 1)), /damaged/);
  await assert.rejects(unpack(good.slice(0, 30)), /damaged/);
  await assert.rejects(unpack(new Blob(['hello, this is text'])), /damaged/);
  await assert.rejects(unpack(good, 'videoproject'), /another studio/);
});

test('recordings keep their length and shape', async () => {
  for (const top of [1, 1.8]) {
    const channels = [Float32Array.from([0, 0.5, -top]), Float32Array.from([top, -0.25, 0])], { blob, ...how } = packSound(channels);
    assert.equal(how.bits, top > 1 ? 32 : 16);
    unpackSound(await blob.arrayBuffer(), how).forEach((d, c) => d.forEach((v, i) => assert.ok(Math.abs(v - channels[c][i]) < 1e-4)));
  }
});
