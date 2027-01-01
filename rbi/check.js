// SPDX-License-Identifier: GPL-2.0-or-later
// Plays a recorded game, or a level with made-up input, through both halves, and compares every pixel.
// node check.js BUILD PAKS demo1|MAP [frames] [--rate 6000] [--fps 60] [--shot 700 out.ppm] [--verbose]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Quake, Paks, KEY } from './engine.js';
import { Host } from './host.js';
import { Client } from './client.js';

const flags = {}, rest = [], argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { const k = argv[i].slice(2), n = { shot: 2, verbose: 0 }[k] ?? 1; flags[k] = argv.slice(i + 1, i + 1 + n); i += n; } else rest.push(argv[i]);
const [build, dir, what, limit = 3600] = rest, fps = +(flags.fps?.[0] ?? 60), rate = +(flags.rate?.[0] ?? 0), module = n => new WebAssembly.Module(readFileSync(`${build}/${n}.wasm`));
const paks = new Paks(...[0, 1, 2].map(i => `${dir}/pak${i}.pak`).filter(existsSync).map(f => readFileSync(f)));
const client = new Client({ module: module('client'), fps, sound: true }), demo = /^demo/.test(what);
let host, ours = 0, theirs = 0, drawing = 0, n = 0, all = 0, backlog = 0, wrong = 0, wrongPixels = 0, unready = 0, first = null, bad = null, loud = 0;
const sizes = [], off = [], late = [], seconds = [], worst = [], error = [];
const quake = new Quake({ module: module('engine'), paks, fps, frame(p, c, notes) {
  const t0 = performance.now(), packet = host.frame(p, c, notes, rate ? Math.max(0, rate / fps * 2 - backlog) : Infinity), t1 = performance.now(), out = client.frame(packet), t2 = performance.now();
  drawing += t2 - t0; ours += t1 - t0; theirs += t2 - t1; n++; all += packet.length; sizes.push(packet.length);
  backlog = rate ? Math.max(0, backlog + packet.length - rate / fps) : 0; late.push(rate ? backlog / rate * 1000 : 0);
  const s = Math.floor(n / fps); seconds[s] = (seconds[s] ?? 0) + packet.length;
  let miss = 0, far = 0; for (let i = 0; i < 64000; i++) if (out.picture[i] !== p[i]) { miss++; const a = out.picture[i] * 3, b = p[i] * 3; far += Math.abs(out.palette[a] - c[b]) + Math.abs(out.palette[a + 1] - c[b + 1]) + Math.abs(out.palette[a + 2] - c[b + 2]); }
  error.push(far / 3 / 64000 / 2.55);
  let hue = false; for (let i = 0; i < 768; i++) if (out.palette[i] !== c[i]) { hue = true; break; }
  off.push(miss / 64000);
  if (!host.exact) unready++; else { first ??= n; if (miss || hue) { wrong++; wrongPixels += miss; if (flags.verbose && worst.length < 12) worst.push([n, miss, hue]); if (!bad || miss > bad[4]) bad = [n, out.picture.slice(), p.slice(), c.slice(), miss]; } }
  if (n === +(flags.shot?.[0] ?? -1)) shot(flags.shot[1], out.picture, out.palette);
} });
function shot(file, p, c) { const o = new Uint8Array(192000); p.forEach((v, i) => o.set(c.subarray(v * 3, v * 3 + 3), i * 3)); writeFileSync(file, Buffer.concat([Buffer.from('P6 320 200 255\n'), o])); }
host = new Host({ quake, paks });
quake.command(demo ? 'playdemo ' + what : 'skill 1;map ' + what);
let seed = 7, started = false; const random = k => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) / 2 ** 32 * k | 0;
for (let i = 0; i < +limit; i++) {
  if (!demo && quake.playing) {
    for (const k of [KEY.up, KEY.left, KEY.right, KEY.ctrl, KEY.space, 97]) if (!random(k === KEY.up ? 15 : 40)) quake.key(k, random(3) > 0);
    if (quake.health <= 0 && i % 60 === 0) { quake.key(KEY.space, 1); quake.key(KEY.space, 0); }
    if (i % 400 === 200) quake.key(49 + random(8), 1);
    if (i % 900 === 800 || i % 900 === 840) { quake.key(KEY.escape, 1); quake.key(KEY.escape, 0); }
  }
  quake.step();
  if (quake.over) { console.log('stopped:', quake.over.stack.split('\n').slice(0, 6).join('\n')); break; }
  if (demo) { if (quake.demo) started = true; else if (started) break; }
  for (const v of client.mix(Math.round(11025 / fps))) loud = Math.max(loud, Math.abs(v));
}
if (bad && flags.verbose) { const [f, a, b, c] = bad; shot('/tmp/bad-client.ppm', a, c); shot('/tmp/bad-server.ppm', b, c); let x0 = 999, y0 = 999, x1 = 0, y1 = 0; a.forEach((v, i) => { if (v !== b[i]) { const x = i % 320, y = i / 320 | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }); console.log('worst frame', f, 'box', x0, y0, x1, y1, JSON.stringify(worst)); }
const pick = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, a.length * p | 0)], mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
console.log(JSON.stringify({ what, frames: n, wrong, wrongPixels, waiting: unready, first, bytesASecond: Math.round(all / n * fps), median: pick(sizes, .5), p90: pick(sizes, .9), p99: pick(sizes, .99), max: Math.max(...sizes), totalKB: Math.round(all / 1000), steady: Math.round(mean(seconds.slice(-Math.ceil(seconds.length / 3)))),
  ...(rate ? { over50ms: +(late.filter(x => x > 50).length / n * 100).toFixed(1), worstWaitMs: Math.round(Math.max(...late)) } : {}), colorError: +mean(error).toFixed(2), errorAfterAMinute: +mean(error.slice(60 * fps)).toFixed(2), offPercent: +(mean(off) * 100).toFixed(2), offAfterAMinute: +(mean(off.slice(60 * fps)) * 100).toFixed(2), hostMs: +(ours / n).toFixed(2), clientMs: +(theirs / n).toFixed(2), loud, art: host.stats.art }));
