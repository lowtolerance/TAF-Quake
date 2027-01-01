# TAF-Quake

Quake for [TAF](https://github.com/lowtolerance/TAF).

- [`rbi/`](rbi/README.md) is Quake by instruction: the server sends what to draw, not pictures, and the client draws it with id's own renderer. It is an experiment. It has no dependencies and does not need TAF yet.
- [`gl/`](gl/README.md) asks what it costs to do that for any OpenGL 1.x program, with unmodified GLQuake as the test. An experiment: capture, codec and measurements, not a client.
- The version that streams finished frames to a terminal is still in TAF, on the `experimental/taf-1.7-quake-q14` branch under `examples/taf-quake`.

No game data or built engine is included. Use your own Quake files or the free [LibreQuake](https://github.com/lavenderdotpet/LibreQuake).

GPL-2.0-or-later, because it is built from id Software's source. See [COPYING](COPYING). `rbi/page/unlock.js` is MIT.
