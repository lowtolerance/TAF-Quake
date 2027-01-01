// SPDX-License-Identifier: GPL-2.0-or-later
// RBI_BUILD=folder with both .wasm files, RBI_DATA=folder with LibreQuake's paks. node --test test/rbi.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Coder } from '../coder.js';
import { Quake, Paks } from '../engine.js';
import { Host } from '../host.js';
import { Client } from '../client.js';
const { RBI_BUILD: build, RBI_DATA: data } = process.env, skip = !build || !data, module = n => new WebAssembly.Module(readFileSync(`${build}/${n}.wasm`));
let seed = 5; const random = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) / 2 ** 32 * n | 0;

test('numbers come back as they went, packet after packet', () => {
  const a = new Coder(true), b = new Coder(false);
  for (let p = 0; p < 300; p++) {
    const list = Array.from({ length: random(40) }, () => [random(3), random(2) ? random(5) : random(2 ** 31)]);
    a.start(); for (const [k, n] of list) k === 0 ? a.num('n', n) : k === 1 ? a.int('i', 0 - n) : a.byte('b', n & 255);
    b.start(a.end()); for (const [k, n] of list) assert.equal(k === 0 ? b.num('n') : k === 1 ? b.int('i') : b.byte('b'), k === 0 ? n : k === 1 ? 0 - n : n & 255);
    b.end();
  }
});
const packets = [];
test('a recorded game, pixel for pixel, once its artwork is there', { skip }, () => {
  const client = new Client({ module: module('client') }), paks = new Paks(readFileSync(data + '/pak0.pak'), readFileSync(data + '/pak1.pak')); let host, same = 0;
  const quake = new Quake({ module: module('engine'), paks, frame(p, c, notes) { const packet = host.frame(p, c, notes); packets.push(packet); const out = client.frame(packet); if (host.exact) { assert.deepEqual(out.picture, p); assert.deepEqual(out.palette, c); same++; } } });
  host = new Host({ quake, paks }); quake.command('playdemo demo2');
  for (let i = 0; i < 1500; i++) assert.ok(quake.step());
  assert.ok(same > 1400, `${same} exact`);
});
test('damaged and made-up packets are refused or drawn, and never hang', { skip }, () => {
  const compiled = module('client'); let refused = 0, slow = 0;
  for (let k = 0; k < 300; k++) {
    const client = new Client({ module: compiled }), hurt = random(12);
    for (let i = 0; i < 14; i++) {
      const b = k % 3 ? packets[i].slice() : Uint8Array.from({ length: 1 + random(400) }, () => random(256));
      if (k % 3 && i >= hurt) for (let j = 0; j < 3; j++) b[random(b.length)] ^= 1 << random(8);
      const t = performance.now(); try { client.frame(b); } catch { refused++; break; } finally { slow = Math.max(slow, performance.now() - t); }
    }
  }
  assert.ok(refused > 150, `${refused} refused`); assert.ok(slow < 3000, `${slow} ms`); console.log({ refused, slowest: Math.round(slow) });
});
