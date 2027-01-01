// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures for textures. Every method is called at both ends: with the picture when writing, without it when reading.
const TILE = 8;
export const depth = f => ({ 0x1908: 4, 0x80e1: 4, 0x1907: 3, 0x190a: 2 })[f] ?? 1;
export class Images {
  colors = []; find = new Map();
  constructor(c) { this.c = c; }
  /** One level. above: the level before it, which a smaller one is usually averaged from. */
  level(px, w, h, k, above) {
    const { c } = this, n = w * h * k;
    if (above) {
      const a = shrink(above, k, n), b = above.px.subarray(0, n), which = c.num('mip', c.writing ? same(px, a) ? 0 : same(px, b) ? 1 : 2 : 0);
      if (which < 2) return (which ? b : a).slice();
      return this.plane(px, w * k, h, k, a);
    }
    if (k !== 4) return this.plane(px, w * k, h, k);
    // Few colors in all: name each once, then say which.
    const v = px && new Uint32Array(px.buffer.slice(px.byteOffset, px.byteOffset + n)); let fresh = [];
    if (px) { const s = new Set(v); for (const x of s) if (!this.find.has(x)) fresh.push(x); }
    if (!c.flag('few', fresh.length + this.colors.length <= 256)) return this.plane(px, w * k, h, k);
    for (let m = c.num('fresh', fresh.length), i = 0, last = [0, 0, 0, 0]; i < m; i++) { let x = 0; for (let j = 0; j < 4; j++) { const q = fresh[i] >>> j * 8 & 255, d = c.int('hue' + j, q - last[j]); last[j] += d; x |= last[j] << j * 8; } x >>>= 0; this.find.set(x, this.colors.length); this.colors.push(x); }
    const at = this.plane(v && Uint8Array.from(v, x => this.find.get(x)), w, h, 1, null, 'pal'), out = new Uint32Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = this.colors[at[i]];
    return new Uint8Array(out.buffer);
  }
  plane(px, w, h, k, guess = null, name = 'px' + k) {
    const { c } = this, out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) {
      const x = i % w, W = x >= k ? out[i - k] : 0, N = i >= w ? out[i - w] : 0, NW = x >= k && i >= w ? out[i - w - k] : 0, NE = x + k < w && i >= w ? out[i - w + k] : 0, NN = i >= 2 * w ? out[i - 2 * w] : 0, WW = x >= 2 * k ? out[i - 2 * k] : 0, g = guess ? guess[i] : 0, p = i % k << 24;
      const grad = Math.max(0, Math.min(255, W + N - NW));
      out[i] = c.guess(name + (guess ? 'g' : ''), [p ^ W << 8 ^ N, p ^ 1 << 26 ^ W << 16 ^ N << 8 ^ NW, p ^ 2 << 26 ^ N << 8 ^ NE, p ^ 3 << 26 ^ W << 8 ^ WW, p ^ 4 << 26 ^ N << 8 ^ NN, p ^ 5 << 26 ^ grad << 8 ^ g, p ^ 6 << 26], px?.[i], W === N ? 0 : 1, 20);
    }
    return out;
  }
  /** A picture with parts changed. was: as both ends know it; changed in place. keep: what each tile looked like before. */
  change(px, was, w, h, k, keep) {
    const { c } = this, tw = Math.ceil(w / TILE), th = Math.ceil(h / TILE), now = new Uint8Array(tw * th), tile = new Uint8Array(TILE * TILE * k);
    for (let t = 0; t < tw * th; t++) {
      const tx = t % tw, ty = t / tw | 0, x0 = tx * TILE * k, y0 = ty * TILE, ww = Math.min(TILE, w - tx * TILE) * k, hh = Math.min(TILE, h - y0);
      const past = keep[t], old = past?.length ? 1 : 0; let diff = false;
      if (px) for (let y = 0; y < hh && !diff; y++) for (let x = 0, o = (y0 + y) * w * k + x0; x < ww; x++) if (px[o + x] !== was[o + x]) { diff = true; break; }
      if (!c.flag(`tile${old}${keep.last?.[t] ?? 0}${tx ? now[t - 1] : 2}${ty ? now[t - tw] : 2}`, diff)) continue;
      now[t] = 1;
      const grab = a => { const s = new Uint8Array(ww * hh); for (let y = 0; y < hh; y++) s.set(a.subarray((y0 + y) * w * k + x0, (y0 + y) * w * k + x0 + ww), y * ww); return s; };
      const list = keep[t] ??= [grab(was)], mine = px && grab(px); let i = px ? list.findIndex(a => same(a, mine)) : 0;
      if (c.flag('again' + Math.min(list.length, 3), i >= 0)) { i = c.num('which', i); if (!(i < list.length)) throw Error('Bad tile'); const [a] = list.splice(i, 1); list.unshift(a); for (let y = 0; y < hh; y++) was.set(a.subarray(y * ww, y * ww + ww), (y0 + y) * w * k + x0); continue; }
      let dW = 0;
      for (let y = 0; y < hh; y++) for (let x = 0; x < ww; x++) {
        const o = (y0 + y) * w * k + x0 + x, b = was[o], oW = x >= k ? list[0][y * ww + x - k] : 0, nW = x >= k ? tile[y * ww + x - k] : 0, oN = y ? list[0][(y - 1) * ww + x] : 0, nN = y ? tile[(y - 1) * ww + x] : 0;
        const guessed = Math.max(0, Math.min(255, b + (x >= k ? nW - oW : nN - oN)));
        was[o] = tile[y * ww + x] = c.guess('lit', [b << 8 ^ guessed, 1 << 26 ^ (nW - oW & 255) << 16 ^ (nN - oN & 255) << 8 ^ b, 2 << 26 ^ nW << 8 ^ nN, 3 << 26 ^ guessed, 4 << 26 ^ b], px?.[o], x || y ? 1 : 0);
      }
      list.unshift(tile.slice(0, ww * hh)); if (list.length > 24) list.pop();
    }
    keep.last = now;
  }
}
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
function shrink({ px, w, h }, k, n) {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), o = new Uint8Array(W * H * k), dx = w > 1 ? k : 0, dy = h > 1 ? w * k : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let j = 0; j < k; j++) { const a = (y * 2 * w + x * 2) * k + j; o[(y * W + x) * k + j] = px[a] + px[a + dx] + px[a + dy] + px[a + dx + dy] >> 2; }
  return o.length === n ? o : new Uint8Array(n);
}
