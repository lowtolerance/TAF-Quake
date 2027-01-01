// SPDX-License-Identifier: GPL-2.0-or-later
// Plays a log into a real OpenGL, off screen. With two logs, plays both and compares the pictures.
// replay one.cap [two.cap] [-every n] [-dump dir] [-from n]
#define GL_GLEXT_PROTOTYPES
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GL/gl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "ops.h"
enum { W = 640, H = 480 };
typedef struct { FILE *f; EGLContext c; EGLSurface s; GLuint *b; unsigned cap; unsigned char px[W * H * 4]; } P;
static EGLDisplay d; static int nomip; // -nomip: no smaller copies of textures, as SCENE2 has none
static void die(const char *m) { fprintf(stderr, "replay: %s\n", m); exit(1); }
static void begin(P *p, const char *file) {
  static EGLConfig cfg; EGLint n, a[] = {EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_RENDERABLE_TYPE, EGL_OPENGL_BIT, EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_DEPTH_SIZE, 24, EGL_NONE}, s[] = {EGL_WIDTH, W, EGL_HEIGHT, H, EGL_NONE};
  if (!d) { PFNEGLGETPLATFORMDISPLAYEXTPROC g = (void *)eglGetProcAddress("eglGetPlatformDisplayEXT"); d = g(EGL_PLATFORM_SURFACELESS_MESA, 0, 0); if (!eglInitialize(d, 0, 0)) die("no EGL"); eglBindAPI(EGL_OPENGL_API); if (!eglChooseConfig(d, a, &cfg, 1, &n) || !n) die("no config"); }
  p->c = eglCreateContext(d, cfg, 0, 0); p->s = eglCreatePbufferSurface(d, cfg, s); if (!p->c || !p->s) die("no context");
  if (!(p->f = fopen(file, "rb"))) die(file);
}
#define f(i) (((GLfloat *)a)[i])
static int frame(P *p) { // 0 at the end
  eglMakeCurrent(d, p->s, p->s, p->c);
  for (;;) {
    unsigned h; if (fread(&h, 4, 1, p->f) != 1) return 0;
    unsigned op = h & 255, n = h >> 8; if (n + 1 > p->cap) p->b = realloc(p->b, 4 * (p->cap = n * 2 + 64));
    if (fread(p->b, 4, n, p->f) != n) return 0;
    GLuint *a = p->b;
    switch (op) {
      case O_SWAP: glPixelStorei(GL_PACK_ALIGNMENT, 4); glReadPixels(0, 0, W, H, GL_RGBA, GL_UNSIGNED_BYTE, p->px); if (glGetError()) die("GL error"); return 1;
      case O_DRAW: { unsigned fl = a[0] >> 8, k = 2; glBegin(a[0] & 255); for (unsigned i = 0; i < a[1]; i++) { GLfloat *v = (GLfloat *)a + k; k += 3; if (fl & 1) glTexCoord2fv((GLfloat *)a + k), k += 2; if (fl & 2) glColor4fv((GLfloat *)a + k), k += 4; glVertex3fv(v); } glEnd(); break; }
      case O_TEXIMAGE: glPixelStorei(GL_UNPACK_ALIGNMENT, 1); glTexImage2D(GL_TEXTURE_2D, a[0], a[1], a[2], a[3], 0, a[4], GL_UNSIGNED_BYTE, a[5] ? a + 6 : 0); break;
      case O_TEXSUB: glPixelStorei(GL_UNPACK_ALIGNMENT, 1); glTexSubImage2D(GL_TEXTURE_2D, a[0], a[1], a[2], a[3], a[4], a[5], GL_UNSIGNED_BYTE, a + 6); break;
      case O_BIND: glBindTexture(GL_TEXTURE_2D, a[0]); break; case O_TEXPARAM: if (nomip && a[1] == GL_TEXTURE_MIN_FILTER) break; glTexParameterf(a[0], a[1], f(2)); if (nomip && a[1] == GL_TEXTURE_MAG_FILTER) glTexParameterf(a[0], GL_TEXTURE_MIN_FILTER, f(2)); break; case O_TEXENV: glTexEnvf(a[0], a[1], f(2)); break;
      case O_ENABLE: glEnable(a[0]); break; case O_DISABLE: glDisable(a[0]); break; case O_BLEND: glBlendFunc(a[0], a[1]); break; case O_ALPHA: glAlphaFunc(a[0], f(1)); break;
      case O_DEPTHFUNC: glDepthFunc(a[0]); break; case O_DEPTHMASK: glDepthMask(a[0]); break; case O_DEPTHRANGE: glDepthRange(f(0), f(1)); break; case O_CULL: glCullFace(a[0]); break;
      case O_SHADE: glShadeModel(a[0]); break; case O_POLYMODE: glPolygonMode(a[0], a[1]); break; case O_HINT: glHint(a[0], a[1]); break; case O_VIEWPORT: glViewport(a[0], a[1], a[2], a[3]); break;
      case O_CLEARCOLOR: glClearColor(f(0), f(1), f(2), f(3)); break; case O_CLEAR: glClear(a[0]); break; case O_DRAWBUFFER: break; // one picture here: everything goes to it
      case O_MATRIXMODE: glMatrixMode(a[0]); break; case O_IDENTITY: glLoadIdentity(); break; case O_PUSH: glPushMatrix(); break; case O_POP: glPopMatrix(); break;
      case O_LOADMATRIX: glLoadMatrixf(&f(0)); break; case O_MULTMATRIX: glMultMatrixf(&f(0)); break; case O_TRANSLATE: glTranslatef(f(0), f(1), f(2)); break; case O_SCALE: glScalef(f(0), f(1), f(2)); break;
      case O_ROTATE: glRotatef(f(0), f(1), f(2), f(3)); break; case O_FRUSTUM: glFrustum(f(0), f(1), f(2), f(3), f(4), f(5)); break; case O_ORTHO: glOrtho(f(0), f(1), f(2), f(3), f(4), f(5)); break;
      case O_COLOR: glColor4fv(&f(0)); break; case O_TEXCOORD: glTexCoord2fv(&f(0)); break; default: die("unknown op");
    }
  }
}
static void dump(const char *dir, const char *tag, int n, unsigned char *px) { char s[512]; snprintf(s, 512, "%s/%s%05d.ppm", dir, tag, n); FILE *o = fopen(s, "wb"); if (!o) die(s); fprintf(o, "P6 %d %d 255\n", W, H); for (int y = H - 1; y >= 0; y--) for (int x = 0; x < W; x++) fwrite(px + (y * W + x) * 4, 1, 3, o); fclose(o); }
int main(int c, char **v) {
  static P p[2]; int k = 0, every = 1, n = 0, seen = 0, from = 0; const char *dir = 0;
  for (int i = 1; i < c; i++) if (!strcmp(v[i], "-every")) every = atoi(v[++i]); else if (!strcmp(v[i], "-from")) from = atoi(v[++i]); else if (!strcmp(v[i], "-nomip")) nomip = 1; else if (!strcmp(v[i], "-dump")) dir = v[++i]; else if (k < 2) begin(&p[k++], v[i]);
  double sum = 0, off = 0, worst = 0; int wf = 0, same = 0; double far = 0;
  for (; frame(&p[0]); n++) {
    if (k > 1 && !frame(&p[1])) die("the second log is shorter");
    if (n % every || n < from) continue;
    seen++;
    if (dir) { dump(dir, "a", n, p[0].px); if (k > 1) dump(dir, "b", n, p[1].px); }
    if (k > 1) { double e = 0; int q = 0, big = 0; for (int i = 0; i < W * H * 4; i += 4) { int t = 0, m = 0; for (int j = 0; j < 3; j++) { int z = abs(p[0].px[i + j] - p[1].px[i + j]); t += z; if (z > m) m = z; } e += t; q += t > 0; big += m > 16; }
      e /= W * H * 3 * 2.55; sum += e; off += q; far += big; same += !q; if (e > worst) worst = e, wf = n; }
  }
  printf("%d frames, %d looked at", n, seen);
  if (k > 1) printf("; identical %d; pixels off %.4f%%, off by more than 16 of 255 %.4f%%; average color error %.4f%%; worst %.3f%% at %d", same, off / seen / W / H * 100, far / seen / W / H * 100, sum / seen, worst, wf);
  puts(""); return 0;
}
