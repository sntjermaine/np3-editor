"""End to end: built-in engine (LibRaw + raw_lut + emu.py + emu_nn) vs NX Studio's exact render, per profile.

Usage: python eval_builtin.py PROFILE.NP3[,PROFILE2...] NEF [NEF ...]
Prints, per photo: base (LibRaw+raw_lut vs NX blank render), then per profile: fully built-in vs NX exact,
and the look model alone on NX's own blank render (to separate raw-decode error from look-model error).
"""
import sys, os, json, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE)
sys.path.insert(0, HERE); sys.path.insert(0, APP)
import raw_pairs as R, np3lib as L, np3format as F, emu, fit_nn as N

P = emu.load_params()
NN = json.load(open(os.path.join(APP, "emu_nn.json")))
NW = [np.array(w, np.float32) for w in NN["W"]]; NB = [np.array(b, np.float32) for b in NN["b"]]
tplb = open(os.path.join(APP, "template.NP3"), "rb").read(); tpl, _ = F.parse(tplb)
NR = json.load(open(os.path.join(APP, "raw_lut.json")))["n"]
rlut = np.fromfile(os.path.join(APP, "raw_lut.bin"), np.float32).reshape(NR, NR, NR, 3)
GN = 17


def tri(lut, u):
    n = lut.shape[0]; s = u.shape; u = np.clip(u, 0, 1).reshape(-1, 3); f = u * (n - 1); i = np.minimum(f.astype(int), n - 2); t = f - i; p = 0
    for dr in (0, 1):
        for dg in (0, 1):
            for db in (0, 1):
                w = (t[:, 0] if dr else 1 - t[:, 0]) * (t[:, 1] if dg else 1 - t[:, 1]) * (t[:, 2] if db else 1 - t[:, 2])
                p = p + w[:, None] * lut[i[:, 0] + dr, i[:, 1] + dg, i[:, 2] + db]
    return p.reshape(s)


def look_lut(st, net=True):
    """The whole look as a 17^3 sRGB LUT: physics model + correction net, evaluated on the grid (as the editor will)."""
    g = np.linspace(0, 1, GN); grid = np.stack(np.meshgrid(g, g, g, indexing="ij"), -1).reshape(-1, 3)
    s = emu.settings(st); pl = L.lab(emu.emulate(grid, s, P)); bl = L.lab(grid)
    lab = pl
    if net:
        x = N.features(bl, pl, s, N.curve_at(grid, s))
        for i, (w, b) in enumerate(zip(NW, NB)):
            x = x @ w + b
            if i < len(NW) - 1: x = np.where(x > 0, x, .05 * x)
        corr = x * NN["scale"]
        Cp = np.hypot(pl[:, 1], pl[:, 2])[:, None]
        g = np.clip(Cp / float(os.environ.get("GATE_C", "6")), 0, 1)  # no added colour where the model says grey
        corr[:, 1:] *= g
        if os.environ.get("GATE_L"): corr[:, :1] *= g
        lab = pl + corr
    return np.clip(emu.lab2rgb(lab), 0, 1).reshape(GN, GN, GN, 3)


if __name__ == "__main__":
    profiles = sys.argv[1].split(",")
    luts = {}
    for pf in profiles:
        st = dict(tpl); s2, _ = F.parse(open(pf, "rb").read()); name = s2.pop("name", "") or os.path.basename(pf); st.update(s2)
        luts[pf] = (name, st, look_lut(st), look_lut(st, net=False))
    for nef in sys.argv[2:]:
        key = os.path.join(R.wd, os.path.basename(nef) + ".blank.npy")
        nxbase = np.clip(np.load(key), 0, 1) if os.path.exists(key) else np.clip(L.render(nef, R.BASE, R.W, R.wd), 0, 1)
        warped, cc = R.align(R.decode(nef), nxbase)
        ok = warped.min(-1) >= 0
        builtin = tri(rlut, L._enc(np.clip(warped, 0, 1)))
        line = [f"{os.path.basename(nef)}: base {L.de00(L.lab(builtin), L.lab(nxbase))[ok].mean():.2f}"]
        for pf in profiles:
            name, st, lut, lut0 = luts[pf]
            exact = np.clip(L.render(nef, F.build(tplb, st), R.W, R.wd), 0, 1)
            if exact.shape != nxbase.shape: continue
            de = lambda img: L.de00(L.lab(img), L.lab(exact))[ok].mean()
            line.append(f"{name}: built-in {de(tri(lut, builtin)):.2f} (model on NX base {de(tri(lut, nxbase)):.2f}, no net {de(tri(lut0, nxbase)):.2f})")
        print(" | ".join(line), flush=True)
