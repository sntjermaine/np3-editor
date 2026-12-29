// 65:24 crop: frame geometry, dragging, per-photo position, zoom and split with it, and the exported JPEG's pixels.
// Usage: croptest.js URL NP3 NEF NEF2 BADGE OUTDIR
const { chromium } = require("playwright-core"), fs = require("fs"), path = require("path"), cp = require("child_process");
(async () => {
  const [url, np3, nef, nef2, badgeRe, outDir] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  let ok = true; const check = (n, v) => { console.log(`${n}: ${v}`); if (!v) ok = false; };
  const badge = r => page.waitForFunction(r => { const b = document.getElementById("badge"); return b && !b.hidden && new RegExp(r).test(b.textContent); }, r, { timeout: 180000 });
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready() && cfg.version, null, { timeout: 30000 });
  await page.evaluate(() => window.__keepExport = true);
  await page.setInputFiles("#openFile", np3); await page.waitForFunction(() => document.getElementById("fileLabel").textContent.length > 0);
  await page.setInputFiles("#photoFile", nef); await badge(badgeRe); await page.waitForFunction(() => COL.cur && COL.cur.meta);
  // geometry on its own
  check("sizes and positions (landscape, portrait, square, already 65:24)", await page.evaluate(() => {
    const s = (w, h, p) => { const r = cropIn(w, h, p); return [r.l, r.t, r.w, r.h].join(); };
    return s(6048, 4032, 0) === "0,0,6048,2232" && s(6048, 4032, 1) === "0,1800,6048,2232" && s(4032, 6048, .5) === "900,0,2232,6048" && s(4032, 4032, 1) === "0,2544,4032,1488" && s(6048, 2232, 1) === "0,0,6048,2232";
  }));
  check("portrait photos: frame lands in the camera's area for every rotation", await page.evaluate(() => {
    const m = o => ({crop: {left: 8, top: 4, width: 6048, height: 4032}, orientation: o});
    return [[1, 6064, 4040, "8,4"], [3, 6064, 4040, "8,4"], [6, 4040, 6064, "4,8"], [8, 4040, 6064, "4,8"]].every(([o, w, h, at]) => { const r = frameRect(w, h, m(o)); return `${r.l},${r.t}` === at && r.w === w - (o >= 5 ? 8 : 16); }) && frameRect(6048, 4032, m(1)) === null;
  }));
  await page.click("#cropBtn"); console.log("status:", await page.textContent("#status"));
  // on screen: bright inside, dimmed outside, at the place cropRect says
  const px = () => page.evaluate(() => {
    const o = document.getElementById("out"), g = c => (x, y) => c.getContext("2d").getImageData(x, y, 1, 1).data, a = g(o), b = g(cur), r = cropRect(), x = Math.floor(o.width * .5);
    const at = f => { const y = Math.min(o.height - 1, Math.max(0, Math.floor(f * o.height))), s = a(x, y), c = b(x, y); return [0, 1, 2].map(k => [s[k], c[k]]); };
    const inside = at(r.y + r.h / 2).every(([s, c]) => s === c), out = [r.y / 2, (r.y + r.h + 1) / 2].filter((f, i) => i ? r.y + r.h < .98 : r.y > .02).every(f => at(f).every(([s, c]) => Math.abs(s - c * .28) <= 2));
    return {ok: inside && out, y: r.y, pos: cropPos()};
  });
  check("photo unchanged inside the frame, dimmed outside", (await px()).ok);
  const box = await page.$eval("#out", e => { const r = e.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height}; });
  const drag = async dy => { await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.mouse.move(box.x, box.y + dy, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(100); };
  const y0 = (await px()).y; await drag(box.h * .1); let p = await px();
  check("frame follows the pointer (10% of the height)", p.ok && Math.abs(p.y - y0 - .1) < .005);
  await drag(-box.h * .9); p = await px(); check("stops at the top, even when the pointer leaves the photo", p.pos === 0 && p.ok);
  await drag(box.h * .1); const kept = (await px()).pos;
  await page.screenshot({ path: path.join(outDir, `crop_${badgeRe}_${/index/.test(url) ? "web" : "desktop"}.png`) });
  // another photo has its own position; coming back restores the first
  await page.setInputFiles("#photoFile", nef2); await page.waitForFunction(() => COL.items.length === 2);
  await page.evaluate(() => openItem(COL.items[1])); check("a second photo starts centred", await page.evaluate(() => COL.cur === COL.items[1] && cropPos() === .5));
  await page.evaluate(() => openItem(COL.items[0])); await badge(badgeRe); check("the first photo keeps its position", (await px()).pos === kept);
  // zoomed in, and with the split view
  await page.click('#zoomSeg button[data-z="1"]'); await badge("full resolution, 100%");
  const zoomed = await page.evaluate(() => {
    const o = document.getElementById("out"), x = Math.floor(o.width / 2), r = cropRect(), res = [];
    for (const [f, dim] of [[r.y + r.h / 2, 1], [r.y + r.h + .1, .28]]) {
      Z.cx = .5; Z.cy = f; const [ox, oy, v] = zoomOrigin(), y = Math.round(oy + f * v.fh * Z.z), fx = Math.floor((x + .5 - ox) / Z.z), fy = Math.floor((y + .5 - oy) / Z.z);
      res.push({x, y, fx, fy, dim, cy: Z.cy});
    } return res; });
  for (const q of zoomed) {
    await page.evaluate(q => { Z.cy = q.cy; Z.img = null; present(); }, q); await page.waitForTimeout(700);
    const d = await page.evaluate(q => { const s = document.getElementById("out").getContext("2d").getImageData(q.x, q.y, 1, 1).data, c = regionOf("now", q.fx, q.fy, 1, 1, 1).data; return Math.max(...[0, 1, 2].map(k => Math.abs(s[k] - c[k] * q.dim))); }, q);
    check(`at 100%, ${q.dim === 1 ? "inside the frame is untouched" : "outside is dimmed"}`, d <= 3);
  }
  const before = await page.evaluate(() => [cropPos(), Z.cy]); await drag(-80);
  check("dragging at 100% moves the view, not the frame", await page.evaluate(b => cropPos() === b[0] && Z.cy !== b[1], before));
  await page.click('#zoomSeg button[data-z="fit"]'); await page.click("#splitBtn"); await page.waitForFunction(() => !!splitImg, null, { timeout: 60000 });
  await page.evaluate(() => { splitX = .3; present(); }); await drag(box.h * .05);
  check("with split view on, the frame can still be moved", await page.evaluate(k => cropPos() > k && splitX === .3, kept));
  await page.click("#splitBtn");
  // export
  const web = await page.evaluate(() => !!cfg.web); let file, name;
  const done = () => page.waitForFunction(() => /^(Saved|Exported|Export JPEG didn't)/.test(document.getElementById("status").textContent) && !window.exporting, null, { timeout: 240000 });
  if (web) { const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 240000 }), page.click("#jpgBtn")]); await done(); name = dl.suggestedFilename(); file = path.join(outDir, name); await dl.saveAs(file); }
  else { await page.click("#jpgBtn"); await done(); const j = await page.evaluate(() => window.lastExport); name = j.name; file = j.path; }
  console.log("exported as:", name);
  const cmp = await page.evaluate(async () => {
    const bmp = await createImageBitmap(new Blob([window.lastJpeg], {type: "image/jpeg"})), c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext("2d"); x.drawImage(bmp, 0, 0);
    const jd = x.getImageData(0, 0, bmp.width, bmp.height).data, full = await renderFull(st), r = cropRect(), L = Math.round(r.x * full.w), T = Math.round(r.y * full.h);
    const diff = dy => { let s = 0, n = 0; for (let y = 8; y < bmp.height - 8; y += 7) for (let X = 8; X < bmp.width - 8; X += 13) { const a = (y * bmp.width + X) * 4, b = ((T + y + dy) * full.w + L + X) * 4; for (let k = 0; k < 3; k++) s += Math.abs(jd[a + k] - full.data[b + k]); n += 3; } return s / n; };
    const d = [-2, -1, 0, 1, 2].map(diff); return {size: `${bmp.width}x${bmp.height}`, d0: d[2], best: d.indexOf(Math.min(...d)) - 2};
  });
  check(`JPEG is ${cmp.size}, exactly the part inside the frame on screen`, cmp.size === "6048x2232" && cmp.best === 0 && cmp.d0 < 3);
  const chk = cp.spawnSync(process.env.PYTHON || "python", ["-I", path.join(__dirname, "..", "jpegcheck.py"), file, cmp.size], { encoding: "utf8" });
  process.stdout.write(chk.stdout + chk.stderr);
  await page.click("#cropBtn"); check("off again: whole photo shown", await page.evaluate(() => { const o = document.getElementById("out"), a = o.getContext("2d").getImageData(0, 0, o.width, o.height).data, b = cur.getContext("2d").getImageData(0, 0, o.width, o.height).data; return a.every((v, i) => v === b[i]); }));
  console.log("errors:", errors.length ? errors : "none"); await browser.close(); if (chk.status || !ok) { console.log("TEST FAILED"); process.exit(1); }
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
