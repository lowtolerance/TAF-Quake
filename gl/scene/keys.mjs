// SPDX-License-Identifier: GPL-2.0-or-later
// Kitty keys and pointer reports in, Quake's own key numbers out.
const SPECIAL = new Map([[9, 9], [13, 13], [27, 27], [127, 127], [57441, 134], [57447, 134], [57442, 133], [57448, 133], [57443, 132], [57449, 132], [57414, 13]]), LETTER = { A: 128, B: 129, D: 130, C: 131, H: 151, F: 152, P: 135, Q: 136, S: 138 }, TILDE = { 2: 147, 3: 148, 5: 150, 6: 149, 1: 151, 4: 152, 7: 151, 8: 152, 11: 135, 12: 136, 13: 137, 14: 138, 15: 139, 17: 140, 18: 141, 19: 142, 20: 143, 21: 144, 23: 145, 24: 146 }, MOUSE = 200, WHEEL = [239, 240];
export class Keys {
  constructor(to) { Object.assign(this, { to, tail: '', x: null, y: null, wide: 0, high: 0, edge: [0, 0], buttons: 0, last: 0 }); }
  input(bytes) {
    this.tail += bytes.toString('latin1');
    for (;;) {
      const s = this.tail; if (!s) return; let n = 1, m;
      if (s[0] === '\x1b') {
        if (s.length < 2) return;
        if (s[1] === '_' || s[1] === 'P') { const e = s.indexOf('\x1b\\', 2); if (e < 0) { if (s.length > 4096) this.tail = ''; return; } n = e + 2; }
        else if (s[1] === '[') { m = /^\x1b\[([<=>?]?)([0-9;:]*)([@-~])/.exec(s); if (!m) { if (/^\x1b\[[<=>?]?[0-9;:]*$/.test(s) && s.length < 64) return; n = 2; } else { n = m[0].length; this.one(m[1], m[2], m[3]); } }
      }
      this.tail = s.slice(n);
    }
  }
  one(mark, args, final) {
    if (mark === '<' && (final === 'M' || final === 'm')) return this.pointer(args.split(';').map(Number), final === 'M');
    if (mark || (final === 'n')) return; const [code = '', mods = ''] = args.split(';'), value = parseInt(code) || 0, event = Number(mods.split(':')[1] ?? 1), k = final === 'u' ? SPECIAL.get(value) ?? (value >= 32 && value < 127 ? value : 0) : final === '~' ? TILDE[value] : LETTER[final]; if (!k) return;
    this.to.key(k, event === 3 ? 0 : 1);
  }
  pointer([b, x, y], down) {
    if (![b, x, y].every(Number.isInteger)) return; this.wide = Math.max(this.wide, x); this.high = Math.max(this.high, y);
    if (b & 64) { const k = WHEEL[b & 1]; this.to.key(k, 1); this.to.key(k, 0); return; }
    // The pointer stops at the sides of the window. Resting there keeps the turn going.
    if (this.x !== null) this.to.look(x - this.x, y - this.y); this.x = x; this.y = y; this.edge = [this.wide > 300 ? (x <= 2 ? -1 : x >= this.wide - 1 ? 1 : 0) : 0, 0];
    if (!(b & 32)) { const k = MOUSE + [0, 2, 1][b & 3]; if (b & 3 ^ 3) this.to.key(k, down ? 1 : 0); }
  }
  tick(now) { const d = Math.min(50, now - this.last); this.last = now; if (this.edge[0]) this.to.look(this.edge[0] * d * 0.9, 0); }
}
