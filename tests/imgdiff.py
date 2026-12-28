"""Compare two renders of the same photo. Fails if they differ by more than JPEG-level noise. Usage: imgdiff.py BASELINE.png NOW.png"""
import sys, os, numpy as np
from PIL import Image
a, b = (np.asarray(Image.open(p).convert("RGB"), np.float32) for p in sys.argv[1:3])
name = os.path.basename(sys.argv[2])
if a.shape != b.shape: print(f"{name}: size changed {a.shape[1]}x{a.shape[0]} -> {b.shape[1]}x{b.shape[0]}"); sys.exit(1)
d = np.abs(a - b); m, p99 = d.mean(), np.percentile(d, 99)
print(f"{name}: render vs baseline mean difference {m:.2f}, 99th percentile {p99:.1f} (of 255)"); sys.exit(1 if m > .5 or p99 > 4 else 0)
