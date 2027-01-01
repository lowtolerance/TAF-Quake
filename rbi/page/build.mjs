// SPDX-License-Identifier: GPL-2.0-or-later
// Puts the page together in a folder. node page/build.mjs BUILD LIBREQUAKE_LITE_ID1 out/
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { Paks } from '../engine.js';
import { wave } from '../host.js';
const [build, data, out] = process.argv.slice(2), here = new URL('.', import.meta.url), at = p => new URL(p, here);
mkdirSync(out + '/rbi', { recursive: true });
for (const f of ['server.js', 'worklet.js', 'unlock.js']) copyFileSync(at(f), `${out}/${f}`);
for (const f of ['engine', 'coder', 'line', 'host', 'client']) copyFileSync(at(`../${f}.js`), `${out}/rbi/${f}.js`);
for (const f of ['engine.wasm', 'client.wasm']) copyFileSync(`${build}/${f}`, `${out}/${f}`);
// The game's files, without what it never opens, and with sounds at the rate they are mixed.
const given = new Paks(readFileSync(data + '/pak0.pak'), readFileSync(data + '/pak1.pak')).files, kept = [], names = {};
for (const [name, d] of given) {
  if (/\.(lit|dem)$|^qwprogs|^maps\/dev\.bsp$/.test(name)) continue;
  const w = /\.wav$/.test(name) && wave(d);
  if (/^maps\/lq_e0m\d\.bsp$/.test(name)) names[name.slice(5, -4)] = /"message"\s*"([^"]+)"/.exec(d.subarray(d.readInt32LE(4), d.readInt32LE(4) + d.readInt32LE(8)).toString('latin1'))?.[1] ?? name;
  if (!w) { kept.push([name, d]); continue; }
  const cue = w.loop >= 0 ? 36 : 0, b = Buffer.alloc(44 + w.data.length + cue);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(11025, 24); b.writeUInt32LE(11025, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  if (cue) { b.write('cue ', 36); b.writeUInt32LE(28, 40); b.writeUInt32LE(1, 44); b.writeUInt32LE(w.loop, 68); }
  b.write('data', 36 + cue); b.writeUInt32LE(w.data.length, 40 + cue); for (let i = 0; i < w.data.length; i++) b[44 + cue + i] = w.data[i] + 128;
  kept.push([name, b]);
}
const head = Buffer.alloc(12), list = Buffer.alloc(kept.length * 64); let pos = 12;
head.write('PACK'); kept.forEach(([n, d], i) => { list.write(n, i * 64, 'latin1'); list.writeInt32LE(pos, i * 64 + 56); list.writeInt32LE(d.length, i * 64 + 60); pos += d.length; });
head.writeInt32LE(pos, 4); head.writeInt32LE(list.length, 8);
const z = deflateSync(Buffer.concat([head, ...kept.map(k => k[1]), list]), { level: 9 }); writeFileSync(out + '/game.bin', z);
writeFileSync(out + '/index.html', readFileSync(at('index.html'), 'utf8').replace('/*total*/1', z.length).replace('/*levels*/', Object.entries(names).sort().map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')));
const text = f => readFileSync(f, 'utf8'), docs = data + '/docs/';
writeFileSync(out + '/licenses.txt', ['COPYING', 'freedoom-docs/COPYING.adoc', 'misc-docs/LibreProgsDeluxe.md', 'misc-docs/COPYING'].map(f => `==== LibreQuake: ${f}\n\n${text(docs + f)}`).join('\n\n'));
writeFileSync(out + '/source.txt', 'Both halves are built from https://github.com/id-Software/Quake at bf4ac424ce754894ac8f1dae6a3981954bc9852d by native/build.js below, with wasi-sdk 24. The JavaScript is served as it is, in rbi/.\nGame code: https://github.com/lavenderdotpet/LibreQuake\n' + readdirSync(at('../native')).map(f => `\n==== native/${f}\n\n${text(at('../native/' + f))}`).join(''));
console.log('page', names, (z.length / 1e6).toFixed(1) + ' MB');
