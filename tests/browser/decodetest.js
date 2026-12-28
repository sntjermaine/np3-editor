const { chromium } = require("playwright-core"), fs = require("fs");
(async () => {
  const [url, out, ...nefs] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  for (const nef of nefs) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
    await page.click("#newBtn"); await page.waitForTimeout(300);
    await page.setInputFiles("#photoFile", nef);
    await page.waitForFunction(() => { const b = document.getElementById("badge"); return b && !b.hidden && /Built-in/.test(b.textContent); }, null, { timeout: 120000 });
    await page.waitForTimeout(500);
    const url2 = await page.evaluate(() => cur.toDataURL("image/png"));
    const name = nef.split(/[\\/]/).pop().replace(".NEF", "");
    fs.writeFileSync(out + "/web_" + name + ".png", Buffer.from(url2.split(",")[1], "base64"));
    console.log(name, "saved", errors.length ? errors : "no errors"); await page.close();
  }
  await browser.close();
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
