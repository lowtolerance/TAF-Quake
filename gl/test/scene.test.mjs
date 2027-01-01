// SPDX-License-Identifier: GPL-2.0-or-later
// Needs no Quake. The last test also needs SCENE_ROOT, TAF-Retro's experiments/n64-scene.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { Reader } from '../scene/reader.mjs';
import { OP } from '../codec/log.js';
const f = (...x) => [...new Uint32Array(Float32Array.from(x).buffer)], call = (op, ...w) => [op, Uint32Array.from(w)], draw = (mode, flags, v) => [OP.DRAW, Uint32Array.from([mode | flags << 8, v.length, ...v.flatMap(q => f(...q))])];
const picture = (w, h, g) => { const o = new Uint32Array(6 + w * h / 4); o.set([0, 1, w, h, 0x1909, 1]); const b = new Uint8Array(o.buffer, 24); for (let i = 0; i < w * h; i++) b[i] = g(i % w, i / w | 0); return [OP.TEXIMAGE, o]; };
const lens = [call(OP.MATRIXMODE, 0x1701), call(OP.IDENTITY), call(OP.FRUSTUM, ...f(-4, 4, -3, 3, 4, 4096)), call(OP.MATRIXMODE, 0x1700), call(OP.IDENTITY), call(OP.ENABLE, 0xb71), call(OP.ENABLE, 0xde1), call(OP.DEPTHFUNC, 0x203)];
const wall = (x, z, g = 0) => draw(9, 1, [[x, 0, z, g, 0], [x + 64, 0, z, g + 1, 0], [x + 64, 64, z, g + 1, 1], [x, 64, z, g, 1]]);
const meshes = s => s.draws.filter(d => d.mesh);
test('walls with one material share a mesh, and stay in it', () => {
  const R = new Reader(), first = [call(OP.BIND, 1), picture(16, 16, (x, y) => x * y)], frame = list => R.frame([...first.splice(0), ...lens, call(OP.BIND, 1), ...list, call(OP.SWAP)]);
  const a = meshes(frame([wall(-64, -200), wall(0, -200)])), b = meshes(frame([wall(-64, -200), wall(0, -200)])); assert.equal(a.length, 1); assert.equal(a[0].mesh, b[0].mesh); assert.equal(a[0].mesh.n, 8);
  assert.deepEqual(meshes(frame([wall(0, -200)]))[0].hide, [0, 2], 'a wall in view that is not drawn is hidden');
});
test('a wall out of view costs nothing when it is not drawn', () => {
  const R = new Reader(), go = list => R.frame([...lens, call(OP.BIND, 1), ...list, call(OP.SWAP)]); R.frame([call(OP.BIND, 1), picture(16, 16, () => 9), call(OP.SWAP)]);
  go([wall(0, -200), wall(0, 300)]); assert.deepEqual(meshes(go([wall(0, -200)]))[0].hide, []);
});
test('a depth range turned round still means nearer', () => { const R = new Reader(), s = R.frame([...lens, call(OP.BIND, 1), picture(16, 16, () => 1), call(OP.DEPTHRANGE, ...f(1, .5)), call(OP.DEPTHFUNC, 0x206), wall(0, -200), call(OP.SWAP)]); assert.equal(s.draws[0].s.cmp, 6); });
test('a narrower depth range brings a thing nearer without moving it on screen', () => {
  const R = new Reader(), s = R.frame([...lens, call(OP.BIND, 1), picture(16, 16, () => 1), wall(0, -200), call(OP.DEPTHRANGE, ...f(0, .3)), draw(9, 1, [[0, 0, -50, 0, 0], [9, 0, -50, 1, 0], [9, 9, -50, 1, 1]]), call(OP.SWAP)]), at = meshes(s).map(d => { const [x, , z] = d.mesh.v, m = d.mats[0]; return { x: (x * m[0] + m[12]) / (z * m[10] + m[14]), w: -(z * m[10] + m[14]) }; });
  assert.ok(at[1].w < 4); assert.ok(Math.abs(at[1].x) < 1e-9);
});
test('a picture without alpha leaves the alpha of the color', () => { const R = new Reader(), s = R.frame([...lens, call(OP.BIND, 1), picture(16, 16, () => 1), call(OP.TEXENV, 0x2300, 0x2200, ...f(0x1e01)), call(OP.ENABLE, 0xbe2), call(OP.BLEND, 0x302, 0x303), call(OP.COLOR, ...f(1, 1, 1, .5)), wall(0, -200), call(OP.SWAP)]); assert.equal(s.draws[0].s.stages[0][7], 'flat'); assert.equal(s.draws[0].prim & 255, 128); });
test('when part of a picture changes, only the walls on that part get a new one', () => {
  const R = new Reader(), two = [draw(9, 1, [[0, 0, -200, .1, .1], [64, 0, -200, .3, .1], [64, 64, -200, .3, .3]]), draw(9, 1, [[-64, 0, -200, .6, .6], [-9, 0, -200, .8, .6], [-9, 64, -200, .8, .8]])], go = (...x) => meshes(R.frame([...lens, call(OP.BIND, 1), ...x, ...two, call(OP.SWAP)]));
  assert.equal(go(picture(64, 64, () => 5)).length, 1); const b = go(picture(64, 64, (x, y) => (x < 30 && y < 30 ? 99 : 5))); assert.equal(b.length, 2); assert.deepEqual(b.map(d => d.art[0].w < 20).sort(), [false, true]);
});
test('sparks keep their places, and the far end agrees', { skip: !process.env.SCENE_ROOT }, async () => {
  const at = pathToFileURL(process.env.SCENE_ROOT + '/').href, { Encoder } = await import(at + 'encoder.mjs'), { Scene } = await import(at + 'scene.js'), R = new Reader(), E = new Encoder({ version: 2 }), S = new Scene(2);
  const sparks = Array.from({ length: 200 }, (_, i) => ({ x: [i % 20 - 10, (i / 20 | 0) - 5, -300], v: [Math.sin(i) * 3, Math.cos(i * 7) * 3, Math.sin(i * 3)] })); let slots;
  for (let t = 0; t < 40; t++) {
    const tri = sparks.flatMap(s => [[...s.x, 0, 0, 1, .2, 0, 1], [s.x[0], s.x[1] + 1.5, s.x[2], 1, 0, 1, .2, 0, 1], [s.x[0] + 1.5, s.x[1], s.x[2], 0, 1, 1, .2, 0, 1]]);
    S.next(E.frame(R.frame([...lens, call(OP.BIND, 1), ...(t ? [] : [picture(8, 8, () => 255)]), call(OP.ENABLE, 0xbe2), draw(4, 3, tri), call(OP.SWAP)])), { texture() {}, mesh() {} });
    const now = R.dots.map(d => d.pool.id + '/' + d.slot).join(); slots ??= now; assert.equal(now, slots); for (const [i, m] of E.held) assert.deepEqual([...S.held.get(i).v], [...m.v]); for (const s of sparks) s.x = s.x.map((x, k) => x + (s.v[k] *= 1.02));
  }
});
