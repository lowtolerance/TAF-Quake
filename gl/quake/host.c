// SPDX-License-Identifier: GPL-2.0-or-later
// The machine GLQuake thinks it is on: no screen, no sound card, and a clock that ticks exactly 60 times a second.
#include "quakedef.h"
#include <stdarg.h>
extern kbutton_t in_attack, in_jump; extern int in_impulse;
#include <sys/stat.h>
#include <unistd.h>
#include <fcntl.h>
qboolean isDedicated; viddef_t vid; unsigned short d_8to16table[256]; unsigned d_8to24table[256]; unsigned char d_15to8table[65536];
int texture_mode = GL_LINEAR, texture_extension_number = 1; float gldepthmin, gldepthmax; cvar_t gl_ztrick = {"gl_ztrick", "1"};
const char *gl_vendor, *gl_renderer, *gl_version, *gl_extensions; void (*qglColorTableEXT)(int, int, int, int, int, const void *); void (*qgl3DfxSetPaletteEXT)(unsigned *);
qboolean is8bit, isPermedia, gl_mtexable; int scr_w = 640, scr_h = 480; static double now;
void D_BeginDirectRect(int x, int y, byte *p, int w, int h) {} void D_EndDirectRect(int x, int y, int w, int h) {}
void VID_Shutdown(void) {} void VID_ShiftPalette(unsigned char *p) {} qboolean VID_Is8bit(void) { return is8bit; }
void VID_SetPalette(unsigned char *p) { int i; for (i = 0; i < 256; i++) d_8to24table[i] = 255u << 24 | p[i*3] | p[i*3+1] << 8 | p[i*3+2] << 16; d_8to24table[255] &= 0xffffff; }
void GL_BeginRendering(int *x, int *y, int *w, int *h) { *x = *y = 0; *w = scr_w; *h = scr_h; }
void glXSwapBuffers(void *, unsigned long); void GL_EndRendering(void) { glFlush(); glXSwapBuffers(0, 0); }
void VID_Init(unsigned char *pal) {
  int i; Cvar_RegisterVariable(&gl_ztrick);
  vid.maxwarpwidth = 320; vid.maxwarpheight = 200; vid.colormap = host_colormap; vid.fullbright = 256 - LittleLong(*((int *)vid.colormap + 2048));
  vid.conwidth = vid.width = scr_w; vid.conheight = vid.height = scr_h; vid.aspect = (float)scr_h / scr_w * 320 / 240; vid.numpages = 2; vid.recalc_refdef = 1;
  // What GL_Init does in id's gl_vidlinuxglx.c.
  gl_vendor = glGetString(GL_VENDOR); gl_renderer = glGetString(GL_RENDERER); gl_version = glGetString(GL_VERSION); gl_extensions = glGetString(GL_EXTENSIONS);
  glClearColor(1, 0, 0, 0); glCullFace(GL_FRONT); glEnable(GL_TEXTURE_2D); glEnable(GL_ALPHA_TEST); glAlphaFunc(GL_GREATER, 0.666); glPolygonMode(GL_FRONT_AND_BACK, GL_FILL); glShadeModel(GL_FLAT);
  glTexParameterf(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR); glTexParameterf(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR); glTexParameterf(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT); glTexParameterf(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_REPEAT);
  glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA); glTexEnvf(GL_TEXTURE_ENV, GL_TEXTURE_ENV_MODE, GL_REPLACE);
  for (i = 0; i < 768; i++) { float g = pow((pal[i] + 1) / 256.0, 0.7) * 255 + 0.5; pal[i] = g > 255 ? 255 : g; } // its default gamma
  VID_SetPalette(pal);
}
void IN_Init(void) {} void IN_Shutdown(void) {} void IN_Commands(void) {} 
// Live play. The other side says when to take a step and what was pressed, and gets each picture with the sound up to it.
// Words on the way in: 1 step, microseconds | 2 key, down | 3 across, down (pointer, 1/16 pixels) | 4 length, then a command.
static int live, mouse[2]; static unsigned heard; extern int paintedtime; void glcapNote(unsigned, const void *, unsigned);
qboolean SNDDMA_Init(void) {
  static short ring[32768]; if (!live) return false;
  memset((void *)&sn, 0, sizeof sn); shm = &sn; sn.splitbuffer = 0; sn.samplebits = 16; sn.speed = 22050; sn.channels = 2; sn.samples = 32768; sn.soundalive = sn.gamealive = true; sn.submission_chunk = 1; sn.buffer = (void *)ring; return true;
}
int SNDDMA_GetDMAPos(void) { return shm ? shm->samplepos = (unsigned)((now - 1) * 22050) * 2 & 32767 : 0; }
void SNDDMA_Shutdown(void) {} void SNDDMA_Submit(void) {}
static void speak(void) {
  static int from; static unsigned o[8193]; int n, i; if (!live || !shm) return; if (from > paintedtime || paintedtime - from > 8192) from = paintedtime - 1; n = paintedtime - from; if (n < 1) return;
  for (i = 0; i < n; i++) o[1 + i] = ((unsigned *)shm->buffer)[(from + i) & 16383]; from = paintedtime; o[0] = 22050; glcapNote(64, o, n + 1);
}
static int next(int *a, int n) { return fread(a, 4, n, stdin) == n; }
static double listen(void) { // until the next step, whose length this is, or 0 at the end
  int k, a[2]; static char text[1024];
  while (next(&k, 1)) {
    if (k == 1) { if (!next(a, 1)) break; return a[0] / 1e6; }
    else if (k == 2) { if (!next(a, 2)) break; if (a[0] > 0 && a[0] < 256) Key_Event(a[0], a[1]); { unsigned b = a[0] == K_LEFTARROW ? 1 << 16 : a[0] == K_RIGHTARROW ? 1 << 17 : a[0] == 's' ? 0x800 : 0; if (a[1]) heard |= b; else heard &= ~b; } }
    else if (k == 3) { if (!next(a, 2)) break; mouse[0] += a[0]; mouse[1] += a[1]; }
    else if (k == 4) { if (!next(a, 1) || a[0] < 0 || a[0] > 1000 || fread(text, 1, a[0], stdin) != a[0]) break; text[a[0]] = 0; Cbuf_AddText(text); }
    else break;
  }
  return 0;
}
static void look(usercmd_t *c) {
  float x = mouse[0] / 16. * sensitivity.value, y = mouse[1] / 16. * sensitivity.value; mouse[0] = mouse[1] = 0; if (key_dest != key_game || cl.paused || cl.intermission || cls.demoplayback) return;
  cl.viewangles[YAW] -= m_yaw.value * x; if (y) { V_StopPitchDrift(); cl.viewangles[PITCH] += m_pitch.value * y; if (cl.viewangles[PITCH] > 80) cl.viewangles[PITCH] = 80; if (cl.viewangles[PITCH] < -70) cl.viewangles[PITCH] = -70; }
}
static FILE *h[32]; static int slot(FILE *f) { int i; for (i = 1; i < 32; i++) if (!h[i]) { h[i] = f; return i; } Sys_Error("files"); return 0; }
int Sys_FileOpenRead(char *p, int *o) { FILE *f = fopen(p, "rb"); int n; if (!f) { *o = -1; return -1; } fseek(f, 0, 2); n = ftell(f); rewind(f); *o = slot(f); return n; }
int Sys_FileOpenWrite(char *p) { FILE *f = fopen(p, "wb"); return f ? slot(f) : -1; }
void Sys_FileClose(int i) { if (i > 0) fclose(h[i]), h[i] = 0; } void Sys_FileSeek(int i, int p) { fseek(h[i], p, 0); }
int Sys_FileRead(int i, void *d, int n) { return fread(d, 1, n, h[i]); } int Sys_FileWrite(int i, void *d, int n) { return fwrite(d, 1, n, h[i]); }
int Sys_FileTime(char *p) { struct stat s; return stat(p, &s) ? -1 : s.st_mtime; } void Sys_mkdir(char *p) { mkdir(p, 0777); }
void Sys_MakeCodeWriteable(unsigned long a, unsigned long n) {} void Sys_DebugLog(char *f, char *m, ...) {} char *Sys_ConsoleInput(void) { return 0; } void Sys_Sleep(void) {} void Sys_SendKeyEvents(void) {}
void Sys_LowFPPrecision(void) {} void Sys_HighFPPrecision(void) {} void Sys_SetFPCW(void) {}
void Sys_Error(char *m, ...) { va_list a; va_start(a, m); vfprintf(stderr, m, a); fputc('\n', stderr); exit(1); } void Sys_Quit(void) { Host_Shutdown(); exit(0); }
void Sys_Printf(char *m, ...) { va_list a; if (!getenv("LOUD")) return; va_start(a, m); vfprintf(stderr, m, a); }
double Sys_FloatTime(void) { return now; }
// Made-up play: runs toward open space it has seen least of, turns like a mouse does, and shoots a good deal. God mode, all weapons.
static unsigned seed = 7; static float dice(void) { seed = seed * 1103515245u + 12345; return seed / 4294967296.0; }
static byte been[4096]; static float want, pitch, speed; static int ticks, hold;
static byte *place(vec3_t o) { int x = floor(o[0] / 96), y = floor(o[1] / 96), z = floor(o[2] / 96); return &been[(unsigned)(x * 73 ^ y * 179 ^ z * 283) & 4095]; }
static void bot(usercmd_t *c) {
  edict_t *e = svs.clients[0].edict; vec3_t to, lo = {-16, -16, -6}, hi = {16, 16, 32}; int i, k; float best = -1e9, turn; trace_t t;
  if (++ticks == 2) Cbuf_AddText("god\nimpulse 9\n");
  if (*place(e->v.origin) < 250 && ticks % 8 == 0) ++*place(e->v.origin);
  if (ticks % 12 == 0) {
    for (i = 0; i < 24; i++) {
      float yaw = i * 15 * M_PI / 180, score, off = anglemod(i * 15 - cl.viewangles[YAW]); if (off > 180) off -= 360;
      to[0] = e->v.origin[0] + cos(yaw) * 600; to[1] = e->v.origin[1] + sin(yaw) * 600; to[2] = e->v.origin[2];
      t = SV_Move(e->v.origin, lo, hi, to, MOVE_NOMONSTERS, e); score = t.fraction * 600 > 300 ? 300 : t.fraction * 600;
      for (k = 1; k < 5; k++) { vec3_t m; int j; for (j = 0; j < 3; j++) m[j] = e->v.origin[j] + (t.endpos[j] - e->v.origin[j]) * k / 5; score -= *place(m) * 6; }
      score -= fabs(off) * .35 + dice() * 20; if (score > best) best = score, want = i * 15;
    }
    if (dice() < .15) pitch = (dice() - .5) * 30;
  }
  turn = anglemod(want - cl.viewangles[YAW]); if (turn > 180) turn -= 360;
  speed += (turn * 7 - speed) * .25; if (speed > 300) speed = 300; if (speed < -300) speed = -300;
  cl.viewangles[YAW] = anglemod(cl.viewangles[YAW] + speed / 60); cl.viewangles[PITCH] += (pitch - cl.viewangles[PITCH]) * .06;
  c->forwardmove += fabs(turn) > 70 ? 120 : 400; c->sidemove += sin(ticks / 40.) * 60;
  if (ticks % 90 == 0) hold = dice() < .5 ? 30 + dice() * 50 : 0;
  if (hold) hold--; in_attack.state = hold > 0 ? 1 : 0; in_jump.state = dice() < .01 || (fabs(e->v.velocity[0]) + fabs(e->v.velocity[1]) < 20 && ticks % 30 == 0) ? 3 : 0;
  if (ticks % 400 == 200) in_impulse = 2 + dice() * 7;
}
static int play; void IN_Move(usercmd_t *c) { if (live) look(c); if (play && sv.active && cl.viewentity == 1 && !cl.intermission) bot(c); }
int main(int c, char **v) {
  static quakeparms_t p; int i, most = 1 << 30, seen = 0; p.memsize = 64 << 20; p.membase = malloc(p.memsize); p.basedir = ".";
  COM_InitArgv(c, v); live = COM_CheckParm("-live"); p.argc = com_argc; p.argv = com_argv; if ((i = COM_CheckParm("-frames"))) most = atoi(com_argv[i + 1]);
  now = 1; srand(1); Host_Init(&p);
  if ((play = COM_CheckParm("-play"))) { Cbuf_AddText(va("stopdemo;skill 1;record %s %s\n", com_argv[play + 2], com_argv[play + 1])); if ((i = COM_CheckParm("-seed"))) seed = atoi(com_argv[i + 1]); }
  if (live) { double d; while ((d = listen()) > 0) { now += d; glcapNote(65, &heard, 1); Host_Frame(d); speak(); glcapNote(66, 0, 0); } Host_Shutdown(); return 0; }
  for (i = 0; i < most; i++) { now += 1 / 60.; Host_Frame(1 / 60.); if (cls.demoplayback) seen = 1; else if (seen && !play) break; }
  if (play) { Cmd_ExecuteString("stop", src_command); }
  Host_Shutdown(); return 0;
}
