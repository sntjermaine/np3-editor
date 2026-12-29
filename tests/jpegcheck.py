"""Checks an exported JPEG: decodes, size, sRGB profile, metadata kept/removed/added. Usage: jpegcheck.py FILE.jpg WxH"""
import sys
from PIL import Image
im = Image.open(sys.argv[1]); im.load(); want = tuple(map(int, sys.argv[2].split("x")))
ex = im.getexif(); x = ex.get_ifd(0x8769); bad = []
def check(name, ok):
    print(f"  {name}: {'yes' if ok else 'NO'}"); ok or bad.append(name)
print("exported JPEG:")
check(f"decodes, {im.size[0]}x{im.size[1]} = full resolution", im.size == want)
def icc_name(b):
    try:
        import io
        from PIL import ImageCms
        return ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(b))).strip()
    except Exception:
        return ""
check("sRGB profile embedded", icc_name(im.info.get("icc_profile", b"")).startswith("sRGB"))
check("camera kept (Make/Model)", bool(ex.get(0x010F)) and bool(ex.get(0x0110)))
check("lens kept", bool(x.get(0xA434)))
check("exposure kept (shutter, aperture, ISO, focal length)", all(t in x for t in (0x829A, 0x829D, 0x8827, 0x920A)))
check("date kept", bool(x.get(0x9003)))
check("upright (orientation 1)", ex.get(0x0112) == 1)
check("no GPS", 0x8825 not in ex)
check("no serial numbers", not any(t in x for t in (0xA431, 0xA435, 0xA430, 0xA420)))
check("no Nikon MakerNote (the camera's Picture Control)", 0x927C not in x)
check("applied look recorded", "rendered by NP3 Editor" in str(ex.get(0x010E, "")) and b"Look:" in x.get(0x9286, b""))
check("software = NP3 Editor", str(ex.get(0x0131, "")).startswith("NP3 Editor"))
sys.exit(1 if bad else 0)
