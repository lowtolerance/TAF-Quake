// SPDX-License-Identifier: GPL-2.0-or-later
#ifndef TAF_LOG_H
#define TAF_LOG_H
enum { LOG_TIME = 1, LOG_PART, LOG_STYLE, LOG_VIEW, LOG_DRAW, LOG_TINT, LOG_LEVEL, LOG_SOUND };
enum { PART_ENTITY, PART_CLEAR, PART_BLAST, PART_BLAST2, PART_BLOB, PART_RUN, PART_LAVA, PART_TELEPORT, PART_TRAIL };
enum { DRAW_VIEW, DRAW_CHAR, DRAW_PIC, DRAW_TRANS, DRAW_BACK, DRAW_TILE, DRAW_FILL, DRAW_FADE };
int taf_rand(void);
#ifdef TAF_CLIENT
#define RBI_Part(...)
#define RBI_Draw(...)
#define RBI_Pic(...)
#define RBI_Surf(s)
#define RBI_Node(s)
#define RBI_Light(s)
#define RBI_Alias(...)
#define RBI_Sprite(s)
#define RBI_Begin()
#define RBI_View()
#define RBI_Level()
#else
void RBI_Part(int kind, float *a, float *b, int c, int d);
void RBI_Draw(int kind, int x, int y, int a, int b, int c);
void RBI_Pic(int kind, int x, int y, void *pic);
void RBI_Surf(void *surf);
void RBI_Node(void *node);
void RBI_Light(int v);
void RBI_Alias(int verts, int skin);
void RBI_Sprite(void *frame);
void RBI_Begin(void);
void RBI_View(void);
void RBI_Level(void);
void RBI_Round(void *entity);
void RBI_RoundView(void);
void RBI_Tint(void);
void RBI_Plain(void);
#endif
#endif
