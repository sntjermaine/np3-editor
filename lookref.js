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
    for (const [steps, net] of [[[32, 16, 8], false], [[4, 2, 1], o.net !== false]]) {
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
  return {load, init, ready: () => !!M, features, analyze, build, fromReference, tableAt, labOf};
})();
if (typeof module !== "undefined") module.exports = LOOKREF;
