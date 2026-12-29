// Learning by trying things (see DESIGN.md): undo/redo, the saved session, "what does this slider touch?", live slider
// colours, plain-language help and Variations. Loaded after the main script in index.html, which calls the few hooks
// in XP at the bottom. Nothing here changes how a look is rendered or how an NP3 is written: it only sets the same
// slider values a person could set by hand.
"use strict";
const XP = (() => {
  const guarded = f => (...a) => { try { return f(...a); } catch (e) { console.warn("NP3 Editor (explore):", e); } };  // an extra must never break editing
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

  // ---------- names and one-sentence explanations ----------
  const cap1 = s => s[0].toUpperCase() + s.slice(1);
  const PART = {hue: "hue", chroma: "chroma", bright: "brightness"}, ZN = {shadow: "Shadows", mid: "Midtones", high: "Highlights"};
  const NAMES = {sharp: "Sharpening", mid: "Mid-range", clar: "Clarity", sat: "Saturation", gr_blend: "Blending", gr_balance: "Balance", curve: "Tone curve", name: "Name"};
  function nameOf(key) {
    key = key.replace(/_auto$/, ""); if (NAMES[key]) return NAMES[key];
    const [g, a, b] = key.split("_"); return g === "bl" ? `${cap1(a)} ${PART[b]}` : g === "gr" ? `${ZN[a]} ${PART[b]}` : key;
  }
  function explain(key) {
    const [g, a, b] = key.split("_");
    if (g === "bl") return {hue: `Shifts the ${a}s toward a neighbouring colour.`, chroma: `Makes the ${a}s richer or greyer. All the way down turns them black and white.`, bright: `Makes the ${a}s lighter or darker.`}[b];
    if (key === "gr_blend") return "How softly the three tints melt into each other. Low keeps shadows, midtones and highlights apart; high mixes them.";
    if (key === "gr_balance") return "Which tint wins the middle ground: one way gives the shadow tint more of the photo, the other way the highlight tint.";
    if (g === "gr") return {hue: `The colour of the tint in the ${ZN[a].toLowerCase()}.`, chroma: `How strong the tint in the ${ZN[a].toLowerCase()} is. 0 is no tint.`, bright: `Lifts or lowers just the ${ZN[a].toLowerCase()}.`}[b];
    return {sat: "Makes every colour richer or greyer together.", sharp: "Crispness of the finest edges.", mid: "Crispness of medium-sized detail, like fabric or leaves.", clar: "Local contrast: up looks gritty, down looks soft."}[key];
  }

  // ---------- undo / redo ----------
  // One list of steps for everything: sliders, curve, name, Match, Build look, Revert, even opening another profile.
  // A drag is one step. Each step remembers which profile it belongs to, so undoing past an Open brings the last one back.
  const H = {list: [], pos: -1, timer: null, down: false, label: null, busy: false};
  const docNow = () => ({b64: baseB64, orig, info, label: $("fileLabel").textContent});
  const same = (a, json) => a && a.doc.orig === orig && a.json === json;
  function describe(prev, next) {
    const a = JSON.parse(prev), keys = [...new Set([...Object.keys(a), ...Object.keys(next)])].filter(k => JSON.stringify(a[k]) !== JSON.stringify(next[k]));
    const names = [...new Set(keys.map(nameOf))];
    return {label: names.length <= 2 ? names.join(" and ") : `${names.length} settings`, keys};
  }
  function commit() {
    clearTimeout(H.timer); H.timer = null; if (!st || H.busy) return;
    const json = JSON.stringify(st), last = H.list[H.pos]; if (same(last, json)) { H.label = null; return; }
    const d = last && last.doc.orig === orig ? describe(last.json, st) : {label: "Open " + $("fileLabel").textContent, keys: []};
    H.list.length = H.pos + 1; H.list.push({json, doc: last && last.doc.orig === orig ? last.doc : docNow(), label: H.label || d.label, keys: d.keys});
    if (H.list.length > 200) H.list.shift(); H.pos = H.list.length - 1; H.label = null; buttons(); saveSoon();
  }
  function touch() {  // something may have changed: make it a step once it settles
    if (!st) return; clearTimeout(H.timer); H.timer = setTimeout(() => H.down || commit(), 400); tracksSoon();
  }
  const flush = () => { if (H.timer) commit(); };
  function buttons() {
    const u = H.pos > 0, r = H.pos < H.list.length - 1;
    for (const [b, on, t] of [[$("undoBtn"), u, u && `Undo: ${H.list[H.pos].label} (Ctrl+Z)`], [$("redoBtn"), r, r && `Redo: ${H.list[H.pos + 1].label} (Ctrl+Y)`]]) { b.disabled = !on; b.title = on ? t : b === $("undoBtn") ? "Nothing to undo" : "Nothing to redo"; }
  }
  function go(dir) {
    flush(); const step = H.list[dir < 0 ? H.pos : H.pos + 1], to = H.list[H.pos + dir]; if (!to || !step) return;
    if (window.beforeOff) beforeOff();
    H.pos += dir; H.busy = true;
    if (to.doc.orig !== orig) { splitCache.clear(); splitImg = null; exact = null; Z.orig = null; baseB64 = to.doc.b64; orig = to.doc.orig; info = to.doc.info; $("fileLabel").textContent = to.doc.label; }
    st = JSON.parse(to.json);
    const k = step.keys.length && step.keys.every(x => x.slice(0, 2) === step.keys[0].slice(0, 2)) ? step.keys[0].split("_") : [];  // show the control that moved
    if (k[0] === "bl") curBand = BANDS.indexOf(k[1]); else if (k[0] === "gr" && ZN[k[1]]) curZone = ZONES.findIndex(z => z[0] === k[1]);
    syncAll(); H.busy = false; refresh(true); clearTimeout(H.timer); H.timer = null;
    for (const key of step.keys) { const r = rows[key.replace(/_auto$/, "")]; if (r) { r.row.classList.remove("flash"); void r.row.offsetWidth; r.row.classList.add("flash"); } }
    buttons(); saveSoon(); if (V.open) variations(); status(`${dir < 0 ? "Undid" : "Redid"}: ${step.label}.`);
  }
  $("undoBtn").onclick = () => go(-1); $("redoBtn").onclick = () => go(1);
  addEventListener("pointerdown", guarded(() => { flush(); H.down = true; }), true);  // a new press closes the previous step
  for (const t of ["pointerup", "pointercancel"]) addEventListener(t, () => { H.down = false; if (H.timer) setTimeout(guarded(flush), 0); }, true);
  addEventListener("keydown", guarded(e => {
    if (e.key === "Escape" && V.open) return closeVariations();
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return; const k = e.key.toLowerCase(); if (k !== "z" && k !== "y") return;
    if (e.target.matches && e.target.matches("input[type=text]")) return;  // typing: the text box has its own undo
    e.preventDefault(); if (e.target.type === "number") e.target.blur(); go(k === "y" || e.shiftKey ? 1 : -1);
  }));

  // ---------- the session: pick up where you left off ----------
  // PC: a small file beside the settings (photos are remembered by their path). iPad / browser: this browser's own storage,
  // with a copy of the last few photos, because a web page isn't allowed to reopen files by itself. Nothing is uploaded.
  const S = {ready: false, timer: null, off: false, db: null, stored: new Set(), max: 8, maxBytes: 400e6};
  const idb = () => S.db || (S.db = new Promise((res, rej) => {
    const r = indexedDB.open("np3-editor", 1); r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("photos"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const dbDo = async (store, mode, f) => { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(store, mode), q = f(t.objectStore(store)); t.oncomplete = () => res(q && q.result); t.onerror = t.onabort = () => rej(t.error); }); };
  const sidOf = it => it.sid || (it.sid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  function snapshot() {
    const s = {v: 1, t: Date.now(), slot: +$("slot").value, crop: CROP.on, cur: COL.items.indexOf(COL.cur), photos: COL.items.map(it => ({name: it.name, path: it.path, key: it.path ? undefined : it.key, sid: cfg.web ? sidOf(it) : undefined, cropPos: it.cropPos}))};
    if (st) Object.assign(s, {st, orig, info, b64: baseB64, label: $("fileLabel").textContent});
    return s;
  }
  let writing = Promise.resolve();
  function save(leaving) {
    clearTimeout(S.timer); S.timer = null; if (!S.ready || S.off) return writing; const s = snapshot();
    if (!cfg.web) return writing = fetch("/api/session", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(s), keepalive: !!leaving && JSON.stringify(s).length < 60000}).catch(() => {});
    if (leaving) { try { localStorage.setItem("np3-session", JSON.stringify(s)); } catch (_) {} }  // the database may not finish while the page closes; this does
    const items = COL.items.slice();
    return writing = writing.then(async () => {
      await dbDo("kv", "readwrite", o => o.put(s, "session")); if (leaving) return;
      // the open photo first, then the newest, within a limit that's kind to the iPad's storage
      const keep = new Set(); let bytes = 0;
      for (const it of [COL.cur, ...items.slice().reverse()]) if (it && it.file && items.includes(it) && !keep.has(it) && keep.size < S.max && bytes + it.file.size <= S.maxBytes) { keep.add(it); bytes += it.file.size; }
      const want = new Set([...keep].map(sidOf)), have = await dbDo("photos", "readonly", o => o.getAllKeys());
      for (const k of have) if (!want.has(k)) await dbDo("photos", "readwrite", o => o.delete(k));
      for (const it of keep) if (!have.includes(it.sid)) await dbDo("photos", "readwrite", o => o.put(it.file, it.sid));
    }).catch(e => console.warn("NP3 Editor: couldn't save the session", e));  // private browsing or full storage: carry on without
  }
  function saveSoon() { if (!S.ready || S.off) return; clearTimeout(S.timer); S.timer = setTimeout(guarded(() => save(false)), 700); }
  addEventListener("pagehide", guarded(() => { flush(); if (S.timer) save(true); }));
  document.addEventListener("visibilitychange", guarded(() => { if (document.hidden) { flush(); if (S.timer) save(true); } }));
  async function restore() {
    const trying = "np3-restoring"; let s = null, missing = 0;
    try {
      s = cfg.web ? await dbDo("kv", "readonly", o => o.get("session")) : await (await fetch("/api/session")).json();
      if (cfg.web) { const q = JSON.parse(localStorage.getItem("np3-session") || "null"); if (q && (!s || q.t > s.t)) s = q; }
      if (!s || s.v !== 1 || st || COL.items.length) return;  // nothing saved, or you've already started something
      const crashed = localStorage.getItem(trying) === "1"; localStorage.setItem(trying, "1");  // still set next time = reopening the photo took the page down
      let photos = crashed ? [] : s.photos || [], items = [];
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i], it = {id: ++COL.seq, name: p.name, cropPos: p.cropPos, was: i};
        if (cfg.web) { const f = await dbDo("photos", "readonly", o => o.get(p.sid)); if (!f) { missing++; continue; } it.sid = p.sid; it.file = f instanceof File ? f : new File([f], p.name); }
        else { if (!p.path) { missing++; continue; } it.path = p.path; }
        items.push(it);
      }
      if (st || COL.items.length) return localStorage.removeItem(trying);
      if (s.st && s.orig && s.b64) {
        $("slot").value = s.slot || 1; load(s.b64, s.orig, s.info || {}, s.label || "last look"); commit();
        st = s.st; H.label = "changes from last time"; syncAll(); commit();
      }
      if (items.length) {
        COL.items.push(...items); renderStrip(); COL.thumbQ.push(...items); pumpThumbs(); if (s.crop) { CROP.on = true; $("cropBtn").classList.add("on"); $("out").classList.add("crop"); }
        await openItem(items.find(x => x.was === s.cur) || items[0]);
      }
      localStorage.removeItem(trying);
      if (!s.st && !items.length) return;
      status(crashed ? "Your look is back. The photos were left out because reopening them didn't finish last time." : "Picked up where you left off." + (missing ? ` ${plural(missing, "photo")} couldn't be found again${cfg.web ? " (only the last few are kept)" : ""}.` : ""));
      const b = el("button", "", "Start fresh"); b.onclick = startFresh; $("status").append(b);
    } catch (e) { console.warn("NP3 Editor: couldn't restore the last session", e); localStorage.removeItem(trying); }
  }
  async function startFresh() { S.off = true; clearTimeout(S.timer); await writing; if (cfg.web) { localStorage.removeItem("np3-session"); await dbDo("kv", "readwrite", o => o.clear()); await dbDo("photos", "readwrite", o => o.clear()); } else await fetch("/api/session", {method: "POST", body: "{}"}); location.reload(); }

  // ---------- "what does this slider touch?" ----------
  // Hold a slider's name: the look is worked out with the slider pushed both ways, and the parts of the photo that
  // would move stay lit while the rest goes dark grey. Works for every colour control, whatever it does inside.
  const A = {cv: null, key: null, timer: null, note: null};
  const PUSH = {hue: 40, chroma: 40, bright: 40, sat: 35, gr_blend: 100, gr_balance: 100};
  function pushed(key, dir) {
    const s = clone(st), part = key.split("_")[2], turn = /^gr_.*_hue$/.test(key), by = PUSH[key] || PUSH[part] || 30;
    if (turn) s[key] = (s[key] + dir * 70 + 360) % 360;
    else { const r = rows[key].rng; s[key] = Math.min(+r.max, Math.max(+r.min, s[key] + dir * by)); }
    return s;
  }
  function reach(key) {  // how far each colour of the 17^3 table moves (ΔE) between the two pushes
    const a = lookTable(pushed(key, -1)), b = lookTable(pushed(key, 1)), n = a.length / 3, out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const p = EMU.rgb2lab(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]), q = EMU.rgb2lab(b[i * 3], b[i * 3 + 1], b[i * 3 + 2]); out[i] = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
    return out;
  }
  function whyNothing(key) {
    const z = key.split("_"); if (!st || z[0] !== "gr") return "";
    const tint = ["shadow", "mid", "high"].some(k => st[`gr_${k}_chroma`] || st[`gr_${k}_bright`]);
    if (key === "gr_blend" || key === "gr_balance") return tint ? "" : " Nothing to blend yet: give Shadows, Midtones or Highlights some Chroma or Brightness first.";
    return z[2] === "hue" && !st[`gr_${z[1]}_chroma`] ? " It does nothing until Chroma is above 0." : "";
  }
  function showReach(key) {
    A.key = key; A.cv = null; const label = nameOf(key), text = explain(key); let tail = "";
    if (["sharp", "mid", "clar"].includes(key)) tail = builtin() ? " This preview can't show it; you'll see it in photos from the camera." : " You'll see it when the exact render lands, best at 100% zoom.";
    else if (st && st[key] !== undefined && EMU.ready() && (tail = whyNothing(key)) === "" && neutralImg && cur.width === neutralImg.width && cur.height === neutralImg.height) {
      const D = reach(key), w = neutralImg.width, h = neutralImg.height, src = neutralImg.data, n = w * h, v = new Float32Array(n), N = 17, S1 = 16;
      for (let i = 0, p = 0; i < n; i++, p += 4) {
        const fr = Math.min(S1 - 1e-6, src[p] / 255 * S1), fg = Math.min(S1 - 1e-6, src[p + 1] / 255 * S1), fb = Math.min(S1 - 1e-6, src[p + 2] / 255 * S1), r = fr | 0, g = fg | 0, b = fb | 0, x = fr - r, y = fg - g, z = fb - b, o = (r * N + g) * N + b;
        const m = q => D[q] * (1 - z) + D[q + 1] * z; v[i] = (m(o) * (1 - y) + m(o + N) * y) * (1 - x) + (m(o + N * N) * (1 - y) + m(o + N * N + N) * y) * x;
      }
      const smp = []; for (let i = 0; i < n; i += 53) smp.push(v[i]); smp.sort((a, b) => a - b); const top = smp[Math.floor(smp.length * .995)];
      const px = cur.getContext("2d").getImageData(0, 0, w, h), d = px.data; let lit = 0;
      for (let i = 0, p = 0; i < n; i++, p += 4) {
        let m = top < 1 ? 0 : Math.min(1, Math.max(0, (v[i] / top - .1) / .45)); m = m * m * (3 - 2 * m); if (m > .5) lit++;
        const g = (.2126 * d[p] + .7152 * d[p + 1] + .0722 * d[p + 2]) * .3; d[p] = g + (d[p] - g) * m; d[p + 1] = g + (d[p + 1] - g) * m; d[p + 2] = g + (d[p + 2] - g) * m;
      }
      A.cv = document.createElement("canvas"); A.cv.width = w; A.cv.height = h; A.cv.getContext("2d").putImageData(px, 0, 0); A.share = lit / n;
      tail = lit / n < .002 ? " Hardly anything in this photo responds to it." : ` Lit up: the ${lit / n > .985 ? "whole photo" : Math.max(1, Math.round(lit / n * 100)) + "% of this photo"} it changes.`;
    }
    const nt = $("reachNote"); nt.textContent = ""; nt.append(el("b", "", label), " " + text + tail); nt.hidden = false; if (cur.width && nef) present();
  }
  function hideReach() { clearTimeout(A.timer); if (!A.key) return; A.key = null; A.cv = null; $("reachNote").hidden = true; if (cur.width && nef) present(); }
  for (const key in rows) {
    const lab = rows[key].lab; lab.title = `${explain(key)} Hold to see what it changes; double-click for the opened value`; lab.classList.add("hold");
    lab.addEventListener("pointerdown", e => { clearTimeout(A.timer); A.timer = setTimeout(guarded(() => showReach(key)), 180); try { lab.setPointerCapture(e.pointerId); } catch (_) {} });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) lab.addEventListener(t, hideReach);
    lab.addEventListener("contextmenu", e => e.preventDefault());  // a long press on a touch screen
  }

  // ---------- live slider colours ----------
  // Each track shows what this photo's own colour would become along the slider, worked out by the same look engine.
  const T = {img: null, rep: null, raf: false};
  const RANGE = {red: [.75, .3, .25], orange: [.8, .5, .28], yellow: [.8, .72, .3], green: [.32, .6, .32], cyan: [.3, .62, .68], blue: [.28, .4, .75], purple: [.5, .34, .7], magenta: [.75, .33, .58]};
  function representatives() {  // one typical colour per Blender band, taken from the photo where it has any
    if (T.img === neutralImg && T.rep) return T.rep; const rep = Object.assign({}, RANGE), own = {};
    if (neutralImg) {
      const bins = Array.from({length: 36}, () => [0, 0, 0, 0]), d = neutralImg.data, step = Math.max(1, Math.floor(d.length / 4 / 6000)) * 4;
      for (let p = 0; p < d.length; p += step) { const c = [d[p] / 255, d[p + 1] / 255, d[p + 2] / 255], L = EMU.rgb2lab(...c), C = Math.hypot(L[1], L[2]); if (C < 12 || L[0] < 12 || L[0] > 95) continue;
        const q = bins[Math.floor((Math.atan2(L[2], L[1]) / Math.PI * 180 + 360) % 360 / 10)]; q[0] += c[0] * C; q[1] += c[1] * C; q[2] += c[2] * C; q[3] += C; }
      const blank = EMU.settings({}), total = bins.reduce((a, q) => a + q[3], 0);
      for (const q of bins) if (q[3] > total * .004) { const c = [q[0] / q[3], q[1] / q[3], q[2] / q[3]], w = EMU.bandInfo(blank, c).w; w.forEach((k, i) => { const s = k * q[3]; if (k > .5 && s > (own[BANDS[i]] || 0)) { own[BANDS[i]] = s; rep[BANDS[i]] = c; } }); }
    }
    T.img = neutralImg; T.main = Object.keys(own).sort((a, b) => own[b] - own[a])[0] || "orange"; return T.rep = rep;
  }
  const TONE = {shadow: .2, mid: .48, high: .8}, css = c => `rgb(${c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255)).join()})`;
  function track(key, n, read) { const r = rows[key].rng, cs = []; for (let i = 0; i <= n; i++) cs.push(css(read(+r.min + (r.max - r.min) * i / n))); r.style.setProperty("--track", `linear-gradient(90deg,${cs.join()})`); }
  function tracks() {
    if (!st || !EMU.ready()) return; const rep = representatives(), s = EMU.settings(st);
    if (st.sat !== undefined) { const c = rep[T.main], was = s.sat; track("sat", 8, v => { s.sat = v; return EMU.colorOf(s, c); }); s.sat = was; }
    const b = BANDS[curBand]; if (st[`bl_${b}_hue`] !== undefined) { const c = M.src && EMU.bandInfo(s, M.src).w[curBand] > .5 ? M.src : rep[b];
      ["hue", "chroma", "bright"].forEach((k, i) => { const was = s.bl[curBand][i]; track(`bl_${b}_${k}`, 8, v => { s.bl[curBand][i] = v; return EMU.colorOf(s, c); }); s.bl[curBand][i] = was; }); }
    const z = ZONES[curZone][0]; if (st[`gr_${z}_hue`] !== undefined) { const c = [TONE[z], TONE[z], TONE[z]], g = s.gr[curZone], was = g.slice();
      g[1] = Math.max(35, was[1]); track(`gr_${z}_hue`, 18, v => { g[0] = v; return EMU.colorOf(s, c); }); g[0] = was[0];  // shown at 35 or more, so the hues can be told apart before there's any tint
      track(`gr_${z}_chroma`, 6, v => { g[1] = v; return EMU.colorOf(s, c); }); g[1] = was[1];
      track(`gr_${z}_bright`, 6, v => { g[2] = v; return EMU.colorOf(s, c); }); g[2] = was[2]; }
  }
  function tracksSoon() { if (T.raf) return; T.raf = true; requestAnimationFrame(() => { T.raf = false; guarded(tracks)(); }); }

  // ---------- plain-language help, readable on a touch screen ----------
  const HELP = {
    refSec: ["Drop in a picture whose colours you love, tap Build look, and the sliders move toward it.", "Strength: how far to go. Undo brings your own look back.", "Same scene: use it when both pictures show the same moment; the match is much closer."],
    detail: ["Sharpening, Mid-range and Clarity work on finer to coarser detail.", "Auto lets the camera decide."],
    satBox: ["All colours at once. For one colour, use the Color Blender."],
    blender: ["Pick a colour chip, then change just that colour. A dot marks chips you've changed.", "Hue turns it into a neighbour, Chroma makes it richer or greyer, Brightness lighter or darker.", "Match does it for you: pick a colour in the photo, choose what it should become, tap Match.", "Pin holds several colours at once; Keep makes one stay as it is."],
    zoneVals: ["Tints the dark, middle or bright parts. Drag inside the wheel: direction is the colour, distance is the strength.", "Blending is how softly the tints melt together. Balance decides which one gets more of the photo."],
    curve: ["Left is dark, right is bright. Pull the line up to brighten that part, down to darken it.", "A gentle S adds contrast. Lifting the left end gives a faded, matte look.", "Double-click or double-tap the line to add or remove a point."],
  };
  for (const id in HELP) {
    const sec = $(id).closest("section"), h = sec.querySelector("h3"), b = el("button", "q", "?"), box = el("div", "help"); box.hidden = true; b.title = "What does this do?"; b.setAttribute("aria-label", "What does this section do?"); b.setAttribute("aria-expanded", "false");
    HELP[id].forEach(t => box.append(el("p", "", t))); if (sec.querySelector(".hold")) box.append(el("p", "tip", "Hold a slider's name to see what it changes in your photo."));
    b.onclick = () => { box.hidden = !box.hidden; b.classList.toggle("on", !box.hidden); b.setAttribute("aria-expanded", String(!box.hidden)); }; h.append(b); h.after(box);
  }

  // ---------- Variations ----------
  // Small versions of the open photo, each nudged one way. Tap one to keep it, then the next round starts from there.
  const V = {open: false, run: 0, surprise: 0};
  const canVary = () => st && st.curve && st.sat !== undefined && st.gr_mid_hue !== undefined && st.bl_red_hue !== undefined;
  const lim = (v, a, b) => Math.round(Math.min(b, Math.max(a, v)));
  function bend(s, f) {  // push the tone curve with f(x), keeping its points, always rising
    const at = curveFn(s.curve); let p = s.curve.length < 5 ? [...new Set([...s.curve.map(q => q[0]), 0, 64, 128, 192, 255])].sort((a, b) => a - b).map(x => [x, at(x / 255) * 255]) : clone(s.curve);
    let last = -1; s.curve = p.map(([x, y]) => { y = lim(y + f(x / 255) * 255, 0, 255); y = Math.max(y, Math.min(255, last + 1)); last = y; return [x, y]; });
  }
  function tint(s, z, lab, k) {  // add a tint toward a Lab hue angle to whatever tint the zone already has
    const a0 = EMU.gradeTintAngle(s[`gr_${z}_hue`]) * Math.PI / 180, c0 = s[`gr_${z}_chroma`], a = lab * Math.PI / 180, x = c0 * Math.cos(a0) + k * Math.cos(a), y = c0 * Math.sin(a0) + k * Math.sin(a);
    s[`gr_${z}_chroma`] = lim(Math.hypot(x, y), 0, 100); if (Math.hypot(x, y) > .5) s[`gr_${z}_hue`] = EMU.gradeHueFor((Math.atan2(y, x) * 180 / Math.PI + 360) % 360);
  }
  const IDEAS = {
    "Warmer": (s, k) => { tint(s, "mid", 70, 12 * k); tint(s, "high", 78, 9 * k); },
    "Cooler": (s, k) => { tint(s, "mid", 255, 11 * k); tint(s, "shadow", 265, 9 * k); },
    "Brighter": (s, k) => bend(s, x => .32 * k * x * (1 - x)),
    "Darker": (s, k) => bend(s, x => -.32 * k * x * (1 - x)),
    "More contrast": (s, k) => bend(s, x => -.055 * k * Math.sin(2 * Math.PI * x)),
    "Softer, faded": (s, k) => bend(s, x => k * (.085 * (1 - x) ** 3 - .035 * x ** 3 + .03 * Math.sin(2 * Math.PI * x))),
    "Richer colour": (s, k) => { s.sat = lim(s.sat + 20 * k, -100, 100); },
    "Muted colour": (s, k) => { s.sat = lim(s.sat - 24 * k, -100, 100); },
    "Cool shadows, warm light": (s, k) => { tint(s, "shadow", 240, 14 * k); tint(s, "high", 72, 12 * k); },
    "Rosy": (s, k) => { tint(s, "mid", 10, 9 * k); },
    "Green shadows": (s, k) => { tint(s, "shadow", 155, 12 * k); },
    "Deeper colours": (s, k) => { for (const b of BANDS) s[`bl_${b}_bright`] = lim(s[`bl_${b}_bright`] - 14 * k, -100, 100); },
    "Pastel": (s, k) => { for (const b of BANDS) { s[`bl_${b}_bright`] = lim(s[`bl_${b}_bright`] + 16 * k, -100, 100); s[`bl_${b}_chroma`] = lim(s[`bl_${b}_chroma`] - 12 * k, -100, 100); } },
  };
  const FIRST = Object.keys(IDEAS), any = a => a[Math.floor(Math.random() * a.length)];
  function accident() {  // a happy accident: two or three ideas at random strength, and one colour that wanders off
    const names = [], s = clone(st), n = 2 + (Math.random() < .4), pool = FIRST.slice();
    const clash = {Warmer: "Cooler", Cooler: "Warmer", Brighter: "Darker", Darker: "Brighter", "Richer colour": "Muted colour", "Muted colour": "Richer colour"};
    while (names.length < n) { const i = any(pool); pool.splice(pool.indexOf(i), 1); if (names.includes(clash[i])) continue; names.push(i); IDEAS[i](s, .6 + Math.random() * 1.2); }
    const b = any(BANDS), h = (Math.random() < .5 ? -1 : 1) * (20 + Math.random() * 45); s[`bl_${b}_hue`] = lim(s[`bl_${b}_hue`] + h, -100, 100);
    return {label: names.map((x, i) => i ? x.toLowerCase() : x).join(" + ") + `, ${b} shifted`, s};
  }
  function thumbSource() {  // the blank render, shrunk
    if (V.srcOf === neutralImg) return V.src; const w0 = neutralImg.width, h0 = neutralImg.height, k = Math.min(1, 300 / Math.max(w0, h0)), w = Math.round(w0 * k), h = Math.round(h0 * k);
    const a = document.createElement("canvas"); a.width = w0; a.height = h0; a.getContext("2d").putImageData(neutralImg, 0, 0);
    const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(a, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, rgb = new Uint8Array(w * h * 3); for (let i = 0; i < w * h; i++) { rgb[i * 3] = d[i * 4]; rgb[i * 3 + 1] = d[i * 4 + 1]; rgb[i * 3 + 2] = d[i * 4 + 2]; }
    V.srcOf = neutralImg; return V.src = {w, h, rgb};
  }
  const small = s => { const t = thumbSource(); return lookRegion(t, EMU.lookLUT(s), 0, 0, t.w, t.h); };
  function moved(a, b) { let s = 0, n = 0; for (let p = 0; p < a.data.length; p += 4 * 23) { const x = EMU.rgb2lab(a.data[p] / 255, a.data[p + 1] / 255, a.data[p + 2] / 255), y = EMU.rgb2lab(b.data[p] / 255, b.data[p + 1] / 255, b.data[p + 2] / 255); s += Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); n++; } return s / n; }
  async function variations(surprise = false) {
    if (!canVary()) { closeVariations(); return status("Variations need a Flexible Color profile: open one, or tap New.", true); }
    if (!neutralImg || !EMU.ready()) return status("Add a photo first, then try Variations.", true);
    flush(); const my = ++V.run, grid = $("varGrid"), from = JSON.stringify(st); V.open = true; $("varPanel").hidden = false; $("varBtn").classList.add("on"); grid.textContent = "";
    const cell = (label, img, s) => { const b = el("button", "var"), c = document.createElement("canvas"); c.width = img.width; c.height = img.height; c.getContext("2d").putImageData(img, 0, 0); b.append(c, el("span", "", label));
      if (s) b.onclick = () => take(label, s, from); else { b.classList.add("now"); b.onclick = closeVariations; b.title = "Back to the photo"; } return b; };
    const now = small(st), cells = [cell("Now", now)], queue = surprise ? null : FIRST.slice(); grid.append(cells[0]); let tries = 0;
    while (cells.length < 9 && tries++ < 24) {
      let v; if (queue) { const n = queue.shift(); if (!n) break; const s = clone(st); IDEAS[n](s, 1); v = {label: n, s}; } else v = accident();
      await new Promise(r => setTimeout(r)); if (my !== V.run || !V.open) return;  // a newer round started, or it was closed
      const im = small(v.s); if (moved(now, im) < 1.2) continue;  // no visible change here (a tint on a black and white look, say): try the next idea
      cells.push(cell(v.label, im, v.s)); grid.append(cells[cells.length - 1]);
    }
    if (my === V.run) $("varPanel").dataset.done = String(my);
  }
  function take(label, s, from) {
    if (JSON.stringify(st) !== from) return variations();  // the look changed underneath: offer fresh ones
    H.label = "Variation: " + label; Object.assign(st, clone(s)); syncAll(); refresh(true); commit(); status(`${label}. Tap another to keep going, or Undo to step back.`); variations(V.surprise);
  }
  function closeVariations() { V.open = false; V.run++; $("varPanel").hidden = true; $("varBtn").classList.remove("on"); }
  $("varBtn").onclick = guarded(() => { if (V.open) return closeVariations(); V.surprise = false; variations(); });
  $("varMore").onclick = guarded(() => { V.surprise = true; variations(true); }); $("varIdeas").onclick = guarded(() => { V.surprise = false; variations(); }); $("varDone").onclick = closeVariations;

  buttons(); $("slot").addEventListener("change", saveSoon);
  return {
    touch: guarded(touch), flush: guarded(flush), saveSoon: guarded(saveSoon), name: s => { H.label = s; }, tracks: guarded(tracksSoon), photoClosed: guarded(() => { hideReach(); closeVariations(); }), photoReady: guarded(() => { if (V.open) variations(V.surprise); }),
    drawReach: guarded((x, X, Y, W, H2) => { if (A.cv) { x.imageSmoothingEnabled = true; x.drawImage(A.cv, X, Y, W, H2); } }),
    start: async () => { if (cfg.session !== false) { await restore(); S.ready = true; if (st || COL.items.length) saveSoon(); } tracksSoon(); XP.started = true; },
    _test: {H, S, A, V, T, save, IDEAS, showReach, hideReach, accident, writing: () => writing},
  };
})();
window.XP = XP; if (window.appReady) XP.start();
