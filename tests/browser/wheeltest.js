const { chromium } = require("playwright-core");
(async () => {
  const [url, out] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 20000 });
  await page.click("#newBtn"); await page.waitForTimeout(300);
  for (const hex of ["#e8a060", "#40a0c0", "#a040a0", "#60b040"]) {
    await page.fill("#tintHex", hex); await page.press("#tintHex", "Enter"); await page.waitForTimeout(100);
    // wheel colour at the same hue, out at the rim (where the marker would be at full chroma)
    const r = await page.evaluate(() => { const z = ZONES[curZone][0], h = st[`gr_${z}_hue`] * Math.PI / 180, W = wheel.width, R = W / 2 - 8;
      const p = wctx.getImageData(Math.round(W / 2 + R * Math.cos(h)), Math.round(W / 2 + R * Math.sin(h)), 1, 1).data; return [st[`gr_${z}_hue`], hexOf([p[0] / 255, p[1] / 255, p[2] / 255])]; });
    const d = await page.evaluate(([a, b]) => { const A = EMU.rgb2lab(...parseHex(a)), B = EMU.rgb2lab(...parseHex(b)); return Math.round(Math.abs(((Math.atan2(A[2], A[1]) - Math.atan2(B[2], B[1])) * 180 / Math.PI + 540) % 360 - 180)); }, [hex, r[1]]);
    console.log(hex, "-> wheel hue", r[0], "wheel colour there", r[1], "hue difference", d + "°");
  }
  await page.fill("#tintHex", "#e8a060"); await page.press("#tintHex", "Enter"); await page.waitForTimeout(100);
  await (await page.$("#wheelWrap")).screenshot({ path: out });
  console.log("errors:", errors.length ? errors : "none"); await browser.close();
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
