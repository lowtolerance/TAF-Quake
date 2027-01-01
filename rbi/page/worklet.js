// SPDX-License-Identifier: GPL-2.0-or-later
// Plays 11,025 pairs of samples a second at whatever rate the speaker wants, keeping a short queue for a bumpy line.
registerProcessor('quake', class extends AudioWorkletProcessor {
  ring = new Float32Array(16384 * 2); head = 0; tail = 0; going = false;
  constructor() { super(); this.port.onmessage = ({ data }) => {
    for (let i = 0; i < data.length; i++) this.ring[(this.head * 2 + i) % this.ring.length] = data[i] / 32768;
    this.head += data.length / 2;
    if (this.head - this.tail > 2800) this.tail = this.head - 900; // far behind: catch up
  }; }
  process(_, [[left, right]]) {
    const step = 11025 / sampleRate, n = this.ring.length / 2;
    if (!this.going && this.head - this.tail > 700) this.going = true;
    for (let i = 0; i < left.length; i++) {
      if (!this.going || this.tail + 2 > this.head) { this.going = false; left[i] = right[i] = 0; continue; }
      const a = Math.floor(this.tail), f = this.tail - a, p = a % n * 2, q = (a + 1) % n * 2;
      left[i] = this.ring[p] * (1 - f) + this.ring[q] * f; right[i] = this.ring[p + 1] * (1 - f) + this.ring[q + 1] * f;
      this.tail += step;
    }
    return true;
  }
});
