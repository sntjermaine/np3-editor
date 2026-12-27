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
rng = np.random.default_rng(23)
for i in range(90):  # grading-only combinations: zone tints, zone brightness, blending, balance
    s = {}
    for z in F.ZONES:
        if rng.random() < 0.6:
            s[f"gr_{z}_hue"] = int(rng.integers(0, 360)); s[f"gr_{z}_chroma"] = int(rng.integers(10, 101))
        if rng.random() < 0.4: s[f"gr_{z}_bright"] = int(rng.integers(-100, 101))
    s["gr_blend"] = int(rng.choice([0, 25, 50, 75, 100, int(rng.integers(0, 101))]))
    s["gr_balance"] = int(rng.choice([-100, -50, 0, 50, 100, int(rng.integers(-100, 101))]))
    sets.append((f"grrand{i}", s))
for z in F.ZONES:  # single zone tints across balance / blending
    for bal in (-100, -50, 50, 100):
        sets.append((f"gr_{z}@90bal{bal}", {f"gr_{z}_hue": 90, f"gr_{z}_chroma": 60, "gr_balance": bal}))
    for bl in (0, 100):
        sets.append((f"gr_{z}@90blend{bl}", {f"gr_{z}_hue": 90, f"gr_{z}_chroma": 60, "gr_blend": bl}))
    for bal in (-100, 100):
        sets.append((f"gr_{z}_bright50bal{bal}", {f"gr_{z}_bright": 50, "gr_balance": bal}))
    for bl in (0, 100):
        sets.append((f"gr_{z}_bright50blend{bl}", {f"gr_{z}_bright": 50, "gr_blend": bl}))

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
