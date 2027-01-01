# GLQuake through SCENE2

An experiment, January 2027. Can Relay draw Quake with no Quake code in it? id's unmodified GLQuake runs on the server. `reader.mjs` turns its OpenGL calls into scenes, the encoder shared by the N64 and Dreamcast turns those into [SCENE2](https://github.com/lowtolerance/TAF-Retro/blob/experimental/rbi-dreamcast/experiments/dreamcast-scene/SCENE2.md) packets, and Relay's own renderer draws them. **Neither the format nor Relay was changed.** The reader knows OpenGL 1.x and nothing about Quake.

## Results

LibreQuake Lite 0.09-beta, 640 x 480, 60 frames a second, one minute each of the bot that `../README.md` describes. The first 180 frames are left out, except in totals. Packet bytes only: no framing, no sound.

| | lq_e0m1 | start |
| --- | ---: | ---: |
| Pictures Relay's renderer accepted | 3,806 of 3,806 | 3,796 of 3,796 |
| Bytes a frame, median and average | 521 and 1,932 | 298 and 1,893 |
| **The same with sparks left out** | **105 and 270** | **80 and 223** |
| Whole minute, with and without sparks | 7,535 and 1,509 KB | 7,251 and 1,215 KB |
| Frames over 50 ms late at 1 Mbit, with and without | 91.5% and 3.6% | 89.8% and 2.7% |
| The same at 4 Mbit | 0.3% and 0.2% | 0.6% and 0% |
| Average color error against OpenGL | 1.97% | 0.79% |
| The same against OpenGL without mipmaps | 1.43% | 0.41% |
| Reading and packing, a frame | 12.7 ms | 12.4 ms |
| Drawing, a frame, on two cores | 12 ms | 8 ms |

Pictures were compared every 60th frame, 61 a level. Reading and packing ran with two levels side by side. The slowest hundredth of frames took over 50 ms, so **it does not yet hold 60 a second everywhere**.

The codec in `../codec` needs a median of 72 and 65 bytes for these levels, sparks included, and 1,111 and 988 KB a minute. It was built around OpenGL and Relay cannot draw it.

## What SCENE2 lacks

Each of these would help any game. None needs the client to know which one it is playing.

1. **Particles that move by themselves.** About 80% of all bytes. An explosion is over a thousand dots, and SCENE2 can only move their corners one by one. Wanted: dots given once, with a place, a speed, a growth of speed and a pull, a size and colors over time.
2. **Mipmaps.** Far floors shimmer. Over a quarter of the color error on lq_e0m1, and about half on start.
3. **Texture coordinates that change.** SCENE2 edits places and colors, but not these. Water is held still here.
4. **Corners that swing.** Quake bends the walls of flooded rooms. They are held still, in the middle of their swing.
5. **Changes to part of a picture.** Flickering light is sent as new small pictures, at most 15 times a second.
6. **A depth range for a call.** Worked around: the gun is drawn smaller and nearer, which looks the same.

## How it works

- Polygons that stay put are gathered into meshes by material. One that the game stops drawing is hidden only if it would be seen; if it is out of view or faces away, nothing is sent.
- The matrix most polygons share is taken as the world's.
- Models are kept by pose, with their brightest color set apart, so different light need not mean a new model.
- Small triangles that face the eye get one matrix for each corner. Then turning costs nothing for each dot.
- A sky whose texture coordinates follow from the direction of view is found by least squares, and drawn as a large dome.
- Solid things are drawn first, then light, then see-through things, so the list changes little. A program that relies on another order could look wrong.

## Limits

- Only GLQuake has been tried. Unknown drawing modes, blends and tests are counted and reported, not drawn exactly.
- Recordings only. Nobody has played through this yet, and a real Windows Relay has not been tried.
- Packets were checked by Relay's decoder. This folder has no checks of its own against bad input.

## Try it

Build and record as in `../README.md`. Then, with TAF-Retro and Relay at their `experimental/rbi-dreamcast` branches:

    export SCENE_ROOT=/path/to/TAF-Retro/experiments/n64-scene
    node scene/check.mjs run1.cap packets.bin            # SPARKS=0 leaves the sparks out
    g++ -std=c++20 -O2 -pthread -I/path/to/Relay/src scene/draw.cpp -lz -o build/draw
    build/replay run1.cap -every 60 -dump shots          # -nomip for no mipmaps
    build/draw packets.bin 60 shots [folder for pictures]
    node --test test/*.test.mjs

`reader.mjs` is MIT, so that it can move to the RBI repository. The rest is GPL-2.0-or-later.
