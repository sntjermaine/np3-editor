// Undo/redo, "what does this slider touch?", live slider colours, help and Variations. Usage: exploretest.js URL NP3 NEF OUTDIR
const { chromium } = require("playwright-core"), path = require("path");
(async () => {
  const [url, np3, nef, outDir] = process.argv.slice(2), tag = /index/.test(url) ? "web" : "desktop";
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message)); page.on("console", m => /\(explore\)/.test(m.text()) && errors.push(m.text()));
  let ok = true; const check = (n, v) => { console.log(`${n}: ${!!v}`); if (!v) ok = false; };
  await page.goto(url); await page.waitForFunction(() => window.XP && XP.started, null, { timeout: 30000 });
  if (await page.evaluate(() => !!st)) { await page.getByText("Start fresh").click(); await page.waitForTimeout(500); await page.waitForFunction(() => window.XP && XP.started && !st, null, { timeout: 30000 }); }
  await page.setInputFiles("#openFile", np3); await page.waitForFunction(() => !!st);
  await page.setInputFiles("#photoFile", nef);
  await page.waitForFunction(() => { const b = document.getElementById("badge"); return !b.hidden && /Built-in/.test(b.textContent); }, null, { timeout: 180000 });
  const S = () => page.evaluate(() => JSON.stringify(st)), rest = () => page.waitForTimeout(550), s0 = await S(); await rest();
  const n0 = await page.evaluate(() => XP._test.H.list.length); check("opening a profile is the first step; nothing to undo yet", n0 === 1 && await page.isDisabled("#undoBtn"));
  // a real drag on a slider is one step
  const sat = await (await page.$("#satBox input[type=range]")).boundingBox(), y = sat.y + sat.height / 2;
  await page.mouse.move(sat.x + sat.width * .3, y); await page.mouse.down(); for (let i = 3; i <= 8; i++) { await page.mouse.move(sat.x + sat.width * i / 10, y); await page.waitForTimeout(120); } await page.mouse.up(); await rest();
  const s1 = await S(); check("a slow drag is one step", s1 !== s0 && await page.evaluate(n => XP._test.H.list.length === n + 1, n0));
  await page.keyboard.press("Control+z"); check("Ctrl+Z brings the look back exactly", await S() === s0); check("the slider shows it too", await page.evaluate(() => +rows.sat.num.value === st.sat));
  await page.keyboard.press("Control+Shift+z"); check("Ctrl+Shift+Z redoes it", await S() === s1);
  // curve, name, another band, Revert, a new profile
  await page.click("#curveLinear"); await page.fill("#name", "UNDO TEST"); await rest(); await page.evaluate(() => { rows.bl_blue_hue.set(33, true); }); await rest();
  const s2 = await S(); await page.click("#resetAll"); await rest(); check("Revert happened", await page.evaluate(() => JSON.stringify(st) === JSON.stringify(orig)));
  await page.click("#undoBtn"); check("Revert can be undone", await S() === s2);
  await page.click("#newBtn"); await page.waitForFunction(() => /blank/.test(document.getElementById("fileLabel").textContent)); await rest(); await page.click("#undoBtn");
  check("starting a new profile can be undone, edits and all", await S() === s2 && await page.evaluate(() => /np3$/i.test(document.getElementById("fileLabel").textContent) && orig.name !== "MY LOOK R01"));
  await page.click("#undoBtn"); check("undo opens the band it changed", await page.evaluate(() => BANDS[curBand] === "blue" && !st.bl_blue_hue === !orig.bl_blue_hue));
  let guard = 0; while (!(await page.isDisabled("#undoBtn")) && guard++ < 20) await page.click("#undoBtn"); check("all the way back equals the opened file", await S() === s0);
  await page.evaluate(() => rows.sat.set(5, true)); await rest(); check("a new change after undo clears redo", await page.isDisabled("#redoBtn")); await page.click("#undoBtn");
  // hold a name
  const hold = async key => { await page.evaluate(k => { const [g, a] = k.split("_"); if (g === "bl") { curBand = BANDS.indexOf(a); showBand(); } if (g === "gr" && a.length < 7 && a !== "blend") { curZone = Math.max(0, ZONES.findIndex(z => z[0] === a)); showZone(); } rows[k].lab.scrollIntoView({block: "center"}); }, key);
    const b = await page.evaluate(k => { const r = rows[k].lab.getBoundingClientRect(); return [r.left + 10, r.top + r.height / 2]; }, key); await page.mouse.move(...b); await page.mouse.down(); await page.waitForTimeout(700); return page.evaluate(() => ({note: document.getElementById("reachNote").textContent, share: XP._test.A.share, on: !!XP._test.A.cv})); };
  const before = await page.evaluate(() => cur.toDataURL().length), red = await hold("bl_red_chroma"); await page.screenshot({ path: path.join(outDir, `explore_reach_${tag}.png`) });
  check("holding a name lights up part of the photo and says what it does", red.on && red.share > .005 && red.share < .9 && /richer or greyer/.test(red.note));
  check("what's lit really is what moves", await page.evaluate(() => {  // push the slider for real and compare with the picture shown
    const t = XP._test.A.cv, d = t.getContext("2d").getImageData(0, 0, t.width, t.height).data, c = cur.getContext("2d").getImageData(0, 0, t.width, t.height).data, k = "bl_red_chroma";
    const a = estimate(Object.assign(clone(st), {[k]: Math.min(100, st[k] + 40)})), b = estimate(Object.assign(clone(st), {[k]: Math.max(-100, st[k] - 40)})); let lit = 0, nl = 0, dark = 0, nd = 0;
    for (let i = 0; i < a.length / 3; i += 31) { const m = Math.abs(a[i * 3] - b[i * 3]) + Math.abs(a[i * 3 + 1] - b[i * 3 + 1]) + Math.abs(a[i * 3 + 2] - b[i * 3 + 2]), same = Math.abs(d[i * 4] - c[i * 4]) + Math.abs(d[i * 4 + 1] - c[i * 4 + 1]) + Math.abs(d[i * 4 + 2] - c[i * 4 + 2]) < 4, vis = c[i * 4] + c[i * 4 + 1] + c[i * 4 + 2] > 90; if (!vis) continue; if (same) { lit += m; nl++; } else { dark += m; nd++; } }
    return nl > 20 && nd > 20 && lit / nl > 5 * dark / nd; }));
  await page.mouse.up(); await page.waitForTimeout(80); check("letting go puts the photo back, untouched", await page.evaluate(n => document.getElementById("reachNote").hidden && cur.toDataURL().length === n && !XP._test.A.cv, before) && await S() === s0);
  const bal = await hold("gr_balance"); await page.mouse.up(); check("Balance explains itself", /middle ground/.test(bal.note)); const shp = await hold("clar"); await page.mouse.up(); check("Clarity admits this preview can't show it", /can't show/.test(shp.note));
  await page.dblclick("#satBox label"); check("double-click on a name still resets", await S() === s0);
  // slider colours
  const tr = () => page.evaluate(() => rows[`bl_${BANDS[curBand]}_hue`].rng.style.getPropertyValue("--track")), t1 = await tr(); await page.evaluate(() => { curBand = 5; showBand(); }); await page.waitForTimeout(80); const t2 = await tr();
  check("slider tracks carry live colours", /^linear-gradient/.test(t1) && /^linear-gradient/.test(t2) && t1 !== t2);
  check("the track's colour at the current value is what the engine gives", await page.evaluate(() => { const r = rows.sat.rng, want = EMU.colorOf(EMU.settings(Object.assign(clone(st), {sat: 0})), XP._test.T.rep[XP._test.T.main]).map(v => Math.round(v * 255)); return r.style.getPropertyValue("--track").split("rgb(")[5].split(")")[0].split(",").every((v, i) => Math.abs(v - want[i]) <= 1); }));
  // help
  const qs = await page.$$("#side .q"); check("every group of controls has a ?", qs.length === 6); await qs[2].scrollIntoViewIfNeeded(); await qs[2].click(); check("? opens a plain explanation", await page.evaluate(() => [...document.querySelectorAll("#side .help")].filter(h => !h.hidden).length === 1)); await qs[2].click();
  // Before: the button must stay under the finger, at any window width
  let steady = true; for (const w of [1000, 1100, 1194, 1280, 1366, 1440, 1600]) { await page.setViewportSize({ width: w, height: 900 }); await page.waitForTimeout(60);
    const box = () => page.evaluate(() => { const r = document.getElementById("cmpBtn").getBoundingClientRect(); return [r.x, r.y, r.width, document.getElementById("bar").offsetHeight].map(Math.round).join(); });
    const a = await box(); await page.click("#cmpBtn"); const b = await box(), on = await page.evaluate(() => holdMode); await page.click("#cmpBtn"); const c = await box(), off = await page.evaluate(() => holdMode); if (a !== b || a !== c || on !== "original" || off) { steady = false; console.log(w, a, b, c, on, off); } }
  await page.setViewportSize({ width: 1280, height: 900 }); check("Before/After button never moves when pressed", steady);
  // variations
  const done = () => page.waitForFunction(() => { const v = XP._test.V; return document.getElementById("varPanel").dataset.done === String(v.run); }, null, { timeout: 30000 });
  await page.click("#varBtn"); await done(); await page.screenshot({ path: path.join(outDir, `explore_variations_${tag}.png`) });
  const labels = await page.$$eval(".var span", e => e.map(x => x.textContent)); console.log("first round:", labels.join(" | ")); check("nine pictures, the current look among them", labels.length === 9 && labels[0] === "Now"); check("only looking changes nothing", await S() === s0);
  await page.click(".var:nth-child(2)"); await done(); const v1 = await S(); check("tapping one applies it and offers the next round", v1 !== s0 && await page.isVisible("#varPanel"));
  check("every value stays inside the camera's limits", await page.evaluate(() => { const V = XP._test, bad = s => Object.keys(rows).some(k => s[k] !== undefined && (s[k] < +rows[k].rng.min || s[k] > +rows[k].rng.max)) || s.curve.length > 20 || s.curve.some((q, i) => q[0] < 0 || q[0] > 255 || q[1] < 0 || q[1] > 255 || q.some(v => v !== Math.round(v)) || i && (q[0] <= s.curve[i - 1][0] || q[1] < s.curve[i - 1][1]));
    for (let i = 0; i < 300; i++) if (bad(V.accident().s)) return false; let s = clone(st); for (let i = 0; i < 12; i++) for (const k in V.IDEAS) { V.IDEAS[k](s, 1.5); if (bad(s)) return false; } return true; }));
  check("a varied look writes a valid NP3 that reads back the same", await page.evaluate(async () => { const s = XP._test.accident().s, r = await api("/api/download", {b64: baseB64, state: s, slot: 1}, true), u = new Uint8Array(await r.arrayBuffer()); let t = ""; u.forEach(c => t += String.fromCharCode(c)); const p = (await api("/api/parse", {b64: btoa(t)})).state; return Object.keys(s).every(k => JSON.stringify(s[k]) === JSON.stringify(p[k])); }));
  await page.keyboard.press("Control+z"); check("undo works while choosing", await S() === s0); await page.click("#varMore"); await done(); check("Surprise me fills the grid", await page.$$eval(".var", e => e.length) === 9); await page.screenshot({ path: path.join(outDir, `explore_surprise_${tag}.png`) });
  await page.keyboard.press("Escape"); check("Esc closes it", !(await page.isVisible("#varPanel")));
  console.log("errors:", errors.length ? errors : "none"); await browser.close(); if (!ok || errors.length) { console.log("TEST FAILED"); process.exit(1); }
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
