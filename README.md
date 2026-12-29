# NP3 Editor

A lean editor for Nikon **Flexible Color Picture Controls** (`.NP3`), with live previews on your own NEF files.

NX Studio is slow to tweak a Picture Control in. NP3 Editor opens an NP3, shows every control in camera units,
updates the preview instantly while you drag, and (with NX Studio installed) shows the exact result from Nikon's own
engine when you stop. Without NX Studio it still works, using its own built-in engine for approximate previews.
It saves a new `NIKON\CUSTOMPC\PICCONnn.NP3` that you copy to the SD card.

## Get it

| | |
|---|---|
| **iPad / iPhone / any browser** | **[Open NP3 Editor](https://sntjermaine.github.io/np3-editor/)**: in Safari, tap Share > **Add to Home Screen** to install it as an app. Runs offline; photos never leave your device. |
| **Windows** | Download **NP3 Editor.exe** from [Releases](https://github.com/sntjermaine/np3-editor/releases). |

Don't download the code files above (the green **Code** button); those are the source, not the app.

## Requirements

- Windows 10/11
- Optional: [NX Studio](https://imaging.nikon.com/) (free from Nikon), installed, for exact previews from Nikon's engine.
  It doesn't need to be open or signed in. Without it, the built-in engine previews the look (approximate, see below).
  If previews fail right after installing NX Studio, open it once.

## Use

1. Run **NP3 Editor.exe**.
2. **Open NP3…**, or **New** to start from a blank Flexible Color profile.
3. Add photos: **Add photos…**, **Open folder…**, or drag NEF files onto the window. They line up in the strip under
   the photo; click one to edit with it (your sliders stay as they are). Removing a photo or **Clear all** only takes
   it off the list: original files are only ever read, never changed, moved or deleted. The first render of each
   photo takes a few seconds.
4. Move sliders. The orange badge means an instant estimate. The green badge means the exact render from Nikon's engine.
   Hold **before** to compare with the file as you opened it, or **no look** for a blank Flexible Color.
   With NX Studio installed, the **Engine** button switches between NX Studio and the built-in engine.
5. Set a name (19 characters at most; this is what the camera shows) and a slot, then **Save as new**.
   Profiles go to `Documents\NP3 Editor\<name>\NIKON\CUSTOMPC\`. A new folder is made each time, so nothing is overwritten.
6. Copy the `NIKON` folder to the SD card. On the camera: Photo Shooting Menu > Manage Picture Control > Load/save > Copy to camera.

## iPad / web version

The same editor also runs as a web app, entirely on your device: no computer, no NX Studio, and photos are never uploaded.
Open the project's GitHub Pages address in Safari, then Share > **Add to Home Screen**. After the first visit it works offline.

1. **Open NP3…** or **New**, then **Add photos…** from the Files app (one or several).
2. Edit. Previews come from the built-in engine (approximate; see below).
3. **Save NP3** downloads `PICCONnn.NP3` to Files. Copy it to the SD card into `NIKON/CUSTOMPC/` (a USB-C card reader works).

NEFs are decoded with [LibRaw-Wasm](https://github.com/ybouane/LibRaw-Wasm) (LibRaw compiled to WebAssembly).
`tools/build_web.py` assembles the site into `web/`; the `web app` workflow publishes it on every push to `main`.

## Explore

The editor is built for learning by trying things ([why](DESIGN.md)).

- **Undo and redo** (↶ ↷, or Ctrl+Z / Ctrl+Y) cover everything: sliders, the curve, Match, Build look, Revert, even opening another profile.
- **Hold a slider's name** and the parts of your photo it changes stay lit while the rest goes dark, with one sentence on what it does.
- **Slider tracks show live colours:** what your photo's own colours would become along the slider.
- **?** on each group explains it in plain words.
- **Variations** shows small versions of your photo, each nudged a different way. Tap one and keep going from there. **Surprise me** mixes ideas at random.
- **Pick up where you left off:** your look, photos and crop positions come back next time, or choose **Start fresh**. On
  Windows only the photos' locations are remembered. The iPad / web version keeps copies of the last 8 photos (up to 400 MB) in
  the browser on your device, because web pages can't reopen files by themselves; removing a photo or Clear all deletes its copy.

## Controls

| Group | Controls |
|---|---|
| Reset | Each slider gets a ↺ button once you move it: back to the value the profile opened with (Auto included). Double-clicking the slider or its name does the same |
| Detail | Sharpening -3..9, Mid-range -5..5, Clarity -5..5 (quarter steps), each with Auto |
| Saturation | -100..100 |
| Color Blender | 8 colours, each with hue, chroma and brightness, -100..100 |
| Color Grading | Shadows, midtones and highlights (hue wheel and brightness), Blending, Balance |
| Tone curve | Up to 20 points. Drag a point; double-click to add or remove one |
| Zoom | **Fit / 100% / 150% / 200%** above the photo, or double-click, Ctrl + mouse wheel, or pinch on iPad; drag (or scroll) to move around. Zoomed in, the photo is full resolution; with NX Studio the exact full-size render arrives when you stop |
| 65:24 | A panoramic frame like the XPan's. Drag the photo up or down to place it (left or right on a portrait photo); each photo remembers its own position. Export JPEG then saves just the frame (6048 × 2232 on the Zf) with `65x24` in the name. The NEF and the NP3 aren't changed |
| Before | Click to switch between the profile as you opened it and your edits; hold to peek. The split view still wipes between them |
| Export JPEG | Saves the photo with your look as a full-resolution JPEG (quality 92, sRGB profile, upright), framed like the camera's own JPEGs (6048 × 4032 on the Zf; 16:9 and other in-camera crops kept). Named like `DSC_1234_EMBER R02.jpg`; on Windows it goes to `Documents\NP3 Editor\JPEG` and never overwrites (adds `_2`, `_3`…), on iPad it downloads. Camera, lens, exposure and date are kept; GPS, serial numbers and the camera's own Picture Control are left out, and the applied look is recorded instead. With NX Studio it's NX's own render; with the built-in engine it's NP3 Editor's rendering (no sharpening/clarity) and may differ slightly from the camera's |
| Look from a reference | Drop in any image (a film still, a photo you love, a Fuji JPEG) and Build look sets the curve, saturation, Color Blender and Color Grading toward its style, with a Strength slider. If the reference shows the same moment as your photo (a Fuji JPEG shot alongside, or this photo edited elsewhere) it's detected and matched pixel by pixel; Keep this pair adds more pairs to fit together |
| Color match | Pick a colour in the photo (or type a hex) and choose what it should become; pin several colours to solve them together |

Values are clamped to ±100, because the camera clamps them too (tested on a Zf).

## How it works

- `np3format.py` reads and writes the file format on its own, without any Nikon software. Only the bytes of controls you change
  are rewritten. A file saved without edits is byte-identical to the original (tested on 43 profiles).
- Exact previews come from NX Studio's command-line renderer, `SaveProcess`, with the profile passed as a sidecar.
  On a Zf these renders matched the camera's own JPEGs to about 0.3–0.6 ΔE2000.
- The instant preview is a model of Nikon's Flexible Color pipeline (`emu.py`, ported to `emu.js`): tone curve, then
  Color Grading (zones picked from the lightness before the curve), Saturation, then Color Blender, plus a small
  correction network (`emu_nn.json`), fitted to about 1,900 NX Studio renders of a 988-patch chart plus about 10,000
  renders of real photos. It turns the whole look into a 17×17×17 colour table applied to a blank-profile render of the
  photo. On real looks it never saw, on photos from held-out shooting days, it lands about 1.9 ΔE2000 from Nikon's render. With NX Studio, the preview shows *last exact render + predicted
  change*, so small moves land very close to the real result.
- **Built-in engine (no NX Studio):** the NEF is decoded with LibRaw (`rawpy`). The photo's own vignette-control and
  Active D-Lighting settings are read from the file (`nefmeta.py` / `nefmeta.js`) and applied the way NX Studio does
  (brighter frame edges, lifted shadows), then a fitted colour table (`raw_lut.bin`, from about 1,700 photos) turns it
  into Nikon's blank-profile look: about 1.1 ΔE2000 on held-out shooting days (median 1.0). The look model then runs on
  top. Sharpening, mid-range and clarity aren't simulated, and lens corrections aren't applied.
- **Look from a reference** (`lookref.js`, `lookref_model.json`): a small network reads the style of the image (tone
  quantiles, colour by lightness and hue, casts in near-neutral areas) and predicts the look as a 6×6×6 colour table.
  The NP3 sliders are then solved so this photo's colours, plus an even spread of all colours, land where that table
  sends them. It was trained on about 390,000 engine renders of realistic looks over the training photos. Tested on
  photos from held-out days rendered by NX Studio: on look families it was trained with, it gets from about 9.7 to
  4.1 ΔE2000 of the real look; on a family left out of training entirely, to about 6.5. One image can't fully separate
  the scene from the look (a bright scene vs a brightening look), so treat it as a strong starting point.
- **Same-scene matching** (`lookref.js`): when the reference lines up with the photo (scale/shift search on edge
  maps, then ECC affine refinement, all in JavaScript), colours are paired pixel by pixel, skipping edges and clipped
  areas, and the sliders are fitted to those pairs; colours the photo doesn't contain fall back to the style model,
  corrected by nearby evidence. On real Fuji chart shots (5 held-out pairs, rendered by NX Studio), one pair gets
  about 3.8–7.4 ΔE2000 from the Fuji look (from 8–17.6 with no look); the full 3-pair chart fit gets 4.0–5.3. Several
  kept pairs help strong looks. Runs in a Web Worker so the editor stays responsive.
- **Full resolution** (zoomed-in view and JPEG export share one path): the blank "no look" render is made at the
  photo's full size, once per photo, only when needed (NX Studio's own render, or LibRaw's full demosaic + the fitted
  table, processed in parallel strips; about 4–7 s on a PC, about 9 s in the browser). The look table is then applied
  to just the part on screen (about 0.1 s for a 1600×1000 region), or to everything for export; with NX Studio the
  exported image is NX's own full-size render. Shrunk back down, its colour matches the fit-to-window preview to
  within about 1/255 on average: full resolution adds detail, not a different look.
- **JPEG export** (`jpegenc.js`, `export-worker.js`): a small baseline JPEG encoder (4:4:4, standard tables; same
  quality and size as Pillow's at the same setting) in JavaScript, so the PC and iPad write the same file and a 24 MP
  photo doesn't need a canvas (iPad Safari can't hold one that big). About 1.6 s for 24 MP, in a background worker.
  Metadata is copied from the NEF by allow-list; `srgb.icc` is a generated sRGB profile (no copyright).
- Nothing from Nikon is copied or shipped: the models were fitted by measuring what NX Studio outputs.
- The tone curve is written as 20 points plus the matching 257-value table, so NX Studio and the camera read the same curve.
  (NX Studio applies it mostly through luminance in linear light, not to each RGB channel separately.)

## Build from source

```
python -m pip install -r requirements.txt pyinstaller
build.bat
```

Or run without building: `python app.py` (add `--browser` to use the web browser instead of an app window).

Rebuilding the models needs NX Studio and `np3lib` from the camera-match-test tools (dev machine only):
`tools/emu_data.py`, `gr_data.py` and `mix_data.py` render chart variants; `tools/fit_emu.py` fits `emu_params.json`;
`tools/fit_nn.py` trains `emu_nn.json`; `tools/raw_pairs.py` + `tools/fit_raw.py` build `raw_lut.bin`;
`tools/eval_builtin.py` measures the built-in engine against NX Studio on real photos.

## Updates

The app checks this repository's latest GitHub Release once at startup and shows a banner when a newer version exists.
It only reads the public release list and sends nothing about you. Set `UPDATE_REPO` in `app.py` to `owner/repo`.

## License

**Free for the community, not for sale.** Use it, learn from it, change it and share it. Just don't sell it.

- [CC BY-NC-SA 4.0](LICENSE): give credit, no commercial use, and share modified versions under the same terms.
- **Paid photo and video work is fine.** See the [permission for photographers](EXCEPTIONS.md). Your photos are yours.
- **Looks you make are yours too**, to share or sell. The tool itself isn't for sale, on its own or built into something else.
- Versions up to v0.5.0 were released under MIT and stay that way. Third-party parts keep their own licenses. See [NOTICE](NOTICE.md).

## Not affiliated with Nikon

Nikon, NX Studio and Picture Control are trademarks of Nikon Corporation. This project is independent and unofficial.
