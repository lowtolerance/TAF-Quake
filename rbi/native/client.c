// SPDX-License-Identifier: GPL-2.0-or-later
// Quake by instruction, client side: id's software renderer and mixer, cut loose from the game.
// It knows surfaces, models, pictures, lights, dots and sounds. It reads no game files and no rules.
// The JavaScript around it checks every number that comes off the line before it gets here.
#include "quakedef.h"
#include "r_local.h"
#include "d_local.h"
#include "log.h"

#define EXPORT(name) __attribute__((export_name(#name)))
enum { WIDTH = 320, HEIGHT = 200, MODELS = 4096 };

// ---- what the renderer expects from the rest of Quake ----
client_static_t cls;
client_state_t cl;
entity_t cl_entities[MAX_EDICTS], *cl_visedicts[MAX_VISEDICTS];
int cl_numvisedicts;
dlight_t cl_dlights[MAX_DLIGHTS];
lightstyle_t cl_lightstyle[MAX_LIGHTSTYLES];
server_t sv;
viddef_t vid;
unsigned short d_8to16table[256];
unsigned d_8to24table[256];
byte *host_basepal, *host_colormap;
double host_frametime, realtime;
quakeparms_t host_parms;
qboolean msg_suppress_1, isDedicated;
int sb_lines, com_argc;
char **com_argv;
extern byte *r_stack_start;
vrect_t scr_vrect;
cvar_t scr_viewsize = {"viewsize", "100"}, scr_fov = {"fov", "90"}, sv_gravity = {"sv_gravity", "800"}, lcd_x = {"lcd_x", "0"}, lcd_yaw = {"lcd_yaw", "0"};
byte gammatable[256];
static byte screen[WIDTH * HEIGHT], base[768], shades[16384], palette[768], *io;
static short zbuffer[WIDTH * HEIGHT];

static _Noreturn void stop(void) { __builtin_trap(); }
void Sys_Error(char *f, ...) { stop(); }
void Con_Printf(char *f, ...) {}
void Con_DPrintf(char *f, ...) {}
void Sys_Printf(char *f, ...) {}
double Sys_FloatTime(void) { return 0; }
void Sys_HighFPPrecision(void) {}
void Sys_LowFPPrecision(void) {}
void Cvar_RegisterVariable(cvar_t *v) { v->value = atof(v->string); }
void Cvar_SetValue(char *n, float v) {}
void Cvar_Set(char *n, char *v) {}
void Cmd_AddCommand(char *n, xcommand_t f) {}
int Cmd_Argc(void) { return 0; }
char *Cmd_Argv(int i) { return ""; }
int COM_CheckParm(char *p) { return 0; }
int COM_FOpenFile(char *n, FILE **f) { *f = NULL; return -1; }
// The edge and surface lists are made anew for every level, always the same size. Keep the first ones.
void *Hunk_AllocName(int size, char *name) {
    static void *lists[2];
    int k = !strcmp(name, "edges") ? 0 : !strcmp(name, "surfaces") ? 1 : -1;
    if (k >= 0 && lists[k]) return lists[k];
    void *p = calloc(1, size + 16); if (!p) stop();
    if (k >= 0) lists[k] = p;
    return p;
}
int Hunk_LowMark(void) { return 0; }
void *Cache_Check(cache_user_t *c) { return c->data; }
void COM_LoadCacheFile(char *path, cache_user_t *c) { stop(); }
void V_SetContentsColor(int c) {}
void VID_Update(vrect_t *r) {}
void VID_ShiftPalette(byte *p) {}
void D_BeginDirectRect(int x, int y, byte *p, int w, int h) {}
void D_EndDirectRect(int x, int y, int w, int h) {}
byte *wad_base;
void *W_GetLumpName(char *n) { return NULL; }
void SwapPic(qpic_t *p) {}
int Q_atoi(char *s) { return atoi(s); }
float Q_atof(char *s) { return atof(s); }
int Q_strlen(char *s) { return strlen(s); }
int Q_strcmp(char *a, char *b) { return strcmp(a, b); }
void Q_strcpy(char *a, char *b) { strcpy(a, b); }
void Q_strcat(char *a, char *b) { strcat(a, b); }
char *Q_strrchr(char *s, char c) { return strrchr(s, c); }
void Q_memcpy(void *a, void *b, int n) { memcpy(a, b, n); }
void Q_memset(void *a, int v, int n) { memset(a, v, n); }
static short short_(short v) { return v; }
static int long_(int v) { return v; }
static float float_(float v) { return v; }
short (*LittleShort)(short) = short_;
int (*LittleLong)(int) = long_;
float (*LittleFloat)(float) = float_;
keydest_t key_dest;
void *Mod_Extradata(model_t *m) { return m->cache.data; }
byte *Mod_LeafPVS(mleaf_t *l, model_t *m) { return NULL; }
static mleaf_t here;
mleaf_t *Mod_PointInLeaf(vec3_t p, model_t *m) { return &here; }
static unsigned seed = 1;
int taf_rand(void) { seed = seed * 1103515245u + 12345u; return seed >> 16 & 0x7fff; }

// ---- what has arrived ----
static model_t models[MODELS];
static mplane_t flat; // a surface not here yet lies on this, which faces nobody
enum { SOLID_NODE = CONTENTS_SOLID };
static float *fio;
static int *iio;

EXPORT(taf_io) void *taf_io(void) { return io; }
EXPORT(taf_alloc) void *taf_alloc(int n) { void *p = calloc(1, n + 64); if (!p) stop(); return p; }
EXPORT(taf_free) void taf_free(void *p) { free(p); }
EXPORT(taf_screen) byte *taf_screen(void) { return screen; }
EXPORT(taf_colors) byte *taf_colors(void) { return palette; }
EXPORT(taf_base) byte *taf_base(void) { return base; }
EXPORT(taf_shades) byte *taf_shades(void) { return shades; }
EXPORT(taf_init) void *taf_init(void) {
    io = calloc(1, 1 << 18); iio = (int *) io; fio = (float *) io;
    host_basepal = base; host_colormap = shades;
    for (int i = 0; i < 16384; i++) shades[i] = i & 255;
    for (int i = 0; i < 256; i++) gammatable[i] = i;
    vid.conwidth = vid.width = vid.conrowbytes = vid.rowbytes = WIDTH;
    vid.conheight = vid.height = HEIGHT;
    vid.maxwarpwidth = WARP_WIDTH; vid.maxwarpheight = WARP_HEIGHT;
    vid.aspect = 4.0f * HEIGHT / (3.0f * WIDTH);
    vid.numpages = 1; vid.colormap = host_colormap;
    vid.fullbright = 32;
    vid.conbuffer = vid.buffer = screen; d_pzbuffer = zbuffer;
    Cvar_RegisterVariable(&sv_gravity); Cvar_RegisterVariable(&scr_viewsize); Cvar_RegisterVariable(&scr_fov);
    D_InitCaches(calloc(1, 4 << 20), 4 << 20);
    R_Init();
    extern cvar_t r_maxedges, r_maxsurfs;
    // The server leaves out what no one can see from here. This half may hold more, so it gets more room.
    r_maxedges.value = 40000; r_maxsurfs.value = 12000;
    cl.maxclients = 1; cl.viewentity = MAX_EDICTS - 1; cl.stats[STAT_HEALTH] = 100;
    here.contents = CONTENTS_EMPTY;
    extern int r_visframecount;
    r_visframecount = 1;
    return io;
}
// A set of surfaces. Nodes say "solid" and surfaces lie on the flat plane until they arrive.
EXPORT(taf_space) void taf_space(int id, int world) {
    model_t *m = &models[id];
    memset(m, 0, sizeof *m);
    m->type = mod_brush;
    m->numplanes = iio[0]; m->numtexinfo = iio[1]; m->numnodes = iio[2]; m->numsurfaces = iio[3]; m->numedges = iio[4]; m->numvertexes = iio[5]; m->numsurfedges = iio[6]; m->numleafs = iio[7];
    m->planes = taf_alloc(m->numplanes * sizeof *m->planes); m->texinfo = taf_alloc(m->numtexinfo * sizeof *m->texinfo);
    m->nodes = taf_alloc(m->numnodes * sizeof *m->nodes); m->surfaces = taf_alloc(m->numsurfaces * sizeof *m->surfaces);
    m->edges = taf_alloc(m->numedges * sizeof *m->edges); m->vertexes = taf_alloc(m->numvertexes * sizeof *m->vertexes);
    m->surfedges = taf_alloc(m->numsurfedges * sizeof *m->surfedges); m->leafs = taf_alloc((m->numleafs + 1) * sizeof *m->leafs);
    for (int i = 0; i < m->numnodes; i++) { m->nodes[i].contents = SOLID_NODE; m->nodes[i].visframe = 1; for (int j = 0; j < 3; j++) { m->nodes[i].minmaxs[j] = 32767; m->nodes[i].minmaxs[3 + j] = -32768; } }
    for (int i = 0; i < m->numsurfaces; i++) m->surfaces[i].plane = &flat;
    for (int i = 0; i <= m->numleafs; i++) { m->leafs[i].contents = i ? CONTENTS_EMPTY : CONTENTS_SOLID; m->leafs[i].visframe = 1; }
    for (int i = 0; i < m->numnodes; i++) m->nodes[i].children[0] = m->nodes[i].children[1] = (mnode_t *) &m->leafs[0];
    m->lightdata = (byte *) 1;
    if (world) {
        cl.worldmodel = m; cl_entities[0].model = m; cl_numvisedicts = 0; cl.viewent.model = NULL;
        D_FlushCaches();
        R_NewMap();
        memset(cl_dlights, 0, sizeof cl_dlights);
        memset(cl_lightstyle, 0, sizeof cl_lightstyle);
    }
}
EXPORT(taf_space_free) void taf_space_free(int id) {
    model_t *m = &models[id];
    D_FlushCaches();
    for (int i = 0; i < m->numsurfaces; i++) free(m->surfaces[i].samples);
    free(m->planes); free(m->texinfo); free(m->nodes); free(m->surfaces); free(m->edges); free(m->vertexes); free(m->surfedges); free(m->leafs);
    memset(m, 0, sizeof *m);
}
EXPORT(taf_plane) void taf_plane(int id, int i) {
    mplane_t *p = &models[id].planes[i];
    for (int j = 0; j < 3; j++) p->normal[j] = fio[j];
    p->dist = fio[3]; p->type = iio[4]; p->signbits = iio[5];
}
EXPORT(taf_texinfo) void taf_texinfo(int id, int i) {
    mtexinfo_t *t = &models[id].texinfo[i];
    for (int j = 0; j < 8; j++) t->vecs[j >> 2][j & 3] = fio[j];
    t->mipadjust = fio[8]; t->texture = (texture_t *) iio[9]; t->flags = iio[10];
}
EXPORT(taf_node) void taf_node(int id, int i, int parent, int plane, int first, int count, int a, int b) {
    model_t *m = &models[id]; mnode_t *n = &m->nodes[i];
    n->parent = parent < 0 ? NULL : &m->nodes[parent]; n->plane = &m->planes[plane]; n->firstsurface = first; n->numsurfaces = count;
    n->children[0] = a >= 0 ? &m->nodes[a] : (mnode_t *) &m->leafs[-1 - a];
    n->children[1] = b >= 0 ? &m->nodes[b] : (mnode_t *) &m->leafs[-1 - b];
    n->contents = 0;
}
EXPORT(taf_edge) void taf_edge(int id, int i, int a, int b) { medge_t *e = &models[id].edges[i]; e->v[0] = a; e->v[1] = b; }
EXPORT(taf_vertex) void taf_vertex(int id, int i, float x, float y, float z) { float *p = models[id].vertexes[i].position; p[0] = x; p[1] = y; p[2] = z; }
// Returns where its light goes: one byte every 16 units, for each style.
EXPORT(taf_surf) byte *taf_surf(int id, int i, int node) {
    model_t *m = &models[id]; msurface_t *s = &m->surfaces[i]; int k = 0;
    s->plane = &m->planes[iio[k++]]; s->flags = iio[k++]; mtexinfo_t *t = &m->texinfo[iio[k++]];
    for (int j = 0; j < 2; j++) s->texturemins[j] = iio[k++];
    for (int j = 0; j < 2; j++) s->extents[j] = iio[k++];
    int n = 0;
    for (int j = 0; j < 4; j++) { s->styles[j] = iio[k++]; if (s->styles[j] != 255 && n == j) n++; }
    int lit = iio[k++];
    s->firstedge = iio[k++]; s->numedges = iio[k++];
    short box[6] = { 32767, 32767, 32767, -32768, -32768, -32768 };
    for (int j = 0; j < s->numedges; j++) {
        int e = m->surfedges[s->firstedge + j] = iio[k++];
        float *p = m->vertexes[m->edges[abs(e)].v[e > 0 ? 0 : 1]].position;
        for (int q = 0; q < 3; q++) { int a = (int) floorf(p[q]) - 1; if (a < box[q]) box[q] = a; if (a + 3 > box[3 + q]) box[3 + q] = a + 3; }
    }
    for (mnode_t *p = &m->nodes[node]; p; p = p->parent) for (int q = 0; q < 3; q++) { if (box[q] < p->minmaxs[q]) p->minmaxs[q] = box[q]; if (box[3 + q] > p->minmaxs[3 + q]) p->minmaxs[3 + q] = box[3 + q]; }
    s->samples = lit ? taf_alloc(n * ((s->extents[0] >> 4) + 1) * ((s->extents[1] >> 4) + 1)) : NULL;
    s->texinfo = t;
    return s->samples;
}
EXPORT(taf_lit) void taf_lit(int id, int i) { msurface_t *s = &models[id].surfaces[i]; for (int j = 0; j < MIPLEVELS; j++) if (s->cachespots[j]) s->cachespots[j]->dlight = 1; }
EXPORT(taf_model) void taf_model(int id, int space, int first, int count, int head) {
    model_t *m = &models[id], *o = &models[space];
    if (id != space) *m = *o;
    m->firstmodelsurface = first; m->nummodelsurfaces = count; m->hulls[0].firstclipnode = head;
    for (int j = 0; j < 3; j++) { m->mins[j] = fio[j]; m->maxs[j] = fio[3 + j]; }
    m->radius = fio[6];
}
// Four sizes of one picture, one after another.
EXPORT(taf_texture) texture_t *taf_texture(int w, int h) {
    texture_t *t = taf_alloc(sizeof *t + w * h * 85 / 64 + 64);
    t->width = w; t->height = h;
    for (int i = 0, at = sizeof *t; i < MIPLEVELS; i++) { t->offsets[i] = at; at += (w >> i) * (h >> i); }
    return t;
}
EXPORT(taf_cycle) void taf_cycle(texture_t *t, int total, int min, int max, texture_t *next, texture_t *other) { t->anim_total = total; t->anim_min = min; t->anim_max = max; t->anim_next = next; t->alternate_anims = other; }
EXPORT(taf_texels) byte *taf_texels(texture_t *t, int level) { return (byte *) t + t->offsets[level]; }
// Its contents changed: paint it anew where it shows.
extern surfcache_t *sc_base;
EXPORT(taf_painted) void taf_painted(texture_t *t, int sky) {
    if (sky) { R_InitSky(t); return; }
    for (surfcache_t *c = sc_base; c; c = c->next) if (c->owner && c->texture == t) c->texture = NULL;
}
EXPORT(taf_sky) void taf_sky(texture_t *t) { R_InitSky(t); }

typedef struct { aliashdr_t *h; mdl_t *m; maliasskindesc_t *skins; } alias_t;
static alias_t alias_of(model_t *m) { aliashdr_t *h = m->cache.data; return (alias_t) { h, (mdl_t *) ((byte *) h + h->model), (maliasskindesc_t *) ((byte *) h + h->skindesc) }; }
EXPORT(taf_alias) void taf_alias(int id, int poses, int skins) {
    model_t *m = &models[id]; int k = 0;
    memset(m, 0, sizeof *m);
    m->type = mod_alias;
    int verts = iio[k++], tris = iio[k++];
    int size = sizeof(aliashdr_t) + poses * sizeof(maliasframedesc_t), at = size + sizeof(mdl_t), st = at + skins * sizeof(maliasskindesc_t), tr = st + verts * sizeof(stvert_t);
    aliashdr_t *h = m->cache.data = taf_alloc(tr + tris * sizeof(mtriangle_t));
    h->model = size; h->skindesc = at; h->stverts = st; h->triangles = tr;
    mdl_t *d = (mdl_t *) ((byte *) h + size);
    d->numverts = verts; d->numtris = tris; d->skinwidth = iio[k++]; d->skinheight = iio[k++]; d->flags = iio[k++]; d->size = fio[k++]; d->boundingradius = fio[k++];
    for (int i = 0; i < 3; i++) d->scale[i] = fio[k++];
    for (int i = 0; i < 3; i++) d->scale_origin[i] = fio[k++];
    d->numframes = poses; d->numskins = skins;
    stvert_t *v = (stvert_t *) ((byte *) h + st);
    for (int i = 0; i < verts; i++) { v[i].onseam = iio[k++]; v[i].s = iio[k++] << 16; v[i].t = iio[k++] << 16; }
    mtriangle_t *t = (mtriangle_t *) ((byte *) h + tr);
    for (int i = 0; i < tris; i++) { t[i].facesfront = iio[k++]; for (int j = 0; j < 3; j++) t[i].vertindex[j] = iio[k++]; }
}
EXPORT(taf_pose) byte *taf_pose(int id, int pose) {
    alias_t a = alias_of(&models[id]); maliasframedesc_t *f = &a.h->frames[pose];
    byte *p = taf_alloc(a.m->numverts * sizeof(trivertx_t));
    f->type = ALIAS_SINGLE; f->frame = p - (byte *) a.h;
    for (int i = 0; i < 3; i++) { f->bboxmin.v[i] = iio[i]; f->bboxmax.v[i] = iio[3 + i]; }
    return p;
}
EXPORT(taf_skin) byte *taf_skin(int id, int skin) {
    alias_t a = alias_of(&models[id]);
    byte *p = taf_alloc(a.m->skinwidth * a.m->skinheight);
    a.skins[skin].type = ALIAS_SKIN_SINGLE; a.skins[skin].skin = p - (byte *) a.h;
    return p;
}
EXPORT(taf_sprite) void taf_sprite(int id, int frames) {
    model_t *m = &models[id];
    memset(m, 0, sizeof *m);
    m->type = mod_sprite;
    msprite_t *s = m->cache.data = taf_alloc(sizeof(msprite_t) + frames * sizeof(mspriteframedesc_t));
    s->type = iio[0]; s->beamlength = fio[1]; s->numframes = frames;
}
EXPORT(taf_sprite_frame) byte *taf_sprite_frame(int id, int i) {
    msprite_t *s = models[id].cache.data; mspriteframe_t *f = taf_alloc(sizeof *f + iio[2] * iio[3]);
    f->width = iio[2]; f->height = iio[3]; f->up = fio[4]; f->down = fio[5]; f->left = fio[6]; f->right = fio[7];
    s->frames[i].type = SPR_SINGLE; s->frames[i].frameptr = f;
    return f->pixels;
}

// ---- one frame ----
static dlight_t lights[MAX_DLIGHTS];
EXPORT(taf_time) void taf_time(double t) { cl.time = t; }
EXPORT(taf_style) void taf_style(int i, int n) { memcpy(cl_lightstyle[i].map, io, n); cl_lightstyle[i].map[n] = 0; cl_lightstyle[i].length = n; }
EXPORT(taf_part) void taf_part(int kind, int a, int b) {
    vec3_t p, q;
    VectorCopy(fio, p); VectorCopy((fio + 3), q);
    static entity_t e;
    switch (kind) {
    case PART_ENTITY: VectorCopy(p, e.origin); R_EntityParticles(&e); break;
    case PART_CLEAR: R_ClearParticles(); break;
    case PART_BLAST: R_ParticleExplosion(p); break;
    case PART_BLAST2: R_ParticleExplosion2(p, a, b ? b : 1); break;
    case PART_BLOB: R_BlobExplosion(p); break;
    case PART_RUN: R_RunParticleEffect(p, q, a, b); break;
    case PART_LAVA: R_LavaSplash(p); break;
    case PART_TELEPORT: R_TeleportSplash(p); break;
    case PART_TRAIL: R_RocketTrail(p, q, a); break;
    }
}
EXPORT(taf_shape) void taf_shape(void) {
    r_refdef.fov_x = fio[0]; r_refdef.fov_y = fio[1]; scr_fov.value = fio[2]; scr_viewsize.value = fio[3]; sb_lines = iio[4]; cl.intermission = iio[5];
    vrect_t v = { 0, 0, WIDTH, HEIGHT };
    R_ViewChanged(&v, sb_lines, vid.aspect);
    R_SetVrect(&v, &scr_vrect, sb_lines);
}
EXPORT(taf_here) void taf_here(int contents, int water, int sky) { here.contents = contents; here.ambient_sound_level[0] = water; here.ambient_sound_level[1] = sky; }
static void place(entity_t *e, int *v) {
    e->model = &models[v[0]];
    for (int j = 0; j < 3; j++) { e->origin[j] = v[1 + j] / 64.0f; e->angles[j] = (360.0 / 65536) * v[4 + j]; }
    e->frame = v[7]; e->skinnum = v[8]; e->dlightbits = v[9]; e->colormap = vid.colormap;
}
// io: the eye, then how many things, each ten numbers, the one in hand last, then how many lights, each six.
static vec3_t ahead, right, up;
EXPORT(taf_view) void taf_view(float frametime, int things, int held, int nlights) {
    int *v = iio + 6;
    for (int i = 0; i < 3; i++) { r_refdef.vieworg[i] = iio[i] / 64.0f; r_refdef.viewangles[i] = (360.0 / 65536) * iio[3 + i]; }
    cl_numvisedicts = things;
    for (int i = 0; i < things; i++, v += 10) { place(&cl_entities[i + 1], v); cl_visedicts[i] = &cl_entities[i + 1]; }
    if (held) { place(&cl.viewent, v); v += 10; } else cl.viewent.model = NULL;
    for (int i = 0; i < MAX_DLIGHTS; i++) { cl_dlights[i].die = 0; cl_dlights[i].radius = 0; }
    for (int i = 0; i < nlights; i++, v += 6) {
        dlight_t *d = &cl_dlights[v[0]];
        for (int j = 0; j < 3; j++) d->origin[j] = v[1 + j] / 64.0f;
        d->radius = v[4] / 4.0f; d->minlight = v[5]; d->die = cl.time + 1;
    }
    cl.oldtime = cl.time - frametime;
    byte mark; r_stack_start = &mark;
    R_PushDlights();
    R_RenderView();
    VectorCopy(vpn, ahead); VectorCopy(vright, right); VectorCopy(vup, up);
}
EXPORT(taf_tint) void taf_tint(float gamma) {
    for (int i = 0; i < 256; i++) { int v = gamma == 1 ? i : 255 * pow((i + 0.5) / 255.5, gamma) + 0.5; gammatable[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
    for (int i = 0; i < 256; i++) for (int c = 0; c < 3; c++) {
        int v = base[i * 3 + c];
        for (int j = 0; j < 4; j++) v += iio[j * 4 + 3] * (iio[j * 4 + c] - v) >> 8;
        palette[i * 3 + c] = gammatable[v & 255];
    }
}
// ---- the flat screen ----
extern byte *draw_chars;
extern qpic_t *draw_backtile;
static qpic_t *conback;
EXPORT(taf_pic) qpic_t *taf_pic(int w, int h, int use) {
    qpic_t *p = taf_alloc(sizeof *p + w * h);
    p->width = w; p->height = h;
    if (use == 1) draw_chars = p->data;
    if (use == 2) conback = p;
    if (use == 3) { draw_backtile = p; void Tile_Set(qpic_t *); Tile_Set(p); }
    return p;
}
EXPORT(taf_pic_data) byte *taf_pic_data(qpic_t *p) { return p->data; }
qpic_t *taf_conback(void) { return conback; }
EXPORT(taf_draw) void taf_draw(int kind, int x, int y, int a, int b, int c) {
    switch (kind) {
    case DRAW_CHAR: if (draw_chars) Draw_Character(x, y, a); break;
    case DRAW_PIC: Draw_Pic(x, y, (qpic_t *) a); break;
    case DRAW_TRANS: Draw_TransPic(x, y, (qpic_t *) a); break;
    case DRAW_BACK: if (conback) Draw_ConsoleBackground(x); break;
    case DRAW_TILE: if (draw_backtile) Draw_TileClear(x, y, a, b); break;
    case DRAW_FILL: Draw_Fill(x, y, a, b, c); break;
    case DRAW_FADE: Draw_FadeScreen(); break;
    }
}

// ---- sound ----
enum { RATE = 11025, FRAMES = 8192, SOUNDS = 512 };
static short ring[FRAMES * 2], mixed[FRAMES * 2];
static dma_t sink;
static sfx_t sounds[SOUNDS];
extern sfx_t *ambient_sfx[NUM_AMBIENTS];
extern int sound_started;
qboolean SNDDMA_Init(void) {
    shm = &sink;
    sink.soundalive = sink.gamealive = true; sink.samplebits = 16; sink.speed = RATE; sink.channels = 2; sink.samples = FRAMES * 2; sink.submission_chunk = 1; sink.buffer = (byte *) ring;
    return true;
}
int SNDDMA_GetDMAPos(void) { return 0; }
void SNDDMA_Shutdown(void) {}
void SNDDMA_Submit(void) {}
sfxcache_t *S_LoadSound(sfx_t *s) { return s->cache.data; }
EXPORT(taf_sound) byte *taf_sound(int i, int length, int loop) {
    sfxcache_t *c = taf_alloc(sizeof *c + length);
    c->length = length; c->loopstart = loop; c->speed = RATE; c->width = 1;
    sounds[i].cache.data = c;
    return c->data;
}
EXPORT(taf_sounds_on) void taf_sounds_on(void) { host_parms.memsize = 0x1000000; S_Init(); S_StopAllSounds(true); ambient_sfx[0] = ambient_sfx[1] = ambient_sfx[2] = ambient_sfx[3] = NULL; }
EXPORT(taf_ambient) void taf_ambient(int i, int sound) { ambient_sfx[i] = &sounds[sound]; }
// what: 0 start, 1 stay, 2 stop, 3 stop all. io: where, as three floats.
EXPORT(taf_play) void taf_play(int what, int sound, int who, int channel, int volume, float fade, int mine) {
    vec3_t p; VectorCopy(fio, p);
    if (!sound_started) return;
    if (what == 0) S_StartSound(mine ? cl.viewentity : who, channel, &sounds[sound], p, volume / 255.0f + 1e-4f, fade);
    else if (what == 1) { if (sounds[sound].cache.data) S_StaticSound(&sounds[sound], p, volume, fade); }
    else if (what == 2) S_StopSound(who, channel);
    else S_StopAllSounds(true);
}
// The next n pairs of samples, heard from where the last picture was seen.
EXPORT(taf_mix) short *taf_mix(int n) {
    if (!sound_started) return mixed;
    if (n > FRAMES / 2) n = FRAMES / 2;
    extern int paintedtime;
    if (paintedtime > 1 << 29) { paintedtime = 0; S_StopAllSounds(true); }
    host_frametime = (double) n / RATE;
    extern cvar_t _snd_mixahead; _snd_mixahead.value = 0;
    int from = paintedtime;
    S_Update(r_refdef.vieworg, ahead, right, up);
    S_PaintChannels(from + n);
    for (int i = 0; i < n * 2; i++) mixed[i] = ring[(from * 2 + i) & (FRAMES * 2 - 1)];
    return mixed;
}
