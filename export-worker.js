// Encodes the exported JPEG off the page's thread, so the editor stays responsive.
"use strict";
importScripts("jpegenc.js");
onmessage = e => {
  const {id, rgba, w, h, o} = e.data;
  try { const jpeg = JPEGENC.encode(new Uint8Array(rgba), w, h, o); postMessage({id, jpeg}, [jpeg.buffer]); }
  catch (err) { postMessage({id, err: String(err && err.message || err)}); }
};
