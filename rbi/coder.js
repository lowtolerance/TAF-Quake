// SPDX-License-Identifier: GPL-2.0-or-later
// Numbers and pictures to as few bytes as they are surprising, and back. Whole-number arithmetic, so both ends agree.
// The first part grew out of TAF-DOOM's squash.js and wire.js.
// How many zeros may be missing at the end, and a little more for how far ahead the reader looks.
const SPARE = 256;
class Put {
  out = []; low = 0; range = 0xffffffff;
  /** p: how likely a 0 is, out of 65536. */
  bit(b, p) {
    const r = (this.range >>> 16) * p;
    if (b) { this.low += r; this.range -= r; } else this.range = r;
    while (this.range < 0x1000000) {
      if (this.low >= 0x100000000) { this.low -= 0x100000000; this.#carry(); }
      this.out.push(Math.floor(this.low / 0x1000000)); this.low = (this.low % 0x1000000) * 256; this.range *= 256;
    }
  }
  #carry() { let i = this.out.length - 1; while (this.out[i] === 255) this.out[i--] = 0; this.out[i]++; }
  /** As few bytes as will do. The reader takes missing ones for zeros. */
  end() {
    const top = this.low + this.range - 1;
    for (const unit of [0x100000000, 0x1000000, 0x10000, 0x100, 1]) {
      let n = Math.ceil(this.low / unit) * unit;
      if (n > top) continue;
      if (n >= 0x100000000) { n -= 0x100000000; this.#carry(); }
      for (let d = 0x1000000; d >= 1; d /= 256) { this.out.push(Math.floor(n / d)); n %= d; }
      break;
    }
    for (let k = 0; k < SPARE - 56 && this.out.at(-1) === 0; k++) this.out.pop();
    return Uint8Array.from(this.out);
  }
}
class Get {
  i = 0; range = 0xffffffff; code = 0;
  constructor(b) { this.b = b; for (let k = 0; k < 4; k++) this.code = this.code * 256 + this.#next(); }
  #next() { return this.b[this.i++] ?? 0; }
  bit(p) {
    const r = (this.range >>> 16) * p;
    let b = 0;
    if (this.code >= r) { b = 1; this.code -= r; this.range -= r; } else this.range = r;
    while (this.range < 0x1000000) { this.code = this.code * 256 + this.#next(); this.range *= 256; }
    return b;
  }
  get spent() { return this.i > this.b.length + SPARE; }
}

const HALF = 32768, zig = n => n >= 0 ? n * 2 : -n * 2 - 1, zag = n => n % 2 ? -(n + 1) / 2 : n / 2;
/** What one kind of number has looked like so far: chances, and the last eight values. */
class Habit { p = new Uint16Array(1024).fill(HALF); c = new Uint8Array(1024); last = []; }

// Guesses a byte from several kinds of neighbor, weighed by how well each has been doing.
const STRETCH = new Int16Array(4096), SQUASH = new Int16Array(4096);
for (let i = 0; i < 4096; i++) SQUASH[i] = Math.max(1, Math.min(4095, Math.round(4096 / (1 + Math.exp(-(i - 2048) / 256)))));
for (let p = 0, x = 0; p < 4096; p++) { while (x < 4095 && SQUASH[x] < p) x++; STRETCH[p] = x - 2048; }
class Guess {
  constructor(n, bits) {
    Object.assign(this, { n, shift: 32 - bits, t: Array.from({ length: n }, () => new Uint16Array(1 << bits).fill(32768)), c: Array.from({ length: n }, () => new Uint8Array(1 << bits)) });
    this.at = new Int32Array(n); this.s = new Int32Array(n); this.w = new Int32Array(n * 1024).fill(Math.round(65536 * 1.1 / n));
  }
  /** contexts: a hash for each kind of neighbor. set: which of four sets of weights. */
  byte(contexts, value, set, coder) {
    const { n, t, c, at, s, w, shift } = this;
    let node = 1;
    for (let k = 7; k >= 0; k--) {
      let dot = 0;
      const base = (set << 8 | node) * n;
      for (let i = 0; i < n; i++) {
        const h = at[i] = Math.imul(contexts[i] + Math.imul(node, 0x9e3779b1) | 0, 0x2545f491 + i * 2) >>> shift;
        // One that has seen nothing yet says nothing.
        dot += (s[i] = c[i][h] ? STRETCH[t[i][h] >> 4] : 0) * w[base + i];
      }
      const x = Math.max(-2047, Math.min(2047, Math.floor(dot / 65536))), p = SQUASH[x + 2048];
      const b = coder.bit(value >> k & 1, 65536 - p * 16), err = ((b << 12) - p) * 10;
      for (let i = 0; i < n; i++) {
        const q = t[i], h = at[i], m = c[i][h];
        w[base + i] += s[i] * err + 0x2000 >> 14;
        q[h] += Math.trunc(((b ? 65535 : 0) - q[h]) / (m + 1.5));
        if (m < 60) c[i][h]++;
      }
      node = node << 1 | b;
    }
    return node & 255;
  }
}

/**
 * Codes named numbers and bytes. The same calls write at one end and read at the other: each returns the value.
 * Writer and reader each keep one for as long as the connection lasts, and it gets better as it goes.
 */
export class Coder {
  #habits = new Map(); #guess = new Map();
  constructor(writing) { this.writing = writing; }
  start(bytes) { this.x = this.writing ? new Put() : new Get(bytes); }
  end() { if (this.writing) return this.x.end(); if (this.x.spent) throw Error('Packet ended early'); }
  bit(b, p) { if (this.writing) { this.x.bit(b, p); return b; } return this.x.bit(p); }
  #habit(name) {
    let h = this.#habits.get(name);
    if (!h) { if (this.#habits.size > 4096) throw Error('Too many names'); this.#habits.set(name, h = new Habit()); }
    return h;
  }
  #learn(h, i, n) {
    const b = this.bit(n, h.p[i]), c = h.c[i];
    h.p[i] += Math.trunc(((b ? 32 : 65504) - h.p[i]) / (c + 1.5));
    if (c < 30) h.c[i]++;
    return b;
  }
  #tree(h, from, bits, n) { let node = 1; for (let k = bits - 1; k >= 0; k--) node = node << 1 | this.#learn(h, from + node, n >> k & 1); return node - (1 << bits); }
  flag(name, b) { return !!this.#learn(this.#habit(name), 0, b ? 1 : 0); }
  /** 0 and up, to 2^40. */
  num(name, n = 0) {
    if (!this.writing && this.x.spent) throw Error('Packet ended early');
    const h = this.#habit(name), { last } = h, at = this.writing ? last.indexOf(n) : -1;
    if (!this.#learn(h, 0, at >= 0 ? 0 : 1)) {
      const i = this.#tree(h, 8, 3, at);
      if (i >= last.length) throw Error('Bad number');
      if (i) { [n] = last.splice(i, 1); last.unshift(n); } else n = last[0];
      return n;
    }
    // How long it is, then its top three bits by habit, then the rest as they are.
    const size = this.#tree(h, 64, 6, this.writing ? Math.floor(Math.log2(n + 1)) : 0), top = Math.min(3, size);
    let m = this.#tree(h, 128 + size * 8, top, this.writing ? Math.floor((n + 1 - 2 ** size) / 2 ** (size - top)) : 0);
    for (let k = size - top - 1; k >= 0; k--) m = m * 2 + this.bit(this.writing ? Math.floor((n + 1) / 2 ** k) % 2 : 0, HALF);
    n = 2 ** size + m - 1;
    last.unshift(n); if (last.length > 8) last.pop();
    return n;
  }
  int(name, n = 0) { return zag(this.num(name, zig(n))); }
  /** A number below a limit, refused otherwise. */
  below(name, n, limit) { n = this.num(name, n); if (!(n < limit)) throw Error('Number out of range: ' + name); return n; }
  byte(name, n) { return this.#tree(this.#habit(name), 0, 8, n); }
  /** Any 32 bits. */
  word(name, n) { return this.num(name, n >>> 0) | 0; }
  raw(bytes, n) {
    if (!this.writing) bytes = new Uint8Array(n);
    for (let i = 0; i < n; i++) { let v = 0; for (let k = 7; k >= 0; k--) v = v << 1 | this.bit(bytes[i] >> k & 1, HALF); bytes[i] = v; }
    return bytes;
  }
  guess(name, contexts, value, set = 0, bits = 18) {
    let g = this.#guess.get(name);
    if (!g) this.#guess.set(name, g = new Guess(contexts.length, bits));
    return g.byte(contexts, value, set, this);
  }
}

// Four bits a sample, each guessing from the last. IMA's tables. Close, not exact.
const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const MOVE = [-1, -1, -1, -1, 2, 4, 6, 8];
/** Signed 8-bit samples. keep: what the slice before left behind, or a new {}. */
export function sound(c, pcm, n, keep = {}) {
  const p = keep.p ??= new Uint16Array(23 * 256).fill(HALF), count = keep.count ??= new Uint8Array(23 * 256);
  if (!c.writing) pcm = new Int8Array(n);
  let { v = 0, at = 0, last = 0 } = keep;
  for (let i = 0; i < n; i++) {
    const k = STEP[at], d = (pcm[i] << 8) - v, want = c.writing ? Math.min(7, Math.floor(Math.abs(d) * 4 / k)) | (d < 0 ? 8 : 0) : 0, from = ((at >> 2) * 16 + last) * 16;
    let node = 1;
    for (let j = 3; j >= 0; j--) { const q = from + node, b = c.bit(want >> j & 1, p[q]); p[q] += Math.trunc(((b ? 64 : 65472) - p[q]) / (count[q] + 1.5)); if (count[q] < 60) count[q]++; node = node << 1 | b; }
    last = node & 15;
    let e = k >> 3; if (last & 1) e += k >> 2; if (last & 2) e += k >> 1; if (last & 4) e += k;
    v = Math.max(-32768, Math.min(32767, v + (last & 8 ? -e : e))); at = Math.max(0, Math.min(88, at + MOVE[last & 7]));
    if (!c.writing) pcm[i] = Math.max(-128, Math.min(127, v + 128 >> 8));
  }
  Object.assign(keep, { v, at, last });
  return pcm;
}
