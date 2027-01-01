// SPDX-License-Identifier: GPL-2.0-or-later
// Draws saved SCENE3 packets with Relay's own renderer, and compares with pictures replay.c made from the capture.
// draw3 packets.bin every pictures/ [save/]
#include "model.hpp"
#include "scene3_raster.hpp"
#include <cstdio>
#include <fstream>
#include <iostream>
using namespace relay;
using Clock = std::chrono::steady_clock;
int main(int n, char** v) {
    std::ifstream in(v[1],std::ios::binary); const int every = atoi(v[2]); const std::string dir = v[3], save = n > 4 ? v[4] : "";
    mesh3::Scene scene; mesh3::Raster raster(1); std::vector<double> ms, err; uint32_t size; int at = 0, where = 0; double worst = 0, far = 0; size_t most = 0;
    for (; in.read(reinterpret_cast<char*>(&size),4); ++at) {
        std::vector<uint8_t> b(size); in.read(reinterpret_cast<char*>(b.data()),size);
        const auto t = Clock::now();
        try { scene.next(b); } catch (const std::exception& e) { std::cout << "REFUSED at " << at << ": " << e.what() << "\n"; return 1; }
        if (!raster.draw(scene,t+std::chrono::seconds(5))) { std::cout << "late\n"; return 1; }
        ms.push_back(std::chrono::duration<double,std::milli>(Clock::now()-t).count()); most = std::max(most,raster.count());
        if (at%every || at < 180) continue;
        char name[32]; snprintf(name,32,"/a%05d.ppm",at); std::ifstream p(dir+name,std::ios::binary); if (!p) continue;
        std::string line; std::getline(p,line); std::vector<uint8_t> want(640*480*3), got(want.size()); p.read(reinterpret_cast<char*>(want.data()),std::streamsize(want.size()));
        Image im; raster.show(im); double e = 0; int big = 0;
        for (int i = 0; i < 640*480; ++i) { int m = 0; for (int c = 0; c < 3; ++c) { got[i*3+c] = uint8_t(im.pixels[i]>>(16-8*c)); const int d = std::abs(got[i*3+c]-want[i*3+c]); e += d; m = std::max(m,d); } big += m > 32; }
        e /= 640*480*3*2.55; err.push_back(e); far += big; if (e > worst) { worst = e; where = at; }
        if (!save.empty()) { snprintf(name,32,"/b%05d.ppm",at); std::ofstream o(save+name,std::ios::binary); o << "P6 640 480 255\n"; o.write(reinterpret_cast<char*>(got.data()),std::streamsize(got.size())); }
    }
    double sum = 0, all = 0; for (auto e : err) sum += e; for (auto m : ms) all += m; std::sort(ms.begin(),ms.end());
    printf("%d pictures accepted, %zu compared: average color error %.2f%%, worst %.2f%% at %d, pixels off by more than 32: %.2f%%. Drawing %.1f ms on average, 99%% under %.1f. Most faces %zu, textures %zu, models %zu\n",at,err.size(),sum/err.size(),worst,where,far/err.size()/3072,all/ms.size(),ms[ms.size()*99/100],most,scene.textures.size(),scene.meshes.size());
}
