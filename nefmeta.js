// Reads the few NEF settings the built-in engine needs (Nikon MakerNote + EXIF), from the first part of the file:
// vignette control, Active D-Lighting, lens model. Same results as nefmeta.py. Works in browsers and Node.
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
      const t = tiff(0), ifd0 = t.ifd(t.first), ex = ifd0.find(e => e.tag === 0x8769); if (!ex) return out;
      const exif = t.ifd(t.u32(ex.val));
      const lm = exif.find(e => e.tag === 0xA434);
      if (lm) { const o = lm.count > 4 ? t.u32(lm.val) : lm.val; out.lens = String.fromCharCode(...u8.subarray(o, o + lm.count)).replace(/\0.*$/, "").trim(); }
      const mn = exif.find(e => e.tag === 0x927C); if (!mn) return out;
      const mo = t.u32(mn.val);
      if (String.fromCharCode(...u8.subarray(mo, mo + 5)) !== "Nikon") return out;
      const m = tiff(mo + 10), ents = m.ifd(m.first);
      const num = tag => { const e = ents.find(x => x.tag === tag); return e ? (e.type === 3 ? m.u16(e.val) : m.u32(e.val)) : undefined; };
      const a = num(0x0022), v = num(0x002A);
      if (a !== undefined) out.adl = ADL[a] || String(a);
      if (v !== undefined) out.vignette = VIG[v] || String(v);
    } catch (e) { out.error = String(e); }
    return out;
  }
  return {parse};
})();
if (typeof module !== "undefined") module.exports = NEFMETA;
