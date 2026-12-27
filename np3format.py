"""Read and write Nikon Flexible Color Picture Control (.NP3) files.

Layout (big-endian): "NCP\\0", then records of u32 type | u32 length | data, ending with u32 0.
Signed values are stored as 0x80 + value. Sharpening / mid-range / clarity use quarter steps (0x80 + 4*value),
and 0x00 there means Auto. Records the editor does not understand are copied through untouched, and a file is
never restructured: only bytes inside existing records change.
"""
import struct, math
import numpy as np

BANDS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta"]
ZONES = ["shadow", "mid", "high"]          # file order of record 0x2000
# a Flexible Color with every colour control at its neutral value and a straight curve (NX Studio's defaults:
# blending 50, balance 0). The instant preview / built-in engine starts from a render of this.
BLANK = dict({f"bl_{b}_{k}": 0 for b in BANDS for k in ("hue", "chroma", "bright")},
             **{f"gr_{z}_{k}": 0 for z in ZONES for k in ("hue", "chroma", "bright")},
             sat=0, gr_blend=50, gr_balance=0, curve=[[0, 0], [255, 255]])
R_VER, R_NAME, R_SHARP, R_CLAR, R_MID, R_SAT, R_BLEND, R_GRADE, R_CURVE = 0x100, 0x200, 0x600, 0x700, 0x1600, 0x1E00, 0x1F00, 0x2000, 0x2
QUARTER = {"sharp": (R_SHARP, -3, 9), "mid": (R_MID, -5, 5), "clar": (R_CLAR, -5, 5)}
MAX_POINTS = 20


def walk(b):
    if b[:4] != b"NCP\0":
        raise ValueError("not a Nikon Picture Control file")
    p, out = 4, {}
    while True:
        if p + 4 > len(b):
            raise ValueError("file is truncated")
        t = struct.unpack(">I", b[p:p + 4])[0]
        if t == 0:
            if p + 4 != len(b):
                raise ValueError("unexpected bytes after the end marker")
            return out
        n = struct.unpack(">I", b[p + 4:p + 8])[0]
        if p + 8 + n > len(b):
            raise ValueError("record runs past the end of the file")
        out[t] = (n, p + 8)
        p += 8 + n


def _s(v):  # signed byte value; 0x00 / 0xFF mean "not set" and read as 0
    return 0 if v in (0x00, 0xFF) else v - 0x80


def parse(b):
    """NP3 bytes -> (state dict of editable values, info dict)."""
    rec = walk(b)
    st, info = {}, {"records": sorted(rec), "has": []}
    if R_NAME in rec:
        n, p = rec[R_NAME]
        st["name"] = b[p:p + n].split(b"\0")[0].decode("ascii", "replace")
    if R_VER in rec:
        n, p = rec[R_VER]
        info["version"] = b[p:p + n].decode("ascii", "replace")
    info["flexible"] = info.get("version") == "0310"
    for k, (t, lo, hi) in QUARTER.items():
        if t in rec:
            v = b[rec[t][1]]
            st[k + "_auto"] = v == 0x00
            st[k] = 0 if v in (0x00, 0xFF) else (v - 0x80) / 4
            info["has"].append(k)
    if R_SAT in rec:
        st["sat"] = _s(b[rec[R_SAT][1]]); info["has"].append("sat")
    if R_BLEND in rec and rec[R_BLEND][0] >= 24:
        p = rec[R_BLEND][1]
        for i, band in enumerate(BANDS):
            for j, k in enumerate(("hue", "chroma", "bright")):
                st[f"bl_{band}_{k}"] = _s(b[p + 3 * i + j])
        info["has"].append("blender")
    if R_GRADE in rec and rec[R_GRADE][0] >= 20:
        p = rec[R_GRADE][1]
        for j, z in enumerate(ZONES):
            o = p + 4 * j
            st[f"gr_{z}_hue"] = (((b[o] & 0x0F) << 8) + b[o + 1]) % 360
            st[f"gr_{z}_chroma"] = max(0, _s(b[o + 2]))
            st[f"gr_{z}_bright"] = _s(b[o + 3])
        st["gr_blend"] = _s(b[p + 16])
        st["gr_balance"] = _s(b[p + 18])
        info["has"].append("grading")
    if R_CURVE in rec and rec[R_CURVE][0] == 578:
        p = rec[R_CURVE][1]
        n = b[p + 8]
        pts = [[b[p + 9 + 2 * i], b[p + 10 + 2 * i]] for i in range(min(n, 27))]
        if len(pts) < 2:
            pts = [[0, 0], [255, 255]]
        st["curve"] = pts
        info["has"].append("curve")
        info["curve_lut"] = (np.array(struct.unpack(">257H", b[p + 64:p + 578])) / 32767).round(4).tolist()
    return st, info


def _pchip(xs, ys, t):
    """Monotone piecewise cubic (Fritsch-Carlson), identical to scipy's PchipInterpolator and the editor's JS."""
    xs, ys, t = np.asarray(xs, float), np.asarray(ys, float), np.asarray(t, float)
    n = len(xs); h = np.diff(xs); d = np.diff(ys) / h; m = np.zeros(n)
    if n == 2:
        m[:] = d[0]
    else:
        for i in range(1, n - 1):
            if d[i - 1] * d[i] > 0:
                w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
                m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
        def end(h0, h1, d0, d1):
            v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1)
            if np.sign(v) != np.sign(d0): return 0.0
            if np.sign(d0) != np.sign(d1) and abs(v) > abs(3 * d0): return 3 * d0
            return v
        m[0] = end(h[0], h[1], d[0], d[1]); m[-1] = end(h[-1], h[-2], d[-1], d[-2])
    tc = np.clip(t, xs[0], xs[-1])
    i = np.clip(np.searchsorted(xs, tc, side="right") - 1, 0, n - 2)
    s = (tc - xs[i]) / h[i]
    return ((2 * s**3 - 3 * s**2 + 1) * ys[i] + (s**3 - 2 * s**2 + s) * h[i] * m[i]
            + (-2 * s**3 + 3 * s**2) * ys[i + 1] + (s**3 - s**2) * h[i] * m[i + 1])


def curve_lut(points):
    """Monotone-shape-preserving curve through the control points, as 257 values 0..1 (index i = input i/256)."""
    pts = sorted({int(round(x)): int(round(y)) for x, y in points}.items())
    xs = np.array([p[0] for p in pts], float) / 255
    ys = np.array([p[1] for p in pts], float) / 255
    t = np.arange(257) / 256
    if len(xs) < 2:
        return np.clip(t, 0, 1)
    return np.clip(_pchip(xs, ys, t), 0, 1)


def build(base, st):
    """Apply an edited state to a base NP3 and return new bytes (same structure, same size)."""
    b = bytearray(base)
    rec = walk(base)
    orig, _ = parse(base)
    # only touch controls whose value changed, so untouched bytes (and the fitted curve table) stay exactly as they were
    st = {k: v for k, v in st.items() if orig.get(k) != v}
    grp = lambda pre: any(k.startswith(pre) for k in st)
    full = dict(orig); full.update(st)
    clamp = lambda v, lo, hi: max(lo, min(hi, v))
    if "name" in st and R_NAME in rec:
        name = st["name"]
        if not name or len(name) > 19 or not name.isascii() or not name.isprintable():
            raise ValueError("Name must be 1-19 plain ASCII characters (that's what the camera shows).")
        n, p = rec[R_NAME]
        b[p:p + n] = name.encode("ascii").ljust(n, b"\0")
    for k, (t, lo, hi) in QUARTER.items():
        if t in rec and (k in st or k + "_auto" in st):
            p = rec[t][1]
            b[p] = 0x00 if full.get(k + "_auto") else 0x80 + int(round(clamp(float(full[k]), lo, hi) * 4))
    if R_SAT in rec and "sat" in st:
        b[rec[R_SAT][1]] = 0x80 + int(round(clamp(st["sat"], -100, 100)))
    if R_BLEND in rec:
        p = rec[R_BLEND][1]
        for i, band in enumerate(BANDS):
            for j, k in enumerate(("hue", "chroma", "bright")):
                key = f"bl_{band}_{k}"
                if key in st:
                    b[p + 3 * i + j] = 0x80 + int(round(clamp(st[key], -100, 100)))
    if R_GRADE in rec and grp("gr_"):
        st = full
        p = rec[R_GRADE][1]
        for j, z in enumerate(ZONES):
            o = p + 4 * j
            hue = int(round(st[f"gr_{z}_hue"])) % 360
            ch = int(round(clamp(st[f"gr_{z}_chroma"], 0, 100)))
            b[o], b[o + 1] = 0x80 | (hue >> 8), hue & 0xFF
            b[o + 2] = 0x80 + ch
            b[o + 3] = 0x80 + int(round(clamp(st[f"gr_{z}_bright"], -100, 100)))
        b[p + 16] = 0x80 + int(round(clamp(st["gr_blend"], 0, 100)))
        b[p + 18] = 0x80 + int(round(clamp(st["gr_balance"], -100, 100)))
    if R_CURVE in rec and rec[R_CURVE][0] == 578 and "curve" in st and st["curve"] != orig.get("curve"):
        p = rec[R_CURVE][1]
        pts = [[clamp(int(round(x)), 0, 255), clamp(int(round(y)), 0, 255)] for x, y in st["curve"]]
        if len(pts) < 2:
            raise ValueError("The tone curve needs at least two points.")
        lut = curve_lut(pts)
        lut16 = np.round(lut * 32767).astype(int)
        # Nikon's software redraws the curve from the points, and we don't know which of the two the camera uses,
        # so write 20 points sampled from the same curve as the table: both then describe the same curve.
        px = np.round(np.linspace(0, 255, MAX_POINTS)).astype(int)
        py = np.round(np.interp(px * 256 / 255, np.arange(257), lut) * 255).astype(int)
        b[p + 8] = MAX_POINTS
        b[p + 9:p + 9 + 2 * MAX_POINTS] = bytes(int(q) for pair in zip(px, py) for q in pair)
        b[p + 64:p + 578] = struct.pack(">257H", *lut16.tolist())
    out = bytes(b)
    if sorted(walk(out)) != sorted(rec) or len(out) != len(base):
        raise AssertionError("file structure changed while writing; nothing saved")
    return out


def simplify_points(points, n=7):
    """Resample a dense curve to n evenly spaced handles (for curves loaded from fitted files)."""
    lut = curve_lut(points)
    xs = np.round(np.linspace(0, 255, n)).astype(int)
    return [[int(x), int(round(np.interp(x * 256 / 255, np.arange(257), lut) * 255))] for x in xs]
