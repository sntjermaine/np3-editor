// Export JPEG: name, never overwriting (desktop: second export gets _2), size, and the JPEG's colour vs the
// full-resolution render. Then tests/jpegcheck.py checks metadata and profile. Usage: exporttest.js URL NP3 NEF BADGE OUTDIR
const { chromium } = require("playwright-core"), fs = require("fs"), path = require("path"), cp = require("child_process");
(async () => {
  const [url, np3, nef, badgeRe, outDir] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
  await page.evaluate(() => window.__keepExport = true);
  console.log("Export JPEG disabled before a photo is open:", await page.isDisabled("#jpgBtn"));
  await page.setInputFiles("#openFile", np3); await page.waitForFunction(() => document.getElementById("fileLabel").textContent.length > 0);
  await page.setInputFiles("#photoFile", nef);
  await page.waitForFunction(r => { const b = document.getElementById("badge"); return b && !b.hidden && new RegExp(r).test(b.textContent); }, badgeRe, { timeout: 180000 });
  const web = await page.evaluate(() => !!cfg.web); let files = [];
  const done = () => page.waitForFunction(() => /^(Saved|Exported|Export JPEG didn't)/.test(document.getElementById("status").textContent) && !window.exporting, null, { timeout: 240000 });
  if (web) {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 240000 }), page.click("#jpgBtn")]); await done();
    const f = path.join(outDir, dl.suggestedFilename()); await dl.saveAs(f); files.push(f); console.log("downloaded as:", dl.suggestedFilename());
  } else {
    for (let i = 0; i < 2; i++) { await page.click("#jpgBtn"); await done(); const j = await page.evaluate(() => window.lastExport); files.push(j.path); console.log(`export ${i + 1} saved as:`, j.name); }
    console.log("second export didn't overwrite the first:", files[0] !== files[1] && fs.existsSync(files[0]) && fs.existsSync(files[1]));
  }
  console.log("status:", (await page.textContent("#status")).replace(/ in [\d.]+ s/, " in <time>").replace(/to .*NP3 Editor[^.]*\./, "to <folder>."));
  // colour: decode the JPEG in the page and compare with a fresh full-resolution render of the same look
  const cmp = await page.evaluate(async () => {
    const bmp = await createImageBitmap(new Blob([window.lastJpeg], {type: "image/jpeg"})), c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext("2d"); x.drawImage(bmp, 0, 0);
    const ref = cameraFrame(await renderFull(st), NEFMETA.parse(await nefHead())), B = 32, d = []; const jd = x.getImageData(0, 0, bmp.width, bmp.height).data;
    let px = 0, pn = 0; for (let i = 0; i < jd.length; i += 4 * 97) { for (let k = 0; k < 3; k++) px += Math.abs(jd[i + k] - ref.data[i + k]); pn += 3; }
    return {size: `${bmp.width}x${bmp.height}`, ref: `${ref.w}x${ref.h}`, pixel: (px / pn).toFixed(2)};
  });
  console.log(`JPEG ${cmp.size} = full resolution ${cmp.ref}: ${cmp.size === cmp.ref}; mean pixel difference from the render ${cmp.pixel} (of 255; JPEG compression)`);
  console.log("JPEG is the camera's own frame (MakerNote CropArea):", await page.evaluate(async s => { const c = NEFMETA.parse(await nefHead()).crop; return c ? s === `${c.width}x${c.height}` || s === `${c.height}x${c.width}` : "no CropArea"; }, cmp.size));
  // the crop follows the photo's rotation: a stored frame, turned each way, must give the stored crop turned the same way
  console.log("crop correct for every orientation:", await page.evaluate(() => {
    const FW = 10, FH = 6, c = {left: 1, top: 2, width: 4, height: 3}, val = (x, y) => y * FW + x;
    const turnXY = (o, x, y, W, H) => o === 3 ? [W - 1 - x, H - 1 - y] : o === 6 ? [H - 1 - y, x] : o === 8 ? [y, W - 1 - x] : [x, y];
    const upright = (o, W, H, f) => { const t = o >= 5, w = t ? H : W, h = t ? W : H, d = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [X, Y] = turnXY(o, x, y, W, H); d[(Y * w + X) * 4] = f(x, y); } return {w, h, data: d}; };
    return [1, 3, 6, 8].every(o => {
      const got = cameraFrame(upright(o, FW, FH, val), {crop: c, orientation: o}), want = upright(o, c.width, c.height, (x, y) => val(x + c.left, y + c.top));
      return got.w === want.w && got.h === want.h && got.data.every((v, i) => v === want.data[i]);
    });
  }));
  const chk = cp.spawnSync(process.env.PYTHON || "python", ["-I", path.join(__dirname, "..", "jpegcheck.py"), files[0], cmp.ref], { encoding: "utf8" });
  process.stdout.write(chk.stdout + chk.stderr);
  console.log("errors:", errors.length ? errors : "none"); await browser.close(); if (chk.status) process.exit(1);
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
