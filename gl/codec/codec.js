// SPDX-License-Identifier: GPL-2.0-or-later
// OpenGL 1.x calls to few bytes, and back. It knows nothing about any one program: only meshes, matrices, textures and habit.
// Each method runs at both ends. Writing, it is given the thing and returns it as the other end will see it; reading, it is given nothing.
import { Coder } from '../../rbi/coder.js';
import { Images, depth } from './image.js';
import { OP } from './log.js';
const F = new Float32Array(1), U = new Uint32Array(F.buffer), bits = f => (F[0] = f, U[0]), real = u => (U[0] = u, F[0]);
export const GRAIN = { place: 64, uv: 8192, turn: 65536, scale: 1024, eye: 1024, drop: 256 };
const POS = 0, UV = 1, COL = 2, SHAPE = 3, EYE = 4, NAMES = ['pos', 'uv', 'col', 'shape', 'eye'], latin = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('latin1');
// Kinds of thing in a frame. A thing is fixed (kind, words, arrays) and may carry a few loose numbers.
const PLAIN = 0, MOVE = 1, TURN = 2, MESH = 3, FACING = 4, SWARM = 5, LOOSE = [0, 3, 1, 0, 0, 0];
/**
 * A number that mostly keeps going the way it went. Silent until it strays past `slack`, then put right to the nearest `step`.
 * One that swings to and fro is found out after a while, and then needs nothing more, seen or unseen. `swings` are the speeds found so far.
 */
class Coast {
  constructor(x) { this.x = x; this.v = 0; this.n = 0; this.fresh = true; this.swing = -1; this.bad = 0; this.lost = 0; }
  get now() { return Math.round(this.x); }
  go(c, name, want, slack, step, swings, tick, gap = 1) {
    const writing = want !== undefined;
    if (writing) { const h = this.seen ??= []; h.push(tick, want); if (h.length > 400) h.splice(0, 2); }
    if (this.swing < 0 && !this.fresh) { // Flag first, so it costs next to nothing when nothing is up.
      const s = writing ? this.#find(slack, swings, tick) : null;
      if (c.flag('swing', s)) {
        if (c.flag('newswing', s && s.i < 0)) { if (swings.length > 63) throw Error('Too many swings'); swings.push(c.num('swingrate', s?.rate) / 1e6); this.swing = swings.length - 1; } else this.swing = c.below('swingis', s?.i, swings.length);
        this.mid = this.now + c.int('swingmid', s && Math.round(s.mid) - this.now); this.p = c.int('swingp', s && Math.round(s.p)); this.q = swings[this.swing] ? c.int('swingq', s && Math.round(s.q)) : 0; this.x = this.mid + this.p; this.bad = 0; this.n = 0; return this.now;
      }
    }
    this.n = Math.min(this.n + 1, 30);
    if (this.swing >= 0) { const w = swings[this.swing] * gap, C = Math.cos(w), S = Math.sin(w), p = this.p * C + this.q * S; this.q = this.q * C - this.p * S; this.p = p; this.x = this.mid + p; } else this.x += this.v * gap;
    const miss = writing ? want - this.x : 0, r = c.int(name + (this.fresh ? 'first' : this.swing >= 0 ? 's' + Math.min(this.bad, 3) : Math.min(this.n, 6)), Math.abs(miss) <= slack && !this.fresh ? 0 : Math.round(miss / step));
    if (r) {
      this.x += r * step; if (this.swing < 0) this.v += r * step / this.n;
      else { this.p += r * step; if (this.n < 20 && ++this.bad > 3) { this.swing = -1; this.v = 0; this.lost++; } else if (this.n >= 20) this.bad = 0; } // It was no swing after all.
      this.n = 0;
    }
    this.fresh = false; return this.now;
  }
  /** Writing: does what was seen fit middle + p cos + q sin, at a speed already known or a new one? */
  #find(slack, swings, tick) {
    const h = this.seen, n = h.length / 2; if (this.lost > 2 || n < 40 || n !== 40 && tick % 50) return null;
    const end = h[h.length - 2], fit = w => {
      const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], k = w ? 3 : 1, at = i => { const a = (h[i] - end) * w; return [1, Math.cos(a), Math.sin(a)]; };
      for (let i = 0; i < h.length; i += 2) { const b = at(i); for (let r = 0; r < k; r++) { for (let j = 0; j < k; j++) A[r][j] += b[r] * b[j]; A[r][3] += b[r] * h[i + 1]; } }
      for (let r = 0; r < k; r++) { if (Math.abs(A[r][r]) < 1e-9) return null; for (let o = 0; o < k; o++) if (o !== r) { const f = A[o][r] / A[r][r]; for (let j = r; j < 4; j++) A[o][j] -= f * A[r][j]; } }
      const z = [0, 1, 2].map(r => r < k ? A[r][3] / A[r][r] : 0); let worst = 0; for (let i = 0; i < h.length; i += 2) { const b = at(i); worst = Math.max(worst, Math.abs(z[0] * b[0] + z[1] * b[1] + z[2] * b[2] - h[i + 1])); }
      return { worst, mid: z[0], p: z[1], q: z[2] };
    };
    for (let i = 0; i < swings.length; i++) { const f = fit(swings[i]); if (f && f.worst < slack * .6 && Math.hypot(f.p, f.q) < 4000) return { ...f, i }; }
    if (n < 100 || this.lost || swings.tries > 400) return null;
    swings.tries = (swings.tries ?? 0) + 1; let best = null;
    for (let hz = .3; hz < 9; hz += .02) { const f = fit(hz / 60); if (f && Math.hypot(f.p, f.q) < 4000 && (!best || f.worst < best.worst)) best = { ...f, i: -1, rate: Math.round(hz / 60 * 1e6) }; }
    // Nearly right is not enough: it has to hold for a long time.
    for (let d = .01; best && d > .0003; d /= 1.6) for (const hz of [best.rate * 6e-5 - d, best.rate * 6e-5 + d]) { const f = fit(hz / 60); if (f && f.worst < best.worst) best = { ...f, i: -1, rate: Math.round(hz / 60 * 1e6) }; }
    return best && best.worst < slack * .45 && Math.hypot(best.p, best.q) > slack * 3 ? best : null;
  }
}
const near = (a, b, e) => Math.abs(a - b) <= e;

export class GL {
  things = []; byKey = new Map(); arrays = [[], [], [], [], []]; arrayKeys = [new Map(), new Map(), new Map(), new Map(), new Map()];
  last = []; after1 = []; after2 = new Map(); turned = []; rank = []; next = [[], [], [], [], []];
  textures = new Map(); bound = 0; tint = []; tintKeys = new Map(); tintNext = []; spend = {}; seen = new Map(); raw = new Map(); wavy = new Set(); waves = new Map(); turnBack = new Map(); tick = 0; lastPlace = [0, 0, 0];
  seams = new Map(); domes = new Map(); still = []; coatOf = new Map(); coats = new Map(); swarms = new Map(); bent = new Set(); bends = new Map(); laws = [[1, 0]]; lawNow = 0; swings = [0];
  constructor(writing) { this.writing = writing; this.c = new Coder(writing); this.images = new Images(this.c); this.mv = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; this.stack = []; this.mode = 0x1700; }
  // Where the bytes go.
  at() { const x = this.c.x; return x.out.length * 8 - Math.log2(x.range); }
  bill(name, f) { if (!this.writing) return f(); const a = this.at(), r = f(); this.spend[name] = (this.spend[name] ?? 0) + this.at() - a; return r; }

  /** Writing: a frame's [op, words] in, packet out. */
  write(list) { this.c.start(); const things = this.#sort(list); this.#frame(things); return this.c.end(); }
  /** Reading: a packet in, [op, words] out. */
  read(packet) { this.c.start(packet); this.out = []; this.#frame(); this.c.end(); return this.out; }

  // ---- Writing only: what are these calls?
  #sort(list) {
    const out = []; this.coats = new Map();
    for (let i = 0; i < list.length; i++) {
      const [op, w] = list[i], f = new Float32Array(w.buffer, w.byteOffset, w.length);
      if (op === OP.TEXIMAGE || op === OP.TEXSUB) { this.#upload(op, w); continue; }
      if (op === OP.BIND) this.bound = w[0];
      if (op === OP.MATRIXMODE || op === OP.IDENTITY || op === OP.PUSH || op === OP.POP || op === OP.LOADMATRIX || op === OP.MULTMATRIX) { out.push({ kind: PLAIN, op, words: w.slice() }); continue; }
      if (op === OP.TRANSLATE) {
        const key = latin(w), n = (this.seen.get(key) ?? 0) + 1; this.seen.set(key, n);
        out.push(n > 60 ? { kind: PLAIN, op, words: w.slice() } : { kind: MOVE, op, words: [], loose: [0, 1, 2].map(k => Math.round(f[k] * GRAIN.place)) }); continue;
      }
      if (op === OP.ROTATE) { out.push({ kind: TURN, op, words: w.slice(1), loose: [Math.round(f[0] / 360 * GRAIN.turn) & GRAIN.turn - 1] }); continue; }
      if (op === OP.COLOR) { out.push({ kind: PLAIN, op, words: Uint32Array.from(f, x => bits(Math.round(x * 255) / 255)) }); continue; }
      if (op !== OP.DRAW) { out.push({ kind: PLAIN, op, words: w.slice() }); continue; }
      const key = this.bound + ':' + latin(w), known = w[1] < 400 && this.raw.get(key);
      if (known) { out.push({ known, tex: this.bound }); continue; }
      // Strips and fans with colors of their own, one after another, are one thing.
      let j = i + 1; if (w[0] >> 8 & 2 && (w[0] & 255) >= 5) while (list[j]?.[0] === OP.DRAW && list[j][1][0] >> 8 === w[0] >> 8 && (list[j][1][0] & 255) >= 5) j++;
      const t = this.#mesh(list.slice(i, j).map(x => x[1])); t.tex = this.bound; if (j === i + 1 && t.fixed) t.raw = key; out.push(t); i = j - 1;
    }
    return out;
  }
  #mesh(parts) {
    const flags = parts[0][0] >> 8, shape = [flags], total = parts.reduce((s, w) => s + w[1], 0), pos = new Float64Array(total * 3), uv = flags & 1 ? new Int32Array(total * 2) : null, rgba = flags & 2 ? new Float64Array(total * 4) : null;
    let v = 0, whole = true, top = 0;
    for (const w of parts) {
      const f = new Float32Array(w.buffer, w.byteOffset, w.length); shape.push(w[0] & 255, w[1]);
      for (let i = 0, k = 2; i < w[1]; i++, v++) {
        for (let j = 0; j < 3; j++) { pos[v * 3 + j] = f[k++]; if (pos[v * 3 + j] % 1) whole = false; }
        if (uv) { uv[v * 2] = Math.round(f[k++] * GRAIN.uv); uv[v * 2 + 1] = Math.round(f[k++] * GRAIN.uv); }
        if (rgba) for (let j = 0; j < 4; j++) { rgba[v * 4 + j] = f[k++]; if (j < 3) top = Math.max(top, rgba[v * 4 + j]); }
      }
    }
    const mode = shape[1];
    if (mode === 4 && flags === 3 && parts.length === 1) { const s = this.#swarm(pos, uv, rgba, total); if (s) return s; }
    const t = { kind: MESH, arrays: [], loose: [] };
    t.arrays[SHAPE] = Int32Array.from(shape); if (uv) t.arrays[UV] = uv;
    if (rgba) { const s = Math.round(top * GRAIN.scale); t.loose.push(s); t.arrays[COL] = Int32Array.from(rgba, (x, i) => i % 4 === 3 ? Math.round(x * 255) : s ? Math.round(x / top * 255) : 0); }
    if (!whole && total <= 64 && (rgba || mode === 7)) { t.kind = FACING; t.pos = pos; return t; }
    // Corners that keep moving under the same texture coordinates: water bending the walls.
    if (uv && !rgba && !whole && mode !== 7) {
      const key = 'p' + this.bound + ':' + latin(uv), old = this.seen.get(key), mine = latin(pos), n = (this.seen.get('n' + key) ?? 0);
      if (old !== undefined && old !== mine) this.seen.set('n' + key, n + 1); this.seen.set(key, mine);
      // A second coat on the same corners must lie exactly on the first, so it is told the same way.
      const first = this.coats.get(mine), bend = first ?? (n >= 3 || this.bent.has(this.bound) && n >= 1); this.coats.set(mine, bend);
      if (bend) { this.bent.add(this.bound); t.bend = Int32Array.from(pos, x => Math.round(x * GRAIN.place)); t.arrays[UV] = uv; return t; }
    }
    t.arrays[POS] = Int32Array.from(pos, x => Math.round(x * GRAIN.place));
    // Texture coordinates that keep changing on the same picture are waves, not part of the mesh.
    if (uv && !rgba) {
      const key = this.bound + ':' + latin(t.arrays[POS]), old = this.seen.get(key), mine = latin(uv);
      if (old !== undefined && old !== mine && uv.every((x, i) => near(x, (this.seen.get('a' + key) ?? uv)[i], 256))) { const n = (this.seen.get('n' + key) ?? 0) + 1; this.seen.set('n' + key, n); if (n >= 2) this.wavy.add(this.bound); }
      this.seen.set(key, mine); this.seen.set('a' + key, uv);
      if (this.wavy.has(this.bound)) { t.waves = uv; t.arrays[UV] = undefined; } else t.fixed = true;
    }
    return t;
  }
  /** Many small triangles, each a corner and two sides that all point the same two ways. */
  #swarm(pos, uv, rgba, n) {
    if (n % 3) return;
    for (let i = 6; i < n * 2; i++) if (uv[i] !== uv[i % 6]) return;
    const m = n / 3, dots = [], len = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
    for (let i = 0; i < m; i++) { const c = [0, 1, 2, 3].map(j => Math.round(rgba[i * 12 + j] * 255)); dots.push({ at: [0, 1, 2].map(k => pos[i * 9 + k]), a: len(i * 3, i * 3 + 1), b: len(i * 3, i * 3 + 2), color: (c[0] | c[1] << 8 | c[2] << 16 | c[3] << 24) >>> 0 }); }
    if (dots.some(d => !near(d.a, d.b, .1))) return;
    return { kind: SWARM, arrays: [, uv.slice(0, 6)], dots, sides: [1, 2].map(j => { let best = 0; for (let i = 1; i < m; i++) if (dots[i].a > dots[best].a) best = i; return [0, 1, 2].map(k => (pos[(best * 3 + j) * 3 + k] - pos[best * 9 + k]) / dots[best].a); }) };
  }
  #upload(op, w) {
    const id = this.bound, t = this.textures.get(id) ?? { levels: [] }; this.textures.set(id, t);
    const b = new Uint8Array(w.buffer, w.byteOffset + 24, w.byteLength - 24);
    if (op === OP.TEXIMAGE) { const [lv, inside, W, H, fmt, has] = w, k = depth(fmt), old = t.levels[lv]; const same = old && old.w === W && old.h === H && old.fmt === fmt && old.inside === inside; const px = new Uint8Array(W * H * k); if (has) px.set(b.subarray(0, px.length)); t.levels[lv] = { inside, w: W, h: H, fmt, want: px, px: same ? old.px : null, keep: same ? old.keep : [] }; if (lv === 0 && !same) t.levels.length = 1; }
    else { const [lv, x, y, W, H, fmt] = w, l = t.levels[lv], k = depth(fmt); if (!l || l.fmt !== fmt) throw Error('Part of a picture that is not there'); if (l.want === l.px) l.want = l.px.slice(); for (let r = 0; r < H; r++) l.want.set(b.subarray(r * W * k, r * W * k + W * k), ((y + r) * l.w + x) * k); }
    t.dirty = true;
  }

  // ---- Both ends from here.
  #emit(op, words) { if (!this.writing) this.out.push([op, Uint32Array.from(words)]); }
  #mul(b) { const a = this.mv, r = []; for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + i] * b[c * 4 + k]; r[c * 4 + i] = s; } this.mv = r; }
  #matrix(op, w) {
    if (op === OP.MATRIXMODE) this.mode = w[0]; if (this.mode !== 0x1700) return;
    if (op === OP.IDENTITY) this.mv = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    else if (op === OP.PUSH) { if (this.stack.length > 63) throw Error('Too deep'); this.stack.push(this.mv); } else if (op === OP.POP) this.mv = this.stack.pop() ?? this.mv;
    else if (op === OP.LOADMATRIX) this.mv = Array.from(w, real); else if (op === OP.MULTMATRIX) this.#mul(Array.from(w, real));
    else if (op === OP.TRANSLATE) { const [x, y, z] = w.map(real); this.#mul([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); }
    else if (op === OP.SCALE) { const [x, y, z] = Array.from(w, real); this.#mul([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]); }
    else if (op === OP.ROTATE) { let [a, x, y, z] = w.map(real); const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l; a *= Math.PI / 180; const c = Math.cos(a), s = Math.sin(a), d = 1 - c; this.#mul([x * x * d + c, y * x * d + z * s, x * z * d - y * s, 0, x * y * d - z * s, y * y * d + c, y * z * d + x * s, 0, x * z * d + y * s, y * z * d - x * s, z * z * d + c, 0, 0, 0, 0, 1]); }
  }
  #frame(list) {
    this.tick++; const now = []; this.corners = { at: new Map(), list: [], drawn: new Map(), order: [] }; this.metAt = this.coatAt = -1; this.axes = new Map();
    this.p = 0; this.k1 = 0; this.k2 = 0; this.where = new Map(); this.last.forEach((e, i) => this.where.set(e.t, i));
    for (let i = 0; ; i++) {
      const t = this.#thing(list?.[i]), e = { t, n: this.things[t] };
      this.#loose(e, list?.[i]); now.push(e);
      // Where we are in the last frame, if it had this too.
      let q = this.p; while (q < this.p + 24 && this.last[q] && this.last[q].t !== t) q++;
      if (this.last[q]?.t === t) this.p = q + 1; else if (this.where.has(t)) this.p = this.where.get(t) + 1; else if (this.last[this.p]?.n.kind === e.n.kind && e.n.kind >= MESH) { this.turned[this.last[this.p].t] = t; this.p++; }
      this.k2 = this.k1; this.k1 = t;
      if (e.n.op === OP.SWAP) break;
      if (now.length > 1e5) throw Error('Endless frame');
    }
    this.last = now;
  }
  /** Which thing comes next: usually what followed the last one before, or what came here in the last frame. */
  #thing(g) {
    const { c, k1, k2, last, p } = this; let id = -1;
    if (g) { if (g.known) id = g.known; else { g.key = this.#key(g); id = this.byKey.get(g.key) ?? -1; if (g.raw && id >= 0 && this.raw.size < 2e6) this.raw.set(g.raw, id); } }
    const two = k2 * 1048576 + k1, a2 = this.after2.get(two), a1 = this.after1[k1], here = last[p]?.t, guesses = [];
    for (const t of [a2?.[0], here, a1?.[0], a2?.[1], this.turned[here], last[p + 1]?.t, a1?.[1], last[p + 2]?.t, last[p + 3]?.t, this.turned[this.turned[here]]]) if (t !== undefined && !guesses.includes(t)) guesses.push(t);
    const past = Math.min(this.rank[k1] ?? 3, 4), agree = (a2?.[0] === here ? 2 : 0) + (a1?.[0] === here ? 1 : 0);
    const found = this.bill('which', () => { for (let i = 0; i < guesses.length; i++) if (c.flag(`guess${i}${i < 3 ? past * 4 + agree : ''}`, guesses[i] === id)) { this.rank[k1] = i; return guesses[i]; } this.rank[k1] = guesses.length; return -1; });
    if (found >= 0) id = found;
    else if (this.bill('which', () => c.flag('known', id >= 0))) id = this.bill('which', () => {
      // Often made about when the last one was. Otherwise by number.
      const near = id - k1; if (c.flag('close', g && Math.abs(near) < 64)) return Math.max(1, k1 + c.int('step', near));
      let n = 0; for (let k = 32 - Math.clz32(this.things.length) - 1; k >= 0; k--) n = n << 1 | c.bit(id >> k & 1, 32768); return n; });
    else id = this.#define(g, last[p]?.n);
    if (!this.things[id]) throw Error('No such thing');
    if (!a2) { if (this.after2.size > 4e6) this.after2.clear(); this.after2.set(two, [id]); } else if (a2[0] !== id) { a2[1] = a2[0]; a2[0] = id; }
    if (!a1) this.after1[k1] = [id]; else if (a1[0] !== id) { a1[1] = a1[0]; a1[0] = id; }
    return id;
  }
  #key(g) {
    if (g.kind < MESH) return g.kind + ':' + g.op + ':' + Array.from(g.words).join();
    if (g.kind === FACING) this.#face(g);
    return g.kind + ':' + [POS, UV, COL, SHAPE, EYE].map(k => { const a = g.arrays[k]; if (!a) return '-'; const s = k + latin(a); g.ids ??= []; g.ids[k] = this.arrayKeys[k].get(s); return g.ids[k] ?? 'new' + s; }).join() + ':' + (g.waves ? 1 : 0) + (g.bend ? 1 : 0);
  }
  #define(g, was) {
    const { c } = this, id = this.things.length || 1; if (!this.things.length) this.things.push(null);
    const kind = this.bill('calls', () => c.below('kind', g?.kind, 6)), t = { kind };
    if (kind < MESH) this.bill('calls', () => { t.op = c.below('op', g?.op, 40); const n = c.below('words', g?.words.length, 17); t.words = []; for (let i = 0; i < n; i++) t.words.push(c.num(`w${t.op}.${i}`, g?.words[i])); });
    else {
      t.op = OP.DRAW; t.waves = c.flag('waves', g?.waves); t.bend = c.flag('bend', g?.bend); t.a = [];
      for (const k of [SHAPE, POS, EYE, UV, COL]) if (c.flag('has' + kind + k, g?.arrays[k])) t.a[k] = this.#array(k, g, was?.a?.[k], t);
      t.loose = t.a[COL] !== undefined && kind !== SWARM ? 1 : 0;
    }
    this.things.push(t); if (this.things.length > 4e6) throw Error('Too much');
    if (g) { this.byKey.set(g.key, id); if (g.raw) this.raw.set(g.raw, id); }
    return id;
  }
  #array(k, g, was, t) {
    const { c } = this, all = this.arrays[k], name = NAMES[k], id = g?.ids?.[k]; let r;
    const bill = { pos: 'mesh shapes', uv: 'mesh texture coords', col: 'mesh shading', shape: 'mesh shapes', eye: 'mesh shapes' }[name];
    this.bill(bill, () => {
      const then = was === undefined ? undefined : this.next[k][was];
      if (was !== undefined && c.flag('same' + name, id === was)) r = was;
      else if (then !== undefined && c.flag('then' + name, id === then)) r = then;
      else if (c.flag('old' + name, id !== undefined)) { r = 0; for (let b = 31 - Math.clz32(all.length || 1); b >= 0; b--) r = r << 1 | c.bit(id >> b & 1, 32768); }
      else { const a = [this.#shape, this.#uv, this.#col, this.#pos, this.#eye][[3, 1, 2, 0, 4].indexOf(k)].call(this, g?.arrays[k], all[was], t); r = all.length; all.push(a); if (g) this.arrayKeys[k].set(k + latin(a), r); }
    });
    if (!all[r]) throw Error('No such array');
    if (was !== undefined && was !== r) this.next[k][was] = r;
    return r;
  }
  #count(t) { const s = this.arrays[SHAPE][t.a[SHAPE]]; let n = 0; for (let i = 2; i < s.length; i += 2) n += s[i]; return n; }
  #shape(a) { const { c } = this, n = c.below('parts', a?.length, 60000), o = new Int32Array(n); for (let i = 0; i < n; i++) o[i] = c.below(i ? 'shape' + i % 2 : 'flags', a?.[i], 1 << 20); let v = 0; for (let i = 2; i < n; i += 2) v += o[i]; if (v > 1e6) throw Error('Too big'); return o; }
  #pos(a, was, t) {
    const { c } = this, n = this.#count(t) * 3, o = new Int32Array(n), v = n / 3;
    let unit = 0; if (a) { unit = 6; for (const x of a) while (unit && x & (1 << unit) - 1) unit--; }
    unit = c.below('unit', unit, 7); const q = 1 << unit, morph = was?.length === n && v > 8;
    if (morph) { // The same mesh in another pose. Corners that were together stay together.
      const first = new Map();
      for (let i = 0; i < v; i++) {
        const key = was[i * 3] * 1e6 + was[i * 3 + 1] * 1e3 + was[i * 3 + 2], j = first.get(key);
        if (j !== undefined && c.flag('joined', a && a[i * 3] === o[j * 3] && a[i * 3 + 1] === o[j * 3 + 1] && a[i * 3 + 2] === o[j * 3 + 2])) { o.copyWithin(i * 3, j * 3, j * 3 + 3); continue; }
        first.set(key, i); for (let k = 0; k < 3; k++) { const p = i ? Math.round((o[i * 3 - 3 + k] - was[i * 3 - 3 + k]) / 2 / q) * q : 0; o[i * 3 + k] = was[i * 3 + k] + p + q * c.int('pose' + k, a && (a[i * 3 + k] - was[i * 3 + k] - p) / q); }
      }
      return o;
    }
    const poly = v < 64, seen = new Map();
    for (let i = 0; i < v; i++) {
      // A neighbor walks a shared edge the other way.
      const back = poly && i ? this.turnBack.get(o[i * 3 - 3] + ',' + o[i * 3 - 2] + ',' + o[i * 3 - 1]) : undefined;
      if (back && c.flag('edge', a && a[i * 3] === back[0] && a[i * 3 + 1] === back[1] && a[i * 3 + 2] === back[2])) { o.set(back, i * 3); continue; }
      if (!poly) { const h = a ? seen.get(a[i * 3] + ',' + a[i * 3 + 1] + ',' + a[i * 3 + 2]) : undefined; if (c.flag('again', h !== undefined)) { const j = i - 1 - c.below('back', h === undefined ? 0 : i - 1 - h, i); o.copyWithin(i * 3, j * 3, j * 3 + 3); if (a) seen.set(o[i * 3] + ',' + o[i * 3 + 1] + ',' + o[i * 3 + 2], i); continue; } }
      for (let k = 0; k < 3; k++) { const p = i ? o[i * 3 - 3 + k] : this.lastPlace[k], r = Math.floor(p / q) * q; o[i * 3 + k] = r + q * c.int((poly ? i ? 'side' : 'start' : 'body') + k, a && (a[i * 3 + k] - r) / q); }
      if (!poly && a) seen.set(o[i * 3] + ',' + o[i * 3 + 1] + ',' + o[i * 3 + 2], i);
    }
    if (poly && v) { for (let i = 0; i < v; i++) { const j = (i + 1) % v; this.turnBack.set(o[j * 3] + ',' + o[j * 3 + 1] + ',' + o[j * 3 + 2], o.slice(i * 3, i * 3 + 3)); } this.lastPlace = o.slice(0, 3); }
    return o;
  }
  #uv(a, was, t) {
    const { c } = this, n = t.kind === SWARM ? 3 : this.#count(t), o = new Int32Array(n * 2); this.pendingUV = null;
    const at = this.arrays[POS][t.a[POS]];
    if (at && n > 3 && n < 64) { // On something flat, three corners tell the rest.
      let three = null; const P = i => [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]], less = (a, b) => a.map((x, k) => x - b[k]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      for (let i = 0; i < n; i++) {
        let guess = null;
        if (i > 2 && !three) { for (let j = 1; j < i - 1 && !three; j++) { const a = less(P(j), P(0)), b = less(P(i - 1), P(0)), aa = dot(a, a), bb = dot(b, b), ab = dot(a, b), D = aa * bb - ab * ab; if (D > aa * bb * .001 && D > 0) three = { a, b, aa, bb, ab, D, j, l: i - 1 }; } }
        if (i > 2 && three) { const { a, b, aa, bb, ab, D, j, l } = three, d = less(P(i), P(0)), x = (dot(d, a) * bb - dot(d, b) * ab) / D, y = (dot(d, b) * aa - dot(d, a) * ab) / D; guess = [0, 1].map(k => Math.round(o[k] + x * (o[j * 2 + k] - o[k]) + y * (o[l * 2 + k] - o[k]))); }
        for (let k = 0; k < 2; k++) { const p = guess ? guess[k] : i ? o[i * 2 - 2 + k] : 0; o[i * 2 + k] = p + c.int((guess ? 'flat' : i ? 'uv' : 'uv0') + k, a && a[i * 2 + k] - p); }
      }
      return o;
    }
    for (let i = 0; i < n * 2; i++) { const p = i > 1 ? o[i - 2] : 0; o[i] = p + c.int((n < 64 ? 'uv' : 'skin') + i % 2, a && a[i] - p); }
    return o;
  }
  #col(a, was, t) {
    const { c } = this, n = this.#count(t), o = new Int32Array(n * 4), at = this.arrays[POS][t.a[POS]], first = new Map(), id = this.arrays[COL].length;
    const gray = c.flag('gray', a && a.every((x, i) => i % 4 === 3 ? x === 255 : x === a[i - i % 4])), old = was?.length === n * 4 ? was : null;
    for (let i = 0; i < n; i++) {
      const key = at && at[i * 3] * 1e9 + at[i * 3 + 1] * 1e4 + at[i * 3 + 2], j = at && first.get(key);
      if (j !== undefined && c.flag('alike', a && a[i * 4] === o[j * 4] && a[i * 4 + 1] === o[j * 4 + 1] && a[i * 4 + 2] === o[j * 4 + 2] && a[i * 4 + 3] === o[j * 4 + 3])) { o.copyWithin(i * 4, j * 4, j * 4 + 4); continue; }
      if (at) first.set(key, i);
      for (let k = 0; k < (gray ? 1 : 4); k++) { const w = old ? old[i * 4 + k] : 256, p = i ? o[i * 4 - 4 + k] : 0, l = k ? o[i * 4 + k - 1] : 0; o[i * 4 + k] = c.guess('shade', [id * 512 + w, 1 << 30 ^ w << 2 ^ k, 2 << 30 ^ w << 10 ^ p << 2 ^ k, 3 << 29 ^ p << 10 ^ l << 2 ^ k, 5 << 29 ^ k], a?.[i * 4 + k], old ? 1 : 0); }
      if (gray) { o[i * 4 + 1] = o[i * 4 + 2] = o[i * 4]; o[i * 4 + 3] = 255; }
    }
    return o;
  }
  #eye(a, was, t) { const { c } = this, n = this.#count(t) * 3, o = new Int32Array(n); for (let i = 0; i < n; i++) o[i] = (i > 2 ? o[i - 3] : 0) + c.int('eye' + i % 3, a && a[i] - (i > 2 ? o[i - 3] : 0)); return o; }
  /** Something flat to the eye: where its middle is, how big, and its outline as the eye sees it. */
  #face(g) {
    const { pos } = g, n = pos.length / 3, m = this.ahead ?? this.mv, mid = [0, 0, 0]; if (g.arrays[EYE]) return;
    for (let i = 0; i < n * 3; i++) mid[i % 3] += pos[i] / n;
    const e = new Float64Array(n * 3); let size = 0;
    for (let i = 0; i < n; i++) { const d = [0, 1, 2].map(k => pos[i * 3 + k] - mid[k]); for (let k = 0; k < 3; k++) size = Math.max(size, Math.abs(e[i * 3 + k] = m[k] * d[0] + m[4 + k] * d[1] + m[8 + k] * d[2])); }
    // The same outline within a hair counts as the same.
    const fine = Int32Array.from(e, x => Math.round(x / size * GRAIN.eye)), old = this.arrays[EYE].findIndex(a => a.length === fine.length && a.every((x, i) => near(x, fine[i], 4)));
    g.arrays[EYE] = old >= 0 ? this.arrays[EYE][old] : fine; g.face = [...mid.map(x => Math.round(x * 16)), Math.round(size * 16)];
  }

  /** Numbers that change from frame to frame: as last time, or moving on as they were. */
  #loose(e, g) {
    const { n } = e, { c } = this, first = this.#tex(n, g);
    let want = g?.loose, count = LOOSE[n.kind] + (n.loose ?? 0), wrap = n.kind === TURN ? GRAIN.turn : 0;
    if (n.kind === FACING) { count += 4; if (g) want = [...want, ...g.face]; }
    if (g?.known) want = [];
    if (count) this.bill(n.kind === MOVE || n.kind === TURN ? 'movement' : n.kind === FACING ? 'facing the eye' : 'mesh shading', () => {
      const tag = n.kind === MESH ? 'shade' : n.kind === FACING ? 'face' : n.op === OP.TRANSLATE ? 'move' : 'turn', from = [];
      for (let q = this.p; q < this.last.length && from.length < 6; q++) { const o = this.last[q]; if (o.t === e.t || n.kind === MESH && o.n.kind === MESH && o.v?.length === count) from.push(o); if (q > this.p + 400) break; }
      const diff = (a, b) => { let d = a - b; if (wrap) { d = (d % wrap + wrap) % wrap; if (d > wrap / 2) d -= wrap; } return d; };
      const cost = o => want.reduce((s, x, i) => s + Math.min(Math.log2(1 + Math.abs(diff(x, o.v[i]))), Math.log2(1 + Math.abs(diff(x, o.v[i] + o.d[i])))), 0);
      let i = 0; if (want && from.length > 1) { let best = Infinity; from.forEach((o, j) => { const k = cost(o) + j * 2; if (k < best) best = k, i = j; }); }
      if (from.length > 1) i = c.below(tag + 'from', i, from.length);
      const o = from[i]; e.v = []; e.d = [];
      if (!o) { for (let k = 0; k < count; k++) { e.v.push(c.int(tag + 'new' + k, want?.[k])); e.d.push(0); } return; }
      if (c.flag(tag + 'still' + (o.still ? 1 : 0), want && want.every((x, k) => diff(x, o.v[k]) === 0))) { e.v = o.v; e.d = o.v.map(() => 0); e.still = true; return; }
      // What is held turns with the eye: the same amount the other way.
      if (n.kind === TURN) {
        const axis = n.words.join(), eye = this.axes.get(axis);
        if (eye && c.flag('held' + (o.held ? 1 : 0), want && Math.abs(diff(want[0], o.v[0] - eye)) <= Math.abs(diff(want[0], o.v[0] + (o.still ? 0 : o.d[0]))))) { const p = o.v[0] - eye; let v = p + c.int('heldturn', want && diff(want[0], p)); v = (v % wrap + wrap) % wrap; e.v = [v]; e.d = [diff(v, o.v[0])]; e.held = true; return; }
      }
      for (let k = 0; k < count; k++) { const s = o.still ? 0 : o.d[k], r = c.int(tag + k + (o.still ? 's' : ''), want && diff(want[k], o.v[k] + s)); let v = o.v[k] + s + r; if (wrap) v = (v % wrap + wrap) % wrap; e.v.push(v); e.d.push(diff(v, o.v[k])); }
    });
    if (n.kind === TURN && !this.axes.has(n.words.join())) this.axes.set(n.words.join(), e.d[0]);
    // Say it the way OpenGL would have heard it.
    if (n.kind < MESH) {
      const w = n.kind === MOVE ? e.v.map(x => bits(x / GRAIN.place)) : n.kind === TURN ? [bits(e.v[0] / GRAIN.turn * 360), ...n.words] : n.words;
      if (n.op === OP.BIND) this.tex = w[0];
      this.#matrix(n.op, w); this.#emit(n.op, w); if (n.op === OP.TEXPARAM && first) throw Error('unreachable');
    } else if (n.kind === SWARM) this.#dots(n, g, e.t);
    else this.#draw(e, g);
  }
  #tex(n, g) {
    if (n.kind < MESH) return; const { c } = this, id = this.tex ?? 0; let t = this.textures.get(id);
    if (!this.bill('texture changes', () => c.flag('paint' + (t?.often ? 1 : 0), t?.dirty))) { if (t) t.often = (t.idle = (t.idle ?? 0) + 1) < 200; return; }
    if (!t) this.textures.set(id, t = { levels: [] }); t.idle = 0; t.often = true; t.dirty = false;
    const count = c.below('levels', t.levels.length, 16);
    for (let i = 0; i < count; i++) {
      const l = t.levels[i] ??= { keep: [] }, fresh = c.flag('fresh', this.writing && !l.px);
      this.bill(fresh ? 'textures' : 'texture changes', () => {
        if (fresh) { l.inside = c.num('inside', l.inside); l.fmt = c.num('format', l.fmt); l.w = c.below('wide' + Math.min(i, 1), l.w, 4097); l.h = c.below('high' + Math.min(i, 1), l.h, 4097); l.px = this.images.level(l.want, l.w, l.h, depth(l.fmt), i ? t.levels[i - 1] : null); l.keep = []; }
        else { if (l.want === l.px) l.want = l.px.slice(); this.images.change(l.want, l.px, l.w, l.h, depth(l.fmt), l.keep); }
      });
      if (this.writing) { for (let j = 0; j < l.px.length; j++) if (l.px[j] !== l.want[j]) throw Error('Picture went wrong'); l.want = l.px; }
      const k = (l.w * l.h * depth(l.fmt) + 3) / 4 | 0, o = new Uint32Array(6 + k); o.set([i, l.inside, l.w, l.h, l.fmt, 1]); new Uint8Array(o.buffer, 24).set(l.px); this.#emit(OP.TEXIMAGE, o);
    }
  }
  #draw(e, g) {
    const { n } = e, { c } = this, A = k => n.a[k] === undefined ? null : this.arrays[k][n.a[k]], shape = A(SHAPE), col = A(COL), total = this.#count(n); let pos = A(POS), uv = A(UV), grain = GRAIN.place;
    if (n.waves) this.bill('moving texture coords', () => {
      if (uv = this.#dome(pos, total, g?.waves)) return;
      // By corner, not by mesh: neighbors share corners, and a corner keeps its own history.
      let at = this.waves.get(this.tex), near = null; if (!at) this.waves.set(this.tex, at = new Map());
      uv = new Int32Array(total * 2); const nth = this.#nth(e.t); let seams = this.seams.get(e.t); if (!seams) this.seams.set(e.t, seams = new Uint8Array(total));
      for (let i = 0; i < total; i++) {
        let key = ((pos[i * 3] * 73856093 ^ pos[i * 3 + 1] * 19349663 ^ pos[i * 3 + 2] * 83492791) >>> 0) * 4 + Math.min(nth, 3), h = at.get(key);
        // The same corner may carry other coordinates on another surface. Then it is another corner, and stays one.
        let v = 1; const before = seams[i];
        for (; h?.t === this.tick && c.flag('seam' + (before ? v < before ? 1 : 0 : 2), g && h.k.some((k, j) => Math.abs(g.waves[i * 2 + j] - k.now) > 40)); v++) { if (v > 64) throw Error('Too many seams'); key = key + '/'; h = at.get(key); }
        if (h?.t === this.tick || v > 1) seams[i] = v;
        if (!h || this.tick - h.t > 1 && !h.k.every(k => k.swing >= 0)) { // New, or out of sight for a while: near where it was, as far off as the corner before it turned out to be.
          const was = h?.k.map(k => k.now), k = [0, 1].map(j => { const p = was ? was[j] + (near?.[j] ?? 0) : i ? uv[i * 2 - 2 + j] : 0; return new Coast(p + 4 * c.int((was ? near ? 'back' : 'again' : 'wave') + j, g && Math.round((g.waves[i * 2 + j] - p) / 4))); });
          if (was) near = k.map((x, j) => x.now - was[j]); if (h) k.forEach((x, j) => { x.seen = h.k[j].seen; x.lost = h.k[j].lost; }); at.set(key, h = { k, t: this.tick });
          const friend = i ? at.get(this.friend) : null; if (friend) k.forEach((x, j) => { x.v = friend.k[j].v; });
        } else if (h.t !== this.tick) { h.k.forEach((k, j) => k.go(c, 'flow' + j, g?.waves[i * 2 + j], 32, 8, this.swings, this.tick, this.tick - h.t)); h.t = this.tick; }
        this.friend = key; uv[i * 2] = h.k[0].now; uv[i * 2 + 1] = h.k[1].now;
      }
    });
    if (n.bend) this.bill('moving corners', () => {
      // By where a corner was: everything that met there still meets.
      const nth = this.#nth(e.t), key = e.t * 8 + Math.min(nth, 7), put = k => { pos = new Int32Array(total * 3); for (let i = 0; i < total; i++) for (let j = 0; j < 3; j++) pos[i * 3 + j] = k[i][j].now; }; let b = this.bends.get(key);
      // A second coat takes its corners from the first, whole. Which first is the same as last time, as a rule.
      const { drawn, order } = this.corners, usual = drawn.get(this.coatOf.get(key)), mine = g && latin(g.bend), first = g && drawn.get('=' + mine);
      if (usual ? c.flag('coat', first === usual) : false) return put(usual.k);
      if (order.length && c.flag('newcoat' + (usual ? 1 : 0), first)) { const is = this.coatAt + 1 + c.int('coatis', first && first.is - this.coatAt - 1), f = order[is]; if (f?.k.length !== total) throw Error('No such coat'); this.coatAt = is; this.coatOf.set(key, f.key); return put(f.k); }
      const me = { key, is: order.length }; order.push(me); drawn.set(key, me); if (g) drawn.set('=' + mine, me); const fresh = !b || this.tick - b.t > 1 && !b.k.every(v => v.t === this.tick || v.t === this.tick - 1 || v.every(k => k.swing >= 0));
      const { at: known, list } = this.corners, name = i => g.bend[i * 3] + ',' + g.bend[i * 3 + 1] + ',' + g.bend[i * 3 + 2], note = (k, i) => { if (k.nth !== this.tick) { k.nth = this.tick; k.is = list.length; list.push(k); } if (g) known.set(name(i), k); };
      if (fresh) {
        const o = b?.k; b = { k: [] };
        for (let i = 0; i < total; i++) { // A corner already met this frame is the same corner from now on.
          const old = g && known.get(name(i));
          if (list.length && c.flag('met', old)) { const is = (this.metAt ?? 0) + 1 + c.int('meet', old && old.is - (this.metAt ?? 0) - 1); this.metAt = is; if (!list[is]) throw Error('No such corner'); b.k.push(list[is]); continue; }
          const p = o ? o[i].map(x => x.now) : i ? b.k[i - 1].map(x => x.now) : this.lastBend ?? [0, 0, 0], k = [0, 1, 2].map(j => new Coast(p[j] + 4 * c.int((o ? 'rebend' : i ? 'bend' : 'bend0') + j, g && Math.round((g.bend[i * 3 + j] - p[j]) / 4))));
          if (o) k.forEach((x, j) => { x.seen = o[i][j].seen; x.lost = o[i][j].lost; }); k.t = this.tick; b.k.push(k); note(k, i);
        }
        this.lastBend = b.k[0].map(x => x.now); this.bends.set(key, b);
      }
      else for (let i = 0; i < total; i++) { const k = b.k[i]; if (k.t !== this.tick) { k.forEach((x, j) => x.go(c, 'bent' + j, g?.bend[i * 3 + j], 14, 5, this.swings, this.tick, this.tick - k.t)); k.t = this.tick; } note(k, i); }
      b.t = this.tick; me.k = b.k; put(b.k);
    });
    let scale = col ? e.v[0] / GRAIN.scale : 0;
    if (this.writing) return;
    if (n.kind === FACING) { const m = this.mv, a = A(EYE), [x, y, z, s] = e.v.slice(-4).map(v => v / 16); pos = new Float64Array(total * 3); grain = 1; for (let i = 0; i < total; i++) { const d = [0, 1, 2].map(k => a[i * 3 + k] / GRAIN.eye * s); [x, y, z].forEach((p, k) => { pos[i * 3 + k] = p + m[k * 4] * d[0] + m[k * 4 + 1] * d[1] + m[k * 4 + 2] * d[2]; }); } }
    for (let p = 1, v = 0; p < shape.length; p += 2) {
      const w = [shape[p] | shape[0] << 8, shape[p + 1]];
      for (let i = 0; i < shape[p + 1]; i++, v++) { for (let k = 0; k < 3; k++) w.push(bits(pos[v * 3 + k] / grain)); if (uv) w.push(bits(uv[v * 2] / GRAIN.uv), bits(uv[v * 2 + 1] / GRAIN.uv)); if (col) for (let k = 0; k < 4; k++) w.push(bits(col[v * 4 + k] / 255 * (k < 3 ? scale : 1))); }
      this.#emit(OP.DRAW, w);
    }
  }
  /**
   * Coordinates that follow from where the eye is: a picture on a dome that goes wherever the eye goes, and may drift.
   * With d from eye to corner, squashed along one axis: uv = drift + M d / |d|. Gives nothing if this is not one.
   */
  #dome(pos, total, want) {
    const { c, tex, mv: m } = this; let s = this.domes.get(tex); if (!s) this.domes.set(tex, s = { tries: 0, now: [] });
    const eye = [0, 1, 2].map(k => -(m[k * 4] * m[12] + m[k * 4 + 1] * m[13] + m[k * 4 + 2] * m[14])), first = s.t !== this.tick;
    if (first) {
      const made = want && (!s.law || s.missed > 2) ? this.#findDome(s) : null; if (want) { s.now = []; s.eye = eye; s.missed = 0; } s.gap = this.tick - s.t; s.t = this.tick;
      if (c.flag('newdome', made)) { const axis = c.below('domeaxis', made?.axis, 3), flat = c.num('domeflat', made?.flat) / 4096; s.law = { axis, flat, M: [0, 1, 2, 3, 4, 5].map(i => c.int('domesize', made?.M[i])) }; s.drift = [new Coast(0), new Coast(0)]; s.gap = 1; }
    }
    if (want && s.now.length < 400) for (let i = 0; i < total; i++) s.now.push([pos[i * 3] / GRAIN.place, pos[i * 3 + 1] / GRAIN.place, pos[i * 3 + 2] / GRAIN.place, want[i * 2], want[i * 2 + 1]]);
    if (!s.law) return null;
    const { axis, flat, M } = s.law, raw = new Float64Array(total * 2);
    for (let i = 0; i < total; i++) { const d = [0, 1, 2].map(k => (pos[i * 3 + k] / GRAIN.place - eye[k]) * (k === axis ? flat : 1)), l = Math.hypot(...d) || 1; for (let k = 0; k < 2; k++) raw[i * 2 + k] = (M[k * 3] * d[0] + M[k * 3 + 1] * d[1] + M[k * 3 + 2] * d[2]) / l; }
    // The picture repeats, so whole turns do not count.
    const whole = x => Math.round(x / GRAIN.uv) * GRAIN.uv;
    if (first) s.drift.forEach((k, j) => { let w; if (want) { w = 0; for (let i = 0; i < total; i++) w += (want[i * 2 + j] - raw[i * 2 + j]) / total; w -= whole(w - k.x - k.v * s.gap); } k.go(c, 'drift' + j, w, 4, 1, this.still, this.tick, s.gap); });
    const o = Int32Array.from(raw, (x, i) => Math.round(x + s.drift[i % 2].x)), turn = want && [0, 1].map(k => whole(want[k] - o[k])), ok = want && o.every((x, i) => near(want[i], x + turn[i % 2], 32));
    if (want && !ok) s.missed++;
    return c.flag('dome', ok) ? o : null;
  }
  /** Writing: does the last frame's sky fit one? Tries each axis and how flat; the rest is least squares. */
  #findDome(s) {
    const { now, eye } = s; if (now.length < 16 || s.tries >= 12) return null; s.tries++;
    const fit = (axis, flat) => {
      const A = Array.from({ length: 4 }, () => new Float64Array(6)), rows = now.map(p => { const d = [0, 1, 2].map(k => (p[k] - eye[k]) * (k === axis ? flat : 1)), l = Math.hypot(...d) || 1; return [d[0] / l, d[1] / l, d[2] / l, 1, p[3], p[4]]; });
      for (const r of rows) for (let i = 0; i < 4; i++) for (let j = 0; j < 6; j++) A[i][j] += r[i] * r[j];
      for (let i = 0; i < 4; i++) { let b = i; for (let r = i + 1; r < 4; r++) if (Math.abs(A[r][i]) > Math.abs(A[b][i])) b = r; [A[i], A[b]] = [A[b], A[i]]; if (Math.abs(A[i][i]) < 1e-7) return null; for (let r = 0; r < 4; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let j = i; j < 6; j++) A[r][j] -= f * A[i][j]; } }
      const x = [4, 5].map(j => [0, 1, 2, 3].map(i => A[i][j] / A[i][i])); let worst = 0; for (const r of rows) for (let k = 0; k < 2; k++) worst = Math.max(worst, Math.abs(x[k][0] * r[0] + x[k][1] * r[1] + x[k][2] * r[2] + x[k][3] - r[4 + k]));
      return { worst, axis, flat: Math.round(flat * 4096), M: [...x[0].slice(0, 3), ...x[1].slice(0, 3)].map(Math.round) };
    };
    let best = null; const go = (a, f) => { const r = fit(a, f); if (r && (!best || r.worst < best.worst)) best = r; };
    for (let a = 0; a < 3; a++) for (let f = .25; f < 8.1; f *= 1.0905077) go(a, f);
    for (let w = 1.05; best && w > 1.0001; w = Math.sqrt(w)) { const { axis, flat } = best; go(axis, flat / 4096 * w); go(axis, flat / 4096 / w); }
    return best && best.worst < 12 && best.M.every(x => Math.abs(x) < 1e6) && best.M.some(x => Math.abs(x) > 64) ? best : null;
  }
  #nth(t) { const k = this.tick * 1 + ':' + t, m = (this.turns?.tick === this.tick ? this.turns : this.turns = { tick: this.tick, at: new Map() }).at, n = m.get(t) ?? 0; m.set(t, n + 1); return n; }
  /** A swarm of dots. Each keeps flying as it was; only ones that stray are mentioned. */
  #dots(n, g, t) {
    const { c } = this, m = this.mv, uv = this.arrays[UV][n.a[UV]], Q = GRAIN.drop, was = this.swarms.get(t) ?? [], now = [];
    let fit; if (g) { // How size grows with distance: the same for every dot, and mostly the same for ever.
      const deep = d => -(m[2] * d.at[0] + m[6] * d.at[1] + m[10] * d.at[2] + m[14]), far = g.dots.map(d => [deep(d), d.a]).sort((a, b) => a[0] - b[0]), old = this.fit;
      if (old && far.every(([z, s]) => near(s, z < old[2] ? old[0] / 1024 : old[0] / 1024 + old[1] / 65536 * z, .06))) fit = old;
      else { const small = far[0][1], up = far.filter(x => x[1] > small * 1.03), a = up[0], b = up.at(-1); let slope = 0, base = small; if (b && b[0] - a[0] > 30) { slope = (b[1] - a[1]) / (b[0] - a[0]); base = a[1] - slope * a[0]; } fit = [Math.round(base * 1024), Math.round(slope * 65536), 20]; }
    }
    this.bill('particles', () => {
      if (!c.flag('fit', fit === this.fit && this.fit)) this.fit = [0, 1, 2].map(i => c.int('fit' + i, fit?.[i])); if (!this.fit) throw Error('No fit');
      const count = c.below('dots', g ? g.dots.length - was.length + 20000 : 0, 60000) - 20000 + was.length; if (count < 0 || count > 40000) throw Error('Bad dots');
      let q = 0, lately = null; const pairs = g && this.#pairs(g.dots, was);
      for (let i = 0; i < count; i++) {
        const d = g?.dots[i]; let skip = -1;
        if (d && i >= pairs.head) { const j = pairs(i, q); if (j >= 0) skip = j - q; }
        if (q < was.length && c.flag('flying' + (lately === null ? 2 : lately), skip >= 0)) {
          lately = 1; q += c.num('gone', skip); const o = was[q++]; if (!o) throw Error('Bad dot'); const e = { age: Math.min(o.age + 1, 9) };
          const [grow, fall] = this.laws[o.law], x = o.x.map((x, k) => x + o.v[k]), miss = d && x.map((x, k) => d.at[k] - x); e.law = o.law; e.since = o.since + 1;
          if (!o.age) { // Its first move tells how fast it goes.
            const unit = this.#fine(x, 1 / 32, 1 / 4) / 2; e.v = x.map((_, k) => c.int('speed' + k, d && Math.round(miss[k] / unit)) * unit); e.x = x.map((v, k) => v + e.v[k]); e.since = 0; if (d) e.real = [o.real[0], d.at];
          } else {
            if (o.age === 1) e.law = this.#law(d, o); // Its second, how that changes.
            const [g, f] = this.laws[e.law]; if (o.age === 1) for (let k = 0; k < 3; k++) { const v = o.first[k]; o.v[k] = v * g + (k === 2 ? f : 0); x[k] = o.x[k] + o.v[k]; if (d) miss[k] = d.at[k] - x[k]; }
            // Silent while nobody could tell: a pixel or so. Behind the eye, nobody can.
            const z = -(m[2] * x[0] + m[6] * x[1] + m[10] * x[2] + m[14]), slack = z < 0 ? 48 : .2 + z / 400;
            if (c.flag('true' + Math.min(o.since, 4), d && miss.every(v => Math.abs(v) <= slack))) { e.x = x; e.v = o.v; }
            else { const unit = 2 ** Math.round(Math.log2(Math.max(.125, slack / 2))), r = x.map((_, k) => c.int('stray' + k, d && Math.round(miss[k] / unit)) * unit); e.x = x.map((v, k) => v + r[k]); e.v = o.v.map((v, k) => v + r[k] / (o.since + 1)); e.since = 0; }
          }
          if (d) { e.true = d.at; e.pace = d.at.map((x, k) => x - o.true[k]); }
          e.first = e.v; const [g2, f2] = this.laws[e.law]; if (o.age) e.v = e.v.map((v, k) => v * g2 + (k === 2 ? f2 : 0));
          const held = o.held ?? 0, beat = o.beat ?? 0, k = c.flag(`tint${Math.min(held, 31)},${beat}`, d && this.tintKeys.get(d.color) === o.color) ? o.color : c.flag('tintnext', d && this.tintNext[o.color] !== undefined && this.tintKeys.get(d.color) === this.tintNext[o.color]) ? this.tintNext[o.color] : this.#tint(d); if (k !== o.color) this.tintNext[o.color] = k; if (this.tint[k] === undefined) throw Error('No tint'); e.color = k; e.held = k === o.color ? held + 1 : 0; e.beat = k === o.color ? beat : Math.min(held + 1, 31); now.push(e);
        } else {
          lately = 0; const l = this.born ?? [0, 0, 0], e = { age: 0 }; const unit = Q * this.#fine(l.map(x => x / Q), .25, 2); this.born = [0, 1, 2].map(k => l[k] + c.int('born' + k, d && Math.round((d.at[k] * Q - l[k]) / unit)) * unit); e.x = this.born.map(x => x / Q); e.v = [0, 0, 0]; e.law = this.lawNow; e.since = 0; if (d) { e.real = [d.at]; e.true = d.at; e.pace = [0, 0, 0]; } e.color = this.#tint(d); now.push(e);
        }
      }
    });
    this.swarms.set(t, now); if (this.writing || !now.length) return;
    const w = [4 | 3 << 8, now.length * 3], [base, slope, cut] = this.fit;
    for (const d of now) {
      const x = d.x, z = -(m[2] * x[0] + m[6] * x[1] + m[10] * x[2] + m[14]), s = base / 1024 + (z < cut ? 0 : slope / 65536 * z), rgba = [0, 1, 2, 3].map(k => bits((this.tint[d.color] >>> k * 8 & 255) / 255));
      for (let j = 0; j < 3; j++) { for (let k = 0; k < 3; k++) w.push(bits(x[k] + (j ? s * m[k * 4 + (j === 1 ? 1 : 0)] : 0))); w.push(bits(uv[j * 2] / GRAIN.uv), bits(uv[j * 2 + 1] / GRAIN.uv), ...rgba); }
    }
    this.#emit(OP.DRAW, w);
  }
  /** How finely to say where something is, by how far off it is. */
  #fine(x, low, high) { const m = this.mv, z = Math.abs(m[2] * x[0] + m[6] * x[1] + m[10] * x[2] + m[14]); return Math.max(low, Math.min(high, 2 ** Math.round(Math.log2(low * (1 + z / 100))))); }
  /** How its speed changes each frame: times this, plus that for falling. A few laws cover every dot there is. */
  #law(d, o) {
    const { c, laws } = this; let id, made;
    if (d) {
      const [p, q] = o.real, v = q.map((x, k) => x - p[k]), w = d.at.map((x, k) => x - q[k]), fits = ([g, f]) => w.every((x, k) => near(x, v[k] * g + (k === 2 ? f : 0), .004 + Math.abs(x) * .002));
      id = fits(laws[this.lawNow]) ? this.lawNow : laws.findIndex(fits);
      if (id < 0) { const k = Math.abs(v[0]) > Math.abs(v[1]) ? 0 : 1, g = Math.round(w[k] / v[k] * 4096) / 4096, f = Math.round((w[2] - g * v[2]) * 4096) / 4096; if (Math.abs(v[k]) > .1 && g > .5 && g < 1.5 && Math.abs(f) < 2 && laws.length < 64) { made = [g, f]; if (!fits(made)) made = null; } if (!made) id = this.lawNow; }
    }
    if (c.flag('samelaw', id === this.lawNow)) return this.lawNow;
    if (c.flag('newlaw', made)) { if (laws.length > 255) throw Error('Too many laws'); laws.push([c.int('grow', made && made[0] * 4096 - 4096) / 4096 + 1, c.int('fall', made && made[1] * 4096) / 4096]); return this.lawNow = laws.length - 1; }
    return this.lawNow = c.below('law', id, laws.length);
  }
  /** Writing: which old dot each new one is. New ones are mostly added together, so what matters is that a whole run lines up. */
  #pairs(dots, was) {
    const miss = (i, j) => { const d = dots[i], o = was[j]; if (!d || !o) return 2; const r = !o.age ? 14 : o.age === 1 ? 4 : 1 + Math.max(Math.abs(o.pace[0]), Math.abs(o.pace[1]), Math.abs(o.pace[2])) * .15, e = Math.max(Math.abs(d.at[0] - o.true[0] - o.pace[0]), Math.abs(d.at[1] - o.true[1] - o.pace[1]), Math.abs(d.at[2] - o.true[2] - o.pace[2])); return e > r ? (o.age || e > r + 80 ? 3 : 1 + (e - r) / 90) : e / r + (this.tint[o.color] === d.color ? 0 : .2); };
    const run = (i, j) => { let s = 0; for (let k = 0; k < 8; k++) s += miss(i + k, j + k); return s; };
    let head = 0, best = Infinity; seek: for (let h = 0; h < dots.length && was.length; h++) for (let j = 0; j < Math.min(was.length, 24); j++) { const s = run(h, j) + j * .02; if (s < best - 1e-9) best = s, head = h; if (best < .8) break seek; }
    if (!was.length) head = dots.length;
    // One whose law is known can be told from any other at once, even when every second one just died.
    const sure = (i, j) => { const d = dots[i], o = was[j]; if (o.age < 2) return false; const [g, f] = this.laws[o.law]; for (let k = 0; k < 3; k++) if (Math.abs(d.at[k] - o.true[k] - o.pace[k] * g - (k === 2 ? f : 0)) > .02 + Math.abs(o.pace[k]) * .004) return false; return true; };
    const f = (i, q) => { for (let j = q; j < was.length && j < q + 2100; j++) if (sure(i, j)) return j; if (miss(i, q) < .2 && miss(i + 1, q + 1) < .5) return q; let at = -1, low = 2.5; for (let j = q; j < was.length && j < q + 1100; j++) if (miss(i, j) < 2) { const s = run(i, j) / 8 + (j - q) * .001; if (s < low) low = s, at = j; } return at; };
    f.head = head; return f;
  }
  #tint(d) { const { c } = this, i = d ? this.tintKeys.get(d.color) : 0; if (c.flag('newtint', i === undefined)) { const v = c.num('color', d?.color) >>> 0; this.tintKeys.set(v, this.tint.length); this.tint.push(v); return this.tint.length - 1; } return c.below('tintis', i, this.tint.length); }
}
