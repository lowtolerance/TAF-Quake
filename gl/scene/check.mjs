// SPDX-License-Identifier: GPL-2.0-or-later
// Sends a capture through the SCENE2 encoder and both checks and saves it.
// SCENE_ROOT=TAF-Retro/experiments/n64-scene node check.mjs run.cap [packets.bin] [frames]
// SPARKS=0 leaves swarms of particles out, to see what they cost.
import { openSync, writeSync } from 'node:fs'; import { resolve } from 'node:path'; import { pathToFileURL } from 'node:url';
import { frames } from '../codec/log.js'; import { Reader } from './reader.mjs';
const root = pathToFileURL(resolve(process.env.SCENE_ROOT ?? '../../../TAF-Retro/experiments/n64-scene') + '/').href, { Encoder } = await import(root + 'encoder.mjs'), { Scene } = await import(root + 'scene.js');
const [, , file, out, most = 1e9] = process.argv, R = new Reader({ swarms: process.env.SPARKS !== '0' }), E = new Encoder({ version: 2 }), S = new Scene(2), fd = out && openSync(out, 'w'), sizes = [], ms = [[], []], calls = [], parts = []; let n = 0, was = {};
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
for (const list of frames(file)) {
  if (n >= most) break; n++; let t = performance.now(); const f = R.frame(list); ms[0].push(performance.now() - t); t = performance.now(); const p = E.frame(f); ms[1].push(performance.now() - t); calls.push(f.draws.length);
  S.next(p, { texture() {}, mesh() {} }); const now = { ...E.sizes }; parts.push(Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v - (was[k] ?? 0)]))); was = now;
  if (S.draws.length !== E.draws.length || S.nodes.length !== E.nodes.length || S.nodes.some((m, i) => !!m !== !!E.nodes[i] || (m && m.some((v, k) => v !== E.nodes[i][k])))) throw Error('The client has a different scene at ' + n);
  if (n % 50 === 0) for (const [i, m] of E.held) if (!same(S.held.get(i).v, m.v)) throw Error('A mesh differs at ' + n);
  sizes.push(p.length); if (fd) { const h = Buffer.alloc(4); h.writeUInt32LE(p.length); writeSync(fd, h); writeSync(fd, p); }
}
const late = (a, rate) => { let q = 0, k = 0; for (const b of a) { q = Math.max(0, q + b - rate / 60); if (q / rate > 0.05) k++; } return +(k / a.length * 100).toFixed(1); };
const play = sizes.slice(180), mid = a => [...a].sort((x, y) => x - y)[a.length >> 1], at = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(a.length * p)], sum = a => a.reduce((x, y) => x + y, 0), P = parts.slice(180), of = k => P.map(q => q[k] ?? 0), motion = play.map((b, i) => Math.max(0, b - (P[i].art ?? 0) - (P[i].shapes ?? 0)));
console.log(JSON.stringify({ file: file.split('/').at(-1), frames: n, median: mid(play), mean: Math.round(sum(play) / play.length), p90: at(play, 0.9), p99: at(play, 0.99), largest: Math.max(...play), totalKB: Math.round(sum(sizes) / 1000), draws: mid(calls), mostDraws: Math.max(...calls), readMs: +(sum(ms[0]) / n).toFixed(1), writeMs: +(sum(ms[1]) / n).toFixed(1), slowest: +at(ms[0].map((v, i) => v + ms[1][i]), 0.99).toFixed(1), late: { '56k': late(play, 6000), '256k': late(play, 32000), '1M': late(play, 125000), '4M': late(play, 500000) } }));
console.log('Parts, packed alone, mean / median:', Object.keys(was).map(k => `${k} ${(sum(of(k)) / play.length).toFixed(1)} / ${mid(of(k)).toFixed(0)}`).join(', ')); console.log(R.notes);
