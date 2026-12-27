"""Fit emu.py's parameters to chart renders, in stages. Writes ../emu_params.json.

Usage: python fit_emu.py EMU_DATA.npz GR_DATA.npz
  EMU_DATA: emu_data.py renders (single controls + mixed random looks); GR_DATA: gr_data.py renders (grading only).
"""
import sys, os, json, time, numpy as np
from scipy.optimize import least_squares
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE)
sys.path.insert(0, APP); sys.path.insert(0, os.path.expanduser(r"~\.claude\skills\camera-match-test\scripts"))
import emu, np3lib as L


def load(path, prefix):
    d = np.load(path); rgb = d["rgb"].reshape(len(d["names"]), -1, 3)
    return rgb, [prefix + str(n) for n in d["names"]], [json.loads(s) for s in d["states"]]


r1, n1, s1 = load(sys.argv[1], ""); r2, n2, s2 = load(sys.argv[2], "G:")
ok = np.isfinite(r1).all((0, 2)) & np.isfinite(r2).all((0, 2)) & (r1[0].max(-1) < .97) & (r1[0].min(-1) > .02)
assert np.abs(r1[0] - r2[0])[ok].max() < .02, "the two data sets must share the same chart render"
cols = np.random.default_rng(0).choice(np.nonzero(ok)[0], min(450, ok.sum()), replace=False)
base = r1[0][cols]
rgb = np.concatenate([r1[1:], r2[1:]]); names = n1[1:] + n2[1:]; states = s1[1:] + s2[1:]
S = [emu.settings(s) for s in states]
target = [L.lab(np.clip(r[cols], 0, 1)) for r in rgb]
is_test = lambda n: (n.startswith("random") and int(n[6:]) % 5 == 4) or (n.startswith("G:grrand") and int(n[8:]) % 5 == 4)
test = [i for i, n in enumerate(names) if is_test(n)]
train = [i for i in range(len(names)) if i not in test]
pick = lambda *pre: [i for i in train if names[i].startswith(pre)]
print(f"{len(names)} renders: {len(train)} train, {len(test)} test, {len(cols)} patches", flush=True)


def de(x, ids):
    p = emu.unpack(x)
    return np.concatenate([L.de00(L.lab(emu.emulate(base, S[i], p)), target[i]) for i in ids])


def smooth_pen(x, w):
    """Second differences of the grading tables along lightness and balance, so they stay smooth."""
    p = emu.unpack(x); out = []
    for nm, shape in (("g_tw", (3, 5, 9)), ("g_bw", (3, 5, 9)), ("g_rb", (3, 4, 9))):
        T = p[nm].reshape(shape)
        out += [np.diff(T, 2, axis=2).ravel(), 0.5 * np.diff(T, 1, axis=1).ravel()]
    return w * np.concatenate(out)


def stage(x, groups, ids, tag, nfev=400, pen=0.0):
    free = emu.index(groups); xx = x.copy()
    def f(v):
        xx[free] = v; p = emu.unpack(xx)
        r = np.concatenate([(L.lab(emu.emulate(base, S[i], p)) - target[i]).ravel() for i in ids])
        return np.concatenate([r, smooth_pen(xx, pen)]) if pen else r
    t0 = time.time(); before = de(x, ids).mean()
    r = least_squares(f, x[free], method="trf", x_scale="jac", max_nfev=nfev)
    xx[free] = r.x
    print(f"{tag}: {len(ids)} renders, dE00 {before:.2f} -> {de(xx, ids).mean():.2f} ({time.time() - t0:.0f}s)", flush=True)
    return xx


x = emu.x0()
if os.environ.get("EMU_ONLY") == "blender":  # refit just the Color Blender, keep everything else as fitted
    x = np.array(json.load(open(os.path.join(APP, "emu_params.json")))["x"], float)
    x = stage(x, ["b_ctr", "b_khp", "b_khn", "b_kcp", "b_kcn", "b_klp", "b_kln", "b_c0", "b_c1"], pick("bl_", "all_chroma", "sat=-100"), "1 blender")
    p = emu.unpack(x)
    for nm, ids in (("blender renders", [i for i in range(len(names)) if names[i].startswith(("bl_", "all_chroma"))]), ("test (all held out)", test)):
        e = de(x, ids); print(f"{nm}: dE00 mean {e.mean():.2f}")
    json.dump({"x": x.tolist(), "spec": [[n, k] for n, k, _ in emu.SPEC]}, open(os.path.join(APP, "emu_params.json"), "w"))
    print("wrote emu_params.json"); sys.exit(0)
x = stage(x, ["b_ctr", "b_khp", "b_khn", "b_kcp", "b_kcn", "b_klp", "b_kln", "b_c0", "b_c1"], pick("bl_", "all_chroma"), "1 blender")
x = stage(x, ["s_pos", "s_pos2", "s_neg"], pick("sat="), "2 saturation")
gr = pick("gr_", "blend=", "balance=", "G:")
x = stage(x, ["g_ang", "g_mag", "g_dl", "g_cp", "g_ca", "g_cw", "g_cd"], pick("gr_shadow@", "gr_mid@", "gr_high@"), "3a grading hue response")
x = stage(x, ["g_tw", "g_bw", "g_rb", "g_bneg"], gr, "3b grading zone tables", nfev=25, pen=30.0)
x = stage(x, ["g_ang", "g_mag", "g_dl", "g_cp", "g_ca", "g_cw", "g_cd", "g_bneg"], gr, "3c grading hue response again")
x = stage(x, ["curve_pc"], [i for i in train if states[i].get("curve", [[0, 0], [255, 255]]) != [[0, 0], [255, 255]]], "4 curve")
for nm, ids in (("train", train), ("test (all held out)", test),
                ("test: grading-only looks", [i for i in test if names[i].startswith("G:")]),
                ("test: mixed looks", [i for i in test if names[i].startswith("random")])):
    e = de(x, ids); print(f"FINAL {nm}: dE00 mean {e.mean():.2f} median {np.median(e):.2f} p95 {np.percentile(e, 95):.2f}")
p = emu.unpack(x)
worst = sorted(((L.de00(L.lab(emu.emulate(base, S[i], p)), target[i]).mean(), names[i]) for i in range(len(names))), reverse=True)[:8]
print("worst:", ", ".join(f"{n} {v:.1f}" for v, n in worst))
for grp in ("bl_", "sat=", "gr_", "blend=", "balance=", "G:gr_", "G:grrand", "random"):
    ids = [i for i in range(len(names)) if names[i].startswith(grp)]
    print(f"  {grp:9s} mean dE00 {de(x, ids).mean():.2f}")
json.dump({"x": x.tolist(), "spec": [[n, k] for n, k, _ in emu.SPEC]}, open(os.path.join(APP, "emu_params.json"), "w"))
print("wrote emu_params.json")
