// Read and write Nikon Flexible Color Picture Control (.NP3) files in the browser.
// Byte-for-byte port of np3format.py (tested against it on every NP3 we have). Layout, big-endian:
// "NCP\0", then records of u32 type | u32 length | data, ending with u32 0. Signed values are stored as 0x80 + value.
"use strict";
const NP3F = (() => {
  const BANDS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta"];
  const ZONES = ["shadow", "mid", "high"];
  const BLANK = {sat: 0, gr_blend: 50, gr_balance: 0, curve: [[0, 0], [255, 255]]};
  for (const b of BANDS) for (const k of ["hue", "chroma", "bright"]) BLANK[`bl_${b}_${k}`] = 0;
  for (const z of ZONES) for (const k of ["hue", "chroma", "bright"]) BLANK[`gr_${z}_${k}`] = 0;
  const R_VER = 0x100, R_NAME = 0x200, R_SHARP = 0x600, R_CLAR = 0x700, R_MID = 0x1600, R_SAT = 0x1E00, R_BLEND = 0x1F00, R_GRADE = 0x2000, R_CURVE = 0x2;
  const QUARTER = {sharp: [R_SHARP, -3, 9], mid: [R_MID, -5, 5], clar: [R_CLAR, -5, 5]};
  const MAX_POINTS = 20;

  // Python's round(): halves go to the even neighbour (keeps output identical to the desktop writer)
  const pyRound = v => { const f = Math.floor(v), d = v - f; if (d > .5) return f + 1; if (d < .5) return f; return f % 2 === 0 ? f : f + 1; };
  const u32 = (b, p) => ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function walk(b) {
    if (b[0] !== 0x4E || b[1] !== 0x43 || b[2] !== 0x50 || b[3] !== 0) throw new Error("not a Nikon Picture Control file");
    let p = 4; const out = new Map();
    for (;;) {
      if (p + 4 > b.length) throw new Error("file is truncated");
      const t = u32(b, p);
      if (t === 0) { if (p + 4 !== b.length) throw new Error("unexpected bytes after the end marker"); return out; }
      const n = u32(b, p + 4);
      if (p + 8 + n > b.length) throw new Error("record runs past the end of the file");
      out.set(t, [n, p + 8]); p += 8 + n;
    }
  }
  const s8 = v => (v === 0x00 || v === 0xFF) ? 0 : v - 0x80;

  function parse(b) {
    const rec = walk(b), st = {}, info = {records: [...rec.keys()].sort((x, y) => x - y), has: []};
    const ascii = (p, n) => { let s = ""; for (let i = 0; i < n; i++) s += String.fromCharCode(b[p + i]); return s; };
    if (rec.has(R_NAME)) { const [n, p] = rec.get(R_NAME); st.name = ascii(p, n).split("\0")[0].replace(/[^\x00-\x7F]/g, "�"); }
    if (rec.has(R_VER)) { const [n, p] = rec.get(R_VER); info.version = ascii(p, n); }
    info.flexible = info.version === "0310";
    for (const [k, [t]] of Object.entries(QUARTER)) {
      if (!rec.has(t)) continue;
      const v = b[rec.get(t)[1]];
      st[k + "_auto"] = v === 0x00; st[k] = (v === 0x00 || v === 0xFF) ? 0 : (v - 0x80) / 4; info.has.push(k);
    }
    if (rec.has(R_SAT)) { st.sat = s8(b[rec.get(R_SAT)[1]]); info.has.push("sat"); }
    if (rec.has(R_BLEND) && rec.get(R_BLEND)[0] >= 24) {
      const p = rec.get(R_BLEND)[1];
      BANDS.forEach((band, i) => ["hue", "chroma", "bright"].forEach((k, j) => { st[`bl_${band}_${k}`] = s8(b[p + 3 * i + j]); }));
      info.has.push("blender");
    }
    if (rec.has(R_GRADE) && rec.get(R_GRADE)[0] >= 20) {
      const p = rec.get(R_GRADE)[1];
      ZONES.forEach((z, j) => {
        const o = p + 4 * j;
        st[`gr_${z}_hue`] = (((b[o] & 0x0F) << 8) + b[o + 1]) % 360;
        st[`gr_${z}_chroma`] = Math.max(0, s8(b[o + 2]));
        st[`gr_${z}_bright`] = s8(b[o + 3]);
      });
      st.gr_blend = s8(b[p + 16]); st.gr_balance = s8(b[p + 18]); info.has.push("grading");
    }
    if (rec.has(R_CURVE) && rec.get(R_CURVE)[0] === 578) {
      const p = rec.get(R_CURVE)[1], n = b[p + 8], pts = [];
      for (let i = 0; i < Math.min(n, 27); i++) pts.push([b[p + 9 + 2 * i], b[p + 10 + 2 * i]]);
      st.curve = pts.length < 2 ? [[0, 0], [255, 255]] : pts;
      info.has.push("curve");
      const lut = []; for (let i = 0; i < 257; i++) lut.push(Math.round((((b[p + 64 + 2 * i] << 8) + b[p + 65 + 2 * i]) / 32767) * 1e4) / 1e4);
      info.curve_lut = lut;
    }
    return [st, info];
  }

  function pchip(xs, ys, t) {
    const n = xs.length, h = [], d = [], m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) { h.push(xs[i + 1] - xs[i]); d.push((ys[i + 1] - ys[i]) / h[i]); }
    if (n === 2) { m[0] = m[1] = d[0]; }
    else {
      for (let i = 1; i < n - 1; i++) if (d[i - 1] * d[i] > 0) { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
      const end = (h0, h1, d0, d1) => { const v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1); if (Math.sign(v) !== Math.sign(d0)) return 0; if (Math.sign(d0) !== Math.sign(d1) && Math.abs(v) > Math.abs(3 * d0)) return 3 * d0; return v; };
      m[0] = end(h[0], h[1], d[0], d[1]); m[n - 1] = end(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
    }
    const tc = clamp(t, xs[0], xs[n - 1]); let i = 0; while (i < n - 2 && tc >= xs[i + 1]) i++;
    const s = (tc - xs[i]) / h[i];
    return (2 * s ** 3 - 3 * s ** 2 + 1) * ys[i] + (s ** 3 - 2 * s ** 2 + s) * h[i] * m[i] + (-2 * s ** 3 + 3 * s ** 2) * ys[i + 1] + (s ** 3 - s ** 2) * h[i] * m[i + 1];
  }
  function curveLut(points) {
    const map = new Map(); for (const [x, y] of points) map.set(pyRound(x), pyRound(y));
    const pts = [...map.entries()].sort((a, b) => a[0] - b[0]), xs = pts.map(p => p[0] / 255), ys = pts.map(p => p[1] / 255), out = new Float64Array(257);
    for (let i = 0; i < 257; i++) out[i] = xs.length < 2 ? clamp(i / 256, 0, 1) : clamp(pchip(xs, ys, i / 256), 0, 1);
    return out;
  }
  const interpLut = (x, lut) => { const k = Math.min(255, Math.max(0, Math.floor(x))); const f = clamp(x, 0, 256) - k; return lut[k] + (lut[Math.min(256, k + 1)] - lut[k]) * f; };

  function build(base, edit) {
    const b = new Uint8Array(base), rec = walk(base), [orig] = parse(base);
    const st = {}; for (const [k, v] of Object.entries(edit)) if (!same(orig[k], v)) st[k] = v;
    const full = Object.assign({}, orig, st);
    if ("name" in st && rec.has(R_NAME)) {
      const name = st.name;
      if (!name || name.length > 19 || !/^[\x20-\x7E]+$/.test(name)) throw new Error("Name must be 1-19 plain ASCII characters (that's what the camera shows).");
      const [n, p] = rec.get(R_NAME); for (let i = 0; i < n; i++) b[p + i] = i < name.length ? name.charCodeAt(i) : 0;
    }
    for (const [k, [t, lo, hi]] of Object.entries(QUARTER))
      if (rec.has(t) && (k in st || (k + "_auto") in st)) b[rec.get(t)[1]] = full[k + "_auto"] ? 0x00 : 0x80 + pyRound(clamp(+full[k], lo, hi) * 4);
    if (rec.has(R_SAT) && "sat" in st) b[rec.get(R_SAT)[1]] = 0x80 + pyRound(clamp(st.sat, -100, 100));
    if (rec.has(R_BLEND)) {
      const p = rec.get(R_BLEND)[1];
      BANDS.forEach((band, i) => ["hue", "chroma", "bright"].forEach((k, j) => { const key = `bl_${band}_${k}`; if (key in st) b[p + 3 * i + j] = 0x80 + pyRound(clamp(st[key], -100, 100)); }));
    }
    if (rec.has(R_GRADE) && Object.keys(st).some(k => k.startsWith("gr_"))) {
      const p = rec.get(R_GRADE)[1];
      ZONES.forEach((z, j) => {
        const o = p + 4 * j, hue = ((pyRound(full[`gr_${z}_hue`]) % 360) + 360) % 360;
        b[o] = 0x80 | (hue >> 8); b[o + 1] = hue & 0xFF;
        b[o + 2] = 0x80 + pyRound(clamp(full[`gr_${z}_chroma`], 0, 100));
        b[o + 3] = 0x80 + pyRound(clamp(full[`gr_${z}_bright`], -100, 100));
      });
      b[p + 16] = 0x80 + pyRound(clamp(full.gr_blend, 0, 100)); b[p + 18] = 0x80 + pyRound(clamp(full.gr_balance, -100, 100));
    }
    if (rec.has(R_CURVE) && rec.get(R_CURVE)[0] === 578 && "curve" in st && !same(st.curve, orig.curve)) {
      const p = rec.get(R_CURVE)[1], pts = st.curve.map(([x, y]) => [clamp(pyRound(x), 0, 255), clamp(pyRound(y), 0, 255)]);
      if (pts.length < 2) throw new Error("The tone curve needs at least two points.");
      const lut = curveLut(pts);
      b[p + 8] = MAX_POINTS;
      for (let i = 0; i < MAX_POINTS; i++) {
        const px = pyRound(i * 255 / (MAX_POINTS - 1)), py = pyRound(interpLut(px * 256 / 255, lut) * 255);
        b[p + 9 + 2 * i] = px; b[p + 10 + 2 * i] = py;
      }
      for (let i = 0; i < 257; i++) { const v = pyRound(lut[i] * 32767); b[p + 64 + 2 * i] = v >> 8; b[p + 65 + 2 * i] = v & 0xFF; }
    }
    const after = walk(b);
    if (after.size !== rec.size || [...rec.keys()].some(k => !after.has(k)) || b.length !== base.length) throw new Error("file structure changed while writing; nothing saved");
    return b;
  }

  function simplifyPoints(points, n = 7) {
    const lut = curveLut(points), out = [];
    for (let i = 0; i < n; i++) { const x = pyRound(i * 255 / (n - 1)); out.push([x, pyRound(interpLut(x * 256 / 255, lut) * 255)]); }
    return out;
  }
  return {parse, build, curveLut, simplifyPoints, walk, BLANK, BANDS, ZONES};
})();
if (typeof module !== "undefined") module.exports = NP3F;
