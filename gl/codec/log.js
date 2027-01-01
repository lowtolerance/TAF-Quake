// SPDX-License-Identifier: GPL-2.0-or-later
// The capture log: reading it a frame at a time, and writing it again.
import { openSync, readSync, writeSync, closeSync } from 'node:fs';
export const OP = Object.fromEntries(`SWAP DRAW TEXIMAGE TEXSUB BIND TEXPARAM TEXENV ENABLE DISABLE BLEND ALPHA DEPTHFUNC DEPTHMASK DEPTHRANGE CULL SHADE POLYMODE HINT VIEWPORT CLEARCOLOR CLEAR DRAWBUFFER
  MATRIXMODE IDENTITY PUSH POP LOADMATRIX MULTMATRIX TRANSLATE SCALE ROTATE FRUSTUM ORTHO COLOR TEXCOORD`.trim().split(/\s+/).map((k, i) => [k, i + 1]));
/** Yields lists of [op, words]. The words are only good until the next frame. */
export function* frames(file) {
  const fd = openSync(file, 'r'); let buf = new Uint32Array(1 << 22), have = 0, at = 0, list = [], done = false;
  const u8 = () => new Uint8Array(buf.buffer);
  for (;;) {
    while (at < have) {
      const h = buf[at], n = h >>> 8;
      if (at + 1 + n > have) break;
      list.push([h & 255, buf.subarray(at + 1, at + 1 + n)]); at += n + 1;
      if ((h & 255) === OP.SWAP) { yield list; list = []; }
    }
    if (done) break;
    // Anything not yet handed over is read again after moving it to the front.
    let start = list.length ? (list[0][1].byteOffset >> 2) - 1 : at;
    if (start === 0 && have === buf.length) { const more = new Uint32Array(buf.length * 2); more.set(buf); buf = more; } else { const more = new Uint32Array(buf.length); more.set(buf.subarray(start, have)); buf = more; have -= start; }
    at = 0; list = [];
    const got = readSync(fd, u8(), have * 4, buf.length * 4 - have * 4); have += got >> 2; if (got < buf.length * 4 - have * 4 + got && got === 0) done = true;
  }
  closeSync(fd);
}
export class Writer {
  constructor(file) { this.fd = openSync(file, 'w'); this.b = new Uint32Array(1 << 20); this.n = 0; this.f = new Float32Array(this.b.buffer); }
  rec(op, words) { const n = words.length; if (this.n + n + 1 > this.b.length) this.flush(); if (n + 1 > this.b.length) { this.b = new Uint32Array(n + 1); this.f = new Float32Array(this.b.buffer); } this.b[this.n++] = op | n << 8; this.b.set(words, this.n); this.n += n; }
  flush() { const u = new Uint8Array(this.b.buffer, 0, this.n * 4); let at = 0; while (at < u.length) at += writeSync(this.fd, u, at); this.n = 0; }
  close() { this.flush(); closeSync(this.fd); }
}
