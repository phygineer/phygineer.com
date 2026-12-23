/* Passes microphone sound on in blocks of 2048 samples. */
class PhyCapture extends AudioWorkletProcessor {
  constructor() { super(); this.blocks = null; this.at = 0; }
  process([input]) {
    if (!input.length) return true;
    if (!this.blocks || this.blocks.length !== input.length) { this.blocks = input.map(() => new Float32Array(2048)); this.at = 0; }
    input.forEach((c, i) => this.blocks[i].set(c, this.at));
    this.at += input[0].length;
    if (this.at >= 2048) { const out = this.blocks; this.blocks = null; this.port.postMessage(out, out.map((c) => c.buffer)); }
    return true;
  }
}
registerProcessor('phy-capture', PhyCapture);
