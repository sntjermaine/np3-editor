// Web / iPad build: answers the page's /api/... calls in the browser, so the editor runs with no server and no
// NX Studio. Photos are decoded on the device (LibRaw compiled to WebAssembly) and never leave it.
"use strict";
const NP3_LOCAL = (() => {
  const VERSION = "__VERSION__";  // filled in from the VERSION file by tools/build_web.py
  const photos = new Map();          // name -> File chosen with the photo picker
  let template = null, rawLut = null, rawN = 0, rawGains = null;

  const b64ToBytes = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const bytesToB64 = u => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const fail = (msg) => { throw new Error(msg); };

  async function loadTemplate() {
    if (!template) template = new Uint8Array(await (await fetch("template.NP3")).arrayBuffer());
    return template;
  }
  async function loadRawLut() {
    if (!rawLut) {
      const j = await (await fetch("raw_lut.json")).json(); rawN = j.n; rawGains = j.gains || null;
      rawLut = new Float32Array(await (await fetch("raw_lut.bin")).arrayBuffer());
    }
  }

  // LibRaw's output gamma (this WebAssembly build always applies it): invert to linear light. Constants are LibRaw's
  // own gamma_curve(0.45, 4.5) parameters, so the result matches the desktop decode (rawpy, linear) exactly.
  const G = (() => {
    const g = [0.45, 4.5, 0, 0, 0], bnd = [0, 1];
    for (let i = 0; i < 48; i++) { g[2] = (bnd[0] + bnd[1]) / 2; bnd[((g[2] / g[1]) ** -g[0] - 1) / g[0] - 1 / g[2] > -1 ? 1 : 0] = g[2]; }
    g[3] = g[2] / g[1]; g[4] = g[2] * (1 / g[0] - 1);
    const inv = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) { const v = i / 65535; inv[i] = v < g[2] ? v / g[1] : ((v + g[4]) / (1 + g[4])) ** (1 / g[0]); }
    return inv;
  })();
  const ENC = new Float32Array(65537).map((_, i) => { const v = i / 65536; return v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055; });

  // NX brightens the frame edges when vignette control is on, and lifts shadows with Active D-Lighting; both are
  // fitted from photo pairs (raw_lut.json "gains") and applied in linear light before the colour table.
  const LUMA = [.2126, .7152, .0722];
  function gainsFor(G, meta, W, H) {
    if (!G) return null;
    const v = G.vig[meta.vignette], a = G.adl[meta.adl], KN = G.knots_log2Y;
    if (!v && !a) return null;
    const c = v && (G.vig_lens[meta.lens] || G.vig_generic), cx = (W - 1) / 2, cy = (H - 1) / 2;
    const interp = (t, ys) => { if (t <= KN[0]) return ys[0]; for (let i = 1; i < KN.length; i++) if (t <= KN[i]) { const u = (t - KN[i - 1]) / (KN[i] - KN[i - 1]); return ys[i - 1] * (1 - u) + ys[i] * u; } return ys[ys.length - 1]; };
    return (x, y, r, g, b) => {
      let k = 1;
      if (v) { const r2 = (((x - cx) / cx) ** 2 + ((y - cy) / cy) ** 2) / 2; k = Math.exp(v.strength * (c[0] * r2 + c[1] * r2 * r2)); }
      if (a) k *= Math.exp(interp(Math.log2(Math.max(k * (LUMA[0] * r + LUMA[1] * g + LUMA[2] * b), 2 ** -12)), a));
      return k;
    };
  }

  // full = true: the photo's full resolution (no half-size decode, no shrink), returned as raw RGB bytes for the
  // zoomed-in view and export. Otherwise a PNG at about `width` (the fit-to-window preview).
  async function decode(file, width, full) {
    await loadRawLut();
    const {default: LibRaw} = await import("./libraw/index.js");
    const raw = new LibRaw();
    try {
      await raw.open(new Uint8Array(await file.arrayBuffer()), {halfSize: !full, useCameraWb: true, noAutoBright: true, outputBps: 16, outputColor: 1});
      const im = await raw.imageData();
      const W = im.width, H = im.height, src = im.data, f = full ? 1 : Math.max(1, Math.floor(Math.max(W, H) / width));
      const gain = gainsFor(rawGains, NEFMETA.parse(await file.slice(0, 1 << 20).arrayBuffer()), W, H);
      const CH = full ? 3 : 4;  // full: RGB only (a 24 MP photo is 70 MB instead of 97)
      const w = Math.floor(W / f), h = Math.floor(H / f), out = new Uint8ClampedArray(w * h * CH), N = rawN, S = N - 1, L = rawLut;
      const sR = N * N * 3, sG = N * 3, inv = 1 / (f * f);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0;  // box-average in linear light, like the desktop build
        for (let dy = 0; dy < f; dy++) { let p = ((y * f + dy) * W + x * f) * 3; for (let dx = 0; dx < f; dx++, p += 3) { r += G[src[p]]; g += G[src[p + 1]]; b += G[src[p + 2]]; } }
        if (gain) { const k = gain(x * f + (f - 1) / 2, y * f + (f - 1) / 2, r * inv, g * inv, b * inv); r *= k; g *= k; b *= k; }
        const e = v => ENC[Math.min(65536, Math.round(v * inv * 65536))];
        const fr = Math.min(S - 1e-6, e(r) * S), fg = Math.min(S - 1e-6, e(g) * S), fb = Math.min(S - 1e-6, e(b) * S);
        const r0 = fr | 0, g0 = fg | 0, b0 = fb | 0, dr = fr - r0, dg = fg - g0, db = fb - b0, o = ((r0 * N + g0) * N + b0) * 3, q = (y * w + x) * CH;
        for (let c = 0; c < 3; c++) {
          const c00 = L[o + c] * (1 - db) + L[o + 3 + c] * db, c01 = L[o + sG + c] * (1 - db) + L[o + sG + 3 + c] * db;
          const c10 = L[o + sR + c] * (1 - db) + L[o + sR + 3 + c] * db, c11 = L[o + sR + sG + c] * (1 - db) + L[o + sR + sG + 3 + c] * db;
          out[q + c] = ((c00 * (1 - dg) + c01 * dg) * (1 - dr) + (c10 * (1 - dg) + c11 * dg) * dr) * 255;  // Uint8ClampedArray rounds on store
        }
        if (CH === 4) out[q + 3] = 255;
      }
      if (full) return new Response(out, {headers: {"X-Width": String(w), "X-Height": String(h)}});
      const cv = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), {width: w, height: h});
      cv.getContext("2d").putImageData(new ImageData(out, w, h), 0, 0);
      return cv.convertToBlob ? await cv.convertToBlob({type: "image/png"}) : await new Promise(res => cv.toBlob(res, "image/png"));
    } finally { raw.dispose(); }  // frees the decoder's memory (matters on iPad)
  }

  async function api(path, body, raw) {
    const u = new URL(path, location.href), p = u.pathname.replace(/^.*\/api\//, "/api/");
    const ret = (obj) => raw ? new Response(JSON.stringify(obj)) : obj;
    if (body === undefined) {  // GET
      if (p === "/api/config") return ret({saveprocess: false, engine: "builtin", web: true, nef_dir: "", save_dir: "", version: VERSION});
      if (p === "/api/update") return ret({enabled: false, current: VERSION});
      if (p === "/api/template") {
        const b = NP3F.build(await loadTemplate(), NP3F.BLANK), [state, info] = NP3F.parse(b);
        return ret({b64: bytesToB64(b), state, info, file: "template.NP3"});
      }
      if (p === "/api/reveal" || p === "/api/open") return ret({ok: true});
      fail("not available in the web version");
    }
    if (p === "/api/parse") {
      const [state, info] = NP3F.parse(b64ToBytes(body.b64));
      if (!info.has.includes("blender")) info.warning = "This isn't a Flexible Color profile, so only some controls can be edited.";
      return ret({state, info});
    }
    if (p === "/api/simplify") return ret({curve: NP3F.simplifyPoints(body.curve, body.n || 7)});
    if (p === "/api/download" || p === "/api/save") {
      const out = NP3F.build(b64ToBytes(body.b64), body.state);
      return new Response(new Blob([out], {type: "application/octet-stream"}));
    }
    if (p === "/api/render") {
      if (body.mode !== "base") fail("Exact renders need NX Studio on a computer.");
      const f = photos.get(body.nef); if (!f) fail("Pick a photo first.");
      if (body.full) return await decode(f, 0, true);
      return new Response(await decode(f, body.width || 1400));
    }
    fail("not available in the web version");
  }
  let nextId = 0;
  function addPhoto(file) { const id = `${++nextId}:${file.name}`; photos.set(id, file); return id; }
  function dropPhoto(id) { photos.delete(id); }
  return {api, addPhoto, dropPhoto, VERSION};
})();
