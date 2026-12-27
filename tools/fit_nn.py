"""Train a small neural net that corrects emu.py's leftover error (pure numpy, no ML libraries).

Usage: python fit_nn.py OUT.json DATA.npz [DATA2.npz ...]   (chart render sets from emu_data / gr_data / mix_data)
Input per pixel: base Lab, the physics model's Lab, and the look's settings (features()). Output: a Lab correction.
Every 5th look is held out. The editor evaluates the net on a 17^3 colour grid per settings change (cheap), so the
same features must be computed in index.html.
"""
import sys, os, json, time, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE)
sys.path.insert(0, APP); sys.path.insert(0, os.path.expanduser(r"~\.claude\skills\camera-match-test\scripts"))
import emu, np3lib as L

CURVE_X = np.array([0, 32, 64, 128, 192, 224, 255]) / 255


def features(base_lab, pred_lab, s, curve_at):
    """Per-pixel input vector. s = emu.settings(); curve_at = curve output at each pixel's base gamma luminance."""
    n = len(base_lab)
    g = [s["bl"].ravel() / 100, [s["sat"] / 100]]
    for hue, ch, br in s["gr"]:
        r = np.radians(hue); g.append([ch / 100 * np.cos(r), ch / 100 * np.sin(r), br / 100])
    g.append([s["blend"] / 100 - .5, s["bal"] / 100])
    g.append(np.interp(CURVE_X, np.arange(257) / 256, s["lut"]) - CURVE_X)
    glob = np.concatenate([np.ravel(v) for v in g])
    px = np.concatenate([base_lab / [100, 100, 100], pred_lab / [100, 100, 100], (pred_lab - base_lab) / 50, curve_at[:, None]], 1)
    return np.concatenate([px, np.broadcast_to(glob, (n, len(glob)))], 1).astype(np.float32)


def curve_at(base_rgb, s):
    Y = base_rgb @ [.2126, .7152, .0722]
    return np.interp(Y, np.arange(257) / 256, s["lut"]) - Y


class MLP:
    def __init__(self, sizes, rng):
        self.W = [rng.normal(0, np.sqrt(2 / a), (a, b)).astype(np.float32) for a, b in zip(sizes[:-1], sizes[1:])]
        self.b = [np.zeros(b, np.float32) for b in sizes[1:]]
        self.W[-1] *= 0.1
        self.m = [np.zeros_like(w) for w in self.W + self.b]; self.v = [np.zeros_like(w) for w in self.W + self.b]; self.t = 0

    def forward(self, x):
        acts = [x]
        for i, (W, b) in enumerate(zip(self.W, self.b)):
            x = x @ W + b
            if i < len(self.W) - 1: x = np.where(x > 0, x, 0.05 * x)  # leaky ReLU
            acts.append(x)
        return x, acts

    def step(self, x, y, wts, lr):
        out, acts = self.forward(x)
        err = (out - y) * wts[:, None]
        g = 2 * err / len(x); gW, gb = [], []
        for i in range(len(self.W) - 1, -1, -1):
            gW.insert(0, acts[i].T @ g); gb.insert(0, g.sum(0))
            if i:
                g = g @ self.W[i].T; g = g * np.where(acts[i] > 0, 1, 0.05)
        self.t += 1
        for k, (p, gr) in enumerate(zip(self.W + self.b, gW + gb)):
            self.m[k] = .9 * self.m[k] + .1 * gr; self.v[k] = .999 * self.v[k] + .001 * gr * gr
            p -= lr * (self.m[k] / (1 - .9 ** self.t)) / (np.sqrt(self.v[k] / (1 - .999 ** self.t)) + 1e-8)
        return float((err ** 2).mean())


if __name__ == "__main__":
    out = sys.argv[1]; p = emu.load_params()
    X, Y, G, base_ref = [], [], [], None; look = 0
    for path in sys.argv[2:]:
        d = np.load(path); rgb = d["rgb"].reshape(len(d["names"]), -1, 3)
        ok = np.isfinite(rgb).all((0, 2)) & (rgb[0].max(-1) < .985) & (rgb[0].min(-1) > .01)
        base = rgb[0]; bl = L.lab(np.clip(base, 0, 1))
        for i, sj in enumerate(d["states"][1:], 1):
            s = emu.settings(json.loads(str(sj)))
            pred = emu.emulate(base[ok], s, p); pl = L.lab(pred)
            X.append(features(bl[ok], pl, s, curve_at(base[ok], s)))
            Y.append(((L.lab(np.clip(rgb[i][ok], 0, 1)) - pl) / 10).astype(np.float32)); G.append(np.full(ok.sum(), look)); look += 1
        print(path, "looks so far", look, flush=True)
    X, Y, G = np.concatenate(X), np.concatenate(Y), np.concatenate(G)
    test = G % 5 == 4
    print("samples", len(X), "features", X.shape[1], "held-out looks", len(np.unique(G[test])), flush=True)
    rng = np.random.default_rng(0)
    H = int(os.environ.get("NN_H", "64")); net = MLP([X.shape[1], H, H, 3], rng)
    tr = np.nonzero(~test)[0]; te = np.nonzero(test)[0]
    def de_of(idx):
        o, _ = net.forward(X[idx]); return np.sqrt(((o - Y[idx]) ** 2).sum(1)).mean() * 10, np.sqrt((Y[idx] ** 2).sum(1)).mean() * 10
    epochs = int(os.environ.get("NN_EPOCHS", "30")); bs = 1024; t0 = time.time()
    for ep in range(epochs):
        lr = 2e-3 * (0.5 * (1 + np.cos(np.pi * ep / epochs))) + 1e-5
        rng.shuffle(tr)
        for k in range(0, len(tr), bs):
            j = tr[k:k + bs]; net.step(X[j], Y[j], np.ones(len(j), np.float32), lr)
        if ep % 3 == 2 or ep == epochs - 1:
            a, a0 = de_of(tr[:200000]); b, b0 = de_of(te)
            print(f"epoch {ep + 1}: Lab error train {a0:.2f}->{a:.2f}  held-out {b0:.2f}->{b:.2f}  ({time.time() - t0:.0f}s)", flush=True)
    json.dump({"sizes": [X.shape[1], H, H, 3], "W": [w.tolist() for w in net.W], "b": [b.tolist() for b in net.b],
               "scale": 10, "curve_x": CURVE_X.tolist()}, open(out, "w"))
    print("wrote", out)
