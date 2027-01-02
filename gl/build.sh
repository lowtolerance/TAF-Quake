#!/bin/sh
# build.sh /path/to/Quake/WinQuake out : the stand-in libGL, and id's GLQuake linked to it. That checkout is not changed.
set -e; here=$(cd "$(dirname "$0")" && pwd); W=$(cd "$1" && pwd); mkdir -p "$2"; out=$(cd "$2" && pwd)
gcc -m32 -O2 -msse2 -mfpmath=sse -std=gnu11 -Wall -Wno-strict-aliasing -shared -fPIC -fvisibility=hidden "$here/shim/shim.c" -o "$out/libGL.so.1" -lm
src="cl_demo cl_input cl_main cl_parse cl_tent chase cmd common console crc cvar gl_draw gl_mesh gl_model gl_refrag gl_rlight gl_rmain gl_rmisc gl_rsurf gl_screen gl_test gl_warp host host_cmd keys menu mathlib net_loop net_main net_vcr net_none pr_cmds pr_edict pr_exec r_part sbar sv_main sv_phys sv_move sv_user zone view wad world cd_null snd_dma snd_mem snd_mix"
list=; for s in $src; do list="$list $W/$s.c"; done
# Only comparing pictures needs this one.
gcc -O2 -Wall "$here/shim/replay.c" -o "$out/replay" -lEGL -lGL 2>/dev/null || echo "No replay: that needs libegl-dev."
gcc -m32 -O2 -msse2 -mfpmath=sse -std=gnu89 -fcommon -fno-strict-aliasing -fwrapv -w -DGLQUAKE -U__i386__ -Ui386 -Dstricmp=strcasecmp -I"$W" $list "$here/quake/host.c" -o "$out/glquake" "$out/libGL.so.1" -lm -Wl,-rpath,'$ORIGIN'
