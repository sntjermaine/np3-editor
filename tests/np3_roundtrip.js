// The iPad/web NP3 writer (np3format.js) must be lossless too, and make the same bytes as the Windows writer.
// Run after np3_roundtrip.py. Usage: node tests/np3_roundtrip.js [FOLDER_WITH_NP3s ...]
const fs = require("fs"), path = require("path"), APP = path.join(__dirname, ".."), F = require(path.join(APP, "np3format.js"));
const walk = d => fs.readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.np3$/i.test(e.name) ? [path.join(d, e.name)] : []);
const files = [path.join(APP, "template.NP3"), ...process.argv.slice(2).flatMap(walk)], bad = [];
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
for (const p of files) { const b = new Uint8Array(fs.readFileSync(p)); if (!eq(F.build(b, F.parse(b)[0]), b)) bad.push(path.basename(p)); }
console.log(`real profiles (web writer): ${files.length - bad.length}/${files.length} saved unchanged byte for byte` + (bad.length ? `  FAILED: ${bad.slice(0, 10)}` : ""));
const cross = JSON.parse(fs.readFileSync(path.join(__dirname, "results", "np3_cross.json"))), tpl = new Uint8Array(fs.readFileSync(path.join(APP, "template.NP3")));
let same = 0, round = 0;
for (const c of cross) {
  const b = F.build(tpl, c.state); if (eq(b, new Uint8Array(Buffer.from(c.b64, "base64")))) same++;
  if (eq(F.build(b, F.parse(b)[0]), b)) round++;
}
console.log(`synthetic profiles: web writer = Windows writer ${same}/${cross.length}, re-saved unchanged ${round}/${cross.length}`);
process.exit(bad.length || same < cross.length || round < cross.length ? 1 : 0);
