// NP3 Editor regression run. Builds the web version, runs every test (web build, desktop app with the built-in engine
// and with NX Studio), checks the original NEFs are untouched, and compares the results with the saved baseline.
//   node tests/run.js              run and compare with tests/baseline/
//   node tests/run.js --baseline   run and save the results as the new baseline
//   node tests/run.js --only web   run only tests whose name contains "web"
//   node tests/run.js --jobs 1     one test at a time (default: 4 web tests at once, beside the two desktop runs)
// Photos and profiles come from tests/local.json (your own files, never committed): see local.example.json.
"use strict";
const fs = require("fs"), path = require("path"), http = require("http"), cp = require("child_process"), crypto = require("crypto"), os = require("os");
const T = __dirname, APP = path.join(T, ".."), OUT = path.join(T, "results"), BASE = path.join(T, "baseline");
const arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1] || true; };
const SAVE = !!arg("--baseline"), ONLY = arg("--only"), JOBS = Math.max(1, +arg("--jobs") || 4);
const cfg = JSON.parse(fs.readFileSync(path.join(T, "local.json"), "utf8"));
fs.rmSync(OUT, {recursive: true, force: true}); fs.mkdirSync(path.join(OUT, "shots"), {recursive: true});
const PY = process.env.PYTHON || "python";

// ---------- helpers ----------
const sha = p => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const MIME = {".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm",
  ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".css": "text/css", ".NP3": "application/octet-stream", ".bin": "application/octet-stream"};
function serve(dir) {
  return new Promise(res => {
    const srv = http.createServer((q, r) => {
      const p = path.join(dir, decodeURIComponent(q.url.split("?")[0]).replace(/^\/$/, "/index.html"));
      if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, {"Content-Type": MIME[path.extname(p)] || "application/octet-stream"}); fs.createReadStream(p).pipe(r);
    }).listen(0, "127.0.0.1", () => res({srv, url: `http://127.0.0.1:${srv.address().port}/index.html`}));
  });
}
function desktop(engine, session) {  // the Windows app's server, with settings in a scratch folder
  return new Promise((res, rej) => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "np3test_"));
    const env = Object.assign({}, process.env, {NP3_DATA: data, PYTHONUNBUFFERED: "1"}, session ? {} : {NP3_NO_SESSION: "1"}); if (engine === "builtin") env.NP3_ENGINE = "builtin";
    const p = cp.spawn(PY, [path.join(APP, "app.py"), "--no-browser"], {env, cwd: APP});
    let buf = ""; const to = setTimeout(() => rej(new Error("desktop app didn't start")), 30000);
    p.stdout.on("data", d => { buf += d; const m = /running at (http\S+)/.exec(buf); if (m) { clearTimeout(to); res({p, url: m[1] + "/", data}); } });
    p.stderr.on("data", d => { buf += d; });
  });
}
function run(script, args, timeout = 600000) {  // async: the test server runs in this same process
  return new Promise(res => {
    const t = Date.now(), p = cp.spawn(process.execPath, [path.join(T, "browser", script), ...args], {cwd: T}); let out = "";
    const k = setTimeout(() => { out += "\nTEST FAILED timed out"; p.kill(); }, timeout);
    p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
    p.on("close", code => { clearTimeout(k); res({out, ok: code === 0, ms: Date.now() - t}); });
  });
}
// timings vary from run to run: blank them before comparing
const norm = s => s.split(/\r?\n/).filter(l => l.trim() && !/\(not compared\)/.test(l)).map(l => l.replace(/\b\d+(\.\d+)? ?(ms|s)\b/g, "<time>").replace(/~ ?<time>/g, "<time>")
  .replace(/[A-Z]:[\\/][^\s"',)]*/g, "<path>")).join("\n");
function compare(a, b) {  // same text, numbers within tolerance
  const la = a.split("\n"), lb = b.split("\n"), diffs = [];
  if (la.length !== lb.length) diffs.push(`line count ${lb.length} -> ${la.length}`);
  for (let i = 0; i < Math.min(la.length, lb.length); i++) {
    const na = la[i].match(/-?\d+(\.\d+)?/g) || [], nb = lb[i].match(/-?\d+(\.\d+)?/g) || [];
    const ta = la[i].replace(/-?\d+(\.\d+)?/g, "#"), tb = lb[i].replace(/-?\d+(\.\d+)?/g, "#");
    let bad = ta !== tb || na.length !== nb.length;
    if (!bad) for (let j = 0; j < na.length; j++) { const x = +na[j], y = +nb[j]; if (Math.abs(x - y) > Math.max(.25, .03 * Math.abs(y), /^-?\d+$/.test(na[j]) && /^-?\d+$/.test(nb[j]) ? 1 : 0)) bad = true; }  // whole numbers may wobble by 1
    if (bad) diffs.push(`was: ${lb[i]}\n      now: ${la[i]}`);
  }
  return diffs;
}

(async () => {
  const nefs = [...new Set([cfg.nef, cfg.nef2, ...(cfg.decode || [])].filter(Boolean))], before = Object.fromEntries(nefs.map(p => [p, sha(p)]));
  const report = [], results = {};
  const record = (name, r, img = []) => {
    const text = norm(r.out); results[name] = text; fs.writeFileSync(path.join(OUT, name + ".txt"), r.out + img.map(x => "\n" + x.line).join(""));
    let status = r.ok && !/errors: \[|TEST FAILED|PAGEERROR/.test(r.out) && !img.some(x => x.bad) ? "pass" : "FAIL", diffs = img.filter(x => x.bad).map(x => x.line);
    const bf = path.join(BASE, name + ".txt");
    if (!SAVE && fs.existsSync(bf)) { diffs = diffs.concat(compare(text, fs.readFileSync(bf, "utf8"))); if (diffs.length && status === "pass") status = "CHANGED"; }
    if (!SAVE && !fs.existsSync(bf)) status += " (no baseline)";
    report.push({name, status, diffs, ms: r.ms}); console.log(`${status.padEnd(18)} ${name} (${(r.ms / 1000).toFixed(0)} s)`); diffs.slice(0, 6).forEach(d => console.log("    " + d));
  };
  const want = n => !ONLY || n.includes(ONLY);

  // 1. NP3 read/write is lossless, both writers
  if (want("np3")) {
    const a = cp.spawnSync(PY, ["-I", path.join(T, "np3_roundtrip.py"), ...(cfg.np3Folders || [])], {encoding: "utf8"});
    const b = cp.spawnSync(process.execPath, [path.join(T, "np3_roundtrip.js"), ...(cfg.np3Folders || [])], {encoding: "utf8"});
    record("np3-roundtrip", {out: a.stdout + a.stderr + b.stdout + b.stderr, ok: a.status === 0 && b.status === 0, ms: 0});
  }

  // 2. web / iPad build
  const b = cp.spawnSync(PY, [path.join(APP, "tools", "build_web.py")], {encoding: "utf8", cwd: APP});
  if (b.status !== 0) { console.log("web build failed:\n" + b.stdout + b.stderr); process.exit(1); }
  const {srv, url} = await serve(path.join(APP, "web")), shot = n => path.join(OUT, "shots", n);
  const W = [
    ["web-basics", "webtest.js", [url, cfg.np3, cfg.nef, path.join(OUT, "shots")]],
    ["web-wheel", "wheeltest.js", [url, shot("wheel.png")]],
    ["web-match", "matchtest.js", [url, cfg.nef, shot("match.png")]],
    ["web-pins", "pintest.js", [url, cfg.nef, shot("pins.png")]],
    ["web-split", "splittest.js", [url, cfg.nef, shot("split.png")]],
    ["web-reference-style", "reftest.js", [url, cfg.nef, cfg.refStyle, shot("ref_style.png")]],
    ["web-reference-scene", "reftest.js", [url, cfg.sceneNef, cfg.sceneRef, shot("ref_scene.png")]],
    ["web-reference-pairs", "pairtest.js", [url, cfg.sceneNef, cfg.sceneRef, cfg.sceneNef2, cfg.sceneRef2, shot("pairs.png")]],
    ["web-collection", "collecttest.js", [url, cfg.nef, cfg.nef2, cfg.notNef, "Built-in", shot("collection.png")]],
    ["web-full-resolution", "fulltest.js", [url, cfg.np3, cfg.nef, "Built-in"]],
    ["web-zoom", "zoomtest.js", [url, cfg.np3, cfg.nef, "Built-in", shot("zoom.png")]],
    ["web-reset", "resettest.js", [url, cfg.np3, cfg.nef]],
    ["web-errors", "errortest.js", [url]],
    ["web-export", "exporttest.js", [url, cfg.np3, cfg.nef, "Built-in", path.join(OUT, "shots")]],
    ["web-crop", "croptest.js", [url, cfg.np3, cfg.nef, cfg.nef2, "Built-in", path.join(OUT, "shots")]],
    ["web-explore", "exploretest.js", [url, cfg.np3, cfg.nef, path.join(OUT, "shots")]],
    ["web-session", "sessiontest.js", [url, cfg.np3, cfg.nef, cfg.nef2]],
    ["web-decode", "decodetest.js", [url, path.join(OUT, "shots"), ...(cfg.decode || [cfg.nef])]],
  ];
  const webTest = async ([name, s, a]) => {
    if (a.some(x => !x)) { console.log(`skipped            ${name} (set its files in local.json)`); return; }
    const r = await run(s, a), img = [];
    if (name === "web-decode") {  // the decoded, rendered photos themselves must not change
      for (const nef of cfg.decode || [cfg.nef]) {
        const png = "web_" + path.basename(nef).replace(/\.NEF$/i, "") + ".png", cur = path.join(OUT, "shots", png), bas = path.join(BASE, "shots", png);
        if (!fs.existsSync(cur)) img.push({line: png + ": not rendered", bad: true});
        else if (SAVE) { fs.mkdirSync(path.join(BASE, "shots"), {recursive: true}); fs.copyFileSync(cur, bas); }
        else if (fs.existsSync(bas)) { const q = cp.spawnSync(PY, ["-I", path.join(T, "imgdiff.py"), bas, cur], {encoding: "utf8"}); img.push({line: (q.stdout + q.stderr).trim(), bad: q.status !== 0}); }
      }
    }
    record(name, r, img);
  };
  const timed = t => t[0] === "web-full-resolution";  // measures speed: runs alone, after everything else
  const queue = W.filter(t => want(t[0]) && !timed(t)), lane = async () => { while (queue.length) await webTest(queue.shift()); };
  const web = async () => { await Promise.all(Array.from({length: JOBS}, lane)); };

  // 3. Windows app: built-in engine, then NX Studio
  const desk = async ([name, engine, exact]) => {
    if (!want(name) && !(ONLY && ONLY.startsWith(name))) return;
    if (!cfg.np3 || !cfg.nefDir || !cfg.nefName) { console.log(`skipped            ${name} (set np3, nefDir, nefName in local.json)`); return; }
    const d = await desktop(engine);
    try {
      record(name, await run("desktest.js", [d.url, cfg.np3, cfg.nefDir, cfg.nefName, exact]));
      record(name + "-zoom", await run("zoomtest.js", [d.url, cfg.np3, cfg.nef, exact === "1" ? "Exact" : "Built-in", shot(name + "_zoom.png")]));
      record(name + "-export", await run("exporttest.js", [d.url, cfg.np3, cfg.nef, exact === "1" ? "Exact" : "Built-in", path.join(OUT, "shots")]));
      if (cfg.nef2) record(name + "-crop", await run("croptest.js", [d.url, cfg.np3, cfg.nef, cfg.nef2, exact === "1" ? "Exact" : "Built-in", path.join(OUT, "shots")]));
      if (cfg.nef2 && cfg.notNef) record(name + "-collection", await run("collecttest.js", [d.url, cfg.nef, cfg.nef2, cfg.notNef, exact === "1" ? "Exact" : "Built-in", shot(name + "_collection.png")]));
    } finally { d.p.kill(); }
    fs.rmSync(d.data, {recursive: true, force: true});
  };
  const D = [["desktop-builtin", "builtin", "0"], ["desktop-nx", "nx", "1"]];  // each has its own server and data folder
  const sess = async () => {  // the PC's session file, on its own server (every other test runs without a saved session)
    if (!want("desktop-session") || !cfg.np3 || !cfg.nef2) return;
    const d = await desktop("builtin", true);
    try { record("desktop-session", await run("sessiontest.js", [d.url, cfg.np3, cfg.nef, cfg.nef2])); record("desktop-explore", await run("exploretest.js", [d.url, cfg.np3, cfg.nef, path.join(OUT, "shots")])); } finally { d.p.kill(); }
    fs.rmSync(d.data, {recursive: true, force: true});
  };
  if (JOBS === 1) { await web(); await sess(); for (const x of D) await desk(x); } else await Promise.all([web(), sess(), ...D.map(desk)]);
  for (const t of W) if (timed(t) && want(t[0])) await webTest(t);
  for (const [name, engine, exact] of D) if (want(name + "-full-resolution") && cfg.np3 && cfg.nef) {
    const d = await desktop(engine);
    try { record(name + "-full-resolution", await run("fulltest.js", [d.url, cfg.np3, cfg.nef, exact === "1" ? "Exact" : "Built-in"])); }
    finally { d.p.kill(); }
    fs.rmSync(d.data, {recursive: true, force: true});
  }
  srv.close();

  // 4. originals untouched
  const changed = nefs.filter(p => !fs.existsSync(p) || sha(p) !== before[p]);
  record("originals-untouched", {out: `${nefs.length - changed.length}/${nefs.length} NEFs byte-identical after the run` + (changed.length ? "\nCHANGED: " + changed.join(", ") : ""), ok: !changed.length, ms: 0});

  if (SAVE) { fs.mkdirSync(BASE, {recursive: true}); for (const [n, t] of Object.entries(results)) fs.writeFileSync(path.join(BASE, n + ".txt"), t); }
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({when: new Date().toISOString(), saved_as_baseline: SAVE, report}, null, 1));
  const bad = report.filter(r => !r.status.startsWith("pass"));
  console.log(`\n${report.length - bad.length}/${report.length} passed` + (SAVE ? " — saved as the baseline" : "") + (bad.length ? `; check: ${bad.map(r => r.name).join(", ")}` : ""));
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
