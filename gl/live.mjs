// SPDX-License-Identifier: GPL-2.0-or-later
// Plays GLQuake live in Relay, which draws it from SCENE3 packets: node live.mjs folder [map] [port]
// folder holds id1 with the game's pak files. One caller at a time, from this computer only.
import { createServer } from 'node:net'; import { spawn } from 'node:child_process'; import { appendFileSync, existsSync, lstatSync, unlinkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join as path, resolve } from 'node:path'; import { pathToFileURL, fileURLToPath } from 'node:url'; import { setTimeout as delay } from 'node:timers/promises';
import { Reader3 } from './scene/reader3.mjs'; import { Keys } from './scene/keys.mjs';
const [, , folder, map = 'start', port = '4767'] = process.argv; if (!folder || !existsSync(path(folder, 'id1')) || !/^[\w-]+$/.test(map)) { console.error('Usage: node live.mjs folder [map] [port]\nThe folder holds id1, with the pak files. map can be "title" for the title screen.'); process.exit(1); }
const near = (env, to) => pathToFileURL(resolve(process.env[env] || fileURLToPath(new URL(to, import.meta.url))) + '/').href, RETRO = near('RETRO_ROOT', '../../TAF-Retro'), scene = RETRO + 'experiments/gamecube-scene/';
const { probe, setup, frame, end, reply } = await import(near('RBI_ROOT', '../../RBI') + 'transport.mjs'), { Encoder } = await import(scene + 'encoder.mjs'), swarm = await import(scene + 'swarm.mjs'), { join } = await import(RETRO + 'experiments/n64-scene/scene.js'), { Sound } = await import(RETRO + 'experiments/n64-scene/sound.mjs');
const QUAKE = process.env.GLQUAKE || fileURLToPath(new URL('./build/glquake', import.meta.url)), BITS = Number(process.env.SOUND ?? 48000), FPS = process.env.FPS ? Number(process.env.FPS) : 0, SWAP = 1, SOUND = 64, KEYS = 65, DONE = 66, RECORD = process.env.RECORD; // RECORD names files to keep the packets in, for draw3
// Ways to play from 1996 and from now, side by side. Running is always on, because Relay keeps the pointer to itself while Shift is held.
const BINDS = { w: '+forward', s: '+back', a: '+moveleft', d: '+moveright', UPARROW: '+forward', DOWNARROW: '+back', LEFTARROW: '+left', RIGHTARROW: '+right', SPACE: '+jump', CTRL: '+attack', MOUSE1: '+attack', MOUSE2: '+jump', MWHEELUP: 'impulse 10', MWHEELDOWN: 'impulse 12' };

// Clears an old link, and says whether the place is free.
const link = p => { const s = lstatSync(p, { throwIfNoEntry: false }); if (s?.isSymbolicLink()) { unlinkSync(p); return true; } return !s; };
class Game {
  constructor(on) {
    // The game writes settings and saves into its own folder, so it gets one that only points at yours.
    this.home = process.env.QUAKE_HOME ? resolve(process.env.QUAKE_HOME) : mkdtempSync(path(tmpdir(), 'rbi-quake-')); mkdirSync(path(this.home, 'id1'), { recursive: true });
    for (const f of readdirSync(path(folder, 'id1'))) if (f !== 'config.cfg' && !f.endsWith('.sav') && link(path(this.home, 'id1', f))) symlinkSync(resolve(folder, 'id1', f), path(this.home, 'id1', f));
    this.kid = spawn(QUAKE, ['-live'], { cwd: this.home, stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, GLCAP: '-', GLCAP_LIVE: '1' } }); this.kid.stdin.on('error', () => {}); this.kid.on('error', e => { console.error(e.message); on.gone(); }); this.kid.on('close', on.gone);
    this.busy = 0; let held = Buffer.alloc(0), list = [], parts = [], size = 0, want = 4, keys = 0;
    this.kid.stdout.on('data', b => {
      parts.push(b); size += b.length; if (size < want) return; const all = Buffer.concat([held, ...parts]), words = new Uint32Array(all.buffer.slice(all.byteOffset, all.byteOffset + (all.length & ~3))); parts = []; let at = 0; want = 4;
      while (at < words.length) { const n = words[at] >>> 8, op = words[at] & 255; if (at + 1 + n > words.length) { want = (at + 1 + n) * 4; break; } const w = words.subarray(at + 1, at + 1 + n); at += n + 1; if (op === SOUND) on.sound(new Int16Array(w.buffer, w.byteOffset + 4, (n - 1) * 2), w[0]); else if (op === KEYS) keys = w[0]; else if (op === DONE) { this.busy--; on.done(); } else { list.push([op, w]); if (op === SWAP) { on.picture(list, keys); list = []; } } }
      held = Buffer.from(all.subarray(at * 4)); size = held.length; want = Math.max(want - at * 4, 4);
    });
  }
  send(...v) { this.kid.stdin.write(Buffer.from(Int32Array.from(v).buffer)); }
  step(s) { this.busy++; this.send(1, Math.round(s * 1e6)); } key(k, down) { this.send(2, k, down); } look(x, y) { this.send(3, Math.round(x * 16), Math.round(y * 16)); }
  say(t) { const b = Buffer.from(t + '\n'); this.send(4, b.length); this.kid.stdin.write(b); }
  close() { this.kid.kill('SIGKILL'); if (!process.env.QUAKE_HOME) rmSync(this.home, { recursive: true, force: true }); }
}
async function play(socket) {
  const stats = { pictures: 0, KB: 0, resets: 0, readMs: 0, packMs: 0, slowMs: 0, steps: 0, waits: 0, perSecond: 0 }, air = []; let text = '', open = true, id = 0, seq = 0, ready = false, failed = false, encoder = null, sound = null, pieces = [], game = null, gone = false, last = null, rtt = 1000, tick = 1 / (FPS || 60), resets = [];
  const keys = new Keys({ key: (k, down) => game?.key(k, down), look: (x, y) => game?.look(x, y) });
  socket.on('close', () => { open = false; }); socket.on('error', () => { open = false; });
  socket.on('data', b => {
    keys.input(b); text = (text + b.toString('latin1')).slice(-4096);
    for (let m; (m = /\x1b\[0n|\x1b_RBI1;[AN];\d+;\d+\x1b\\/.exec(text));) { text = text.slice(m.index + m[0].length); if (m[0] === '\x1b[0n') { const t = air.shift(); if (t) rtt = Math.min(rtt + 0.05, performance.now() - t); continue; } const r = reply(m[0]); if (r?.session !== id) continue; if (r.type === 'ready') ready = true; else if (!failed) { failed = true; console.log('Relay lost its place at picture ' + /;(\d+)\x1b/.exec(m[0])?.[1] + ' of ' + seq + '. Starting again.'); } }
  });
  const until = async (what, ms) => { for (const stop = performance.now() + ms; open && !what();) { if (performance.now() > stop) return false; await delay(2); } return open; };
  const start = async () => { id++; seq = 0; ready = failed = false; air.length = 0; encoder = new Encoder(); encoder.level = 6; socket.write(setup({ scene: 3, size: [640, 480], ...(sound ? { sound: 2 } : {}) }, [], id)); return await until(() => ready || failed, 5000) && ready; };
  let reader = new Reader3({ swarm }), over = false; const fresh = () => { for (const m of reader.news?.values() ?? []) m.fresh = false; };
  const put = (packet, pressed) => { const bytes = Buffer.alloc(8); bytes.writeUInt32LE(stats.pictures); bytes.writeUInt32LE(pressed, 4); const wire = frame(sound ? join(pieces.splice(0, 8), packet) : packet, id, ++seq, { kind: 'snapshot', bytes }); stats.KB += wire.length / 1000; stats.pictures++; air.push(performance.now()); socket.write(wire + '\x1b[5n'); };
  const on = {
    gone: () => { gone = true; }, done() {},
    sound(pcm, rate) { if (sound && !over) { pieces.push(...sound.push(pcm, rate)); if (pieces.length > 12) pieces.splice(0, pieces.length - 6); } },
    // Every picture counts, because swarms take one step for each.
    picture(list, pressed) { if (over || !open) return; const t = performance.now(); last = reader.frame(list); const u = performance.now(); stats.readMs += u - t; if (!ready || failed) return; const p = encoder.frame(last); if (RECORD) { const h = Buffer.alloc(4); h.writeUInt32LE(p.length); appendFileSync(RECORD + '.' + id, Buffer.concat([h, p])); } stats.packMs += performance.now() - u; put(p, pressed); stats.slowMs = Math.max(stats.slowMs, performance.now() - t); },
  };
  try {
    socket.write(probe); let tokens; if (!await until(() => (tokens = /\x1bP>\|([ -~]*)\x1b\\/.exec(text)), 5000)) return; const has = tokens[1].split(' ');
    if (!has.includes('SCENE3') || !has.includes('SWARM1')) { socket.end('This needs a Relay build with SCENE3 and SWARM1.\r\n'); return; }
    if (BITS) sound = await Sound.open(BITS).catch(() => { console.error('opusscript is not installed, so there is no sound.'); return null; });
    socket.write('\x1b[>11u\x1b[?1003h\x1b[?1006h\x1b[?1016h'); if (!await start()) return; game = new Game(on);
    game.say('_snd_mixahead 0.03\ncl_forwardspeed 400\ncl_backspeed 400\nsensitivity ' + (Number(process.env.SENSITIVITY) || 4)); if (process.env.BINDS !== '0') game.say(Object.entries(BINDS).map(([k, v]) => `bind ${k} "${v}"`).join('\n')); if (map !== 'title') game.say('map ' + map);
    const begun = performance.now(); let due = begun, slow = 0, marks = [], heavy = [0]; // heavy: loading a level says nothing about keeping up
    while (open && !gone) {
      const now = performance.now(); keys.tick(now);
      if (failed) { stats.resets++; resets = resets.filter(t => now - t < 30000); resets.push(now); if (resets.length > 8 || !await start()) return; fresh(); due = performance.now(); continue; }
      if (air.length && now - air[0] > 15000) return;
      // The game waits for the line and for the screen. Skipping pictures would save nothing, since each one holds only changes.
      const late = air.length && now - air[0] > Math.max(50, rtt + 40), full = air.length > 30;
      if (now >= due && game.busy < 2) {
        if (late || full) stats.waits++; else {
          game.step(tick); stats.steps++; due = Math.max(due + tick * 1000, now - 50); marks.push(now); while (marks[0] < now - 1000) marks.shift();
          // A computer that cannot keep up gets half as many pictures, so that the game keeps its speed.
          if (!FPS && tick < 0.02 && now - begun > 4000) { if (stats.KB - heavy.at(0) > 60) slow = 0; else if (marks.length < 52) slow++; else slow = Math.max(0, slow - 2); heavy.push(stats.KB); if (heavy.length > 60) heavy.shift(); if (slow > 100) { tick = 1 / 30; reader.retime(); console.log('Changing to 30 pictures a second, to keep the game at full speed.'); } }
        }
      }
      await delay(1);
    }
    stats.perSecond = +(stats.pictures / (performance.now() - begun) * 1000).toFixed(1);
  } catch (e) { console.error(e.stack); } finally { over = true; game?.close(); sound?.close(); if (open) socket.end(end(id || 1) + '\x1b[?1016l\x1b[?1006l\x1b[?1003l\x1b[<u'); for (const k of ['readMs', 'packMs']) stats[k] = +(stats[k] / Math.max(1, stats.pictures)).toFixed(1); stats.slowMs = Math.round(stats.slowMs); stats.KB = Math.round(stats.KB); console.log(JSON.stringify(stats)); }
}
let busy = false;
createServer(socket => { socket.setNoDelay(true); if (busy) { socket.end('Someone is playing.\r\n'); return; } busy = true; play(socket).catch(e => console.error(e.message)).finally(() => { busy = false; }); }).listen(+port, '127.0.0.1', () => console.log(`Ready. In Relay choose Raw TCP, 127.0.0.1, port ${port} and TAF Auto.`));
