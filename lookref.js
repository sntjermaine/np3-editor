// Look from a reference: a small model (trained on ~100k engine renders of realistic looks over the training photos,
// NP3 research/training/lookref_*.py) reads the style of any image and predicts the look as a 6^3 colour table; the
// NP3 sliders are then solved so this photo's colours land where that table sends them. Needs emu.js (EMU).
// Works in browsers and Node. features() must stay in step with lookref_feats.py.
"use strict";
const LOOKREF = (() => {
  const E = () => (typeof EMU !== "undefined" ? EMU : globalThis.EMU);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mod = (x, m) => ((x % m) + m) % m;
  let M = null;

  // px: RGBA (ch 4) or RGB (ch 3) bytes, sRGB -> Lab rows
  function labOf(px, ch = 4, maxN = 60000) {
    const n = Math.floor(px.length / ch), step = Math.max(1, Math.ceil(n / maxN)), out = [];
    for (let i = 0; i < n; i += step) { const p = i * ch; out.push(E().rgb2lab(px[p] / 255, px[p + 1] / 255, px[p + 2] / 255)); }
    return out;
  }

  // ---- style features (lookref_feats.py) ----
  const QS = [.01, .03, .08, .15, .25, .35, .5, .65, .75, .85, .92, .97, .99], CQ = [.25, .5, .75, .9, .97], LB = [20, 40, 60, 80];
  function features(lab) {
    const n = lab.length, L = new Float64Array(n), C = new Float64Array(n), f = [];
    const cell = new Float64Array(5 * 12 * 3), nz = new Float64Array(5 * 3), cnt = new Float64Array(5);
    for (let i = 0; i < n; i++) {
      const [l, a, b] = lab[i], c = Math.hypot(a, b), h = mod(Math.atan2(b, a) * 180 / Math.PI, 360);
      L[i] = l; C[i] = c;
      let lb = 0; while (lb < 4 && l >= LB[lb]) lb++;
      cnt[lb]++;
      if (c > 5) { const s = Math.min(11, Math.floor(h / 30)), k = (lb * 12 + s) * 3; cell[k]++; cell[k + 1] += a; cell[k + 2] += b; }
      if (c < 10) { nz[lb * 3]++; nz[lb * 3 + 1] += a; nz[lb * 3 + 2] += b; }
    }
    const q = (v, qs) => { const s = Float64Array.from(v).sort(); return qs.map(x => s[Math.min(s.length - 1, Math.floor(x * (s.length - 1)))]); };
    for (const v of q(L, QS)) f.push(v / 100);
    for (const v of q(C, CQ)) f.push(v / 50);
    for (let k = 0; k < 60; k++) f.push(cell[k * 3] / n);
    for (let k = 0; k < 60; k++) f.push(cell[k * 3] > 0 ? cell[k * 3 + 1] / Math.max(cell[k * 3], 1) / 50 : 0);
    for (let k = 0; k < 60; k++) f.push(cell[k * 3] > 0 ? cell[k * 3 + 2] / Math.max(cell[k * 3], 1) / 50 : 0);
    for (let z = 0; z < 5; z++) f.push(nz[z * 3] / n);
    for (let z = 0; z < 5; z++) f.push(nz[z * 3] > 0 ? nz[z * 3 + 1] / Math.max(nz[z * 3], 1) / 10 : 0);
    for (let z = 0; z < 5; z++) f.push(nz[z * 3] > 0 ? nz[z * 3 + 2] / Math.max(nz[z * 3], 1) / 10 : 0);
    for (let z = 0; z < 5; z++) f.push(cnt[z] / n);
    return f;
  }

  // ---- model: features -> look as a G^3 table of Lab values at sRGB grid points ----
  function predict(feat) {
    let a = feat.map((v, i) => (v - M.mu[i]) / M.sd[i]);
    for (let l = 0; l < M.W.length; l++) {
      const W = M.W[l], b = M.b[l], o = Float64Array.from(b);
      for (let i = 0; i < a.length; i++) { const ai = a[i]; if (!ai) continue; const row = W[i]; for (let j = 0; j < o.length; j++) o[j] += ai * row[j]; }
      if (l < M.W.length - 1) for (let j = 0; j < o.length; j++) if (o[j] < 0) o[j] *= .05;
      a = o;
    }
    const G = M.grid, lab = new Float64Array(G * G * G * 3);
    for (let r = 0, n = 0; r < G; r++) for (let g = 0; g < G; g++) for (let b = 0; b < G; b++, n++) {
      const l0 = E().rgb2lab(r / (G - 1), g / (G - 1), b / (G - 1));
      for (let c = 0; c < 3; c++) lab[n * 3 + c] = l0[c] + M.scale * a[n * 3 + c];
    }
    return lab;
  }
  // where the table sends a blank-render colour, at strength k (0 = unchanged, 1 = full look)
  function tableAt(T, rgb, k = 1) {
    const G = M.grid, S = G - 1, f = rgb.map(v => clamp(v, 0, 1) * S), i = f.map(v => Math.min(S - 1, Math.floor(v))), t = f.map((v, j) => v - i[j]), o = [0, 0, 0];
    for (let dr = 0; dr < 2; dr++) for (let dg = 0; dg < 2; dg++) for (let db = 0; db < 2; db++) {
      const w = (dr ? t[0] : 1 - t[0]) * (dg ? t[1] : 1 - t[1]) * (db ? t[2] : 1 - t[2]), n = ((i[0] + dr) * G + i[1] + dg) * G + i[2] + db;
      for (let c = 0; c < 3; c++) o[c] += w * T[n * 3 + c];
    }
    if (k === 1) return o;
    const l0 = E().rgb2lab(rgb[0], rgb[1], rgb[2]); return o.map((v, c) => l0[c] + k * (v - l0[c]));
  }

  // representative colours of the photo: Lab grid bins, weighted by pixel count
  function reps(lab, max = 140) {
    const bins = new Map();
    for (const p of lab) {
      const key = `${Math.round(p[0] / 7)},${Math.round(p[1] / 8)},${Math.round(p[2] / 8)}`;
      let e = bins.get(key); if (!e) bins.set(key, e = {n: 0, L: 0, a: 0, b: 0});
      e.n++; e.L += p[0]; e.a += p[1]; e.b += p[2];
    }
    const all = [...bins.values()].sort((x, y) => y.n - x.n).slice(0, max), tot = all.reduce((s, e) => s + e.n, 0);
    return all.map(e => ({rgb: E().lab2rgb(e.L / e.n, e.a / e.n, e.b / e.n).map(v => clamp(v, 0, 1)), w: e.n / tot}));
  }
  function gridReps(G = 7) {  // no photo: spread over every colour
    const out = []; for (let r = 0; r < G; r++) for (let g = 0; g < G; g++) for (let b = 0; b < G; b++) out.push({rgb: [r, g, b].map(v => v / (G - 1)), w: 1 / G ** 3});
    return out;
  }

  // ---- slider fit: NP3 sliders whose look sends each rep to its target ----
  const CX = [0, 40, 80, 128, 176, 216, 255];
  function params() {
    const P = CX.map((x, i) => ({k: "curve", i, lo: 0, hi: 255})); P.push({k: "sat", lo: -100, hi: 100});
    for (const b of E().BANDS) for (const c of ["hue", "chroma", "bright"]) P.push({k: `bl_${b}_${c}`, lo: -100, hi: 100});
    for (const z of ["shadow", "mid", "high"]) { P.push({k: `gr_${z}_hue`, lo: 0, hi: 359, wrap: true}); P.push({k: `gr_${z}_chroma`, lo: 0, hi: 100}); P.push({k: `gr_${z}_bright`, lo: -100, hi: 100}); }
    return P;
  }
  const RESET = st => { const o = Object.assign({}, st); for (const p of params()) if (p.k !== "curve") o[p.k] = 0; o.gr_blend = st.gr_blend ?? 50; o.gr_balance = 0; return o; };
  function toState(P, v, base) {
    const st = Object.assign({}, base); st.curve = CX.map((x, i) => [x, Math.round(v[i])]);
    P.forEach((p, i) => { if (p.k !== "curve") st[p.k] = Math.round(v[i]); });
    return st;
  }
  function curveInit(target) {  // the grey axis of the table gives a starting curve
    return CX.map(x => { const g = x / 255, t = target([g, g, g])[0];
      let lo = 0, hi = 1; for (let it = 0; it < 30; it++) { const m = (lo + hi) / 2; if (E().rgb2lab(m, m, m)[0] < t) lo = m; else hi = m; }
      return clamp(Math.round((lo + hi) / 2 * 255), 0, 255); }).map((y, i, a) => i ? Math.max(y, a[i - 1]) : y);
  }
  function fit(R, base, o = {}) {
    const em = E(), P = params(), tl = R.map(r => r.target), src = R.map(r => r.rgb), lam = o.lam ?? .004, t0 = Date.now();
    let v = P.map(p => p.k === "curve" ? CX[p.i] : 0), evals = 0;
    if (o.curve) o.curve.forEach((y, i) => v[i] = y);
    const cost = (vv, net) => {
      evals++; const s = em.settings(toState(P, vv, base)), out = em.colorsOf(s, src, {net}); let e = 0;
      for (let i = 0; i < R.length; i++) e += R[i].w * em.dE00(em.rgb2lab(out[i][0], out[i][1], out[i][2]), tl[i]);
      let pen = 0; P.forEach((p, i) => { if (p.k === "curve") pen += Math.abs(vv[i] - CX[p.i]) * .3; else if (!p.wrap) pen += Math.abs(vv[i]); });
      return e + lam * pen / 10;
    };
    const plan = !o.fast ? [[[32, 16, 8], false], [[4, 2, 1], o.net !== false]] : [[[32, 16, 8, 4, 2], false], [[2, 1], o.net !== false]];
    for (const [steps, net] of plan) {
      let fc = cost(v, net);
      for (const step of steps) for (let it = 0, moved = true; moved && it < 8; it++) {
        moved = false;
        for (let i = 0; i < P.length; i++) {
          const p = P[i];
          if (p.wrap && !v[i + 1]) continue;  // a grading hue only matters with some chroma
          for (const d of [step, -step]) {
            const w = v.slice(); w[i] = p.wrap ? mod(w[i] + d * 3, 360) : clamp(w[i] + d, p.lo, p.hi); if (w[i] === v[i]) continue;
            if (p.k === "curve" && ((p.i > 0 && w[i] < w[i - 1]) || (p.i < CX.length - 1 && w[i] > w[i + 1]))) continue;  // keep it rising
            const fv = cost(w, net);
            if (fv < fc - 1e-7) { v = w; fc = fv; moved = true; break; }
          }
        }
      }
    }
    const st = toState(P, v, base), outs = em.colorsOf(em.settings(st), src); let after = 0;
    R.forEach((r, i) => after += r.w * em.dE00(em.rgb2lab(...outs[i]), tl[i]));
    return {state: st, evals, ms: Date.now() - t0, after};
  }

  // refPx: reference image bytes (RGBA unless o.refCh); photoPx: this photo's blank render bytes or null; base: current state
  function analyze(refPx, o = {}) { return predict(features(labOf(refPx, o.refCh ?? 4))); }
  function build(T, photoPx, base = {}, o = {}) {
    const k = o.strength ?? 1, target = rgb => tableAt(T, rgb, k);
    // this photo's colours, plus a share of every colour so the NP3 still behaves on photos that have what this one lacks
    const spread = o.spread ?? .2, own = photoPx ? reps(labOf(photoPx, o.ch ?? 4, 30000)) : [];
    const R = (own.length ? own.map(r => (r.w *= 1 - spread, r)).concat(gridReps(4).map(r => (r.w *= spread, r))) : gridReps()).map(r => Object.assign(r, {target: target(r.rgb)}));
    let move = 0; R.forEach(r => move += r.w * E().dE00(E().rgb2lab(...r.rgb), r.target));
    return Object.assign(fit(R, RESET(base), Object.assign({curve: curveInit(target)}, o)), {move, reps: R.length});
  }
  // ---- same scene: line the reference up with the photo, pair colours pixel by pixel, fit the sliders to the pairs ----
  // images are {d: bytes, w, h, ch: 4 (RGBA) or 3}
  function shrink(im, side) {  // area-average to `side` px on the long edge; returns {w, h, rgb: Float32Array (0..1), L: Float32Array (L*/100)}
    const f = Math.max(1, Math.max(im.w, im.h) / side), w = Math.max(4, Math.round(im.w / f)), h = Math.max(4, Math.round(im.h / f)), ch = im.ch || 4;
    const rgb = new Float32Array(w * h * 3), L = new Float32Array(w * h), fx = im.w / w, fy = im.h / h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx)), y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const p = (yy * im.w + xx) * ch; r += im.d[p]; g += im.d[p + 1]; b += im.d[p + 2]; n++; }
      const k = y * w + x; rgb[k * 3] = r / n / 255; rgb[k * 3 + 1] = g / n / 255; rgb[k * 3 + 2] = b / n / 255;
      L[k] = E().rgb2lab(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2])[0] / 100;
    }
    return {w, h, rgb, L};
  }
  function half(m) {  // {w, h, L} -> half size
    const w = Math.max(2, m.w >> 1), h = Math.max(2, m.h >> 1), L = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = (2 * y) * m.w + 2 * x, b = Math.min(m.h - 1, 2 * y + 1) * m.w + 2 * x, xr = Math.min(1, m.w - 1 - 2 * x);
      L[y * w + x] = (m.L[a] + m.L[a + xr] + m.L[b] + m.L[b + xr]) / 4;
    }
    return {w, h, L};
  }
  const bil = (v, w, h, x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0, i = y0 * w + x0;
    return (v[i] * (1 - tx) + v[i + 1] * tx) * (1 - ty) + (v[i + w] * (1 - tx) + v[i + w + 1] * tx) * ty;
  };
  function gradMag(m) {
    const g = new Float32Array(m.w * m.h);
    for (let y = 1; y < m.h - 1; y++) for (let x = 1; x < m.w - 1; x++) { const i = y * m.w + x; g[i] = Math.hypot(m.L[i + 1] - m.L[i - 1], m.L[i + m.w] - m.L[i - m.w]); }
    return g;
  }
  // coarse search: p_ref = s * p_photo + t over scales and shifts, scored by correlation of edge strength
  function coarse(P, R) {
    const gp = gradMag(P), gr = gradMag(R); let best = {cc: -2};
    for (let k = 0; k <= 20; k++) {
      const s = Math.exp(Math.log(.4) + k / 20 * Math.log(2.5 / .4));
      for (let ty = -s * P.h * .7; ty <= R.h - s * P.h * .3; ty += 1) for (let tx = -s * P.w * .7; tx <= R.w - s * P.w * .3; tx += 1) {
        let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
        for (let y = 1; y < P.h - 1; y++) { const v = s * y + ty; if (v < 1 || v > R.h - 2) continue;
          for (let x = 1; x < P.w - 1; x++) { const u = s * x + tx; if (u < 1 || u > R.w - 2) continue;
            const a = gp[y * P.w + x], b = gr[Math.round(v) * R.w + Math.round(u)]; n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; } }
        if (n < .3 * P.w * P.h) continue;
        const cc = (sab - sa * sb / n) / Math.sqrt(Math.max(1e-12, (saa - sa * sa / n) * (sbb - sb * sb / n)));
        if (cc > best.cc) best = {cc, A: [s, 0, 0, s], t: [tx, ty]};
      }
    }
    return best;
  }
  function solve6(H, g) {  // Gaussian elimination, H 6x6 (row-major array), g 6
    const n = 6, M = H.map((v, i) => v), b = g.slice();
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r;
      if (Math.abs(M[p * n + c]) < 1e-12) return null;
      for (let k = 0; k < n; k++) [M[c * n + k], M[p * n + k]] = [M[p * n + k], M[c * n + k]]; [b[c], b[p]] = [b[p], b[c]];
      for (let r = c + 1; r < n; r++) { const f = M[r * n + c] / M[c * n + c]; for (let k = c; k < n; k++) M[r * n + k] -= f * M[c * n + k]; b[r] -= f * b[c]; }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) { let v = b[r]; for (let k = r + 1; k < n; k++) v -= M[r * n + k] * x[k]; x[r] = v / M[r * n + r]; }
    return x;
  }
  // enhanced correlation coefficient (Evangelidis & Psarakis): affine warp, invariant to brightness/contrast changes
  function ecc(P, R, A, t, iters = 40) {
    const Ix = new Float32Array(R.w * R.h), Iy = new Float32Array(R.w * R.h);
    for (let y = 1; y < R.h - 1; y++) for (let x = 1; x < R.w - 1; x++) { const i = y * R.w + x; Ix[i] = (R.L[i + 1] - R.L[i - 1]) / 2; Iy[i] = (R.L[i + R.w] - R.L[i - R.w]) / 2; }
    let p = [A[0], A[1], A[2], A[3], t[0], t[1]], cc = -1, n = 0;
    for (let it = 0; it < iters; it++) {
      const T = [], I = [], G = [];
      for (let y = 2; y < P.h - 2; y++) for (let x = 2; x < P.w - 2; x++) {
        const u = p[0] * x + p[1] * y + p[4], v = p[2] * x + p[3] * y + p[5];
        if (u < 1 || v < 1 || u > R.w - 2 || v > R.h - 2) continue;
        const gx = bil(Ix, R.w, R.h, u, v), gy = bil(Iy, R.w, R.h, u, v);
        T.push(P.L[y * P.w + x]); I.push(bil(R.L, R.w, R.h, u, v)); G.push([gx * x, gx * y, gy * x, gy * y, gx, gy]);
      }
      n = T.length; if (n < 50) return {cc: -1};
      const mt = T.reduce((a, b) => a + b, 0) / n, mi = I.reduce((a, b) => a + b, 0) / n;
      const H = new Array(36).fill(0), gt = new Array(6).fill(0), gi = new Array(6).fill(0); let tt = 0, ii = 0, ti = 0;
      for (let k = 0; k < n; k++) {
        const a = T[k] - mt, b = I[k] - mi, g = G[k]; tt += a * a; ii += b * b; ti += a * b;
        for (let r = 0; r < 6; r++) { gt[r] += g[r] * a; gi[r] += g[r] * b; for (let c = r; c < 6; c++) H[r * 6 + c] += g[r] * g[c]; }
      }
      for (let r = 0; r < 6; r++) for (let c = 0; c < r; c++) H[r * 6 + c] = H[c * 6 + r];
      cc = ti / Math.sqrt(Math.max(1e-12, tt * ii));
      const Hgi = solve6(H, gi), Hgt = solve6(H, gt); if (!Hgi || !Hgt) break;
      const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), ln = ii - dot(gi, Hgi), ld = ti - dot(gt, Hgi);
      if (ld <= 0) break;
      const lam = ln / ld, e = gt.map((v, r) => lam * v - gi[r]), dp = solve6(H, e); if (!dp) break;
      p = p.map((v, i) => v + dp[i]);
      if (Math.hypot(dp[4], dp[5]) < .01 && Math.hypot(dp[0], dp[1], dp[2], dp[3]) < 1e-4) break;
    }
    return {cc, A: p.slice(0, 4), t: [p[4], p[5]], n};
  }
  function align(photo, ref, side = 400) {
    const P0 = shrink(photo, side), R0 = shrink(ref, side), Ps = [P0], Rs = [R0];
    for (let k = 1; k <= 4; k++) { Ps.push(half(Ps[k - 1])); Rs.push(half(Rs[k - 1])); }
    const sc = k => [Ps[k].w / P0.w, Rs[k].w / R0.w];  // level k coordinates vs level 0
    let c = coarse(Ps[4], Rs[4]); if (!(c.cc > -2)) return {ok: false, cc: -1, P0, R0};
    // level 4 -> level 0 warp: p_ref0 = A p_ph0 + t with A scaled by the ratio of image scales
    const lift = (A, t, from, to) => { const [pf, rf] = sc(from), [pt, rt] = sc(to), a = (rt / rf) / (pt / pf), b = rt / rf; return {A: A.map(v => v * a), t: t.map(v => v * b)}; };
    let cur = {A: c.A, t: c.t}, lv = 4, cc = c.cc;
    for (const k of [3, 2, 1, 0]) {
      cur = lift(cur.A, cur.t, lv, k); lv = k;
      const r = ecc(Ps[k], Rs[k], cur.A, cur.t, k ? 25 : 40);
      if (r.cc > -1) { cur = {A: r.A, t: r.t}; cc = r.cc; }
    }
    let cover = 0; for (let y = 0; y < P0.h; y++) for (let x = 0; x < P0.w; x++) { const u = cur.A[0] * x + cur.A[1] * y + cur.t[0], v = cur.A[2] * x + cur.A[3] * y + cur.t[1]; if (u >= 0 && v >= 0 && u <= R0.w - 2 && v <= R0.h - 2) cover++; }
    const overlap = cover / (P0.w * P0.h);
    return {ok: cc > .6 && overlap > .35, cc, overlap, A: cur.A, t: cur.t, P0, R0, coarseCC: c.cc};
  }
  const linv = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, encv = v => v <= .0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - .055;
  // colour pairs from an alignment: photo blank colour -> reference colour, skipping edges and clipped areas
  function pairs(al, o = {}) {
    const {P0, R0, A, t} = al;
    if (!R0.rgbC) R0.rgbC = [0, 1, 2].map(c => { const a = new Float32Array(R0.w * R0.h); for (let i = 0; i < a.length; i++) a[i] = R0.rgb[i * 3 + c]; return a; });
    const g = gradMag(P0), gs = Float32Array.from(g).sort(), gcut = gs[Math.floor(gs.length * .7)], out = [];
    for (let y = 2; y < P0.h - 2; y++) for (let x = 2; x < P0.w - 2; x++) {
      const i = y * P0.w + x; if (g[i] > gcut) continue;
      const u = A[0] * x + A[1] * y + t[0], v = A[2] * x + A[3] * y + t[1]; if (u < 1 || v < 1 || u > R0.w - 2 || v > R0.h - 2) continue;
      const a = [P0.rgb[i * 3], P0.rgb[i * 3 + 1], P0.rgb[i * 3 + 2]], b = [0, 1, 2].map(c => bil(R0.rgbC[c], R0.w, R0.h, u, v));
      if (Math.max(...a) > .985 || Math.max(...b) > .985 || Math.max(...a) < .012 || Math.max(...b) < .012) continue;
      out.push([a, b, i]);
    }
    let ev = 0;
    if (o.matchExposure) {  // optional: the cameras may have metered differently: take out one overall exposure difference
      const r = out.map(([a, b]) => { const ya = .2126 * linv(a[0]) + .7152 * linv(a[1]) + .0722 * linv(a[2]), yb = .2126 * linv(b[0]) + .7152 * linv(b[1]) + .0722 * linv(b[2]); return ya > .03 && ya < .6 ? Math.log2(yb / Math.max(ya, 1e-4)) : NaN; }).filter(v => isFinite(v)).sort((p, q) => p - q);
      ev = r.length ? r[r.length >> 1] : 0; const k = 2 ** -ev;
      for (const q of out) q[1] = q[1].map(v => clamp(encv(linv(v) * k), 0, 1));
    }
    return {pairs: out, ev};
  }
  // one same-scene pair -> matched colours: blank colour, the reference's colour there (median), weight, pixel indices
  function scenePairs(photo, ref, o = {}) {
    const t0 = Date.now(), al = align(photo, ref, o.side || 400);
    if (!al.ok && !o.force) return {ok: false, cc: al.cc, overlap: al.overlap};
    const {pairs: pr, ev} = pairs(al, o), bins = new Map();
    for (const [a, b, i] of pr) {
      const la = E().rgb2lab(a[0], a[1], a[2]), key = `${Math.round(la[0] / 6)},${Math.round(la[1] / 7)},${Math.round(la[2] / 7)}`;
      let e = bins.get(key); if (!e) bins.set(key, e = {n: 0, rgb: [0, 0, 0], ref: [], idx: []});
      e.n++; for (let c = 0; c < 3; c++) e.rgb[c] += a[c]; e.ref.push(E().rgb2lab(b[0], b[1], b[2])); e.idx.push(i);
    }
    const med = v => { const s = Float64Array.from(v).sort(); return s[s.length >> 1]; };
    const own = [...bins.values()].filter(e => e.n >= 3).sort((p, q) => q.n - p.n).slice(0, o.maxReps || 150), tot = own.reduce((s, e) => s + e.n, 0);
    const sm = shrink(ref, 160), table = o.table || predict(features(Array.from({length: sm.w * sm.h}, (_, i) => E().rgb2lab(sm.rgb[i * 3], sm.rgb[i * 3 + 1], sm.rgb[i * 3 + 2]))));
    return {ok: true, cc: al.cc, overlap: al.overlap, ev, pairs: pr.length, table, size: [al.P0.w, al.P0.h], ms: Date.now() - t0,
      bins: own.map(e => ({rgb: e.rgb.map(v => v / e.n), w: e.n / tot, target: [0, 1, 2].map(c => med(e.ref.map(l => l[c]))), idx: e.idx}))};
  }
  // fit the sliders to one or more same-scene pairs (each pair counts equally); colours none of them has come from
  // the style model's guess, corrected by how wrong it was on nearby colours the pairs do have
  function fitScenes(list, base = {}, o = {}) {
    const t0 = Date.now(), spread = o.spread ?? .15, sig = o.sigma ?? 25, k = o.strength ?? 1, T = o.table || list[0].table;
    const mine = list.flatMap(sp => sp.bins.map(b => ({rgb: b.rgb, w: (1 - spread) * b.w / list.length, target: b.target})));
    const anchor = mine.map(r => ({lab: E().rgb2lab(...r.rgb), d: r.target.map((v, c) => v - tableAt(T, r.rgb, 1)[c]), w: r.w}));
    const R = mine.concat(gridReps(o.grid || 4).map(r => {
      const g = E().rgb2lab(...r.rgb), st = tableAt(T, r.rgb, 1); let ws = 0; const cor = [0, 0, 0];
      if (o.propagate !== false) for (const a of anchor) { const q = a.w * Math.exp(-((g[0] - a.lab[0]) ** 2 + (g[1] - a.lab[1]) ** 2 + (g[2] - a.lab[2]) ** 2) / (2 * sig * sig)); ws += q; for (let c = 0; c < 3; c++) cor[c] += q * a.d[c]; }
      const f = ws / (ws + (o.prior ?? .002));  // how much nearby evidence there is
      return Object.assign(r, {w: r.w * spread, target: st.map((v, c) => v + (ws ? f * cor[c] / ws : 0))});
    }));
    if (k !== 1) R.forEach(r => { const l0 = E().rgb2lab(...r.rgb); r.target = r.target.map((v, c) => l0[c] + k * (v - l0[c])); });
    let move = 0; R.forEach(r => move += r.w * E().dE00(E().rgb2lab(...r.rgb), r.target));
    const res = fit(R, RESET(base), Object.assign({curve: curveInit(rgb => tableAt(T, rgb, k))}, o));
    return Object.assign(res, {mode: "scene", move, reps: mine.length, totalMs: Date.now() - t0});
  }
  function sameScene(photo, ref, base = {}, o = {}) {
    const sp = scenePairs(photo, ref, o);
    if (!sp.ok) return {mode: "style", cc: sp.cc, overlap: sp.overlap};
    return Object.assign(fitScenes([sp], base, o), {cc: sp.cc, overlap: sp.overlap, ev: sp.ev, pairs: sp.pairs, pair: sp});
  }

  function fromReference(photoPx, refPx, o = {}) { return build(analyze(refPx, o), photoPx, o.base || {}, o); }
  function init(model) {  // weights come packed as little-endian float32 (base64), W[l] row-major [in][out]
    if (model.W64) {
      const f32 = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Float32Array(u.buffer); };
      const sz = model.sizes;
      model.W = model.W64.map((s, l) => { const a = f32(s), rows = []; for (let i = 0; i < sz[l]; i++) rows.push(a.subarray(i * sz[l + 1], (i + 1) * sz[l + 1])); return rows; });
      model.b = model.b64.map(f32); delete model.W64; delete model.b64;
    }
    M = model;
  }
  async function load(url = "lookref_model.json") { if (!M) init(await (await fetch(url)).json()); }
  return {load, init, ready: () => !!M, features, analyze, build, fromReference, tableAt, labOf, align, pairs, sameScene, scenePairs, fitScenes};
})();
if (typeof module !== "undefined") module.exports = LOOKREF;
