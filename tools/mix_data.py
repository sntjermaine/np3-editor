"""Chart renders for fitting the Picture Control emulator: single-control sweeps, random combinations, curves.

Usage: python emu_data.py OUT.npz CHART.NEF x1 y1 x2 y2 x3 y3 x4 y4
Each render = 988 patch colours (sRGB) for one NP3 setting. Base = blank Flexible Color with a straight curve.
"""
import sys, os, json, concurrent.futures as cf, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE)
sys.path.insert(0, APP); sys.path.insert(0, os.path.expanduser(r"~\.claude\skills\camera-match-test\scripts"))
import np3lib as L, np3format as F

out, NEF = sys.argv[1], sys.argv[2]
CORNERS = np.array([float(v) for v in sys.argv[3:11]])
tplb = open(os.path.join(APP, "template.NP3"), "rb").read()
tpl, _ = F.parse(tplb)
base_st = dict(tpl, **F.BLANK)  # truly blank Flexible Color: no colour settings, straight curve
wd = os.path.join(HERE, "work", "emu"); os.makedirs(wd, exist_ok=True)
rng = np.random.default_rng(11)

sets = [("base", {})]
N = int(os.environ.get("MIX_N", "1500"))
rng = np.random.default_rng(int(os.environ.get("MIX_SEED", "101")))
def val(lo=-100, hi=100):  # mostly moderate values, sometimes extremes
    v = rng.normal(0, 35) if rng.random() < 0.75 else rng.uniform(lo, hi)
    return int(np.clip(round(v), lo, hi))
for i in range(N):  # mixed looks: every control group, realistic and extreme
    s = {}
    pb = rng.uniform(0.1, 0.6)
    for b in F.BANDS:
        for k in ("hue", "chroma", "bright"):
            if rng.random() < pb: s[f"bl_{b}_{k}"] = val()
    if rng.random() < 0.7: s["sat"] = val()
    for z in F.ZONES:
        if rng.random() < 0.5:
            s[f"gr_{z}_hue"] = int(rng.integers(0, 360)); s[f"gr_{z}_chroma"] = int(abs(val(0, 100)))
        if rng.random() < 0.35: s[f"gr_{z}_bright"] = val()
    if rng.random() < 0.5: s["gr_blend"] = int(rng.integers(0, 101))
    if rng.random() < 0.5: s["gr_balance"] = val()
    if rng.random() < 0.5:
        lift, crush = int(rng.integers(0, 40)), int(rng.integers(215, 256))
        y1 = int(np.clip(64 + rng.normal(0, 22), lift + 5, 150)); y2 = int(np.clip(192 + rng.normal(0, 22), y1 + 10, crush - 3))
        s["curve"] = [[0, lift], [64, y1], [192, y2], [255, crush]]
    sets.append((f"mix{i}", s))

def run(item):
    name, e = item
    st = dict(base_st); st.update(e)
    img = L.render(NEF, F.build(tplb, st), 3024, wd)
    return L.measure(img, CORNERS)


with cf.ThreadPoolExecutor(3) as pool:
    res = list(pool.map(run, sets))
full = []
for name, e in sets:
    st = dict(base_st); st.update(e); full.append(st)
np.savez(out, rgb=np.stack(res).astype(np.float32), names=np.array([n for n, _ in sets]), states=np.array([json.dumps(s) for s in full]))
print("saved", len(sets), "renders")
