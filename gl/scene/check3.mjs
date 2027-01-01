// SPDX-License-Identifier: GPL-2.0-or-later
// Sends a capture through SCENE3 with swarms, and both checks and saves it.
// SCENE3_ROOT=TAF-Retro/experiments/gamecube-scene node check3.mjs run.cap [packets.bin] [frames]      SPARKS=0 leaves swarms out.
import { openSync, writeSync } from 'node:fs'; import { resolve } from 'node:path'; import { pathToFileURL } from 'node:url';
import { frames } from '../codec/log.js'; import { Reader3 } from './reader3.mjs';
const root = pathToFileURL(resolve(process.env.SCENE3_ROOT ?? '../../../TAF-Retro/experiments/gamecube-scene') + '/').href, { Encoder } = await import(root + 'encoder.mjs'), { Scene } = await import(root + 'scene.mjs'), swarm = await import(root + 'swarm.mjs');
const [, , file, out, most = 1e9] = process.argv, R = new Reader3({ swarm, swarms: process.env.SPARKS !== '0' }), E = new Encoder(), S = new Scene(), fd = out && openSync(out, 'w'), sizes = [], ms = [[], []], calls = [], parts = []; let n = 0, was = {}, born = 0, mended = 0, ended = 0, dots = 0; E.measure = true;
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
for (const list of frames(file)) {
  if (n >= most) break; n++; let t = performance.now(); const f = R.frame(list); ms[0].push(performance.now() - t); t = performance.now(); const p = E.frame(f); ms[1].push(performance.now() - t); calls.push(f.draws.length);
  S.next(p); const now = { ...E.sizes }; parts.push(Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v - (was[k] ?? 0)]))); was = now; const bad = what => { throw Error(`The client has different ${what} at ${n}`); };
  if (S.draws.length !== E.draws.length || S.draws.some((d, i) => d.mesh !== E.draws[i].mesh || !same(d.hide, E.draws[i].hide) || !same(d.nodes, E.draws[i].nodes))) bad('drawing calls'); if (S.nodes.length !== E.nodes.length || S.nodes.some((m, i) => !!m !== !!E.nodes[i] || (m && !same(m, E.nodes[i])))) bad('matrices');
  for (const q of f.swarms) { const a = q.mesh.swarm, b = S.meshes.get(E.known[1].get(q.mesh.id)).swarm; dots += a.count; if (!same(a.live, b.live)) bad('dots'); for (let i = 0; i < a.top; i++) if (a.live[i]) { for (let k = i * 3; k < i * 3 + 3; k++) if (a.at[k] !== b.at[k] || a.speed[k] !== b.speed[k]) bad('places'); if (a.color(i) !== b.color(i)) bad('colors'); } for (const g of q.births) born += g.dots.length; for (const x of q.fixes) x.what & 8 ? ended++ : mended++; }
  sizes.push(p.length); if (fd) { const h = Buffer.alloc(4); h.writeUInt32LE(p.length); writeSync(fd, h); writeSync(fd, p); }
}
const late = (a, rate) => { let q = 0, k = 0; for (const b of a) { q = Math.max(0, q + b - rate / 60); if (q / rate > 0.05) k++; } return +(k / a.length * 100).toFixed(1); };
const play = sizes.slice(180), at = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(a.length * p)], sum = a => a.reduce((x, y) => x + y, 0), P = parts.slice(180), of = k => P.map(q => q[k] ?? 0);
console.log(JSON.stringify({ file: file.split('/').at(-1), frames: n, median: at(play, 0.5), mean: Math.round(sum(play) / play.length), p90: at(play, 0.9), p99: at(play, 0.99), largest: Math.max(...play), totalKB: Math.round(sum(sizes) / 1000), draws: at(calls, 0.5), mostDraws: Math.max(...calls), readMs: +(sum(ms[0]) / n).toFixed(1), writeMs: +(sum(ms[1]) / n).toFixed(1), slowest: +at(ms[0].map((v, i) => v + ms[1][i]), 0.99).toFixed(1), late: { '56k': late(play, 6000), '256k': late(play, 32000), '1M': late(play, 125000), '4M': late(play, 500000) } }));
console.log('Dots:', { born, mended, ended, alive: +(dots / n).toFixed(0) }, 'Parts, packed alone, mean / median:', Object.keys(was).map(k => `${k} ${(sum(of(k)) / play.length).toFixed(1)} / ${at(of(k), 0.5).toFixed(0)}`).join(', ')); console.log(R.notes, R.laws3.map(l => [...l.g, l.p[2]].map(v => +v.toFixed(5)).join(' ')));
