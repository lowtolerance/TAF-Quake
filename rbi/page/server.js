// SPDX-License-Identifier: GPL-2.0-or-later
// The far end of the line: Quake, and the half that turns what it drew into packets. The page gets those packets and nothing else.
import { Quake, Paks } from './rbi/engine.js';
import { Host } from './rbi/host.js';

const FPS = 60;
let game, run = 0, rate = 6000, send = null;
const get = async url => { const r = await fetch(url); if (!r.ok) throw Error(`Could not load ${url}`); return r; };
async function load() {
  const module = get('./engine.wasm').then(r => r.arrayBuffer()).then(b => WebAssembly.compile(b)), r = await get('./game.bin'), reader = r.body.getReader(), parts = [];
  for (let n = 0; ;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; postMessage({ loaded: n }); }
  const pak = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  game = { module: await module, paks: new Paks(pak) };
  postMessage({ ready: true });
}
function play({ level, skill }) {
  const me = ++run, line = [], ready = []; // ready: packets not yet on the line. line: on their way, each with the time its last byte lands
  let host = null, free = performance.now(), due = free;
  const quake = new Quake({ ...game, fps: FPS, frame(p, c, notes) {
    const now = performance.now(), wait = Math.max(0, free - now), room = rate === Infinity ? 24000 : Math.max(0, rate / FPS * 2 - wait * rate / 1000);
    const packet = host.frame(p, c, notes, room), size = packet.length;
    free = Math.max(free, now) + size / rate * 1000;
    line.push({ packet, at: free, art: host.stats.art, exact: host.exact });
  } });
  host = new Host({ ...game, quake });
  quake.command(`skill ${skill};map ${level}`);
  send = m => { if (m.key) quake.key(m.key, m.down); else if (m.look) quake.look(...m.look); else if (m.walk) quake.walk(...m.walk); };
  (function step() {
    if (me !== run) return;
    const now = performance.now();
    while (line.length && line[0].at <= now) { const { packet, art, exact } = line.shift(); postMessage({ run: me, packet, art: Object.values(art).reduce((a, b) => a + b, 0), exact }, [packet.buffer]); }
    // When the line falls behind, the game waits for it.
    if (now >= due && free - now < 120) {
      due = Math.max(due + 1000 / FPS, now - 50);
      if (!quake.step()) return postMessage({ run: me, over: true });
    }
    setTimeout(step, 2);
  })();
}
onmessage = ({ data: m }) => { if (m.play) { try { play(m.play); } catch (e) { postMessage({ failed: e.message }); } } else if (m.rate) rate = m.rate; else if (m.stop) run++; else send?.(m); };
load().catch(e => postMessage({ failed: e.message }));
