// SPDX-License-Identifier: GPL-2.0-or-later
// Quake by instruction, server side: what each frame drew, as a list of numbers for the host to read.
// build.js adds one-line calls to these at the right places in id's source. Nothing here changes the game.
#include "quakedef.h"
#include "r_local.h"
#include "d_local.h"
#include "log.h"

#define EXPORT(name) __attribute__((export_name(#name)))
#define MAXLOG 400000
static int log_[MAXLOG], n, out_[65536];
static int level;
extern model_t mod_known[];
extern cvar_t v_gamma, scr_fov;

static void put(int v) { if (n < MAXLOG) log_[n++] = v; }
static void putf(float f) { union { float f; int i; } u = { f }; put(u.i); }
static int bits(float f) { union { float f; int i; } u = { f }; return u.i; }
static int model_id(model_t *m) { return m ? m - mod_known : -1; }

// Chance for particles only, so that both halves throw the same dice.
static unsigned seed = 1;
int taf_rand(void) { seed = seed * 1103515245u + 12345u; return seed >> 16 & 0x7fff; }

// The clock, whenever it is not what was last written down.
static double noted = -1;
static void clock_(void) {
    if (cl.time == noted) return;
    union { double d; int i[2]; } u = { cl.time };
    noted = cl.time;
    put(LOG_TIME); put(u.i[0]); put(u.i[1]); u.d = sv.active ? sv.time : 0; put(u.i[0]); put(u.i[1]);
}
void RBI_Part(int kind, float *a, float *b, int c, int d) {
    clock_(); put(LOG_PART); put(kind);
    for (int i = 0; i < 3; i++) putf(a[i]);
    for (int i = 0; i < 3; i++) putf(b ? b[i] : 0);
    put(c); put(d);
}

// Places are kept to 1/64 of a unit and angles to 1/65536 of a turn, before anything is drawn.
static float place(float v) { return floorf(v * 64 + .5f) / 64; }
static int turn(float a) { return (int) floorf(a * (65536.0f / 360) + .5f) & 65535; }
static void round_(float *org, float *ang) {
    for (int i = 0; i < 3; i++) { org[i] = place(org[i]); if (ang) ang[i] = (360.0 / 65536) * turn(ang[i]); }
}
void RBI_Round(void *arg) { entity_t *e = arg; round_(e->origin, e->angles); }
void RBI_RoundView(void) {
    round_(r_refdef.vieworg, r_refdef.viewangles);
    round_(cl.viewent.origin, cl.viewent.angles);
    for (int i = 0; i < cl_numvisedicts; i++) RBI_Round(cl_visedicts[i]);
    for (int i = 0; i < cl.num_statics; i++) RBI_Round(&cl_static_entities[i]);
    for (int i = 0; i < MAX_DLIGHTS; i++) if (cl_dlights[i].die >= cl.time && cl_dlights[i].radius > 0) {
        round_(cl_dlights[i].origin, NULL); cl_dlights[i].radius = floorf(cl_dlights[i].radius * 4 + .5f) / 4;
    }
}

// ---- what the view used ----
typedef struct { int owner, surf, look, pixels, tex; } seen_t;
static seen_t seen[8192];
static int nseen, nodes[4096], nnodes, nodemark[65536];
typedef struct { int pose, frame, skin, sprite; } drawn_t;
static struct { entity_t *e; drawn_t d; } drawn[MAX_VISEDICTS + 1];
static int ndrawn;

static model_t *owner_of(msurface_t *s) {
    model_t *w = cl.worldmodel;
    if (s >= w->surfaces && s < w->surfaces + w->numsurfaces) return w;
    for (int i = 0; i < 2048 && mod_known[i].name[0]; i++) {
        model_t *m = &mod_known[i];
        if (m->type == mod_brush && m->name[0] != '*' && !m->needload && s >= m->surfaces && s < m->surfaces + m->numsurfaces) return m;
    }
    return NULL;
}
void RBI_Surf(void *arg) {
    surf_t *s = arg;
    if (s->flags & SURF_DRAWBACKGROUND) return;
    msurface_t *f = s->data;
    int pixels = 0, mip = 0;
    for (espan_t *p = s->spans; p; p = p->pnext) pixels += p->count;
    if (s->entity) s->entity->dlightframe = r_framecount;
    if (nseen == 8192) return;
    if (!(s->flags & (SURF_DRAWSKY | SURF_DRAWTURB))) mip = D_MipLevelForScale(s->nearzi * scale_for_mip * f->texinfo->mipadjust);
    // Pieces of one door count as one surface, unless one is near enough to need a larger picture.
    for (int i = nseen - 1; i >= 0 && i > nseen - 64; i--) if (seen[i].surf == (int) f && seen[i].look == mip) { seen[i].pixels += pixels; return; }
    entity_t *was = currententity;
    currententity = s->entity ? s->entity : &cl_entities[0];
    seen[nseen++] = (seen_t) { 0, (int) f, mip, pixels, s->flags & SURF_DRAWSKY ? (int) f->texinfo->texture : (int) R_TextureAnimation(f->texinfo->texture) };
    currententity = was;
}
void RBI_Node(void *arg) {
    mnode_t *p = arg;
    int i = p - cl.worldmodel->nodes;
    if (i < 0 || i >= 65536 || nodemark[i] == r_framecount || nnodes == 4096) return;
    nodemark[i] = r_framecount; nodes[nnodes++] = i;
}
void RBI_Light(int v) { if (currententity) currententity->dlightbits = v; }
void RBI_Alias(int verts, int skin) {
    entity_t *e = currententity;
    if (ndrawn > MAX_VISEDICTS) return;
    aliashdr_t *h = Mod_Extradata(e->model);
    mdl_t *m = (mdl_t *) ((byte *) h + h->model);
    e->dlightframe = r_framecount;
    drawn[ndrawn].e = e;
    drawn[ndrawn++].d = (drawn_t) { verts - (int) h, e->frame >= m->numframes || e->frame < 0 ? 0 : e->frame, skin - (int) h, 0 };
}
void RBI_Sprite(void *f) {
    if (ndrawn > MAX_VISEDICTS) return;
    currententity->dlightframe = r_framecount;
    drawn[ndrawn].e = currententity;
    drawn[ndrawn++].d = (drawn_t) { 0, 0, 0, (int) f };
}
static void put_entity(entity_t *e) {
    drawn_t d = { 0, e->frame, 0, 0 };
    for (int i = 0; i < ndrawn; i++) if (drawn[i].e == e) { d = drawn[i].d; break; }
    put((int) e); put(model_id(e->model));
    for (int i = 0; i < 3; i++) put((int) (e->origin[i] * 64));
    for (int i = 0; i < 3; i++) put(turn(e->angles[i]));
    put(d.pose); put(d.frame); put(d.skin); put(d.sprite); put(e->model->type == mod_brush ? e->frame : e->dlightbits);
    put(e == &cl.viewent ? 1 : e->model->flags & EF_ROTATE && e->model->type == mod_alias ? 2 : 0); put(e->dlightframe == r_framecount);
}
static char styles[MAX_LIGHTSTYLES][MAX_STYLESTRING];
void RBI_Begin(void) { nseen = nnodes = ndrawn = 0; }
void RBI_View(void) {
    clock_();
    for (int i = 0; i < MAX_LIGHTSTYLES; i++) if (strncmp(styles[i], cl_lightstyle[i].map, MAX_STYLESTRING)) {
        strncpy(styles[i], cl_lightstyle[i].map, MAX_STYLESTRING - 1);
        put(LOG_STYLE); put(i); put(cl_lightstyle[i].length); for (int j = 0; j < cl_lightstyle[i].length; j++) put(cl_lightstyle[i].map[j]);
    }
    put(LOG_VIEW);
    for (int i = 0; i < 3; i++) put((int) (r_refdef.vieworg[i] * 64));
    for (int i = 0; i < 3; i++) put(turn(r_refdef.viewangles[i]));
    putf(r_refdef.fov_x); putf(r_refdef.fov_y); putf(scr_fov.value); putf(scr_viewsize.value); put(sb_lines); put(cl.intermission);
    putf(cl.time - cl.oldtime);
    put(r_viewleaf->contents); put(r_viewleaf->ambient_sound_level[0]); put(r_viewleaf->ambient_sound_level[1]);
    int at = n, k = 0;
    put(0);
    for (int i = 0; i < cl_numvisedicts; i++) if (cl_visedicts[i]->model) { put_entity(cl_visedicts[i]); k++; }
    if (cl.viewent.model && cl.viewent.dlightframe == r_framecount) { put_entity(&cl.viewent); k++; }
    log_[at] = k;
    at = n; k = 0; put(0);
    for (int i = 0; i < MAX_DLIGHTS; i++) {
        dlight_t *d = &cl_dlights[i];
        if (d->die < cl.time || d->radius <= 0) continue;
        k++; put(i); for (int j = 0; j < 3; j++) put((int) (d->origin[j] * 64));
        put((int) (d->radius * 4)); put((int) d->minlight);
    }
    log_[at] = k;
    put(nnodes); for (int i = 0; i < nnodes; i++) put(nodes[i]);
    at = n; k = 0; put(0);
    model_t *o = NULL;
    for (int i = 0; i < nseen; i++) {
        msurface_t *f = (msurface_t *) seen[i].surf;
        if (!o || f < o->surfaces || f >= o->surfaces + o->numsurfaces) o = owner_of(f);
        if (!o) continue;
        k++; put(model_id(o)); put(f - o->surfaces); put(seen[i].look); put(seen[i].pixels); put(seen[i].tex);
    }
    log_[at] = k;
}

// ---- the flat screen ----
extern byte *wad_base;
typedef struct { char name[MAX_QPATH]; cache_user_t cache; } cachepic_t;
extern cachepic_t menu_cachepics[];
extern int menu_numcachepics;
static int pic_id(void *p) {
    for (int i = 0; i < menu_numcachepics; i++) if (menu_cachepics[i].cache.data == p) return -1 - i;
    return (byte *) p - wad_base;
}
void RBI_Draw(int kind, int x, int y, int a, int b, int c) { put(LOG_DRAW); put(kind); put(x); put(y); put(a); put(b); put(c); }
void RBI_Pic(int kind, int x, int y, void *p) { RBI_Draw(kind, x, y, pic_id(p), 0, 0); }
void RBI_Tint(void) {
    put(LOG_TINT); putf(v_gamma.value);
    for (int i = 0; i < 4; i++) { for (int j = 0; j < 3; j++) put(cl.cshifts[i].destcolor[j]); put(cl.cshifts[i].percent); }
}
void RBI_Plain(void) { put(LOG_TINT); putf(1); for (int i = 0; i < 16; i++) put(0); }
void RBI_Level(void) {
    level++;
    memset(nodemark, 0, sizeof nodemark); memset(styles, 0, sizeof styles);
    put(LOG_LEVEL); put(model_id(cl.worldmodel));
}

// ---- sound: names and places only. The client does the mixing ----
cvar_t bgmvolume = {"bgmvolume", "1", true}, volume = {"volume", "0.7", true};
static sfx_t sfx[512];
static int nsfx;
void S_Init(void) { Cvar_RegisterVariable(&bgmvolume); Cvar_RegisterVariable(&volume); }
void S_Shutdown(void) {}
sfx_t *S_PrecacheSound(char *name) {
    for (int i = 0; i < nsfx; i++) if (!strcmp(sfx[i].name, name)) return &sfx[i];
    if (nsfx == 512) return NULL;
    strncpy(sfx[nsfx].name, name, MAX_QPATH - 1);
    return &sfx[nsfx++];
}
void S_StartSound(int ent, int channel, sfx_t *s, vec3_t org, float vol, float fade) {
    if (!s) return;
    put(LOG_SOUND); put(0); put(s - sfx); put(ent); put(channel); for (int i = 0; i < 3; i++) putf(org[i]); put((int) (vol * 255)); putf(fade); put(ent == cl.viewentity);
}
void S_StaticSound(sfx_t *s, vec3_t org, float vol, float fade) {
    if (!s) return;
    put(LOG_SOUND); put(1); put(s - sfx); put(0); put(0); for (int i = 0; i < 3; i++) putf(org[i]); put((int) vol); putf(fade); put(0);
}
void S_StopSound(int ent, int channel) { put(LOG_SOUND); put(2); put(0); put(ent); put(channel); for (int i = 0; i < 6; i++) put(0); }
void S_StopAllSounds(qboolean clear) { put(LOG_SOUND); put(3); for (int i = 0; i < 9; i++) put(0); }
void S_LocalSound(char *name) { S_StartSound(cl.viewentity, -1, S_PrecacheSound(name), vec3_origin, 1, 1); }
void S_Update(vec3_t a, vec3_t b, vec3_t c, vec3_t d) {}
void S_ExtraUpdate(void) {}
void S_ClearBuffer(void) {}
void S_TouchSound(char *s) {}
void S_ClearPrecache(void) {}
void S_BeginPrecaching(void) {}
void S_EndPrecaching(void) {}
void S_AmbientOff(void) {}
void S_AmbientOn(void) {}

// ---- for the host: parts that never change, asked for once. Each fills out_ and returns how many numbers ----
EXPORT(taf_log) int *taf_log(void) { return log_; }
EXPORT(taf_log_count) int taf_log_count(void) { int c = n; n = 0; return c; }
EXPORT(taf_out) int *taf_out(void) { return out_; }
EXPORT(taf_sfx) char *taf_sfx(int i) { return sfx[i].name; }
EXPORT(taf_palette) byte *taf_palette(void) { return host_basepal; }
EXPORT(taf_colormap) byte *taf_colormap(void) { return host_colormap; }
EXPORT(taf_chars) byte *taf_chars(void) { extern byte *draw_chars; return draw_chars; }
EXPORT(taf_pic) void *taf_pic(int id) { return id < 0 ? (void *) menu_cachepics[-1 - id].cache.data : (void *) (wad_base + id); }
EXPORT(taf_pic_named) int taf_pic_named(int disc) { extern qpic_t *draw_disc, *draw_backtile; return pic_id(disc ? draw_disc : draw_backtile); }
EXPORT(taf_redraw) void taf_redraw(void) { extern int scr_fullupdate; scr_fullupdate = 0; }
// Whose child each node is, for submodels as well as the world.
static int *parents_of(model_t *m) {
    static int parent[65536]; static model_t *last; static int lastlevel;
    if (m == last && level == lastlevel) return parent;
    last = m; lastlevel = level;
    for (int i = 0; i < 65536; i++) parent[i] = -1;
    for (int i = 0; i < m->numnodes; i++) for (int s = 0; s < 2; s++) if (m->nodes[i].children[s]->contents >= 0) parent[m->nodes[i].children[s] - m->nodes] = i;
    return parent;
}
EXPORT(taf_model) int taf_model(int id) {
    model_t *m = &mod_known[id]; int k = 0;
    out_[k++] = (int) m->name; out_[k++] = m->type; out_[k++] = m->flags;
    for (int i = 0; i < 3; i++) out_[k++] = bits(m->mins[i]);
    for (int i = 0; i < 3; i++) out_[k++] = bits(m->maxs[i]);
    out_[k++] = bits(m->radius); out_[k++] = m->firstmodelsurface; out_[k++] = m->nummodelsurfaces; out_[k++] = m->type == mod_brush ? m->hulls[0].firstclipnode : 0;
    out_[k++] = m->numplanes; out_[k++] = m->numtexinfo; out_[k++] = m->numnodes; out_[k++] = m->numsurfaces; out_[k++] = m->numedges; out_[k++] = m->numvertexes; out_[k++] = m->numsurfedges; // Leaves of the parts that move lie past the ones the model counts.
    int leafs = m->numleafs;
    if (m->type == mod_brush && m->name[0] != '*') for (int i = 0; i < m->numnodes; i++) for (int s = 0; s < 2; s++) if (m->nodes[i].children[s]->contents < 0 && (mleaf_t *) m->nodes[i].children[s] - m->leafs > leafs) leafs = (mleaf_t *) m->nodes[i].children[s] - m->leafs;
    out_[k++] = leafs;
    return k;
}
EXPORT(taf_node) int taf_node(int id, int i) {
    model_t *m = &mod_known[id]; mnode_t *p = &m->nodes[i]; int k = 0;
    out_[k++] = parents_of(m)[i]; out_[k++] = p->plane - m->planes; out_[k++] = p->firstsurface; out_[k++] = p->numsurfaces;
    for (int s = 0; s < 2; s++) { mnode_t *c = p->children[s]; out_[k++] = c->contents >= 0 ? c - m->nodes : -1 - (int) ((mleaf_t *) c - m->leafs); out_[k++] = c->contents; }
    return k;
}
EXPORT(taf_plane) int taf_plane(int id, int i) {
    mplane_t *p = &mod_known[id].planes[i];
    for (int j = 0; j < 3; j++) out_[j] = bits(p->normal[j]);
    out_[3] = bits(p->dist); out_[4] = p->type; out_[5] = p->signbits;
    return 6;
}
EXPORT(taf_texinfo) int taf_texinfo(int id, int i) {
    mtexinfo_t *t = &mod_known[id].texinfo[i];
    for (int j = 0; j < 8; j++) out_[j] = bits(t->vecs[j >> 2][j & 3]);
    out_[8] = bits(t->mipadjust); out_[9] = (int) t->texture; out_[10] = t->flags;
    return 11;
}
EXPORT(taf_texture) int taf_texture(int at) {
    texture_t *t = (texture_t *) at; int k = 0;
    out_[k++] = (int) t->name; out_[k++] = t->width; out_[k++] = t->height; out_[k++] = t->anim_total; out_[k++] = t->anim_min; out_[k++] = t->anim_max;
    out_[k++] = (int) t->anim_next; out_[k++] = (int) t->alternate_anims;
    for (int i = 0; i < 4; i++) out_[k++] = at + t->offsets[i];
    return k;
}
EXPORT(taf_surf) int taf_surf(int id, int i) {
    model_t *m = &mod_known[id]; msurface_t *s = &m->surfaces[i]; int k = 0;
    static model_t *last; static int lastlevel, of[65536];
    if (m != last || level != lastlevel) {
        last = m; lastlevel = level;
        for (int j = 0; j < m->numnodes; j++) for (int q = 0; q < m->nodes[j].numsurfaces; q++) of[m->nodes[j].firstsurface + q] = j;
    }
    out_[k++] = of[i]; out_[k++] = s->plane - m->planes; out_[k++] = s->flags; out_[k++] = s->texinfo - m->texinfo;
    out_[k++] = s->texturemins[0]; out_[k++] = s->texturemins[1]; out_[k++] = s->extents[0]; out_[k++] = s->extents[1];
    for (int j = 0; j < 4; j++) out_[k++] = s->styles[j];
    out_[k++] = (int) s->samples; out_[k++] = s->firstedge; out_[k++] = s->numedges;
    for (int j = 0; j < s->numedges; j++) {
        int e = m->surfedges[s->firstedge + j]; medge_t *g = &m->edges[abs(e)];
        out_[k++] = e;
        for (int q = 0; q < 2; q++) { out_[k++] = g->v[q]; for (int x = 0; x < 3; x++) out_[k++] = bits(m->vertexes[g->v[q]].position[x]); }
    }
    return k;
}
EXPORT(taf_alias) int taf_alias(int id) {
    aliashdr_t *h = Mod_Extradata(&mod_known[id]); mdl_t *m = (mdl_t *) ((byte *) h + h->model); int k = 0;
    out_[k++] = m->numverts; out_[k++] = m->numtris; out_[k++] = m->skinwidth; out_[k++] = m->skinheight; out_[k++] = m->flags; out_[k++] = bits(m->size); out_[k++] = bits(m->boundingradius);
    for (int i = 0; i < 3; i++) out_[k++] = bits(m->scale[i]);
    for (int i = 0; i < 3; i++) out_[k++] = bits(m->scale_origin[i]);
    stvert_t *v = (stvert_t *) ((byte *) h + h->stverts);
    for (int i = 0; i < m->numverts; i++) { out_[k++] = v[i].onseam; out_[k++] = v[i].s >> 16; out_[k++] = v[i].t >> 16; }
    mtriangle_t *t = (mtriangle_t *) ((byte *) h + h->triangles);
    for (int i = 0; i < m->numtris; i++) { out_[k++] = t[i].facesfront; for (int j = 0; j < 3; j++) out_[k++] = t[i].vertindex[j]; }
    return k;
}
EXPORT(taf_alias_at) byte *taf_alias_at(int id, int offset) { return (byte *) Mod_Extradata(&mod_known[id]) + offset; }
EXPORT(taf_alias_box) int taf_alias_box(int id, int frame) {
    aliashdr_t *h = Mod_Extradata(&mod_known[id]);
    for (int i = 0; i < 3; i++) { out_[i] = h->frames[frame].bboxmin.v[i]; out_[3 + i] = h->frames[frame].bboxmax.v[i]; }
    return 6;
}
EXPORT(taf_sprite) int taf_sprite(int id, int at) {
    msprite_t *s = mod_known[id].cache.data; mspriteframe_t *f = (mspriteframe_t *) at;
    out_[0] = s->type; out_[1] = bits(s->beamlength); out_[2] = f->width; out_[3] = f->height; out_[4] = bits(f->up); out_[5] = bits(f->down); out_[6] = bits(f->left); out_[7] = bits(f->right); out_[8] = (int) f->pixels;
    return 9;
}
