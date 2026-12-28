"""NP3 read/write must be lossless.
1. Every real .NP3 (template.NP3 plus any folders given): open -> save unchanged -> identical bytes.
2. Synthetic profiles (random slider values on the template): build -> parse -> build again -> identical bytes.
Writes results/np3_cross.json so np3_roundtrip.js can check the iPad writer makes the same bytes.
Usage: python tests/np3_roundtrip.py [FOLDER_WITH_NP3s ...]"""
import os, sys, glob, json, random, base64
HERE = os.path.dirname(os.path.abspath(__file__)); APP = os.path.dirname(HERE); sys.path.insert(0, APP)
import np3format as F

def synth(rng):
    st = {f"bl_{b}_{k}": rng.randint(-50, 50) for b in F.BANDS for k in ("hue", "chroma", "bright")}
    for z in F.ZONES: st.update({f"gr_{z}_hue": rng.randint(0, 359), f"gr_{z}_chroma": rng.randint(0, 60), f"gr_{z}_bright": rng.randint(-30, 30)})
    st.update(sat=rng.randint(-3, 3), gr_blend=rng.randint(0, 100), gr_balance=rng.randint(-50, 50), sharp=rng.randint(-12, 36) / 4, mid=rng.randint(-20, 20) / 4, clar=rng.randint(-20, 20) / 4)
    xs = sorted(rng.sample(range(10, 246), 3)); ys = sorted(rng.sample(range(5, 251), 3))
    st["curve"] = [[0, rng.randint(0, 20)]] + [[x, y] for x, y in zip(xs, ys)] + [[255, rng.randint(230, 255)]]
    st["name"] = "TEST%03d" % rng.randint(0, 999)
    return st

files = [os.path.join(APP, "template.NP3")]
for d in sys.argv[1:]: files += glob.glob(os.path.join(d, "**", "*.NP3"), recursive=True)
bad = []
for p in files:
    b = open(p, "rb").read()
    if F.build(b, F.parse(b)[0]) != b: bad.append(os.path.basename(p))
print(f"real profiles: {len(files) - len(bad)}/{len(files)} saved unchanged byte for byte" + (f"  FAILED: {bad[:10]}" if bad else ""))
rng = random.Random(42); tpl = open(os.path.join(APP, "template.NP3"), "rb").read(); cross = []; bad2 = 0
for i in range(200):
    st = synth(rng); b1 = F.build(tpl, st); b2 = F.build(b1, F.parse(b1)[0])
    if b1 != b2: bad2 += 1
    cross.append({"state": st, "b64": base64.b64encode(b1).decode()})
print(f"synthetic profiles: {200 - bad2}/200 re-saved unchanged byte for byte")
os.makedirs(os.path.join(HERE, "results"), exist_ok=True); json.dump(cross, open(os.path.join(HERE, "results", "np3_cross.json"), "w"))
sys.exit(1 if bad or bad2 else 0)
