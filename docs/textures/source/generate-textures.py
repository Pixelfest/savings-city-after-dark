# Example textures for docs/textures.md: tileable 512² albedo / normal (OpenGL, green up) /
# roughness / height sets, all procedural. Usage: python3 generate-textures.py ../maps [names…]
import numpy as np, sys, os
from PIL import Image

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
N = 512
rng = np.random.default_rng(7)


def fnoise(n, beta, seed, aniso=(1.0, 1.0)):
    r = np.random.default_rng(seed)
    w = r.standard_normal((n, n))
    fy = np.fft.fftfreq(n)[:, None] * aniso[1]
    fx = np.fft.fftfreq(n)[None, :] * aniso[0]
    f = np.sqrt(fx * fx + fy * fy)
    f[0, 0] = 1
    s = np.fft.ifft2(np.fft.fft2(w) / f ** beta).real
    s -= s.mean()
    return s / (s.std() + 1e-9)


def band(n, lo, hi, seed):
    r = np.random.default_rng(seed)
    w = r.standard_normal((n, n))
    fy = np.fft.fftfreq(n)[:, None] * n
    fx = np.fft.fftfreq(n)[None, :] * n
    f = np.sqrt(fx * fx + fy * fy)
    m = ((f >= lo) & (f <= hi)).astype(float)
    s = np.fft.ifft2(np.fft.fft2(w) * m).real
    return (s - s.mean()) / (s.std() + 1e-9)


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    n = np.stack([-dx, dy, np.ones_like(h)], -1)   # OpenGL convention (green up), row 0 = top
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n


def save_rgb(name, a, q=90):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, name.replace('.png', '.jpg')), quality=q)


def save_gray(name, a):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8), 'L').save(os.path.join(OUT, name.replace('.png', '.jpg')), quality=90)


def save_set(key, albedo, height, rough, strength, normal=None):
    save_rgb(f'{key}-albedo.png', albedo)
    if normal is None:
        normal = normal_from_height(height, strength)
    save_rgb(f'{key}-normal.png', normal * 0.5 + 0.5, 95)
    save_gray(f'{key}-roughness.png', rough)
    if height is not None:
        save_gray(f'{key}-height.png', (height - height.min()) / (np.ptp(height) + 1e-9))


def srgb(hexs):
    return np.array([int(hexs[i:i + 2], 16) / 255 for i in (1, 3, 5)])


yy, xx = np.mgrid[0:N, 0:N].astype(float)


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


# ---------- brick (running bond, Dutch waal size, 4 bricks x 8 courses per tile)
def brick():
    rows, cols = 8, 4
    rh, cw = N / rows, N / cols
    row = np.floor(yy / rh)
    off = (row % 2) * cw / 2
    bx = (xx + off) % N
    col = np.floor(bx / cw)
    lx, ly = bx - col * cw, yy - row * rh
    joint = 5.0
    d = np.minimum.reduce([lx, cw - lx, ly, rh - ly])
    face = smooth(joint * 0.5, joint + 2.5, d)
    bid = (row * 31 + col * 17) % 97
    r = np.random.default_rng(3).random((97, 4))
    tint = r[bid.astype(int)]
    base = np.stack([srgb('#9c4a32'), srgb('#7f3a28'), srgb('#b0603e'), srgb('#6e3a2c')])
    k = (tint[..., 0] * 4).astype(int).clip(0, 3)
    c = base[k] * (0.85 + 0.3 * tint[..., 1:2])
    grit = fnoise(N, 0.6, 11)
    blot = fnoise(N, 1.6, 12)
    c *= (1 + 0.06 * grit[..., None] + 0.08 * blot[..., None])
    mortar = srgb('#b9b2a5') * (1 + 0.05 * grit[..., None])
    alb = c * face[..., None] + mortar * (1 - face[..., None])
    chips = np.clip(band(N, 30, 90, 13) - 1.6, 0, None)
    h = face * 1.0 + 0.05 * grit + 0.04 * blot - 0.35 * chips * face
    alb *= (1 - 0.12 * chips[..., None])
    alb *= (0.8 + 0.2 * face[..., None])
    rough = 0.82 + 0.08 * (1 - face) + 0.04 * grit
    save_set('brick', alb, h, rough, 9.0)


# ---------- concrete (form panels with tie holes, pores, stains)
def concrete():
    grit = fnoise(N, 0.5, 21)
    blot = fnoise(N, 1.8, 22)
    streak = fnoise(N, 1.4, 23, aniso=(0.3, 6.0))
    v = 0.62 + 0.035 * grit + 0.05 * blot - 0.04 * np.clip(streak, 0, None)
    alb = np.stack([v * 1.0, v * 0.985, v * 0.96], -1)
    seamx = np.minimum(xx % 256, 256 - xx % 256)
    seamy = np.minimum(yy % 128, 128 - yy % 128)
    seam = 1 - smooth(0.5, 2.5, np.minimum(seamx, seamy))
    holes = np.zeros((N, N))
    for cy in (64, 192, 320, 448):
        for cx in (64, 192, 320, 448):
            d = np.hypot(((xx - cx + N / 2) % N) - N / 2, ((yy - cy + N / 2) % N) - N / 2)
            holes = np.maximum(holes, 1 - smooth(4, 7, d))
    pores = np.clip(band(N, 120, 256, 24) - 2.2, 0, None)
    h = 0.03 * grit + 0.06 * blot - 0.5 * seam - 0.8 * holes - 0.25 * pores
    alb *= (1 - 0.25 * seam[..., None] - 0.45 * holes[..., None] - 0.3 * pores[..., None])
    rough = 0.78 + 0.06 * grit - 0.05 * blot
    save_set('concrete', alb, h, rough, 6.0)


# ---------- asphalt (aggregate stones in dark bitumen)
def asphalt():
    r = np.random.default_rng(31)
    h = 0.15 * fnoise(N, 0.8, 32)
    stone = np.zeros((N, N))
    shade = np.zeros((N, N))
    for _ in range(2600):
        cx, cy = r.random(2) * N
        rad = r.uniform(1.5, 5.0)
        s = r.uniform(-0.4, 0.4)
        dx = ((xx - cx + N / 2) % N) - N / 2
        dy = ((yy - cy + N / 2) % N) - N / 2
        m = np.clip(1 - (dx * dx + dy * dy) / (rad * rad), 0, None)
        sel = m > stone
        stone = np.where(sel, m, stone)
        shade = np.where(sel, s, shade)
    h += np.sqrt(stone)
    v = 0.16 + 0.04 * fnoise(N, 1.5, 33)
    g = v + (0.06 + 0.05 * shade) * smooth(0, 0.3, stone)
    alb = np.stack([g, g, g * 1.03], -1)
    rough = 0.92 - 0.2 * smooth(0, 0.4, stone)
    save_set('asphalt', alb, h, rough, 3.0)


# ---------- paving (30x30 Dutch pavement tiles, 4x4 per tile)
def paving():
    t = N / 4
    lx, ly = xx % t, yy % t
    d = np.minimum.reduce([lx, t - lx, ly, t - ly])
    face = smooth(1, 6, d)
    tid = (np.floor(xx / t) * 5 + np.floor(yy / t) * 3).astype(int)
    rv = np.random.default_rng(41).random(64)[tid % 64]
    grit = fnoise(N, 0.4, 42)
    blot = fnoise(N, 1.7, 43)
    v = 0.55 + 0.06 * rv + 0.03 * grit + 0.04 * blot
    alb = np.stack([v, v * 0.99, v * 0.965], -1)
    alb *= (0.55 + 0.45 * face[..., None])
    h = face + 0.03 * grit + 0.05 * rv
    rough = 0.85 + 0.05 * grit
    save_set('paving', alb, h, rough, 6.0)


# ---------- roof tiles (Dutch red pantiles, rows overlap)
def rooftiles():
    rows, cols = 8, 8
    rh, cw = N / rows, N / cols
    row = np.floor(yy / rh)
    ly = (yy % rh) / rh
    off = (row % 2) * 0
    lx = ((xx + off) % cw) / cw
    prof = 0.5 + 0.5 * np.sin(lx * 2 * np.pi)
    h = 0.6 * prof + 0.5 * ly - 0.5 * (1 - smooth(0, 0.08, ly))
    col = np.floor(xx / cw)
    rv = np.random.default_rng(51).random(256)[((row * 13 + col * 7) % 256).astype(int)]
    grit = fnoise(N, 0.6, 52)
    lichen = np.clip(fnoise(N, 1.6, 53) - 0.9, 0, None)
    c = srgb('#a8482c') * (0.85 + 0.25 * rv[..., None]) * (1 + 0.05 * grit[..., None])
    c = c * (1 - 0.6 * lichen[..., None]) + srgb('#6c6a3e') * 0.6 * lichen[..., None]
    c *= (0.65 + 0.35 * smooth(0, 0.25, ly))[..., None] * (0.85 + 0.15 * prof[..., None])
    h += 0.04 * grit
    rough = 0.6 + 0.15 * grit + 0.2 * lichen
    save_set('rooftiles', c, h, rough, 10.0)


# ---------- bark
def bark():
    def strip(fx0, fx1, fy1, seed):
        r = np.random.default_rng(seed)
        w = r.standard_normal((N, N))
        fy = np.abs(np.fft.fftfreq(N)[:, None] * N)
        fx = np.abs(np.fft.fftfreq(N)[None, :] * N)
        m = ((fx >= fx0) & (fx <= fx1) & (fy <= fy1)).astype(float) / (1 + fx) ** 0.5
        s = np.fft.ifft2(np.fft.fft2(w) * m).real
        return (s - s.mean()) / (s.std() + 1e-9)
    ridges = strip(5, 18, 4, 61)
    fine = strip(20, 90, 14, 62)
    blot = fnoise(N, 1.5, 63)
    h = np.tanh(ridges * 1.4) + 0.3 * fine
    crack = 1 - smooth(-1.0, -0.3, h)
    c = srgb('#7a5e48') * (0.8 + 0.18 * np.tanh(h)[..., None]) * (1 - 0.55 * crack[..., None])
    c *= (1 + 0.08 * blot[..., None])
    c += srgb('#8a8a78') * 0.1 * np.clip(blot - 0.5, 0, None)[..., None]
    rough = 0.88 - 0.05 * fine * 0.2
    save_set('bark', c, h, rough, 3.5)


# ---------- foliage (layered leaves, each leaf with its own tilt; normal straight from the leaves)
def foliage():
    r = np.random.default_rng(71)
    alb = np.zeros((N, N, 3)) + srgb('#1d2f14') * 0.5
    nrm = np.zeros((N, N, 3)); nrm[..., 2] = 1
    rough = np.ones((N, N))
    depth = np.zeros((N, N))
    greens = [srgb('#4f7a2a'), srgb('#3d6b22'), srgb('#6b8f34'), srgb('#557d30'), srgb('#2f5a1e')]
    for i in range(1500):
        layer = i / 1500
        cx, cy = r.random(2) * N
        L, W = r.uniform(14, 24), r.uniform(6, 10)
        a = r.uniform(0, np.pi)
        dx = ((xx - cx + N / 2) % N) - N / 2
        dy = ((yy - cy + N / 2) % N) - N / 2
        u = dx * np.cos(a) + dy * np.sin(a)
        v = -dx * np.sin(a) + dy * np.cos(a)
        e = (u / L) ** 2 + (v / (W * (1 - 0.6 * (u / L) ** 2).clip(0.05))) ** 2
        m = e < 1
        if not m.any():
            continue
        tilt = r.normal(0, 0.45, 2)
        fold = (v / W) * 0.6
        n = np.stack([tilt[0] + fold * -np.sin(a), tilt[1] + fold * np.cos(a), np.ones_like(u)], -1)
        n /= np.linalg.norm(n, axis=-1, keepdims=True)
        g = greens[r.integers(len(greens))] * r.uniform(0.8, 1.2)
        vein = np.exp(-(v / 0.7) ** 2) * (np.abs(u) < L * 0.9)
        shade = (0.55 + 0.45 * layer) * (1 - 0.25 * e)
        col = g[None, None, :] * shade[..., None] * (1 + 0.25 * vein[..., None])
        alb[m] = col[m]
        nrm[m] = n[m]
        rough[m] = 0.45 + 0.1 * r.random()
        depth[m] = layer
    ao = 0.6 + 0.4 * depth
    alb *= ao[..., None]
    save_set('foliage', alb, None, rough, 0, normal=nrm)
    save_gray('foliage-height.png', depth)


# ---------- car paint flakes (normal only, fine cells)
def flakes():
    n = 256
    cell = 3
    g = n // cell + 1
    r = np.random.default_rng(81)
    t = r.normal(0, 0.35, (g, g, 2))
    iy, ix = np.mgrid[0:n, 0:n] // cell
    ix %= (n // cell); iy %= (n // cell)
    nn = np.stack([t[iy, ix, 0], t[iy, ix, 1], np.ones((n, n))], -1)
    nn /= np.linalg.norm(nn, axis=-1, keepdims=True)
    Image.fromarray(((nn * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, 'carpaint-flakes-normal.png'), optimize=True)


# ---------- grass
def grass():
    blades = band(N, 40, 120, 91)
    fine = band(N, 120, 256, 92)
    patch = fnoise(N, 1.9, 93)
    h = 0.6 * blades + 0.4 * fine
    c = srgb('#5d8a3a') * (1 + 0.12 * patch[..., None]) * (0.82 + 0.1 * blades[..., None] + 0.08 * fine[..., None])
    c = c * (1 - 0.3 * np.clip(-patch - 0.8, 0, 1)[..., None]) + srgb('#8a7a4a') * 0.3 * np.clip(-patch - 0.8, 0, 1)[..., None]
    rough = 0.85 + 0.05 * fine
    save_set('grass', c, h, rough, 2.5)


sel = sys.argv[2:]
for f in (brick, concrete, asphalt, paving, rooftiles, bark, foliage, flakes, grass):
    if sel and f.__name__ not in sel: continue
    f()
    print('done', f.__name__)
