// SPDX-License-Identifier: GPL-2.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { Keys } from '../scene/keys.mjs';
const hear = (...parts) => { const got = [], k = new Keys({ key: (c, d) => got.push([c, d]), look: (x, y) => got.push(['look', x, y]) }); for (const p of parts) k.input(Buffer.from(p, 'latin1')); return [got, k]; };
test('keys go down and come up, and holding one is not letting go', () => assert.deepEqual(hear('\x1b[119;1:1u\x1b[119;1:2u\x1b[119;1:3u')[0], [[119, 1], [119, 1], [119, 0]]));
test('arrows, control and function keys have Quake\'s numbers', () => assert.deepEqual(hear('\x1b[1;1:1A\x1b[57442;5:1u\x1b[1;1:1P\x1b[15;1:1~\x1b[13;1:1u')[0].map(k => k[0]), [128, 133, 135, 139, 13]));
test('a key cut in two by the network still counts once', () => assert.deepEqual(hear('\x1b[11', '9;1:1', 'u')[0], [[119, 1]]));
test('replies from the terminal are not keys', () => assert.deepEqual(hear('\x1b[0n\x1b_RBI1;A;1;0\x1b\\\x1bP>|TAF Relay Native RBI1\x1b\\', '\x1b_RBI1;A;1', ';5\x1b\\')[0], []));
test('the pointer turns, the buttons and the wheel press', () => assert.deepEqual(hear('\x1b[<35;400;300M\x1b[<35;410;298M\x1b[<0;410;298M\x1b[<0;410;298m\x1b[<2;410;298M\x1b[<64;410;298M')[0].filter(k => k[0] !== 'look' || k[1] || k[2]), [['look', 10, -2], [200, 1], [200, 0], [201, 1], [239, 1], [239, 0]]));
test('resting at the side of the window keeps turning', () => { const [got, k] = hear('\x1b[<35;800;300M\x1b[<35;1;300M'); got.length = 0; k.tick(1000); k.tick(1016); assert.ok(got.at(-1)[1] < 0); });
test('nonsense is dropped', () => { hear('\x1b[;;;;u\x1b[<;;M\x1b[999999999u\x1b\x1b[', '\xff\x00'); });
