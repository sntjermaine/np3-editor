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
for b in F.BANDS:
    for k in ("hue", "chroma", "bright"):
        for v in (-100, -50, 50, 100):
            sets.append((f"bl_{b}_{k}={v}", {f"bl_{b}_{k}": v}))
for v in (-100, -50, -25, 25, 50, 100):
    sets.append((f"sat={v}", {"sat": v}))
for z in F.ZONES:
    for h in range(0, 360, 45):
        sets.append((f"gr_{z}@{h}", {f"gr_{z}_hue": h, f"gr_{z}_chroma": 60}))
    sets.append((f"gr_{z}@90c100", {f"gr_{z}_hue": 90, f"gr_{z}_chroma": 100}))
    for v in (-100, -50, 50, 100):
        sets.append((f"gr_{z}_bright={v}", {f"gr_{z}_bright": v}))
tint = {"gr_shadow_hue": 200, "gr_shadow_chroma": 60, "gr_high_hue": 40, "gr_high_chroma": 60}
for v in (0, 25, 75, 100):
    sets.append((f"blend={v}", dict(tint, gr_blend=v)))
for v in (-100, -50, 50, 100):
    sets.append((f"balance={v}", dict(tint, gr_balance=v)))
sets.append(("all_chroma=-100", {f"bl_{b}_chroma": -100 for b in F.BANDS}))
sets.append(("sat=-100,bright", {"sat": -100, "bl_red_bright": 60, "bl_blue_bright": -60}))
for i in range(110):  # random combinations
    s = {}
    for b in F.BANDS:
        for k in ("hue", "chroma", "bright"):
            if rng.random() < 0.3:
                s[f"bl_{b}_{k}"] = int(rng.integers(-100, 101))
    if rng.random() < 0.5: s["sat"] = int(rng.integers(-100, 101))
    for z in F.ZONES:
        if rng.random() < 0.4:
            s[f"gr_{z}_hue"] = int(rng.integers(0, 360)); s[f"gr_{z}_chroma"] = int(rng.integers(0, 101))
        if rng.random() < 0.3: s[f"gr_{z}_bright"] = int(rng.integers(-100, 101))
    if rng.random() < 0.3: s["gr_blend"] = int(rng.integers(0, 101))
    if rng.random() < 0.3: s["gr_balance"] = int(rng.integers(-100, 101))
    if rng.random() < 0.3:
        y1, y2 = rng.integers(20, 110), rng.integers(140, 235)
        s["curve"] = [[0, int(rng.integers(0, 30))], [64, int(y1)], [192, int(y2)], [255, int(rng.integers(225, 256))]]
    sets.append((f"random{i}", s))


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
