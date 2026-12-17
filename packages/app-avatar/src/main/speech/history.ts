/**
 * The last stretch of what was fed to the voice detector. Silero opens a segment a few hundred
 * milliseconds into the speech, which loses the first word ("Avatar", or a "No"), so segments are
 * cut from here with a lead-in.
 */
export class AudioHistory {
  private readonly buffer: Float32Array;
  private total = 0;

  constructor(capacity: number) {
    this.buffer = new Float32Array(capacity);
  }

  push(samples: Float32Array): void {
    for (const sample of samples) this.buffer[this.total++ % this.buffer.length] = sample;
  }

  clear(): void {
    this.total = 0;
  }

  /** Samples in [from, to), counted from the last clear; what has been overwritten is left out. */
  slice(from: number, to: number): Float32Array {
    const start = Math.max(0, from, this.total - this.buffer.length);
    const out = new Float32Array(Math.max(0, Math.min(to, this.total) - start));
    for (let i = 0; i < out.length; i++) out[i] = this.buffer[(start + i) % this.buffer.length]!;
    return out;
  }
}
