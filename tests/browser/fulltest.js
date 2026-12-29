// Full resolution: size, time to prepare, speed of a screen-sized region (zoomed-in slider moves), and the full-size
// result shrunk back down vs the fit-to-window preview. Usage: fulltest.js URL NP3 NEF BADGE_REGEX
const { chromium } = require("playwright-core");
(async () => {
  const [url, np3, nef, badgeRe] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
  await page.setInputFiles("#openFile", np3); await page.waitForFunction(() => document.getElementById("fileLabel").textContent.length > 0);
  await page.setInputFiles("#photoFile", nef);
  await page.waitForFunction(r => { const b = document.getElementById("badge"); return b && !b.hidden && new RegExp(r).test(b.textContent); }, badgeRe, { timeout: 180000 });
  const r = await page.evaluate(async () => {
    let t = Date.now(); const src = await fullBlank(); const tBlank = Date.now() - t;
    let reg, tRegion = 1e9; for (let k = 0; k < 3; k++) { t = Date.now(); reg = lookRegion(src, lookTable(st), src.w / 2 - 800, src.h / 2 - 500, 1600, 1000); tRegion = Math.min(tRegion, Date.now() - t); }
    t = Date.now(); const fin = await renderFull(st); const tFull = Date.now() - t;
    // colour check: 16x16-pixel block averages of the preview vs the same areas of the full-size result
    const cw = cur.width, ch = cur.height, pv = cur.getContext("2d").getImageData(0, 0, cw, ch).data, fx = fin.w / cw, fy = fin.h / ch, diffs = [], B = 16;
    const avg = (data, W, x0, y0, x1, y1) => { const s = [0, 0, 0]; let n = 0; for (let y = Math.floor(y0); y < Math.floor(y1); y++) for (let x = Math.floor(x0); x < Math.floor(x1); x++) { const p = (y * W + x) * 4; s[0] += data[p]; s[1] += data[p + 1]; s[2] += data[p + 2]; n++; } return s.map(v => v / n); };
    for (let y = 0; y + B <= ch; y += B) for (let x = 0; x + B <= cw; x += B) {
      const a = avg(pv, cw, x, y, x + B, y + B), b = avg(fin.data, fin.w, x * fx, y * fy, (x + B) * fx, (y + B) * fy);
      diffs.push(Math.max(...[0, 1, 2].map(c => Math.abs(a[c] - b[c]))));
    }
    diffs.sort((a, b) => a - b); const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length;
    return {size: `${src.w}x${src.h}`, final: `${fin.w}x${fin.h}`, exact: fin.exact, tBlank, tRegion, tFull, regionPx: reg.width * reg.height, mean: mean.toFixed(1), p99: diffs[Math.floor(diffs.length * .99)].toFixed(0)};
  });
  console.log(`full size ${r.size}, finished image ${r.final}${r.exact ? " (NX Studio, exact)" : ""}`);
  console.log(`a screen-sized region (1600x1000) with the look applied is fast enough for live slider moves: ${r.tRegion < 150}`);
  console.log(`colour of the full-size result vs the preview (16-pixel block averages): mean difference ${r.mean}, 99th percentile ${r.p99} (of 255)`);
  console.log(`timings (not compared): blank ${r.tBlank} ms, region ${r.tRegion} ms, finished image ${r.tFull} ms`.replace(/\d+ ms/g, m => m.replace(" ", "\u00a0")));
  console.log("errors:", errors.length ? errors : "none"); await browser.close();
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
