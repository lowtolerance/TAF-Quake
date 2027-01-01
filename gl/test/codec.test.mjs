// SPDX-License-Identifier: GPL-2.0-or-later
// Needs no Quake: a small made-up scene with everything the codec treats specially.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GL } from '../codec/codec.js';
import { OP } from '../codec/log.js';
const f = (...x) => [...new Uint32Array(Float32Array.from(x).buffer)], draw = (mode, flags, verts) => [OP.DRAW, Uint32Array.from([mode | flags << 8, verts.length, ...verts.flatMap(v => f(...v))])], call = (op, ...w) => [op, Uint32Array.from(w)];
let seed = 3; const random = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) / 2 ** 32 * n;
const picture = (w, h, g) => { const o = new Uint32Array(6 + w * h / 4); o.set([0, 1, w, h, 0x1909, 1]); const b = new Uint8Array(o.buffer, 24); for (let i = 0; i < w * h; i++) b[i] = g(i % w, i / w | 0); return [OP.TEXIMAGE, o]; };
const sparks = Array.from({ length: 200 }, () => ({ x: [0, 1, 2].map(() => 300 + random(32)), v: [0, 1, 2].map(() => random(4) - 2) }));
function scene(t) {
  const out = []; if (!t) out.push(call(OP.BIND, 1), picture(16, 16, (x, y) => x * y), call(OP.BIND, 2), picture(64, 64, (x, y) => x ^ y)); else if (t % 6 === 0) out.push(call(OP.BIND, 1), picture(16, 16, (x, y) => x * y + (t % 12 ? 9 : 0) & 255));
  out.push(call(OP.MATRIXMODE, 0x1700), call(OP.IDENTITY), [OP.ROTATE, Uint32Array.from(f(t * .7, 0, 0, 1))], [OP.TRANSLATE, Uint32Array.from(f(-t * 1.5, 20, 3))], call(OP.BIND, 1));
  for (let i = 0; i < 40; i++) if ((i * 7 + t) % 50 > 5) out.push(draw(9, 1, [[i * 64, 0, 0, i / 4, 0], [i * 64 + 64, 0, 0, i / 4 + .25, 0], [i * 64 + 64, 0, 64, i / 4 + .25, .25], [i * 64, 0, 64, i / 4, .25]]));
  const bend = (x, y) => [x + 8 * Math.sin(t / 60 * 2 + y), y, 0]; out.push(call(OP.BIND, 2)); for (const layer of [1, 2]) for (let i = 0; i < 6; i++) out.push(draw(9, 1, [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => [...bend((i + a) * 50.3, b * 50.7), (i + a) / layer, b / layer])));
  out.push(draw(9, 1, [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => [a * 64, b * 64, -8, a + .1 * Math.sin(t / 60 + b), b + .1 * Math.sin(t / 60 + a)])));
  const a = t * .7 * Math.PI / 180, right = [Math.cos(a), -Math.sin(a), 0], up = [Math.sin(a), Math.cos(a), 0];
  out.push(draw(4, 3, sparks.flatMap(s => [[...s.x, 0, 0, 1, .2, 0, 1], [...s.x.map((x, k) => x + 1.5 * up[k]), 1, 0, 1, .2, 0, 1], [...s.x.map((x, k) => x + 1.5 * right[k]), 0, 1, 1, .2, 0, 1]]))); for (const s of sparks) s.x = s.x.map((x, k) => x + (s.v[k] *= 1.02));
  out.push(call(OP.SWAP)); return out;
}
test('what comes out is what went in, closely, and repeats get cheap', () => {
  const a = new GL(true), b = new GL(false), sizes = []; let worst = 0;
  for (let t = 0; t < 400; t++) {
    const list = scene(t), packet = a.write(list), back = b.read(packet); sizes.push(packet.length);
    const mine = list.filter(x => x[0] === OP.DRAW), theirs = back.filter(x => x[0] === OP.DRAW); assert.equal(theirs.length, mine.length); assert.equal(back.at(-1)[0], OP.SWAP);
    mine.forEach(([, w], i) => { assert.equal(theirs[i][1][0], w[0]); assert.equal(theirs[i][1].length, w.length); if ((w[0] & 255) !== 4) { const x = new Float32Array(w.buffer), y = new Float32Array(theirs[i][1].buffer); for (let k = 2; k < x.length; k++) worst = Math.max(worst, Math.abs(x[k] - y[k])); } });
  }
  const late = sizes.slice(-60).reduce((x, y) => x + y) / 60; console.log({ first: sizes[0], late: Math.round(late), worst: +worst.toFixed(3) });
  assert.ok(worst < .3, `${worst}`); assert.ok(late < 60, `${late} bytes`);
});
test('both coats of a bent wall land on exactly the same corners', () => {
  const a = new GL(true), b = new GL(false);
  for (let t = 0; t < 300; t++) { const d = b.read(a.write(scene(t))).filter(x => x[0] === OP.DRAW && (x[1][0] & 255) === 9).slice(-13, -1).map(x => new Float32Array(x[1].buffer)); for (let i = 0; i < 6; i++) for (let v = 0; v < 4; v++) for (let k = 0; k < 3; k++) assert.equal(d[i][2 + v * 5 + k], d[i + 6][2 + v * 5 + k], `frame ${t}`); }
});
test('textures come back exactly', () => {
  const a = new GL(true), b = new GL(false), now = new Map(); let at = 0, seen = 0;
  for (let t = 0; t < 40; t++) { const list = scene(t); for (const [op, w] of list) { if (op === OP.BIND) at = w[0]; if (op === OP.TEXIMAGE) now.set(at, w.slice()); } for (const [op, w] of b.read(a.write(list))) { if (op === OP.BIND) at = w[0]; if (op === OP.TEXIMAGE) { assert.deepEqual(w, now.get(at)); seen++; } } }
  assert.ok(seen >= 7);
});
