// SPDX-License-Identifier: GPL-2.0-or-later
// Builds both halves from an outside checkout of id-Software/Quake. That checkout is never changed.
// node native/build.js /path/to/Quake/WinQuake /path/to/wasi-sdk out/
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const [source, sdk, out] = process.argv.slice(2).map(p => resolve(p));
if (!out) throw Error('node build.js WinQuake wasi-sdk out');
const here = fileURLToPath(new URL('.', import.meta.url)), list = s => s.trim().split(/\s+/).map(x => x + '.c');
const draw = `d_edge d_fill d_init d_modech d_part d_polyse d_scan d_sky d_sprite d_surf d_vars d_zpoint draw mathlib nonintel
  r_aclip r_alias r_bsp r_draw r_edge r_efrag r_light r_main r_misc r_part r_sky r_sprite r_surf r_vars`;
const engine = list(draw + ` cl_demo cl_input cl_main cl_parse cl_tent chase cmd common console crc cvar host host_cmd keys menu model net_loop net_main net_vcr
  pr_cmds pr_edict pr_exec screen sbar sv_main sv_phys sv_move sv_user view wad world zone cd_null`), client = list(draw + ' snd_dma snd_mix');

// One change to id's source: it must be there, and there as often as expected.
function swap(text, from, to, times = 1) {
  const n = text.split(from).length - 1;
  if (n !== times) throw Error(`Found ${n} of ${times}: ${from}`);
  return text.split(from).join(to);
}
const body = (text, name, line) => {
  const at = text.search(new RegExp(`^(void|int|static void)\\s+${name}\\s*\\([^;{]*\\)\\s*\\{`, 'm'));
  if (at < 0) throw Error('No function ' + name);
  const open = text.indexOf('{', at) + 1;
  return text.slice(0, open) + ' ' + line + text.slice(open);
};
// Each global defined once. Old linkers merged them, WebAssembly's does not.
const header = (f, t) => f !== 'd_local.h' ? t : swap(swap(swap(t, '\nfixed16_t\tsadjust', '\nextern fixed16_t\tsadjust'), '\nfixed16_t\tbbextents', '\nextern fixed16_t\tbbextents'), '\nvoid (*prealspandrawer)', '\nextern void (*prealspandrawer)');
function adapt(file, t, half) {
  // Old C let this be called unseen, with other argument sizes.
  if (file === 'chase.c') t = swap(t, '#include "quakedef.h"', '#include "quakedef.h"\nqboolean SV_RecursiveHullCheck(hull_t *, int, float, float, vec3_t, vec3_t, trace_t *);');
  if (file === 'model.c') t = t.replaceAll('->vecs[0][j]', '->vecs[j/4][j%4]');
  if (file === 'r_part.c') {
    t = t.replaceAll('avelocities[0][i]', 'avelocities[i/3][i%3]').replaceAll('rand()', 'taf_rand()');
    for (const [name, line] of [['R_EntityParticles', 'RBI_Part(PART_ENTITY, ent->origin, 0, 0, 0);'], ['R_ClearParticles', 'RBI_Part(PART_CLEAR, vec3_origin, 0, 0, 0);'],
      ['R_ParticleExplosion', 'RBI_Part(PART_BLAST, org, 0, 0, 0);'], ['R_ParticleExplosion2', 'RBI_Part(PART_BLAST2, org, 0, colorStart, colorLength);'],
      ['R_BlobExplosion', 'RBI_Part(PART_BLOB, org, 0, 0, 0);'], ['R_RunParticleEffect', 'RBI_Part(PART_RUN, org, dir, color, count);'],
      ['R_LavaSplash', 'RBI_Part(PART_LAVA, org, 0, 0, 0);'], ['R_TeleportSplash', 'RBI_Part(PART_TELEPORT, org, 0, 0, 0);'],
      ['R_RocketTrail', 'RBI_Part(PART_TRAIL, start, end, type, 0);']]) t = body(t, name, line);
  }
  if (file === 'draw.c') for (const [name, line] of [['Draw_Character', 'if ((num & 127) != 32) RBI_Draw(DRAW_CHAR, x, y, num & 255, 0, 0);'], ['Draw_Pic', 'RBI_Pic(DRAW_PIC, x, y, pic);'],
    ['Draw_TransPic', 'RBI_Pic(DRAW_TRANS, x, y, pic);'], ['Draw_TransPicTranslate', 'RBI_Pic(DRAW_TRANS, x, y, pic);'], ['Draw_TileClear', 'RBI_Draw(DRAW_TILE, x, y, w, h, 0);'],
    ['Draw_Fill', 'RBI_Draw(DRAW_FILL, x, y, w, h, c);'], ['Draw_FadeScreen', 'RBI_Draw(DRAW_FADE, 0, 0, 0, 0, 0);']]) t = body(t, name, line);
  // A space draws nothing, in either of its two colors.
  if (file === 'draw.c') t = swap(t, '// draw the pic\n\tif (r_pixbytes == 1)\n\t{\n\t\tdest = vid.conbuffer;', '// draw the pic\n\tRBI_Draw(DRAW_BACK, lines, 0, 0, 0, 0);\n\tif (r_pixbytes == 1)\n\t{\n\t\tdest = vid.conbuffer;');
  // Faces here share edges with whichever neighbor came first, and take its rounding and nearest point along.
  // The client knows fewer neighbors, so both halves work each face out by itself.
  if (file === 'r_draw.c' && !process.env.SHARE_EDGES) t = swap(t, 'if (!insubmodel)', 'if (0)', 2);
  if (file === 'd_edge.c') t = swap(t, '\nint\t\t\tscreenwidth;', '\nextern int\tscreenwidth;');
  if (half === 'engine') {
    if (file === 'd_edge.c') t = swap(t, 'if (!s->spans)\n\t\t\t\tcontinue;\n\n\t\t\tr_drawnpolycount++;', 'if (!s->spans)\n\t\t\t\tcontinue;\n\t\t\tRBI_Surf(s);\n\t\t\tr_drawnpolycount++;');
    if (file === 'r_bsp.c') t = body(t, 'R_RecursiveClipBPoly', 'RBI_Node(pnode);');
    if (file === 'r_efrag.c') t = swap(t, '\tsides = BOX_ON_PLANE_SIDE(r_emins, r_emaxs, splitplane);\n\t\n\tif (sides == 3)\n\t{\n\t// remember first splitter', '\tRBI_Node(node);\n\tsides = BOX_ON_PLANE_SIDE(r_emins, r_emaxs, splitplane);\n\t\n\tif (sides == 3)\n\t{\n\t// remember first splitter');
    if (file === 'r_light.c') t = swap(t, '\tif (r < r_refdef.ambientlight)\n\t\tr = r_refdef.ambientlight;\n', '\tif (r < r_refdef.ambientlight)\n\t\tr = r_refdef.ambientlight;\n\tRBI_Light(r);\n');
    if (file === 'r_alias.c') t = swap(t, '\tR_AliasSetupFrame ();\n', '\tR_AliasSetupFrame ();\n\tRBI_Alias((int)r_apverts, (int)r_affinetridesc.pskin);\n');
    if (file === 'r_sprite.c') t = swap(t, 'r_spritedesc.pspriteframe = R_GetSpriteframe (psprite);', 'r_spritedesc.pspriteframe = R_GetSpriteframe (psprite); RBI_Sprite(r_spritedesc.pspriteframe);');
    if (file === 'r_main.c') {
      t = swap(t, '\tR_SetupFrame ();\n', '\tRBI_Begin();\n\tR_SetupFrame ();\n');
      t = swap(t, '\tV_SetContentsColor (r_viewleaf->contents);', '\tRBI_View();\n\tV_SetContentsColor (r_viewleaf->contents);');
      t = body(t, 'R_NewMap', 'RBI_Level();');
    }
    if (file === 'view.c') {
      const at = t.indexOf('R_PushDlights ();');
      t = t.slice(0, at) + 'RBI_RoundView();\n\t' + t.slice(at);
      const last = t.lastIndexOf('basepal = host_basepal;');
      t = t.slice(0, last) + 'RBI_Tint();\n\t' + t.slice(last);
    }
    if (file === 'cl_main.c') t = swap(t, '// rotate binary objects locally', 'RBI_Round(ent);\n// rotate binary objects locally');
    // One step is exactly one step, without the rounding of a running clock.
    if (file === 'host.c') {
      t = swap(t, 'host_frametime = realtime - oldrealtime;', 'host_frametime = time;');
      t = swap(t, 'if (setjmp (host_abortserver) )', 'if (0)');
      t = swap(t, 'longjmp (host_abortserver, 1);', 'Sys_Error("Game ended");', 2);
    }
  } else {
    // The client holds only what it was sent. Anything else is a solid wall to it, and never a crash.
    if (file === 'r_bsp.c') {
      t = swap(t, '\t\t\tif (d <= 0)\n\t\t\t\treturn;\n', '\t\t\tif (d <= 0) { clipflags = 16; break; }\n');
      t = swap(t, '(surf->visframe == r_framecount)', '(surf->texinfo && clipflags != 16)', 2);
    }
    if (file === 'r_main.c') { t = body(t, 'R_MarkLeaves', 'return;'); t = swap(t, 'if (!cl_entities[0].model || !cl.worldmodel)', 'if (0)'); }
    if (file === 'draw.c') {
      // The heading it stamps on is already in the picture that was sent.
      t = swap(t, 'conback = Draw_CachePic ("gfx/conback.lmp");', 'extern qpic_t *taf_conback(void); conback = taf_conback();');
      t = swap(t, 'for (x=0 ; x<strlen(ver) ; x++)', 'for (x=0 ; 0 ; x++)');
      t += '\nvoid Tile_Set(qpic_t *p) { r_rectdesc.width = p->width; r_rectdesc.height = p->height; r_rectdesc.ptexbytes = p->data; r_rectdesc.rowbytes = p->width; }\n';
    }
    // The mixer runs when the page asks for samples, not by the clock.
    if (file === 'snd_dma.c') t = swap(t, '// mix some sound\n\tS_Update_();', '');
    // Its picture may have changed while it stood still.
    if (file === 'r_sky.c') t = swap(t, 'if ((xshift == xlast) && (yshift == ylast))\n\t\treturn;', '');
    if (file === 'r_light.c') t = body(t, 'R_LightPoint', 'return currententity->dlightbits;');
  }
  return '#include "log.h"\n' + t;
}
// WebAssembly has no long jumps. Nothing needs them once the two above are gone.
const shim = '#ifndef TAF_SETJMP_H\n#define TAF_SETJMP_H\ntypedef int jmp_buf[1];\n#endif\n';

mkdirSync(out, { recursive: true });
for (const [half, units, own, flags] of [
  ['engine', engine, ['log.c', 'engine.c'], ['-Wl,-z,stack-size=4194304', '-Wl,--initial-memory=134217728', '-Wl,--max-memory=268435456']],
  ['client', client, ['client.c'], ['-DTAF_CLIENT', '-Wl,-z,stack-size=4194304', '-Wl,--initial-memory=33554432', '-Wl,--max-memory=268435456']],
]) {
  const work = mkdtempSync(join(tmpdir(), 'rbi-quake-'));
  try {
    for (const f of readdirSync(source).filter(x => x.endsWith('.h') || x === 'progdefs.q1')) writeFileSync(join(work, f), header(f, readFileSync(join(source, f), 'latin1').replaceAll('\r\n', '\n')), 'latin1');
    writeFileSync(join(work, 'setjmp.h'), shim);
    writeFileSync(join(work, 'log.h'), readFileSync(join(here, 'log.h')));
    for (const f of units) writeFileSync(join(work, f), adapt(f, readFileSync(join(source, f), 'latin1').replaceAll('\r\n', '\n'), half), 'latin1');
    for (const f of own) writeFileSync(join(work, f), readFileSync(join(here, f)));
    const r = spawnSync(join(sdk, 'bin/clang'), ['-std=gnu11', '-O3', '-fno-common', '-fno-strict-aliasing', '-fwrapv', '-ffp-contract=off', '-w', '-Wno-error=implicit-function-declaration', '-Wno-error=implicit-int', '-Wno-error=int-conversion', '-mexec-model=reactor', '-msign-ext', '-mbulk-memory', '-mnontrapping-fptoint',
      '-I.', ...units, ...own, '-o', join(out, half + '.wasm'), '-Wl,--strip-all', ...flags, '-lm'], { cwd: work, stdio: 'inherit' });
    if (r.status) process.exit(r.status);
    console.log(half, statSync(join(out, half + '.wasm')).size);
  } finally { rmSync(work, { recursive: true, force: true }); }
}
