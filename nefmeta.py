"""Reads the few NEF settings the built-in engine needs (Nikon MakerNote + EXIF): vignette control, Active D-Lighting,
lens model. Same results as nefmeta.js (and as exifread)."""
import struct

ADL = {0: "Off", 1: "Low", 3: "Normal", 5: "High", 7: "Extra High", 8: "Extra High 1", 9: "Extra High 2", 10: "Extra High 3",
       11: "Extra High 4", 65535: "Auto"}
VIG = {0: "Off", 1: "Low", 3: "Normal", 5: "High"}


def parse(b):
    out = {}
    def tiff(base):
        e = "<" if b[base:base + 2] == b"II" else ">"
        u16 = lambda o: struct.unpack_from(e + "H", b, base + o)[0]
        u32 = lambda o: struct.unpack_from(e + "I", b, base + o)[0]
        def ifd(o):
            return [(u16(o + 2 + i * 12), u16(o + 4 + i * 12), u32(o + 6 + i * 12), o + 10 + i * 12) for i in range(u16(o))]
        return u16, u32, ifd, u32(4)
    try:
        u16, u32, ifd, first = tiff(0)
        ex = [x for x in ifd(first) if x[0] == 0x8769]
        if not ex: return out
        exif = ifd(u32(ex[0][3]))
        for tag, typ, cnt, val in exif:
            if tag == 0xA434:
                o = u32(val) if cnt > 4 else val
                out["lens"] = b[o:o + cnt].split(b"\0")[0].decode("latin1").strip()
        mn = [x for x in exif if x[0] == 0x927C]
        if not mn: return out
        mo = u32(mn[0][3])
        if b[mo:mo + 5] != b"Nikon": return out
        m16, m32, mifd, mfirst = tiff(mo + 10)
        ents = {t: (ty, v) for t, ty, c, v in mifd(mfirst)}
        num = lambda t: (m16(ents[t][1]) if ents[t][0] == 3 else m32(ents[t][1])) if t in ents else None
        a, v = num(0x0022), num(0x002A)
        if a is not None: out["adl"] = ADL.get(a, str(a))
        if v is not None: out["vignette"] = VIG.get(v, str(v))
    except Exception as e:
        out["error"] = str(e)
    return out


def previews(b):
    """Embedded JPEG previews (thumbnails only): {"jpegs": [(offset, length)] smallest first, "orientation": n}.
    Same as nefmeta.js previews()."""
    out = {"jpegs": [], "orientation": 1}
    try:
        e = "<" if b[:2] == b"II" else ">"
        u16 = lambda o: struct.unpack_from(e + "H", b, o)[0]; u32 = lambda o: struct.unpack_from(e + "I", b, o)[0]
        ifd = lambda o: {u16(o + 2 + i * 12): (u16(o + 4 + i * 12), u32(o + 6 + i * 12), o + 10 + i * 12) for i in range(u16(o))}
        num = lambda d, t: (u16(d[t][2]) if d[t][0] == 3 else u32(d[t][2])) if t in d else None
        def jpeg(d):
            o, n = num(d, 0x201), num(d, 0x202)
            if o and n: out["jpegs"].append((o, n))
        d0 = ifd(u32(4)); out["orientation"] = num(d0, 0x112) or 1; jpeg(d0)
        if 0x14A in d0:
            t, c, v = d0[0x14A]
            for k in range(c):
                jpeg(ifd(u32(v) if c == 1 else u32(u32(v) + 4 * k)))
        out["jpegs"].sort(key=lambda j: j[1])
    except Exception as ex:
        out["error"] = str(ex)
    return out


def read(path):
    with open(path, "rb") as f:
        return parse(f.read(1 << 20))
