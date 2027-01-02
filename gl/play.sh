#!/bin/sh
# Plays Quake live in Relay. On a 64-bit Linux computer: sh play.sh [map] [folder with your own id1]
# The first run fetches and builds what is missing, into gl/play. Without a folder it plays LibreQuake, which is free.
# Needs, once:  sudo apt install git curl unzip gcc-multilib libgl-dev libglu1-mesa-dev    and Node 22.2 or newer with npm.
set -e; here=$(cd "$(dirname "$0")" && pwd); W="$here/play"; mkdir -p "$W"; map=${1:-start}; game=$2
get() { [ -d "$W/$2" ] || { echo "Fetching $2"; git clone -q --depth 1 -b "$3" "https://github.com/$1.git" "$W/$2"; }; }
get id-Software/Quake Quake master; get lowtolerance/RBI RBI main; get lowtolerance/TAF-Retro TAF-Retro "${RETRO_BRANCH:-experimental/scene3-swarms}"
if [ -z "$game" ]; then
  [ -d "$W/lq" ] || { echo "Fetching LibreQuake"; curl -fsSL -o "$W/lite.zip" https://github.com/lavenderdotpet/LibreQuake/releases/download/v0.09-beta/lite.zip; echo "428e736b2f01d953e09a08c60bee975bdc4a0ac2219e97fa095c8af41754da83  $W/lite.zip" | sha256sum -c --quiet; unzip -q "$W/lite.zip" -d "$W/lq.part"; mv "$W/lq.part" "$W/lq"; rm "$W/lite.zip"; }
  game=$(dirname "$(find "$W/lq" -type d -name id1 | head -1)")
fi
[ -x "$W/build/glquake" ] && [ "$W/build/glquake" -nt "$here/quake/host.c" ] && [ "$W/build/libGL.so.1" -nt "$here/shim/shim.c" ] || { echo "Building Quake"; sh "$here/build.sh" "$W/Quake/WinQuake" "$W/build"; }
[ -d "$W/TAF-Retro/node_modules/opusscript" ] || (cd "$W/TAF-Retro" && npm install --no-save --silent opusscript@0.1.1) || echo "No sound: opusscript did not install."
mkdir -p "$W/home"; RETRO_ROOT="$W/TAF-Retro" RBI_ROOT="$W/RBI" GLQUAKE="$W/build/glquake" QUAKE_HOME="${QUAKE_HOME:-$W/home}" exec node "$here/live.mjs" "$game" "$map" "${PORT:-4767}"
