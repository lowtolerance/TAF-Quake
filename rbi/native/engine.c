// SPDX-License-Identifier: GPL-2.0-or-later
// WinQuake as a WebAssembly module: one solo game, driven a step at a time. The host owns files, time and input.
#include "quakedef.h"
#include "d_local.h"
#include "log.h"

#define EXPORT(name) __attribute__((export_name(#name)))
#define IMPORT(name) __attribute__((import_module("taf"), import_name(#name)))
IMPORT(frame) void taf_frame(byte *pixels, byte *palette);

qboolean isDedicated;
unsigned short d_8to16table[256];
unsigned d_8to24table[256];
enum { WIDTH = 320, HEIGHT = 200, ARENA = 96 << 20 };
static byte palette[768];
static FILE *files[64];
static double now;
static int dx, dy;

void Sys_Printf(char *format, ...) { va_list a; va_start(a, format); vfprintf(stderr, format, a); va_end(a); }
void Sys_Error(char *format, ...) { va_list a; va_start(a, format); vfprintf(stderr, format, a); va_end(a); fputc('\n', stderr); exit(1); }
void Sys_Quit(void) { exit(0); }
double Sys_FloatTime(void) { return now; }
void Sys_Sleep(void) {}
void Sys_HighFPPrecision(void) {}
void Sys_LowFPPrecision(void) {}
void Sys_mkdir(char *path) {}
char *Sys_ConsoleInput(void) { return NULL; }
void Sys_SendKeyEvents(void) {}
int Sys_FileTime(char *path) { FILE *f = fopen(path, "rb"); if (!f) return -1; fclose(f); return 1; }
static int openfile(char *path, const char *mode) {
    for (int i = 1; i < 64; i++) if (!files[i]) { files[i] = fopen(path, mode); return files[i] ? i : -1; }
    Sys_Error("Too many open files"); return -1;
}
int Sys_FileOpenRead(char *path, int *handle) {
    int h = *handle = openfile(path, "rb");
    if (h < 0) return -1;
    fseek(files[h], 0, SEEK_END); int n = ftell(files[h]); rewind(files[h]);
    return n;
}
int Sys_FileOpenWrite(char *path) { int h = openfile(path, "wb"); if (h < 0) Sys_Error("Cannot write %s", path); return h; }
void Sys_FileClose(int h) { fclose(files[h]); files[h] = NULL; }
void Sys_FileSeek(int h, int at) { fseek(files[h], at, SEEK_SET); }
int Sys_FileRead(int h, void *to, int n) { return fread(to, 1, n, files[h]); }
int Sys_FileWrite(int h, void *from, int n) { return fwrite(from, 1, n, files[h]); }

void VID_SetPalette(byte *p) { if (p == host_basepal) RBI_Plain(); memcpy(palette, p, 768); }
void VID_ShiftPalette(byte *p) { memcpy(palette, p, 768); }
void VID_Init(byte *p) {
    vid.conwidth = vid.width = vid.conrowbytes = vid.rowbytes = WIDTH;
    vid.conheight = vid.height = HEIGHT;
    vid.maxwarpwidth = WARP_WIDTH; vid.maxwarpheight = WARP_HEIGHT;
    vid.aspect = 4.0f * HEIGHT / (3.0f * WIDTH);
    vid.numpages = 1; vid.colormap = host_colormap;
    vid.fullbright = 256 - LittleLong(((int *) host_colormap)[2048]);
    vid.conbuffer = vid.buffer = Hunk_AllocName(WIDTH * HEIGHT, "screen");
    d_pzbuffer = Hunk_AllocName(WIDTH * HEIGHT * sizeof(short), "zbuffer");
    int size = 4 << 20;
    D_InitCaches(Hunk_AllocName(size, "surfaces"), size);
    VID_SetPalette(p);
}
void VID_Update(vrect_t *r) { taf_frame(vid.buffer, palette); }
void VID_Shutdown(void) {}
void D_BeginDirectRect(int x, int y, byte *p, int w, int h) {}
void D_EndDirectRect(int x, int y, int w, int h) {}

void IN_Init(void) {}
void IN_Shutdown(void) {}
void IN_Commands(void) {}
void IN_ClearStates(void) { dx = dy = 0; }
static float walk[2];
void IN_Move(usercmd_t *move) {
    if (dx || dy) {
        V_StopPitchDrift();
        cl.viewangles[YAW] -= dx * .05f;
        cl.viewangles[PITCH] = fminf(80, fmaxf(-70, cl.viewangles[PITCH] + dy * .05f));
        dx = dy = 0;
    }
    extern cvar_t cl_forwardspeed, cl_sidespeed, cl_movespeedkey;
    move->forwardmove += walk[0] * cl_forwardspeed.value * cl_movespeedkey.value;
    move->sidemove += walk[1] * cl_sidespeed.value * cl_movespeedkey.value;
}

// Only the in-process connection between the game and its own client.
#include "net_loop.h"
net_driver_t net_drivers[MAX_NET_DRIVERS] = { { "Loopback", false, Loop_Init, Loop_Listen, Loop_SearchForHosts, Loop_Connect, Loop_CheckNewConnections,
    Loop_GetMessage, Loop_SendMessage, Loop_SendUnreliableMessage, Loop_CanSendMessage, Loop_CanSendUnreliableMessage, Loop_Close, Loop_Shutdown } };
int net_numdrivers = 1, net_numlandrivers = 0;
net_landriver_t net_landrivers[MAX_NET_DRIVERS];

EXPORT(taf_start) void taf_start(int fps) {
    static char *args[] = { "quake" };
    static quakeparms_t parms;
    COM_InitArgv(1, args);
    parms.argc = com_argc; parms.argv = com_argv; parms.basedir = ".";
    parms.memsize = ARENA; parms.membase = malloc(ARENA);
    Host_Init(&parms);
    extern sizebuf_t cmd_text;
    SZ_Clear(&cmd_text);
    static char *bind[][2] = { { "w", "+forward" }, { "s", "+back" }, { "a", "+moveleft" }, { "d", "+moveright" }, { "UPARROW", "+forward" }, { "DOWNARROW", "+back" },
        { "LEFTARROW", "+left" }, { "RIGHTARROW", "+right" }, { "PGUP", "+lookup" }, { "PGDN", "+lookdown" }, { "MOUSE1", "+attack" }, { "CTRL", "+attack" }, { "SPACE", "+jump" },
        { "SHIFT", "+speed" }, { "TAB", "+showscores" }, { "ENTER", "impulse 10" }, { "1", "impulse 1" }, { "2", "impulse 2" }, { "3", "impulse 3" }, { "4", "impulse 4" },
        { "5", "impulse 5" }, { "6", "impulse 6" }, { "7", "impulse 7" }, { "8", "impulse 8" } };
    for (int i = 0; i < sizeof bind / sizeof *bind; i++) Cbuf_AddText(va("bind %s \"%s\"\n", bind[i][0], bind[i][1]));
    // Large levels draw more than the original limits allowed for.
    Cbuf_AddText("r_maxedges 20000\nr_maxsurfs 6000\nlookspring 0\nsv_aim 0.93\n");
}
EXPORT(taf_text) char *taf_text(void) { static char text[1024]; return text; }
// Commands come from the host only, never from a caller.
EXPORT(taf_command) void taf_command(void) { Cbuf_AddText(taf_text()); }
EXPORT(taf_step) void taf_step(float dt) { now += dt; Host_Frame(dt); }
EXPORT(taf_key) void taf_key(int key, int down) { Key_Event(key, down); }
EXPORT(taf_look) void taf_look(int x, int y) { dx += x; dy += y; }
EXPORT(taf_walk) void taf_walk(float ahead, float side) { walk[0] = ahead; walk[1] = side; }
EXPORT(taf_state) int taf_state(int i) {
    switch (i) {
    case 0: return cls.demoplayback; case 1: return cls.state == ca_connected && cls.signon == SIGNONS; case 2: return cl.stats[STAT_HEALTH];
    case 3: return key_dest; case 4: return cl.intermission; case 5: return cl.items; default: return 0;
    }
}
