const { chromium } = require("playwright-core"); const fs = require("fs");
(async () => {
  const [url, nef, out] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message)); page.on("console", m => m.type() === "error" && errors.push(m.text()));
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById("ver").textContent.length > 0, null, { timeout: 20000 });
  await page.click("#newBtn"); await page.waitForTimeout(300);
  await page.setInputFiles("#photoFile", nef);
  await page.waitForFunction(() => { const b = document.getElementById("badge"); return b && !b.hidden && /Built-in/.test(b.textContent); }, null, { timeout: 60000 });
  // find the most saturated spot in the base image to pick
  const pt = await page.evaluate(() => { let best = 0, bx = 0, by = 0; const d = neutralImg.data, w = neutralImg.width;
    for (let y = 10; y < neutralImg.height - 10; y += 7) for (let x = 10; x < w - 10; x += 7) { const p = (y * w + x) * 4, mx = Math.max(d[p], d[p+1], d[p+2]), mn = Math.min(d[p], d[p+1], d[p+2]); if (mx - mn > best && mx < 240) { best = mx - mn; bx = x; by = y; } }
    const c = document.getElementById("out").getBoundingClientRect(), cw = document.getElementById("out").width;
    return { x: c.left + (bx + .5) * c.width / cw, y: c.top + (by + .5) * c.height / document.getElementById("out").height, ix: bx, iy: by }; });
  await page.click("#pickBtn"); await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(200);
  const from = await page.inputValue("#fromHex"); console.log("picked", pt.ix, pt.iy, "from", from, "band", await page.textContent("#bandName"), "|", await page.textContent("#matchInfo"));
  // target: rotate hue a bit
  const tgt = await page.evaluate(f => { const c = [1,3,5].map(i => parseInt(f.slice(i,i+2),16)); return "#" + [c[1], c[2], c[0]].map(v => v.toString(16).padStart(2,"0")).join(""); }, from);
  await page.fill("#toHex", tgt); await page.dispatchEvent("#toHex", "change");
  let t = Date.now(); await page.click("#matchBtn"); console.log("match took", Date.now() - t, "ms");
  await page.waitForTimeout(600);
  console.log("target", tgt, "| info:", await page.textContent("#matchInfo"), "| now shows", await page.inputValue("#fromHex"));
  await page.click("#undoMatch"); await page.waitForTimeout(500); console.log("after undo shows", await page.inputValue("#fromHex"), "|", await page.textContent("#matchInfo"));
  // tint from hex
  await page.fill("#tintHex", "#e8a060"); await page.dispatchEvent("#tintHex", "change"); await page.waitForTimeout(200);
  console.log("tint:", await page.textContent("#tintInfo"), "mid hue", await page.evaluate(() => st.gr_mid_hue), "chroma", await page.evaluate(() => st.gr_mid_chroma));
  // typed From
  await page.fill("#fromHex", "#6a9ad8"); await page.dispatchEvent("#fromHex", "change"); await page.fill("#toHex", "#4aa8b0"); await page.dispatchEvent("#toHex", "change");
  await page.click("#matchBtn"); await page.waitForTimeout(300); console.log("typed:", await page.textContent("#matchInfo"));
  await page.screenshot({ path: out }); console.log("errors:", errors.length ? errors : "none"); await browser.close();
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
