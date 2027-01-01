# Quake by instruction

An experiment, January 2027. Quake runs on the server. The client gets no pictures. It gets surfaces, textures, light, models and sounds once, as they are first seen, then only where the eye and the moving things are. It draws every frame itself with id's own software renderer.

Solo play, 320 × 200, 60 frames a second. This folder is GPL-2.0-or-later, like the engine it is built from. `page/unlock.js` is MIT.

## Results

LibreQuake Lite 0.09-beta. Picture and sound effects, no music. Packet bytes only: terminal framing, real modems and button lag have not been measured.

With no limit on the line, over 75,672 frames (its three recorded games, and made-up play on nine levels):

- Once the artwork for a view was there, the client matched the engine on every pixel but 11. Those are hairline cracks between walls. Nothing is repaired. Frames still waiting for artwork are not counted, a few percent.
- The median frame is 1 to 7 bytes.
- A minute of play needs 285 to 610 KB in the recorded games, nearly all of it artwork and sounds.
- The server half takes about 0.5 ms a frame and the client about 1 ms, on this machine.

The three recorded games, a minute each, by line:

| Line | Frames over 50 ms late | Average color error | After the first minute |
| --- | ---: | ---: | ---: |
| 56k (6,000 bytes a second) | 0.5 to 0.8% | 0.7 to 1.1% | 0.04 to 0.2% |
| 33.6k (4,200) | 0.8 to 1.3% | 1.1 to 1.5% | 0.05 to 0.2% |
| 14.4k (1,800) | 2.5 to 5.1% | 2.5 to 3.5% | 0.6 to 0.9% |
| 9,600 baud (1,200) | 6 to 11% | 3.3 to 4.8% | 2.1 to 3.6% |

"After the first minute" is under a second of each recording. On slow lines a level starts as flat colors, and textures sharpen in the order they matter to the picture. Sounds get a fifth of the line and may miss their first use.

## How it works

- `native/build.js` compiles two modules from an outside checkout of id's source, which it does not change: `engine.wasm`, the game, and `client.wasm`, the renderer and mixer alone.
- `native/log.c` notes what each frame drew. `host.js` decides what to send, `line.js` describes the packets once for both ends, `coder.js` packs them, `client.js` checks and draws.
- The client never holds the whole level. Parts it lacks are solid walls to it.
- Explosions, blood and trails go as one event each. Both ends throw the same dice.
- Sounds are 4 bits a sample: close, not exact.

## What differs from id's Quake

- Each face works out its edges alone. id's shares them with whichever neighbor came first, which the client cannot know. It changes under 0.002% of pixels.
- Places are kept to 1/64 of a unit and angles to 1/65536 of a turn when drawing.
- The edge and surface limits are higher.

## Not done

- Multiplayer, joining midway, reconnecting, music, other screen sizes.
- Relay has no such renderer, and the negotiation does not mention it. The C half could be built into it.
- 500 damaged or random streams were refused without a hang. That is not a security review.
- Some of the largest full-edition levels exceed this engine's original limits, and the full edition's demos use a newer protocol.

## Try it

    node native/build.js /path/to/Quake/WinQuake /path/to/wasi-sdk-24 build/
    node check.js build/ /path/to/lite/id1 demo1 --rate 6000
    node page/build.mjs build/ /path/to/lite/id1 out/     # then serve out/
    RBI_BUILD=build/ RBI_DATA=/path/to/lite/id1 node --test test/rbi.test.mjs
