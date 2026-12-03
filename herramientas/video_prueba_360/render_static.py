"""Render estático equirectangular con supermuestreo 2x2. Guarda capas para animar."""
import sys, time
import numpy as np
from scene import *

W = int(sys.argv[1]) if len(sys.argv) > 1 else 3840
H = W // 2
CHUNK = 96
INF = np.float32(1e9)
EPS = 2e-3


def dirs(rows, ox, oy):
    j = (np.arange(W, dtype=np.float32) + ox) / W
    i = (rows.astype(np.float32) + oy) / H
    th = j * 2 * np.pi - np.pi
    ph = np.pi / 2 - i * np.pi
    TH, PH = np.meshgrid(th, ph)
    cp = np.cos(PH)
    return np.stack([cp * np.sin(TH), np.sin(PH), cp * np.cos(TH)], -1).reshape(-1, 3)


# ------------------------------------------------------------- intersections
def hit_prim(kind, p, O, D):
    """Devuelve t (INF si no hay impacto). O: (3,) o (N,3); D: (N,3) o (3,)."""
    if kind == "ell":
        c, r = p
        o = (O - c) / r; d = D / r
        a = (d * d).sum(-1); b = (o * d).sum(-1); cc = (o * o).sum(-1) - 1
        disc = b * b - a * cc
        ok = disc > 0
        sq = np.sqrt(np.where(ok, disc, 0))
        t1 = (-b - sq) / a; t2 = (-b + sq) / a
        t = np.where(t1 > EPS, t1, t2)
        return np.where(ok & (t > EPS), t, INF)
    if kind == "cyl":
        cx, cz, r, y0, y1 = p
        Ox, Oy, Oz = (O[..., 0], O[..., 1], O[..., 2])
        dx, dy, dz = D[..., 0], D[..., 1], D[..., 2]
        ox = Ox - cx; oz = Oz - cz
        a = dx * dx + dz * dz + 1e-12; b = ox * dx + oz * dz; c = ox * ox + oz * oz - r * r
        disc = b * b - a * c
        ok = disc > 0
        sq = np.sqrt(np.where(ok, disc, 0))
        t = (-b - sq) / a
        y = Oy + t * dy
        tside = np.where(ok & (t > EPS) & (y >= y0) & (y <= y1), t, INF)
        tc = (y1 - Oy) / np.where(np.abs(dy) < 1e-9, 1e-9, dy)
        hx = ox + tc * dx; hz = oz + tc * dz
        tcap = np.where((tc > EPS) & (hx * hx + hz * hz <= r * r), tc, INF)
        return np.minimum(tside, tcap)
    if kind == "box":
        mn, mx = p
        Dd = np.where(np.abs(D) < 1e-9, 1e-9, D)
        t1 = (mn - O) / Dd; t2 = (mx - O) / Dd
        tn = np.minimum(t1, t2).max(-1); tf = np.maximum(t1, t2).min(-1)
        t = np.where(tn > EPS, tn, tf)
        return np.where((tn <= tf) & (tf > EPS), t, INF)


def normal_prim(kind, p, P, D):
    if kind == "ell":
        c, r = p
        n = (P - c) / (r * r)
    elif kind == "cyl":
        cx, cz, r, y0, y1 = p
        n = np.stack([P[:, 0] - cx, np.zeros(len(P), np.float32), P[:, 2] - cz], -1)
        cap = P[:, 1] > y1 - 1e-3
        n[cap] = (0, 1, 0)
    else:
        mn, mx = p
        c = (mn + mx) / 2; h = (mx - mn) / 2
        q = (P - c) / h
        ax = np.abs(q).argmax(-1)
        n = np.zeros_like(P)
        n[np.arange(len(P)), ax] = np.sign(q[np.arange(len(P)), ax])
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


# ------------------------------------------------------------- sky
def sky(D):
    y = D[:, 1]
    hz = np.array([0.86, 0.88, 0.90], np.float32)
    zen = np.array([0.30, 0.50, 0.82], np.float32)
    k = np.clip(y, 0, 1) ** 0.55
    col = hz * (1 - k[:, None]) + zen * k[:, None]
    sd = (D @ SUN).clip(-1, 1)
    col += np.array([1.0, 0.85, 0.6]) * (0.35 * np.clip(sd, 0, 1) ** 12 + 0.25 * np.clip(sd, 0, 1) ** 200)[:, None]
    col = np.where((sd > 0.99965)[:, None], np.array([1.6, 1.5, 1.3]), col)
    below = y < 0
    col[below] = hz * 0.95
    return col.astype(np.float32)


def mountains(D):
    """Silueta de montañas lejanas: devuelve máscara (cobertura) y color."""
    th = np.arctan2(D[:, 0], D[:, 2])
    el = np.arcsin(np.clip(D[:, 1], -1, 1))
    c, s = np.cos(th), np.sin(th)
    m1 = 0.25 + 0.32 * fbm(c * 2.2 + 5, s * 2.2, 0.3, 5) ** 1.5
    m2 = 0.22 + 0.18 * fbm(c * 3.5 + 11, s * 3.5, 2.7, 5) ** 1.5
    far = el < m1
    near = el < m2
    col = np.zeros((len(D), 3), np.float32)
    col[far] = (0.62, 0.68, 0.78)
    col[near] = (0.48, 0.56, 0.62)
    snow = far & ~near & (el > 0.40 + 0.03 * fbm(c * 40, s * 40, 1.0, 3))
    col[snow] = (0.92, 0.94, 0.97)
    return (far | near), col


# ------------------------------------------------------------- ground texture
def ground_color(P, t, D):
    x, z = P[:, 0], P[:, 2]
    n = len(P)
    col = np.zeros((n, 3), np.float32)
    foot = t * (2 * np.pi / W) / np.maximum(np.abs(D[:, 1]), 0.02)  # tamaño de pixel en suelo
    r = np.sqrt(x * x + z * z)
    pond = ((x - POND_C[0]) / POND_A[0]) ** 2 + ((z - POND_C[1]) / POND_A[1]) ** 2
    nz = fbm(x * 0.35, 0.0, z * 0.35, 4)
    gravel_zone = (r + nz * 4.0 < 12.0) & (pond > 1.45)
    # --- grava rastrillada
    period = 0.11
    lines = np.sin(2 * np.pi * z / period)
    best = np.full(n, 1e9, np.float32)
    for rx, rz, s in ZEN_ROCKS + [(-3.2, 9.6, 0.9), (3.6, 8.8, 1.0)]:
        d = np.sqrt((x - rx) ** 2 + (z - rz) ** 2)
        best = np.minimum(best, d - s)
    ring = best < 1.6
    dd = best + 5.0
    lines = np.where(ring, np.sin(2 * np.pi * dd / period), lines)
    # alrededor del estanque: líneas concéntricas a la orilla
    pr = np.sqrt(pond)
    pond_ring = (pond > 1.45) & (pr < 1.9) & ~ring
    lines = np.where(pond_ring, np.sin(2 * np.pi * pr * 3.6 / period), lines)
    fade = np.clip(1 - foot / (period * 0.45), 0, 1)
    g = 0.72 + 0.07 * lines * fade + 0.05 * (vnoise(x * 40, 1.0, z * 40) - 0.5)
    gcol = np.stack([g * 0.96, g * 0.94, g * 0.89], -1)
    # --- musgo
    mn = fbm(x * 1.5, 3.0, z * 1.5, 4)
    mcol = np.stack([0.16 + 0.12 * mn, 0.30 + 0.16 * mn, 0.10 + 0.06 * mn], -1)
    col = np.where(gravel_zone[:, None], gcol, mcol)
    # --- borde de musgo en el estanque
    band = (pond <= 1.45) & (pond > 1.0)
    col[band] = mcol[band]
    # --- piedras pasaderas (camino desde la cámara)
    stones = [(0.0, 0.0, 0.75), (0.4, 1.4, 0.45), (-0.2, 2.5, 0.45), (0.3, 3.5, 0.42),
              (-0.9, -1.2, 0.42), (-1.5, -2.3, 0.4), (1.1, -1.0, 0.4), (2.0, -1.6, 0.38),
              (1.4, 1.0, 0.36), (2.4, 1.7, 0.4)]
    for sx, sz, sr in stones:
        dd2 = (x - sx) ** 2 + ((z - sz) * 1.15) ** 2
        m = dd2 < (sr * (0.92 + 0.12 * nz)) ** 2
        sv = 0.55 + 0.12 * vnoise(x * 6, 7.0, z * 6)
        col[m] = np.stack([sv[m] * 0.98, sv[m] * 0.96, sv[m] * 0.92], -1)
    water = pond <= 1.0
    return col, water


def backdrop_color(P):
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    a = np.arctan2(x, z)
    u = a * BAMBOO_R / 0.38
    idx = np.floor(u)
    jit = vnoise(idx * 0.7, 0.0, 0.0)
    s = u - idx
    stalk = np.abs(s - 0.5) < (0.16 + 0.08 * jit)
    node = np.abs(((y / 0.5 + jit * 3) % 1.0) - 0.5) > 0.46
    shade = 0.75 + 0.35 * jit
    sc = np.stack([0.58 * shade, 0.70 * shade, 0.30 * shade], -1)
    sc[node] *= 0.55
    fn = fbm(a * 60, y * 2.2, 1.0, 4)
    bg = np.stack([0.10 + 0.14 * fn, 0.20 + 0.20 * fn, 0.08 + 0.08 * fn], -1)
    col = np.where(stalk[:, None], sc, bg)
    leaf = (y > 4.5 + 2.5 * fbm(a * 12, 3.0, 0.0, 3)) & (fbm(a * 90, y * 3, 5.0, 3) > 0.42)
    lc = 0.5 + 0.6 * fbm(a * 200, y * 6, 9.0, 2)
    col[leaf] = np.stack([0.22 * lc, 0.38 * lc, 0.13 * lc], -1)[leaf]
    return col


# ------------------------------------------------------------- shading
def shadow(P, N):
    O = P + N * 0.01
    lit = np.ones(len(P), bool)
    for kind, p, mat in PRIMS:
        idx = np.nonzero(lit)[0]
        if len(idx) == 0:
            break
        t = hit_prim(kind, p, O[idx], SUN)
        lit[idx[t < INF]] = False
    return lit.astype(np.float32)


def leaf_tex(P, mat):
    n1 = fbm(P[:, 0] * 5.0, P[:, 1] * 5.0, P[:, 2] * 5.0, 3)
    n2 = vnoise(P[:, 0] * 22, P[:, 1] * 22, P[:, 2] * 22)
    return n1, n2


def trace(D):
    n = len(D)
    t_best = np.full(n, INF, np.float32)
    pid = np.full(n, -1, np.int32)
    for k, (kind, p, mat) in enumerate(PRIMS):
        t = hit_prim(kind, p, CAM, D)
        m = t < t_best
        t_best[m] = t[m]; pid[m] = k
    # suelo
    tg = np.where(D[:, 1] < -1e-6, -CAM[1] / np.minimum(D[:, 1], -1e-6), INF)
    # fondo de bambú
    a = D[:, 0] ** 2 + D[:, 2] ** 2 + 1e-12
    c = -BAMBOO_R ** 2
    tb = np.sqrt(-a * c) / a
    yb = CAM[1] + tb * D[:, 1]
    ang = np.arctan2(D[:, 0], D[:, 2])
    top = 7.0 + 3.0 * fbm(np.cos(ang) * 9 + 3, np.sin(ang) * 9, 0.5, 4) + 0.8 * vnoise(ang * 160, 0.0, 2.0)
    tb = np.where((yb >= 0) & (yb <= top), tb, INF)
    mg = (tg < t_best) & (tg <= tb)
    t_best[mg] = tg[mg]; pid[mg] = -2
    mb = (tb < t_best)
    t_best[mb] = tb[mb]; pid[mb] = -3
    return t_best, pid


LEAF_IDS = np.array([k for k, pr in enumerate(PRIMS) if pr[2] in ('cherry','maple','pine','bush','azalea')])


def shade(D):
    n = len(D)
    t, pid = trace(D)
    col = np.zeros((n, 3), np.float32)
    skym = pid == -1
    water = np.zeros(n, bool)
    P = CAM + D * np.where(skym, 0, t)[:, None]
    N = np.zeros((n, 3), np.float32)
    alb = np.zeros((n, 3), np.float32)
    emis = np.zeros((n, 3), np.float32)
    rough = np.zeros(n, np.float32)
    # suelo
    g = pid == -2
    if g.any():
        gc, wt = ground_color(P[g], t[g], D[g])
        alb[g] = gc; N[g] = (0, 1, 0)
        gi = np.nonzero(g)[0]
        water[gi[wt]] = True
    b = pid == -3
    if b.any():
        alb[b] = backdrop_color(P[b])
        N[b] = -P[b] * np.array([1, 0, 1]) / BAMBOO_R
    for k, (kind, p, mat) in enumerate(PRIMS):
        m = pid == k
        if not m.any():
            continue
        Pm = P[m]
        N[m] = normal_prim(kind, p, Pm, D[m])
        base = np.array(MATS[mat], np.float32)
        if mat in ("cherry", "maple", "pine", "bush", "azalea"):
            n1, n2 = leaf_tex(Pm, mat)
            v = (0.55 + 0.7 * n1 * (0.6 + 0.6 * n2))[:, None]
            c = base * v
            if mat == "cherry":
                c = c + (n2[:, None] > 0.78) * np.array([0.25, 0.22, 0.2])
            if mat == "maple":
                c = c + (n1[:, None] > 0.6) * np.array([0.15, 0.12, 0.0])
            # perturbar normal para dar volumen de follaje
            N[m] = N[m] + 0.6 * (np.stack([n2, vnoise(Pm[:, 0] * 22 + 9, Pm[:, 1] * 22, Pm[:, 2] * 22),
                                            vnoise(Pm[:, 0] * 22, Pm[:, 1] * 22 + 5, Pm[:, 2] * 22)], -1) - 0.5)
            N[m] /= np.linalg.norm(N[m], axis=-1, keepdims=True)
            alb[m] = c
        elif mat in ("rock", "stone"):
            v = 0.7 + 0.5 * fbm(Pm[:, 0] * 4, Pm[:, 1] * 4, Pm[:, 2] * 4, 4)
            moss = fbm(Pm[:, 0] * 2 + 3, Pm[:, 1] * 2, Pm[:, 2] * 2, 3) > 0.58
            c = base * v[:, None]
            c[moss & (N[m][:, 1] > 0.3)] = (0.22, 0.34, 0.12)
            alb[m] = c
        elif mat == "light":
            alb[m] = base * 0.4; emis[m] = (0.9, 0.6, 0.25)
        elif mat == "trunk":
            v = 0.7 + 0.5 * vnoise(Pm[:, 0] * 8, Pm[:, 1] * 30, Pm[:, 2] * 8)
            alb[m] = base * v[:, None]
        else:
            v = 0.92 + 0.12 * vnoise(Pm[:, 0] * 10, Pm[:, 1] * 10, Pm[:, 2] * 10)
            alb[m] = base * v[:, None]
    solid = ~skym
    if solid.any():
        si = np.nonzero(solid & ~water)[0]
        Ns = N[si]
        ndl = np.clip(Ns @ SUN, 0, 1)
        sh = np.zeros(len(si), np.float32)
        lm = ndl > 0
        sh[lm] = shadow(P[si][lm], Ns[lm])
        hemi = 0.6 + 0.4 * Ns[:, 1]
        light = SUN_COL * (ndl * sh)[:, None] + AMB_COL * hemi[:, None] * 1.1
        leafy = np.isin(pid[si], LEAF_IDS)
        trans = np.where(leafy, 0.45 * np.clip(-(Ns @ SUN), 0, 1) + 0.15, 0)
        light = light + SUN_COL * trans[:, None]
        c = alb[si] * light + emis[si]
        # niebla atmosférica
        f = 1 - np.exp(-t[si] / 140.0)
        c = c * (1 - f[:, None]) + np.array([0.80, 0.84, 0.90]) * f[:, None]
        col[si] = c
    # cielo + montañas
    mnt = np.zeros(n, bool)
    if skym.any():
        Ds = D[skym]
        sc = sky(Ds)
        mm, mc = mountains(Ds)
        sc[mm] = mc[mm]
        col[skym] = sc
        mnt[np.nonzero(skym)[0][mm]] = True
    openSky = skym & ~mnt
    # sombra del agua: guardamos coordenadas del impacto
    wx = np.where(water, P[:, 0], 0); wz = np.where(water, P[:, 2], 0)
    wfoot = np.where(water, t, 0)
    col[water] = 0
    depth = np.where(skym, 1e4, t)
    return col, openSky.astype(np.float32), water.astype(np.float32), wx, wz, wfoot, depth


def main():
    out_col = np.zeros((H, W, 3), np.float32)
    out_sky = np.zeros((H, W), np.float32)
    out_wat = np.zeros((H, W), np.float32)
    out_wx = np.zeros((H, W), np.float32)
    out_wz = np.zeros((H, W), np.float32)
    out_wt = np.zeros((H, W), np.float32)
    out_dep = np.full((H, W), 1e4, np.float32)
    offs = [(0.25, 0.25), (0.75, 0.25), (0.25, 0.75), (0.75, 0.75)]
    t0 = time.time()
    for r0 in range(0, H, CHUNK):
        rows = np.arange(r0, min(H, r0 + CHUNK))
        sl = slice(r0, r0 + len(rows))
        for ox, oy in offs:
            D = dirs(rows, ox, oy).astype(np.float32)
            col, sk, wa, wx, wz, wt, dep = shade(D)
            shp = (len(rows), W)
            out_col[sl] += col.reshape(shp + (3,)) / 4
            out_sky[sl] += sk.reshape(shp) / 4
            out_wat[sl] += wa.reshape(shp) / 4
            out_wx[sl] += wx.reshape(shp); out_wz[sl] += wz.reshape(shp); out_wt[sl] += wt.reshape(shp)
            out_dep[sl] = np.minimum(out_dep[sl], dep.reshape(shp))
        print(f"rows {r0}/{H}  {time.time() - t0:.0f}s", flush=True)
    cnt = np.maximum(out_wat * 4, 1)
    np.savez(f"static_{W}.npz", col=out_col, sky=out_sky, wat=out_wat,
             wx=out_wx / cnt, wz=out_wz / cnt, wt=out_wt / cnt, dep=out_dep)
    from PIL import Image
    img = np.clip(out_col, 0, 1) ** (1 / 1.0)
    Image.fromarray((img * 255).astype(np.uint8)).save(f"static_{W}.png")


if __name__ == "__main__":
    main()
