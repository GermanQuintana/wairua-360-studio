"""Ambiente sonoro: arroyo, brisa, pájaros y shishi-odoshi. Bucle de DUR segundos."""
import sys, wave
import numpy as np

DUR = float(sys.argv[1]) if len(sys.argv) > 1 else 30.0
SR = 48000
N = int(DUR * SR)
rng = np.random.default_rng(1)
t = np.arange(N) / SR


def band(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    g = np.exp(-0.5 * (np.log(np.maximum(f, 1) / np.sqrt(lo * hi)) / (np.log(hi / lo) / 2)) ** 2)
    return np.fft.irfft(X * g, len(x))   # filtro circular -> bucle sin cortes


L = np.zeros(N); R = np.zeros(N)
# arroyo: ruido filtrado con gorgoteo
for ch in (L, R):
    w = band(rng.standard_normal(N), 500, 2500)
    mod = band(rng.standard_normal(N), 2, 12); mod = 0.6 + 0.4 * mod / np.abs(mod).max()
    w = w / np.abs(w).max() * mod
    gl = band(rng.standard_normal(N), 150, 700)
    ch += 0.10 * w + 0.06 * gl / np.abs(gl).max()
# brisa
for ch in (L, R):
    b = band(rng.standard_normal(N), 60, 400)
    m = 0.5 + 0.5 * np.sin(2 * np.pi * t / DUR * 2 + rng.uniform(0, 6))
    ch += 0.05 * b / np.abs(b).max() * m


def add(sig, start, pan):
    i0 = int(start * SR) % N
    idx = (np.arange(len(sig)) + i0) % N
    L[idx] += sig * (1 - pan); R[idx] += sig * pan


# pájaros
for k in range(9):
    st = rng.uniform(0, DUR); pan = rng.uniform(0.1, 0.9)
    f0 = rng.uniform(2600, 4200)
    for c in range(rng.integers(2, 5)):
        d = rng.uniform(0.06, 0.12); tt = np.arange(int(d * SR)) / SR
        f = f0 * (1 + 0.35 * np.sin(np.pi * tt / d)) * rng.uniform(0.9, 1.1)
        ph = 2 * np.pi * np.cumsum(f) / SR
        env = np.sin(np.pi * tt / d) ** 2
        add(0.07 * env * np.sin(ph), st + c * rng.uniform(0.12, 0.2), pan)

# shishi-odoshi (golpe de bambú) con reverberación sencilla
def tok():
    d = 0.6; tt = np.arange(int(d * SR)) / SR
    s = (np.sin(2 * np.pi * 820 * tt) * np.exp(-tt * 28) + 0.6 * np.sin(2 * np.pi * 1330 * tt) * np.exp(-tt * 40)
         + 0.3 * rng.standard_normal(len(tt)) * np.exp(-tt * 120))
    out = s.copy()
    for dl, g in [(0.045, 0.35), (0.09, 0.22), (0.15, 0.12)]:
        k = int(dl * SR); out[k:] += g * s[:-k]
    return 0.35 * out

for st in (DUR * 0.23, DUR * 0.73):
    add(tok(), st, 0.62)

mx = max(np.abs(L).max(), np.abs(R).max())
stereo = np.stack([L, R], -1) / mx * 0.8
with wave.open("audio.wav", "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((stereo * 32767).astype(np.int16).tobytes())
print("audio ok", DUR)
