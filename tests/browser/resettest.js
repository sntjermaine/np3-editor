// Per-slider reset (step 6): the ↺ button shows only on changed sliders and brings back the opened value, double-click on
// the label or the slider does the same, the Auto box is restored too, and the preview comes back pixel for pixel.
// Usage: resettest.js URL NP3 NEF
const { chromium } = require("playwright-core");
(async () => {
  const [url, np3, nef] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
  await page.setInputFiles("#openFile", np3); await page.waitForFunction(() => document.getElementById("fileLabel").textContent.length > 0);
  await page.setInputFiles("#photoFile", nef);
  await page.waitForFunction(() => { const b = document.getElementById("badge"); return b && !b.hidden && /Built-in/.test(b.textContent); }, null, { timeout: 180000 });
  const settle = () => page.waitForTimeout(400);
  const pix = () => page.evaluate(() => { const o = document.getElementById("out"); const d = o.getContext("2d").getImageData(0, 0, o.width, o.height).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) >>> 0; return h; });
  const visible = k => page.evaluate(k => getComputedStyle(rows[k].row.querySelector(".rst")).visibility === "visible", k);
  const move = (k, v) => page.evaluate(([k, v]) => { const r = rows[k].rng; r.value = v; r.dispatchEvent(new Event("input")); }, [k, v]);

  await settle(); const h0 = await pix(), sat0 = await page.evaluate(() => orig.sat);
  console.log("reset button hidden while unchanged:", !(await visible("sat")));
  await move("sat", sat0 + 40 > 100 ? sat0 - 40 : sat0 + 40); await settle();
  console.log("reset button shows after a change:", await visible("sat"), "| preview changed:", (await pix()) !== h0);
  await page.click("#satBox .rst"); await settle();
  console.log("↺ brings back the opened value:", await page.evaluate(() => st.sat === orig.sat), "| button hidden again:", !(await visible("sat")), "| preview identical:", (await pix()) === h0);

  await move("sat", sat0 - 25 < -100 ? sat0 + 25 : sat0 - 25); await page.dblclick("#satBox label"); await settle();
  console.log("double-click label resets:", await page.evaluate(() => st.sat === orig.sat));
  await move("sat", sat0 - 25 < -100 ? sat0 + 25 : sat0 - 25);
  await page.evaluate(() => rows.sat.rng.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}))); await settle();
  console.log("double-click slider resets:", await page.evaluate(() => st.sat === orig.sat), "| preview identical:", (await pix()) === h0);

  // a Color Blender slider (only the current band is shown)
  const bk = await page.evaluate(() => `bl_${BANDS[curBand]}_hue`);
  await move(bk, 30); await settle();
  await page.evaluate(k => rows[k].row.querySelector(".rst").click(), bk); await settle();
  console.log("Color Blender slider resets:", await page.evaluate(k => st[k] === orig[k], bk), "| band dot cleared:", await page.evaluate(() => !document.querySelector("#bands .band.sel.mod") || ["hue","chroma","bright"].some(k => orig[`bl_${BANDS[curBand]}_${k}`])));

  // Auto box: reset restores it as well as the value
  const hasAuto = await page.evaluate(() => st.sharp !== undefined && st.sharp_auto !== undefined);
  if (hasAuto) {
    const was = await page.evaluate(() => orig.sharp_auto);
    await page.evaluate(() => { const c = rows.sharp.auto; c.checked = !c.checked; c.dispatchEvent(new Event("change")); }); await settle();
    console.log("Auto change shows the reset button:", await visible("sharp"));
    await page.evaluate(() => rows.sharp.row.querySelector(".rst").click()); await settle();
    console.log("reset restores Auto:", await page.evaluate(w => st.sharp_auto === w && rows.sharp.auto.checked === w, was), "| preview identical:", (await pix()) === h0);
  } else console.log("(profile has no Auto sharpening; skipped)");

  console.log("errors:", errors.length ? errors : "none");
  await browser.close();
})().catch(e => { console.log("TEST FAILED", e); process.exit(1); });
