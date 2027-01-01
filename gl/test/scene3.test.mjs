// SPDX-License-Identifier: GPL-2.0-or-later
// Needs no Quake. Needs SCENE3_ROOT, TAF-Retro's experiments/gamecube-scene.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { Reader3 } from '../scene/reader3.mjs';
import { OP } from '../codec/log.js';
const skip = !process.env.SCENE3_ROOT, at = skip ? '' : pathToFileURL(process.env.SCENE3_ROOT + '/').href, swarm = skip ? null : await import(at + 'swarm.mjs');
const f = (...x) => [...new Uint32Array(Float32Array.from(x).buffer)], call = (op, ...w) => [op, Uint32Array.from(w)], draw = (mode, flags, v) => [OP.DRAW, Uint32Array.from([mode | flags << 8, v.length, ...v.flatMap(q => f(...q))])];
const picture = (w, h, g) => { const o = new Uint32Array(6 + w * h / 4); o.set([0, 1, w, h, 0x1909, 1]); const b = new Uint8Array(o.buffer, 24); for (let i = 0; i < w * h; i++) b[i] = g(i % w, i / w | 0); return [OP.TEXIMAGE, o]; };
const lens = [call(OP.MATRIXMODE, 0x1701), call(OP.IDENTITY), call(OP.FRUSTUM, ...f(-4, 4, -3, 3, 4, 4096)), call(OP.MATRIXMODE, 0x1700), call(OP.IDENTITY), call(OP.ENABLE, 0xb71), call(OP.ENABLE, 0xde1), call(OP.DEPTHFUNC, 0x203), call(OP.DEPTHRANGE, ...f(0, 1)), call(OP.VIEWPORT, 0, 48, 640, 432), call(OP.BIND, 1)], glass = [call(OP.VIEWPORT, 0, 0, 640, 480), call(OP.MATRIXMODE, 0x1701), call(OP.IDENTITY), call(OP.ORTHO, ...f(0, 640, 480, 0, -9, 9)), call(OP.MATRIXMODE, 0x1700), call(OP.IDENTITY), call(OP.DISABLE, 0xb71)];
const wall = draw(9, 1, [[0, 0, -200, 0, 0], [64, 0, -200, 1, 0], [64, 64, -200, 1, 1]]), quad = (x, y, w, h) => draw(7, 1, [[x, y, 0, 0, 0], [x + w, y, 0, 1, 0], [x + w, y + h, 0, 1, 1], [x, y + h, 0, 0, 1]]);
test('laws of motion and color are found by watching, and then bursts need almost no help', { skip }, async () => {
  const { Encoder } = await import(at + 'encoder.mjs'), { Scene } = await import(at + 'scene.mjs'), R = new Reader3({ swarm, bursts: false }), E = new Encoder(), S = new Scene(), live = [], sent = [[], []], shades = [[1, .9, .2], [1, .5, .1], [.5, .2, .1]]; let seed = 5, early = 0, lateFixes = 0; const rnd = () => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) / 2 ** 32;
  for (let t = 0; t < 400; t++) {
    if (t % 80 === 0) for (let i = 0; i < 300; i++) live.unshift({ x: [rnd() * 8, rnd() * 8, -300], v: [0, 1, 2].map(() => rnd() * 6 - 3), n: 0 }); // newest first, as a list would have them
    const tri = live.flatMap(s => { const c = [...shades[Math.floor(s.n / 12)], 1]; return [[...s.x, 0, 0, ...c], [s.x[0], s.x[1] + 1.5, s.x[2], 1, 0, ...c], [s.x[0] + 1.5, s.x[1], s.x[2], 0, 1, ...c]]; }), F = R.frame([...lens, ...(t ? [] : [picture(8, 8, () => 255)]), call(OP.ENABLE, 0xbe2), ...(tri.length ? [draw(4, 3, tri)] : []), call(OP.SWAP)]), p = E.frame(F); S.next(p); sent[t < 160 ? 0 : 1].push(p.length);
    for (const q of F.swarms) { const n = q.fixes.length; t < 160 ? early += n : lateFixes += n; const a = q.mesh.swarm, b = S.meshes.get(E.known[1].get(q.mesh.id)).swarm; assert.ok(a.at.every((v, i) => v === b.at[i]), "places"); assert.equal(a.count, b.count); for (const d of R.dots) if (d.host && d.n > 3 && d.host.swarm === a && a.live[d.slot]) for (let c = 0; c < 3; c++) assert.ok(Math.abs(a.at[d.slot * 3 + c] / 256 / 1024 - d.at[c]) < 2); }
    for (const s of live) { s.n++; for (let c = 0; c < 3; c++) { s.x[c] += s.v[c]; s.v[c] *= 1.03; } s.v[2] -= .02; } for (let i = live.length; i--;) if (live[i].n >= 36) live.splice(i, 1);
  }
  const l = R.laws3.find(l => Math.abs(l.g[0] - .03) < 1e-3); assert.ok(l && Math.abs(l.p[2] + .02) < 1e-3, 'the law'); assert.ok(lateFixes < 900, lateFixes + ' corrections for 900 dots'); assert.ok(sent[1].reduce((a, b) => a + b) / 900 < 14, 'bytes a dot');
});
test('a narrower depth range becomes one, and nothing is moved', { skip }, () => { const R = new Reader3({ swarm }), s = R.frame([...lens, picture(16, 16, () => 1), wall, call(OP.DEPTHRANGE, ...f(0, .25)), draw(9, 1, [[0, 0, -50, 0, 0], [9, 0, -50, 1, 0], [9, 9, -50, 1, 1]]), call(OP.SWAP)]); assert.deepEqual(s.draws.map(d => d.eye.view[4]).sort(), [.25, 1]); assert.ok(s.draws.every(d => d.mats[0][0] === 1)); });
test('pictures say whether they have smaller copies', { skip }, () => { const mips = v => JSON.parse(new Reader3({ swarm }).frame([...lens, picture(16, 16, () => 1), call(OP.TEXPARAM, 0xde1, 0x2801, ...f(v)), wall, call(OP.SWAP)]).draws[0].style).art[0][4]; assert.equal(mips(0x2701), 1); assert.equal(mips(0x2601), 0); });
test('what was on the glass stays until it is covered, and letters travel together', { skip }, () => {
  const R = new Reader3({ swarm }), go = (...x) => R.frame([...lens, wall, ...glass, ...x, call(OP.SWAP)]).draws.length; R.frame([call(OP.BIND, 1), picture(16, 16, () => 1), call(OP.SWAP)]);
  assert.equal(go(quad(0, 432, 640, 48), quad(8, 440, 8, 8), quad(16, 440, 8, 8)), 2); assert.equal(go(), 2, 'still there'); assert.equal(R.glass.length, 3); go(quad(0, 432, 320, 48), quad(320, 432, 320, 48)); assert.equal(R.glass.length, 2, 'two halves cover the old pieces');
});
test('a kind of burst is watched once, and later ones go as one thing on their first picture', { skip }, async () => {
  const { Encoder } = await import(at + 'encoder.mjs'), { Scene } = await import(at + 'scene.mjs'), R = new Reader3({ swarm }), E = new Encoder(), S = new Scene(), live = [], shades = [[1, .9, .2], [1, .5, .1], [.5, .2, .1]]; let seed = 9, most = 0; const rnd = () => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) / 2 ** 32;
  for (let t = 0; t < 300; t++) {
    if (t % 60 === 0) for (let i = 0; i < 400; i++) live.unshift({ x: [rnd() * 20 + t, rnd() * 20, -300 - rnd() * 20], v: [0, 1, 2].map(() => rnd() * 6 - 3), n: 0 });
    const tri = live.flatMap(s => { const c = [...shades[Math.floor(s.n / 12)], 1]; return [[...s.x, 0, 0, ...c], [s.x[0], s.x[1] + 1.5, s.x[2], 1, 0, ...c], [s.x[0] + 1.5, s.x[1], s.x[2], 0, 1, ...c]]; }), F = R.frame([...lens, ...(t ? [] : [picture(8, 8, () => 255)]), call(OP.ENABLE, 0xbe2), ...(tri.length ? [draw(4, 3, tri)] : []), call(OP.SWAP)]), p = E.frame(F); S.next(p);
    for (const q of F.swarms) { const a = q.mesh.swarm, b = S.meshes.get(E.known[1].get(q.mesh.id)).swarm; assert.ok(a.at.every((v, i) => v === b.at[i])); assert.equal(a.count, b.count); if (t >= 60 && t % 60 === 0) { assert.equal(b.count, 400, 'there at once'); most = Math.max(most, p.length); } if (t >= 60) assert.ok(Math.abs(b.count - live.length) <= 0, 'as many as there should be'); if (t >= 60) assert.ok(!q.fixes.length, 'no corrections'); }
    if (t === 130) { const mid = [0, 1, 2].map(c => live.reduce((s, d) => s + d.x[c], 0) / live.length), b = S.meshes.values().toArray().find(m => m.swarm).swarm; let n = 0; const got = [0, 0, 0]; for (let i = 0; i < b.size; i++) if (b.live[i]) { n++; for (let c = 0; c < 3; c++) got[c] += b.at[i * 3 + c] / 256 / 1024; } for (let c = 0; c < 3; c++) assert.ok(Math.abs(got[c] / n - mid[c]) < 4, 'about the same place'); }
    for (const s of live) { s.n++; for (let c = 0; c < 3; c++) { s.x[c] += s.v[c]; s.v[c] *= 1.03; } s.v[2] -= .02; } for (let i = live.length; i--;) if (live[i].n >= 36) live.splice(i, 1);
  }
  assert.ok(most < 150, most + ' bytes for 400 dots');
});
