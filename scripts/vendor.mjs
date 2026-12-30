// Copies third-party browser libraries into the apps that use them.
// Run after changing a library version: `npm run vendor`. The output is committed,
// so the site itself has no build step and works offline.
import { build } from 'esbuild';
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const sims = path.join(root, 'builtin-sims');
const mod = (p) => path.join(root, 'node_modules', p);

async function bundle(app, out, contents, globalName, { format = 'iife' } = {}) {
  const dir = path.join(sims, app, path.dirname(out));
  await mkdir(dir, { recursive: true });
  await build({
    stdin: { contents, resolveDir: root, loader: 'js' },
    bundle: true,
    minify: true,
    format,
    globalName,
    target: 'es2022',
    legalComments: 'none',
    outfile: path.join(sims, app, out),
    logLevel: 'warning',
  });
}

async function copy(app, out, from) {
  await mkdir(path.dirname(path.join(sims, app, out)), { recursive: true });
  await copyFile(mod(from), path.join(sims, app, out));
  await chmod(path.join(sims, app, out), 0o644); // Some packages ship read-only files.
}

// PDF Studio: pdf.js renders pages, pdf-lib writes files, fflate zips splits.
await bundle('pdf-studio', 'vendor/pdfjs.js', `export * from 'pdfjs-dist/build/pdf.min.mjs';`, 'pdfjsLib');
// Sandboxed pages can only start classic workers from blob URLs, so bundle the worker as one.
await bundle('pdf-studio', 'assets/pdf.worker.js', `export * from 'pdfjs-dist/build/pdf.worker.min.mjs';`, 'pdfjsWorker');
await copy('pdf-studio', 'vendor/pdf-lib.js', 'pdf-lib/dist/pdf-lib.min.js');
await bundle('pdf-studio', 'vendor/fflate.js', `export { zipSync } from 'fflate';`, 'fflate');

// Image Studio: fflate zips batch exports.
await bundle('image-studio', 'vendor/fflate.js', `export { zipSync } from 'fflate';`, 'fflate');

// Image Studio: MediaPipe finds the person in a photo (Apache 2.0, model included). Loaded only when used.
for (const file of ['selfie_segmentation.js', 'selfie_segmentation.tflite', 'selfie_segmentation.binarypb', 'selfie_segmentation_solution_simd_wasm_bin.js', 'selfie_segmentation_solution_simd_wasm_bin.wasm']) {
  await copy('image-studio', `assets/${file}`, `@mediapipe/selfie_segmentation/${file}`);
}

// Speech recognition for Audio Studio and Video Studio (Transformers.js, Apache 2.0; ONNX Runtime Web, MIT).
// The desktop fetches it only when someone writes out words; public/os/speech.js lists the models.
await build({
  entryPoints: [path.join(root, 'scripts/speech-worker.js')],
  bundle: true, minify: true, format: 'iife', target: 'es2022', legalComments: 'none', logLevel: 'warning',
  outfile: path.join(root, 'public/os/speech/worker.js'),
  define: { 'import.meta.url': '"https://localhost/worker.js"' },
  alias: { '@huggingface/transformers/web': mod('@huggingface/transformers/dist/transformers.web.js'), 'onnxruntime-web/webgpu': mod('onnxruntime-web/dist/ort.wasm.bundle.min.mjs') },
});
await copy('../public/os', 'speech/ort.wasm', 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm');

// The on-device language model for the Agent (same libraries, on WebGPU). Loaded only when someone
// downloads the model. When onnxruntime-web changes, update ENGINE in public/os/providers/local-model.js.
await build({
  entryPoints: [path.join(root, 'scripts/local-model-worker.js')],
  bundle: true, minify: true, format: 'iife', target: 'es2022', legalComments: 'none', logLevel: 'warning',
  outfile: path.join(root, 'public/os/providers/local-worker.js'),
  define: { 'import.meta.url': '"https://localhost/worker.js"' },
  alias: { '@huggingface/transformers/web': mod('@huggingface/transformers/dist/transformers.web.js'), 'onnxruntime-web/webgpu': mod('onnxruntime-web/dist/ort.webgpu.bundle.min.mjs') },
});
await copy('../public/os', 'providers/ort-webgpu.wasm', 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm');

// QR Studio: generators plus the ZXing reader (WebAssembly).
await bundle('qr-studio', 'vendor/codes.js', `
  import qrcode from 'qrcode-generator';
  import JsBarcode from 'jsbarcode';
  import { readBarcodes, prepareZXingModule } from 'zxing-wasm/reader';
  export { qrcode, JsBarcode, readBarcodes, prepareZXingModule };
`, 'Codes');
await copy('qr-studio', 'assets/zxing_reader.wasm', 'zxing-wasm/dist/reader/zxing_reader.wasm');

// Code Studio: CodeMirror languages for HTML, CSS, JavaScript, JSON and Markdown.
await bundle('code-studio', 'vendor/editor.js', `
  export { EditorView, basicSetup } from 'codemirror';
  export { EditorState } from '@codemirror/state';
  export { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
  export { tags } from '@lezer/highlight';
  export { keymap } from '@codemirror/view';
  export { indentWithTab } from '@codemirror/commands';
  export { html } from '@codemirror/lang-html';
  export { css } from '@codemirror/lang-css';
  export { javascript } from '@codemirror/lang-javascript';
  export { markdown } from '@codemirror/lang-markdown';
`, 'CodeStudioEditor');
await bundle('code-studio', 'vendor/fflate.js', `export { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';`, 'fflate');
await bundle('code-studio', 'vendor/runtime.js', `
  export * from './public/os/code-preview.js';
  export * from './public/os/code-package.js';
  export { STARTER_FILES } from './builtin-sims/code-studio/template.js';
`, 'CodeStudioRuntime');
await bundle('archive-manager', 'vendor/fflate.js', `export { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';`, 'fflate');
await bundle('archive-manager', 'vendor/runtime.js', `export * from './public/os/archive-zip.js';`, 'ArchiveRuntime');
await bundle('project-board', 'vendor/runtime.js', `export * from './public/os/project-board.js';`, 'BoardRuntime');

// Notes: CodeMirror editor, Markdown preview with sanitizing.
await bundle('notes', 'vendor/editor.js', `
  export { EditorView, basicSetup } from 'codemirror';
  export { EditorState, Compartment, StateField, Facet, Transaction, Annotation } from '@codemirror/state';
  export { keymap, ViewPlugin, Decoration, WidgetType, placeholder } from '@codemirror/view';
  export { autocompletion, startCompletion } from '@codemirror/autocomplete';
  export { openSearchPanel } from '@codemirror/search';
  export { indentWithTab } from '@codemirror/commands';
  export { markdown, markdownLanguage } from '@codemirror/lang-markdown';
  export { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
  export { tags } from '@lezer/highlight';
  export { marked } from 'marked';
  export { default as DOMPurify } from 'dompurify';
  export { default as MiniSearch } from 'minisearch';
`, 'Editor');
// Docs: Markdown with sanitizing.
await bundle('docs', 'vendor/markdown.js', `
  export { marked } from 'marked';
  export { default as DOMPurify } from 'dompurify';
`, 'Markdown');
// Notes: loaded only when a note has maths or a diagram, or the map is opened (all MIT).
await bundle('notes', 'assets/katex.js', `export { default } from 'katex';`, 'Katex');
await bundle('notes', 'assets/mermaid.js', `export { default } from 'mermaid';`, 'Mermaid');
await bundle('notes', 'assets/force-graph.js', `export { default } from 'force-graph';`, 'ForceGraph');
{
  // KaTeX's stylesheet with its fonts inside it, as sandboxed pages load it from a blob.
  const css = await readFile(mod('katex/dist/katex.min.css'), 'utf8');
  const fonts = new Map();
  for (const [, name] of css.matchAll(/url\(fonts\/([\w-]+\.woff2)\)/g)) fonts.set(name, (await readFile(mod(`katex/dist/fonts/${name}`))).toString('base64'));
  const inlined = css.replace(/src:url\(fonts\/([\w-]+\.woff2)\)[^;}]*/g, (_, name) => `src:url(data:font/woff2;base64,${fonts.get(name)}) format("woff2")`);
  await writeFile(path.join(sims, 'notes/assets/katex.css'), inlined);
  await mkdir(path.join(sims, 'math-studio/vendor'), { recursive: true });
  await writeFile(path.join(sims, 'math-studio/vendor/katex.css'), inlined);
}

// Math Studio: KaTeX (MIT) for formulas, Nerdamer (Apache 2.0) for symbolic CAS, and engine/plotter runtime.
await bundle('math-studio', 'vendor/katex.js', `export { default } from 'katex';`, 'Katex');
await bundle('math-studio', 'vendor/nerdamer.js', `import nerdamer from 'nerdamer'; export default nerdamer;`, 'NerdamerLib');
await bundle('math-studio', 'vendor/runtime.js', `
  export * as utils from './builtin-sims/math-studio/engine/utils.js';
  export * as solve from './builtin-sims/math-studio/engine/solve.js';
  export * as geometry from './builtin-sims/math-studio/engine/geometry.js';
  export * as stats from './builtin-sims/math-studio/engine/stats.js';
  export * as calculus from './builtin-sims/math-studio/engine/calculus.js';
  export * as algebra from './builtin-sims/math-studio/engine/algebra.js';
  export * as trig from './builtin-sims/math-studio/engine/trig.js';
  export * as finance from './builtin-sims/math-studio/engine/finance.js';
  export * as plotter from './builtin-sims/math-studio/plotter.js';
`, 'MathRuntime');

// Charts: Chart.js (MIT) for interactive charts and config/data runtime.
await bundle('charts', 'vendor/chartjs.js', `
  export {
    Chart, CategoryScale, LinearScale, LogarithmicScale, RadialLinearScale,
    PointElement, LineElement, BarElement, ArcElement,
    BarController, LineController, PieController, DoughnutController,
    RadarController, PolarAreaController, ScatterController, BubbleController,
    Title, Tooltip, Legend, Filler, Decimation
  } from 'chart.js';
`, 'ChartJS');
await bundle('charts', 'vendor/runtime.js', `export * from './builtin-sims/charts/config.js';`, 'ChartsRuntime');

// Money: offline personal-finance ledger runtime.
await bundle('money', 'vendor/runtime.js', `export * from './builtin-sims/money/ledger.js';`, 'MoneyRuntime');

// Audio, Video Studio and Music Composer: Mediabunny reads, cuts and encodes media with WebCodecs.
// The MP3 encoder registers itself with this same copy of Mediabunny.
for (const app of ['audio-studio', 'video-studio', 'music-composer']) {
  await bundle(app, 'vendor/mediabunny.js', `
    export * from 'mediabunny';
    export { registerMp3Encoder } from '@mediabunny/mp3-encoder';
  `, 'Mediabunny');
}
// Music Composer: Tone.js for playback/offline mix, @tonejs/midi + midi-file for MIDI import/export.
await bundle('music-composer', 'vendor/tone.js', `export * from 'tone';`, 'Tone');
await bundle('music-composer', 'vendor/midi.js', `
  export { Midi } from '@tonejs/midi';
  export { parseMidi, writeMidi } from 'midi-file';
`, 'MidiLib');
// Video Studio: QR codes for link cards.
await bundle('video-studio', 'vendor/qr.js', `export { default as make } from 'qrcode-generator';`, 'QR');
// Face Designer and Humanoid Simulator share one copy of three.js (MIT).
await bundle('../public', 'kit/three.js', `
  export * from 'three';
  export { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
  export { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
  export { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
  export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
  export { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
  export * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
  export { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
`, 'THREE');
// Humanoid Simulator and 3D Simulator: Rapier physics (Apache 2.0), loaded when a scene needs it.
await bundle('humanoid-simulator', 'assets/rapier.js', `export { default } from '@dimforge/rapier3d-compat';`, 'Rapier');
await bundle('3d-simulator', 'assets/rapier.js', `export { default } from '@dimforge/rapier3d-compat';`, 'Rapier');
console.log('Vendored libraries into builtin-sims/*/vendor and assets.');
