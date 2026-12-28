// two same-scene pairs: build + keep the first, then build with the second -> both fitted together
const { chromium } = require("playwright-core");
(async () => {
  const [url, n1, r1, n2, r2, out] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message)); page.on("console", m => m.type() === "error" && errors.push(m.text()));
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
  await page.click("#newBtn"); await page.waitForTimeout(300);

  for (const [i, nef, ref] of [[1, n1, r1], [2, n2, r2]]) {
    await page.setInputFiles("#photoFile", nef);
    await page.waitForFunction(() => { const b = document.getElementById("badge"); return b && !b.hidden && /Built-in/.test(b.textContent); }, null, { timeout: 120000 });
    await page.setInputFiles("#refFile", ref);
    await page.waitForFunction(() => !document.getElementById("refApply").disabled && !/Reading/.test(document.getElementById("refInfo").textContent), null, { timeout: 30000 });
    const t = Date.now(); await page.click("#refApply"); await page.waitForTimeout(500);
    await page.waitForFunction(() => /Built from|failed/.test(document.getElementById("refInfo").textContent), null, { timeout: 120000 });
    console.log(`build ${i} (${Date.now() - t} ms):`, await page.textContent("#refInfo"));
    if (i === 1) { await page.click("#refKeep"); console.log("kept:", await page.textContent("#refKept"), "|", await page.textContent("#refInfo")); }
  }
  await page.screenshot({ path: out });
  await page.click("#refClear"); console.log("after clear:", JSON.stringify(await page.textContent("#refKept")), "clear hidden:", !(await page.isVisible("#refClear")));
  console.log("errors:", errors.length ? errors : "none"); await browser.close();
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
