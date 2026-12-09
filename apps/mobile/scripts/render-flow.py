#!/usr/bin/env python3
"""
Renders the "flow" art offline into seamless looping videos (dark + light palettes) and still
group covers, so the app plays a hardware-decoded video instead of running a shader every frame.

    python3 apps/mobile/scripts/render-flow.py      # needs numpy and ffmpeg (libx264)

Same math as the original shader: fbm noise, domain-warped twice, mapped onto four blues. Time
travels around a circle through the noise, so the last frame meets the first (a seamless loop).
Outputs to apps/mobile/assets/flow/.
"""
import os
import subprocess
import sys
import time

import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'flow')
os.makedirs(OUT, exist_ok=True)

# keep in sync with theme/tokens.ts (KEYS.blue.flow / LIGHT_KEY.flow)
PALETTES = {
    'dark': ['#030A24', '#0F2D8C', '#2F6BEA', '#B9D4FF'],
    'light': ['#DCE7FF', '#A9C4FF', '#5C8DF6', '#FFFFFF'],
}
# tone curve per palette: >1 darkens (keeps the dark themes moody), <1 lifts
GAMMA = {'dark': 1.9, 'light': 0.95}
W, H = 640, 480
FPS, SECONDS = 24, 20
FRAMES = FPS * SECONDS
RADIUS = 1.1  # how far the loop wanders through the noise: bigger = more motion
OCTAVES = 5

f32 = np.float32


def rgb(h):
    n = int(h[1:], 16)
    return np.array([(n >> 16) & 255, (n >> 8) & 255, n & 255], dtype=f32) / 255


def fract(x):
    return x - np.floor(x)


def hash2(x, y):
    return fract(np.sin(x * f32(127.1) + y * f32(311.7)) * f32(43758.5453))


def noise(x, y):
    ix, iy = np.floor(x), np.floor(y)
    fx, fy = x - ix, y - iy
    ux, uy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a, b = hash2(ix, iy), hash2(ix + 1, iy)
    c, d = hash2(ix, iy + 1), hash2(ix + 1, iy + 1)
    return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy


def fbm(x, y):
    v = np.zeros_like(x)
    a = f32(0.5)
    for _ in range(OCTAVES):
        v += a * noise(x, y)
        x, y = x * f32(2.03) + f32(1.7), y * f32(2.03) + f32(9.2)
        a *= f32(0.5)
    return v


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def field(w, h, lx, ly, seed, palette, gamma=1.0):
    ys, xs = np.mgrid[0:h, 0:w].astype(f32)
    ux = xs / f32(w) * f32(2.2) + f32(seed)
    uy = ys / f32(w) * f32(2.2) + f32(seed * 0.37)
    qx = fbm(ux + lx, uy + ly)
    qy = fbm(ux + 5.2 - ly, uy + 1.3 - lx)
    rx = fbm(ux + 3.2 * qx + 1.7 + 1.3 * lx, uy + 3.2 * qy + 9.2 + 1.3 * ly)
    ry = fbm(ux + 3.2 * qx + 8.3 - ly, uy + 3.2 * qy + 2.8 - lx)
    f = fbm(ux + 3.0 * rx, uy + 3.0 * ry)
    c0, c1, c2, c3 = (rgb(c) for c in palette)
    mix = lambda a, b, t: a + (b - a) * t[..., None]
    col = mix(np.broadcast_to(c0, (h, w, 3)), c1, np.clip(f * f * 2.6, 0, 1))
    col = mix(col, c2, np.clip(np.sqrt(qx * qx + qy * qy) * 0.85 - 0.1, 0, 1))
    col = mix(col, c3, np.clip(rx ** 3 * 2.2, 0, 1))
    col = col + c3 * (smoothstep(0.62, 0.8, f) * 0.25)[..., None]
    return (np.clip(col, 0, 1) ** gamma * 255).astype(np.uint8)


def write_png(path, img):
    subprocess.run(
        ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{img.shape[1]}x{img.shape[0]}', '-i', '-', path],
        input=img.tobytes(), check=True,
    )


for name, palette in PALETTES.items():
    path = os.path.join(OUT, f'flow-{name}.mp4')
    ff = subprocess.Popen(
        ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
         # a whisper of temporal noise stops banding in the gradients after compression
         '-vf', 'noise=alls=4:allf=t', '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-crf', '23', '-preset', 'slow',
         '-g', str(FPS * 2), '-movflags', '+faststart', '-an', path],
        stdin=subprocess.PIPE,
    )
    t0 = time.time()
    for i in range(FRAMES):
        a = i / FRAMES * 2 * np.pi
        ff.stdin.write(field(W, H, f32(np.cos(a) * RADIUS), f32(np.sin(a) * RADIUS), 0.0, palette, GAMMA[name]).tobytes())
        if i % 60 == 0:
            print(f'{name}: frame {i}/{FRAMES} · {time.time() - t0:.0f}s', flush=True)
    ff.stdin.close()
    if ff.wait() != 0:
        sys.exit(f'ffmpeg failed for {name}')
    print(f'{path} · {os.path.getsize(path) // 1024} KB · {time.time() - t0:.0f}s', flush=True)

    for k in range(12):
        a = k * 0.53
        write_png(os.path.join(OUT, f'cover-{name}-{k}.png'), field(192, 192, f32(np.cos(a) * RADIUS), f32(np.sin(a) * RADIUS), k * 1.7, palette, GAMMA[name]))
print('done')
