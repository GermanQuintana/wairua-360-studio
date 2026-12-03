"""Anima la escena estática: nubes, agua con reflejos y koi, pétalos de cerezo. Envía frames a ffmpeg."""
import sys, subprocess, time
import numpy as np
from PIL import Image, ImageDraw
from scene import CHERRIES, POND_C, POND_A, CAM, SUN

W = 3840; H = 1920
FPS = 30
DUR = float(sys.argv[1]) if len(sys.argv) > 1 else 30.0
MODE = sys.argv[2] if len(sys.argv) > 2 else "video"   # "video" | "frame:<t>"
NF = int(DUR * FPS)

L = np.load("static_3840.npz")
COL = L["col"]; SKYA = L["sky"]; WAT = L["wat"]; WX = L["wx"]; WZ = L["wz"]; WT = L["wt"]; DEP = L["dep"]

# ------------------------------------------------------------------ cielo base (para sustituir por nubes)
HU = H // 2
jj = (np.arange(W, dtype=np.float32) + 0.5) / W * 2 * np.pi - np.pi
ii = np.pi / 2 - (np.arange(HU, dtype=np.float32) + 0.5) / H * np.pi
TH, PH = np.meshgrid(jj, ii)
DY = np.sin(PH)
hz = np.array([0.86, 0.88, 0.90], np.float32); zen = np.array([0.30, 0.50, 0.82], np.float32)
k = np.clip(DY, 0, 1) ** 0.55
SKYCOL = hz * (1 - k[..., None]) + zen * k[..., None]
del TH, PH, k

# ------------------------------------------------------------------ textura de nubes periódica
rng = np.random.default_rng(3)
T = 1024


def periodic_noise(g):
    grid = rng.random((g, g)).astype(np.float32)
    x = np.arange(T, dtype=np.float32) * g / T
    i0 = np.floor(x).astype(int); f = x - i0
    f = f * f * (3 - 2 * f)
    i1 = (i0 + 1) % g
    a = grid[i0][:, i0] * (1 - f)[None, :] + grid[i0][:, i1] * f[None, :]
    b = grid[i1][:, i0] * (1 - f)[None, :] + grid[i1][:, i1] * f[None, :]
    return a * (1 - f)[:, None] + b * f[:, None]


tex = sum(periodic_noise(4 * 2 ** o) * 0.5 ** o for o in range(6))
tex = (tex - tex.min()) / (tex.max() - tex.min())

# coordenadas en plano de nubes, a media resolución
CW, CH = W // 2, HU // 2
cj = (np.arange(CW, dtype=np.float32) + 0.5) / CW * 2 * np.pi - np.pi
ci = np.pi / 2 - (np.arange(CH, dtype=np.float32) + 0.5) / CH * (np.pi / 2)
CTH, CPH = np.meshgrid(cj, ci)
cdy = np.maximum(np.sin(CPH), 0.03)
CU = np.cos(CPH) * np.sin(CTH) / cdy
CV = np.cos(CPH) * np.cos(CTH) / cdy
CFADE = np.clip((np.sin(CPH) - 0.03) / 0.22, 0, 1) ** 1.5
CSUN = np.clip(np.cos(CPH) * np.sin(CTH) * SUN[0] + np.sin(CPH) * SUN[1] + np.cos(CPH) * np.cos(CTH) * SUN[2], 0, 1)
SCALE = 230.0


def sample(tx, u, v):
    u = u % T; v = v % T
    i0 = np.floor(v).astype(np.int32) % T; j0 = np.floor(u).astype(np.int32) % T
    fu = u - np.floor(u); fv = v - np.floor(v)
    i1 = (i0 + 1) % T; j1 = (j0 + 1) % T
    return (tx[i0, j0] * (1 - fu) * (1 - fv) + tx[i0, j1] * fu * (1 - fv)
            + tx[i1, j0] * (1 - fu) * fv + tx[i1, j1] * fu * fv)


def clouds(t):
    off = t * 2.2
    u = CU * SCALE + off; v = CV * SCALE + off * 0.4
    d = sample(tex, u, v)
    d2 = sample(tex, u - SUN[0] * 6, v - SUN[2] * 6)
    a = np.clip((d - 0.52) / 0.2, 0, 1) * CFADE
    shade = np.clip(0.80 + (d2 - d) * 3.0 + 0.25 * CSUN ** 4, 0.55, 1.15)
    A = np.asarray(Image.fromarray(a.astype(np.float32), "F").resize((W, HU), Image.BILINEAR))
    S = np.asarray(Image.fromarray(shade.astype(np.float32), "F").resize((W, HU), Image.BILINEAR))
    return A, S


# ------------------------------------------------------------------ agua
wi, wj = np.nonzero(WAT > 0)
wa = WAT[wi, wj]; wx = WX[wi, wj]; wz = WZ[wi, wj]; wt = WT[wi, wj]
wdy = np.abs(np.cos((wj + 0.5) / W * 0) * np.sin(np.pi / 2 - (wi + 0.5) / H * np.pi))
fres = np.clip(0.02 + 0.98 * (1 - wdy) ** 5, 0, 1) * 1.05 + 0.08
fres = np.clip(fres, 0, 0.92)
pondr = np.sqrt(((wx - POND_C[0]) / POND_A[0]) ** 2 + ((wz - POND_C[1]) / POND_A[1]) ** 2)
under = np.stack([0.05 + 0.10 * pondr, 0.13 + 0.12 * pondr, 0.12 + 0.05 * pondr], -1).astype(np.float32)
# reflexión con proxy cilíndrico (corrige paralaje de objetos cercanos)
_th = (wj + 0.5) / W * 2 * np.pi - np.pi; _ph = np.pi / 2 - (wi + 0.5) / H * np.pi
rdx = np.cos(_ph) * np.sin(_th); rdy = -np.sin(_ph); rdz = np.cos(_ph) * np.cos(_th)
RP = 13.0
a_ = rdx ** 2 + rdz ** 2; b_ = wx * rdx + wz * rdz; c_ = wx ** 2 + wz ** 2 - RP ** 2
s_ = (-b_ + np.sqrt(np.maximum(b_ * b_ - a_ * c_, 0))) / a_
qx = wx + rdx * s_ - CAM[0]; qy = 0 + rdy * s_ - CAM[1]; qz = wz + rdz * s_ - CAM[2]
qth = np.arctan2(qx, qz); qph = np.arctan2(qy, np.hypot(qx, qz))
mrow = ((np.pi / 2 - qph) / np.pi * H).astype(np.float32)
mcol = ((qth + np.pi) / (2 * np.pi) * W).astype(np.float32)

KOI = []
krng = np.random.default_rng(11)
palettes = [((1.0, 0.42, 0.08), (0.98, 0.95, 0.9)), ((0.98, 0.95, 0.9), (0.9, 0.15, 0.05)),
            ((1.0, 0.7, 0.15), (1.0, 0.7, 0.15)), ((0.95, 0.35, 0.05), (0.1, 0.1, 0.1)),
            ((0.98, 0.95, 0.9), (1.0, 0.5, 0.1)), ((1.0, 0.55, 0.1), (0.98, 0.95, 0.9))]
for n in range(6):
    KOI.append(dict(cx=POND_C[0] + krng.uniform(-1.2, 1.2), cz=POND_C[1] + krng.uniform(-0.6, 0.6),
                    rx=krng.uniform(1.2, 2.6), rz=krng.uniform(0.6, 1.3),
                    w=2 * np.pi * krng.choice([1, 2, -1, -2]) / DUR, ph=krng.uniform(0, 2 * np.pi),
                    pal=palettes[n], L=krng.uniform(0.55, 0.75)))


def water(frame, t):
    w = 2 * np.pi / DUR
    ax = (0.004 * np.sin(wx * 7.0 + wz * 3.0 - 6 * w * t) + 0.003 * np.sin(-wx * 4.0 + wz * 9.0 - 9 * w * t)
          + 0.0012 * np.sin(wx * 17 + wz * 13 - 15 * w * t))
    az = (0.004 * np.sin(wz * 8.0 - wx * 2.0 - 7 * w * t) + 0.003 * np.sin(wx * 5.0 + wz * 11 - 11 * w * t)
          + 0.0012 * np.sin(-wx * 15 + wz * 19 - 14 * w * t))
    r = np.clip(mrow + az * H / np.pi, 0, H - 1).astype(np.int32)
    c = ((mcol + ax * W / np.pi) % W).astype(np.int32)
    refl = frame[r, c].copy()
    refl[WAT[r, c] > 0.5] = under[WAT[r, c] > 0.5]
    und = under.copy()
    for k in KOI:
        a = k["w"] * t + k["ph"]
        px = k["cx"] + k["rx"] * np.cos(a); pz = k["cz"] + k["rz"] * np.sin(a)
        hx = -k["rx"] * np.sin(a) * np.sign(k["w"]); hz_ = k["rz"] * np.cos(a) * np.sign(k["w"])
        hn = np.hypot(hx, hz_); hx /= hn; hz_ /= hn
        dx = wx - px; dz = wz - pz
        near = (dx * dx + dz * dz) < (k["L"] ** 2)
        if not near.any():
            continue
        u = dx[near] * hx + dz[near] * hz_
        sway = 0.025 * np.sin(u * 12 + t * 9)
        v = -dx[near] * hz_ + dz[near] * hx + sway * (u < 0)
        half = k["L"] / 2
        width = 0.09 * np.clip(1 - (u / half) ** 2, 0, 1) ** 0.6 * np.where(u > 0, 1.0, 0.8)
        body = np.abs(v) < width
        tail = (u < -half * 0.85) & (u > -half * 1.25) & (np.abs(v) < (-u - half * 0.85) * 0.9)
        m = (body & (np.abs(u) < half)) | tail
        patt = (np.sin(u * 23 + k["ph"] * 3) + np.sin(v * 40 + k["ph"]) > 0.4)
        colk = np.where(patt[:, None], np.array(k["pal"][1]), np.array(k["pal"][0])).astype(np.float32)
        idx = np.nonzero(near)[0][m]
        und[idx] = und[idx] * 0.12 + colk[m] * 0.85
    spark = (np.clip(ax * 70 + az * 70, 0, None) ** 6)[:, None] * 0.5
    col = refl * 0.85 * fres[:, None] + und * (1 - fres[:, None]) + spark
    frame[wi, wj] += col * wa[:, None]


# ------------------------------------------------------------------ pétalos
prng = np.random.default_rng(5)
PET = []
for (cx, cy, cz, cr) in CHERRIES:
    n = 420
    th = prng.uniform(0, 2 * np.pi, n); r = cr * np.sqrt(prng.uniform(0, 1, n))
    PET.append(np.stack([cx + r * np.cos(th), cy + prng.uniform(-0.6, 0.9, n), cz + r * np.sin(th),
                         prng.uniform(0.25, 0.45, n)], -1))
P0 = np.concatenate(PET)
# pétalos en el aire alrededor del espectador
na = 450
amb = np.stack([prng.uniform(-9, 9, na), prng.uniform(0.2, 5.0, na), prng.uniform(-9, 9, na),
                prng.uniform(0.18, 0.32, na)], -1)
P0 = np.concatenate([P0, amb])
NP = len(P0)
POFF = prng.uniform(0, 1, NP)
PPH = prng.uniform(0, 2 * np.pi, NP)
PSPIN = prng.uniform(2, 6, NP)
PTINT = prng.uniform(0.85, 1.05, NP)
WIND = np.array([0.45, 0.0, 0.25])


def petals(img, t):
    h0 = P0[:, 1]
    v = P0[:, 3]
    life = h0 / v                                   # segundos hasta el suelo
    # ciclos enteros en la duración del vídeo para bucle perfecto
    cyc = np.maximum(1, np.round(DUR / life))
    life = DUR / cyc
    age = ((t / life) + POFF) % 1.0 * life
    y = h0 - age * (h0 / life)
    x = P0[:, 0] + WIND[0] * age + 0.25 * np.sin(age * 1.7 + PPH)
    z = P0[:, 2] + WIND[2] * age + 0.25 * np.cos(age * 1.3 + PPH)
    dx = x - CAM[0]; dy = y - CAM[1]; dz = z - CAM[2]
    dist = np.sqrt(dx * dx + dy * dy + dz * dz)
    ok = dist > 0.4
    th = np.arctan2(dx, dz); ph = np.arcsin(np.clip(dy / dist, -1, 1))
    cu = (th + np.pi) / (2 * np.pi) * W; rv = (np.pi / 2 - ph) / np.pi * H
    ci = np.clip(rv.astype(int), 0, H - 1); cj = np.clip(cu.astype(int), 0, W - 1)
    vis = ok & (DEP[ci, cj] > dist - 0.05) & (y > 0.02)
    size = 0.045 / dist / (2 * np.pi / W)
    spin = np.abs(np.cos(t * PSPIN + PPH))
    dr = ImageDraw.Draw(img, "RGBA")
    order = np.argsort(-dist)
    for k in order:
        if not vis[k]:
            continue
        s = min(max(size[k], 1.2), 22)
        sw = s * (0.35 + 0.65 * spin[k]) / max(np.cos(ph[k]), 0.2)
        sh = s * 0.7
        tint = PTINT[k] * (0.8 + 0.25 * spin[k])
        c = (int(min(255, 255 * tint)), int(min(255, 205 * tint)), int(min(255, 218 * tint)), 235)
        dr.ellipse([cu[k] - sw / 2, rv[k] - sh / 2, cu[k] + sw / 2, rv[k] + sh / 2], fill=c)


# ------------------------------------------------------------------ frame
def render(t):
    f = COL.copy()
    A, S = clouds(t)
    up = f[:HU]
    ca = (SKYA[:HU] * A)[..., None]
    ccol = np.clip(S[..., None] * np.array([1.0, 0.99, 0.97], np.float32), 0, 1.2)
    up += ca * (ccol - SKYCOL)
    water(f, t)
    img = Image.fromarray((np.clip(f, 0, 1) ** 0.95 * 255 + 0.5).astype(np.uint8))
    petals(img, t)
    return img


if MODE.startswith("frame"):
    t = float(MODE.split(":")[1])
    t0 = time.time(); im = render(t); print("render", time.time() - t0)
    im.save(f"frame_{t:.1f}.png")
    sys.exit()

cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
       "-r", str(FPS), "-i", "-", "-i", "audio.wav", "-map", "0:v", "-map", "1:a",
       "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
       "-profile:v", "high", "-level", "5.1", "-g", str(FPS), "-c:a", "aac", "-b:a", "192k",
       "-shortest", "-movflags", "+faststart", "Jardin_japones_360_sin_metadatos.mp4"]
p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
t0 = time.time()
for n in range(NF):
    im = render(n / FPS)
    p.stdin.write(im.tobytes())
    if n % 30 == 0:
        print(f"frame {n}/{NF}  {time.time() - t0:.0f}s", flush=True)
p.stdin.close(); p.wait()
print("done", time.time() - t0)
