// Photo collection: add several files (one not a NEF), thumbnails, switch photos (edits must stay), switch back
// (instant, from the kept decodes), remove one, clear all. Usage: collecttest.js URL NEF_A NEF_B NOT_A_NEF BADGE_REGEX OUT.png
const { chromium } = require("playwright-core");
(async () => {
  const [url, a, b, other, badgeRe, out] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
  await page.click("#newBtn"); await page.waitForTimeout(300);
  const ready = () => page.waitForFunction(r => { const b = document.getElementById("badge"); return b && !b.hidden && new RegExp(r).test(b.textContent); }, badgeRe, { timeout: 120000 });
  const strip = () => page.evaluate(() => ({count: document.getElementById("stripCount").textContent, on: (document.querySelector(".th.on span") || {}).textContent || null,
    thumbs: document.querySelectorAll("#stripItems .th img").length, hidden: document.getElementById("strip").hidden}));
  await page.setInputFiles("#photoFile", [a, b, other]);
  await page.waitForFunction(() => /NEF/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
  console.log("status after adding 2 NEFs + 1 other file:", await page.textContent("#status"));
  await ready(); await page.waitForFunction(() => document.querySelectorAll("#stripItems .th img").length === 2, null, { timeout: 30000 });
  console.log("strip:", JSON.stringify(await strip()));
  await page.evaluate(() => { const r = document.querySelector('#satBox input[type=range]'); r.value = 2; r.dispatchEvent(new Event("input")); });
  await page.waitForTimeout(300); const sat = await page.evaluate(() => st.sat);
  const th = i => page.evaluate(i => document.querySelectorAll("#stripItems .th")[i].click(), i);
  await page.evaluate(() => document.getElementById("badge").textContent = ""); await th(1); await ready();
  console.log("switched to the second photo:", JSON.stringify(await strip()), "| saturation before", sat, "after", await page.evaluate(() => st.sat));
  await page.evaluate(() => document.getElementById("badge").textContent = ""); const t = Date.now(); await th(0);
  await page.waitForFunction(() => { const b = document.getElementById("badge"); return b && !b.hidden && b.textContent.length > 0; }, null, { timeout: 60000 });
  console.log("switching back showed the photo instantly:", Date.now() - t < 1500); await ready();
  await page.evaluate(() => document.querySelectorAll("#stripItems .th .x")[1].click()); await page.waitForTimeout(200);
  console.log("after removing one:", JSON.stringify(await strip()), "|", await page.textContent("#status"));
  await page.screenshot({ path: out });
  await page.click("#clearAll"); await page.waitForTimeout(200);
  console.log("after clear all:", JSON.stringify(await strip()), "| hint shown:", await page.isVisible("#hint"), "|", await page.textContent("#status"));
  console.log("errors:", errors.length ? errors : "none"); await browser.close();
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
