/**
 * S.A.V.I.A — AudioWorklet di cattura microfono.
 * Raggruppa i quanti audio (128 campioni) in blocchi da ~32 ms e li invia
 * al thread principale, dove gira il VAD (stt-local.js).
 */
class SaviaCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 512;
    this.buf = new Float32Array(this.size);
    this.fill = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let off = 0;
    while (off < ch.length) {
      const n = Math.min(ch.length - off, this.size - this.fill);
      this.buf.set(ch.subarray(off, off + n), this.fill);
      this.fill += n;
      off += n;
      if (this.fill === this.size) {
        this.port.postMessage(this.buf.slice(0));
        this.fill = 0;
      }
    }
    return true;
  }
}

registerProcessor('savia-capture', SaviaCaptureProcessor);
