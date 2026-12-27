"""Collect aligned pixel pairs: LibRaw decode (rawpy) vs NX Studio's blank Flexible Color render with a straight curve.

Usage: python raw_pairs.py OUT.npz NEF_or_folder [...]
For each NEF: NX render (needs NX Studio, dev machine only) and rawpy decode, both at ~700 px; align with ECC
(NX corrects lens distortion and may rotate), then sample blurred pixels away from edges.
"""
import sys, os, glob, numpy as np, cv2, rawpy
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE)
sys.path.insert(0, APP); sys.path.insert(0, os.path.expanduser(r"~\.claude\skills\camera-match-test\scripts"))
import np3lib as L, np3format as F

W = 700
BASE = F.build(open(os.path.join(APP, "template.NP3"), "rb").read(), F.BLANK)
wd = os.path.join(HERE, "work", "raw"); os.makedirs(wd, exist_ok=True)


def decode(nef, width=W):
    """LibRaw decode: camera WB, linear sRGB primaries, no auto brightness. Returns float32 linear RGB."""
    with rawpy.imread(nef) as r:
        img = r.postprocess(use_camera_wb=True, half_size=True, no_auto_bright=True, gamma=(1, 1), output_bps=16,
                            output_color=rawpy.ColorSpace.sRGB, user_flip=0)
    img = img.astype(np.float32) / 65535
    h = round(img.shape[0] * width / img.shape[1])
    return cv2.resize(img, (width, h), interpolation=cv2.INTER_AREA)


def align(src, dst):
    """Warp src onto dst (homography by ECC on gradient images). Tries 0/90/270 rotations. Returns warped, score."""
    def prep(x):
        g = cv2.cvtColor(np.clip(x, 0, 1).astype(np.float32), cv2.COLOR_RGB2GRAY) ** (1 / 2.2)
        g = cv2.GaussianBlur(g, (0, 0), 1.2)
        gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)
        return cv2.magnitude(gx, gy)
    best = None
    for k in (0, 1, 3):
        s = np.ascontiguousarray(np.rot90(src, k))
        s = cv2.resize(s, (dst.shape[1], dst.shape[0]), interpolation=cv2.INTER_AREA)
        a, b = prep(s), prep(dst)
        M = np.eye(3, dtype=np.float32)
        try:
            cc, M = cv2.findTransformECC(b, a, M, cv2.MOTION_HOMOGRAPHY, (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-6), None, 5)
        except cv2.error:
            continue
        if best is None or cc > best[1]:
            warped = cv2.warpPerspective(s, M, (dst.shape[1], dst.shape[0]), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderValue=(-1, -1, -1))
            best = (warped, cc)
    return best if best else (None, 0)


def pairs(nef, n=4000, rng=np.random.default_rng(1)):
    key = os.path.join(wd, os.path.basename(nef) + ".blank.npy")
    if not os.path.exists(key):
        np.save(key, L.render(nef, BASE, W, wd).astype(np.float32))
    nx = np.clip(np.load(key), 0, 1)
    raw = decode(nef)
    warped, cc = align(raw, nx)
    if warped is None or cc < 0.6:
        return None, cc
    bl = lambda x: cv2.GaussianBlur(x, (0, 0), 1.5)
    a, b = bl(warped), bl(nx)
    g = cv2.Sobel(cv2.cvtColor(b, cv2.COLOR_RGB2GRAY), cv2.CV_32F, 1, 1) ** 2
    ok = (warped.min(-1) >= 0) & (g < np.percentile(g, 70)) & (b.max(-1) < .985)
    m = 12; ok[:m] = ok[-m:] = False; ok[:, :m] = ok[:, -m:] = False
    ys, xs = np.nonzero(ok)
    if len(ys) < 500:
        return None, cc
    pick = rng.choice(len(ys), min(n, len(ys)), replace=False)
    return (a[ys[pick], xs[pick]], b[ys[pick], xs[pick]]), cc


if __name__ == "__main__":
    out, srcs = sys.argv[1], sys.argv[2:]
    nefs = []
    for s in srcs:
        nefs += sorted(glob.glob(os.path.join(s, "*.NEF"))) if os.path.isdir(s) else [s]
    X, Y, ids = [], [], []
    for i, f in enumerate(nefs):
        try:
            r, cc = pairs(f)
        except Exception as e:
            print(os.path.basename(f), "error", e, flush=True); continue
        if r is None:
            print(os.path.basename(f), "skipped (alignment %.2f)" % cc, flush=True); continue
        X.append(r[0]); Y.append(r[1]); ids.append(np.full(len(r[0]), i))
        print(os.path.basename(f), "ok, alignment %.3f" % cc, flush=True)
    np.savez(out, raw=np.concatenate(X), nx=np.concatenate(Y), img=np.concatenate(ids), files=np.array(nefs))
    print("saved", out, sum(len(x) for x in X), "pairs from", len(X), "images")
