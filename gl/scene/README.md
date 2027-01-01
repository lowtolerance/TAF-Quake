# GLQuake through the shared scene formats

**Two versions.** SCENE3 with swarms is the newer and better one. SCENE2 is below it. In both, the client knows nothing about Quake.

## SCENE3 with swarms

`reader3.mjs` sends the same captures as [SCENE3](https://github.com/lowtolerance/TAF-Retro/blob/experimental/scene3-swarms/experiments/gamecube-scene/SCENE3.md), the format made for GameCube, with one addition: **swarms, whose dots move by themselves**. Nothing in that addition is about Quake. Packets for GameCube games did not change by a byte.

| | lq_e0m1, SCENE2 | SCENE3 | start, SCENE2 | SCENE3 |
| --- | ---: | ---: | ---: | ---: |
| Bytes a frame, median | 521 | **156** | 298 | **106** |
| Bytes a frame, average | 1,932 | **329** | 1,893 | **258** |
| Whole minute, KB | 7,535 | **1,666** | 7,251 | **1,289** |
| What sparks add to it, KB | 6,026 | **106** | 6,036 | **91** |
| Frames over 50 ms late at 1 Mbit | 91.5% | **3.9%** | 89.8% | **3.0%** |
| The same at 256 kbit | 99.4% | 41.6% | 99.7% | 26.4% |
| Average color error against OpenGL | 1.97% | **1.66%** | 0.79% | **0.50%** |
| Reading and packing, ms a frame | 12.7 | 10.2 | 12.4 | 9.9 |
| Drawing, ms a frame, two cores | 12 | 19 | 8 | 14 |

Same runs and the same way of counting as below. Relay's renderer accepted all 7,602 pictures, and after every one `check3.mjs` found every dot in the same place on both sides.

**The laws are found by watching.** The reader compares each dot's steps and looks for growth and pull that explain them. In these runs it found five ways of moving. Among them are the explosion's, whose sparks gain a fifteenth of their speed each frame while falling, and its slower half, which loses a sixtieth. It learns in the same way which color follows which, and after how long. A program that knows its own particles could send the laws itself and skip all this.

**Explosions are sent as one thing.** The first of a kind is watched until its last spark is gone. Then the reader knows how far its sparks start from the middle, how fast they fly, and each way they move and change color. If they are spread evenly, later ones go out as a burst on their first frame: how many, where, and a seed. The client makes the sparks. They are not the same sparks, but the same explosion. 28 of them took 3.3 KB on lq_e0m1, where one used to take 7 to 9 KB. `BURSTS=0` turns this off. A kind whose later ones turn out differently goes back to single dots, as do groups under 48.

**What it costs to watch, apart from bursts:** a dot first shows two frames late, and about half need one correction. The first explosion costs more than later ones.

Still missing: water and flooded walls stand still, and flickering light still goes as small pictures. **Drawing lq_e0m1 took 19 ms on two cores, so it does not reach 60 a second here.** It has not been played live, run in a complete Relay, or tried on a real Windows computer.

    export SCENE3_ROOT=/path/to/TAF-Retro/experiments/gamecube-scene
    node scene/check3.mjs run1.cap packets.bin
    g++ -std=c++20 -O2 -pthread -I/path/to/Relay/src scene/draw3.cpp -lz -o build/draw3
    build/draw3 packets.bin 60 shots [folder for pictures]

Both need the `experimental/scene3-swarms` branch. `reader3.mjs` is MIT.

# SCENE2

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
