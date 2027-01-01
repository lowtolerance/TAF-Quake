// SPDX-License-Identifier: GPL-2.0-or-later
// Runs the game (engine.wasm) a step at a time. Uses no Node or browser APIs, so it works in both.
const latin = new TextDecoder('latin1'), BADF = 8, NOENT = 44, NOSYS = 52, OK = 0;
export const W = 320, H = 200;
export const KEY = { tab: 9, enter: 13, escape: 27, space: 32, up: 128, down: 129, left: 130, right: 131, ctrl: 133, shift: 134, pageDown: 149, pageUp: 150, attack: 200 };

/** A pack file, or several. Later ones win, as in the game. */
export class Paks {
  files = new Map();
  constructor(...paks) {
    this.paks = paks;
    for (const b of paks) {
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength), at = v.getInt32(4, true), n = v.getInt32(8, true) / 64;
      for (let i = 0; i < n; i++) { const o = at + i * 64, start = v.getInt32(o + 56, true); this.files.set(latin.decode(b.subarray(o, o + 56)).replace(/\0.*$/s, ''), b.subarray(start, start + v.getInt32(o + 60, true))); }
    }
  }
}
function files(given, memory, log) {
  const open = new Map(); let next = 4;
  const u8 = () => new Uint8Array(memory().buffer), view = () => new DataView(memory().buffer);
  const name = (p, n) => latin.decode(u8().slice(p, p + n)).replace(/^(\.?\/)+/, '');
  const spans = (p, n) => Array.from({ length: n }, (_, i) => [view().getUint32(p + 8 * i, true), view().getUint32(p + 8 * i + 4, true)]);
  const stat = (at, size) => { u8().fill(0, at, at + 64); view().setUint8(at + 16, 4); view().setBigUint64(at + 32, BigInt(size), true); };
  return {
    path_open(dir, look, p, n, flags, rights, inherit, fdflags, out) {
      const path = name(p, n), old = given.get(path);
      if (!old && !(flags & 1)) return NOENT;
      open.set(next, { path, data: old && !(flags & 8) ? old : new Uint8Array(0), at: 0, dirty: !old || !!(flags & 8) }); view().setUint32(out, next++, true);
      return OK;
    },
    fd_close(fd) { const f = open.get(fd); if (!f) return BADF; if (f.dirty) given.set(f.path, f.data); open.delete(fd); return OK; },
    fd_read(fd, p, n, out) {
      const f = open.get(fd); if (!f) return BADF;
      let done = 0;
      for (const [to, len] of spans(p, n)) { const part = f.data.subarray(f.at, f.at + len); u8().set(part, to); f.at += part.length; done += part.length; }
      view().setUint32(out, done, true); return OK;
    },
    fd_write(fd, p, n, out) {
      const f = open.get(fd); let done = 0;
      if (!f && fd !== 1 && fd !== 2) return BADF;
      for (const [from, len] of spans(p, n)) {
        const part = u8().slice(from, from + len); done += len;
        if (!f) { log(latin.decode(part)); continue; }
        if (f.at + len > f.data.length) { const more = new Uint8Array(f.at + len); more.set(f.data); f.data = more; }
        f.data.set(part, f.at); f.at += len; f.dirty = true;
      }
      view().setUint32(out, done, true); return OK;
    },
    fd_seek(fd, offset, whence, out) { const f = open.get(fd); if (!f) return BADF; f.at = Number(offset) + (whence === 1 ? f.at : whence === 2 ? f.data.length : 0); view().setBigUint64(out, BigInt(f.at), true); return OK; },
    fd_fdstat_get(fd, at) { u8().fill(0, at, at + 24); view().setUint8(at, fd === 3 ? 3 : open.has(fd) ? 4 : 2); view().setBigUint64(at + 8, 0x1fffffffn, true); view().setBigUint64(at + 16, 0x1fffffffn, true); return OK; },
    fd_filestat_get(fd, at) { const f = open.get(fd); if (!f) return BADF; stat(at, f.data.length); return OK; },
    fd_prestat_get(fd, at) { if (fd !== 3) return BADF; view().setUint32(at, 0, true); view().setUint32(at + 4, 1, true); return OK; },
    fd_prestat_dir_name(fd, p) { u8()[p] = 47; return OK; },
    path_filestat_get(fd, flags, p, n, at) { const f = given.get(name(p, n)); if (!f) return NOENT; stat(at, f.length); return OK; },
    path_unlink_file(fd, p, n) { return given.delete(name(p, n)) ? OK : NOENT; },
    path_create_directory: () => OK, fd_fdstat_set_flags: () => OK,
  };
}
export function instance(module, given = new Map(), log = () => {}, taf = {}) {
  let x;
  const wasi = files(given, () => x.memory, log), imports = { taf, wasi_snapshot_preview1: {} };
  for (const { module: from, name } of WebAssembly.Module.imports(module)) if (from.startsWith('wasi'))
    imports[from][name] = name === 'proc_exit' ? code => { throw Error('Engine stopped (' + code + ')'); } : wasi[name] ?? (() => NOSYS);
  x = new WebAssembly.Instance(module, imports).exports;
  x._initialize();
  return x;
}

export class Quake {
  log = ''; x; over = null; fps;
  /** frame(picture, palette, notes) is called for every picture the game finishes. saves: a Map the game keeps its saved games in. */
  constructor({ module, paks, fps = 60, frame, saves = new Map() }) {
    const given = new Map(saves);
    paks.paks.forEach((b, i) => given.set(`id1/pak${i}.pak`, b));
    this.saves = given; this.fps = fps;
    this.x = instance(module, given, s => { this.log = (this.log + s).slice(-8000); }, {
      frame: (at, colors) => { const n = this.x.taf_log_count(); frame?.(this.bytes(at, W * H), this.bytes(colors, 768), this.ints(this.x.taf_log(), n).slice()); },
    });
    this.#run(() => this.x.taf_start(fps));
  }
  #run(f) { if (this.over) return; try { f(); } catch (e) { this.over = e; } }
  bytes(at, n) { return new Uint8Array(this.x.memory.buffer, at, n); }
  ints(at, n) { return new Int32Array(this.x.memory.buffer, at, n); }
  text(at) { const b = this.bytes(at, 64); return latin.decode(b.subarray(0, b.indexOf(0))); }
  command(s) { const at = this.x.taf_text(), b = this.bytes(at, s.length + 2); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); b[s.length] = 10; b[s.length + 1] = 0; this.x.taf_command(); }
  step() { this.#run(() => this.x.taf_step(1 / this.fps)); return !this.over; }
  key(k, down) { this.#run(() => this.x.taf_key(k, down ? 1 : 0)); }
  look(x, y) { this.x.taf_look(x, y); }
  walk(ahead, side) { this.x.taf_walk(ahead, side); }
  get demo() { return !!this.x.taf_state(0); }
  get playing() { return !!this.x.taf_state(1); }
  get health() { return this.x.taf_state(2); }
  get menu() { return this.x.taf_state(3) !== 0; }
  /** Something that never changes, for the host: model, node, plane, texinfo, texture, surf, alias, alias_box or sprite. */
  part(what, ...a) { const n = this.x['taf_' + what](...a); return this.ints(this.x.taf_out(), n).slice(); }
}
