// Plain-language errors (step 7): technical messages from the browser, Python, LibRaw or NX Studio become readable ones,
// our own messages pass through unchanged, the original stays in the tooltip, and a stray exception still shows a message.
// Usage: errortest.js URL
const { chromium } = require("playwright-core");
(async () => {
  const [url] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(url); await page.waitForFunction(() => typeof EMU !== "undefined" && EMU.ready(), null, { timeout: 30000 });
  const cases = [
    ["TypeError: Failed to fetch", /background program stopped/],
    ["Couldn't open DSC_1.NEF: LibRawFileUnsupportedError: b'Unsupported file format or not RAW file'", /^Couldn't open DSC_1\.NEF: This NEF couldn't be read/],
    ["not a Nikon Picture Control file", /complete Nikon Picture Control/],
    ["PermissionError: [Errno 13] Permission denied: 'C:\\\\x.jpg'", /wouldn't let NP3 Editor/],
    ["OSError: [WinError 112] There is not enough space on the disk", /disk is full/],
    ["RangeError: Array buffer allocation failed", /Not enough memory/],
    ["Zoom: TypeError: Cannot read properties of undefined (reading 'w')", /^Zoom: Something unexpected went wrong/],
    ["KeyError: 'gr_mid_hue'", /Something unexpected/],
    ["ValueError: Name must be 1-19 plain ASCII characters (that's what the camera shows).", /^Name must be 1-19/],
    ["Open or start a profile first.", /^Open or start a profile first\.$/],
    ["NP3 Editor opens Nikon RAW files (.NEF). Skipped a.txt.", /^NP3 Editor opens Nikon RAW files/],
    ["That photo isn't there any more (moved or renamed?).", /^That photo isn't there any more \(moved or renamed\?\)\.$/],
    ["Export JPEG didn't finish: The exported image didn't come through. Try Export JPEG again.. Try again", /^Export JPEG didn't finish: The exported image/],
  ];
  let ok = 0;
  for (const [raw, want] of cases) {
    const r = await page.evaluate(m => { status(m, true); const s = document.getElementById("status"); return {text: s.textContent, title: s.title}; }, raw);
    const good = want.test(r.text) && (r.text === raw || r.title === "Details: " + raw);
    if (good) ok++; else console.log("WRONG:", raw, "->", r.text);
  }
  console.log(`messages translated correctly: ${ok}/${cases.length}`); if (ok !== cases.length) console.log("TEST FAILED");
  const plainOk = await page.evaluate(() => { status("Saved x.jpg", false); return document.getElementById("status").textContent === "Saved x.jpg" && !document.getElementById("status").title; });
  console.log("normal (non-error) messages untouched:", plainOk);
  await page.evaluate(() => { setTimeout(() => { null.x; }, 0); }); await page.waitForTimeout(200);
  console.log("uncaught exception shows a plain message:", /Something unexpected/.test(await page.textContent("#status")));
  await page.evaluate(() => { Promise.reject(new Error("Failed to fetch")); }); await page.waitForTimeout(200);
  console.log("unhandled promise shows a plain message:", /background program stopped/.test(await page.textContent("#status")));
  console.log("version shown:", /^v\d+\.\d+\.\d+$/.test(await page.textContent("#ver")));
  await browser.close();
})().catch(e => { console.log("TEST FAILED", e); process.exit(1); });
