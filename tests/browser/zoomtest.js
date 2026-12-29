// Zoom: 100/150/200%, pixels vs the full-resolution render, pan, slider moves while zoomed, pick, split, Before toggle,
// double-click, Ctrl+wheel, two-finger pinch. Usage: zoomtest.js URL NP3 NEF BADGE_REGEX OUT.png
const { chromium } = require("playwright-core");
(async () => {
  const [url, np3, nef, badgeRe, out] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
  await page.setInputFiles("#openFile", np3); await page.waitForFunction(() => document.getElementById("fileLabel").textContent.length > 0);
  await page.setInputFiles("#photoFile", nef);
  const badge = r => page.waitForFunction(r => { const b = document.getElementById("badge"); return b && !b.hidden && new RegExp(r).test(b.textContent); }, r, { timeout: 180000 });
  await badge(badgeRe);
  const fine = (pct) => badge((badgeRe === "Exact" ? "Exact \\(Nikon engine\\) — full resolution, " : "full resolution, ") + pct);
  const click = async z => page.click(`#zoomSeg button[data-z="${z}"]`);
  // the zoomed canvas's centre pixel vs the full-resolution image at the same place
  const centre = () => page.evaluate(() => {
    const o = document.getElementById("out"), [ox, oy] = zoomOrigin(), X = Math.floor(o.width / 2), Y = Math.floor(o.height / 2), fx = Math.floor((X + .5 - ox) / Z.z), fy = Math.floor((Y + .5 - oy) / Z.z);
    const shown = Array.from(o.getContext("2d").getImageData(X, Y, 1, 1).data.slice(0, 3));
    const ex = builtin() ? null : Z.exact; const ref = Array.from(regionOf("now", fx, fy, 1, 1, 1).data.slice(0, 3));
    return {shown, ref, diff: Math.max(...shown.map((v, i) => Math.abs(v - ref[i]))), canvas: [o.width, o.height]};
  });
  await click("1"); await fine("100%");
  let c = await centre();
  console.log(`100%: canvas fills the view ${JSON.stringify(c.canvas)}, centre pixel matches the full-resolution render: ${c.diff <= 2}`);
  await click("1.5"); await fine("150%"); console.log("150%:", (await centre()).diff <= 2);
  await click("2"); await fine("200%"); console.log("200%:", (await centre()).diff <= 2);
  const cx0 = await page.evaluate(() => [Z.cx, Z.cy]); const b = await page.$eval("#out", e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.mouse.move(b[0], b[1]); await page.mouse.down(); await page.mouse.move(b[0] - 200, b[1] - 100, { steps: 5 }); await page.mouse.up();
  await fine("200%"); const cx1 = await page.evaluate(() => [Z.cx, Z.cy]);
  console.log(`pan: dragging left/up moves the view right/down: ${cx1[0] > cx0[0] && cx1[1] > cx0[1]}, still exact after: ${(await centre()).diff <= 2}`);
  const t = Date.now();
  await page.evaluate(() => { const r = document.querySelector('#satBox input[type=range]'); r.value = 2; r.dispatchEvent(new Event("input")); });
  await page.waitForFunction(() => st.sat === 2); await fine("200%"); c = await centre();
  console.log(`slider moved while zoomed: view re-rendered for the new value: ${c.diff <= 2}`);
  console.log(`(not compared) slider-to-sharp ${Date.now() - t} ms`);
  await page.click("#pickBtn"); await page.mouse.click(b[0], b[1]); await page.waitForTimeout(200);
  const pk = await page.evaluate(() => { const o = document.getElementById("out"), [ox, oy, v] = zoomOrigin(); return {pt: M.pt, want: [Math.floor((o.width / 2 - ox) / Z.z * cur.width / v.fw), Math.floor((o.height / 2 - oy) / Z.z * cur.height / v.fh)]}; });
  console.log(`pick while zoomed lands on the right spot: ${Math.abs(pk.pt[0] - pk.want[0]) <= 1 && Math.abs(pk.pt[1] - pk.want[1]) <= 1}`);
  await page.click("#splitBtn"); await page.waitForTimeout(300); await fine("200%");
  const left = await page.evaluate(() => { const o = document.getElementById("out"), [ox, oy] = zoomOrigin(), x = Math.floor(o.width * .2), y = Math.floor(o.height / 2);
    const shown = Array.from(o.getContext("2d").getImageData(x, y, 1, 1).data.slice(0, 3)), ref = Array.from(regionOf("neutral", Math.floor((x + .5 - ox) / Z.z), Math.floor((y + .5 - oy) / Z.z), 1, 1, 1).data.slice(0, 3));
    return Math.max(...shown.map((s, i) => Math.abs(s - ref[i]))); });
  console.log(`split view while zoomed: left side shows no look at full resolution: ${left <= 2}`);
  await page.click("#splitBtn"); await page.waitForTimeout(200);
  await page.click("#cmpBtn"); await badge("Before: file as opened"); console.log("Before (click):", await page.evaluate(() => holdMode), "| button:", await page.textContent("#cmpBtn"));
  await page.click("#cmpBtn"); await fine("200%"); console.log("click again -> after:", await page.evaluate(() => holdMode), "| button:", await page.textContent("#cmpBtn"));
  await page.waitForTimeout(400); await page.evaluate(() => quickRender()); await page.waitForTimeout(100);
  console.log("preview repainted while zoomed: badge still describes the zoomed view:", await page.evaluate(() => /200%/.test(document.getElementById("badge").textContent)));
  await page.screenshot({ path: out });
  await click("fit"); await page.waitForTimeout(300);
  console.log("Fit: canvas back to the preview size:", await page.evaluate(() => { const o = document.getElementById("out"); return !Z.on && o.width === cur.width && o.height === cur.height; }));
  await page.mouse.dblclick(b[0], b[1]); await page.waitForTimeout(300); console.log("double-click zooms to 100%:", await page.evaluate(() => Z.on && Math.round(Z.z / devicePixelRatio * 100)));
  await page.mouse.dblclick(b[0], b[1]); await page.waitForTimeout(300); console.log("double-click again fits:", await page.evaluate(() => !Z.on));
  await page.mouse.move(b[0], b[1]); await page.keyboard.down("Control"); await page.mouse.wheel(0, -400); await page.keyboard.up("Control"); await page.waitForTimeout(300);
  console.log("Ctrl + wheel zooms in:", await page.evaluate(() => Z.on));
  await click("fit"); await page.waitForTimeout(200);
  const pinched = await page.evaluate(async ([x, y]) => {  // two touch points moving apart
    const o = document.getElementById("out"), ev = (type, id, px) => o.dispatchEvent(new PointerEvent(type, {pointerId: id, pointerType: "touch", clientX: px, clientY: y, bubbles: true}));
    ev("pointerdown", 11, x - 50); ev("pointerdown", 12, x + 50);
    for (let i = 1; i <= 10; i++) { ev("pointermove", 11, x - 50 - i * 30); ev("pointermove", 12, x + 50 + i * 30); await new Promise(r => setTimeout(r, 16)); }
    ev("pointerup", 11, x - 350); ev("pointerup", 12, x + 350); await new Promise(r => setTimeout(r, 100));
    return Z.on ? Math.round(Z.z / devicePixelRatio * 100) : 0;
  }, b);
  console.log("two-finger pinch zooms in:", pinched > 0);
  console.log("errors:", errors.length ? errors : "none"); await browser.close();
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
