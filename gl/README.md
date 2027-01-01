# OpenGL by instruction: capture and measurement

An experiment, January 2027. Can any OpenGL 1.x program be an RBI target, without knowing anything about the program?

A stand-in `libGL` writes down every call id's unmodified GLQuake makes. A codec that knows only meshes, matrices, textures and habit turns each frame into a packet. A second copy, which sees only the packets, turns them back into OpenGL calls. Both call lists are then drawn with real OpenGL and the pictures compared. Relay is not touched.

## Results

LibreQuake Lite 0.09-beta, 640 x 480, 60 frames a second, a minute each. A bot explores, turns and shoots all the time; the camera moves in over 99% of frames. The first 180 frames (loading) are left out, except in totals. Packet bytes only, with no terminal framing and no sound.

| Level | As GLX, a frame | Median frame | Of which motion | 90% under | Whole minute | Average color error | Worst |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lq_e0m1 | 139 KB | 72 B | 64 B | 287 B | 1,111 KB | 0.10% | 0.27% |
| lq_e0m3 | 126 KB | 63 B | 56 B | 269 B | 1,144 KB | 0.09% | 0.27% |
| lq_e0m5 | 223 KB | 118 B | 97 B | 417 B | 1,395 KB | 0.11% | 0.43% |
| start | 133 KB | 65 B | 58 B | 257 B | 988 KB | 0.05% | 0.29% |
| demo1, a fixed camera | 428 KB | 7 B | 6 B | 26 B | 589 KB | 0.04% | 0.09% |

"Motion" is everything but textures, new meshes and their shading. Pictures were compared every 20th frame. Keeping one zlib stream open over the same calls gives 118 MB for lq_e0m1 and 165 MB for lq_e0m5.

Motion alone, on a line with no other traffic, frames over 50 ms late:

| Level | 56k (6,000 B/s) | 128k | 256k | 1 Mbit | Average |
| --- | ---: | ---: | ---: | ---: | ---: |
| lq_e0m1 | 99% | 44% | 11% | 0% | 8.7 KB/s |
| lq_e0m3 | 100% | 43% | 10% | 0% | 8.4 KB/s |
| lq_e0m5 | 99% | 58% | 15% | 0% | 11.2 KB/s |
| start | 100% | 44% | 11% | 0.1% | 8.4 KB/s |
| demo1 | 1.4% | 0.1% | 0% | 0% | 0.6 KB/s |

Nothing adapts to the line yet: no dropped sparks, no textures that sharpen later.

### Against `rbi/`

The four recordings were played through [`rbi/`](../rbi/README.md) at `6a14aed` too. Its median frame is 8 to 11 bytes. Its minute is 296 to 398 KB without sound, 3.1 to 3.5 times less than here. It is a different renderer at 320 x 200, and its picture is all but exact.

### Where the bytes go

- **Sparks: 107 to 141 B a frame on average**, nearly all at birth. An explosion is over a thousand separate dots here and one event in `rbi/`. Once a dot's law of motion is known it is silent.
- **Which walls are in view: 17 to 21 B.**
- **Camera and things moving: 9 to 10 B.**
- Sky and water cost about 1 B on lq_e0m1 and lq_e0m3, and 8 B on lq_e0m5, which has the most water.
- Animated models cost little. GLQuake does not blend poses, so they repeat.

## How it works

- `shim/shim.c`: answers every question itself. GLQuake asks for a matrix once a frame, which over a network would be a wait each time.
- `codec/codec.js`: one set of methods for both ends. Draws are named once and predicted from what followed last time and what was here in the last frame.
- Things that change every frame are found out, not declared: water, walls bent by water, flat things that face the eye, swarms of dots. Swinging motion is recognized and then needs nothing, seen or unseen.
- A sky whose texture coordinates follow from where the eye is, as a picture on a flattened dome, is found by least squares from one frame. For GLQuake it arrives at id's own numbers: flattened 3 times, 6 x 63 texels. Then only its scrolling is kept up. Anything that does not fit is sent the long way.
- Small drift is left alone: 1/4 of a unit for corners, 1/256 of a texture, about a pixel for dots.
- Walls drawn twice, once for texture and once for light, share their corners exactly. Without that the second coat misses.
- Textures arrive when first drawn. They come back exactly.

## Limits

- OpenGL 1.x begin/end drawing, as GLQuake uses it. No vertex arrays, display lists or shaders. Unknown formats and queries stop the program with a message, and `glReadPixels` gives black.
- Only GLQuake has been tried.
- Writing takes 7 to 16 ms a frame on average in JavaScript, with two runs side by side. 60 frames a second needs every frame under 17; only averages were timed. Reading takes 3 to 6.
- Both ends use floating point sines. Two different JavaScript engines might disagree in the last digit; that has not been tried.
- Not hardened against hostile packets.

## Try it

Needs Linux on x86-64, `gcc-multilib`, EGL and OpenGL headers, GLU headers, Node 22, and outside copies of id's source and LibreQuake.

    sh build.sh /path/to/Quake/WinQuake build
    cd /path/to/lite                      # the folder holding id1/
    GLCAP=/dev/null build/glquake -nosound -frames 3700 -play lq_e0m1 run1     # the bot plays and records id1/run1.dem
    GLCAP=run1.cap build/glquake -nosound +playdemo run1                       # 250 to 700 MB a minute
    node codec/measure.js run1.cap run1.out
    build/replay run1.cap run1.out -every 20 -dump shots
    node --test test/codec.test.mjs       # needs none of the above

## As a shared scene

[`scene/`](scene/README.md) sends the same captures as SCENE2 or SCENE3 packets, which Relay draws with no Quake code.

## License

GPL-2.0-or-later. It uses `../rbi/coder.js`, and `quake/host.c` is linked with id's source. No id source or game data is included.
