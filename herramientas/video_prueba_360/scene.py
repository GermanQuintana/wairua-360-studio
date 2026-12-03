"""Escena procedural de jardín japonés para render equirectangular 360."""
import numpy as np

CAM = np.array([0.0, 1.6, 0.0], dtype=np.float32)
SUN = np.array([-0.45, 0.55, -0.70], dtype=np.float32)
SUN /= np.linalg.norm(SUN)
SUN_COL = np.array([1.0, 0.90, 0.76], dtype=np.float32) * 1.05
AMB_COL = np.array([0.50, 0.58, 0.72], dtype=np.float32) * 0.55
BAMBOO_R = 28.0
BAMBOO_H = 9.0

# ---------------------------------------------------------------- noise
_rng = np.random.default_rng(7)
_TAB = _rng.random(1 << 16).astype(np.float32)


def _hash(ix, iy, iz):
    h = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)
    return _TAB[h & 0xFFFF]


def vnoise(x, y, z):
    xi = np.floor(x); yi = np.floor(y); zi = np.floor(z)
    fx = x - xi; fy = y - yi; fz = z - zi
    xi = xi.astype(np.int64); yi = yi.astype(np.int64); zi = zi.astype(np.int64)
    ux = fx * fx * (3 - 2 * fx); uy = fy * fy * (3 - 2 * fy); uz = fz * fz * (3 - 2 * fz)
    out = 0
    for dx in (0, 1):
        wx = ux if dx else 1 - ux
        for dy in (0, 1):
            wy = uy if dy else 1 - uy
            for dz in (0, 1):
                wz = uz if dz else 1 - uz
                out = out + wx * wy * wz * _hash(xi + dx, yi + dy, zi + dz)
    return out


def fbm(x, y, z, oct=4):
    s = 0; a = 0.5; f = 1.0; n = 0
    for _ in range(oct):
        s = s + a * vnoise(x * f, y * f, z * f)
        n += a; a *= 0.5; f *= 2.03
    return s / n


# ---------------------------------------------------------------- primitives
PRIMS = []  # (kind, params, material)


def ell(c, r, mat):
    PRIMS.append(("ell", (np.array(c, np.float32), np.array(r, np.float32)), mat))


def cyl(cx, cz, r, y0, y1, mat):
    PRIMS.append(("cyl", (cx, cz, r, y0, y1), mat))


def box(mn, mx, mat):
    PRIMS.append(("box", (np.array(mn, np.float32), np.array(mx, np.float32)), mat))


rs = np.random.default_rng(42)

# Estanque (en el suelo): centro (0, 7), semiejes 4.5 x 2.8
POND_C = (0.0, 7.0)
POND_A = (4.5, 2.8)

# Piedras del borde del estanque
for k in range(22):
    a = k / 22 * 2 * np.pi + rs.uniform(-0.08, 0.08)
    if -0.35 < a - 1.5 * np.pi < 0.35:  # dejar hueco frente a la cámara
        continue
    rx = (POND_A[0] + 0.25) * np.cos(a); rz = (POND_A[1] + 0.25) * np.sin(a)
    s = rs.uniform(0.25, 0.5)
    ell((POND_C[0] + rx, -0.05, POND_C[1] + rz), (s * 1.3, s * 0.7, s), "rock")

# Grandes rocas
for c, r in [((-3.2, 0.0, 9.6), (0.9, 1.1, 0.8)), ((3.6, -0.1, 8.8), (1.1, 0.8, 0.9)),
             ((-1.2, -0.2, 7.4), (0.5, 0.45, 0.4))]:
    ell(c, r, "rock")

# Jardín seco (karesansui) detrás de la cámara: islas de roca
ZEN_ROCKS = [(-2.4, -6.0, 0.9), (2.2, -7.6, 0.7), (0.0, -10.5, 1.1), (-5.5, -9.0, 0.6)]
for x, z, s in ZEN_ROCKS:
    ell((x, -0.15, z), (s * 1.1, s * 1.0, s * 0.9), "rock")
    ell((x + s * 0.9, -0.1, z + s * 0.3), (s * 0.5, s * 0.45, s * 0.45), "rock")

# Torii
TX, TZ = 0.0, 12.5
cyl(TX - 1.6, TZ, 0.19, 0.0, 4.25, "torii")
cyl(TX + 1.6, TZ, 0.19, 0.0, 4.25, "torii")
box((TX - 2.1, 3.45, TZ - 0.12), (TX + 2.1, 3.72, TZ + 0.12), "torii")
box((TX - 2.5, 4.20, TZ - 0.22), (TX + 2.5, 4.42, TZ + 0.22), "torii")
box((TX - 2.75, 4.42, TZ - 0.27), (TX + 2.75, 4.60, TZ + 0.27), "black")
box((TX - 0.12, 3.72, TZ - 0.1), (TX + 0.12, 4.20, TZ + 0.1), "torii")
cyl(TX - 1.6, TZ, 0.24, 0.0, 0.35, "black")
cyl(TX + 1.6, TZ, 0.24, 0.0, 0.35, "black")

# Linterna de piedra (tōrō)
def lantern(x, z, sc=1.0):
    cyl(x, z, 0.30 * sc, 0.0, 0.18 * sc, "stone")
    cyl(x, z, 0.11 * sc, 0.18 * sc, 0.95 * sc, "stone")
    box((x - 0.3 * sc, 0.95 * sc, z - 0.3 * sc), (x + 0.3 * sc, 1.05 * sc, z + 0.3 * sc), "stone")
    box((x - 0.2 * sc, 1.05 * sc, z - 0.2 * sc), (x + 0.2 * sc, 1.38 * sc, z + 0.2 * sc), "light")
    ell((x, 1.45 * sc, z), (0.48 * sc, 0.14 * sc, 0.48 * sc), "stone")
    ell((x, 1.62 * sc, z), (0.09 * sc, 0.12 * sc, 0.09 * sc), "stone")

lantern(3.4, 3.6)
lantern(-6.5, -3.5, 0.9)
lantern(5.5, -9.0, 1.1)

# Árboles
def cherry(x, z, h=2.3, s=1.0):
    cyl(x, z, 0.22 * s, 0.0, h, "trunk")
    cyl(x + 0.4 * s, z, 0.12 * s, h * 0.7, h + 0.6, "trunk")
    pts = [(0, 0, 0, 1.6), (1.2, 0.3, 0.4, 1.2), (-1.1, 0.1, -0.3, 1.25), (0.3, 0.8, -1.0, 1.1),
           (-0.4, 0.6, 1.0, 1.15), (0.6, 1.1, 0.2, 1.0), (-1.5, -0.4, 0.8, 0.8), (1.6, -0.3, -0.7, 0.85)]
    for dx, dy, dz, r in pts:
        ell((x + dx * s, h + 0.9 * s + dy * s, z + dz * s), (r * s, r * 0.72 * s, r * s), "cherry")
    return (x, h + 0.9 * s, z, 1.8 * s)

def maple(x, z, s=1.0):
    cyl(x, z, 0.18 * s, 0.0, 2.0 * s, "trunk")
    for dx, dy, dz, r in [(0, 0, 0, 1.3), (0.9, 0.3, 0.3, 0.9), (-0.8, 0.2, -0.4, 0.95),
                          (0.2, 0.7, -0.6, 0.8), (-0.3, 0.5, 0.8, 0.85)]:
        ell((x + dx * s, 2.7 * s + dy * s, z + dz * s), (r * s, r * 0.65 * s, r * s), "maple")

def pine(x, z, s=1.0):
    cyl(x, z, 0.2 * s, 0.0, 3.6 * s, "trunk")
    for dx, y, dz, r in [(0.8, 1.6, 0.2, 1.1), (-0.7, 2.3, -0.3, 1.0), (0.3, 3.0, 0.5, 0.9),
                         (-0.2, 3.7, -0.2, 0.75), (1.2, 2.6, -0.6, 0.7)]:
        ell((x + dx * s, y * s, z + dz * s), (r * s, r * 0.35 * s, r * s), "pine")

def bush(x, z, r, mat="bush"):
    ell((x, r * 0.55, z), (r, r * 0.75, r), mat)

CHERRIES = [cherry(-6.0, 9.5, 2.4, 1.1), cherry(6.8, 12.0, 2.2, 1.0), cherry(-4.0, -12.0, 2.5, 1.2),
            cherry(11.0, -1.5, 2.2, 0.95), cherry(-12.0, 2.0, 2.4, 1.1)]
maple(8.5, -6.0, 1.1); maple(-9.5, -7.5, 1.0); maple(2.5, 16.0, 0.9); maple(-11.0, 13.0, 1.0)
pine(-8.0, 5.0, 1.0); pine(9.0, 5.5, 1.1); pine(12.0, -11.0, 1.2); pine(-13.0, -12.0, 1.1)

for x, z, r, m in [(2.0, 4.6, 0.55, "bush"), (-2.6, 4.9, 0.6, "azalea"), (5.2, 6.2, 0.7, "bush"),
                   (-5.4, 6.0, 0.65, "bush"), (4.4, 4.2, 0.45, "azalea"), (-7.0, 11.5, 0.8, "bush"),
                   (7.5, 9.0, 0.7, "azalea"), (9.0, -3.0, 0.6, "bush"), (-8.5, -2.0, 0.7, "azalea"),
                   (-6.0, 0.5, 0.5, "bush"), (6.5, 0.8, 0.55, "bush"), (3.5, -12.0, 0.8, "bush"),
                   (-1.0, -13.5, 0.7, "azalea"), (-10.0, 8.5, 0.9, "bush"), (11.5, 8.5, 0.9, "bush"),
                   (7.0, -12.5, 0.75, "azalea"), (-7.5, -12.5, 0.8, "bush"), (13.0, 3.0, 1.0, "bush")]:
    bush(x, z, r, m)

# Pagoda lejana (dentro del anillo de bambú)
def pagoda(x, z):
    for k in range(5):
        y = k * 2.0
        w = 1.5 - k * 0.18
        box((x - w, y, z - w), (x + w, y + 1.4, z + w), "wall")
        ell((x, y + 1.6, z), (w + 1.2, 0.32, w + 1.2), "roof")
    cyl(x, z, 0.08, 10.0, 13.5, "black")

pagoda(13.0, 21.0)

# Cascada / no: puente de madera rojo sobre el estanque (lado derecho)
box((2.6, 0.35, 6.6), (4.9, 0.45, 7.4), "torii")
for xx in (2.7, 3.75, 4.8):
    for zz in (6.65, 7.35):
        cyl(xx, zz, 0.05, 0.0, 0.8, "torii")
box((2.6, 0.78, 6.6), (4.9, 0.84, 6.68), "torii")
box((2.6, 0.78, 7.32), (4.9, 0.84, 7.4), "torii")

MATS = {
    "rock": (0.42, 0.41, 0.39), "bush": (0.17, 0.36, 0.13), "azalea": (0.85, 0.30, 0.52),
    "cherry": (0.98, 0.74, 0.82), "maple": (0.78, 0.15, 0.08), "pine": (0.10, 0.25, 0.11),
    "trunk": (0.24, 0.17, 0.12), "torii": (0.86, 0.20, 0.10), "black": (0.06, 0.05, 0.05),
    "stone": (0.58, 0.57, 0.53), "light": (1.0, 0.85, 0.55), "wall": (0.80, 0.70, 0.55),
    "roof": (0.18, 0.18, 0.20),
}
MAT_IDS = {k: i + 10 for i, k in enumerate(MATS)}
