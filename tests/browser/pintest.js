const { chromium } = require("playwright-core");
(async () => {
  const [url, nef, out] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message)); page.on("console", m => m.type() === "error" && errors.push(m.text()));
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
  await page.click("#newBtn"); await page.waitForTimeout(300);
  await page.setInputFiles("#photoFile", nef);
  await page.waitForFunction(() => { const b = document.getElementById("badge"); return b && !b.hidden && /Built-in/.test(b.textContent); }, null, { timeout: 90000 });
  // spots: most saturated yellow-ish, a red (umbrella), a green/teal-ish -- found from the blank by hue
  const spots = await page.evaluate(() => { const d = neutralImg.data, w = neutralImg.width, h = neutralImg.height, best = {};
    for (let y = 8; y < h - 8; y += 4) for (let x = 8; x < w - 8; x += 4) { const p = (y * w + x) * 4, c = [d[p] / 255, d[p + 1] / 255, d[p + 2] / 255];
      if (Math.max(...c) > .94) continue; const L = EMU.rgb2lab(...c), C = Math.hypot(L[1], L[2]), hu = (Math.atan2(L[2], L[1]) * 180 / Math.PI + 360) % 360;
      const k = hu >= 15 && hu < 40 ? "red" : hu >= 70 && hu < 100 ? "yellow" : hu >= 190 && hu < 290 ? "blue" : null; if (k && (!best[k] || C > best[k].C)) best[k] = {C, x, y, hex: hexOf(c)}; }
    const o = document.getElementById("out").getBoundingClientRect();
    return ["yellow", "red", "blue"].filter(k => best[k]).map(k => [o.left + (best[k].x + .5) * o.width / w, o.top + (best[k].y + .5) * o.height / h, k + " " + best[k].hex + " C" + best[k].C.toFixed(0)]); });
  console.log("spots:", spots.map(s => s[2]).join(" | "));
  const pick = async s => { await page.click("#pickBtn"); await page.mouse.click(s[0], s[1]); await page.waitForTimeout(150); return page.inputValue("#fromHex"); };
  const rot = async (from, a) => page.evaluate(([f, a]) => { const L = EMU.rgb2lab(...parseHex(f)), h = Math.atan2(L[2], L[1]) + a, C = Math.hypot(L[1], L[2]); return hexOf(EMU.lab2rgb(L[0], C * Math.cos(h), C * Math.sin(h))); }, [from, a]);
  // 1: yellow -> shift; pin
  let f1 = await pick(spots[0]); let t1 = await rot(f1, .4); await page.fill("#toHex", t1); await page.press("#toHex", "Enter"); await page.click("#pinBtn");
  // 2: red -> keep
  let f2 = await pick(spots[1]); await page.click("#keepBtn");
  // 3: blue/green -> shift (left as the current pair, not pinned)
  let f3 = await pick(spots[2]); let t3 = await rot(f3, -.4); await page.fill("#toHex", t3); await page.press("#toHex", "Enter");
  console.log("button:", await page.textContent("#matchBtn"), "| chips:", await page.$$eval(".pin", e => e.length), "| markers:", await page.$$eval(".pinMark", e => e.length));
  const t = Date.now(); await page.click("#matchBtn"); await page.waitForFunction(() => /colours:|can't/.test(document.getElementById("matchInfo").textContent), null, { timeout: 30000 });
  console.log("multi match", Date.now() - t, "ms:", await page.textContent("#matchInfo"));
  await page.waitForTimeout(500);
  console.log("after repaint:", await page.textContent("#matchInfo"));
  const now = await page.evaluate(() => M.pins.map(q => hexOf(pinShown(q))));
  console.log("pinned targets:", t1, "(keep", f2 + ")", "| now on screen:", now.join(", "));
  const dk = await page.evaluate(([a, b]) => EMU.dE00(EMU.rgb2lab(...parseHex(a)), EMU.rgb2lab(...parseHex(b))).toFixed(2), [f2, now[1]]);
  console.log("kept colour moved by dE", dk);
  await page.screenshot({ path: out });
  if (await page.isEnabled("#undoMatch")) await page.click("#undoMatch"); await page.waitForTimeout(300); console.log("undo:", await page.textContent("#matchInfo"));
  await page.click(".pin button"); console.log("after removing a pin, chips:", await page.$$eval(".pin", e => e.length));
  console.log("errors:", errors.length ? errors : "none"); await browser.close();
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
