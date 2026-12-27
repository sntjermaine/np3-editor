"""Picture Control emulator: a fitted model of what Nikon's engine does with an NP3's Flexible Color controls.

Pipeline (order measured in NX Studio): tone curve -> Color Grading -> Saturation -> Color Blender.
Works on sRGB images (float 0..1) rendered as a blank Flexible Color with a straight curve (by NX Studio, or by the
built-in LibRaw engine + raw_lut). Parameters: emu_params.json, fitted by tools/fit_emu.py from chart renders.
The editor's JavaScript port (index.html) must stay identical to this file.

What the measurements showed (Dec 2026, Zf files, NX Studio 1.10):
 - Color Grading adds a tint in gamma RGB along an HSV hue wheel (hue 90 = chartreuse, 270 = violet), weighted by
   overlapping brightness zones. Blending widens the overlap, Balance slides the zones. Zone brightness is asymmetric.
 - Saturation scales chroma (x0 at -100, about x1.85 at +100, hue dependent).
 - Color Blender: each band acts on a narrow hue slice and fades to its neighbours; chroma -100 empties the band,
   hue / brightness responses differ for + and -. Greys are protected.
"""
import json, os
import numpy as np

BANDS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta"]
ZONES = ["shadow", "mid", "high"]
KN = np.linspace(0, 1, 9)  # knots over base lightness (L*/100) for the grading zone curves

# starting zone shapes, measured from single-zone chart renders (shadow, mid, high)
_TW0 = [[.4, .55, .65, .85, .8, .5, .15, .02, 0], [.25, .42, .6, .9, 1, 1, .92, .85, .75], [0, 0, .01, .12, .35, .65, .85, 1.05, 1.07]]
_BW0 = [[1, .95, .7, .45, .25, .08, 0, 0, 0], [.12, .25, .3, .29, .27, .22, .17, .12, .08], [0, .03, .05, .07, .1, .12, .13, .13, .13]]
SPEC = [("curve_pc", 1, [0.2]),
        # grading (added in Lab): zone weight tables over [balance knot x lightness knot] for tint and brightness,
        # blending ratio tables (blending 0/25/75/100; 50 = 1), hue -> Lab angle / size / lightness as Fourier series,
        # chroma response power, protection of already-saturated colours, extra gain for negative brightness
        ("g_tw", 135, [v for z in range(3) for _ in range(5) for v in _TW0[z]]),
        ("g_bw", 135, [v for z in range(3) for _ in range(5) for v in _BW0[z]]),
        ("g_rb", 108, [1.0] * 108),
        ("g_ang", 5, [29.5, -4.5, 5.5, -13, 0]), ("g_mag", 5, [58, 0, 0, -6.5, 0]), ("g_dl", 5, [0.2, -3.4, 4.3, 0, 0]),
        ("g_cp", 1, [0.8]), ("g_ca", 1, [15.0]), ("g_cw", 1, [90.0]), ("g_cd", 1, [0.9]), ("g_bneg", 3, [1.0, 2.0, 1.5]),
        ("s_pos", 1, [1.0]), ("s_pos2", 1, [-0.15]), ("s_neg", 1, [0.9]),
        ("b_ctr", 8, [15, 50, 90, 130, 190, 255, 300, 345]),
        ("b_khp", 8, [0.4] * 8), ("b_khn", 8, [0.3] * 8), ("b_kcp", 8, [0.45] * 8), ("b_kcn", 8, [0.95] * 8),
        ("b_klp", 8, [0.08] * 8), ("b_kln", 8, [0.1] * 8), ("b_c0", 1, [1.0]), ("b_c1", 1, [8.0])]


def unpack(x):
    p, i = {}, 0
    for n, k, _ in SPEC:
        p[n] = np.asarray(x[i:i + k]) if k > 1 else float(x[i]); i += k
    return p


def x0():
    return np.concatenate([np.asarray(v, float) for _, _, v in SPEC])


def index(names):
    """Positions of the named parameter groups in the vector (for staged fitting)."""
    out, i = [], 0
    for n, k, _ in SPEC:
        if n in names: out += list(range(i, i + k))
        i += k
    return np.array(out)


# ---------- colour maths ----------
def lin(v): return np.where(v <= .04045, v / 12.92, ((np.maximum(v, 0) + .055) / 1.055) ** 2.4)
def enc(v): return np.where(v <= .0031308, v * 12.92, 1.055 * np.power(np.maximum(v, 0), 1 / 2.4) - .055)
_M = np.array([[.4124564, .3575761, .1804375], [.2126729, .7151522, .072175], [.0193339, .119192, .9503041]])
_MI = np.linalg.inv(_M)
_W = np.array([.95047, 1, 1.08883])


def rgb2lab(v):
    x = lin(v) @ _M.T / _W
    f = np.where(x > 216 / 24389, np.cbrt(x), (841 / 108) * x + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def lab2rgb(lab):
    fy = (lab[..., 0] + 16) / 116; fx = fy + lab[..., 1] / 500; fz = fy - lab[..., 2] / 200
    fi = lambda t: np.where(t > 6 / 29, t ** 3, 3 * (6 / 29) ** 2 * (t - 4 / 29))
    xyz = np.stack([fi(fx), fi(fy), fi(fz)], -1) * _W
    return enc(xyz @ _MI.T)


def smooth(x, a, b):
    t = np.clip((x - a) / max(b - a, 1e-6), 0, 1); return t * t * (3 - 2 * t)


BAK = np.array([-100, -50, 0, 50, 100.])   # balance knots
BLK = np.array([0, 25, 50, 75, 100.])      # blending knots


def _rows(T, v, knots):
    """Interpolate table rows T (zones, len(knots), 9) at setting value v -> (zones, 9)."""
    v = float(np.clip(v, knots[0], knots[-1])); i = min(int(np.searchsorted(knots, v, side="right")) - 1, len(knots) - 2)
    f = (v - knots[i]) / (knots[i + 1] - knots[i])
    return T[:, i] * (1 - f) + T[:, i + 1] * f


def _four(c, hue):
    r = np.radians(hue)
    return c[0] + c[1] * np.cos(r) + c[2] * np.sin(r) + c[3] * np.cos(2 * r) + c[4] * np.sin(2 * r)


def hsv_hue(h):
    """RGB of a fully saturated HSV hue (degrees)."""
    h = (np.asarray(h, float) % 360) / 60
    return np.clip(np.array([abs(h - 3) - 1, 2 - abs(h - 2), 2 - abs(h - 4)]), 0, 1)


# ---------- settings -> arrays ----------
def pchip(xs, ys, t):
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    n = len(xs); h = np.diff(xs); d = np.diff(ys) / h; m = np.zeros(n)
    if n == 2: m[:] = d[0]
    else:
        for i in range(1, n - 1):
            if d[i - 1] * d[i] > 0:
                w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
        def end(h0, h1, d0, d1):
            v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1)
            if np.sign(v) != np.sign(d0): return 0.0
            if np.sign(d0) != np.sign(d1) and abs(v) > abs(3 * d0): return 3 * d0
            return v
        m[0] = end(h[0], h[1], d[0], d[1]); m[-1] = end(h[-1], h[-2], d[-1], d[-2])
    tc = np.clip(t, xs[0], xs[-1]); i = np.clip(np.searchsorted(xs, tc, side="right") - 1, 0, n - 2); s = (tc - xs[i]) / h[i]
    return (2 * s**3 - 3 * s**2 + 1) * ys[i] + (s**3 - 2 * s**2 + s) * h[i] * m[i] + (-2 * s**3 + 3 * s**2) * ys[i + 1] + (s**3 - s**2) * h[i] * m[i + 1]


def settings(st):
    """Editor state dict -> numeric arrays the model uses."""
    bl = np.array([[st.get(f"bl_{b}_{k}", 0) for k in ("hue", "chroma", "bright")] for b in BANDS], float)
    gr = np.array([[st.get(f"gr_{z}_hue", 0), st.get(f"gr_{z}_chroma", 0), st.get(f"gr_{z}_bright", 0)] for z in ZONES], float)
    pts = sorted({int(round(a)): int(round(b)) for a, b in st.get("curve", [[0, 0], [255, 255]])}.items())
    lut = np.clip(pchip([a / 255 for a, _ in pts], [b / 255 for _, b in pts], np.arange(257) / 256), 0, 1) if len(pts) > 1 else np.arange(257) / 256
    return dict(bl=bl, gr=gr, sat=float(st.get("sat", 0)), blend=float(st.get("gr_blend", 50)), bal=float(st.get("gr_balance", 0)), lut=lut)


# ---------- the model ----------
def emulate(rgb, s, p):
    """rgb: (..., 3) sRGB of the base render; s: settings(); p: unpack(params). Returns sRGB."""
    # 1. tone curve: mostly through luminance in linear light, a little per channel
    t = rgb2lab(rgb)[..., 0] / 100  # grading zones are chosen from lightness BEFORE the tone curve (measured)
    x = np.arange(257) / 256
    S = lambda v: np.interp(np.clip(v, 0, 1), x, s["lut"])
    li = lin(rgb); Y = (li @ [.2126, .7152, .0722])[..., None]
    k = np.where(Y > 1e-5, lin(S(enc(Y))) / np.maximum(Y, 1e-5), 1)
    c = p["curve_pc"]; rgb = c * S(rgb) + (1 - c) * enc(np.minimum(1, li * k))

    # 2. Color Grading: a Lab offset per zone; zone weights are tables over (balance, pre-curve lightness), scaled by blending
    lab = rgb2lab(rgb); L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    if s["gr"][:, 1:].any():
        C0 = np.hypot(a, b)
        rb = np.concatenate([p["g_rb"].reshape(3, 4, 9)[:, :2], np.ones((3, 1, 9)), p["g_rb"].reshape(3, 4, 9)[:, 2:]], 1)
        rbl = _rows(rb, s["blend"], BLK)                       # (3, 9) blending ratio per zone
        tw = _rows(p["g_tw"].reshape(3, 5, 9), s["bal"], BAK) * rbl
        bw = _rows(p["g_bw"].reshape(3, 5, 9), s["bal"], BAK) * rbl
        prot = 1 - p["g_cd"] * smooth(C0, p["g_ca"], p["g_ca"] + abs(p["g_cw"]))
        dL = 0; da = 0; db = 0
        for zi in range(3):
            hue, ch, br = s["gr"][zi]
            if ch:
                w = np.interp(t, KN, tw[zi]) * (ch / 100) ** p["g_cp"]
                ang = np.radians(hue + _four(p["g_ang"], hue))
                m = _four(p["g_mag"], hue)
                da = da + w * prot * m * np.cos(ang); db = db + w * prot * m * np.sin(ang)
                dL = dL + w * _four(p["g_dl"], hue)
            if br:
                dL = dL + np.interp(t, KN, bw[zi]) * br * 0.16 * (1 if br > 0 else p["g_bneg"][zi])
        L, a, b = L + dL, a + da, b + db

    # 3. Saturation
    C = np.hypot(a, b); h = np.degrees(np.arctan2(b, a)) % 360
    u = s["sat"] / 100
    C = C * np.maximum(0, 1 + (p["s_pos"] * u + p["s_pos2"] * u * u if u > 0 else p["s_neg"] * u))

    # 4. Color Blender: 8 bands, each fading linearly to its neighbours' centres; greys protected
    raw = np.asarray(p["b_ctr"]) % 360; order = np.argsort(raw); ctr = raw[order]
    vals = s["bl"][order]
    g = {n: np.asarray(p[n])[order] for n in ("b_khp", "b_khn", "b_kcp", "b_kcn", "b_klp", "b_kln")}
    prot = smooth(C, p["b_c0"], p["b_c0"] + abs(p["b_c1"]))
    dh = 0; cm = 0; neg = 0; dl = 0
    for i in range(8):
        hv, cv, bv = vals[i]
        if not (hv or cv or bv): continue
        lo, mid, hi = ctr[i - 1], ctr[i], ctr[(i + 1) % 8]
        up = (h - lo) % 360; su = (mid - lo) % 360; dn = (hi - h) % 360; sd = (hi - mid) % 360
        w = np.where(up <= su, up / max(su, 1e-6), np.where(dn <= sd, dn / max(sd, 1e-6), 0))
        dh = dh + w * hv * (g["b_khp"][i] if hv > 0 else g["b_khn"][i])
        if cv > 0: cm = cm + w * cv / 100 * g["b_kcp"][i]
        elif cv < 0: neg = neg + w * (-cv / 100) ** abs(g["b_kcn"][i])  # -100 empties the band completely (measured)
        dl = dl + w * bv * (g["b_klp"][i] if bv > 0 else g["b_kln"][i])
    h = h + prot * dh
    C = C * np.maximum(0, 1 + prot * cm) * np.maximum(0, 1 - neg)  # no grey protection on removal: B&W stays B&W
    L = L + prot * dl
    hr = np.radians(h)
    return np.clip(lab2rgb(np.stack([L, C * np.cos(hr), C * np.sin(hr)], -1)), 0, 1)


def load_params(path=None):
    path = path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "emu_params.json")
    return unpack(np.array(json.load(open(path))["x"], float))
