// SPDX-License-Identifier: GPL-2.0-or-later
// A stand-in libGL. It draws nothing and asks nobody: it writes down what the program asked for, and answers questions itself.
// Log: 32-bit words, native order. Each record: op | words<<8, then that many words. Images: word counts cover padded bytes.
// GLCAP=file names the log, and - is standard output. Begin..End becomes one record with every vertex's own attributes filled in.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <unistd.h>
#include "ops.h"
typedef unsigned int u32; typedef unsigned char u8;
#define API __attribute__((visibility("default")))
static FILE *f; static u32 queries, stalls, frames; static double wire; // wire: what GLX would have sent
static void fin(void) { if (f) { fclose(f); f = 0; fprintf(stderr, "glcap: %u frames, %u questions a real server would have been asked, %.0f bytes as GLX\n", frames, queries, wire); } }
static void put(u32 op, const void *p, u32 n) {
  if (!f) { const char *s = getenv("GLCAP"); f = s && !strcmp(s, "-") ? fdopen(dup(1), "wb") : fopen(s ? s : "gl.cap", "wb"); if (!f) { perror("GLCAP"); exit(1); } setvbuf(f, 0, _IOFBF, 1 << 20); atexit(fin); }
  u32 h = op | n << 8; fwrite(&h, 4, 1, f); if (n) fwrite(p, 4, n, f);
}
static int inside; static float cur[6] = {0, 0, 1, 1, 1, 1}; // u v r g b a
static u32 *vb, vn, vcap, vmode, vflag;
static void rec(u32 op, int n, const u32 *a) { if (inside) { fprintf(stderr, "glcap: op %u inside Begin\n", op); exit(1); } wire += 4 + 4 * n; put(op, a, n); }
#define F(x) ({ union { float f; u32 u; } q; q.f = (float)(x); q.u; })
#define R(op, ...) do { u32 a_[] = {__VA_ARGS__}; rec(op, sizeof a_ / 4, a_); } while (0)

// Matrices, only so that questions about them can be answered here.
typedef struct { float m[16]; } M; static M st[3][64]; static int sp[3], mm; static int ready;
static M *top(void) { if (!ready) { ready = 1; for (int k = 0; k < 3; k++) for (int i = 0; i < 16; i++) st[k][0].m[i] = i % 5 == 0; } return &st[mm][sp[mm]]; }
static void mul(const float *b) { M *t = top(), r; for (int c = 0; c < 4; c++) for (int i = 0; i < 4; i++) { float s = 0; for (int k = 0; k < 4; k++) s += t->m[k * 4 + i] * b[c * 4 + k]; r.m[c * 4 + i] = s; } *t = r; }
API void glMatrixMode(u32 m) { top(); mm = m == 0x1701 ? 1 : m == 0x1702 ? 2 : 0; R(O_MATRIXMODE, m); }
API void glLoadIdentity(void) { M *t = top(); for (int i = 0; i < 16; i++) t->m[i] = i % 5 == 0; rec(O_IDENTITY, 0, 0); }
API void glPushMatrix(void) { top(); if (sp[mm] < 63) { st[mm][sp[mm] + 1] = st[mm][sp[mm]]; sp[mm]++; } rec(O_PUSH, 0, 0); }
API void glPopMatrix(void) { if (sp[mm]) sp[mm]--; rec(O_POP, 0, 0); }
API void glLoadMatrixf(const float *m) { memcpy(top()->m, m, 64); rec(O_LOADMATRIX, 16, (const u32 *)m); }
API void glMultMatrixf(const float *m) { mul(m); rec(O_MULTMATRIX, 16, (const u32 *)m); }
API void glTranslatef(float x, float y, float z) { float b[16] = {1,0,0,0,0,1,0,0,0,0,1,0,x,y,z,1}; mul(b); R(O_TRANSLATE, F(x), F(y), F(z)); }
API void glScalef(float x, float y, float z) { float b[16] = {x,0,0,0,0,y,0,0,0,0,z,0,0,0,0,1}; mul(b); R(O_SCALE, F(x), F(y), F(z)); }
API void glRotatef(float a, float x, float y, float z) {
  float l = sqrtf(x*x + y*y + z*z), c = cosf(a * M_PI / 180), s = sinf(a * M_PI / 180), d = 1 - c, X = x, Y = y, Z = z; if (l > 0) X /= l, Y /= l, Z /= l;
  float b[16] = {X*X*d+c, Y*X*d+Z*s, X*Z*d-Y*s, 0, X*Y*d-Z*s, Y*Y*d+c, Y*Z*d+X*s, 0, X*Z*d+Y*s, Y*Z*d-X*s, Z*Z*d+c, 0, 0,0,0,1}; mul(b); R(O_ROTATE, F(a), F(x), F(y), F(z)); }
API void glFrustum(double l, double r, double b, double t, double n, double z) { float m[16] = {2*n/(r-l),0,0,0,0,2*n/(t-b),0,0,(r+l)/(r-l),(t+b)/(t-b),-(z+n)/(z-n),-1,0,0,-2*z*n/(z-n),0}; mul(m); R(O_FRUSTUM, F(l), F(r), F(b), F(t), F(n), F(z)); }
API void glOrtho(double l, double r, double b, double t, double n, double z) { float m[16] = {2/(r-l),0,0,0,0,2/(t-b),0,0,0,0,-2/(z-n),0,-(r+l)/(r-l),-(t+b)/(t-b),-(z+n)/(z-n),1}; mul(m); R(O_ORTHO, F(l), F(r), F(b), F(t), F(n), F(z)); }

API void glBegin(u32 m) { if (inside) exit(1); inside = 1; vmode = m; vn = 0; vflag = 0; wire += 8; }
static void vert(float x, float y, float z) {
  if (!inside) return;
  if ((vn + 1) * 9 > vcap) vb = realloc(vb, 4 * (vcap = vcap * 2 + 9000));
  float *v = (float *)vb + vn++ * 9; v[0] = x; v[1] = y; v[2] = z; memcpy(v + 3, cur, 24); wire += 16;
}
// mode | flags<<8, count, then xyz, uv if set inside, rgba if set inside.
API void glEnd(void) {
  inside = 0; wire += 4; if (!vn) return;
  static u32 *o, cap; u32 n = 2; if (vn * 9 + 2 > cap) o = realloc(o, 4 * (cap = vn * 9 + 2));
  o[0] = vmode | vflag << 8; o[1] = vn;
  for (u32 i = 0; i < vn; i++) { u32 *v = vb + i * 9; memcpy(o + n, v, 12); n += 3; if (vflag & 1) { memcpy(o + n, v + 3, 8); n += 2; } if (vflag & 2) { memcpy(o + n, v + 5, 16); n += 4; } }
  put(O_DRAW, o, n);
}
API void glVertex2f(float x, float y) { vert(x, y, 0); }
API void glVertex3f(float x, float y, float z) { vert(x, y, z); }
API void glVertex3fv(const float *v) { vert(v[0], v[1], v[2]); }
API void glTexCoord2f(float u, float v) { cur[0] = u; cur[1] = v; if (inside) { vflag |= 1; wire += 12; } else R(O_TEXCOORD, F(u), F(v)); }
API void glTexCoord2fv(const float *v) { glTexCoord2f(v[0], v[1]); }
API void glColor4f(float r, float g, float b, float a) { cur[2] = r; cur[3] = g; cur[4] = b; cur[5] = a; if (inside) { vflag |= 2; wire += 20; } else R(O_COLOR, F(r), F(g), F(b), F(a)); }
API void glColor3f(float r, float g, float b) { glColor4f(r, g, b, 1); }
API void glColor4fv(const float *c) { glColor4f(c[0], c[1], c[2], c[3]); }
API void glColor3ubv(const u8 *c) { glColor4f(c[0] / 255.f, c[1] / 255.f, c[2] / 255.f, 1); }
API void glColor4ubv(const u8 *c) { glColor4f(c[0] / 255.f, c[1] / 255.f, c[2] / 255.f, c[3] / 255.f); }

static u32 bytes(u32 fmt, u32 type) { if (type != 0x1401) { fprintf(stderr, "glcap: pixel type %x\n", type); exit(1); }
  switch (fmt) { case 0x1908: case 0x80e1: return 4; case 0x1907: return 3; case 0x190a: return 2; case 0x1909: case 0x1906: case 0x1903: case 0x8049: return 1; } fprintf(stderr, "glcap: format %x\n", fmt); exit(1); }
static void image(u32 op, const u32 *h, u32 hn, u32 w, u32 t, u32 fmt, u32 type, const void *p) {
  u32 n = p ? w * t * bytes(fmt, type) : 0, words = (n + 3) / 4, *o = calloc(hn + words + 1, 4); memcpy(o, h, hn * 4); if (n) memcpy(o + hn, p, n);
  if (inside) exit(1);
  wire += 60 + n; put(op, o, hn + words); free(o);
}
API void glTexImage2D(u32 tg, int lv, int in, int w, int h, int bd, u32 fmt, u32 type, const void *p) { u32 a[] = {lv, in, w, h, fmt, !!p}; (void)tg; (void)bd; image(O_TEXIMAGE, a, 6, w, h, fmt, type, p); }
API void glTexSubImage2D(u32 tg, int lv, int x, int y, int w, int h, u32 fmt, u32 type, const void *p) { u32 a[] = {lv, x, y, w, h, fmt}; (void)tg; image(O_TEXSUB, a, 6, w, h, fmt, type, p); }
API void glBindTexture(u32 tg, u32 t) { (void)tg; R(O_BIND, t); }
static u32 names = 1 << 20; API void glGenTextures(int n, u32 *t) { queries++; while (n--) *t++ = names++; }
API void glTexParameterf(u32 t, u32 p, float v) { R(O_TEXPARAM, t, p, F(v)); }
API void glTexParameteri(u32 t, u32 p, int v) { R(O_TEXPARAM, t, p, F(v)); }
API void glTexEnvf(u32 t, u32 p, float v) { R(O_TEXENV, t, p, F(v)); }
API void glTexEnvi(u32 t, u32 p, int v) { R(O_TEXENV, t, p, F(v)); }
API void glEnable(u32 c) { R(O_ENABLE, c); }
API void glDisable(u32 c) { R(O_DISABLE, c); }
API void glBlendFunc(u32 a, u32 b) { R(O_BLEND, a, b); }
API void glAlphaFunc(u32 a, float b) { R(O_ALPHA, a, F(b)); }
API void glDepthFunc(u32 a) { R(O_DEPTHFUNC, a); }
API void glDepthMask(u8 a) { R(O_DEPTHMASK, a); }
API void glDepthRange(double a, double b) { R(O_DEPTHRANGE, F(a), F(b)); }
API void glCullFace(u32 a) { R(O_CULL, a); }
API void glShadeModel(u32 a) { R(O_SHADE, a); }
API void glPolygonMode(u32 a, u32 b) { R(O_POLYMODE, a, b); }
API void glHint(u32 a, u32 b) { R(O_HINT, a, b); }
API void glViewport(int x, int y, int w, int h) { R(O_VIEWPORT, x, y, w, h); }
API void glClearColor(float r, float g, float b, float a) { R(O_CLEARCOLOR, F(r), F(g), F(b), F(a)); }
API void glClear(u32 m) { R(O_CLEAR, m); }
API void glDrawBuffer(u32 b) { R(O_DRAWBUFFER, b); }
API void glReadBuffer(u32 b) { (void)b; }
API void glFlush(void) {}
API void glFinish(void) { queries++; }
API u32 glGetError(void) { queries++; return 0; }
API const u8 *glGetString(u32 n) { queries++; return (const u8 *)(n == 0x1f00 ? "RBI" : n == 0x1f01 ? "glcap" : n == 0x1f02 ? "1.1" : ""); }
API void glGetFloatv(u32 n, float *o) { queries++; top(); int k = n == 0xba6 ? 0 : n == 0xba7 ? 1 : n == 0xba8 ? 2 : -1; if (k < 0) { fprintf(stderr, "glcap: asked %x\n", n); exit(1); } memcpy(o, st[k][sp[k]].m, 64); }
API void glReadPixels(int x, int y, int w, int h, u32 fmt, u32 type, void *p) { (void)x; (void)y; queries++; stalls++; fprintf(stderr, "glcap: glReadPixels needs a picture, and there is none\n"); memset(p, 0, w * h * bytes(fmt, type)); }
API void glXSwapBuffers(void *d, unsigned long w) { (void)d; (void)w; put(O_SWAP, 0, 0); frames++; if (getenv("GLCAP_LIVE")) fflush(f); }
// For a host that plays live: anything else that belongs to this picture.
API void glcapNote(u32 op, const void *p, u32 words) { put(op, p, words); if (op == O_DONE) fflush(f); }
