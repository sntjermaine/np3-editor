// Reads the few NEF settings the built-in engine needs (Nikon MakerNote + EXIF), from the first part of the file:
// vignette control, Active D-Lighting, lens model (same results as nefmeta.py), plus for export the camera's own crop
// (MakerNote CropArea: the part of the sensor its JPEGs show) and the orientation. Works in browsers and Node.
"use strict";
const NEFMETA = (() => {
  const ADL = {0: "Off", 1: "Low", 3: "Normal", 5: "High", 7: "Extra High", 8: "Extra High 1", 9: "Extra High 2", 10: "Extra High 3", 11: "Extra High 4", 65535: "Auto"};
  const VIG = {0: "Off", 1: "Low", 3: "Normal", 5: "High"};
  function parse(buf) {  // buf: ArrayBuffer / Uint8Array of (at least) the first ~1 MB of a NEF
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = {};
    const tiff = (base) => {
      const le = dv.getUint16(base) === 0x4949;
      const u16 = o => dv.getUint16(base + o, le), u32 = o => dv.getUint32(base + o, le);
      return {u16, u32, ifd: o => { const n = u16(o), e = []; for (let i = 0; i < n; i++) { const p = o + 2 + i * 12; e.push({tag: u16(p), type: u16(p + 2), count: u32(p + 4), val: p + 8}); } return e; }, first: u32(4)};
    };
    try {
      const t = tiff(0), ifd0 = t.ifd(t.first), ex = ifd0.find(e => e.tag === 0x8769);
      const or = ifd0.find(e => e.tag === 0x0112); out.orientation = or ? t.u16(or.val) : 1;
      if (!ex) return out;
      const exif = t.ifd(t.u32(ex.val));
      const lm = exif.find(e => e.tag === 0xA434);
      if (lm) { const o = lm.count > 4 ? t.u32(lm.val) : lm.val; out.lens = String.fromCharCode(...u8.subarray(o, o + lm.count)).replace(/\0.*$/, "").trim(); }
      const mn = exif.find(e => e.tag === 0x927C); if (!mn) return out;
      const mo = t.u32(mn.val);
      if (String.fromCharCode(...u8.subarray(mo, mo + 5)) !== "Nikon") return out;
      const m = tiff(mo + 10), ents = m.ifd(m.first);
      const num = tag => { const e = ents.find(x => x.tag === tag); return e ? (e.type === 3 ? m.u16(e.val) : m.u32(e.val)) : undefined; };
      const a = num(0x0022), v = num(0x002A);
      const ca = ents.find(x => x.tag === 0x0045);  // CropArea: left, top, width, height (4 shorts, stored at an offset)
      if (ca && ca.type === 3 && ca.count === 4) { const o = m.u32(ca.val), c = [0, 2, 4, 6].map(k => m.u16(o + k));
        if (c[2] > 0 && c[3] > 0) out.crop = {left: c[0], top: c[1], width: c[2], height: c[3]}; }
      if (a !== undefined) out.adl = ADL[a] || String(a);
      if (v !== undefined) out.vignette = VIG[v] || String(v);
    } catch (e) { out.error = String(e); }
    return out;
  }
  // Where the camera's embedded JPEG previews are (for thumbnails only: they carry the camera's own look, so the editor
  // never shows them as the photo). Needs the first ~1 MB. Returns {jpegs: [{offset, length}] smallest first, orientation}.
  function previews(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = {jpegs: [], orientation: 1};
    try {
      const le = dv.getUint16(0) === 0x4949, u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le);
      const ifd = o => { const m = new Map(); for (let i = 0, n = u16(o); i < n; i++) { const p = o + 2 + i * 12; m.set(u16(p), {type: u16(p + 2), count: u32(p + 4), val: p + 8}); } return m; };
      const num = (d, t) => { const e = d.get(t); return e ? (e.type === 3 ? u16(e.val) : u32(e.val)) : undefined; };
      const jpeg = d => { const o = num(d, 0x201), n = num(d, 0x202); if (o && n) out.jpegs.push({offset: o, length: n}); };
      const d0 = ifd(u32(4)); out.orientation = num(d0, 0x112) || 1; jpeg(d0);
      const sub = d0.get(0x14A);
      if (sub) for (let k = 0; k < sub.count; k++) jpeg(ifd(sub.count === 1 ? u32(sub.val) : u32(u32(sub.val) + 4 * k)));
      out.jpegs.sort((a, b) => a.length - b.length);
    } catch (e) { out.error = String(e); }
    return out;
  }
  // Is this a Nikon RAW file? (TIFF header and "NIKON" as the camera maker, in the first 64 KB)
  function isNef(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 16 || !((u8[0] === 0x49 && u8[1] === 0x49 && u8[2] === 42 && u8[3] === 0) || (u8[0] === 0x4D && u8[1] === 0x4D && u8[2] === 0 && u8[3] === 42))) return false;
    const n = Math.min(u8.length, 65536); for (let i = 0; i < n - 5; i++) if (u8[i] === 0x4E && u8[i + 1] === 0x49 && u8[i + 2] === 0x4B && u8[i + 3] === 0x4F && u8[i + 4] === 0x4E) return true;
    return false;
  }
  return {parse, previews, isNef};
})();
if (typeof module !== "undefined") module.exports = NEFMETA;
