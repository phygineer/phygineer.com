/*
 * The one on-device model: which files it needs and how to tell they are right.
 * Qwen3.5-2B by the Qwen team (Apache 2.0), converted to ONNX by the ONNX community.
 * The address names one exact version. Large files come in parts, each with its own SHA-256.
 */
export const PART_BYTES = 64 * 1024 * 1024;

export const LOCAL_MODEL = Object.freeze({
  id: 'qwen3.5-2b-q4f16',
  label: 'Qwen3.5 2B',
  license: 'Apache-2.0',
  source: 'huggingface.co',
  base: 'https://huggingface.co/onnx-community/Qwen3.5-2B-ONNX/resolve/315216e893038beefcc6eba41ac168913dd0d879/',
  // The model allows more, but reading a longer prompt takes minutes on a laptop.
  contextTokens: 8192,
  maxOutput: 3072,
});

/** The program that runs it (ONNX Runtime Web, MIT), served by this site. */
export const ENGINE = Object.freeze({ url: '/os/providers/ort-webgpu.wasm?v=1.31.0-dev.20260914', size: 26861777 });

export const MODEL_FILES = Object.freeze([
  { path: 'config.json', size: 2993, sha256: ['b028de63b0ed8b37107acaaf1475d40d6d4feb5721153674e7d1d0bdbfd0f258'] },
  { path: 'generation_config.json', size: 248, sha256: ['dc0cbe66543f310896469b7b1448af792f403293a1080baaf04d586c57b23e48'] },
  { path: 'tokenizer_config.json', size: 10069, sha256: ['5dcac2c1306b11d1e18ec4c024a174bded2ca3178ce87b0aa590711696407f3d'] },
  { path: 'chat_template.jinja', size: 7755, sha256: ['273d8e0e683b885071fb17e08d71e5f2a5ddfb5309756181681de4f5a1822d80'] },
  { path: 'tokenizer.json', size: 19226111, sha256: ['89da80cc6689bef4d90cc1028249436975ffb0814618f1d93c65310e05801a9b'] },
  { path: 'onnx/embed_tokens_q4f16.onnx', size: 1064, sha256: ['802a072ff21f540eda7f343aa71dbb0354c8859caaf34f09b3bf8117725d7de8'] },
  {
    path: 'onnx/embed_tokens_q4f16.onnx_data',
    size: 294010880,
    sha256: [
      '61eec2be376d8c0759816378f331b90d0385787451b29b22d2ddccb6467075a2',
      '3e0b2fa2b90fc549150f118d3ca4eff08d014014a3d191a86498fb616108c7c4',
      'c677d6ff6905d01006260f8da1321cf745c82fb06b7c2057260708c37c647524',
      '54658903474a8262c43bffbae9ef389c57bfc4577b03099aae1e5e33e64f6179',
      '05539c38ef67eeb82f37663e1149f4c0f740ff11ef64858230ceddaeabe16b4f',
    ],
  },
  { path: 'onnx/decoder_model_merged_q4f16.onnx', size: 1046438, sha256: ['aff64289c18b527ee16963444be405d08e7211c4fdca6f3fe53d9d4586703bf7'] },
  {
    path: 'onnx/decoder_model_merged_q4f16.onnx_data',
    size: 1089777664,
    sha256: [
      '69cd9237b641f18fa02d6a5bc8e99f39368f6716bbe0515b0ead5332405295d9',
      '0c9db7989a1bc0b1ae2956ba39267573a1c8abe6ae040944b888547c9cf28656',
      'c642f1365ea9b312ac13861c29fe9377872d8b501e9f2a9feb841cd0d2ff5ca9',
      '3a58b32f4ee60f0b417b4e16c4d60588c25ff07f12859aeabe164813dd8c83e6',
      '841a7d4e7429d4e04e8ae3fe1cb05bcd59480567ef4b12217ff75a4841d8709f',
      '6ea04824c7d0293fb00d74e111c44afb607274627c83b9f4bacf2b17518b7794',
      'bf0c94a437ce10dda0af4f707e22ba830296da8008f65f070257a9326bbf1f2d',
      '19045767eb046cee1d2dec7ceab2d2472372507c5ab9e527e9f16e938b3ad86f',
      '298ebd3fdaa6a00f8ca4d2ee174a180d4dc90a1544027bbe48338afd8a8b808d',
      '5957e0c922d9d41ad165c16138c69c15243ce2b6b86c053b3cd64dbac1bb1982',
      'fce6766c89d3f93ceae31e75ab62e9e36fdfbfc4e11caf3ab09140bdf029b84c',
      'da1acce3a2e862bf897047e1754d1c271a652b972ec8a50c056826a7d14b9102',
      'b3fd51243594090878f9a4764d81e3e1c8d3374914d7bf4816d3d1d9014154c6',
      'eea7038385651e962424edd0cb6d2e726fddc992a76508c8ede42faee5e2ce99',
      '4ac34c19ab9955b07038273b0ee171352cb4ceb4bf9c6ffc085392dad0bcc5f3',
      '847a3965b3034b8c6d939d682f603a53f8f321c0f0e1acf9919a18cfa1c0663b',
      '264a8d4835cb82605550c490d3189f9ef2d82cf4d839092dde8915001af2f530',
    ],
  },
]);

/** Every download, in order: { path, url, key, start, end, size, sha256 }. */
export const MODEL_PARTS = Object.freeze(MODEL_FILES.flatMap((file) => file.sha256.map((sha256, i) => {
  const start = i * PART_BYTES;
  const end = Math.min(file.size, start + PART_BYTES);
  return Object.freeze({
    path: file.path,
    url: LOCAL_MODEL.base + file.path,
    key: `${LOCAL_MODEL.base}${file.path}?part=${i}`,
    start,
    end,
    size: end - start,
    whole: file.sha256.length === 1,
    sha256,
  });
})));

export const DOWNLOAD_BYTES = MODEL_PARTS.reduce((total, part) => total + part.size, ENGINE.size);
