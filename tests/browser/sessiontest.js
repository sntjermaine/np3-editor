// Closing and reopening: look, edits, photos, crop position and slot come back; undo still reaches the opened file; a
// photo that took the page down isn't reopened; Start fresh clears it. Usage: sessiontest.js URL NP3 NEF NEF2
const { chromium } = require("playwright-core");
(async () => {
  const [url, np3, nef, nef2] = process.argv.slice(2), browser = await chromium.launch({ channel: "msedge", headless: true }), ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const errors = []; let ok = true; const check = (n, v) => { console.log(`${n}: ${!!v}`); if (!v) ok = false; };
  const open = async () => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("console", m => /couldn't (save|restore)|\(explore\)/.test(m.text()) && errors.push(m.text())); await p.goto(url); await p.waitForFunction(() => window.XP && XP.started, null, { timeout: 60000 }); return p; };
  const ready = p => p.waitForFunction(() => { const b = document.getElementById("badge"); return !b.hidden && /Built-in/.test(b.textContent) && neutralImg; }, null, { timeout: 120000 });
  let p = await open(); check("first start is empty", await p.evaluate(() => !st && !COL.items.length));
  await p.setInputFiles("#openFile", np3); await p.waitForFunction(() => !!st); await p.setInputFiles("#photoFile", nef); await ready(p); await p.setInputFiles("#photoFile", nef2); await p.waitForFunction(() => COL.items.length === 2 && COL.cur === COL.items[1]); await ready(p);
  await p.evaluate(() => { rows.sat.set(17, true); $("slot").value = 7; setCrop(true); COL.cur.cropPos = .2; COL.items[0].cropPos = .9; }); await p.waitForTimeout(1800); await p.evaluate(() => XP._test.save()); 
  const want = await p.evaluate(() => JSON.stringify({st, orig, label: $("fileLabel").textContent})); await p.close();
  p = await open(); await ready(p); check("look, edits and opened file are back", await p.evaluate(() => JSON.stringify({st, orig, label: $("fileLabel").textContent})) === want);
  check("both photos, the open one, crop places and slot are back", await p.evaluate(() => COL.items.length === 2 && COL.cur === COL.items[1] && COL.items[1].cropPos === .2 && COL.items[0].cropPos === .9 && CROP.on && $("slot").value === "7"));
  check("it says so, with a way out", /Picked up where you left off.*Start fresh/.test(await p.textContent("#status")));
  await p.click("#undoBtn"); check("undo still reaches the file as opened", await p.evaluate(() => JSON.stringify(st) === JSON.stringify(orig))); await p.click("#redoBtn");
  await p.evaluate(() => openItem(COL.items[0])); await p.waitForTimeout(300); await ready(p); check("the other photo opens too", await p.evaluate(() => !COL.items[0].err && !!neutralImg));
  // leaving right after a change
  await p.evaluate(() => rows.sat.set(23, true)); await p.goto("about:blank"); await p.close(); p = await open(); await ready(p); check("a change made just before closing is kept", await p.evaluate(() => st.sat === 23));
  await p.evaluate(() => { const it = COL.items[1]; removeItem(it); }); await p.waitForTimeout(1500); await p.evaluate(() => XP._test.save()); await p.evaluate(() => XP._test.writing());
  if (await p.evaluate(() => !!cfg.web)) check("a removed photo's copy is deleted from this browser", await p.evaluate(async () => { const db = await XP._test.S.db; return 1 === await new Promise(r => { const q = db.transaction("photos").objectStore("photos").count(); q.onsuccess = () => r(q.result); }); }));
  await p.evaluate(() => localStorage.setItem("np3-restoring", "1")); await p.close(); p = await open(); check("after a crash while reopening: the look returns, the photo is left out", await p.evaluate(() => !!st && st.sat === 23 && !COL.items.length)); 
  await p.getByText("Start fresh").click(); await p.waitForTimeout(600); await p.waitForFunction(() => window.XP && XP.started); check("Start fresh is empty, and stays empty", await p.evaluate(() => !st && !COL.items.length)); await p.close(); p = await open(); check("next time too", await p.evaluate(() => !st));
  console.log("errors:", errors.length ? errors : "none"); await browser.close(); if (!ok || errors.length) { console.log("TEST FAILED"); process.exit(1); }
})().catch(e => { console.error("TEST FAILED", e.message); process.exit(1); });
