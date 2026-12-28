// Runs Look from a reference off the page's thread, so the editor stays responsive while it works.
"use strict";
importScripts("emu.js", "lookref.js");
let ready = null;
async function init() {
  const [pj, nn] = await Promise.all([fetch("emu_params.json").then(r => r.json()), fetch("emu_nn.json").then(r => r.json())]);
  EMU.init(pj, nn); await LOOKREF.load();
}
onmessage = async e => {
  const {id, cmd, args} = e.data;
  try {
    ready = ready || init(); await ready;
    let out;
    if (cmd === "analyze") out = LOOKREF.analyze(args.px);
    else if (cmd === "scene") out = LOOKREF.sameScene(args.photo, args.ref, args.base, args.o);
    else if (cmd === "build") out = LOOKREF.build(args.T, args.photo, args.base, args.o);
    else if (cmd === "fit") out = LOOKREF.fitScenes(args.list, args.base, args.o);
    else throw new Error("unknown command " + cmd);
    postMessage({id, out});
  } catch (err) { postMessage({id, err: String(err && err.message || err)}); }
};
