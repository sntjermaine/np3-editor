"""NP3 Editor - edit Nikon Flexible Color Picture Controls (.NP3) with live previews through NX Studio's engine.

Run from source:  python app.py   (app window; add --browser to use the web browser instead)
Built app:        "NP3 Editor.exe"
Only listens on this computer (127.0.0.1). Saves new files; never overwrites anything.
"""
import base64, hashlib, io, json, os, shutil, subprocess, sys, tempfile, threading, time, webbrowser
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from xml.sax.saxutils import escape
import numpy as np, tifffile
from PIL import Image
import np3format as F

UPDATE_REPO = "sntjermaine/np3-editor"   # "owner/repo" on GitHub once it's released; empty = update check off

FROZEN = getattr(sys, "frozen", False)
HERE = os.path.dirname(os.path.abspath(__file__))
RES = getattr(sys, "_MEIPASS", HERE)                # bundled read-only files (page, template, calibration)
VERSION = open(os.path.join(RES, "VERSION"), encoding="utf-8").read().strip()  # the one place the version lives
IS_WIN = sys.platform == "win32"
if FROZEN:  # the built app keeps your files outside the program
    DATA = os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), "NP3 Editor")
    SAVE_DIR = os.path.join(os.path.expanduser("~"), "Documents", "NP3 Editor")
else:
    DATA, SAVE_DIR = HERE, os.path.join(HERE, "saved")
if os.environ.get("NP3_DATA"):  # tests: keep settings and saves in a scratch folder
    DATA = os.environ["NP3_DATA"]; SAVE_DIR = os.path.join(DATA, "saved")
os.makedirs(DATA, exist_ok=True)
PORT = 8765
TEMPLATE = os.path.join(RES, "template.NP3")
SETTINGS = os.path.join(DATA, "settings.json")


def find_saveprocess():
    if os.environ.get("NP3FIT_SAVEPROCESS"):
        return os.environ["NP3FIT_SAVEPROCESS"]
    if IS_WIN:
        for base in (os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")):
            for d in ("NXStudio", "NX Studio"):
                p = os.path.join(base, "Nikon", d, "SaveProcess.exe")
                if os.path.exists(p):
                    return p
        return None
    p = "/Applications/Nikon Software/NX Studio/NX Studio.app/Contents/MacOS/SaveProcess"
    return p if os.path.exists(p) else None


SAVEPROCESS = find_saveprocess()


def load_settings():
    s = {"nef_dir": "", "save_dir": SAVE_DIR}
    try:
        s.update(json.load(open(SETTINGS, encoding="utf-8")))
    except Exception:
        pass
    return s


def store_settings(**kw):
    s = load_settings(); s.update(kw)
    json.dump(s, open(SETTINGS, "w", encoding="utf-8"), indent=1)


SESSION = os.path.join(DATA, "session.json")


def load_session():
    """Last session, with only the photos that are still there (a dropped photo's working copy counts)."""
    try:
        s = json.load(open(SESSION, encoding="utf-8"))
    except Exception:
        return {}
    for p in s.get("photos") or []:
        path = p.get("path") or (imported(p["key"]) if p.get("key") else None)
        p["path"] = path if path and os.path.isfile(path) else None
    return s


def store_session(s):  # written beside the old one, then swapped in: a crash halfway never leaves a broken file
    tmp = f"{SESSION}.{threading.get_ident()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(s, f)
    os.replace(tmp, SESSION)


def sidecar(np3):
    s = base64.b64encode(np3).decode()
    lines = [s[i:i + 60] for i in range(0, len(s), 60)]
    blob = "\n".join(lines) + "\n"
    user = ('<userData><filter id="nikon::PictureControl"><active>true</active><parameters><Export>'
            f'<ExportData>{blob}</ExportData><ExportDataSize>{len(s) + len(lines)}</ExportDataSize></Export>'
            '<SelectedPictureControl>0</SelectedPictureControl><AutoContrast>255</AutoContrast><AutoSaturation>255</AutoSaturation>'
            '<SelectedPictureControlVersion2>0</SelectedPictureControlVersion2><SavedPicConProcess>0</SavedPicConProcess>'
            '<PictureControl>16</PictureControl></parameters></filter></userData>')
    esc = escape(user).replace("\n", "&#xA;")
    return f'''<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="XMP Core 5.5.0">
   <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description rdf:about="" xmlns:sdc="http://ns.nikon.com/sdc/1.0/" xmlns:ast="http://ns.nikon.com/asteroid/1.0/" xmlns:astype="http://ns.nikon.com/asteroid/Types/1.0/" xmlns:nine="http://ns.nikon.com/nine/1.0/">
         <sdc:about>nikon sidecar/1.0</sdc:about>
         <sdc:version>1.1.0</sdc:version>
         <sdc:appversion>1.10 M</sdc:appversion>
         <sdc:appname>NX Studio</sdc:appname>
         <ast:about>core-asteroid-tags</ast:about>
         <ast:version>11.0.0.3000</ast:version>
         <nine:about>nine-tags</nine:about>
         <nine:version>2.0.0</nine:version>
         <nine:NineEdits>{esc}</nine:NineEdits>
      </rdf:Description>
   </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>'''


RENDER_LOCK = threading.Lock()
LATEST = {"seq": 0, "full": 0}
CACHE = {}  # (nef, mtime, np3 hash, width) -> jpeg bytes
WORK = tempfile.mkdtemp(prefix="np3editor_")


def render_jpeg(nef, np3, width):
    key = (nef, os.path.getmtime(nef), hashlib.sha1(np3).hexdigest(), width)
    if key in CACHE:
        return CACHE[key]
    img = render_rgb(nef, np3, width)
    buf = io.BytesIO(); Image.fromarray(img[..., :3]).save(buf, "JPEG", quality=90)
    data = buf.getvalue()
    if len(CACHE) > 60:
        CACHE.pop(next(iter(CACHE)))
    CACHE[key] = data
    return data


def render_rgb(nef, np3, width):
    """NX Studio (SaveProcess) renders the NEF with this profile: 8-bit RGB array, long side `width`."""
    if not SAVEPROCESS:
        raise RuntimeError("NX Studio's SaveProcess wasn't found. Install NX Studio (free from Nikon) to get previews.")
    with tempfile.TemporaryDirectory(dir=WORK, ignore_cleanup_errors=True) as d:
        out, sc, job = (os.path.join(d, n) for n in ("o.tif", "s.nksc", "j.hyd"))
        open(sc, "w", encoding="utf8").write(sidecar(np3))
        lines = [f"InputFile={os.path.abspath(nef)}", f"OutputFile={out}", f"SidecarFile={sc}", "Format=FileType_TIFF", "TiffOption=ColorType_RGB16",
                 "JpegQuality=100", f"ConvertWidth={width}", f"ConvertHeight={width}", "ConvertTosRGB=1", "UsePreview=0", "ApplicationName=NX_Studio",
                 "DevelopColorMode=0", "UpScaleRawSize=0", "DynamicRange=0", "HeifOption=0", "IsUseRGBProfileInstead=0", "TaskTypeSet=0"]
        open(job, "w", encoding="utf8").write("\n".join(lines) + "\n")
        kw = dict(creationflags=subprocess.CREATE_NO_WINDOW) if IS_WIN else {}
        for attempt in range(3):
            subprocess.run([SAVEPROCESS, "TCJ", job], capture_output=True, timeout=300, **kw)
            if os.path.exists(out):
                break
            time.sleep(1 + attempt)
        else:
            raise RuntimeError("NX Studio didn't produce an image for this file.")
        img = tifffile.imread(out)
    return (img.astype(np.float32) / 257).round().clip(0, 255).astype(np.uint8)


# ---------- built-in engine (no NX Studio): LibRaw decode + a fitted table to NX's blank Flexible Color render ----------
RAW_LUT = {}


def raw_lut():
    if "lut" not in RAW_LUT:
        n = json.load(open(os.path.join(RES, "raw_lut.json")))["n"]
        RAW_LUT["lut"] = np.fromfile(os.path.join(RES, "raw_lut.bin"), np.float32).reshape(n, n, n, 3)
    return RAW_LUT["lut"]


def raw_gains():
    if "gains" not in RAW_LUT:
        RAW_LUT["gains"] = json.load(open(os.path.join(RES, "raw_lut.json"))).get("gains")
    return RAW_LUT["gains"]


def apply_gains(lin, meta, frame=None):
    """NX brightens the frame edges when vignette control is on and lifts shadows with Active D-Lighting: gains fitted
    from photo pairs, applied in linear light before the colour table (same maths as local.js).
    frame = (y0, full_h, full_w) when lin is a strip of a bigger image."""
    G = raw_gains()
    if not G:
        return lin
    v, a = G["vig"].get(meta.get("vignette")), G["adl"].get(meta.get("adl"))
    k = np.ones(lin.shape[:2], np.float32)
    if v:
        c = G["vig_lens"].get(meta.get("lens"), G["vig_generic"]); sh, sw = k.shape
        y0, h, w = frame or (0, sh, sw)
        ys, xs = np.mgrid[y0:y0 + sh, 0:sw].astype(np.float32)
        r2 = (((xs - (w - 1) / 2) / ((w - 1) / 2)) ** 2 + ((ys - (h - 1) / 2) / ((h - 1) / 2)) ** 2) / 2
        k = np.exp(v["strength"] * (c[0] * r2 + c[1] * r2 ** 2)).astype(np.float32)
    if a:
        ly = np.log2(np.maximum(k * (lin @ np.array([.2126, .7152, .0722], np.float32)), 2 ** -12))
        k = k * np.exp(np.interp(ly, G["knots_log2Y"], a)).astype(np.float32)
    return lin * k[..., None]


def _trilinear(lut, u):
    n = lut.shape[0]; shp = u.shape; u = np.clip(u, 0, 1).reshape(-1, 3) * (n - 1)
    i = np.minimum(u.astype(np.int32), n - 2); t = (u - i).astype(np.float32); out = np.zeros_like(t)
    for dr in (0, 1):
        for dg in (0, 1):
            for db in (0, 1):
                w = (t[:, 0] if dr else 1 - t[:, 0]) * (t[:, 1] if dg else 1 - t[:, 1]) * (t[:, 2] if db else 1 - t[:, 2])
                out += w[:, None] * lut[i[:, 0] + dr, i[:, 1] + dg, i[:, 2] + db]
    return out.reshape(shp)


def builtin_base_jpeg(nef, width):
    """Blank Flexible Color look without NX Studio: approximate (about 1 dE from Nikon's render on most photos)."""
    key = ("builtin", nef, os.path.getmtime(nef), width)
    if key in CACHE:
        return CACHE[key]
    import rawpy
    with rawpy.imread(nef) as r:  # same decode as tools/raw_pairs.py, but in the camera's orientation
        img = r.postprocess(use_camera_wb=True, half_size=True, no_auto_bright=True, gamma=(1, 1), output_bps=16,
                            output_color=rawpy.ColorSpace.sRGB)
    lin = img.astype(np.float32) / 65535
    f = max(1, max(lin.shape[:2]) // width)
    if f > 1:  # box-average in linear light before the table
        h, w = lin.shape[0] // f * f, lin.shape[1] // f * f
        lin = lin[:h, :w].reshape(h // f, f, w // f, f, 3).mean((1, 3))
    import nefmeta
    lin = apply_gains(lin, nefmeta.read(nef))
    enc = np.where(lin <= .0031308, lin * 12.92, 1.055 * np.power(np.maximum(lin, 0), 1 / 2.4) - .055)
    out = (_trilinear(raw_lut(), enc) * 255).round().clip(0, 255).astype(np.uint8)
    im = Image.fromarray(out)
    if max(im.size) > width:
        im.thumbnail((width, width), Image.LANCZOS)
    buf = io.BytesIO(); im.save(buf, "JPEG", quality=92)
    data = buf.getvalue()
    if len(CACHE) > 60:
        CACHE.pop(next(iter(CACHE)))
    CACHE[key] = data
    return data


def builtin_base_full(nef):
    """Blank Flexible Color look at the photo's full resolution (same steps as builtin_base_jpeg, without the half-size
    decode and shrink), as raw RGB bytes. Processed in strips so memory stays bounded."""
    key = ("builtin-full", nef, os.path.getmtime(nef))
    if key in FULL:
        return FULL[key]
    import rawpy, nefmeta
    with rawpy.imread(nef) as r:
        img = r.postprocess(use_camera_wb=True, no_auto_bright=True, gamma=(1, 1), output_bps=16, output_color=rawpy.ColorSpace.sRGB)
    h, w = img.shape[:2]; out = np.empty((h, w, 3), np.uint8); meta = nefmeta.read(nef); lut = raw_lut()
    def strip(y0):
        lin = img[y0:y0 + 128].astype(np.float32) / 65535
        lin = apply_gains(lin, meta, (y0, h, w))
        enc = np.where(lin <= .0031308, lin * 12.92, 1.055 * np.power(np.maximum(lin, 0), 1 / 2.4) - .055)
        out[y0:y0 + 128] = (_trilinear(lut, enc) * 255).round().clip(0, 255).astype(np.uint8)
    from concurrent.futures import ThreadPoolExecutor  # numpy works outside the GIL: strips run on all cores
    with ThreadPoolExecutor(max(1, min(8, (os.cpu_count() or 2) - 1))) as ex:
        list(ex.map(strip, range(0, h, 128)))
    del img
    FULL.clear(); FULL[key] = (w, h, out.tobytes())  # only the open photo's full image is kept
    return FULL[key]


def nx_full(nef, np3):
    """NX Studio's render at the photo's full resolution, as raw RGB bytes."""
    key = ("nx-full", nef, os.path.getmtime(nef), hashlib.sha1(np3).hexdigest())
    if key in FULL:
        return FULL[key]
    import nefmeta
    crop = nefmeta.read(nef).get("crop")
    if crop:  # the camera's own frame (e.g. 6048 x 4032 on the Zf): NX Studio renders it at that size, no resampling
        long_side = max(crop["width"], crop["height"])
    else:
        import rawpy
        with rawpy.imread(nef) as r:
            long_side = max(r.sizes.width, r.sizes.height)
    img = render_rgb(nef, np3, long_side)
    h, w = img.shape[:2]
    if len(FULL) >= 3:
        FULL.pop(next(iter(FULL)))
    FULL[key] = (w, h, np.ascontiguousarray(img[..., :3]).tobytes())
    return FULL[key]


FULL = {}  # full-resolution images: a few, they're big


def engine():
    """'nx' = NX Studio renders exact previews; 'builtin' = everything approximated here (no NX needed)."""
    if not SAVEPROCESS or os.environ.get("NP3_ENGINE") == "builtin" or load_settings().get("engine") == "builtin":
        return "builtin"
    return "nx"


UPDATE = {}


def _ver(v):
    return tuple(int(x) for x in "".join(c if c.isdigit() or c == "." else " " for c in v).split()[0].split(".") if x != "")


def check_update():
    """Ask GitHub for the latest release. Only the public release list is read; nothing about you is sent."""
    if not UPDATE_REPO:
        return {"enabled": False, "current": VERSION}
    if "result" in UPDATE and time.time() - UPDATE["t"] < 3600:
        return UPDATE["result"]
    res = {"enabled": True, "current": VERSION, "newer": False}
    try:
        import urllib.request
        req = urllib.request.Request(f"https://api.github.com/repos/{UPDATE_REPO}/releases/latest",
                                     headers={"Accept": "application/vnd.github+json", "User-Agent": "NP3-Editor"})
        rel = json.loads(urllib.request.urlopen(req, timeout=5).read())
        tag = rel.get("tag_name", "")
        res.update(latest=tag, url=rel.get("html_url"), notes=(rel.get("body") or "")[:800], newer=_ver(tag) > _ver(VERSION))
    except Exception as e:
        res["error"] = str(e)
    UPDATE.update(result=res, t=time.time())
    return res


NOT_NEF = "NP3 Editor opens Nikon RAW files (.NEF)."
IMPORTS = os.path.join(WORK, "imports")  # copies of photos added by drag-and-drop (the originals are only read)


def is_nef(head):
    return head[:4] in (b"II*\0", b"MM\0*") and b"NIKON" in head[:65536]


def nef_thumb(path, size):
    """Small JPEG from the camera's embedded preview (thumbnails only: it carries the camera's own look)."""
    key = ("thumb", path, os.path.getmtime(path), size)
    if key in CACHE:
        return CACHE[key]
    with open(path, "rb") as f:
        head = f.read(1 << 20)
    if not is_nef(head):
        raise ValueError(NOT_NEF)
    import nefmeta
    pv = nefmeta.previews(head)
    pick = next((j for j in pv["jpegs"] if j[1] >= 60000), pv["jpegs"][-1] if pv["jpegs"] else None)
    if not pick:
        raise ValueError("This NEF has no preview image to show as a thumbnail.")
    with open(path, "rb") as f:
        f.seek(pick[0]); data = f.read(pick[1])
    im = Image.open(io.BytesIO(data)); im.draft("RGB", (size * 2, size * 2)); im = im.convert("RGB")
    im.thumbnail((size, size), Image.LANCZOS)
    rot = {3: Image.ROTATE_180, 6: Image.ROTATE_270, 8: Image.ROTATE_90}.get(pv["orientation"])
    if rot is not None:
        im = im.transpose(rot)
    buf = io.BytesIO(); im.save(buf, "JPEG", quality=85)
    if len(CACHE) > 300:
        CACHE.pop(next(iter(CACHE)))
    CACHE[key] = buf.getvalue()
    return CACHE[key]


def import_copy(key, name, data):
    """A dropped photo arrives as bytes: keep a working copy (the last 10) so NX Studio can render it."""
    if not is_nef(data[:65536]):
        raise ValueError(NOT_NEF)
    key = "".join(c for c in key if c.isalnum())[:40] or hashlib.sha1(data[:1 << 20]).hexdigest()[:16]
    d = os.path.join(IMPORTS, key); os.makedirs(d, exist_ok=True)
    p = os.path.join(d, os.path.basename(name) or "photo.NEF")
    with open(p, "wb") as f:
        f.write(data)
    olds = sorted((os.path.join(IMPORTS, k) for k in os.listdir(IMPORTS)), key=os.path.getmtime)
    for o in olds[:-10]:
        shutil.rmtree(o, ignore_errors=True)
    return p


def imported(key):
    d = os.path.join(IMPORTS, "".join(c for c in key if c.isalnum())[:40])
    fs = os.listdir(d) if os.path.isdir(d) else []
    return os.path.join(d, fs[0]) if fs else None


def unique_dir(path):
    if not os.path.exists(path):
        return path
    i = 2
    while os.path.exists(f"{path}_{i}"):
        i += 1
    return f"{path}_{i}"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json", headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            if u.path == "/":
                return self.send(200, open(os.path.join(RES, "index.html"), "rb").read(), "text/html; charset=utf-8")
            if u.path in ("/emu.js", "/emu_params.json", "/emu_nn.json", "/lookref.js", "/lookref-worker.js", "/lookref_model.json", "/nefmeta.js", "/jpegenc.js", "/export-worker.js", "/explore.js", "/srgb.icc"):
                p = os.path.join(RES, u.path[1:])
                if not os.path.exists(p):
                    return self.send(404, {"error": "missing " + u.path[1:]})
                return self.send(200, open(p, "rb").read(), "text/javascript" if p.endswith(".js") else "application/vnd.iccprofile" if p.endswith(".icc") else "application/json")
            if u.path == "/api/config":
                s = load_settings()
                return self.send(200, {"saveprocess": bool(SAVEPROCESS), "engine": engine(), "nef_dir": s["nef_dir"],
                                       "save_dir": s["save_dir"], "version": VERSION, "session": not os.environ.get("NP3_NO_SESSION")})
            if u.path == "/api/session":  # the look and photos from last time
                return self.send(200, load_session())
            if u.path == "/api/update":
                return self.send(200, check_update())
            if u.path == "/api/open":  # only GitHub links, opened in the normal browser
                link = q.get("url", [""])[0]
                if UPDATE_REPO and link.startswith(f"https://github.com/{UPDATE_REPO}/"):
                    webbrowser.open(link)
                return self.send(200, {"ok": True})
            if u.path == "/api/reveal":
                p = q.get("path", [""])[0]
                p = p if os.path.exists(p) else load_settings()["save_dir"]
                os.makedirs(p, exist_ok=True) if not os.path.exists(p) else None
                if IS_WIN:
                    subprocess.Popen(["explorer", "/select,", p] if os.path.isfile(p) else ["explorer", p])
                return self.send(200, {"ok": True})
            if u.path == "/api/template":  # a truly blank Flexible Color (every colour control neutral, straight curve)
                b = F.build(open(TEMPLATE, "rb").read(), F.BLANK)
                st, info = F.parse(b)
                return self.send(200, {"b64": base64.b64encode(b).decode(), "state": st, "info": info, "file": "template.NP3"})
            if u.path == "/api/thumb":
                p = q.get("path", [""])[0]
                if not os.path.isfile(p):
                    return self.send(404, {"error": "That photo isn't there any more (moved or renamed?)."})
                try:
                    return self.send(200, nef_thumb(p, int(q.get("size", ["240"])[0])), "image/jpeg")
                except ValueError as e:
                    return self.send(415, {"error": str(e)})
            if u.path == "/api/nefhead":  # the start of a NEF (its EXIF), for the exported JPEG's metadata
                p = q.get("path", [""])[0]
                if not (p.lower().endswith(".nef") and os.path.isfile(p)):
                    return self.send(404, {"error": "That photo isn't there any more (moved or renamed?)."})
                with open(p, "rb") as f:
                    return self.send(200, f.read(1 << 20), "application/octet-stream")
            if u.path == "/api/imported":
                return self.send(200, {"path": imported(q.get("key", [""])[0])})
            if u.path == "/api/nefs":
                d = q.get("dir", [""])[0].strip().strip('"')
                if not os.path.isdir(d):
                    return self.send(400, {"error": "That folder doesn't exist."})
                files = sorted(f for f in os.listdir(d) if f.lower().endswith(".nef"))
                store_settings(nef_dir=d)
                return self.send(200, {"dir": d, "files": files, "paths": [os.path.join(d, f) for f in files]})
        except Exception as e:
            return self.send(500, {"error": str(e)})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        u = urlparse(self.path)
        try:
            if u.path == "/api/savejpeg":  # body is the finished JPEG; never overwrites: adds _2, _3, ...
                q = parse_qs(u.query); n = int(self.headers.get("Content-Length") or 0); data = self.rfile.read(n)
                if data[:2] != b"\xff\xd8":
                    return self.send(400, {"error": "The exported image didn't come through. Try Export JPEG again."})
                name = "".join("-" if c in '<>:"/\\|?*' or ord(c) < 32 else c for c in q.get("name", ["photo.jpg"])[0]).strip() or "photo.jpg"
                if not name.lower().endswith(".jpg"):
                    name += ".jpg"
                d = os.path.join(load_settings()["save_dir"], "JPEG"); os.makedirs(d, exist_ok=True)
                stem, path, i = name[:-4], os.path.join(d, name), 2
                while True:
                    try:
                        with open(path, "xb") as f:  # "x": fails if the file exists, so nothing is ever overwritten
                            f.write(data)
                        break
                    except FileExistsError:
                        path = os.path.join(d, f"{stem}_{i}.jpg"); i += 1
                return self.send(200, {"path": path, "name": os.path.basename(path), "dir": d})
            if u.path == "/api/import":  # body is the photo's bytes
                q = parse_qs(u.query); n = int(self.headers.get("Content-Length") or 0)
                try:
                    return self.send(200, {"path": import_copy(q.get("key", [""])[0], q.get("name", ["photo.NEF"])[0], self.rfile.read(n))})
                except ValueError as e:
                    return self.send(415, {"error": str(e)})
            j = self.body()
            if u.path == "/api/session":
                store_session(j)
                return self.send(200, {"ok": True})
            if u.path == "/api/parse":
                b = base64.b64decode(j["b64"])
                st, info = F.parse(b)
                if "blender" not in info["has"]:
                    info["warning"] = "This isn't a Flexible Color profile, so only some controls can be edited."
                return self.send(200, {"state": st, "info": info})
            if u.path == "/api/simplify":
                return self.send(200, {"curve": F.simplify_points(j["curve"], int(j.get("n", 7)))})
            if u.path == "/api/lut":
                return self.send(200, {"lut": F.curve_lut(j["curve"]).round(4).tolist()})
            if u.path == "/api/engine":  # switch between NX Studio previews and the built-in engine
                want = j.get("engine")
                if want not in ("nx", "builtin"):
                    return self.send(400, {"error": "engine must be nx or builtin"})
                store_settings(engine=want)
                return self.send(200, {"engine": engine()})
            base = base64.b64decode(j["b64"])
            if u.path == "/api/render":
                seq = int(j.get("seq", 0)); LATEST["seq"] = max(LATEST["seq"], seq)
                nef = j["nef"]
                if not os.path.isfile(nef):
                    return self.send(400, {"error": "Pick a NEF to preview."})
                mode = j.get("mode")
                if j.get("full"):  # full resolution, raw RGB (width/height in headers): zoomed-in view and export
                    if engine() == "builtin":
                        if mode != "base":
                            return self.send(409, {"error": "The built-in engine applies the look in the page."})
                        w, h, data = builtin_base_full(nef)
                    else:
                        np3 = F.build(open(TEMPLATE, "rb").read(), F.BLANK) if mode in ("neutral", "base") else F.build(base, j["state"])
                        fseq = int(j.get("fseq", 0)); LATEST["full"] = max(LATEST["full"], fseq)
                        with RENDER_LOCK:
                            if fseq and fseq < LATEST["full"]:
                                return self.send(204, b"")  # a newer zoomed-in render is waiting; skip this one
                            w, h, data = nx_full(nef, np3)
                    return self.send(200, data, "application/octet-stream", {"X-Width": str(w), "X-Height": str(h)})
                if engine() == "builtin":
                    if mode != "base":
                        return self.send(409, {"error": "Exact renders need NX Studio; the built-in engine previews in the page."})
                    return self.send(200, builtin_base_jpeg(nef, int(j.get("width", 1400))), "image/jpeg")
                if mode == "original":
                    np3 = base
                elif mode in ("neutral", "base"):  # blank Flexible Color: "no look", and the instant preview's start
                    np3 = F.build(open(TEMPLATE, "rb").read(), F.BLANK)
                else:
                    np3 = F.build(base, j["state"])
                with RENDER_LOCK:
                    if seq and seq < LATEST["seq"] and j.get("mode") == "edit":
                        return self.send(204, b"")  # a newer edit is waiting; skip this one
                    data = render_jpeg(nef, np3, int(j.get("width", 1400)))
                return self.send(200, data, "image/jpeg")
            if u.path == "/api/download":
                out = F.build(base, j["state"])
                return self.send(200, out, "application/octet-stream", {"Content-Disposition": 'attachment; filename="PICCON%02d.NP3"' % int(j.get("slot", 1))})
            if u.path == "/api/save":
                out = F.build(base, j["state"])
                slot = int(j.get("slot", 1))
                if not 1 <= slot <= 99:
                    return self.send(400, {"error": "Slot must be 1-99."})
                root = (j.get("save_dir") or SAVE_DIR).strip().strip('"')
                name = F.parse(out)[0].get("name", "PROFILE")
                safe = "".join(c if c.isalnum() or c in " -_+." else "_" for c in name).strip() or "PROFILE"
                d = unique_dir(os.path.join(root, safe))
                os.makedirs(os.path.join(d, "NIKON", "CUSTOMPC"))
                p = os.path.join(d, "NIKON", "CUSTOMPC", f"PICCON{slot:02d}.NP3")
                with open(p, "xb") as f:
                    f.write(out)
                json.dump({"name": name, "slot": slot, "settings": F.parse(out)[0]}, open(os.path.join(d, "settings.json"), "x", encoding="utf-8"), indent=1)
                store_settings(save_dir=root)
                return self.send(200, {"path": p})
        except ValueError as e:
            return self.send(400, {"error": str(e)})
        except Exception as e:
            return self.send(500, {"error": f"{type(e).__name__}: {e}"})
        self.send(404, {"error": "not found"})


class Dialogs:
    """Windows file pickers for the page (window.pywebview.api): real paths, so photos are never copied."""
    def _dlg(self, kind, **kw):
        import webview
        FD = getattr(webview, "FileDialog", None)
        t = getattr(FD, kind) if FD else getattr(webview, kind + "_DIALOG")
        r = webview.windows[0].create_file_dialog(t, **kw)
        return list(r) if r else []

    def pick_photos(self):
        s = load_settings()
        return self._dlg("OPEN", allow_multiple=True, directory=s.get("nef_dir") or "", file_types=("Nikon RAW files (*.nef;*.NEF)", "All files (*.*)"))

    def pick_folder(self):
        s = load_settings(); r = self._dlg("FOLDER", directory=s.get("nef_dir") or "")
        return r[0] if r else ""


def main():
    ThreadingHTTPServer.allow_reuse_address = False  # on Windows "reuse" lets two copies share one port and answer each other's pages
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:  # port busy (another copy running?) - take any free one
        srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    srv.daemon_threads = True
    url = f"http://127.0.0.1:{srv.server_address[1]}"
    print(f"NP3 Editor {VERSION} running at {url}")
    if "--no-browser" in sys.argv:
        return srv.serve_forever()
    if "--browser" not in sys.argv:
        try:
            import webview
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            try:
                webview.settings["ALLOW_DOWNLOADS"] = True
            except Exception:
                pass
            webview.create_window(f"NP3 Editor {VERSION}", url, width=1500, height=950, min_size=(1000, 650), background_color="#141414", js_api=Dialogs())
            webview.start()
            return
        except Exception as e:
            print("App window unavailable, using the browser:", e)
    threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
