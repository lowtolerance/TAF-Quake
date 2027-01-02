// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// OpenGL 1.x calls to scenes for SCENE3. Grouping works as in reader.mjs. What differs: smaller copies of pictures, real depth
// ranges, and swarms that move by themselves, whose laws are worked out by watching. It knows nothing about any program.
import { Reader } from './reader.mjs';
const FINE = 1024, EXP = -10, CAP = 4096, WAIT = 2, CROWD = 48, WHOLE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], SAME = 0xe4, Z = 15;
const mid = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
const span = a => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const p of a) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[c]); hi[c] = Math.max(hi[c], p[c]); } return { mid: lo.map((v, c) => (v + hi[c]) / 2), wide: lo.map((v, c) => (hi[c] - v) / 2) }; };
const alike = (a, b, part) => a.every((v, c) => Math.abs(v - b[c]) <= part * Math.max(Math.abs(v), Math.abs(b[c])) + 0.02);
// Spread evenly over its box? And does one list follow another?
const even = (a, box, c) => { const s = a.slice().sort((x, y) => x - y), h = box.wide[c]; return h < 0.02 || [0.25, 0.5, 0.75].every(q => Math.abs(s[Math.floor(s.length * q)] - box.mid[c] - (q * 2 - 1) * h) < 0.2 * h); };
const tied = (a, b) => { const n = a.length, x = a.reduce((s, v) => s + v, 0) / n, y = b.reduce((s, v) => s + v, 0) / n; let xy = 0, xx = 1e-9, yy = 1e-9; for (let i = 0; i < n; i++) { xy += (a[i] - x) * (b[i] - y); xx += (a[i] - x) ** 2; yy += (b[i] - y) ** 2; } return xy / Math.sqrt(xx * yy); };
// A depth of 0 to 1 from near to far, where OpenGL counts from -1 to 1.
const lens = P => P.map((v, i) => (i % 4 === 2 ? (v - P[i + 1]) / 2 : v));
export class Reader3 extends Reader {
  constructor({ swarm, bursts = true, ...rest } = {}) { super(rest); Object.assign(this, { S: swarm, bursts, ranged: true, laws3: [{ g: [0, 0, 0], p: [0, 0, 0], uses: 0 }], turns: new Map(), chains: new Map(), glass: [], kinds: new Map(), crowds: [], seeds: 1, shapes3: new Map(), eyes3: new Map(), styles3: new Map(), hosts: [] }); }
  frame(list) { this.news = new Map(this.hosts.map(h => [h, { mesh: h.mesh, births: [], fixes: [] }])); for (const h of this.hosts) h.swarm.step(); return super.frame(list); }

  // Pictures now stand for a different length of time, so everything learned about motion is wrong.
  retime() { this.laws3.length = 1; this.turns.clear(); this.chains.clear(); this.kinds.clear(); this.odd = []; for (const c of this.crowds) c.spoiled = true; for (const d of this.dots) if (d.n >= WAIT) { d.way = 0; d.n = WAIT - 1; d.steps = d.steps.slice(-1); d.whole = false; } }
  // ---- Watching how dots move.
  // The law whose next step fits best, or -1.
  fitting(d) { const [a, b] = d.steps; let best = -1, off = 6e-4; this.laws3.forEach((l, i) => { let e = 0; for (let c = 0; c < 3; c++) e = Math.max(e, Math.abs(a[c] * (1 + l.g[c]) + l.p[c] - b[c])); if (e < off) { off = e; best = i; } }); return best; }
  // Dots that no law fits, looked at together: growth from the widest axis, then whether height has a pull of its own.
  learn(loose) {
    loose = this.odd = [...(this.odd ?? []), ...loose.map(d => ({ steps: d.steps.map(s => s.slice()) }))].filter(d => this.fitting(d) < 0).slice(-3000);
    for (let tries = 0; loose.length >= 3 && tries < 6 && this.laws3.length < 64; tries++) {
      const by = new Map(); for (const d of loose) { const [a, b] = d.steps, c = Math.abs(a[0]) > Math.abs(a[1]) ? 0 : 1; if (Math.abs(a[c]) < 0.2) continue; const g = b[c] / a[c] - 1; if (Math.abs(g) > 0.5) continue; const k = Math.round(g * 250); if (!by.has(k)) by.set(k, []); by.get(k).push([g, d]); }
      const falls = new Map(); for (const d of loose) { const [a, b] = d.steps; if (Math.abs(b[0] - a[0]) > 6e-4 || Math.abs(b[1] - a[1]) > 6e-4) continue; const k = Math.round((b[2] - a[2]) * 1500); if (!falls.has(k)) falls.set(k, []); falls.get(k).push([0, d]); } // those with nothing but a pull
      const group = [...by.values(), ...falls.values()].sort((x, y) => y.length - x.length)[0]; if (!group || group.length < 3) return; const g = mid(group.map(q => q[0])), D = group.map(q => q[1]);
      let law = null, off = 6e-4; for (const gz of [g, 0]) { const p = D.map(d => d.steps[1][2] - d.steps[0][2] * (1 + gz)), m = mid(p), e = mid(p.map(v => Math.abs(v - m))); if (e < off) { off = e; law = { g: [g, g, gz], p: [0, 0, m], uses: 0 }; } }
      if (!law) return; for (let c = 0; c < 3; c++) if (Math.abs(law.g[c]) < 2e-5) law.g[c] = 0; if (Math.abs(law.p[2]) < 1e-4) law.p[2] = 0;
      this.laws3.push(law); const n = this.laws3.length - 1, left = loose.filter(d => this.fitting(d) !== n); if (left.length > loose.length - 3) { this.laws3.pop(); return; } this.note('a law of motion found'); loose = left;
    }
  }
  // What colors follow each other under a law, and for how long each stays.
  turned(m, from, to, ticks) { const k = m + ':' + from; let q = this.turns.get(k); if (!q) this.turns.set(k, q = { n: 0, to: new Map() }); q.n++; let t = q.to.get(to); if (!t) q.to.set(to, t = []); if (t.length < 64) t.push(ticks); if ((q.n & (q.n - 1)) === 0 && q.n > 4) this.chains.clear(); }
  after(m, c) { const q = this.turns.get(m + ':' + c); if (!q || q.n < 6) return null; const [to, t] = [...q.to].sort((a, b) => b[1].length - a[1].length)[0], n = mid(t); return t.length >= Math.min(64, q.n) * 0.85 && t.filter(v => Math.abs(v - n) <= 1).length > t.length * 0.85 && n > 0 ? { to, n } : null; }
  // Motion and colors together, and how far along this color is.
  way(m, c) {
    const k = m + ':' + c; let w = this.chains.get(k); if (w) return w; let first = c; const seen = new Set([c]);
    for (let more = true; more;) { more = false; for (const key of this.turns.keys()) { const at = key.indexOf(':'); if (+key.slice(0, at) !== m) continue; const q = +key.slice(at + 1); if (seen.has(q)) continue; if (this.after(m, q)?.to === first) { first = q; seen.add(q); more = true; break; } } }
    const colors = [], met = new Set(); let age = 0, at = first; for (;;) { met.add(at); const n = this.after(m, at); if (at === c) age = colors.reduce((a, q) => a + q[1], 0); if (!n) { colors.push([at, 0]); break; } colors.push([at, n.n]); if (n.to === -1) break; if (met.has(n.to) || colors.length > 60) { colors.at(-1)[1] = 0; break; } at = n.to; }
    const l = this.laws3[m]; w = { law: this.S.law(l.g.map(v => Math.round(v * 65536)), l.p.map(v => Math.round(v * FINE * 256)), colors), age }; this.chains.set(k, w); return w;
  }
  ahead(d, m) { const l = this.laws3[m], s = d.steps[1] ?? d.steps[0]; return s.map((v, c) => (v * (1 + l.g[c]) + l.p[c]) * FINE * 256); }
  // The triangle's sides, kept until they plainly stop fitting, because a swarm is made for one shape.
  swarm(s, L, pos, uv, col, n) {
    const had = this.sides; if (had) { const M = L.m, off = []; for (let i = 0; i < n * 3; i += 9) { const z = -(pos[i] * M[2] + pos[i + 1] * M[6] + pos[i + 2] * M[10] + M[14]); let e = 0, size = 1e-9; for (let j = 0; j < 2; j++) for (let k = 0; k < 3; k++) { const v = [0, 1, 2].reduce((a, c) => a + (pos[i + 3 + j * 3 + c] - pos[i + c]) * M[c * 4 + k], 0); e += Math.abs(v - had[j][k][0] - had[j][k][1] * z); size += Math.abs(v); } off.push(e / size); } this.fixed = mid(off) < 0.3; }
    const ok = super.swarm(s, L, pos, uv, col, n); if (had && this.fixed) this.sides = had; return ok;
  }
  swarming(w) {
    const now = w.dots, was = this.dots, pair = new Array(now.length), px = w.L.view[0]; let i = was.length - 1;
    const close = (d, o) => { const s = o.steps.at(-1), g = s ? 0.6 + Math.hypot(...s) * 0.5 : 14; for (let c = 0; c < 3; c++) if (!(Math.abs(d.at[c] - o.at[c] - (s ? s[c] : 0)) < g)) return false; return true; };
    for (let j = now.length - 1; j >= 0 && i >= 0; j--) { let k = i; while (k >= 0 && k > i - 2100 && !close(now[j], was[k])) k--; if (k >= 0 && k > i - 2100) { pair[j] = was[k]; i = k - 1; } }
    this.quiet(); const live = new Set(pair.filter(Boolean)); for (const o of was) if (!live.has(o)) this.gone(o);
    const loose = []; this.dots = now.map((d, j) => { const o = pair[j]; if (!o) return { ...d, steps: [], n: 0, since: 0, whole: true, way: -1, host: null, past: [], crowd: null }; const s = d.at.map((v, c) => v - o.at[c]); o.steps = o.steps.length < 2 ? [...o.steps, s] : [o.steps[1], s]; if (o.crowd && !o.n) { o.born = o.at; o.first = s; } o.at = d.at; o.deep = d.deep; o.n++; if (o.color !== d.color) { if (o.whole && o.way >= 0) this.turned(o.way, o.color, d.color, o.since + 1); if (o.crowd) o.past.push([o.color, o.since + 1]); o.color = d.color; o.since = 0; o.whole = true; } else o.since++; if (o.n === WAIT) { o.way = this.fitting(o); if (o.way < 0) loose.push(o); } return o; });
    if (loose.length) { this.learn(loose); for (const d of loose) d.way = Math.max(0, this.fitting(d)); }
    if (this.bursts) this.crowd(w, pair);
    const born = new Map(), [key, home] = this.home(w);
    for (const d of this.dots) {
      if (d.n < WAIT || d.sent) continue; const h = d.host; if (h && !this.holds(d) && (d.over = (d.over ?? 0) + 1) < 4) continue; // its law may end it a moment before the program does
      if (h && this.holds(d)) {
        const s = h.swarm, slack = Math.max(0.25, d.deep / px * 1.25), k = d.slot * 3; let what = 0; const f = { slot: d.slot, move: [], turn: [] };
        for (let c = 0; c < 3; c++) if (Math.abs(s.at[k + c] / 256 / FINE - d.at[c]) > slack) what |= 3;
        if (s.color(d.slot) !== d.color) { if (++d.odd > 2) what |= 4; } else d.odd = 0;
        if (!what) continue; if (what & 3) { const m = this.fitting(d); if (m >= 0 && m !== d.way) { d.way = m; what |= 4; } const v = this.ahead(d, d.way); for (let c = 0; c < 3; c++) { f.move[c] = Math.round(d.at[c] * FINE) - s.place(d.slot, c); f.turn[c] = Math.round((v[c] - s.speed[k + c]) / 2048) * 2048; } }
        if (what & 4) { const q = this.way(d.way, d.color); f.law = q.law; f.age = Math.min(q.law.life - 1, q.age + d.since); d.odd = 0; } f.what = what; this.news.get(h).fixes.push(f); this.S.mend(s, f); continue;
      }
      const t = home(born);
      let taken = born.get(t); if (!taken) { born.set(t, taken = new Map()); t.free = 0; } while (t.swarm.live[t.free]) t.free++; d.slot = t.free++; d.host = t; t.owner[d.slot] = d; d.odd = d.over = 0; const q = this.way(d.way, d.color); taken.set(d, q);
    }
    for (const [h, set] of born) {
      const groups = new Map(); for (const [d, q] of set) { const age = Math.min(q.age + d.since, q.law.life - 1), k = q.law.key; let g = groups.get(k); if (!g) groups.set(k, g = { law: q.law, coarse: [8, 11], dots: [] }); g.dots.push({ slot: d.slot, age, at: d.at.map(v => Math.round(v * FINE)), v: this.ahead(d, d.way) }); }
      for (const g of groups.values()) { g.dots.sort((a, b) => a.slot - b.slot); this.news.get(h).births.push(g); this.S.bear(h.swarm, g); }
    }
    return this.hosts.filter(h => h.swarm.count).map(h => {
      const s = h.swarm, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < s.top; i++) if (s.live[i]) for (let c = 0; c < 3; c++) { const v = s.at[i * 3 + c] / 256 / FINE; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } h.mesh.bounds = [lo, hi];
      return { ...w, own: h.mesh, mats: [w.L.m], art: w.t && this.whole(w.t), prim: 0xffffffff, seq: this.hosts.indexOf(h) };
    });
  }
  quiet() { this.hosts = this.hosts.filter(h => h.swarm.count || (h.idle = (h.idle ?? 0) + 1) < 600 || this.hosts.length < 3); }
  holds(d) { return !!d.host && d.host.owner[d.slot] === d && !!d.host.swarm.live[d.slot]; }
  // A swarm for dots like these, with room.
  home(w) {
    const sides = this.sides.flatMap(q => q.flat()).map(v => Math.round(v * 65536) / 65536), key = w.tex.join() + '/' + sides; return [key, (born, n = 1) => {
      let t = this.hosts.find(q => q.key === key && q.swarm.count + (born?.get(q)?.size ?? 0) + n <= CAP); if (t) return t;
      const uv = [0, 1, 2, 3, 4, 5].map(k => Math.round(w.tex[k] * (k & 1 ? w.t?.h ?? 1 : w.t?.w ?? 1) * 16)), swarm = new this.S.Swarm(CAP, EXP, -4, uv, sides); this.hosts.push(t = { key, swarm, free: 0, owner: [], mesh: { id: 'q' + this.made++, swarm, rev: 0, tris: { length: CAP * 3 } } }); this.news.set(t, { mesh: t.mesh, births: [], fixes: [], fresh: true }); return t;
    }];
  }
  // ---- Bursts: many dots born together. The first of a kind is watched to its end. Later ones are sent as one thing, at once, and nobody follows their dots.
  crowd(w, pair) {
    const runs = []; let run = null; this.dots.forEach((d, j) => { if (pair[j]) { run = null; return; } if (run && [0, 1, 2].every(c => Math.abs(d.at[c] - run[0].at[c]) < 40)) run.push(d); else runs.push(run = [d]); });
    for (const D of runs) {
      if (D.length < CROWD) continue; const look = [...new Set(D.map(d => d.color))].sort((a, b) => a - b).slice(0, 20).join(), box = span(D.map(d => d.at)), known = this.kinds.get(look)?.find(k => alike(k.box.wide, box.wide, 0.15)), crowd = { look, box, n: D.length, start: D.map(d => d.at), left: D.length, all: [], host: null, slots: [], known }; for (const d of D) d.crowd = crowd; this.crowds.push(crowd);
      if (!known || known.odd) continue; const h = this.home(w)[1](null, D.length), s = h.swarm, num = (v, k) => Math.round(v * k), b = { burst: true, seed: (this.seeds = (Math.imul(this.seeds, 69069) + 1) >>> 0), count: D.length, laws: known.laws, at: box.mid.map(v => num(v, FINE)), wide: known.box.wide.map(v => num(v, FINE)), v: known.pace.mid.map(v => num(v, FINE * 256)), fast: known.pace.wide.map(v => num(v, FINE * 256)) };
      const was = s.live.slice(); this.S.bear(s, b); this.news.get(h).births.push(b); crowd.host = h; for (let i = 0; i < s.top; i++) if (s.live[i] && !was[i]) { crowd.slots.push(i); h.owner[i] = crowd; } for (const d of D) d.sent = true; this.note('bursts sent whole');
    }
  }
  // One of a crowd is gone. After the last, either the kind is learned or what is left over there is ended.
  leave(o) {
    const c = o.crowd; o.past.push([o.color, o.since + 1]); c.all.push(o); if (--c.left) return; this.crowds.splice(this.crowds.indexOf(c), 1);
    if (c.host && this.news.has(c.host)) for (const i of c.slots) if (c.host.owner[i] === c && c.host.swarm.live[i]) { const f = { slot: i, what: 8 }; this.news.get(c.host).fixes.push(f); this.S.mend(c.host.swarm, f); }
    const D = c.all.filter(d => d.first && d.way >= 0); if (c.spoiled || D.length < c.n * 0.9) return; const pace = span(D.map(d => d.first)), place = span(D.map(d => d.born));
    if (c.known) { if (!alike(c.known.pace.wide, pace.wide, 0.2) || [0, 1, 2].some(k => Math.abs(c.known.pace.mid[k] - pace.mid[k]) > 0.15 * (pace.wide[k] + 0.2))) c.known.odd = true; return; }
    for (let k = 0; k < 3; k++) { if (!even(D.map(d => d.born[k]), place, k) || !even(D.map(d => d.first[k]), pace, k)) return; if (Math.abs(tied(D.map(d => d.born[k]), D.map(d => d.first[k]))) > 0.15) return; }
    // Each way of moving and changing color that was seen, about as often as it was seen.
    const ways = new Map(); for (const d of D) { const k = d.way + '/' + d.past.join(';'); let q = ways.get(k); if (!q) ways.set(k, q = { d, n: 0 }); q.n++; } const top = [...ways.values()].sort((a, b) => b.n - a.n).slice(0, 48), sum = top.reduce((a, q) => a + q.n, 0), laws = []; if (sum < D.length * 0.8 || top.some(q => q.d.past.length > 60)) return;
    for (const q of top) { const l = this.laws3[q.d.way], it = this.S.law(l.g.map(v => Math.round(v * 65536)), l.p.map(v => Math.round(v * FINE * 256)), q.d.past); for (let n = Math.max(1, Math.floor(q.n / sum * 48)); n-- && laws.length < 64;) laws.push(it); }
    if (!this.kinds.has(c.look)) this.kinds.set(c.look, []); this.kinds.get(c.look).push({ box: c.box, pace, laws, odd: false }); this.note('kinds of burst learned');
  }
  gone(o) { if (o.crowd) this.leave(o); if (o.whole && o.way >= 0) this.turned(o.way, o.color, -1, o.since + 1); if (this.holds(o) && this.news.has(o.host)) { const f = { slot: o.slot, what: 8 }; this.news.get(o.host).fixes.push(f); this.S.mend(o.host.swarm, f); } }

  // ---- In SCENE3's terms.
  eye(L, P, view) { if (!P) return super.eye(L); const k = P.join() + '/' + view.join(); let e = this.eyes3.get(k); if (!e) { if (this.eyes3.size > 4000) this.eyes3.clear(); this.eyes3.set(k, e = { P, view, k }); } return e; }
  shape(m, scale) {
    const k = m.id + '/' + scale; let o = this.shapes3.get(k); if (o) return o; const n = m.n, pos = new Int32Array(n * 3), uv = new Int32Array(n * 2), c = new Uint8Array(n * 4); let tint = false;
    for (let i = 0; i < n; i++) { const v = i * 7; for (let j = 0; j < 3; j++) pos[i * 3 + j] = m.v[v + j]; uv[i * 2] = m.v[v + 3]; uv[i * 2 + 1] = m.v[v + 4]; const q = m.v[v + 5] >>> 0; if (q !== 0xffffffff) tint = true; c[i * 4] = q >>> 24; c[i * 4 + 1] = q >>> 16; c[i * 4 + 2] = q >>> 8; c[i * 4 + 3] = q; }
    if (this.shapes3.size > 20000) this.shapes3.clear(); this.shapes3.set(k, o = { id: k, n, has: (tint ? 2 : 0) | (scale ? 16 : 0), rev: 0, exp: 0, pos, colors: [tint ? c : null, null], node: null, normal: null, uvexp: [scale ? Math.log2(scale) : 0], coords: scale ? [uv] : [], tris: Uint32Array.from(m.tris) }); return o;
  }
  // Every drawing mode this reader makes, as steps. Colors are (bias, subtract, clamp, scale, register).
  style(q) {
    const s = q.s, st = s.stages, fixed = st.flat().includes('flat'), mip = q.art && !q.cut ? { 0x2700: 1, 0x2701: 1, 0x2702: 2, 0x2703: 2 }[q.t?.small ?? 0x2702] ?? 0 : 0, small = !q.t || q.t.small === undefined || q.t.small & 1, wrap = v => (v === 'repeat' ? 1 : 0);
    const key = JSON.stringify([st, s.cut, s.level, s.src, s.dst, s.cmp, s.write, s.smooth, s.cull, q.art && [q.art.wx, q.art.wy], mip, small, q.scissor]); let o = this.styles3.get(key); if (o) return o;
    const C = { zero: 15, tex0: 8, shade: 10, flat: 14, last: 0 }, A = { zero: 7, tex0: 4, shade: 5, flat: 6, last: 0 }, steps = st.map(([a, , c, d, e, , g, h]) => [Z, C[a], C[c], C[d], 7, A[e], A[g], A[h], 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 12, 28, [a, d, e, h].includes('tex0') ? 0 : -1, 0, [a, c, d, e, g, h].includes('shade') ? 0 : 7, SAME, SAME]);
    o = { fixed, text: JSON.stringify({ steps, art: q.art ? [[wrap(q.art.wx), wrap(q.art.wy), s.smooth ? 1 : 0, small ? 1 : 0, mip, 0]] : [], paths: q.art ? [[4, 0]] : [], light: [null, null], cut: s.cut ? [6, s.level, 7, 0, 0] : null, blend: [s.src, s.dst, 0], write: [1, 1], alpha: -1, depth: [[0, 4, 2, 6, 1, 5, 3, 7][s.cmp], s.write ? 1 : 0], cull: s.cull, fog: null, box: q.scissor.map(v => Math.round(v)) }) }; this.styles3.set(key, o); return o;
  }
  scene(all) {
    const draws = [], world = all.find(q => q.L?.deep), at = world?.L.box;
    // OpenGL keeps what was on the glass until something covers it, and SCENE3 starts from nothing, so older pieces are drawn again.
    const rects = all.filter(q => q.rect), dense = a => (a.low ??= a.px.reduce((m, v, i) => (i % 4 === 3 && v < m ? v : m), 255)), firm = q => { const a = q.art ? dense(q.art) : 255; return (!q.s.cut || a >= q.s.level) && (q.s.src === 1 && !q.s.dst || q.s.src === 4 && q.s.dst === 5 && a === 255 && (q.prim & 255) === 255); }; for (const q of rects) q.name ??= q.rect.join() + '/' + q.uv + '/' + q.art?.id + '/' + q.prim + '/' + q.s.src;
    // Covered is counted in squares of eight pixels, from the newest piece back.
    const gx = Math.ceil(this.width / 8), gy = Math.ceil(this.height / 8), full = new Uint8Array(gx * gy), span = (r, wide) => (wide ? [Math.floor(r[0] / 8), Math.floor(r[1] / 8), Math.ceil(r[2] / 8), Math.ceil(r[3] / 8)] : [Math.ceil(r[0] / 8 - 0.01), Math.ceil(r[1] / 8 - 0.01), Math.floor(r[2] / 8 + 0.01), Math.floor(r[3] / 8 + 0.01)]).map((v, i) => Math.max(0, Math.min(i & 1 ? gy : gx, v)));
    const cover = r => { const [a, b, c, d] = span(r, false); for (let y = b; y < d; y++) full.fill(1, y * gx + a, Math.max(y * gx + a, y * gx + c)); }, hidden = r => { const [a, b, c, d] = span(r, true); for (let y = b; y < d; y++) for (let x = a; x < c; x++) if (!full[y * gx + x]) return false; return true; };
    const names = new Set(rects.map(q => q.name)), old = []; for (const q of rects) if (firm(q)) cover(q.rect); if (at) cover(at); if (!this.cleared) for (let i = this.glass.length - 1; i >= 0 && old.length < 2000; i--) { const q = this.glass[i]; if (names.has(q.name) || hidden(q.rect)) continue; old.push(q); names.add(q.name); if (firm(q)) cover(q.rect); } old.reverse(); this.glass = [...old, ...rects];
    const first = all.filter(q => !q.rect && q.rank < 4), rest = all.filter(q => q.rect || q.rank >= 4);
    // Neighbors on the glass that look alike, such as letters, travel as one model that can be moved as a whole.
    const flat = [], alike = (a, b) => a?.rect && b.rect && a.art === b.art && a.prim === b.prim && a.s.src === b.s.src && a.s.dst === b.s.dst && a.s.cut === b.s.cut && a.s.level === b.s.level && String(a.scissor) === String(b.scissor) && !!a.uv === !!b.uv;
    for (const q of [...old, ...rest]) { const last = flat.at(-1); if (q.rect && last?.[0] && alike(last[0], q) && last.length < 2000) last.push(q); else flat.push([q]); }
    for (const g of [...first.map(q => [q]), ...flat]) {
      const q = g[0];
      const y = this.style({ ...q, s: q.rect ? { ...q.s, cull: 0 } : q.s }), c = q.prim; let mesh, eye, mats;
      if (q.rect) {
        const ox = q.rect[0], oy = q.rect[1], v = [], tris = [], k = 16; for (const r of g) { const [x0, y0, x1, y1] = r.rect, u = r.uv, n = v.length / 7; [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].forEach(([x, y]) => v.push(Math.round((x - ox) * k), Math.round((y - oy) * k), 0, u ? Math.round((u[0] + u[2] * (x - x0)) * 32) : 0, u ? Math.round((u[1] + u[5] * (y - y0)) * 32) : 0, -1, 0)); tris.push(n, n + 1, n + 2, n, n + 2, n + 3); }
        mesh = this.shape({ id: 'r' + v.join(), n: v.length / 7, v, tris }, q.uv ? 1 / 32 : 0);
        eye = this.eye(null, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, -0.5, 1], [1, 1, 0, 0, 1, 1]); mats = [WHOLE.map((v, i) => (i < 12 ? v / k : i === 12 ? ox : i === 13 ? oy : v))];
      } else {
        const L = q.L, sky = q.rank === 0, V = q.L.view, P = sky ? L.P.map((v, i) => (i % 4 === 2 ? (i === 14 ? -q.L.view[4] : 0) : v)) : lens(L.P); mats = q.mats;
        // The program's own share of the depth it uses, whichever way round.
        eye = this.eye(null, P, [V[0], -V[1], V[2], V[3], L.part, L.part]); mesh = q.own ?? this.shape(q.mesh, q.art ? q.scale[0] : 0);
      }
      const color = y.fixed ? [...Array(16).fill(0), c >>> 24, c >>> 16 & 255, c >>> 8 & 255, c & 255] : [], [sx, sy] = (q.shift ?? [0, 0]).map(v => Math.round(v * 2) / 2);
      draws.push({ mesh, style: y.text, art: q.art ? [q.art] : [], colors: color, eye, mats, lamps: [], paths: q.art ? [sx || sy ? [1, 0, 0, sx, 0, 1, 0, sy, 0, 0, 0, 1] : (this.plain ??= [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1])] : [], hide: q.hide ?? [] });
    }
    if (this.meshes.size > 6000) this.meshes.clear();
    return { tick: this.tick, back: this.cleared ? (this.cleared.slice(0, 3).reduce((a, v) => a * 256 + Math.round(v * 255), 0) * 256 + 255) >>> 0 : 255, draws, swarms: [...this.news.values()] };
  }
}
