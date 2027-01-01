// SPDX-License-Identifier: GPL-2.0-or-later
// Server half: what Quake drew this step in, one small packet out.
import { ART, DEF, Line, bits, real, spin } from './line.js';

const LOG = { time: 1, part: 2, style: 3, view: 4, draw: 5, tint: 6, level: 7, sound: 8 };
const SKINS = 16, POSES = 512, RATE = 11025, nothing = new Proxy({}, { get: () => () => {} });
const d = new Float64Array(1), dw = new Int32Array(d.buffer);

/** A sound file as signed 8-bit samples, 11,025 a second, as the game's own default mixes them. */
export function wave(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = i => String.fromCharCode(...b.subarray(i, i + 4));
  if (b.length < 44 || tag(0) !== 'RIFF') return null;
  let rate, wide, channels, data, loop = -1, end = 0;
  for (let i = 12; i + 8 <= b.length;) {
    const t = tag(i), n = v.getUint32(i + 4, true), at = i + 8;
    if (t === 'fmt ') { channels = v.getUint16(at + 2, true); rate = v.getUint32(at + 4, true); wide = v.getUint16(at + 14, true) / 8; } else if (t === 'data') data = [at, Math.min(n, b.length - at)];
    else if (t === 'cue ' && n >= 28) loop = v.getUint32(at + 24, true); else if (t === 'LIST' && loop >= 0 && n >= 32 && tag(at + 20) === 'mark') end = loop + v.getUint32(at + 16, true);
    i = at + n + (n & 1);
  }
  if (!data || channels !== 1 || !(wide === 1 || wide === 2)) return null;
  const count = end || Math.floor(data[1] / wide), step = rate / RATE, n = Math.floor(count / step), out = new Int8Array(n), from = Math.round(step * 256);
  for (let i = 0; i < n; i++) { const k = Math.min(count - 1, i * from >> 8); out[i] = wide === 2 ? v.getInt16(data[0] + k * 2, true) >> 8 : b[data[0] + k] - 128; }
  return n ? { data: out, loop: loop < 0 ? -1 : Math.min(n - 1, Math.floor(loop / step)) } : null;
}

export class Host {
  #models = new Map(); #names = new Map(); #free = []; #top = 0; #spaces = new Map(); #world = null;
  #tex = new Map(); #texNames = new Map(); #poses = new Map(); #skins = new Map(); #pics = new Map(); #clips = new Map();
  #ids = new Map(); #sending = null; #turn = 0; #pix = new Map(); #missing = new Set(); #lost = false; #shown = null;
  /** quake: the running game. paks: its files, for sounds. */
  constructor({ quake, paks, fps = quake.fps }) {
    Object.assign(this, { quake, paks }); this.line = new Line(true, 1 / fps); this.stats = { art: {}, defs: 0 };
    const part = (...a) => quake.part(...a);
    this.source = {
      plane: (s, i) => part('plane', this.#server(s), i), node: (s, i) => part('node', this.#server(s), i),
      texinfo: (s, i) => { const p = part('texinfo', this.#server(s), i); return { v: p.subarray(0, 8), mip: p[8], texture: this.#texture(p[9]).id, flags: p[10] }; },
      surf: (s, i) => this.#surf(this.#server(s), i),
    };
    this.hold = { get: k => this.#pix.get(k) };
    this.#pix.set('shades', null);
  }
  #server(space) { for (const [m, o] of this.#spaces) if (o.id === space) return m; throw Error('Unknown space'); }
  #surf(m, i) {
    const p = this.quake.part('surf', m, i), edges = [];
    for (let k = 15; k < p.length; k += 9) edges.push([p[k], p[k + 1], [real(p[k + 2]), real(p[k + 3]), real(p[k + 4])], p[k + 5], [real(p[k + 6]), real(p[k + 7]), real(p[k + 8])]]);
    const styles = [...p.subarray(8, 12)], n = ((p[6] >> 4) + 1) * ((p[7] >> 4) + 1), shade = [];
    let maps = 0; while (maps < 4 && styles[maps] !== 255) maps++;
    for (let j = maps; j < 4; j++) styles[j] = 255;
    // Sky and liquids light themselves.
    const light = p[12] && !(p[2] & 52) ? this.quake.bytes(p[12], n * maps) : null;
    if (light) for (let j = 0; j < maps; j++) { let t = 0; for (let k = 0; k < n; k++) t += light[j * n + k]; shade.push(Math.round(t / n)); }
    return { node: p[0], plane: p[1], flags: p[2], texinfo: p[3], box: [p[4], p[5], p[6], p[7]], styles, lit: !!light, shade, first: p[13], edges, light };
  }

  // ---- what the client calls things ----
  #newId() { return this.#free.pop() ?? this.#top++; }
  #average(px) {
    const n = Array(256).fill(0), p = this.quake.bytes(this.quake.x.taf_palette(), 768); let r = 0, g = 0, b = 0, best = 0, near = 1e9;
    for (const c of px) n[c]++;
    n.forEach((k, i) => { r += p[i * 3] * k; g += p[i * 3 + 1] * k; b += p[i * 3 + 2] * k; });
    for (let i = 0; i < 224; i++) { const q = (p[i * 3] - r / px.length) ** 2 + (p[i * 3 + 1] - g / px.length) ** 2 + (p[i * 3 + 2] - b / px.length) ** 2; if (q < near) { near = q; best = i; } }
    return best;
  }
  /** A texture, and the ones it takes turns with. The same one in the next level is known already. */
  #texture(at) {
    const old = this.#tex.get(at);
    if (old) return old;
    const q = this.quake, p = q.part('texture', at), [name, w, h] = [q.text(p[0]), p[1], p[2]], px = [0, 1, 2, 3].map(j => q.bytes(p[8 + j], (w >> j) * (h >> j)).slice());
    let sum = 0; for (const b of px[0]) sum = Math.imul(sum, 31) + b | 0;
    const key = `${name} ${w} ${h} ${sum}`, was = this.#texNames.get(key);
    if (was) { this.#tex.set(at, was); return was; }
    const t = { id: this.#texNames.size, w, h, kind: /^sky/i.test(name) ? 2 : name[0] === '*' ? 1 : 0, color: this.#average(px[2]), total: p[3], min: p[4], max: p[5], other: 0 };
    this.#tex.set(at, t); this.#texNames.set(key, t);
    px.forEach((b, j) => this.#pix.set(`t${t.id}.${j}`, b));
    this.fresh.push(t);
    if (t.total) t.next = this.#texture(p[6]).id;
    if (p[7]) t.other = this.#texture(p[7]).id + 1;
    return t;
  }
  #space(m) {
    let s = this.#spaces.get(m);
    if (!s) {
      const p = this.quake.part('model', m);
      this.#spaces.set(m, s = { id: this.#newId(), n: [p[13], p[14], p[15], p[16], p[17], p[18], p[19], p[20]] });
      this.defs.push([DEF.space, s.id, s.n, m === this.#world]);
    }
    return s;
  }
  // What a server model is to the client: { id, kind }. Alias models and sprites outlive a level.
  #model(m) {
    const had = this.#models.get(m);
    if (had) return had;
    const p = this.quake.part('model', m), name = this.quake.text(p[0]), kind = ['brush', 'sprite', 'alias'][p[1]];
    let o = this.#names.get(name);
    if (kind === 'brush') {
      const inside = name[0] === '*', owner = inside ? this.#world : m, s = this.#space(owner);
      o = { kind, id: inside ? this.#newId() : s.id };
      this.defs.push([DEF.brush, o.id, s.id, p[10], p[11], inside ? p[12] : 0, p.slice(3, 10)]);
    } else if (!o) {
      this.#names.set(name, o = { kind, id: this.#newId(), m, name, poses: new Map(), skins: new Map(), frames: new Map() });
      if (kind === 'alias') { const a = this.quake.part('alias', m); o.w = a[2]; o.h = a[3]; o.verts = a[0]; o.tris = a[1]; o.size = Math.hypot(...[7, 8, 9].map(j => real(a[j]) * 255)) / 3; }
    }
    o.m = m; this.#models.set(m, o);
    return o;
  }
  #freed = [];
  #level(m) {
    for (const s of this.#spaces.values()) { this.defs.push([DEF.free, s.id]); this.#freed.push(s.id); }
    for (const o of this.#models.values()) if (o.kind === 'brush' && ![...this.#spaces.values()].some(s => s.id === o.id)) this.#freed.push(o.id);
    this.#spaces.clear(); this.#models.clear(); this.#tex.clear(); this.#ids.clear(); this.#world = m; this.#space(m);
    if (this.#sending?.level) this.#sending.stale = true;
  }

  // ---- pictures on the flat screen ----
  #pic(raw, use = 0) {
    const key = use === 1 ? 'chars' : raw;
    let p = this.#pics.get(key);
    if (!p) {
      const q = this.quake, at = use === 1 ? 0 : q.x.taf_pic(raw), [w, h] = use === 1 ? [128, 128] : q.ints(at, 2), data = q.bytes(use === 1 ? q.x.taf_chars() : at + 8, w * h).slice();
      this.#pics.set(key, p = { id: this.#pics.size, w, h, data, use });
    }
    if (!p.sent && !p.going) this.#missing.add(p);
    return p;
  }
  #sound(i, name, ambient = 0) {
    let s = this.#clips.get(i);
    if (!s) { const b = this.paks.files.get('sound/' + name), w = b && wave(b); this.#clips.set(i, s = w ? { id: i, ...w, ambient, sent: false, asked: 0 } : { none: true }); }
    s.asked = this.#turn;
    return s;
  }

  // ---- one frame ----
  /** What the game drew. room: about how many bytes of artwork may go along. */
  frame(picture, palette, notes, room = Infinity) {
    this.#turn++; this.defs = []; this.fresh = []; this.nodes = [];
    const q = this.quake, events = [], list = [];
    let now = null, tint = null, view = null, clock = null;
    for (let i = 0; i < notes.length;) {
      const k = notes[i++], f = () => real(notes[i++]);
      if (k === LOG.time) { dw[0] = notes[i++]; dw[1] = notes[i++]; const time = d[0]; dw[0] = notes[i++]; dw[1] = notes[i++]; clock = { time, server: d[0] }; } else if (k === LOG.part) {
        const what = notes[i++], a = [f(), f(), f()], b = [f(), f(), f()]; events.push({ kind: 1, what, a, b, c: notes[i++], d: notes[i++], ...clock ?? { time: this.line.time, server: 0 } });
      } else if (k === LOG.style) { const at = notes[i++], n = notes[i++]; events.push({ kind: 3, i: at, map: [...notes.subarray(i, i + n)] }); i += n; } else if (k === LOG.draw) { list.push([...notes.subarray(i, i + 6)]); i += 6; } else if (k === LOG.tint) { tint = [...notes.subarray(i, i + 17)]; i += 17; } else if (k === LOG.level) this.#level(notes[i++]);
      else if (k === LOG.sound) {
        const [what, id, who, channel] = notes.subarray(i, i + 4); i += 4; const x = [f(), f(), f()], volume = notes[i++], fade = f(), mine = !!notes[i++];
        if (what < 2) { const s = this.#sound(id, q.text(q.x.taf_sfx(id))); if (s.none) continue; }
        // Too far off to be heard.
        if (what === 0 && !mine && Math.hypot(...x.map((v, j) => v - this.line.eye.x[j] / 64)) * fade > 1000) continue;
        events.push({ kind: 2, what, id, who, channel, x, volume, fade, mine });
      } else if (k === LOG.view) { [view, i] = this.#read(notes, i); Object.assign(view, clock ?? { time: this.line.time, server: 0 }); list.push([0, 0, 0, 0, 0, 0]); } else throw Error('Unknown note ' + k);
    }
    // Flat pictures first asked for now. One that is not there is left out, and the screen drawn again when it is.
    const ops = [];
    for (const o of list) {
      const p = o[0] === 1 ? this.#pic(0, 1) : o[0] === 2 || o[0] === 3 ? this.#pic(o[3]) : o[0] === 4 ? this.#pic([...this.#pics.keys()].find(k => this.#pics.get(k).use === 2) ?? this.#back(), 2) : o[0] === 5 ? this.#pic(q.x.taf_pic_named(0), 3) : null;
      if (o[0] === 2 || o[0] === 3) o[3] = p.id;
      ops.push([o, p]);
    }
    const wants = view ? this.#wants(view, room) : [], chunks = this.#art(wants, room);
    for (const t of this.fresh) this.defs.unshift([DEF.texture, t]);
    if (this.fresh.length) { const first = this.defs.filter(x => x[0] === DEF.free || x[0] === DEF.space), rest = this.defs.filter(x => x[0] !== DEF.free && x[0] !== DEF.space); this.defs = [...first, ...rest]; }
    const ready = ops.filter(([, p]) => !p || p.sent).map(([o]) => o);
    if (ready.length < ops.length) this.#lost = true; else if (this.#lost && !this.#missing.size && !this.#sending?.after) { this.#lost = false; q.x.taf_redraw(); this.behind = 2; }
    if (view) now = this.#things(view);
    const flat = this.#lost || this.behind > 0;
    if (this.behind > 0) this.behind--;
    this.exact = !flat && this.#shades && (!view || now.whole);
    if (view) { view.things = now.things; view.gone = now.gone; view.held = now.held; }
    this.stats.defs += this.defs.length;
    const packet = this.line.code({ defs: this.defs, chunks, events, view, list: ready, tint }, this.source, nothing);
    // Old names are free again once the client has dropped them.
    this.#free.push(...this.#freed.splice(0));
    if (view) this.exact &&= this.#all(view);
    return packet;
  }
  #base = false; #shades = false;
  /** Has the client everything this view showed, to the last byte? */
  #all(v) {
    const { line } = this, late = this.#sending?.o;
    if (late && late.kind !== ART.sound) return false;
    return v.seen.every(([m, i, mip, , tex]) => { const t = this.#tex.get(tex); return line.spaces.get(this.#spaces.get(m).id)?.surfs.get(i)?.done && line.images.get(`t${t.id}.${t.kind ? 0 : mip}`)?.full; });
  }
  #back() { const q = this.quake; for (let i = 0; i < 128; i++) { const at = q.x.taf_pic(-1 - i); if (at && q.ints(at, 2)[0] === 320 && q.ints(at, 2)[1] === 200) return -1 - i; } throw Error('No backdrop'); }
  #read(n, i) {
    const v = { x: [n[i], n[i + 1], n[i + 2]], a: [n[i + 3], n[i + 4], n[i + 5]], shape: [...n.subarray(i + 6, i + 12)], step: real(n[i + 12]), here: [n[i + 13], n[i + 14], n[i + 15]] }; i += 16;
    const rows = w => { const k = n[i++], out = []; for (let j = 0; j < k; j++, i += w) out.push(n.subarray(i, i + w)); return out; };
    v.raw = rows(15); v.lights = rows(6).map(l => ({ i: l[0], x: [l[1], l[2], l[3]], r: l[4], low: l[5] })); v.nodes = rows(1); v.seen = rows(5);
    return [v, i];
  }

  // ---- artwork: what would help the picture most ----
  #wants(v, room) {
    const all = room === Infinity, wants = [], { line } = this, near = [];
    const world = this.#space(this.#world), w = line.spaces.get(world.id);
    for (const [n] of v.nodes) if (!w?.nodes.has(n)) this.defs.push([DEF.node, world.id, n]);
    const sizes = new Map();
    const did = new Set();
    for (const [m, i, mip, pixels, tex] of v.seen) {
      const key = m * 65536 + i, twice = did.has(key); did.add(key);
      const s = this.#space(m), known = line.spaces.get(s.id)?.surfs.get(i), t = this.#texture(tex);
      if (!known && !twice) near.push([pixels, s.id, i, m]);
      if (!known || !known.done) { if (known && !twice) wants.push({ worth: pixels * .8 / (known.w * known.h * known.shade.length * .7 + 4), o: () => { const p = this.#surf(m, i); this.#pix.set(`l${s.id}.${i}`, p.light); return { kind: ART.light, space: s.id, surf: i }; }, level: true, tag: 'light' }); }
      const level = t.kind ? 0 : mip, e = sizes.get(t) ?? [0, 0, 0, 0]; e[level] += pixels; sizes.set(t, e);
    }
    // Surfaces themselves go at once, largest first. On a slow line some wait a turn.
    near.sort((a, b) => b[0] - a[0]);
    // None before there are colors, and never more than the line can take.
    const many = all ? near.length : this.#base && this.#sending?.o.kind !== ART.base ? Math.min(near.length, Math.ceil(room * .7 / 24)) : 0;
    for (const [, s, i, m] of near.slice(0, many)) { this.#ready(m, i); this.defs.push([DEF.surf, s, i]); }
    this.spent = all ? 0 : many * 24;
    for (const [t, px] of sizes) {
      const image = j => line.images.get(`t${t.id}.${j}`), low = px.findIndex(a => a);
      const want = (j, share) => {
        const m = image(j), step = m?.step || (t.kind ? 4 : 1); if (m?.full) return false;
        const size = (t.w >> j) * (t.h >> j) / step ** 2; wants.push({ worth: share / (size * .55 + 3), image: `t${t.id}.${j}`, step: t.kind ? 4 : 1, tag: 'texture' }); return true;
      };
      if (all || t.kind) { px.forEach((a, j) => { if (a) want(j, a); }); continue; }
      // Small first. It shows the larger what to expect, too.
      for (let j = 3, sum = px[0] + px[1] + px[2] + px[3]; j >= low; j--) if (want(j, sum * [.35, .5, .7, 1][j])) break;
    }
    for (const r of v.raw) {
      const o = this.#model(r[1]); if (o.kind === 'brush' || !r[14]) continue;
      const far = Math.max(40, Math.hypot(r[2] - v.x[0], r[3] - v.x[1], r[4] - v.x[2]) / 64), px = r === v.raw.at(-1) && r[13] ? 9000 : Math.min(20000, (o.size ?? 24) ** 2 * 25600 / far ** 2), m = line.models.get(o.id);
      if (o.kind === 'sprite') {
        const q = this.quake.part('sprite', o.m, r[11]);
        if (!m) { wants.push({ worth: 1e5, o: () => ({ kind: ART.sprite, id: o.id, frames: 64, type: q[0], beam: q[1] }), tag: 'sprite' }); continue; }
        let i = o.frames.get(r[11]); if (i === undefined) o.frames.set(r[11], i = o.frames.size);
        if (!m.frames.has(i)) wants.push({ worth: 50, key: `f${o.id}.${i}`, o: () => ({ kind: ART.frame, id: o.id, i, w: q[2], h: q[3], edges: [q[4], q[5], q[6], q[7]], data: this.quake.bytes(q[8], q[2] * q[3]).slice() }), tag: 'sprite' });
        continue;
      }
      if (!m) { wants.push({ worth: px * 3 / (o.tris * 2), key: 'a' + o.id, o: () => { const a = this.quake.part('alias', o.m), skin = this.quake.bytes(this.quake.x.taf_alias_at(o.m, r[10]), o.w * o.h); return { kind: ART.alias, id: o.id, poses: POSES, skins: SKINS, head: [...a], colors: Array(SKINS).fill(this.#average(skin)) }; }, tag: 'model' }); continue; }
      const pose = this.#pose(o, r), skin = this.#skin(o, r);
      // Any pose at all matters much more than the right one.
      if (!m.poses.has(pose)) wants.push({ worth: px * (m.poses.size ? .5 : 4) / (o.verts * 1.5), key: `p${o.id}.${pose}`, o: () => ({ kind: ART.pose, id: o.id, pose, data: this.quake.bytes(this.quake.x.taf_alias_at(o.m, r[8]), o.verts * 4).slice(), box: [...this.quake.part('alias_box', o.m, r[9])] }), tag: 'pose' });
      const image = line.images.get(`s${o.id}.${skin}`), step = image?.step || 4;
      if (!image?.full) wants.push({ worth: px * .8 / (o.w * o.h / step ** 2 * .5), image: `s${o.id}.${skin}`, step: all ? 1 : 4, tag: 'skin' });
    }
    if (v.here[1] > 20) this.#sound(510, 'ambience/water1.wav', 1);
    if (v.here[2] > 20) this.#sound(511, 'ambience/wind2.wav', 2);
    return wants;
  }
  #ready(m, i) { const p = this.quake.part('surf', m, i); this.#texture(this.quake.part('texinfo', m, p[3])[9]); }
  #pose(o, r) { const k = r[8] + ',' + r[9]; let i = o.poses.get(k); if (i === undefined) o.poses.set(k, i = Math.min(POSES - 1, o.poses.size)); return i; }
  #skin(o, r) {
    let i = o.skins.get(r[10]);
    if (i === undefined) { o.skins.set(r[10], i = Math.min(SKINS - 1, o.skins.size)); this.#pix.set(`s${o.id}.${i}`, this.quake.bytes(this.quake.x.taf_alias_at(o.m, r[10]), o.w * o.h).slice()); }
    return i;
  }
  #image(key, step, room) {
    const m = this.line.images.get(key), s = m.step || step, big = m.started ? s * 2 : s;
    // A band at a time on a slow line, so that something better can go in between.
    const rows = room === Infinity ? m.h - m.rows : Math.min(m.h - m.rows, Math.max(big, Math.ceil(1500 * s * s / m.w / big) * big));
    return { kind: ART.image, key, step, rows };
  }
  // Put waiting artwork into this packet, most wanted first, up to about `room` bytes.
  #art(wants, room) {
    const chunks = [], { line } = this, x = this.quake.x;
    let left = room - (this.spent ?? 0);
    const done = new Set(), queue = [];
    const next = () => {
      if (!this.#base) { this.#base = true; this.#pix.set('shades', this.quake.bytes(x.taf_colormap(), 16384).slice()); return { o: { kind: ART.base, data: this.quake.bytes(x.taf_palette(), 768).slice() }, tag: 'colors' }; }
      // Sounds get a fifth of the line while there is anything to see, or one shot would hold up a dozen walls.
      const clips = () => {
        let s = this.#clip;
        if (!s) { for (const q of this.#clips.values()) if (!q.none && !q.sent && (!s || q.asked > s.asked || (q.asked === s.asked && q.data.length < s.data.length))) s = q; if (!s) return null; s.sent = true; this.#clip = s; s.at = 0; }
        const n = room === Infinity ? s.data.length - s.at : Math.min(s.data.length - s.at, 1500), o = { kind: ART.sound, id: s.id, n: s.data.length, loop: s.loop, ambient: s.ambient, data: s.data.subarray(s.at, s.at + n) };
        s.at += n; if (s.at === s.data.length) this.#clip = null;
        return { o, tag: 'sound' };
      };
      if (this.heard * 4 < this.shown) { const s = clips(); if (s) return s; }
      let best = this.#shades ? null : { worth: room === Infinity ? 1e9 : 60, o: () => { this.#shades = true; return { kind: ART.shades }; }, tag: 'colors' };
      for (const w of queue.length ? queue : wants) if (!done.has(w) && (!best || w.worth > best.worth) && (!w.image || line.images.has(w.image))) best = w;
      // Flat pictures: letters before all, then the bar with health and shells, and the big backdrop last.
      let flat = null, value = best?.worth ?? 0;
      for (const q of this.#missing) { const w = q.use === 1 ? 1e5 : q.use === 2 ? .02 : room === Infinity ? 1e4 : 40 - q.data.length / 1000; if (w > value) { value = w; flat = q; } }
      if (flat) { this.#missing.delete(flat); flat.going = true; return { o: { kind: ART.pic, id: flat.id, w: flat.w, h: flat.h, use: flat.use, data: flat.data }, tag: 'pic', after: () => { flat.sent = true; } }; }
      if (best) {
        if (best.image) { const m = line.images.get(best.image); if (m.full) { done.add(best); return next(); } const o = this.#image(best.image, best.step, room); if (room !== Infinity) done.add(best); return { ...best, o }; }
        done.add(best);
        if (best.key) { if (this.#shownKeys.has(best.key)) return next(); this.#shownKeys.add(best.key); }
        return best;
      }
      return clips();
    };
    while (left > 0) {
      let s = this.#sending;
      if (!s) {
        const w = next();
        if (!w) break;
        const o = typeof w.o === 'function' ? w.o() : w.o;
        if (o.kind === ART.light && this.line.spaces.get(o.space)?.surfs.get(o.surf)?.done) continue;
        // Encoding marks it as known here. The client has it once the last byte is there.
        const bytes = line.piece(o, this.hold, null);
        if (o.kind === ART.light) this.#pix.delete(`l${o.space}.${o.surf}`);
        if (w.tag === 'sound') this.heard += bytes.length; else this.shown += bytes.length;
        this.stats.art[w.tag] = (this.stats.art[w.tag] ?? 0) + bytes.length;
        s = this.#sending = { bytes, at: 0, after: w.after, o };
      }
      const n = Math.min(s.bytes.length - s.at, Math.max(8, Math.floor(left))), part = s.bytes.subarray(s.at, s.at + n);
      s.at += n; left -= n + 1;
      const end = s.at === s.bytes.length; chunks.push({ bytes: part, done: end });
      if (end) { this.#sending = null; s.after?.(); }
    }
    return chunks;
  }
  #clip = null; heard = 0; shown = 0; #shownKeys = new Set();

  // ---- what is where ----
  #things(v) {
    const things = [], gone = [], here = new Set(), { line } = this; let held = null, whole = true;
    // A piece still on its way is known here but not there yet.
    const late = this.#sending?.o, arrived = (kind, id, i) => !(late && late.kind === kind && late.id === id && (i === undefined || late.pose === i || late.i === i));
    for (const r of v.raw) {
      const o = this.#model(r[1]), hand = r[13] === 1, drawn = r[14] === 1, flags = r[13];
      let id = this.#ids.get(r[0]); if (id === undefined) this.#ids.set(r[0], id = this.nextId++);
      const q = { id, model: o.id, x: [r[2], r[3], r[4]], a: [r[5], r[6], r[7]], pose: 0, skin: 0, light: r[12], spin: false }, e = line.things.get(id);
      q.spin = !hand && o.kind === 'alias' && r[6] !== 0 && r[6] === spin(v.time) && flags === 2; if (q.spin) q.a[1] = r[6];
      here.add(id);
      if (o.kind !== 'brush') {
        const m = line.models.get(o.id);
        if (!drawn) { q.pose = e?.pose ?? 0; q.skin = e?.skin ?? 0; q.light = e?.light ?? 0; if (!e || !e.shown) continue; } else if (o.kind === 'alias') {
          q.pose = this.#pose(o, r); q.skin = this.#skin(o, r);
          if (!m || !arrived(ART.alias, o.id)) { whole = false; if (e?.shown) gone.push(id); continue; }
          if (!line.images.get(`s${o.id}.${q.skin}`).full || (late?.kind === ART.image && late.key === `s${o.id}.${q.skin}`)) whole = false;
          if (!m.poses.has(q.pose) || !arrived(ART.pose, o.id, q.pose)) {
            whole = false; const was = hand ? line.held : e, other = was?.model === o.id && m.poses.has(was.pose) ? was.pose : [...m.poses.keys()].find(k => arrived(ART.pose, o.id, k));
            if (other === undefined) { if (e?.shown) gone.push(id); continue; }
            q.pose = other;
          }
        } else {
          const i = o.frames.get(r[11]); q.pose = i ?? -1;
          if (!m || !arrived(ART.sprite, o.id) || !m.frames.has(i) || !arrived(ART.frame, o.id, i)) { whole = false; if (e?.shown) gone.push(id); continue; }
        }
      }
      if (hand) { held = q; continue; }
      // Out of view and not as the client has it: put it away rather than keep it up to date.
      if (!drawn) { if (!e || !e.shown) continue; const same = e.model === q.model && q.x.every((n, j) => n === e.x[j]) && (q.spin === e.spin) && (q.spin || q.a.every((n, j) => n === e.a[j])) && (o.kind === 'brush' ? e.light === q.light : this.#stance.get(id) === r[9]) && !e.drift; if (!same) gone.push(id); continue; }
      if (o.kind !== 'brush') this.#stance.set(id, r[9]);
      things.push(q);
    }
    for (const [id, e] of line.things) if (e.shown && !here.has(id) && !this.#still.has(id)) gone.push(id);
    return { things, gone, held, whole };
  }
  nextId = 0; #stance = new Map(); #still = new Set();
}
