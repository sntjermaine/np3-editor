// JPEG export for NP3 Editor: a baseline JPEG encoder (4:4:4, standard tables) plus the metadata written into it.
// Pure JavaScript so the PC and iPad produce the same file (an iPad canvas can't hold a 24 MP photo).
// Works in a page, a Web Worker and Node.
"use strict";
const JPEGENC = (() => {
  const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50,
    43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];  // zigzag position -> natural index
  const QL = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
  const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99]
    .concat(new Array(32).fill(99));
  const DC_L = [[0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]];
  const DC_C = [[0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]];
  const hx = s => s.match(/../g).map(h => parseInt(h, 16));
  const AC_L = [[0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d], hx(
    "01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa")];
  const AC_C = [[0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77], hx(
    "000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa")];
  function huff([bits, vals]) {  // canonical codes: symbol -> [code, length]
    const t = new Array(256); let code = 0, k = 0;
    for (let len = 1; len <= 16; len++) { for (let i = 0; i < bits[len - 1]; i++) t[vals[k++]] = [code++, len]; code <<= 1; }
    return t;
  }
  const H = {dcL: huff(DC_L), dcC: huff(DC_C), acL: huff(AC_L), acC: huff(AC_C)};
  const AASF = [1, 1.387039845, 1.306562965, 1.175875602, 1, .785694958, .5411961, .275899379];
  function tables(q) {
    const sc = q < 50 ? 5000 / q : 200 - 2 * q, mk = T => T.map(v => Math.min(255, Math.max(1, Math.floor((v * sc + 50) / 100))));
    const ql = mk(QL), qc = mk(QC), fd = qt => qt.map((v, i) => 1 / (v * AASF[i >> 3] * AASF[i & 7] * 8));
    return {ql, qc, fl: fd(ql), fc: fd(qc)};
  }
  function fdct(d) {  // AAN forward DCT in place on 64 floats (rows, then columns)
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 8; i++) {
      const o = pass ? i : i * 8, s = pass ? 8 : 1;
      const a0 = d[o], a1 = d[o + s], a2 = d[o + 2 * s], a3 = d[o + 3 * s], a4 = d[o + 4 * s], a5 = d[o + 5 * s], a6 = d[o + 6 * s], a7 = d[o + 7 * s];
      const t0 = a0 + a7, t7 = a0 - a7, t1 = a1 + a6, t6 = a1 - a6, t2 = a2 + a5, t5 = a2 - a5, t3 = a3 + a4, t4 = a3 - a4;
      let t10 = t0 + t3; const t13 = t0 - t3; let t11 = t1 + t2; let t12 = t1 - t2;
      d[o] = t10 + t11; d[o + 4 * s] = t10 - t11;
      const z1 = (t12 + t13) * .707106781; d[o + 2 * s] = t13 + z1; d[o + 6 * s] = t13 - z1;
      t10 = t4 + t5; t11 = t5 + t6; t12 = t6 + t7;
      const z5 = (t10 - t12) * .382683433, z2 = .5411961 * t10 + z5, z4 = 1.306562965 * t12 + z5, z3 = t11 * .707106781;
      const z11 = t7 + z3, z13 = t7 - z3;
      d[o + 5 * s] = z13 + z2; d[o + 3 * s] = z13 - z2; d[o + s] = z11 + z4; d[o + 7 * s] = z11 - z4;
    }
  }
  // rgba: RGBA bytes (w*h*4) or RGB (w*h*3, ch = 3). Returns the JPEG as a Uint8Array.
  function encode(rgba, w, h, o = {}) {
    const ch = o.channels || 4, T = tables(o.quality || 92);
    let buf = new Uint8Array(Math.max(1 << 16, w * h * 2)), n = 0;
    const byte = b => { if (n >= buf.length) { const nb = new Uint8Array(buf.length * 2); nb.set(buf); buf = nb; } buf[n++] = b; };
    const word = v => { byte(v >> 8); byte(v & 255); };
    const seg = (marker, bytes) => { word(marker); word(bytes.length + 2); for (const b of bytes) byte(b); };
    word(0xFFD8);
    if (o.exif) { const e = o.exif, head = [0x45, 0x78, 0x69, 0x66, 0, 0]; word(0xFFE1); word(e.length + 8); head.forEach(byte); for (const b of e) byte(b); }
    if (o.icc) { const head = [...("ICC_PROFILE")].map(c => c.charCodeAt(0)).concat([0, 1, 1]); word(0xFFE2); word(o.icc.length + head.length + 2); head.forEach(byte); for (const b of o.icc) byte(b); }
    seg(0xFFDB, [0].concat(ZZ.map(i => T.ql[i]), [1], ZZ.map(i => T.qc[i])));
    seg(0xFFC0, [8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]);
    const dht = [];
    for (const [cls, id, [bits, vals]] of [[0, 0, DC_L], [1, 0, AC_L], [0, 1, DC_C], [1, 1, AC_C]]) dht.push((cls << 4) | id, ...bits, ...vals);
    seg(0xFFC4, dht);
    seg(0xFFDA, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);
    let acc = 0, nb = 0;  // bit writer, with 0xFF -> 0xFF 0x00 stuffing
    const bits = (code, len) => {
      acc = (acc << len) | code; nb += len;
      while (nb >= 8) { const b = (acc >>> (nb - 8)) & 255; byte(b); if (b === 255) byte(0); nb -= 8; }
      acc &= (1 << nb) - 1;
    };
    const Y = new Float64Array(64), U = new Float64Array(64), V = new Float64Array(64), q = new Int32Array(64);
    const prev = [0, 0, 0];
    const block = (d, fd, dc, ac, ci) => {
      fdct(d);
      for (let i = 0; i < 64; i++) { const v = d[i] * fd[i]; q[i] = v > 0 ? (v + .5) | 0 : (v - .5) | 0; }
      const diff = q[0] - prev[ci]; prev[ci] = q[0];
      const cat = diff === 0 ? 0 : 32 - Math.clz32(Math.abs(diff)); bits(dc[cat][0], dc[cat][1]);
      if (cat) bits(diff < 0 ? (diff - 1) & ((1 << cat) - 1) : diff, cat);
      let run = 0;
      for (let k = 1; k < 64; k++) {
        const v = q[ZZ[k]];
        if (!v) { run++; continue; }
        while (run > 15) { bits(ac[0xF0][0], ac[0xF0][1]); run -= 16; }
        const c = 32 - Math.clz32(Math.abs(v)), sym = (run << 4) | c; bits(ac[sym][0], ac[sym][1]);
        bits(v < 0 ? (v - 1) & ((1 << c) - 1) : v, c); run = 0;
      }
      if (run) bits(ac[0][0], ac[0][1]);
    };
    for (let by = 0; by < h; by += 8) for (let bx = 0; bx < w; bx += 8) {
      for (let j = 0; j < 8; j++) {
        const y = Math.min(h - 1, by + j);
        for (let i = 0; i < 8; i++) {
          const p = (y * w + Math.min(w - 1, bx + i)) * ch, r = rgba[p], g = rgba[p + 1], b = rgba[p + 2], k = j * 8 + i;
          Y[k] = .299 * r + .587 * g + .114 * b - 128; U[k] = -.168736 * r - .331264 * g + .5 * b; V[k] = .5 * r - .418688 * g - .081312 * b;
        }
      }
      block(Y, T.fl, H.dcL, H.acL, 0); block(U, T.fc, H.dcC, H.acC, 1); block(V, T.fc, H.dcC, H.acC, 2);
    }
    if (nb) bits((1 << (8 - nb)) - 1, 8 - nb);  // pad the last byte with 1s
    word(0xFFD9);
    return buf.slice(0, n);
  }

  // ---------- metadata ----------
  // Copied from the NEF (allow-list): camera, lens, exposure, date, author. Left out: GPS, serial numbers, Nikon's
  // MakerNote (it holds the camera's own Picture Control and serials) and the camera's contrast/saturation/sharpness
  // tags. Added: which look was applied, that NP3 Editor rendered it, sRGB, the image size, upright orientation.
  const KEEP0 = [0x010F, 0x0110, 0x0132, 0x013B, 0x8298];
  const KEEPX = [0x829A, 0x829D, 0x8822, 0x8827, 0x8830, 0x8832, 0x9000, 0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9201, 0x9202, 0x9204, 0x9205,
    0x9207, 0x9208, 0x9209, 0x920A, 0x9290, 0x9291, 0x9292, 0xA402, 0xA403, 0xA404, 0xA405, 0xA406, 0xA40C, 0xA432, 0xA433, 0xA434];
  const SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8};
  const UNIT = {1: 1, 2: 1, 3: 2, 4: 4, 5: 4, 6: 1, 7: 1, 8: 2, 9: 4, 10: 4, 11: 4, 12: 8};
  function readTags(head) {  // {ifd0: Map, exif: Map} of tag -> {type, count, bytes (little-endian)}
    const u8 = head instanceof Uint8Array ? head : new Uint8Array(head), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const le = dv.getUint16(0) === 0x4949, u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le);
    const ifd = o => {
      const m = new Map();
      for (let i = 0, n = u16(o); i < n; i++) {
        const p = o + 2 + i * 12, tag = u16(p), type = u16(p + 2), count = u32(p + 4), sz = (SIZE[type] || 1) * count;
        if (!SIZE[type] || sz > 65000) continue;
        const at = sz > 4 ? u32(p + 8) : p + 8; if (at + sz > u8.length) continue;
        const bytes = new Uint8Array(sz), un = UNIT[type];
        for (let k = 0; k < sz; k += un) for (let b = 0; b < un; b++) bytes[k + b] = u8[at + k + (le || un === 1 ? b : un - 1 - b)];
        m.set(tag, {type, count, bytes});
      }
      return m;
    };
    const ifd0 = ifd(u32(4)), ex = ifd0.get(0x8769);
    const exif = ex ? ifd(new DataView(ex.bytes.buffer).getUint32(0, true)) : new Map();
    return {ifd0, exif};
  }
  const ascii = s => { const b = new TextEncoder().encode(String(s).replace(/[^\x20-\x7e]/g, "?") + "\0"); return {type: 2, count: b.length, bytes: b}; };
  const short = v => { const b = new Uint8Array(4); new DataView(b.buffer).setUint16(0, v, true); return {type: 3, count: 1, bytes: b.slice(0, 2)}; };
  const long = v => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return {type: 4, count: 1, bytes: b}; };
  const rational = (a, d) => { const b = new Uint8Array(8), v = new DataView(b.buffer); v.setUint32(0, a, true); v.setUint32(4, d, true); return {type: 5, count: 1, bytes: b}; };
  function writeTiff(ifd0, exif) {  // little-endian TIFF with IFD0 -> Exif IFD
    const out = [], put = (o, b) => { for (let i = 0; i < b.length; i++) out[o + i] = b[i]; };
    const le32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255], le16 = v => [v & 255, (v >> 8) & 255];
    const n0 = ifd0.size + 1, nx = exif.size, i0 = 8, ix = i0 + 2 + n0 * 12 + 4; let data = ix + 2 + nx * 12 + 4;
    put(0, [0x49, 0x49, 42, 0, 8, 0, 0, 0]);
    const writeIfd = (at, m, extra) => {
      const ents = [...m.entries()].concat(extra).sort((a, b) => a[0] - b[0]); put(at, le16(ents.length));
      ents.forEach(([tag, e], i) => {
        const p = at + 2 + i * 12; put(p, [...le16(tag), ...le16(e.type), ...le32(e.count)]);
        if (e.bytes.length <= 4) { const v = new Array(4).fill(0); e.bytes.forEach((b, k) => v[k] = b); put(p + 8, v); }
        else { if (data & 1) out[data++] = 0; put(p + 8, le32(data)); put(data, e.bytes); data += e.bytes.length; }
      });
      put(at + 2 + ents.length * 12, [0, 0, 0, 0]);
    };
    writeIfd(i0, ifd0, [[0x8769, long(ix)]]); writeIfd(ix, exif, []);
    return Uint8Array.from(out, v => v || 0);
  }
  // head: the first ~1 MB of the NEF (or null). look: the profile's name. w, h: the exported size.
  function exifFor(head, {look, software, w, h, note}) {
    let src = {ifd0: new Map(), exif: new Map()};
    try { if (head) src = readTags(head); } catch (e) {}
    const ifd0 = new Map(), exif = new Map();
    const copy = (from, to, t) => {  // text is trimmed at its first NUL; empty text (blank Artist/Copyright) is left out
      const e = from.get(t); if (!e) return;
      if (e.type === 2) { const txt = new TextDecoder("latin1").decode(e.bytes).split("\0")[0].trim(); if (txt) to.set(t, ascii(txt)); }
      else to.set(t, e);
    };
    for (const t of KEEP0) copy(src.ifd0, ifd0, t);
    for (const t of KEEPX) copy(src.exif, exif, t);
    if (!exif.has(0x9000)) exif.set(0x9000, {type: 7, count: 4, bytes: new TextEncoder().encode("0231")});
    ifd0.set(0x010E, ascii(`${look} (Nikon Flexible Color look, rendered by NP3 Editor)`));
    ifd0.set(0x0112, short(1)); ifd0.set(0x011A, rational(300, 1)); ifd0.set(0x011B, rational(300, 1)); ifd0.set(0x0128, short(2));
    ifd0.set(0x0131, ascii(software));
    exif.set(0xA001, short(1)); exif.set(0xA002, long(w)); exif.set(0xA003, long(h));
    const uc = new TextEncoder().encode(`Look: ${look}. ${note}`.replace(/[^\x20-\x7e]/g, "?"));
    const ucb = new Uint8Array(8 + uc.length); ucb.set([0x41, 0x53, 0x43, 0x49, 0x49, 0, 0, 0]); ucb.set(uc, 8);
    exif.set(0x9286, {type: 7, count: ucb.length, bytes: ucb});
    return writeTiff(ifd0, exif);
  }
  // DSC_1234 + "EMBER R02" -> "DSC_1234_EMBER R02.jpg" (characters Windows can't use in names are replaced)
  function fileName(photoName, look) {
    const clean = s => String(s || "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
    return `${clean(photoName.replace(/\.[^.]*$/, "")) || "photo"}${clean(look) ? "_" + clean(look) : ""}.jpg`;
  }
  return {encode, exifFor, readTags, fileName};
})();
if (typeof module !== "undefined") module.exports = JPEGENC;
