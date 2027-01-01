// SPDX-License-Identifier: MIT
// Copyright (c) 2026 lowtolerance
// OpenGL 1.x calls to plain scenes for the SCENE2 encoder. It knows OpenGL, and nothing about any program.
// Reader.frame([[op, words], ...]) takes one picture's calls and returns { draws, near, gamma }.
import { createHash } from 'node:crypto';
const OP = Object.fromEntries(`SWAP DRAW TEXIMAGE TEXSUB BIND TEXPARAM TEXENV ENABLE DISABLE BLEND ALPHA DEPTHFUNC DEPTHMASK DEPTHRANGE CULL SHADE POLYMODE HINT VIEWPORT CLEARCOLOR CLEAR DRAWBUFFER
  MATRIXMODE IDENTITY PUSH POP LOADMATRIX MULTMATRIX TRANSLATE SCALE ROTATE FRUSTUM ORTHO COLOR TEXCOORD`.trim().split(/\s+/).map((k, i) => [k, i + 1]));
const UNIT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], FINE = 64, KEEP = 90, CUT_EVERY = 4, POOL = 128;
// As both OpenGL and the scene format store them: row vectors, the left matrix first.
const mul = (a, b) => { const o = new Array(16); for (let r = 0; r < 16; r += 4) for (let c = 0; c < 4; c++) o[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + a[r + 3] * b[12 + c]; return o; };
const sized = (m, k) => m.map((v, i) => (i < 12 ? v * k : v));
const hash = a => createHash('sha1').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('latin1');
const latin = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('latin1');
const words = f => ((Math.round(f[0] * 255) << 24) | (Math.round(f[1] * 255) << 16) | (Math.round(f[2] * 255) << 8) | Math.round(f[3] * 255)) >>> 0;
const clamp = v => Math.max(0, Math.min(1, v));
const BLEND = { 0: 0, 1: 1, 0x300: 2, 0x301: 3, 0x302: 4, 0x303: 5, 0x304: 6, 0x305: 7, 0x306: 2, 0x307: 3 };
const WRAP = { 0x2901: 'repeat', 0x2900: 'edge', 0x812f: 'edge' };

export class Reader {
  textures = new Map(); pictures = new Map(); polys = new Map(); alike = new Map(); batches = new Map(); shown = new Map(); meshes = new Map(); domes = new Map(); pools = []; dots = []; notes = {}; tick = 0; made = 0;
  constructor({ width = 640, height = 480, swarms = true } = {}) {
    this.sparks = swarms;
    this.width = width; this.height = height; this.bound = 0; this.on = new Set(); this.mode = 0x1700; this.stacks = { 0x1700: [UNIT], 0x1701: [UNIT], 0x1702: [UNIT] };
    Object.assign(this, { color: [1, 1, 1, 1], blend: [1, 0], alpha: [0x207, 0], func: 0x201, mask: 1, range: [0, 1], cull: 0x405, smoothShade: true, env: 0x2100, viewport: [0, 0, width, height], back: [0, 0, 0, 0] });
  }
  note(k) { this.notes[k] = (this.notes[k] ?? 0) + 1; }

  // ---- One picture.
  frame(list) {
    this.tick++; this.items = []; this.near = 1; this.first = null; this.used = new Map(); this.turn = { at: -1 }; this.swarms = []; this.skies = new Map(); this.cleared = null;
    for (let i = 0; i < list.length; i++) {
      const [op, w] = list[i];
      if (op !== OP.DRAW) { this.state(op, w); continue; }
      // Pieces drawn one after another with nothing in between are one thing, unless they are plain polygons.
      let j = i + 1; if (w[0] >> 8 & 2) while (list[j]?.[0] === OP.DRAW && list[j][1][0] >> 8 === w[0] >> 8) j++;
      this.draw(list.slice(i, j).map(q => q[1])); i = j - 1;
    }
    return this.finish();
  }
  state(op, w) {
    const f = new Float32Array(w.buffer, w.byteOffset, w.length), top = () => this.stacks[this.mode].at(-1), set = m => { this.stacks[this.mode][this.stacks[this.mode].length - 1] = m; this.both = null; }, by = m => set(mul(m, top()));
    switch (op) {
      case OP.BIND: this.bound = w[0]; break; case OP.ENABLE: this.on.add(w[0]); break; case OP.DISABLE: this.on.delete(w[0]); break;
      case OP.BLEND: this.blend = [w[0], w[1]]; break; case OP.ALPHA: this.alpha = [w[0], f[1]]; break; case OP.DEPTHFUNC: this.func = w[0]; break; case OP.DEPTHMASK: this.mask = w[0]; break;
      case OP.DEPTHRANGE: this.range = [f[0], f[1]]; break; case OP.CULL: this.cull = w[0]; break; case OP.SHADE: this.smoothShade = w[0] === 0x1d01; break; case OP.COLOR: this.color = [...f].map(clamp); break;
      case OP.TEXENV: if (w[1] === 0x2200) this.env = f[2]; break; case OP.VIEWPORT: this.viewport = [...new Int32Array(w)]; break; case OP.CLEARCOLOR: this.back = [...f].map(clamp); break;
      case OP.CLEAR: if (w[0] & 0x4000) { this.items.length = 0; this.cleared = [...this.back]; } break;
      case OP.TEXPARAM: { const t = this.texture(); if (w[1] === 0x2802) t.x = WRAP[f[2]] ?? 'repeat'; else if (w[1] === 0x2803) t.y = WRAP[f[2]] ?? 'repeat'; else if (w[1] === 0x2800) t.smooth = f[2] !== 0x2600; else if (w[1] === 0x2801) t.small = f[2]; break; }
      case OP.TEXIMAGE: case OP.TEXSUB: this.upload(op, w); break;
      case OP.MATRIXMODE: this.mode = w[0]; break; case OP.IDENTITY: set(UNIT); break; case OP.PUSH: this.stacks[this.mode].push(top()); break; case OP.POP: if (this.stacks[this.mode].length > 1) this.stacks[this.mode].pop(); this.both = null; break;
      case OP.LOADMATRIX: set([...f]); break; case OP.MULTMATRIX: by([...f]); break; case OP.TRANSLATE: by([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, f[0], f[1], f[2], 1]); break; case OP.SCALE: by([f[0], 0, 0, 0, 0, f[1], 0, 0, 0, 0, f[2], 0, 0, 0, 0, 1]); break;
      case OP.ROTATE: { let [a, x, y, z] = f; const l = Math.hypot(x, y, z) || 1, c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180), d = 1 - c; x /= l; y /= l; z /= l; by([x * x * d + c, y * x * d + z * s, x * z * d - y * s, 0, x * y * d - z * s, y * y * d + c, y * z * d + x * s, 0, x * z * d + y * s, y * z * d - x * s, z * z * d + c, 0, 0, 0, 0, 1]); break; }
      case OP.FRUSTUM: { const [l, r, b, t, n, z] = f; by([2 * n / (r - l), 0, 0, 0, 0, 2 * n / (t - b), 0, 0, (r + l) / (r - l), (t + b) / (t - b), -(z + n) / (z - n), -1, 0, 0, -2 * z * n / (z - n), 0]); break; }
      case OP.ORTHO: { const [l, r, b, t, n, z] = f; by([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (z - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(z + n) / (z - n), 1]); break; }
    }
  }
  texture(id = this.bound) { let t = this.textures.get(id); if (!t) this.textures.set(id, t = { id, x: 'repeat', y: 'repeat', smooth: true, px: null, version: 0, base: null }); return t; }
  upload(op, w) {
    const t = this.texture(), whole = op === OP.TEXIMAGE, [lv] = w; if (lv) { this.note('smaller copies of a picture'); return; }
    const [x, y, W, H, fmt] = whole ? [0, 0, w[2], w[3], w[4]] : w.subarray(1, 6), b = new Uint8Array(w.buffer, w.byteOffset + 24, w.byteLength - 24), n = { 0x1908: 4, 0x80e1: 4, 0x1907: 3, 0x190a: 2 }[fmt] ?? 1;
    if (whole) { t.inside = w[1]; if (t.w !== W || t.h !== H) t.base = null; t.w = W; t.h = H; t.px = new Uint8Array(W * H * 4); } else if (!t.px) return; else if (t.shared) t.px = t.px.slice();
    t.shared = false; const opaque = [1, 3, 0x1907, 0x1909].includes(t.inside), o = t.px;
    if (!whole || w[5]) for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const i = (r * W + c) * n, k = ((y + r) * t.w + x + c) * 4, v = b[i];
      if (n >= 3) { const s = fmt === 0x80e1 ? 2 : 0; o[k] = b[i + s]; o[k + 1] = b[i + 1]; o[k + 2] = b[i + 2 - s]; o[k + 3] = n === 4 && !opaque ? b[i + 3] : 255; }
      else if (fmt === 0x1906) { o[k] = o[k + 1] = o[k + 2] = 0; o[k + 3] = v; } else { o[k] = o[k + 1] = o[k + 2] = v; o[k + 3] = n === 2 ? b[i + 1] : fmt === 0x8049 ? v : 255; }
    }
    t.version++; t.whole = null;
  }
  picture(px, w, h, x, y) { const id = hash(px) + w + x + y; let p = this.pictures.get(id); if (!p) this.pictures.set(id, p = { id: 'p' + this.made++, w, h, wx: x, wy: y, px }); return p; }
  whole(t) { if (!t.whole) { t.whole = this.picture(t.px, t.w, t.h, t.x, t.y); t.shared = true; } return t.whole; }

  // How things are drawn now. Depth here is nearer or farther, whichever way round the program counts it.
  look(shaded) {
    const on = this.on, tex = on.has(0xde1) && this.texture().px, test = on.has(0xb71), blend = on.has(0xbe2), solid = !tex || this.env === 0x1e01 ? null : this.env, [f0, f1] = this.range, far = f1 < f0;
    let stages; const c = (a, b, k, d, e, f, g, h) => [a, b, k, d, e, f, g, h], z = 'zero';
    const clear = tex && [1, 3, 0x1907, 0x1909].includes(this.texture().inside); // a picture without alpha leaves the color's
    if (tex && !solid) stages = [c(z, z, z, 'tex0', z, z, z, clear ? (shaded ? 'shade' : 'flat') : 'tex0')]; else if (tex) { if (solid !== 0x2100) this.note('texture mode ' + this.env); stages = [c('tex0', z, shaded ? 'shade' : 'flat', z, 'tex0', z, shaded ? 'shade' : 'flat', z)]; if (shaded) stages.push(c('last', z, 'flat', z, 'last', z, 'flat', z)); }
    else stages = [shaded ? c('shade', z, 'flat', z, 'shade', z, 'flat', z) : c(z, z, z, 'flat', z, z, z, 'flat')];
    let cmp = 7; if (test) { const k = this.func - 0x200; cmp = [0, 4, 2, 6, 1, 5, 3, 7][k]; if (far) cmp = [0, 4, 2, 6, 1, 5, 3, 7][cmp]; }
    let cut = null, level = 0;
    if (on.has(0xbc0) && this.alpha[0] !== 0x207) { const more = this.alpha[0] === 0x204, k = more ? Math.floor(this.alpha[1] * 255) + 1 : Math.ceil(this.alpha[1] * 255); if (!more && this.alpha[0] !== 0x206) this.note('alpha test ' + this.alpha[0]); else if (!tex && !shaded) { if (this.color[3] * 255 < k) return null; } else { cut = 'level'; level = Math.min(255, k); if (blend) this.note('cut and blended at once'); } }
    const [a, b] = blend ? this.blend.map(v => BLEND[v] ?? (this.note('blend ' + v), 1)) : [1, 0];
    return { stages, tex: tex ? [0] : [], fog: null, cut, level, src: a, dst: b, cmp, write: test && !!this.mask, smooth: tex ? this.texture().smooth : false, flat: shaded && !this.smoothShade, cull: on.has(0xb44) ? { 0x404: 1, 0x405: 2, 0x408: 3 }[this.cull] : 0, sort: false, second: false };
  }
  // The matrix, the lens and the window. A narrower depth range is the same as being nearer to the eye.
  lens() {
    const mv = this.stacks[0x1700].at(-1), P = this.stacks[0x1701].at(-1), [x, y, w, h] = this.viewport, span = this.range[1] - this.range[0]; if (this.both?.span === span && this.both.x === x && this.both.y === y && this.both.w === w && this.both.h === h) return this.both;
    const deep = P[11] !== 0; if (deep && this.first === null) this.first = span; const part = deep ? Math.min(1, Math.abs(span / this.first)) : 1, k = part < 0.9 && !this.ranged ? part * part / 2 : 1, near = deep ? P[14] / (P[10] - 1) * k : 0.001;
    if (deep) this.near = Math.min(this.near, near * 2);
    const m = k === 1 ? mv : mul(mv, [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0, 0, 0, 1]);
    return this.both = { part, span, x, y, w, h, m, P, key: m.join() + k + (this.ranged ? '/' + part : ''), deep, view: [w / 2, h / 2, x + w / 2, this.height - y - h / 2, near, 0], box: [x, this.height - y - h, x + w, this.height - y] };
  }
  push(item) { this.items.push(item); return item; }

  // ---- What kind of thing is it?
  draw(parts) {
    const flags = parts[0][0] >> 8, mode = parts[0][0] & 255, shaded = !!(flags & 2), s = this.look(shaded); if (!s) return; const L = this.lens(), n = parts.reduce((a, w) => a + w[1], 0);
    const pos = new Float64Array(n * 3), uv = new Float64Array(n * 2), col = shaded ? new Float64Array(n * 4) : null, tris = []; let v = 0;
    for (const w of parts) {
      const f = new Float32Array(w.buffer, w.byteOffset, w.length), m = w[0] & 255, count = w[1], at = v; let k = 2;
      for (let i = 0; i < count; i++, v++) { for (let j = 0; j < 3; j++) pos[v * 3 + j] = f[k++]; if (flags & 1) { uv[v * 2] = f[k++]; uv[v * 2 + 1] = f[k++]; } if (shaded) for (let j = 0; j < 4; j++) col[v * 4 + j] = clamp(f[k++]); }
      // The corner that colors a flat face comes first.
      if (m === 4) for (let i = 2; i < count; i += 3) tris.push(at + i, at + i - 2, at + i - 1); else if (m === 5 || m === 8) for (let i = 2; i < count; i++) tris.push(at + i, at + i - 2 + i % 2, at + i - 1 - i % 2);
      else if (m === 7) for (let i = 3; i < count; i += 4) tris.push(at + i, at + i - 3, at + i - 2, at + i, at + i - 2, at + i - 1); else if (m === 6 || m === 9) for (let i = 2; i < count; i++) tris.push(at + i, at, at + i - 1); else { this.note('drawing mode ' + m); return; }
    }
    if (!L.deep && mode === 7 && n === 4 && !shaded && s.cmp === 7 && this.flat(s, L, pos, uv)) return;
    if (shaded && mode === 4 && parts.length === 1 && n % 3 === 0 && this.swarm(s, L, pos, uv, col, n)) return;
    if (!shaded && L.deep && parts.length === 1 && s.cmp !== 7 && n < 64) return this.wall(s, L, pos, uv, tris, n);
    this.loose(s, L, pos, uv, col, tris, n);
  }
  base(s, L) { const t = s.tex.length ? this.texture() : null; return { s, P: L.P, view: L.view, scissor: L.box, L, prim: words(this.color), t }; }
  // An upright rectangle on the glass.
  flat(s, L, pos, uv) {
    const m = mul(L.m, L.P), at = []; for (let i = 0; i < 4; i++) { const [x, y, z] = pos.subarray(i * 3, i * 3 + 3); at.push([(x * m[0] + y * m[4] + z * m[8] + m[12]) * L.view[0] + L.view[2], L.view[3] - (x * m[1] + y * m[5] + z * m[9] + m[13]) * L.view[1]]); }
    const x0 = Math.min(...at.map(a => a[0])), x1 = Math.max(...at.map(a => a[0])), y0 = Math.min(...at.map(a => a[1])), y1 = Math.max(...at.map(a => a[1])), e = 1e-3, near = (a, b) => Math.abs(a - b) < e, find = (x, y) => at.findIndex(a => near(a[0], x) && near(a[1], y)), a = find(x0, y0), b = find(x1, y0), c = find(x0, y1);
    if (!(x1 > x0 && y1 > y0) || a < 0 || b < 0 || c < 0) return false; const o = this.base(s, L), t = o.t; let u = null;
    if (t) { const U = i => uv[i * 2] * t.w, V = i => uv[i * 2 + 1] * t.h; if (!near(V(a), V(b)) || !near(U(a), U(c))) return false; u = [U(a), V(a), (U(b) - U(a)) / (x1 - x0), 0, 0, (V(c) - V(a)) / (y1 - y0)]; }
    this.push({ ...o, rank: 4, rect: [x0, y0, x1, y1], uv: u, art: t && this.whole(t) }); return true;
  }
  rank(s) { return s.cmp === 7 ? 4 : s.src === 1 && !s.dst ? 1 : !s.src && s.dst === 3 || !s.src && s.dst === 2 || s.src === 2 && !s.dst ? 2 : 3; }
  // Anything else, kept by what it looks like. Its brightest color goes with the drawing, so the same shape in other light is not new.
  loose(s, L, pos, uv, col, tris, n) {
    const o = this.base(s, L), whole = pos.every(v => v === Math.round(v)), k = whole ? 1 : FINE, W = o.t?.w ?? 1, H = o.t?.h ?? 1; let top = [1, 1, 1, 1];
    if (col) { let m = 0, a = 0; for (let i = 0; i < n * 4; i++) if (i % 4 === 3) a = Math.max(a, col[i]); else m = Math.max(m, col[i]); top = [m || 1, m || 1, m || 1, a || 1]; o.prim = words(top); }
    const v = new Int32Array(n * 7), q = new Map(), to = []; let c = 0;
    for (let i = 0; i < n; i++) { const r = [Math.round(pos[i * 3] * k), Math.round(pos[i * 3 + 1] * k), Math.round(pos[i * 3 + 2] * k), Math.round(uv[i * 2] * W * 16), Math.round(uv[i * 2 + 1] * H * 16), col ? words([0, 1, 2, 3].map(j => col[i * 4 + j] / top[j])) : 0xffffffff], key = r.join(); let j = q.get(key); if (j === undefined) { q.set(key, j = c++); v.set([...r, 0], j * 7); } to.push(j); }
    const a = v.slice(0, c * 7), t = tris.map(i => to[i]); for (let i = 0; i < a.length; i++) if ((i % 7 === 3 || i % 7 === 4) && Math.abs(a[i]) > 32767) { this.note('texture coordinates too far out'); return; }
    const id = hash(a) + hash(Int32Array.from(t)); let m = this.meshes.get(id); if (!m) this.meshes.set(id, m = { id: 'm' + this.made++, n: c, v: a, spec: null, tris: t });
    this.push({ ...o, rank: this.rank(s), mesh: m, mats: [sized(L.m, 1 / k)], key: L.key + k, scale: [1 / 16, 1 / 16], art: o.t && this.whole(o.t) });
  }

  // ---- Walls: polygons that stay where they are, in batches that share a material.
  wall(s, L, pos, uv, tris, n) {
    const o = this.base(s, L), t = o.t, key = (t?.id ?? '-') + ':' + latin(pos); let p = this.polys.get(key); if (p) p.again = true; else p = this.bent(t, pos, uv, n);
    if (!p) {
      let whole = true, x = 0, y = 0, z = 0; for (const v of pos) if (v !== Math.round(v)) whole = false;
      for (let i = 0; i < n; i++) { const a = i * 3, b = (i + 1) % n * 3; x += (pos[a + 1] - pos[b + 1]) * (pos[a + 2] + pos[b + 2]); y += (pos[a + 2] - pos[b + 2]) * (pos[a] + pos[b]); z += (pos[a] - pos[b]) * (pos[a + 1] + pos[b + 1]); }
      this.polys.set(key, p = { pos, uv, tris, n, t, k: whole ? 1 : FINE, out: [x, y, z], homes: new Map(), moved: 0 }); if (!whole) { const u = (t?.id ?? '-') + '/' + latin(uv); let o = this.alike.get(u); if (!o) this.alike.set(u, o = []); o.push(p); }
    } else if (t && p.seen !== this.tick) { let off = 0; for (let i = 0; i < n * 2; i++) off = Math.max(off, Math.abs(uv[i] - p.uv[i])); if (off > 1 / 256) { p.moved++; this.note('moving texture coordinates'); t.restless = true; } }
    p.seen = this.tick;
    if (t?.restless) { let f = this.skies.get(t); if (!f) this.skies.set(t, f = []); f.push([pos, uv, n]); if (this.domes.has(t)) p.sky = true; }
    let art = null, cut = null; if (t) { t.base ??= this.whole(t); art = t.base; if (t.version !== p.version) { p.version = t.version; if (this.whole(t) !== t.base) this.changed(p, t); else p.cut = null; } cut = p.cut; }
    this.push({ ...o, rank: this.rank(s), poly: p, art: cut?.art ?? art, cut });
  }
  // A polygon that sways is held still, in the middle of its swing once that is known. Neighbors sway together, so they still meet.
  bent(t, pos, uv, n) {
    const o = this.alike.get((t?.id ?? '-') + '/' + latin(uv)); let p = null, best = 18; if (!o) return null;
    for (const q of o) { if (q.again || q.seen === this.tick || q.n !== n) continue; let far = 0; for (let i = 0; i < n * 3 && far < best; i++) far = Math.max(far, Math.abs(q.pos[i] - pos[i])); if (far < best) { best = far; p = q; } }
    if (!p) return null; this.note('swaying corners'); const b = p.sway ??= { low: p.pos.slice(), high: p.pos.slice(), since: this.tick, n: 0 }; if (b.done) return p; b.n++;
    for (let i = 0; i < n * 3; i++) { b.low[i] = Math.min(b.low[i], pos[i]); b.high[i] = Math.max(b.high[i], pos[i]); }
    if (b.n >= 400) { b.done = true; p.pos = b.low.map((v, i) => (v + b.high[i]) / 2); p.homes = new Map(); p.own = null; } return p;
  }
  // A picture changed under a polygon. If its own part did, it gets that part as a small picture of its own.
  changed(p, t) {
    if (!p.part) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < p.n; i++) { x0 = Math.min(x0, p.uv[i * 2] * t.w); x1 = Math.max(x1, p.uv[i * 2] * t.w); y0 = Math.min(y0, p.uv[i * 2 + 1] * t.h); y1 = Math.max(y1, p.uv[i * 2 + 1] * t.h); } p.part = [Math.floor(x0 - 0.499), Math.floor(y0 - 0.499), Math.ceil(x1 + 0.499), Math.ceil(y1 + 0.499)]; const q = p.part; if (q[0] < 0 || q[1] < 0 || q[2] > t.w || q[3] > t.h) p.part = [0, 0, t.w, t.h]; }
    const [x0, y0, x1, y1] = p.part, w = x1 - x0, h = y1 - y0, old = t.base.px; let same = true; for (let y = y0; same && y < y1; y++) for (let i = (y * t.w + x0) * 4, e = i + w * 4; i < e; i++) if (old[i] !== t.px[i]) { same = false; break; }
    if (same) { p.cut = null; return; } if (p.cut && this.tick - p.cutAt < CUT_EVERY) { p.version = -1; return; }
    const whole = w === t.w && h === t.h, px = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) px.set(t.px.subarray(((y0 + y) * t.w + x0) * 4, ((y0 + y) * t.w + x1) * 4), y * w * 4);
    p.cutAt = this.tick; p.cut = { art: this.picture(px, w, h, whole ? t.x : 'edge', whole ? t.y : 'edge'), x: x0, y: y0 };
  }
  // Corners of some polygons as one mesh.
  join(polys, t, cut) {
    const v = [], tris = []; let n = 0, most = 0; const fine = 64;
    for (const p of polys) { const W = t?.w ?? 1, H = t?.h ?? 1, su = cut ? cut.x : p.uv.reduce((a, x, i) => (i & 1 ? a : Math.min(a, Math.floor(x))), 1e9) * W, sv = cut ? cut.y : p.uv.reduce((a, x, i) => (i & 1 ? Math.min(a, Math.floor(x)) : a), 1e9) * H; for (let i = 0; i < p.n; i++) { const a = (p.uv[i * 2] * W - su) * fine, b = (p.uv[i * 2 + 1] * H - sv) * fine; most = Math.max(most, Math.abs(a), Math.abs(b)); v.push(p.pos[i * 3] * p.k, p.pos[i * 3 + 1] * p.k, p.pos[i * 3 + 2] * p.k, a, b, -1, 0); } for (const q of p.tris) tris.push(q + n); n += p.n; }
    const less = Math.max(0, Math.ceil(Math.log2(Math.max(1, most) / 32767))), g = 2 ** less; return { mesh: { id: 'w' + this.made++, n, v: Int32Array.from(v, (x, i) => (i % 7 === 3 || i % 7 === 4 ? Math.round(x / g) : Math.round(x))), spec: null, tris }, scale: g / fine };
  }
  walls(items) {
    const put = [], fresh = new Map(), lively = new Map(); for (const q of items) { lively.set(q.L.key, (lively.get(q.L.key) ?? 0) + 1); }
    // The matrix most polygons share is the world's. Batches there stay on the list while their polygons cannot be seen.
    const world = [...lively].sort((a, b) => b[1] - a[1])[0]?.[0], now = new Map();
    for (const q of items) {
      const p = q.poly, look = (q.look = JSON.stringify(q.s) + q.scissor), home = look + '/' + q.art?.id; const b = p.homes.get(home);
      if (b) { const k = b.id + '/' + q.L.key; let d = now.get(k); if (!d) now.set(k, d = { b, q, seen: new Set() }); d.seen.add(p); d.q = q; d.at = this.tick; }
      else { const k = home + '/' + q.L.key + '/' + p.k + (q.cut ? '/' + this.polyId(p) : ''); let g = fresh.get(k); if (!g) fresh.set(k, g = { q, home, polys: new Map() }); g.polys.set(p, q); }
    }
    for (const g of fresh.values()) {
      const polys = [...g.polys.keys()], { mesh, scale } = g.q.cut ? (polys[0].own ??= this.join(polys, g.q.t, g.q.cut)) : this.join(polys, g.q.t, null), b = { id: this.made++, mesh, scale, polys, at: [], k: polys[0].k, seq: this.made }; let n = 0;
      for (const p of polys) { b.at.push([n, p.tris.length / 3]); n += p.tris.length / 3; p.homes.set(g.home, b); } now.set(b.id + '/' + g.q.L.key, { b, q: g.q, seen: new Set(polys), at: this.tick });
    }
    let lensNow = null; for (const d of now.values()) if (d.q.L.key === world) lensNow = d.q.L;
    for (const [id, d] of this.shown) if (!now.has(d.b.id + '/' + world) && lensNow && this.tick - d.at < KEEP) now.set(d.b.id + '/' + world, { b: d.b, q: { ...d.q, L: lensNow, P: lensNow.P, view: lensNow.view }, seen: new Set(), at: d.at });
    this.shown = new Map();
    for (const d of now.values()) {
      const { b, q, seen } = d, hide = []; let shown = 0, end = 0;
      if (seen.size < b.polys.length) { const m = mul(sized(q.L.m, 1), q.P), eye = this.eye(q.L); b.polys.forEach((p, i) => { if (seen.has(p)) { shown++; return; } if (this.unseen(p, m, eye, q.s.cull, q.L)) return; const [from, many] = b.at[i]; if (hide.length && from === end) hide[hide.length - 1] += many; else hide.push(from - end, many); end = from + many; }); } else shown = seen.size;
      if (q.L.key === world) this.shown.set(b.id, d); let whole = 0; for (let i = 1; i < hide.length; i += 2) whole += hide[i]; if (whole === b.mesh.tris.length / 3) continue;
      put.push({ ...q, rank: q.rank, seq: b.seq, mesh: b.mesh, mats: [q.mat ?? (q.L['m' + b.k] ??= sized(q.L.m, 1 / b.k))], scale: [b.scale, b.scale], hide, still: true });
    }
    return put;
  }
  polyId(p) { return p.id ??= this.made++; }
  eye(L) { if (L.eye) return L.eye; const m = L.m, d = m[0] * m[0] + m[1] * m[1] + m[2] * m[2]; return L.eye = [0, 4, 8].map(r => -(m[12] * m[r] + m[13] * m[r + 1] + m[14] * m[r + 2]) / d); }
  // Would drawing it change nothing? True when it is out of view or faces away.
  unseen(p, m, eye, cull, L) {
    if (cull) { const d = p.out[0] * (eye[0] - p.pos[0]) + p.out[1] * (eye[1] - p.pos[1]) + p.out[2] * (eye[2] - p.pos[2]); if (cull === 3 || (cull === 1 ? d > 0 : d < 0)) return true; }
    let all = 31; for (let i = 0; i < p.n * 3 && all; i += 3) { const x = p.pos[i], y = p.pos[i + 1], z = p.pos[i + 2], u = x * m[0] + y * m[4] + z * m[8] + m[12], v = x * m[1] + y * m[5] + z * m[9] + m[13], w = x * m[3] + y * m[7] + z * m[11] + m[15]; all &= (u > w ? 1 : 0) | (u < -w ? 2 : 0) | (v > w ? 4 : 0) | (v < -w ? 8 : 0) | (w < L.view[4] ? 16 : 0); } return all !== 0;
  }

  // ---- A picture whose coordinates follow from the direction to the eye, as on a flattened dome.
  dome(t, L) {
    const polys = this.skies.get(t), eye = this.eye(L), at = this.domes.get(t), fit = k => {
      const d = []; for (const [pos, uv, n] of polys) for (let i = 0; i < n; i++) { const x = pos[i * 3] - eye[0], y = pos[i * 3 + 1] - eye[1], z = (pos[i * 3 + 2] - eye[2]) * k, l = Math.hypot(x, y, z); d.push([x / l, y / l, uv[i * 2], uv[i * 2 + 1]]); }
      const r = [0, 1].map(c => { let a = 0, b = 0, aa = 0, ab = 0; for (const q of d) { a += q[c]; b += q[c + 2]; aa += q[c] * q[c]; ab += q[c] * q[c + 2]; } const n = d.length, s = (n * ab - a * b) / (n * aa - a * a); return [s, (b - s * a) / n]; }); let off = 0; for (const q of d) for (let c = 0; c < 2; c++) off = Math.max(off, Math.abs(q[c] * r[c][0] + r[c][1] - q[c + 2])); return { k, r, off, n: d.length };
    };
    if (at) { const f = fit(at.k); if (f.off < 0.02 && f.n > 3) at.shift = f.r.map(q => q[1]); return at; }
    let best = null; for (let k = 1; k <= 5; k += 0.5) { const f = fit(k); if (f.n > 11 && Number.isFinite(f.off) && (!best || f.off < best.off)) best = f; }
    if (!best || best.off > 0.004) return null;
    // A dome so large that walking about does not show.
    const R = 1 << 20, v = [], tris = [], A = 48, B = 12, g = 16; for (let b = 0; b <= B; b++) for (let a = 0; a < A; a++) { const e = -0.25 + (b / B) * (Math.PI / 2 + 0.25), h = a / A * 2 * Math.PI, x = Math.cos(e) * Math.cos(h), y = Math.cos(e) * Math.sin(h), z = Math.sin(e), l = Math.hypot(x, y, z * best.k); v.push(Math.round(x * R), Math.round(y * R), Math.round(z * R), Math.round(x / l * best.r[0][0] * t.w * g), Math.round(y / l * best.r[1][0] * t.h * g), -1, 0); }
    for (let b = 0; b < B; b++) for (let a = 0; a < A; a++) { const p = b * A + a, q = b * A + (a + 1) % A; tris.push(p, q, p + A, q, q + A, p + A); }
    const o = { k: best.k, shift: best.r.map(q => q[1]), mesh: { id: 'd' + this.made++, n: v.length / 7, v: Int32Array.from(v), spec: null, tris }, g }; this.domes.set(t, o); this.note('dome found, flattened ' + best.k + ' times'); return o;
  }

  // ---- Swarms: many small triangles, alike but for place and color, that face the eye.
  swarm(s, L, pos, uv, col, n) {
    for (let i = 6; i < n * 2; i++) if (uv[i] !== uv[i % 6]) return false; const m = n / 3, M = L.m, turn = d => [0, 1, 2].map(k => d[0] * M[k] + d[1] * M[4 + k] + d[2] * M[8 + k]), dots = [], sides = [[], []];
    for (let i = 0; i < m; i++) { const a = i * 9, x = pos[a], y = pos[a + 1], z = pos[a + 2], deep = -(x * M[2] + y * M[6] + z * M[10] + M[14]); dots.push({ at: [x, y, z], deep, color: words(col.subarray(i * 12, i * 12 + 4)) }); for (let j = 0; j < 2; j++) sides[j].push([deep, ...turn([pos[a + 3 + j * 3] - x, pos[a + 4 + j * 3] - y, pos[a + 5 + j * 3] - z])]); }
    // Each side as the eye sees it: so much, and so much more with distance.
    const law = sides.map(q => { const o = []; for (let c = 1; c < 4; c++) { let a = 0, b = 0, aa = 0, ab = 0; for (const r of q) { a += r[0]; b += r[c]; aa += r[0] * r[0]; ab += r[0] * r[c]; } const D = q.length * aa - a * a, k = q.length > 3 && D > 1 ? (q.length * ab - a * b) / D : this.sides?.[sides.indexOf(q)]?.[c - 1]?.[1] ?? 0; o.push([(b - k * a) / q.length, k]); } return o; });
    if (this.sides && this.sides.every((q, j) => q.every((r, c) => Math.abs(r[0] - law[j][c][0]) < 0.3 && Math.abs(r[1] - law[j][c][1]) < 4e-4))) { /* as before */ } else if (!this.sides || m > 3) this.sides = law;
    this.swarms.push({ ...this.base(s, L), dots, tex: [...uv.subarray(0, 6)], rank: this.rank(s), at: this.items.length }); return true;
  }
  swarming(w) {
    // Who is who: the same order as last time, with some gone and some new.
    const now = w.dots, was = this.dots, px = w.L.view[0], put = []; let i = was.length - 1; const pair = new Array(now.length);
    const close = (d, o) => { const g = o.first ? 14 : 1 + Math.hypot(...o.step) * 0.6; return Math.abs(d.at[0] - o.at[0] - o.step[0]) < g && Math.abs(d.at[1] - o.at[1] - o.step[1]) < g && Math.abs(d.at[2] - o.at[2] - o.step[2]) < g + 1; };
    for (let j = now.length - 1; j >= 0 && i >= 0; j--) { let k = i; while (k >= 0 && k > i - 400 && !close(now[j], was[k])) k--; if (k >= 0 && k > i - 400) { pair[j] = was[k]; i = k - 1; } }
    const live = new Set(pair.filter(Boolean)); for (const o of was) if (!live.has(o)) { o.pool.color[o.slot] = 0; o.pool.free.push(o.slot); o.pool.dirty = true; }
    this.dots = now.map((d, j) => { const o = pair[j]; if (o) { o.step = d.at.map((v, k) => v - o.at[k]); o.first = false; o.at = d.at; o.deep = d.deep; if (o.pool.color[o.slot] !== d.color) { o.pool.color[o.slot] = d.color; } return o; } let p = this.pools.find(q => q.free.length && q.tex.join() === w.tex.join()); if (!p) this.pools.push(p = { color: new Uint32Array(POOL), free: Array.from({ length: POOL }, (_, n) => POOL - 1 - n), at: new Int32Array(POOL * 3), old: new Int32Array(POOL * 3), tex: w.tex, mesh: null, id: this.made++ }); const slot = p.free.pop(); p.color[slot] = d.color; return { ...d, step: [0, 0, 0], pool: p, slot, young: true, first: true }; });
    for (const p of this.pools) { p.want = null; } for (const d of this.dots) (d.pool.want ??= []).push(d);
    for (const p of this.pools) {
      if (!p.want) continue; const next = new Int32Array(POOL * 3); for (let k = 0; k < POOL * 3; k++) next[k] = 2 * p.at[k] - p.old[k];
      // Left alone until it strays by about a pixel.
      for (const d of p.want) { const slack = Math.max(0.25, d.deep / px * 1.25) * FINE; for (let k = 0; k < 3; k++) { const g = d.slot * 3 + k, v = Math.round(d.at[k] * FINE); if (d.young || Math.abs(next[g] - v) > slack) next[g] = v; } d.young = false; }
      for (let k = 0; k < next.length; k++) if (Math.abs(next[k]) > 1 << 25) next[k] = p.at[k];
      const v = new Int32Array(POOL * 21), W = w.t?.w ?? 1, H = w.t?.h ?? 1; for (let n = 0; n < POOL; n++) for (let c = 0; c < 3; c++) { const g = (n * 3 + c) * 7; v[g] = next[n * 3]; v[g + 1] = next[n * 3 + 1]; v[g + 2] = next[n * 3 + 2]; v[g + 3] = Math.round(p.tex[c * 2] * W * 16); v[g + 4] = Math.round(p.tex[c * 2 + 1] * H * 16); v[g + 5] = p.color[n]; v[g + 6] = c; }
      const moved = next.some((x, k) => x !== p.at[k]); if (!p.mesh) { p.mesh = { id: 's' + p.id, n: POOL * 3, v, spec: null, rev: 0, tris: Array.from({ length: POOL * 3 }, (_, n) => n) }; p.old = next.slice(); p.at = next; } else { p.mesh.v = v; p.mesh.rev++; if (moved) { p.old = p.at; p.at = next; } p.mesh.bounds = null; }
      const M = w.L.m, side = q => mul(M, [1, 0, 0, 0, 0, 1, 0, 0, -q[0][1], -q[1][1], 1 - q[2][1], 0, q[0][0], q[1][0], q[2][0], 1]); w.nodes ??= [M, side(this.sides[0]), side(this.sides[1])].map(m => sized(m, 1 / FINE));
      // Free places sit wherever they stopped; only live ones count toward the size of the whole.
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const d of p.want) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], next[d.slot * 3 + k]); hi[k] = Math.max(hi[k], next[d.slot * 3 + k]); } p.mesh.bounds = [lo, hi];
      put.push({ ...w, mesh: p.mesh, mats: w.nodes, scale: [1 / 16, 1 / 16], art: w.t && this.whole(w.t), prim: 0xffffffff, seq: p.id });
    }
    return put;
  }

  // ---- Everything in an order the client can keep from one picture to the next.
  finish() {
    const walls = [], rest = []; this.items.forEach((q, i) => { q.seq ??= i; (q.poly ? walls : rest).push(q); }); const skies = [];
    for (const t of this.skies.keys()) { const L = walls.find(q => q.t === t)?.L; if (L) this.dome(t, L); }
    const hidden = { stages: [['zero', 'zero', 'zero', 'zero', 'zero', 'zero', 'zero', 'zero']], tex: [], src: 0, dst: 1 }, keep = [];
    for (const q of walls) {
      const d = q.t && this.domes.get(q.t); if (!d) { keep.push(q); continue; }
      if (!skies.some(o => o.t === q.t)) { const size = [q.t.w, q.t.h], snap = (v, n) => { const r = ((v % 1) + 1) % 1 * n; return Math.round(r * 4) / 4; }; skies.push({ ...q, poly: null, rank: 0, seq: skies.length, s: { ...q.s, cmp: 7, write: false, cull: 0 }, mesh: d.mesh, mats: [q.L.m], view: (q.L.dome ??= [...q.L.view.slice(0, 4), q.L.view[4] * 2, 0]), scale: [1 / d.g, 1 / d.g], shift: d.shift.map((v, c) => snap(v, size[c])) }); }
      // The polygons themselves only hide what is behind them.
      if (q.s.write) keep.push({ ...q, s: { ...q.s, ...hidden, cut: null, level: 0, smooth: false }, t: null, art: null, rank: 1 });
    }
    if (!this.sparks) this.swarms = []; const swarms = this.swarms.flatMap(w => this.swarming(w)); if (!this.swarms.length && this.dots.length) { for (const o of this.dots) this.gone(o); this.dots = []; }
    const all = [...skies, ...this.walls(keep), ...rest, ...swarms].sort((a, b) => a.rank - b.rank || (a.still ? 0 : 1) - (b.still ? 0 : 1) || a.seq - b.seq), draws = [];
    const plain = { stages: [['zero', 'zero', 'zero', 'flat', 'zero', 'zero', 'zero', 'flat']], tex: [], fog: null, cut: null, level: 0, src: 1, dst: 0, cmp: 7, write: false, smooth: false, flat: false, cull: 0, sort: false, second: false }, common = { env: 0xffffffff, primf: 0, fog: 0, blend: 0 };
    if (this.cleared) draws.push({ ...common, rect: [0, 0, this.width, this.height], uv: null, s: plain, place: [], art: [], prim: words(this.cleared), scissor: [0, 0, this.width, this.height] });
    return this.scene(all, draws, common);
  }
  gone(o) { o.pool.color[o.slot] = 0; o.pool.free.push(o.slot); }
  scene(all, draws, common) {
    for (const q of all) {
      const d = { ...common, s: q.s, prim: q.s.stages.flat().includes('flat') ? q.prim : 0xffffffff, scissor: q.scissor, place: q.art ? [[1, 1, ...(q.shift ?? [0, 0])]] : [], art: q.art ? [q.art] : [] };
      if (q.rect) draws.push({ ...d, rect: q.rect, uv: q.uv }); else draws.push({ ...d, mesh: q.mesh, mats: q.mats, P: q.P, view: q.view, scale: q.art ? q.scale : [1, 1], fogz: null, hide: q.hide ?? [] });
    }
    if (this.meshes.size > 6000) this.meshes.clear(); if (this.pictures.size > 6000) { this.pictures.clear(); for (const t of this.textures.values()) if (t.base) t.whole = null; }
    return { tick: this.tick, width: this.width, height: this.height, near: this.near, gamma: 0, draws, fog: null };
  }
}
