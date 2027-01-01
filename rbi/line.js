// SPDX-License-Identifier: GPL-2.0-or-later
// What travels. One description for both ends: the writer passes what it wants, the reader gets the same back.
// Each end keeps a Line, and both always hold the same numbers.
import { Coder, sound } from './coder.js';

export const LIMIT = { models: 4096, textures: 4096, pics: 2048, sounds: 512, things: 255, parts: 65536, ops: 4000, bytes: 1 << 22 };
export const DEF = { end: 0, space: 1, brush: 2, texture: 3, surf: 4, free: 5, node: 6 };
export const ART = { base: 0, shades: 1, alias: 2, pose: 3, image: 4, light: 5, sound: 6, sprite: 7, frame: 8, pic: 9 };
const f = new Float32Array(1), w = new Int32Array(f.buffer), d = new Float64Array(1), dw = new Int32Array(d.buffer), { fround } = Math;
export const bits = v => { f[0] = v; return w[0]; }, real = v => { w[0] = v; return f[0]; };
const wrap = v => (v + 32768 & 65535) - 32768;

const blank = () => ({ model: 0, x: [0, 0, 0], a: [0, 0, 0], v: [0, 0, 0], u: [0, 0, 0], pose: 0, skin: 0, light: 0, spin: false, shown: false, moved: -9, drift: false });
/** Where a turning item points at this moment, as the game works it out. */
export const spin = t => Math.trunc(fround(100 * t) * (65536 / 360)) & 65535;

export class Line {
  constructor(writing, dt) {
    this.c = new Coder(writing); this.art = new Coder(writing); this.dt = fround(dt);
    this.time = this.server = 0; this.seen = 0; this.tick = 0;
    this.eye = { x: [0, 0, 0], a: [0, 0, 0], v: [0, 0, 0], u: [0, 0, 0] };
    this.shape = Array(6).fill(0); this.here = [-1, 0, 0]; this.things = new Map(); this.held = blank(); this.lights = Array.from({ length: 32 }, () => ({ on: false, x: [0, 0, 0], v: [0, 0, 0], r: 0, dr: 0, low: 0 }));
    this.trails = []; this.next = new Map(); this.ops = new Map(); this.opList = []; this.char = [0, 0]; this.tint = Array(17).fill(0);
    this.spaces = new Map(); this.textures = new Map(); this.models = new Map(); this.images = new Map();
  }

  // ---- small things ----
  /** A place, in 64ths when it is one, or as it is. */
  #place(name, v, near) {
    const { c } = this, n = v * 64, whole = c.flag(name + '?', c.writing && !(Number.isInteger(n) && Math.abs(n) < 2 ** 30));
    return whole ? real(c.word(name + '!', c.writing ? bits(v) : 0)) : (Math.round(near * 64) + c.int(name, c.writing ? n - Math.round(near * 64) : 0)) / 64;
  }
  #clock(t) {
    // The game's clock is one of two things nearly always: the server's, one step on, or its own.
    const { c } = this, a = fround(this.server + this.dt), b = this.time + this.dt, mode = c.num('clock', c.writing ? (t.server === this.server + this.dt && t.time === a ? 0 : t.time === b ? 1 : t.time === this.time ? 2 : 3) : 0);
    if (mode === 0) { this.server += this.dt; this.time = a; } else if (mode === 1) this.time = b; else if (mode === 3) {
      const out = [];
      for (const v of c.writing ? [t.time, t.server] : [0, 0]) { d[0] = v; const lo = c.word('clockraw', dw[0]), hi = c.word('clockraw', dw[1]); dw[0] = lo; dw[1] = hi; out.push(d[0]); }
      [this.time, this.server] = out;
    } else if (mode > 3) throw Error('Bad clock');
    return this.time;
  }

  // ---- parts of the level ----
  /** source: where the writer finds things. sink: what to do with each new one. */
  space(id) { const s = this.spaces.get(id); if (!s) throw Error('Unknown space'); return s; }
  #index(name, i, near, limit) { i = near + this.c.int(name, i - near); if (!(i >= 0 && i < limit)) throw Error('Out of range: ' + name); return i; }
  #plane(s, i, near, source, sink) {
    const { c } = this;
    i = this.#index('plane', i, near, s.n[0]);
    if (!s.planes.has(i)) {
      const p = c.writing ? source.plane(s.id, i) : new Int32Array(6);
      p[4] = c.below('planetype', p[4], 6);
      // Most face along an axis and need no more than how far off they lie.
      if (p[4] < 3) { for (let j = 0; j < 3; j++) p[j] = j === p[4] ? 0x3f800000 : 0; p[5] = 0; } else { for (let j = 0; j < 3; j++) p[j] = c.word('normal' + j, p[j]); p[5] = c.below('sign', p[5], 8); }
      p[3] = bits(this.#place('dist', real(p[3]), 0));
      s.planes.add(i); sink.plane(s.id, i, p);
    }
    return i;
  }
  #node(s, i, source, sink) {
    const { c } = this;
    i = this.#index('node', i, s.at.node, s.n[2]); s.at.node = i;
    if (!s.nodes.has(i)) {
      const p = c.writing ? source.node(s.id, i) : new Int32Array(8);
      let up = -1;
      if (c.flag('root', p[0] < 0) === false) { up = this.#node(s, p[0], source, sink); if (up >= i) throw Error('Bad node'); }
      const plane = this.#plane(s, p[1], s.at.plane, source, sink), first = this.#index('first', p[2], s.at.first, s.n[3] + 1), count = c.below('count', p[3], s.n[3] - first + 1), kids = [];
      s.at.plane = plane; s.at.first = first;
      for (const k of [4, 6]) {
        const kind = c.below('kid', c.writing ? p[k] >= 0 ? 0 : p[k] === -1 || p[k + 1] === -2 ? 1 : 2 : 0, 3);
        // A child comes later in the list, so a walk down always ends.
        if (kind === 0) kids.push(this.#index('kidnode', p[k], i + 1, s.n[2])); else if (kind === 1) kids.push(-1);
        else { s.at.leaf = this.#index('leaf', -1 - p[k], s.at.leaf + 1, s.n[7] + 1); kids.push(-1 - s.at.leaf); }
        if (kind === 0 && kids.at(-1) <= i) throw Error('Bad node');
      }
      s.nodes.add(i); s.at.node = i;
      sink.node(s.id, i, up, plane, first, count, kids[0], kids[1]);
    }
    return i;
  }
  #surf(s, i, source, sink) {
    const { c } = this, q = c.writing ? source.surf(s.id, i) : null;
    i = this.#index('surf', i, s.at.surf + 1, s.n[3]); s.at.surf = i;
    if (s.surfs.has(i)) throw Error('Surface sent twice');
    const node = this.#node(s, q?.node, source, sink), plane = this.#plane(s, q?.plane, s.at.plane, source, sink);
    s.at.plane = plane;
    const t = this.#index('texinfo', q?.texinfo, s.at.texinfo, s.n[1]); s.at.texinfo = t;
    if (!s.texinfo.has(t)) {
      const p = c.writing ? source.texinfo(s.id, t) : { v: new Int32Array(8) };
      for (let j = 0; j < 8; j++) p.v[j] = c.word('vec' + j % 4, p.v[j]);
      p.mip = c.word('mipadjust', p.mip); p.flags = c.below('texflags', p.flags, 256);
      p.texture = this.#index('tex', p.texture, 0, LIMIT.textures); if (!this.textures.has(p.texture)) throw Error('Unknown texture');
      s.texinfo.set(t, p); sink.texinfo(s.id, t, p);
    }
    const o = { id: i, node, plane, texinfo: t, flags: c.below('flags', q?.flags, 64) }, count = c.below('edges', q?.edges.length, 65);
    if (count < 3) throw Error('Bad surface');
    o.first = this.#index('firstedge', q?.first, s.at.first2, s.n[6]); s.at.first2 = o.first + count;
    if (o.first + count > s.n[6]) throw Error('Bad surface');
    o.edges = [];
    const corners = [];
    for (let j = 0; j < count; j++) {
      const g = q?.edges[j], back = c.flag('back', g?.[0] <= 0), e = this.#index('edge', back ? -g?.[0] : g?.[0], s.at.edge + 1, s.n[4]), ends = s.edges.get(e);
      if (!ends) {
        const near = corners.at(-1), pair = [];
        for (let k = 0; k < 2; k++) {
          const v = this.#index('vertex' + k, g?.[1 + k * 2], s.at.vertex + 1, s.n[5]); pair.push(v); s.at.vertex = v;
          if (!s.vertexes.has(v)) {
            const from = s.vertexes.get(pair[0]) ?? near ?? s.at.point, p = g?.[2 + k * 2], now = [0, 1, 2].map(a => this.#place('corner' + k, p?.[a], from[a]));
            s.vertexes.set(v, now); s.at.point = now; sink.vertex(s.id, v, now);
          }
        }
        s.edges.set(e, pair); sink.edge(s.id, e, pair[0], pair[1]);
      }
      s.at.edge = e; o.edges.push(back ? -e : e);
      if (e === 0 && !back) throw Error('Bad edge');
      corners.push(s.vertexes.get(s.edges.get(e)[back ? 1 : 0]));
    }
    // How big it is follows from its corners.
    const box = extent(corners, s.texinfo.get(t).v), same = c.flag('odd', c.writing && box.some((v, j) => v !== q.box[j]));
    o.box = same ? [0, 1, 2, 3].map(j => c.int('box', q?.box[j])) : box;
    if (o.box.some(v => Math.abs(v) > 32767) || o.box[2] < 0 || o.box[3] < 0 || (Math.max(o.box[2], o.box[3]) > 256 && !(o.flags & 52))) throw Error('Bad surface');
    o.lit = c.flag('lit', q?.lit); o.styles = []; o.shade = [];
    for (let j = 0, more = true; j < 4; j++) {
      if (more) more = c.flag('style?' + j, q?.styles[j] !== 255);
      o.styles.push(more ? c.below('style' + j, q?.styles[j], 64) : 255);
      if (more && o.lit) o.shade.push(c.byte('shade', q?.shade[j]));
    }
    s.surfs.set(i, { w: (o.box[2] >> 4) + 1, h: (o.box[3] >> 4) + 1, shade: o.shade, done: !o.lit || !o.shade.length });
    sink.surf(s.id, o);
  }
  /** defs: [kind, ...] in an order where nothing is used before it is there. */
  #defs(defs, source, sink) {
    const { c } = this;
    for (let k = 0; ; k++) {
      const q = defs?.[k] ?? [0], kind = c.below('def', q[0], 7);
      if (kind === DEF.end) return;
      if (kind === DEF.space) {
        const id = c.below('spaceid', q[1], LIMIT.models), n = Array.from({ length: 8 }, (_, j) => c.below('size', q[2]?.[j], j === 6 ? 1 << 20 : 1 << 18)), world = c.flag('world', q[3]);
        if (this.spaces.size > 64 || this.spaces.has(id)) throw Error('Bad space');
        this.spaces.set(id, { id, n, world, planes: new Set(), texinfo: new Map(), nodes: new Set(), surfs: new Map(), edges: new Map(), vertexes: new Map(), at: { node: 0, plane: 0, first: 0, leaf: 0, surf: 0, texinfo: 0, first2: 0, edge: 0, vertex: 0, point: [0, 0, 0] } });
        if (world) { this.things.clear(); this.world = id; }
        sink.space(id, n, world);
      } else if (kind === DEF.free) { const id = c.num('freeid', q[1]); this.space(id); this.spaces.delete(id); for (const [m, o] of this.models) if (o.space === id) this.models.delete(m); sink.free(id); }
      else if (kind === DEF.brush) {
        const id = c.below('model', q[1], LIMIT.models), space = c.num('ofspace', q[2]), s = this.space(space), first = c.below('mfirst', q[3], s.n[3] + 1), count = c.below('mcount', q[4], s.n[3] - first + 1), head = c.below('mhead', q[5], s.n[2]), box = Array.from({ length: 7 }, (_, j) => c.word('mbox', q[6]?.[j]));
        this.models.set(id, { kind: 'brush', space }); sink.brush(id, space, first, count, head, box);
      } else if (kind === DEF.texture) {
        const o = q[1] ?? {}, id = c.below('tid', o.id, LIMIT.textures), t = { id, w: c.below('tw', o.w / 16, 65) * 16, h: c.below('th', o.h / 16, 65) * 16, kind: c.below('tkind', o.kind, 3), color: c.byte('tcolor', o.color), total: c.below('ttotal', o.total, 256) };
        if (!t.w || !t.h || this.textures.has(id) || (t.kind === 2 && (t.w !== 256 || t.h !== 128))) throw Error('Bad texture');
        if (t.total) { t.min = c.num('tmin', o.min); t.max = c.num('tmax', o.max); t.next = c.below('tnext', o.next, LIMIT.textures); }
        t.other = c.below('tother', o.other, LIMIT.textures + 1) - 1;
        this.textures.set(id, t); sink.texture(t);
        for (let j = 0; j < 4; j++) this.images.set('t' + id + '.' + j, { w: t.w >> j, h: t.h >> j, rows: 0, step: 0 });
      } else if (kind === DEF.surf) { const s = this.space(c.num('surfspace', q[1])); this.#surf(s, q[2], source, sink); }
      else { const s = this.space(c.num('surfspace', q[1])); this.#node(s, q[2], source, sink); }
      if (k > LIMIT.parts) throw Error('Too much');
    }
  }

  // ---- what happened ----
  #events(list, sink) {
    const { c } = this;
    for (let k = 0; ; k++) {
      const e = list?.[k], kind = c.below('event', e ? e.kind : 0, 4);
      if (!kind) return;
      if (kind === 1) { // dots
        this.#clock(e ?? {});
        const what = c.below('dots', e?.what, 9), a = e?.a, b = e?.b, o = { what, time: this.time };
        if (what === 8) {
          // A trail goes on from where it stopped, about as far as last time.
          const at = c.writing ? this.trails.findIndex(t => t.end.every((v, j) => v === a[j])) : 0, i = c.below('trail', at + 1, 17) - 1, t = this.trails[i];
          if (i >= 0 && !t) throw Error('Bad trail');
          o.a = t ? t.end : [0, 1, 2].map(j => this.#place('trailfrom' + j, a?.[j], this.eye.x[j] / 64));
          o.b = o.a.map((v, j) => this.#place('trailto' + j, b?.[j], v + (t?.v[j] ?? 0))); o.c = c.byte('trailkind', e?.c);
          if (t) this.trails.splice(i, 1);
          this.trails.unshift({ end: o.b, v: o.b.map((v, j) => Number.isFinite(v - o.a[j]) ? v - o.a[j] : 0) }); if (this.trails.length > 16) this.trails.pop();
        } else if (what !== 1) {
          o.a = [0, 1, 2].map(j => this.#place('dotsat' + j, a?.[j], this.eye.x[j] / 64)); o.b = [0, 0, 0]; o.c = o.d = 0;
          if (what === 5) { o.b = [0, 1, 2].map(j => this.#place('dotsgo', b?.[j], 0)); o.c = c.byte('dotscolor', e?.c); o.d = c.below('dotscount', e?.d, 1025); }
          if (what === 3) { o.c = c.byte('dotscolor', e?.c); o.d = c.byte('dotslength', e?.d); }
        } else { o.a = o.b = [0, 0, 0]; o.c = 0; }
        sink.dots(o);
      } else if (kind === 2) { // a sound
        const what = c.below('sound', e?.what, 4), o = { what, id: 0, who: 0, channel: 0, x: [0, 0, 0], volume: 0, fade: 0, mine: false };
        if (what < 2) {
          o.id = c.below('soundid', e?.id, LIMIT.sounds); o.volume = c.byte('volume', e?.volume); o.fade = real(c.word('fade', c.writing ? bits(e.fade) : 0)); o.mine = c.flag('mine', e?.mine);
          if (!o.mine) o.x = [0, 1, 2].map(j => this.#place('soundat' + j, e?.x[j], this.eye.x[j] / 64));
        }
        if (what === 0 || what === 2) { if (!o.mine) o.who = c.below('who', e?.who, 65536); o.channel = c.int('channel', e?.channel); }
        sink.sound(o);
      } else { // how a lamp flickers
        const i = c.below('lamp', e?.i, 64), n = c.below('lamps', e?.map.length, 64), map = Array.from({ length: n }, (_, j) => c.byte('lampmap', e?.map[j]));
        sink.style(i, map);
      }
      if (k > 20000) throw Error('Too much');
    }
  }

  // ---- the view ----
  // Everything in motion keeps going as it did. Only what went differently is sent.
  #follow(name, now, o, key, speed, step, turns = false) {
    const { c } = this, old = o[key];
    o[key] = old.map((v, j) => { let p = v + step * o[speed][j], n = p + c.int(name + j, c.writing ? turns ? wrap(now[j] - p) : now[j] - p : 0); if (turns) n &= 65535; else if (Math.abs(n) > 2 ** 24) throw Error('Too far'); return n; });
    o[speed] = o[key].map((v, j) => turns ? wrap(v - old[j]) : v - old[j]);
  }
  #thing(e, q, name, from) {
    const { c } = this, fresh = !e.shown && e.moved < 0;
    if (fresh) e.x = from.slice();
    const moved = c.writing && q.x.some((v, j) => v !== e.x[j] + (e.drift ? e.v[j] : 0)), turned = c.writing && !q.spin && q.a.some((v, j) => v !== (e.a[j] + (e.drift ? e.u[j] : 0) & 65535));
    const m = c.num(name + 'mask', c.writing ? (moved ? 1 : 0) | (turned ? 2 : 0) | (q.model !== e.model ? 4 : 0) | (q.pose !== e.pose ? 8 : 0) | (q.skin !== e.skin ? 16 : 0) | (q.light !== e.light ? 32 : 0) | (q.spin !== e.spin ? 64 : 0) : 0), old = e.x, olda = e.a;
    if (m & 64) e.spin = !e.spin;
    if (m & 4) { e.model = c.below(name + 'model', q?.model, LIMIT.models); }
    if (m & 1) this.#follow(name + 'x', q?.x, e, 'x', 'v', e.drift ? 1 : 0); else if (e.drift) e.x = e.x.map((v, j) => v + e.v[j]);
    if (m & 2) this.#follow(name + 'a', q?.a, e, 'a', 'u', e.drift ? 1 : 0, true); else if (e.drift) e.a = e.a.map((v, j) => v + e.u[j] & 65535);
    if (e.spin) e.a = [e.a[0], spin(this.time), e.a[2]];
    e.v = e.x.map((v, j) => v - old[j]); e.u = e.a.map((v, j) => wrap(v - olda[j]));
    if (m & 8) e.pose = e.pose + c.int(name + 'pose', q?.pose - e.pose);
    if (m & 16) e.skin = e.skin + c.int(name + 'skin', q?.skin - e.skin);
    if (m & 32) e.light = e.light + c.int(name + 'light', q?.light - e.light);
    const going = e.v.some(v => v) || (!e.spin && e.u.some(v => v));
    // Steps taken two frames running are a habit. One alone may be a monster's stride, ten times a second.
    e.drift = going && !fresh && e.moved === this.tick - 1;
    if (going) e.moved = this.tick; else if (e.moved < 0) e.moved = 0;
  }
  // Would the reader, left alone, have this right?
  #settled(e, q) {
    if (!e || !e.shown || e.model !== q.model || e.pose !== q.pose || e.skin !== q.skin || e.light !== q.light || e.spin !== q.spin) return false;
    return q.x.every((v, j) => v === e.x[j] + (e.drift ? e.v[j] : 0)) && (q.spin || q.a.every((v, j) => v === (e.a[j] + (e.drift ? e.u[j] : 0) & 65535)));
  }
  /** q.things: what is to be seen. q.gone: what must not be. */
  #view(q) {
    const { c } = this;
    this.tick++;
    this.#clock(q ?? {});
    const shape = c.flag('shape', c.writing && q.shape.some((v, j) => v !== this.shape[j]));
    if (shape) this.shape = this.shape.map((_, j) => c.word('shape' + j, q?.shape[j]));
    const step = fround(this.time - this.seen), odd = c.flag('oddstep', c.writing && bits(step) !== bits(q.step)); this.step = odd ? real(c.word('step', c.writing ? bits(q.step) : 0)) : step; this.seen = this.time;
    if (c.flag('here', c.writing && q.here.some((v, j) => v !== this.here[j]))) this.here = this.here.map((_, j) => c.int('here' + j, q?.here[j]));
    const { eye } = this;
    this.#follow('eyex', q?.x, eye, 'x', 'v', 1); this.#follow('eyea', q?.a, eye, 'a', 'u', 1, true);
    // Things
    const edits = [];
    if (c.writing) {
      for (const t of q.things) if (!this.#settled(this.things.get(t.id), t)) edits.push(t);
      for (const id of q.gone) if (this.things.get(id)?.shown) edits.push({ id, gone: true });
      edits.sort((a, b) => a.id - b.id);
    }
    const n = c.below('edits', edits.length, 600), touched = new Set();
    for (let k = 0, last = -1; k < n; k++) {
      const t = edits[k], id = last + 1 + c.below('id', t?.id - last - 1, 1 << 20), gone = c.flag('gone', t?.gone); last = id; touched.add(id);
      let e = this.things.get(id);
      if (gone) { if (!e) throw Error('Unknown thing'); e.shown = false; e.drift = false; continue; }
      if (!e) { if (this.things.size > 4096) throw Error('Too many things'); this.things.set(id, e = blank()); }
      this.#thing(e, t, 't', eye.x); e.shown = true;
    }
    for (const [id, e] of this.things) if (e.shown && !touched.has(id)) {
      if (e.drift) { e.x = e.x.map((v, j) => v + e.v[j]); e.a = e.a.map((v, j) => v + e.u[j] & 65535); e.moved = this.tick; }
      if (e.spin) e.a = [e.a[0], spin(this.time), e.a[2]];
    }
    // What is in hand goes where the eye goes.
    const { held: h } = this;
    if (c.flag('held', q?.held)) {
      const r = q && { ...q.held, x: q.held.x.map((v, j) => v - q.x[j]), a: q.held.a.map((v, j) => v - q.a[j] & 65535) };
      this.#thing(h, r, 'h', h.x); h.shown = true;
    } else h.shown = false;
    // Lights
    const lit = new Map(q?.lights.map(l => [l.i, l])), changed = [];
    if (c.writing) this.lights.forEach((l, i) => { const now = lit.get(i); if (!now ? l.on : !l.on || now.r !== l.r + l.dr || now.low !== l.low || now.x.some((v, j) => v !== l.x[j] + l.v[j])) changed.push(i); });
    const many = c.below('lights', changed.length, 33), did = new Set();
    for (let k = 0; k < many; k++) {
      const i = c.below('light', changed[k], 32), l = this.lights[i], now = lit.get(i), on = c.flag('lighton', now); did.add(i);
      if (!on) { l.on = false; continue; }
      if (!l.on) { l.x = eye.x.slice(); l.v = [0, 0, 0]; l.r = 0; l.dr = 0; }
      const fresh = !l.on, old = l.r; l.on = true;
      this.#follow('lightx', now?.x, l, 'x', 'v', 1);
      l.r = l.r + l.dr + c.int('lightr', now?.r - l.r - l.dr); l.dr = fresh ? 0 : l.r - old; if (fresh) l.v = [0, 0, 0];
      l.low = c.num('lightlow', now?.low);
    }
    this.lights.forEach((l, i) => { if (l.on && !did.has(i)) { l.x = l.x.map((v, j) => v + l.v[j]); l.r += l.dr; } });
  }

  // ---- the order of drawing ----
  // Screens repeat. After one thing usually comes whatever came after it last time.
  #list(list, pics) {
    const { c } = this, out = [];
    for (let k = 0, last = ''; ; k++) {
      const q = list?.[k], key = q ? q.join() : c.writing ? 'end' : '', guess = this.next.get(last);
      const how = c.below('op', c.writing ? key === guess ? 0 : this.ops.has(key) ? 1 : 2 : 0, 3);
      let op = key;
      if (how === 0) { if (guess === undefined) throw Error('Bad list'); op = guess; } else if (how === 1) { const i = c.below('opagain', this.ops.get(key), this.opList.length); op = this.opList[i]; } else {
        const kind = c.below('opkind', q ? q[0] : 8, 9), at = [0, 8, 8, 8, 0, 0, 0, 0][kind] ?? 0, name = 'op' + kind, o = [kind, 0, 0, 0, 0, 0];
        if (kind === 8) op = 'end'; else {
          if (kind && kind < 7) { const x = this.char[0] + (kind === 1 ? at : 0); o[1] = x + c.int(name + 'x', q?.[1] - x); if (kind !== 4) { o[2] = this.char[1] + c.int(name + 'y', q?.[2] - this.char[1]); this.char = [o[1], o[2]]; } }
          if (kind === 1) o[3] = c.byte('char', q?.[3]); else if (kind === 2 || kind === 3) o[3] = c.num('pic', q?.[3]);
          else if (kind === 5 || kind === 6) { o[3] = c.below('wide', q?.[3], 321); o[4] = c.below('tall', q?.[4], 201); if (kind === 6) o[5] = c.byte('ink', q?.[5]); }
          pics(o); op = o.join();
        }
        if (!this.ops.has(op)) { if (this.opList.length > 65536) throw Error('Too much'); this.ops.set(op, this.opList.length); this.opList.push(op); }
      }
      this.next.set(last, op); last = op;
      if (op === 'end') return out;
      out.push(op.split(',').map(Number));
      if (k > LIMIT.ops) throw Error('Too much');
    }
  }

  // ---- one packet ----
  /**
   * frame: { defs, chunk: { bytes, done } | null, events, view, list, tint }. The reader passes none.
   * source gives the writer what never changes. sink is told of everything, in order.
   */
  code(frame, source, sink, packet) {
    const { c } = this;
    c.start(packet);
    if (c.flag('new', frame?.defs.length)) this.#defs(frame?.defs, source, sink);
    while (c.flag('chunk', frame?.chunks.length)) {
      const q = frame?.chunks.shift(), n = c.below('chunksize', q?.bytes.length, LIMIT.bytes), b = c.raw(q?.bytes, n);
      sink.chunk(b, c.flag('chunkdone', q?.done));
    }
    if (c.flag('events', frame?.events.length)) this.#events(frame?.events, sink);
    if (!c.flag('noview', frame && !frame.view)) { this.#view(frame?.view); sink.view(); }
    sink.list(this.#list(frame?.list, o => sink.op(o)));
    if (c.flag('tint', frame?.tint)) { this.tint = this.tint.map((v, j) => j ? v + c.int('tint' + (j % 4 || 4), frame?.tint[j] - v) : c.word('gamma', frame?.tint[0])); sink.tint(this.tint); }
    return c.end();
  }

  // ---- artwork, one piece at a time ----
  /** o: { kind, ... } from the writer. hold: where pictures live: get(key) gives an array of bytes. */
  piece(o, hold, sink, bytes) {
    const c = this.art;
    c.start(bytes);
    const kind = c.below('kind', o?.kind, 10), r = { kind };
    if (kind === ART.base) { r.data = o?.data ?? new Uint8Array(768); for (let i = 0; i < 768; i++) r.data[i] = r.data[i] = (c.byte('base' + i % 3, r.data[i] - (r.data[i - 3] ?? 0) & 255) + (r.data[i - 3] ?? 0)) & 255; }
    else if (kind === ART.shades) this.#image(c, 'shades', hold.get('shades'), 256, 64, 1, 0, 64, null);
    else if (kind === ART.alias) {
      r.id = c.below('aid', o?.id, LIMIT.models); r.poses = c.below('aposes', o?.poses, 1025); r.skins = c.below('askins', o?.skins, 65);
      const verts = c.below('averts', o?.head[0], 1025), tris = c.below('atris', o?.head[1], 2049), sw = c.below('asw', o?.head[2], 1025), sh = c.below('ash', o?.head[3], 1025), h = r.head = [verts, tris, sw, sh, c.num('aflags', o?.head[4])];
      if (!verts || !tris || !sw || !sh || sw % 4) throw Error('Bad model');
      for (let j = 5; j < 13; j++) h.push(c.word('ahead', o?.head[j]));
      let s = 0, t = 0;
      for (let i = 0, k = 13; i < verts; i++) { h.push(c.flag('seam', o?.head[k++]) ? 32 : 0); h.push(s += c.int('s', o?.head[k++] - s)); h.push(t += c.int('t', o?.head[k++] - t)); if (!(s >= 0 && s < sw && t >= 0 && t < sh)) throw Error('Bad model'); }
      const last = [0, 0, 0];
      for (let i = 0, k = 13 + verts * 3; i < tris; i++) { h.push(c.flag('front', o?.head[k++]) ? 1 : 0); for (let j = 0; j < 3; j++) { const v = last[j] + c.int('tri' + j, o?.head[k++] - last[j]); if (!(v >= 0 && v < verts)) throw Error('Bad model'); h.push(v); last[j] = v; if (j < 2) last[j + 1] = i ? last[j + 1] : v; } }
      r.colors = Array.from({ length: r.skins }, (_, j) => c.byte('acolor', o?.colors[j]));
      this.models.set(r.id, { kind: 'alias', verts, poses: new Map(), count: r.poses, skins: r.skins, last: null, box: null });
      for (let j = 0; j < r.skins; j++) this.images.set(`s${r.id}.${j}`, { w: sw, h: sh, rows: 0, step: 0 });
    } else if (kind === ART.pose) this.#pose(c, o, r, hold);
    else if (kind === ART.image) {
      const key = this.#key(c, o?.key), m = this.images.get(key);
      if (!m || m.full) throw Error('Unknown picture');
      // Coarse first: every fourth pixel, then every second, then all. Each goes a band at a time.
      if (!m.step) m.step = 2 ** c.below('step', Math.log2(o?.step ?? 1), 4);
      const rows = c.below('rows', o?.rows, m.h - m.rows + 1), [t, j] = key.slice(1).split('.').map(Number), up = key[0] === 't' && j < 3 ? this.images.get(`t${t}.${j + 1}`) : null;
      if (!rows) throw Error('Bad picture');
      const hint = up?.full ? hold.get(`t${t}.${j + 1}`) : null;
      this.#image(c, key[0], hold.get(key), m.w, m.h, m.step, m.rows, m.rows + rows, hint, m.started);
      Object.assign(r, { key, from: m.rows, to: m.rows + rows, step: m.step, m });
      m.rows += rows;
      if (m.rows >= m.h) { m.started = true; if (m.step === 1) m.full = true; m.coarse = m.step; m.step >>= 1; m.rows = 0; if (m.full) m.step = -1; }
    } else if (kind === ART.light) {
      const s = this.space(c.num('lspace', o?.space)), i = c.num('lsurf', o?.surf), m = s.surfs.get(i);
      if (!m || m.done) throw Error('Unknown surface');
      r.space = s.id; r.surf = i; this.#light(c, hold.get(`l${s.id}.${i}`), m); m.done = true;
    } else if (kind === ART.sound) {
      // In slices. One sound is finished before the next begins.
      const old = this.clip;
      if (!old) {
        r.id = c.below('sid', o?.id, LIMIT.sounds); r.n = c.below('slen', o?.n, LIMIT.bytes); r.loop = c.int('sloop', o?.loop); r.ambient = c.below('sambient', o?.ambient, 3);
        if (!r.n || r.loop >= r.n) throw Error('Bad sound');
        this.clip = { id: r.id, n: r.n, loop: r.loop, ambient: r.ambient, from: 0, keep: {} };
      }
      const m = this.clip, n = c.below('slice', o?.data.length, m.n - m.from + 1);
      if (!n) throw Error('Bad sound');
      r.fresh = !old; r.data = sound(c, o?.data, n, m.keep); Object.assign(r, { id: m.id, n: m.n, loop: m.loop, ambient: m.ambient, from: m.from });
      m.from += n; if (m.from === m.n) this.clip = null;
    } else if (kind === ART.sprite) { r.id = c.below('aid', o?.id, LIMIT.models); r.frames = c.below('sframes', o?.frames, 257); r.type = c.below('stype', o?.type, 5); r.beam = c.word('sbeam', o?.beam); this.models.set(r.id, { kind: 'sprite', frames: new Set(), count: r.frames }); }
    else if (kind === ART.frame) {
      r.id = c.num('aid', o?.id); r.i = c.num('sframe', o?.i); const m = this.models.get(r.id);
      if (m?.kind !== 'sprite' || r.i >= m.count || m.frames.has(r.i)) throw Error('Bad sprite');
      r.w = c.below('sw', o?.w, 513); r.h = c.below('sh', o?.h, 513); r.edges = [0, 1, 2, 3].map(j => c.word('sedge', o?.edges[j]));
      if (!r.w || !r.h) throw Error('Bad sprite');
      const data = r.data = o?.data ?? new Uint8Array(r.w * r.h); this.#image(c, 'p', data, r.w, r.h, 1, 0, r.h, null); m.frames.add(r.i);
    } else if (kind === ART.pic) {
      r.id = c.below('pid', o?.id, LIMIT.pics); r.w = c.below('pw', o?.w, 321); r.h = c.below('ph', o?.h, 201); r.use = c.below('puse', o?.use, 4);
      if (!r.w || !r.h || this.images.has('p' + r.id) || (r.use === 1 && r.w * r.h < 16384) || (r.use === 2 && r.w * r.h !== 64000)) throw Error('Bad picture');
      r.data = o?.data ?? new Uint8Array(r.w * r.h); this.#image(c, 'p', r.data, r.w, r.h, 1, 0, r.h, null); this.images.set('p' + r.id, { w: r.w, h: r.h, full: true });
    }
    const out = c.end();
    sink?.piece(r);
    return out;
  }
  #key(c, key) {
    const [a, b] = key ? key.slice(1).split('.') : [], t = c.flag('skin', key?.[0] === 's') ? 's' : 't';
    return `${t}${c.num('image' + t, +a)}.${c.num('sub' + t, +b)}`;
  }
  #image(c, name, px, w, h, step, from, to, hint, started = false) {
    const k = new Int32Array(7), set = hint ? 1 : started ? 2 : 0, big = step * 2, at = (x, y) => x >= 0 && y >= 0 && x < w ? px[y * w + x] : 0;
    for (let y = Math.ceil(from / step) * step; y < to; y += step) for (let x = 0; x < w; x += step) {
      const ox = started && x % big !== 0, oy = started && y % big !== 0;
      if (started && !ox && !oy) continue;
      const left = at(x - step, y), up = at(x, y - step), corner = at(x - step, y - step), right = at(x + step, y - step);
      let near = 0, kind = 0;
      if (hint) { const hx = x >> 1, hy = y >> 1; near = hint[hy * (w >> 1) + hx]; kind = 1 + (x & 1) + (y & 1) * 2; } else if (started) {
        const nx = ox && x + step < w ? x + step : ox ? x - step : x, ny = oy && y + step < h ? y + step : oy ? y - step : y;
        near = px[ny * w + nx]; kind = 5 + (ox ? 1 : 0) + (oy ? 2 : 0);
      }
      k[0] = near | kind << 8; k[1] = left | up << 8 | 1 << 24; k[2] = left | near << 8 | 2 << 24; k[3] = up | near << 8 | 3 << 24;
      k[4] = Math.imul(left | up << 8 | near << 16, 0x3d4d51cb) + kind; k[5] = Math.imul(up | right << 8 | corner << 16, 0x1b873593); k[6] = Math.imul(left | up << 8 | corner << 16, 0x6b43a9b5);
      px[y * w + x] = c.guess(name, k, px[y * w + x], set);
    }
  }
  #light(c, px, m) {
    const { w, h } = m, k = new Int32Array(4);
    m.shade.forEach((mean, p) => {
      const o = p * w * h, miss = new Int16Array(w * h);
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        const a = x ? px[o + i - 1] : y ? px[o + i - w] : mean, b = y ? px[o + i - w] : a, q = x && y ? px[o + i - w - 1] : Math.min(a, b), g = Math.max(Math.min(a, b), Math.min(Math.max(a, b), a + b - q));
        const busy = Math.min(15, Math.ceil(Math.log2(1 + Math.abs(a - q) + Math.abs(b - q)) * 2)), e1 = x ? miss[i - 1] : 0, e2 = y ? miss[i - w] : 0;
        k[0] = busy | 1 << 16; k[1] = Math.max(-20, Math.min(20, e1)) + 20 | Math.max(-20, Math.min(20, e2)) + 20 << 8 | 2 << 16; k[2] = busy | g >> 4 << 8 | 3 << 16; k[3] = g | 4 << 16;
        const v = px[o + i] = g + c.guess('light', k, px[o + i] - g & 255, 0, 16) & 255; miss[i] = v - g;
      }
    });
  }
  #pose(c, o, r, hold) {
    r.id = c.num('aid', o?.id); r.pose = c.num('pose', o?.pose);
    const m = this.models.get(r.id);
    if (m?.kind !== 'alias' || r.pose >= m.count || m.poses.has(r.pose)) throw Error('Bad pose');
    const old = m.poses.get(r.pose - 1) ?? m.poses.get(r.pose + 1) ?? m.last, set = old ? 1 : 0, k = new Int32Array(4), b = o?.data ?? new Uint8Array(m.verts * 4);
    r.box = Array.from({ length: 6 }, (_, j) => (m.box?.[j] ?? 0) + c.int('posebox', o?.box[j] - (m.box?.[j] ?? 0)) & 255); m.box = r.box;
    const e = [0, 0, 0, 0], e2 = [0, 0, 0, 0], near = v => Math.max(-40, Math.min(40, v << 24 >> 24)) + 40;
    for (let i = 0; i < m.verts; i++) for (let a = 0; a < 4; a++) {
      const j = i * 4 + a, g = a === 3 ? 0 : old ? old[j] : i ? b[j - 4] : 128, was = a === 3 ? old ? old[j] : 255 : 0;
      if (a < 3) { k[0] = a | near(e[a]) << 2; k[1] = a | near(e[a]) << 2 | near(e2[a]) << 10; k[2] = a | 1 << 20; k[3] = a | near(a ? e[a - 1] : e[2]) << 2 | near(e[a]) << 10 | 2 << 20; } else { k[0] = was | 3 << 20; k[1] = (i ? b[j - 4] : 255) | was << 8 | 4 << 20; k[2] = (i ? b[j - 4] : 255) | 5 << 20; k[3] = 6 << 20; }
      const v = b[j] = g + c.guess('pose' + (a === 3 ? 'n' : ''), k, b[j] - g & 255, set, 18) & 255;
      if (a < 3) { e2[a] = e[a]; e[a] = v - g; } else if (v >= 162) throw Error('Bad pose');
    }
    m.poses.set(r.pose, b); m.last = b; r.data = b;
  }
}

/** How a surface lies on its picture, from its corners. In single steps of 32-bit floats, as the game does it. */
function extent(corners, v) {
  const out = [];
  for (let j = 0; j < 2; j++) {
    const a = [0, 1, 2, 3].map(k => real(v[j * 4 + k]));
    let low = 999999, high = -99999;
    for (const p of corners) { const s = fround(fround(fround(fround(p[0] * a[0]) + fround(p[1] * a[1])) + fround(p[2] * a[2])) + a[3]); if (s < low) low = s; if (s > high) high = s; }
    const from = Math.floor(low / 16), to = Math.ceil(high / 16);
    out[j] = from * 16; out[j + 2] = (to - from) * 16;
  }
  return out;
}
