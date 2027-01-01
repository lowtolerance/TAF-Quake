// SPDX-License-Identifier: GPL-2.0-or-later
// node measure.js one.cap [decoded.cap] [frames] : writes every frame, reads it back with a second copy that sees only the packets, and adds up.
import { deflateRawSync, createDeflateRaw } from 'node:zlib';
import { frames, Writer, OP } from './log.js';
import { GL } from './codec.js';
const [file, to, most = 1e9] = process.argv.slice(2), a = new GL(true), b = to && to !== '-' ? new GL(false) : null, out = b && new Writer(to), sizes = [], parts = []; let n = 0, raw = 0, t1 = 0, t2 = 0, live3d = 0;
const ART = ['textures', 'mesh shapes', 'mesh texture coords', 'mesh shading', 'calls'], rows = []; let before = {};
for (const f of frames(file)) {
  const s = performance.now(), p = a.write(f), m = performance.now(); t1 += m - s; for (const [, w] of f) raw += 4 + w.length * 4;
  if (b) { for (const [op, w] of b.read(p)) out.rec(op, w); t2 += performance.now() - m; }
  const row = {}; for (const k in a.spend) { row[k] = (a.spend[k] - (before[k] ?? 0)) / 8; } before = { ...a.spend }; rows.push(row);
  sizes.push(p.length); if (++n >= +most) break;
}
out?.close();
const S = 180, body = rows.slice(S), pick = (x, p) => x.slice().sort((u, v) => u - v)[Math.min(x.length - 1, x.length * p | 0)], sum = x => x.reduce((u, v) => u + v, 0);
const ins = body.map(r => sum(Object.entries(r).filter(([k]) => !ART.includes(k)).map(x => x[1]))), all = sizes.slice(S);
const q = (x, rate = 6000) => { let b = 0, worst = 0, late = 0; for (const s of x) { b = Math.max(0, b + s - rate / 60); worst = Math.max(worst, b); late += b > rate * .05; } return { latePct: +(late / x.length * 100).toFixed(1), worstWaitMs: Math.round(worst / rate * 1000) }; };
console.log(JSON.stringify({ file: file.split('/').pop(), frames: n, rawPerFrame: Math.round(raw / n), total: sum(sizes), loadKB: Math.round(sum(sizes.slice(0, S)) / 1000), median: pick(all, .5), p90: pick(all, .9), p99: pick(all, .99), max: Math.max(...all), mean: +(sum(all) / all.length).toFixed(1), moving: { median: +pick(ins, .5).toFixed(1), p90: +pick(ins, .9).toFixed(1), p99: +pick(ins, .99).toFixed(1), mean: +(sum(ins) / ins.length).toFixed(1), }, lines: Object.fromEntries([['56k', 6000], ['128k', 16000], ['256k', 32000], ['1M', 125000]].map(([k, r]) => [k, { moving: q(ins, r), all: q(all, r) }])), bytesASecond: { moving: Math.round(sum(ins) / ins.length * 60), all: Math.round(sum(all) / all.length * 60) }, under100: +(ins.filter(x => x <= 100).length / ins.length * 100).toFixed(1), writeMs: +(t1 / n).toFixed(2), readMs: +(t2 / n).toFixed(2) }));
const med = k => pick(body.map(r => r[k] ?? 0), .5).toFixed(1);
console.log(Object.entries(a.spend).sort((x, y) => y[1] - x[1]).map(([k, v]) => `  ${k.padEnd(24)} ${(v / 8000).toFixed(1).padStart(8)} KB total  ${(sum(body.map(r => r[k] ?? 0)) / body.length).toFixed(1).padStart(7)} B/frame after start, ${med(k).padStart(6)} median`).join('\n'));
