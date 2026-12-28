// Picture Control emulator for the browser: a line-for-line port of emu.py (physics model) plus the correction net
// from tools/fit_nn.py. lookLUT(state) returns the whole look as an N^3 sRGB table that maps the blank Flexible Color
// render to the look (index ((r*N+g)*N+b)*3). Keep this file in step with emu.py and fit_nn.features().
"use strict";
const EMU = (() => {
  const BANDS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta"], ZONES = ["shadow", "mid", "high"];
  const KN = [0, .125, .25, .375, .5, .625, .75, .875, 1], BAK = [-100, -50, 0, 50, 100], BLK = [0, 25, 50, 75, 100];
  const CURVE_X = [0, 32, 64, 128, 192, 224, 255].map(v => v / 255);
  let P = null, NET = null;

  // ---- colour maths (same constants as emu.py / np3lib) ----
  const lin = v => v <= .04045 ? v / 12.92 : Math.pow((Math.max(v, 0) + .055) / 1.055, 2.4);
  const enc = v => v <= .0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - .055;
  const M = [[.4124564, .3575761, .1804375], [.2126729, .7151522, .072175], [.0193339, .119192, .9503041]];
  const WP = [.95047, 1, 1.08883];
  const MI = (() => {  // inverse of M
    const [a, b, c] = M[0], [d, e, f] = M[1], [g, h, i] = M[2], A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    return [[A / det, -(b * i - c * h) / det, (b * f - c * e) / det], [B / det, (a * i - c * g) / det, -(a * f - c * d) / det], [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]];
  })();
  function rgb2lab(r, g, b) {
    r = lin(r); g = lin(g); b = lin(b);
    const f = t => t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29;
    const x = f((M[0][0] * r + M[0][1] * g + M[0][2] * b) / WP[0]), y = f(M[1][0] * r + M[1][1] * g + M[1][2] * b), z = f((M[2][0] * r + M[2][1] * g + M[2][2] * b) / WP[2]);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }
  function lab2rgb(L, a, b) {
    const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
    const fi = t => t > 6 / 29 ? t * t * t : 3 * (6 / 29) ** 2 * (t - 4 / 29);
    const x = fi(fx) * WP[0], y = fi(fy), z = fi(fz) * WP[2];
    return [enc(MI[0][0] * x + MI[0][1] * y + MI[0][2] * z), enc(MI[1][0] * x + MI[1][1] * y + MI[1][2] * z), enc(MI[2][0] * x + MI[2][1] * y + MI[2][2] * z)];
  }
  const smooth = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / Math.max(b - a, 1e-6))); return t * t * (3 - 2 * t); };
  const interp = (x, xs, ys) => {
    if (x <= xs[0]) return ys[0]; const n = xs.length; if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (xs[i + 1] < x) i++; return ys[i] + (ys[i + 1] - ys[i]) * (x - xs[i]) / (xs[i + 1] - xs[i]);
  };
  const four = (c, hue) => { const r = hue * Math.PI / 180; return c[0] + c[1] * Math.cos(r) + c[2] * Math.sin(r) + c[3] * Math.cos(2 * r) + c[4] * Math.sin(2 * r); };
  function rows(T, nz, nk, v, knots) {  // T flat (zones, nk, 9) -> (zones, 9) at setting v
    v = Math.min(knots[knots.length - 1], Math.max(knots[0], v));
    let i = 0; while (i < knots.length - 2 && v >= knots[i + 1]) i++;
    const f = (v - knots[i]) / (knots[i + 1] - knots[i]), out = [];
    for (let z = 0; z < nz; z++) { const r = []; for (let k = 0; k < 9; k++) r.push(T[(z * nk + i) * 9 + k] * (1 - f) + T[(z * nk + i + 1) * 9 + k] * f); out.push(r); }
    return out;
  }

  // ---- settings ----
  function pchip(xs, ys, t) {
    const n = xs.length, h = [], d = [], m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) { h.push(xs[i + 1] - xs[i]); d.push((ys[i + 1] - ys[i]) / h[i]); }
    if (n === 2) { m[0] = m[1] = d[0]; }
    else {
      for (let i = 1; i < n - 1; i++) if (d[i - 1] * d[i] > 0) { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
      const end = (h0, h1, d0, d1) => { const v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1); if (Math.sign(v) !== Math.sign(d0)) return 0; if (Math.sign(d0) !== Math.sign(d1) && Math.abs(v) > Math.abs(3 * d0)) return 3 * d0; return v; };
      m[0] = end(h[0], h[1], d[0], d[1]); m[n - 1] = end(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
    }
    const tc = Math.min(xs[n - 1], Math.max(xs[0], t)); let i = 0; while (i < n - 2 && tc >= xs[i + 1]) i++;
    const s = (tc - xs[i]) / h[i];
    return (2 * s ** 3 - 3 * s ** 2 + 1) * ys[i] + (s ** 3 - 2 * s ** 2 + s) * h[i] * m[i] + (-2 * s ** 3 + 3 * s ** 2) * ys[i + 1] + (s ** 3 - s ** 2) * h[i] * m[i + 1];
  }
  function settings(st) {
    const g = (k, d = 0) => (st[k] === undefined || st[k] === null ? d : +st[k]);
    const bl = BANDS.map(b => ["hue", "chroma", "bright"].map(k => g(`bl_${b}_${k}`)));
    const gr = ZONES.map(z => [g(`gr_${z}_hue`), g(`gr_${z}_chroma`), g(`gr_${z}_bright`)]);
    const map = new Map(); for (const [a, b] of (st.curve || [[0, 0], [255, 255]])) map.set(Math.round(a), Math.round(b));
    const pts = [...map.entries()].sort((p, q) => p[0] - q[0]);
    const lut = new Float64Array(257);
    for (let i = 0; i < 257; i++) lut[i] = pts.length > 1 ? Math.min(1, Math.max(0, pchip(pts.map(p => p[0] / 255), pts.map(p => p[1] / 255), i / 256))) : i / 256;
    return {bl, gr, sat: g("sat"), blend: g("gr_blend", 50), bal: g("gr_balance"), lut};
  }
  const curveS = (lut, v) => { v = Math.min(1, Math.max(0, v)) * 256; const k = Math.min(255, Math.floor(v)); return lut[k] + (lut[k + 1] - lut[k]) * (v - k); };

  // ---- physics model: one pixel, returns Lab ----
  function prepare(s) {
    const p = P, rbAll = [];
    for (let z = 0; z < 3; z++) for (let k = 0; k < 5; k++) for (let j = 0; j < 9; j++)
      rbAll.push(k === 2 ? 1 : p.g_rb[(z * 4 + (k < 2 ? k : k - 1)) * 9 + j]);
    const rbl = rows(rbAll, 3, 5, s.blend, BLK);
    const tw = rows(p.g_tw, 3, 5, s.bal, BAK).map((r, z) => r.map((v, j) => v * rbl[z][j]));
    const bw = rows(p.g_bw, 3, 5, s.bal, BAK).map((r, z) => r.map((v, j) => v * rbl[z][j]));
    const zones = s.gr.map(([hue, ch, br], zi) => ({
      ch, br, cw: ch ? Math.pow(ch / 100, p.g_cp) : 0, ang: (hue + four(p.g_ang, hue)) * Math.PI / 180,
      mag: four(p.g_mag, hue), dl: four(p.g_dl, hue), bg: br * 0.16 * (br > 0 ? 1 : p.g_bneg[zi]), tw: tw[zi], bw: bw[zi]}));
    const order = [...Array(8).keys()].sort((a, b) => ((p.b_ctr[a] % 360) + 360) % 360 - ((p.b_ctr[b] % 360) + 360) % 360);
    const ctr = order.map(i => ((p.b_ctr[i] % 360) + 360) % 360);
    const bands = order.map((oi, i) => {
      const [hv, cv, bv] = s.bl[oi];
      return {hv, cv, bv, lo: ctr[(i + 7) % 8], mid: ctr[i], hi: ctr[(i + 1) % 8],
        kh: hv > 0 ? p.b_khp[oi] : p.b_khn[oi], kc: cv > 0 ? p.b_kcp[oi] : p.b_kcn[oi], kl: bv > 0 ? p.b_klp[oi] : p.b_kln[oi]};
    }).filter(b => b.hv || b.cv || b.bv);
    const u = s.sat / 100, satMul = Math.max(0, 1 + (u > 0 ? p.s_pos * u + p.s_pos2 * u * u : p.s_neg * u));
    return {zones, bands, satMul, anyGrade: s.gr.some(z => z[1] || z[2])};
  }
  const mod = (x, m) => ((x % m) + m) % m;
  function pixel(r, g, b, s, pr) {
    const p = P, t = rgb2lab(r, g, b)[0] / 100;
    // 1. tone curve
    const lr = lin(r), lg = lin(g), lb = lin(b), Y = .2126 * lr + .7152 * lg + .0722 * lb;
    const k = Y > 1e-5 ? lin(curveS(s.lut, enc(Y))) / Math.max(Y, 1e-5) : 1, c = p.curve_pc;
    r = c * curveS(s.lut, r) + (1 - c) * enc(Math.min(1, lr * k));
    g = c * curveS(s.lut, g) + (1 - c) * enc(Math.min(1, lg * k));
    b = c * curveS(s.lut, b) + (1 - c) * enc(Math.min(1, lb * k));
    let [L, A, B] = rgb2lab(r, g, b);
    // 2. grading
    if (pr.anyGrade) {
      const C0 = Math.hypot(A, B), prot = 1 - p.g_cd * smooth(C0, p.g_ca, p.g_ca + Math.abs(p.g_cw));
      let dL = 0, da = 0, db = 0;
      for (const z of pr.zones) {
        if (z.ch) { const w = interp(t, KN, z.tw) * z.cw; da += w * prot * z.mag * Math.cos(z.ang); db += w * prot * z.mag * Math.sin(z.ang); dL += w * z.dl; }
        if (z.br) dL += interp(t, KN, z.bw) * z.bg;
      }
      L += dL; A += da; B += db;
    }
    // 3. saturation
    let C = Math.hypot(A, B) * pr.satMul, h = mod(Math.atan2(B, A) * 180 / Math.PI, 360);
    if (pr.stopBeforeBlender) return [L, C, h];
    // 4. blender
    if (pr.bands.length) {
      const prot = smooth(C, p.b_c0, p.b_c0 + Math.abs(p.b_c1)); let dh = 0, cm = 0, neg = 0, dl = 0;
      for (const bd of pr.bands) {
        const up = mod(h - bd.lo, 360), su = mod(bd.mid - bd.lo, 360), dn = mod(bd.hi - h, 360), sd = mod(bd.hi - bd.mid, 360);
        const w = up <= su ? up / Math.max(su, 1e-6) : dn <= sd ? dn / Math.max(sd, 1e-6) : 0;
        dh += w * bd.hv * bd.kh; dl += w * bd.bv * bd.kl;
        if (bd.cv > 0) cm += w * bd.cv / 100 * bd.kc; else if (bd.cv < 0) neg += w * Math.pow(-bd.cv / 100, Math.abs(bd.kc));  // -100 empties the band
      }
      h += prot * dh; C *= Math.max(0, 1 + prot * cm) * Math.max(0, 1 - neg); L += prot * dl;
    }
    const hr = h * Math.PI / 180;
    const o = lab2rgb(L, C * Math.cos(hr), C * Math.sin(hr));  // clip to sRGB like emu.py, return its Lab
    return rgb2lab(Math.min(1, Math.max(0, o[0])), Math.min(1, Math.max(0, o[1])), Math.min(1, Math.max(0, o[2])));
  }

  // ---- correction net (fit_nn.features) ----
  function globalFeatures(s) {
    const g = [];
    for (const row of s.bl) for (const v of row) g.push(v / 100);
    g.push(s.sat / 100);
    for (const [hue, ch, br] of s.gr) { const r = hue * Math.PI / 180; g.push(ch / 100 * Math.cos(r), ch / 100 * Math.sin(r), br / 100); }
    g.push(s.blend / 100 - .5, s.bal / 100);
    for (const x of CURVE_X) g.push(curveS(s.lut, x * 256 / 256) - x);
    return g;
  }
  function netForward(x) {
    let a = x;
    for (let l = 0; l < NET.W.length; l++) {
      const W = NET.W[l], b = NET.b[l], nin = a.length, nout = b.length, o = new Float64Array(nout);
      for (let j = 0; j < nout; j++) o[j] = b[j];
      for (let i = 0; i < nin; i++) { const ai = a[i]; if (!ai) continue; const row = W[i]; for (let j = 0; j < nout; j++) o[j] += ai * row[j]; }
      if (l < NET.W.length - 1) for (let j = 0; j < nout; j++) if (o[j] < 0) o[j] *= .05;
      a = o;
    }
    return a;
  }

  // ---- the whole look as a LUT ----
  function lookLUT(st, opts = {}) {
    const N = opts.n || 17, s = settings(st), pr = prepare(s), out = new Float32Array(N * N * N * 3);
    const useNet = NET && opts.net !== false, glob = useNet ? globalFeatures(s) : null, nIn = useNet ? NET.sizes[0] : 0;
    const x = useNet ? new Float64Array(nIn) : null;
    if (useNet) for (let j = 0; j < glob.length; j++) x[10 + j] = glob[j];
    for (let ri = 0, n = 0; ri < N; ri++) for (let gi = 0; gi < N; gi++) for (let bi = 0; bi < N; bi++, n++) {
      const o = evalPix(ri / (N - 1), gi / (N - 1), bi / (N - 1), s, pr, useNet ? x : null);
      out[n * 3] = o[0]; out[n * 3 + 1] = o[1]; out[n * 3 + 2] = o[2];
    }
    return out;
  }
  // one blank-render colour (sRGB 0..1) through the look; x = net input buffer with the global features filled in, or null
  function evalPix(r, g, b, s, pr, x) {
    let [L, A, B] = pixel(r, g, b, s, pr);
    if (x) {
      const bl = rgb2lab(r, g, b), Y = .2126 * r + .7152 * g + .0722 * b;
      x[0] = bl[0] / 100; x[1] = bl[1] / 100; x[2] = bl[2] / 100; x[3] = L / 100; x[4] = A / 100; x[5] = B / 100;
      x[6] = (L - bl[0]) / 50; x[7] = (A - bl[1]) / 50; x[8] = (B - bl[2]) / 50; x[9] = curveS(s.lut, Y) - Y;
      const c = netForward(x), gate = Math.min(1, Math.hypot(A, B) / 6);  // no added colour where the model says grey
      L += c[0] * NET.scale; A += c[1] * NET.scale * gate; B += c[2] * NET.scale * gate;
    }
    const o = lab2rgb(L, A, B);
    return [Math.min(1, Math.max(0, o[0])), Math.min(1, Math.max(0, o[1])), Math.min(1, Math.max(0, o[2]))];
  }
  // colourOf(s, rgb): s = settings(state) (mutate s.bl / s.gr freely between calls); rgb = blank-render colour 0..1
  function colorOf(s, rgb) { return colorsOf(s, [rgb])[0]; }
  function colorsOf(s, list, o = {}) {  // several colours, one setup; o.net === false = physics model only (faster)
    const pr = prepare(s); let x = null;
    if (NET && o.net !== false) { x = new Float64Array(NET.sizes[0]); const g = globalFeatures(s); for (let j = 0; j < g.length; j++) x[10 + j] = g[j]; }
    return list.map(rgb => evalPix(rgb[0], rgb[1], rgb[2], s, pr, x));
  }
  // How much each Color Blender band (in BANDS order) acts on this colour, and how much the low-chroma guard lets through.
  function bandInfo(s, rgb) {
    const pr = prepare(s); pr.stopBeforeBlender = true;
    const [, C, h] = pixel(rgb[0], rgb[1], rgb[2], s, pr), p = P, w = new Array(8).fill(0);
    const order = [...Array(8).keys()].sort((a, b) => mod(p.b_ctr[a], 360) - mod(p.b_ctr[b], 360)), ctr = order.map(i => mod(p.b_ctr[i], 360));
    order.forEach((oi, i) => {
      const lo = ctr[(i + 7) % 8], mid = ctr[i], hi = ctr[(i + 1) % 8];
      const up = mod(h - lo, 360), su = mod(mid - lo, 360), dn = mod(hi - h, 360), sd = mod(hi - mid, 360);
      w[oi] = up <= su ? up / Math.max(su, 1e-6) : dn <= sd ? dn / Math.max(sd, 1e-6) : 0;
    });
    return {w, guard: smooth(C, p.b_c0, p.b_c0 + Math.abs(p.b_c1)), chroma: C, hue: h};
  }
  // Grading wheel hue (0..359) whose tint points along this Lab hue angle (degrees)
  // Lab hue angle (degrees) that the tint of grading wheel hue h points along
  function gradeTintAngle(h) {
    const ang = (h + four(P.g_ang, h)) * Math.PI / 180, m = four(P.g_mag, h);
    return mod(Math.atan2(m * Math.sin(ang), m * Math.cos(ang)) * 180 / Math.PI, 360);
  }
  function gradeHueFor(labHue) {
    let best = 0, bd = 1e9;
    for (let h = 0; h < 360; h += .25) {
      const eff = gradeTintAngle(h);
      const d = Math.abs(mod(eff - labHue + 180, 360) - 180); if (d < bd) { bd = d; best = h; }
    }
    return Math.round(best) % 360;
  }
  function dE00(l1, l2) {
    const [L1, a1, b1] = l1, [L2, a2, b2] = l2, rad = Math.PI / 180;
    const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cm = (C1 + C2) / 2, G = .5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
    const A1 = a1 * (1 + G), A2 = a2 * (1 + G), c1 = Math.hypot(A1, b1), c2 = Math.hypot(A2, b2);
    const h1 = c1 ? mod(Math.atan2(b1, A1) / rad, 360) : 0, h2 = c2 ? mod(Math.atan2(b2, A2) / rad, 360) : 0;
    const dL = L2 - L1, dC = c2 - c1; let dh = 0;
    if (c1 * c2) { dh = h2 - h1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360; }
    const dH = 2 * Math.sqrt(c1 * c2) * Math.sin(dh * rad / 2), Lm = (L1 + L2) / 2, cm = (c1 + c2) / 2;
    let hm = h1 + h2; if (c1 * c2) { if (Math.abs(h1 - h2) > 180) hm += h1 + h2 < 360 ? 360 : -360; hm /= 2; }
    const T = 1 - .17 * Math.cos((hm - 30) * rad) + .24 * Math.cos(2 * hm * rad) + .32 * Math.cos((3 * hm + 6) * rad) - .2 * Math.cos((4 * hm - 63) * rad);
    const dT = 30 * Math.exp(-(((hm - 275) / 25) ** 2)), Rc = 2 * Math.sqrt(cm ** 7 / (cm ** 7 + 25 ** 7));
    const SL = 1 + .015 * (Lm - 50) ** 2 / Math.sqrt(20 + (Lm - 50) ** 2), SC = 1 + .045 * cm, SH = 1 + .015 * cm * T, RT = -Math.sin(2 * dT * rad) * Rc;
    return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
  }

  // A picked patch as at most 4 weighted colours (greedy grouping in Lab), so solvers see edges the way the photo has them
  function patchReps(px) {
    const labs = px.map(c => rgb2lab(c[0], c[1], c[2])), left = px.map((_, i) => i), reps = [];
    while (left.length) {
      const c0 = labs[left[0]], grp = left.filter(i => Math.hypot(labs[i][0] - c0[0], labs[i][1] - c0[1], labs[i][2] - c0[2]) < 5);
      const m = [0, 0, 0]; for (const i of grp) for (let k = 0; k < 3; k++) m[k] += px[i][k] / grp.length;
      reps.push({c: m, w: grp.length}); for (const i of grp) left.splice(left.indexOf(i), 1);
    }
    reps.sort((a, b) => b.w - a.w); const top = reps.slice(0, 4), tot = top.reduce((a, r) => a + r.w, 0);
    return top.map(r => ({c: r.c, w: r.w / tot}));
  }
  function meanOf(outs, reps) { const m = [0, 0, 0]; outs.forEach((o, i) => { for (let k = 0; k < 3; k++) m[k] += o[k] * reps[i].w; }); return m; }
  const spotOf = (s, reps) => meanOf(colorsOf(s, reps.map(r => r.c)), reps);

  // ---- colour match: set the Color Blender so one colour of the photo becomes another ----
  // src = that colour in the blank render; target = sRGB wanted; offset = what the screen shows minus the model there
  // (the exact render's correction). Pattern search on whole slider steps: the band that owns the colour first, its
  // neighbour too only if that gets clearly closer. A small cost per slider unit keeps moves no bigger than they need be.
  function solveBlender(st, src, target, offset = [0, 0, 0], reps = null) {
    const tLab = rgb2lab(target[0], target[1], target[2]), cl = v => Math.min(1, Math.max(0, v));
    const dE = s => { const o = reps ? spotOf(s, reps) : colorOf(s, src); return dE00(rgb2lab(cl(o[0] + offset[0]), cl(o[1] + offset[1]), cl(o[2] + offset[2])), tLab); };
    const s0 = settings(st), info = bandInfo(s0, src), before = dE(s0);
    const ranked = [...Array(8).keys()].sort((a, b) => info.w[b] - info.w[a]);
    function search(bands) {
      const s = settings(st), vars = bands.flatMap(b => [0, 1, 2].map(k => [b, k])), base = vars.map(([b, k]) => s.bl[b][k]);
      const f = v => { vars.forEach(([b, k], i) => s.bl[b][k] = v[i]); let pen = 0; v.forEach((x, i) => pen += Math.abs(x - base[i])); return [dE(s) + .003 * pen, dE(s)]; };
      let best = null;
      const starts = [base, base.map(() => 0)];
      for (const hs of [-50, 50]) { const v = base.slice(); v[0] = hs; starts.push(v); }
      for (const st0 of starts) {
        let cur = st0.slice(), [fc, dc] = f(cur);
        for (const step of [40, 20, 10, 5, 2, 1]) for (let it = 0, moved = true; moved && it < 40; it++) {
          moved = false;
          for (let i = 0; i < cur.length; i++) for (const d of [step, -step]) {
            const v = cur.slice(); v[i] = Math.max(-100, Math.min(100, v[i] + d)); if (v[i] === cur[i]) continue;
            const [fv, dv] = f(v); if (fv < fc - 1e-9) { cur = v; fc = fv; dc = dv; moved = true; }
          }
        }
        if (!best || fc < best.f) best = {f: fc, dE: dc, vals: cur};
      }
      const changes = {}; vars.forEach(([b, k], i) => { if (best.vals[i] !== base[i]) changes[`bl_${BANDS[b]}_${["hue", "chroma", "bright"][k]}`] = best.vals[i]; });
      return {changes, dE: best.dE, bands: bands.map(b => BANDS[b])};
    }
    let r = search([ranked[0]]);
    if (r.dE > 1.5 && info.w[ranked[1]] > .15) { const r2 = search([ranked[0], ranked[1]]); if (r2.dE < r.dE - .75) r = r2; }
    return {...r, before, guard: info.guard, weights: info.w};
  }
  // Several colours at once: pins = [{src, target, offset}]. Every band that owns one of the colours (and a strong
  // neighbour) is free; the cost is the mean dE over the pins plus the same small cost per slider unit.
  function solveBlenderMulti(st, pins) {
    const cl = v => Math.min(1, Math.max(0, v)), tl = pins.map(q => rgb2lab(q.target[0], q.target[1], q.target[2]));
    const R = pins.map(q => q.reps || [{c: q.src, w: 1}]), flat = R.flat().map(r => r.c);
    const dEs = s => { const outs = colorsOf(s, flat); let k = 0;
      return pins.map((q, i) => { const o = meanOf(outs.slice(k, k += R[i].length), R[i]), f = q.offset || [0, 0, 0]; return dE00(rgb2lab(cl(o[0] + f[0]), cl(o[1] + f[1]), cl(o[2] + f[2])), tl[i]); }); };
    const s0 = settings(st), before = dEs(s0), bands = new Set(), guards = [];
    for (const q of pins) {
      const info = bandInfo(s0, q.src), r = [...Array(8).keys()].sort((a, b) => info.w[b] - info.w[a]); guards.push(info.guard);
      bands.add(r[0]); if (info.w[r[1]] > .3) bands.add(r[1]);
    }
    const s = settings(st), vars = [...bands].sort().flatMap(b => [0, 1, 2].map(k => [b, k])), base = vars.map(([b, k]) => s.bl[b][k]);
    const f = v => { vars.forEach(([b, k], i) => s.bl[b][k] = v[i]); const e = dEs(s); let pen = 0; v.forEach((x, i) => pen += Math.abs(x - base[i])); return [e.reduce((a, b) => a + b, 0) / e.length + .003 * pen, e]; };
    let best = null;
    for (const st0 of [base, base.map(() => 0)]) {
      let cur = st0.slice(), [fc, ec] = f(cur);
      for (const step of [40, 20, 10, 5, 2, 1]) for (let it = 0, moved = true; moved && it < 30; it++) {
        moved = false;
        for (let i = 0; i < cur.length; i++) for (const d of [step, -step]) {
          const v = cur.slice(); v[i] = Math.max(-100, Math.min(100, v[i] + d)); if (v[i] === cur[i]) continue;
          const [fv, ev] = f(v); if (fv < fc - 1e-9) { cur = v; fc = fv; ec = ev; moved = true; }
        }
      }
      if (!best || fc < best.f) best = {f: fc, dE: ec, vals: cur};
    }
    const changes = {}; vars.forEach(([b, k], i) => { if (best.vals[i] !== base[i]) changes[`bl_${BANDS[b]}_${["hue", "chroma", "bright"][k]}`] = best.vals[i]; });
    return {changes, dE: best.dE, before, guards, bands: [...bands].map(b => BANDS[b])};
  }
  // the blank-render colour that this look turns into `look` (for a typed "from" colour)
  function findSource(st, look) {
    const s = settings(st), tLab = rgb2lab(look[0], look[1], look[2]);
    const f = v => { const o = colorOf(s, v); return dE00(rgb2lab(o[0], o[1], o[2]), tLab); };
    let cur = look.slice(), fc = f(cur);
    for (const step of [.2, .1, .05, .02, .01, .004, .002]) for (let it = 0, moved = true; moved && it < 60; it++) {
      moved = false;
      for (let i = 0; i < 3; i++) for (const d of [step, -step]) {
        const v = cur.slice(); v[i] = Math.min(1, Math.max(0, v[i] + d)); const fv = f(v); if (fv < fc - 1e-9) { cur = v; fc = fv; moved = true; }
      }
    }
    return {src: cur, dE: fc};
  }

  function init(pj, nn) {
    P = {}; let i = 0;
    for (const [name, k] of pj.spec) { P[name] = k > 1 ? pj.x.slice(i, i + k) : pj.x[i]; i += k; }
    NET = nn || null;
  }
  async function load() {
    const pj = await (await fetch("emu_params.json")).json();
    let nn = null; try { nn = await (await fetch("emu_nn.json")).json(); } catch { }
    init(pj, nn);
  }
  return {load, init, lookLUT, settings, colorOf, colorsOf, solveBlender, solveBlenderMulti, findSource, patchReps, spotOf, gradeTintAngle, bandInfo, gradeHueFor, dE00, rgb2lab, lab2rgb, BANDS, ready: () => !!P};
})();
