"""Fit the built-in engine's 3D LUT: LibRaw decode (linear sRGB, camera WB) -> NX Studio blank Flexible Color (straight curve).

Usage: python fit_raw.py PAIRS.npz [N=25] [smooth=0.3]
Input coordinates: sRGB-encoded LibRaw values. Output: NX render sRGB. Regularised least squares on trilinear weights,
with a Laplacian smoothness penalty so the table is smooth where photos have no samples. Every 4th photo is held out.
Writes ../raw_lut.bin (float32, N^3 x 3, [r][g][b]) and ../raw_lut.json.
"""
import sys, os, json, numpy as np
import scipy.sparse as sp
from scipy.sparse.linalg import lsqr
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE)
sys.path.insert(0, os.path.expanduser(r"~\.claude\skills\camera-match-test\scripts"))
import np3lib as L

d = np.load(sys.argv[1])
N = int(sys.argv[2]) if len(sys.argv) > 2 else 25
LAM = float(sys.argv[3]) if len(sys.argv) > 3 else 0.3
raw, nx, img = d["raw"], d["nx"], d["img"]
u = np.clip(L._enc(np.clip(raw, 0, 1)), 0, 1)
test = (img % 4) == 3
print(f"{len(u)} pairs, {len(np.unique(img))} photos, {test.sum()} held out")


def weights(u):
    f = u * (N - 1); i0 = np.minimum(f.astype(int), N - 2); t = f - i0
    rows, cols, vals = [], [], []
    n = len(u); r = np.arange(n)
    for dr in (0, 1):
        for dg in (0, 1):
            for db in (0, 1):
                w = (t[:, 0] if dr else 1 - t[:, 0]) * (t[:, 1] if dg else 1 - t[:, 1]) * (t[:, 2] if db else 1 - t[:, 2])
                idx = ((i0[:, 0] + dr) * N + (i0[:, 1] + dg)) * N + (i0[:, 2] + db)
                rows.append(r); cols.append(idx); vals.append(w)
    return sp.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(n, N ** 3))


def laplacian():
    rows, cols, vals, k = [], [], [], 0
    for ax in range(3):
        for a in range(N):
            for b in range(N):
                for c in range(1, N - 1):
                    idx = [None] * 3
                    pos = {0: (c, a, b), 1: (a, c, b), 2: (a, b, c)}[ax]
                    def node(p): return (p[0] * N + p[1]) * N + p[2]
                    lo = list(pos); hi = list(pos); lo[ax] -= 1; hi[ax] += 1
                    rows += [k, k, k]; cols += [node(lo), node(pos), node(hi)]; vals += [1, -2, 1]; k += 1
    return sp.csr_matrix((vals, (rows, cols)), shape=(k, N ** 3))


A = weights(u[~test]); R = laplacian() * np.sqrt(LAM * len(u[~test]) / N ** 3)
M = sp.vstack([A, R]).tocsr()
g = np.linspace(0, 1, N); grid = np.stack(np.meshgrid(g, g, g, indexing="ij"), -1).reshape(-1, 3)
lut = np.zeros((N ** 3, 3))
for c in range(3):
    rhs = np.concatenate([nx[~test, c], np.zeros(R.shape[0])])
    lut[:, c] = lsqr(M, rhs, atol=1e-8, btol=1e-8, iter_lim=3000, x0=grid[:, c])[0]
lut = np.clip(lut, 0, 1)

def apply(u):
    return weights(u) @ lut

for name, m in (("train", ~test), ("held-out", test)):
    p = apply(u[m]); de = L.de00(L.lab(p), L.lab(nx[m]))
    print(f"{name:9s} dE00 mean {de.mean():.2f} median {np.median(de):.2f} p95 {np.percentile(de, 95):.2f}")
p = apply(u[test]); de = L.de00(L.lab(p), L.lab(nx[test]))
per = sorted(((de[img[test] == i].mean(), os.path.basename(str(d["files"][i]))) for i in np.unique(img[test])), reverse=True)
print("worst held-out photos:", ", ".join(f"{n} {v:.2f}" for v, n in per[:5]))
print("best  held-out photos:", ", ".join(f"{n} {v:.2f}" for v, n in per[-3:]))
lut.astype(np.float32).tofile(os.path.join(APP, "raw_lut.bin"))
json.dump({"n": N, "camera": "Nikon Zf", "input": "sRGB-encoded LibRaw decode (camera WB, linear sRGB primaries, no auto bright)",
           "output": "NX Studio blank Flexible Color, straight curve", "order": "[r][g][b]"}, open(os.path.join(APP, "raw_lut.json"), "w"), indent=1)
print("wrote raw_lut.bin")
