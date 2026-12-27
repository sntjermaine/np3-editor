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
3. Paste a folder of NEF files into **Photo folder** and pick a photo. The first render of each photo takes a few seconds.
4. Move sliders. The orange badge means an instant estimate. The green badge means the exact render from Nikon's engine.
   Hold **before** to compare with the file as you opened it, or **no look** for a blank Flexible Color.
   With NX Studio installed, the **Engine** button switches between NX Studio and the built-in engine.
5. Set a name (19 characters at most; this is what the camera shows) and a slot, then **Save as new**.
   Profiles go to `Documents\NP3 Editor\<name>\NIKON\CUSTOMPC\`. A new folder is made each time, so nothing is overwritten.
6. Copy the `NIKON` folder to the SD card. On the camera: Photo Shooting Menu > Manage Picture Control > Load/save > Copy to camera.

## iPad / web version

The same editor also runs as a web app, entirely on your device: no computer, no NX Studio, and photos are never uploaded.
Open the project's GitHub Pages address in Safari, then Share > **Add to Home Screen**. After the first visit it works offline.

1. **Open NP3…** or **New**, then **Choose photo (NEF)…** from the Files app.
2. Edit. Previews come from the built-in engine (approximate; see below).
3. **Save NP3** downloads `PICCONnn.NP3` to Files. Copy it to the SD card into `NIKON/CUSTOMPC/` (a USB-C card reader works).

NEFs are decoded with [LibRaw-Wasm](https://github.com/ybouane/LibRaw-Wasm) (LibRaw compiled to WebAssembly).
`tools/build_web.py` assembles the site into `web/`; the `web app` workflow publishes it on every push to `main`.

## Controls

| Group | Controls |
|---|---|
| Detail | Sharpening -3..9, Mid-range -5..5, Clarity -5..5 (quarter steps), each with Auto |
| Saturation | -100..100 |
| Color Blender | 8 colours, each with hue, chroma and brightness, -100..100 |
| Color Grading | Shadows, midtones and highlights (hue wheel and brightness), Blending, Balance |
| Tone curve | Up to 20 points. Drag a point; double-click to add or remove one |

Values are clamped to ±100, because the camera clamps them too (tested on a Zf).

## How it works

- `np3format.py` reads and writes the file format on its own, without any Nikon software. Only the bytes of controls you change
  are rewritten. A file saved without edits is byte-identical to the original (tested on 43 profiles).
- Exact previews come from NX Studio's command-line renderer, `SaveProcess`, with the profile passed as a sidecar.
  On a Zf these renders matched the camera's own JPEGs to about 0.3–0.6 ΔE2000.
- The instant preview is a model of Nikon's Flexible Color pipeline (`emu.py`, ported to `emu.js`): tone curve, then
  Color Grading (zones picked from the lightness before the curve), Saturation, then Color Blender, plus a small
  correction network (`emu_nn.json`). It was fitted to about 1,900 NX Studio renders of a 988-patch chart, and turns the
  whole look into a 17×17×17 colour table applied to a blank-profile render of the photo. On looks it never saw it lands
  about 2.5 ΔE2000 from Nikon's render (median 2.2). With NX Studio, the preview shows *last exact render + predicted
  change*, so small moves land very close to the real result.
- **Built-in engine (no NX Studio):** the NEF is decoded with LibRaw (`rawpy`), then a fitted colour table (`raw_lut.bin`,
  from 139 photos) turns it into Nikon's blank-profile look: about 1.2 ΔE2000 on held-out photos (median 0.8).
  The look model then runs on top. On real photos the full built-in preview was about 2–3 ΔE from NX Studio's exact render
  for typical looks (more on photos shot with a WB preset, or very high ISO under tungsten). Sharpening, mid-range
  and clarity aren't simulated, and lens corrections aren't applied.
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

## Not affiliated with Nikon

Nikon, NX Studio and Picture Control are trademarks of Nikon Corporation. This project is independent and unofficial.
