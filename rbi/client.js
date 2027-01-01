// SPDX-License-Identifier: GPL-2.0-or-later
// Client half: packets in, pictures and sound out. Knows surfaces, models, pictures, lights, dots and sounds, and no game.
// Every number is checked here or in line.js before the renderer (client.wasm) sees it.
import { ART, LIMIT, Line, bits } from './line.js';
import { instance } from './engine.js';

export const W = 320, H = 200, RATE = 11025;
export class Client {
  /** module: client.wasm, compiled. */
  constructor({ module, fps = 60, sound = true }) {
    this.x = instance(module); this.line = new Line(false, 1 / fps);
    const { x } = this, client = this;
    this.io = x.taf_init(); if (sound) x.taf_sounds_on();
    this.spaces = new Map(); this.textures = new Map(); this.alias = new Map(); this.pics = new Map(); this.light = new Map(); this.stays = []; this.clips = new Set(); this.frames = 0; this.ready = false;
    this.hold = { get: k => this.#hold(k) };
    this.sink = {
      space(id, n, world) { client.ints(8).set(n); x.taf_space(id, world ? 1 : 0); if (world) client.stays = []; },
      free(id) { for (const k of client.light.keys()) if (k.startsWith(`l${id}.`)) client.light.delete(k); x.taf_space_free(id); },
      plane(s, i, p) { client.ints(6).set(p); x.taf_plane(s, i); },
      texinfo(s, i, p) { client.ints(11).set([...p.v, p.mip, client.textures.get(p.texture).at, p.flags]); x.taf_texinfo(s, i); },
      node: (...a) => x.taf_node(...a), edge: (...a) => x.taf_edge(...a), vertex: (s, i, p) => x.taf_vertex(s, i, ...p),
      surf(s, o) {
        client.ints(16 + o.edges.length).set([o.plane, o.flags, o.texinfo, ...o.box, ...o.styles, o.lit ? 1 : 0, o.first, o.edges.length, ...o.edges]);
        const at = x.taf_surf(s, o.id, o.node), n = ((o.box[2] >> 4) + 1) * ((o.box[3] >> 4) + 1);
        // Evenly lit until its own light arrives.
        o.shade.forEach((v, j) => client.bytes(at + j * n, n).fill(v));
        if (o.shade.length) client.light.set(`l${s}.${o.id}`, [at, n * o.shade.length]);
      },
      brush(id, space, first, count, head, box) { client.ints(7).set(box); x.taf_model(id, space, first, count, head); },
      texture(t) {
        t.at = x.taf_texture(t.w, t.h);
        for (let j = 0; j < 4; j++) client.bytes(x.taf_texels(t.at, j), (t.w >> j) * (t.h >> j)).fill(t.color);
        client.textures.set(t.id, t);
        if (t.kind === 2) x.taf_sky(t.at);
        // Pictures that take turns name each other, so they are tied once all are here.
        for (const o of client.textures.values()) if (!o.tied && (!o.total || client.#chain(o)) && (o.other < 0 || client.textures.has(o.other))) {
          o.tied = true; x.taf_cycle(o.at, o.total && client.#turns(o) ? o.total : 0, o.min ?? 0, o.max ?? 0, o.total ? client.textures.get(o.next).at : 0, o.other < 0 ? 0 : client.textures.get(o.other).at);
        }
      },
      chunk(b, done) { client.parts.push(b); if (done) { const n = client.parts.reduce((a, p) => a + p.length, 0), all = new Uint8Array(n); let at = 0; for (const p of client.parts) { all.set(p, at); at += p.length; } client.parts = []; client.line.piece(null, client.hold, client.sink, all); } },
      piece: r => client.#piece(r),
      dots(o) { client.floats(6).set([...o.a, ...o.b]); x.taf_time(o.time); x.taf_part(o.what, o.c, o.d ?? 0); },
      sound(o) { if (o.what === 3) client.stays = []; if (o.what === 1) { client.stays.push(o); if (!client.clips.has(o.id)) return; } client.#play(o); },
      style(i, map) { client.bytes(client.io, 64).set(map); x.taf_style(i, map.length); },
      view() { client.seen = true; },
      op(o) { client.#check(o); },
      list(list) { for (const o of list) client.#draw(o); },
      tint(t) { client.ints(16).set(t.slice(1)); client.tinted = t; new Int32Array(x.memory.buffer, client.io, 16).set(t.slice(1)); x.taf_tint(client.#real(t[0])); },
    };
    this.parts = [];
  }
  #real(v) { const f = new Float32Array(1); new Int32Array(f.buffer)[0] = v; return f[0]; }
  /** Is everyone here who takes turns with this one? */
  #chain(o) { for (let k = 0, n = o; k < 100; k++) { n = this.textures.get(n.next); if (!n) return false; if (n === o) return true; } throw Error('Bad turns'); }
  // Each moment belongs to one of them, or the renderer would look forever.
  #turns(o) {
    const all = [o]; for (let n = this.textures.get(o.next); n !== o; n = this.textures.get(n.next)) all.push(n);
    for (let at = 0; at < o.total; at++) if (!all.some(t => t.total === o.total && t.min <= at && t.max > at)) return false;
    return true;
  }
  bytes(at, n) { return new Uint8Array(this.x.memory.buffer, at, n); }
  ints(n) { return new Int32Array(this.x.memory.buffer, this.io, n); }
  floats(n) { return new Float32Array(this.x.memory.buffer, this.io, n); }

  #hold(key) {
    const { x } = this;
    if (key === 'shades') return this.bytes(x.taf_shades(), 16384);
    if (key[0] === 'l') { const l = this.light.get(key); if (!l) throw Error('Unknown light'); return this.bytes(...l); }
    const [id, j] = key.slice(1).split('.').map(Number);
    if (key[0] === 't') { const t = this.textures.get(id); return this.bytes(x.taf_texels(t.at, j), (t.w >> j) * (t.h >> j)); }
    return this.#skin(id, j);
  }
  #skin(id, j) {
    const a = this.alias.get(id);
    if (a.skins[j] === undefined) { a.skins[j] = this.x.taf_skin(id, j); this.bytes(a.skins[j], a.w * a.h).fill(a.colors[j]); }
    return this.bytes(a.skins[j], a.w * a.h);
  }
  #piece(r) {
    const { x } = this;
    if (r.kind === ART.base) { this.bytes(x.taf_base(), 768).set(r.data); this.sink.tint(this.tinted ?? [0x3f800000, ...Array(16).fill(0)]); } else if (r.kind === ART.alias) {
      this.ints(r.head.length).set(r.head); x.taf_alias(r.id, r.poses, r.skins);
      this.alias.set(r.id, { w: r.head[2], h: r.head[3], colors: r.colors, skins: [], n: r.head[0] });
    } else if (r.kind === ART.pose) { this.ints(6).set(r.box); const at = x.taf_pose(r.id, r.pose); this.bytes(at, r.data.length).set(r.data); } else if (r.kind === ART.image) this.#spread(r);
    else if (r.kind === ART.light) x.taf_lit(r.space, r.surf);
    else if (r.kind === ART.sound) {
      // It can be heard from its first slice. The rest is silent until it comes.
      if (r.fresh) this.clip = x.taf_sound(r.id, r.n, r.loop);
      new Int8Array(x.memory.buffer, this.clip + r.from, r.data.length).set(r.data);
      if (r.fresh) {
        this.clips.add(r.id);
        if (r.ambient) x.taf_ambient(r.ambient - 1, r.id);
        for (const s of this.stays) if (s.id === r.id) this.#play(s);
      }
    } else if (r.kind === ART.sprite) { this.ints(2).set([r.type, r.beam]); x.taf_sprite(r.id, r.frames); } else if (r.kind === ART.frame) { this.ints(8).set([0, 0, r.w, r.h, ...r.edges]); this.bytes(x.taf_sprite_frame(r.id, r.i), r.data.length).set(r.data); } else if (r.kind === ART.pic) {
      const at = x.taf_pic(r.w, r.h, r.use); this.bytes(x.taf_pic_data(at), r.data.length).set(r.data); this.pics.set(r.id, { at, w: r.w, h: r.h });
    }
  }
  // What came stands in for what has not: a coarse pixel for the ones around it, a small picture for the larger ones.
  #spread({ key, from, to, step, m }) {
    const px = this.#hold(key), { w, h } = m;
    if (step > 1) for (let y = Math.ceil(from / step) * step; y < to; y += step) for (let x = 0; x < w; x += step) {
      const v = px[y * w + x];
      for (let j = 0; j < step && y + j < h; j++) for (let i = 0; i < step && x + i < w; i++) px[(y + j) * w + x + i] = v;
    }
    if (key[0] !== 't') return;
    const [id, level] = key.slice(1).split('.').map(Number), t = this.textures.get(id);
    if (t.kind === 0) for (let j = 3; j >= 0; j--) {
      const o = this.line.images.get(`t${id}.${j}`), known = k => this.line.images.get(`t${id}.${k}`);
      if (j === level || o.full || o.rows || (j > level && known(j - 1)?.full && j - 1 !== level) || (j < level && [...Array(level - j - 1)].some((_, k) => known(j + 1 + k).full))) continue;
      const out = this.#hold(`t${id}.${j}`), ow = w * 2 ** (level - j), oh = h * 2 ** (level - j), a = Math.floor(from * oh / h), b = Math.ceil(to * oh / h);
      for (let y = a; y < b; y++) for (let x = 0; x < ow; x++) out[y * ow + x] = px[Math.min(h - 1, Math.floor(y * h / oh)) * w + Math.floor(x * w / ow)];
    }
    this.x.taf_painted(t.at, t.kind === 2 ? 1 : 0);
  }
  #play(o) { this.floats(3).set(o.x); this.x.taf_play(o.what, o.id, o.who, o.channel, o.volume, o.fade, o.mine ? 1 : 0); }

  // ---- the flat screen ----
  #check([kind, x, y, a, b]) {
    const bad = () => { throw Error('Bad drawing ' + [kind, x, y, a, b]); };
    if (kind === 1 && (x < 0 || x > 4096 || y < -1e6 || Math.max(0, y) * W + x + 7 * W + 8 > W * H)) bad();
    if (kind === 2 || kind === 3) { const p = this.pics.get(a); if (!p || x < 0 || y < 0 || x + p.w > W || y + p.h > H) bad(); }
    if (kind === 4 && (x < 0 || x > H)) bad();
    if ((kind === 5 || kind === 6) && (x < 0 || y < 0 || x + a > W || y + b > H)) bad();
  }
  #draw([kind, x, y, a, b, c]) {
    if (kind === 0) { if (this.seen) this.#scene(); } else this.x.taf_draw(kind, x, y, kind === 2 || kind === 3 ? this.pics.get(a).at : a, b, c);
  }
  #scene() {
    const { line: l, x } = this, things = [];
    if (!l.world && l.world !== 0) throw Error('No level');
    const good = e => {
      const m = l.models.get(e.model);
      if (!m) throw Error('Unknown model');
      if (m.kind === 'alias') { if (!m.poses.has(e.pose) || !(e.skin >= 0 && e.skin < m.skins)) throw Error('Unknown pose'); this.#skin(e.model, e.skin); } else if (m.kind === 'sprite' && !m.frames.has(e.pose)) throw Error('Unknown pose');
      return m;
    };
    for (const e of l.things.values()) if (e.shown) { good(e); things.push(e); }
    if (things.length > LIMIT.things) throw Error('Too many things');
    if (l.held.shown && good(l.held).kind !== 'alias') throw Error('Bad thing');
    if (this.shape !== l.shape) { this.shape = l.shape; this.ints(6).set(l.shape); const f = this.floats(6); if (!(f[0] > 1 && f[0] < 170 && f[1] > 1 && f[1] < 170 && f[3] >= 30 && f[3] <= 120) || l.shape[4] < 0 || l.shape[4] > 100) throw Error('Bad view'); x.taf_shape(); }
    x.taf_time(l.time); x.taf_here(...l.here);
    const n = [...l.eye.x, ...l.eye.a];
    for (const e of things) n.push(e.model, ...e.x, ...e.a, e.pose, e.skin, e.light);
    if (l.held.shown) { const h = l.held; n.push(h.model, ...h.x.map((v, j) => v + l.eye.x[j]), ...h.a.map((v, j) => v + l.eye.a[j] & 65535), h.pose, h.skin, h.light); }
    let lights = 0;
    l.lights.forEach((o, i) => { if (o.on) { lights++; n.push(i, ...o.x, o.r, o.low); } });
    this.ints(n.length).set(n);
    x.taf_view(l.step, things.length, l.held.shown ? 1 : 0, lights);
  }
  /** One packet. Returns the picture as palette numbers, and the palette as red, green, blue. Both are reused. */
  frame(packet) {
    this.line.code(null, null, this.sink, packet);
    this.frames++;
    return { picture: this.bytes(this.x.taf_screen(), W * H), palette: this.bytes(this.x.taf_colors(), 768) };
  }
  /** The next n pairs of samples, 11,025 a second. */
  mix(n) { return new Int16Array(this.x.memory.buffer, this.x.taf_mix(n), n * 2).slice(); }
}
