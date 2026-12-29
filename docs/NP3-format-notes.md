# Nikon NP3 format notes (Flexible Color)

Byte map of the `.NP3` Picture Control files used by the Nikon Zf, and what the camera does with values past the slider limits.

**Short version**

- The colour controls are mapped. 21 of the small records had no visible effect in our test and are still unidentified.
- The Zf limits Flexible Color values to ±100 before it records them in the NEF. An NP3 can hold larger values and the camera will load it, but the extra does nothing. Going further would need a firmware change.
- NX Studio does not apply the same limit, so its preview of an over-limit file is wrong for the camera.

**Tested with:** Zf firmware 3.01, NX Studio 1.10.1, December 2026.

## How sure each claim is

| Tag | Meaning |
|---|---|
| **Camera** | Seen in Zf NEFs and camera JPEGs |
| **NX** | Byte changed on its own, result measured in an NX Studio render |
| **Inferred** | Fits the layout or the known sliders, not tested directly |

All files examined use the Flexible Color base and share one 978-byte layout. Other base Picture Controls have not been checked.

## File structure

All integers are big-endian.

```
"NCP\0"
repeat:  u32 type | u32 length | data[length]
u32 0    end marker, last 4 bytes of the file
```

Most settings are 2-byte records: a value byte, then what looks like a step byte.

- Signed values are stored as `0x80 + value`, so `0x80` is 0, `0xE4` is +100 and `0x1C` is -100.
- Some controls use quarter steps: `0x80 + 4 * slider`.
- `0x00` and `0xFF` in the Color Blender, Grading and Saturation value bytes act as "not set" where tested. (NX)

## Record map

Offsets are the absolute position of the record's data in the 978-byte file.

| Record | Offset | Length | Meaning | Confidence |
|---|---|---|---|---|
| `0x0100` | `0x00C` | 4 | ASCII `0310`, probably the format version | Inferred |
| `0x0200` | `0x018` | 20 | Profile name, ASCII, zero padded | Camera |
| `0x0300` | `0x034` | 2 | Base Picture Control. `0x0020` in every Flexible Color file; changing it changes the whole rendering | NX, meaning inferred |
| `0x0600` | `0x052` | 2 | Sharpening, quarter steps | NX |
| `0x0700` | `0x05C` | 2 | Clarity, quarter steps | NX |
| `0x0B00` | `0x084` | 2 | Global hue rotation, see below | NX |
| `0x1400` | `0x0DE` | 2 | Probably Quick Sharp. `0x00` acts as Auto, see below | NX, name inferred |
| `0x1600` | `0x0F2` | 2 | Mid-range sharpening, quarter steps | NX |
| `0x1E00` | `0x142` | 2 | Saturation, -100 to +100 | NX |
| `0x1F00` | `0x14C` | 28 | Color Blender | NX; red hue also on camera |
| `0x2000` | `0x170` | 20 | Color Grading | NX; mid chroma and brightness also on camera |
| `0x0002` | `0x18C` | 578 | Custom tone curve | NX |

**No visible effect in NX Studio:** `0x0400`, `0x0500`, `0x0800`, `0x0900`, `0x0A00`, `0x0C00`, `0x0D00`, `0x0E00`, `0x0F00`, `0x1000`, `0x1100`, `0x1200`, `0x1300`, `0x1500`, `0x1700`, `0x1800`, `0x1900`, `0x1A00`, `0x1B00`, `0x1C00`, `0x1D00`.

Each was tried at several values on one chart photo, with the Flexible Color base and a custom curve active. They may matter with another base, with the curve off, or on the camera.

### `0x1F00` Color Blender

Three bytes per colour, in the order **hue, chroma, brightness**, each `0x80 + value`.

| Bytes | Colour |
|---|---|
| 0-2 | Red |
| 3-5 | Orange |
| 6-8 | Yellow |
| 9-11 | Green |
| 12-14 | Cyan |
| 15-17 | Blue |
| 18-20 | Purple |
| 21-23 | Magenta |
| 24-27 | `01 01 01 00`. Probably the step sizes for hue, chroma and brightness, then padding. Setting byte 25 or 26 to 0 breaks the colours in NX Studio |

### `0x2000` Color Grading

Four bytes per zone.

| Bytes | Zone |
|---|---|
| 0-3 | Shadows |
| 4-7 | Midtones |
| 8-11 | Highlights |

Within a zone:

| Byte | Meaning |
|---|---|
| +0 | `0x80` OR the top 4 bits of hue |
| +1 | Low 8 bits of hue, in degrees. 300° is `81 2C` |
| +2 | Chroma, `0x80 + value` |
| +3 | Brightness, `0x80 + value` |

After the zones:

| Byte | Meaning |
|---|---|
| 12-15 | `01 01 01 00`. Probably step sizes and padding. Changing 12 or 13 changes the image |
| 16 | Blending, `0x80 + value`. 50 is `0xB2` |
| 17 | `01`, probably the blending step. Setting it to 0 changes the image |
| 18 | Balance, `0x80 + value` |
| 19 | `01`, probably the balance step |

The zone order was checked by raising each zone's brightness by 60 and seeing which tones moved. Bytes 0-3 moved the darks most, bytes 8-11 the brights.

### `0x0B00` global hue rotation

Every file we have stores `FF 04` here, and `0x80` gives the same result.

- -8 to +8 rotates all hues smoothly, by about 1 to 10 degrees depending on the colour. Greys do not move.
- At -16, +16 and beyond, the colours break up.

This looks like the older Hue slider in quarter steps, which would make ±12 the real limit. That limit is inferred. We have not tried this record on the camera.

### `0x1400` automatic sharpening

Every file we have stores `80 01` here.

- `0x00` turns on automatic detail. NX Studio then ignores the sharpening, mid-range sharpening and clarity bytes: seven very different settings of those three gave the same result.
- The strength depends on the photo. Fine detail rose by about 29% on a chart and 12% on an outdoor scene.
- Every other value tried (`01`, `02`, `10`, `70`, `7F`, `81`, `90`, `E4`, `FF`) looked the same as `80`.

This fits Nikon's Quick Sharp control, which sets those three sliders together and has an Auto option. The name is inferred. It has not been tried on the camera.

In the sharpening, mid-range sharpening and clarity records, a value byte of `0x00` also adds detail compared with `0x80`, so it probably means Auto there too.

### `0x0002` tone curve

| Bytes | Meaning | Confidence |
|---|---|---|
| 0-1 | `49 30`. Changing them had no effect | NX, meaning unknown |
| 2, 3 | Input black, input white (`00 FF`) | NX |
| 4, 5 | Output black, output white (`00 FF`) | NX |
| 6-7 | Gamma, where `01 00` is 1.00 | NX, scale inferred |
| 8 | Number of points (20 in our files) | Inferred |
| 9 onward | Points as x, y byte pairs | NX |
| 64-577 | 257 u16 values, 0 to 32767: the finished curve | Inferred |

NX Studio ignores the 257-value table: halving every entry changed nothing. It draws the curve from the points. We do not know which one the camera uses, so write both and keep them in agreement.

## Processing order

Worked out from NX Studio renders, by changing settings together and separately. This describes how the output behaves. It is not read from Nikon's code, and the camera may be built differently inside.

**Tone curve -> Color Grading -> Saturation -> Color Blender**

- **Tone curve:** mostly scales all three channels together by a brightness ratio (about 85%), with a smaller per-channel part (about 15%). (NX, fitted)
- **Color Grading:** behaves like a colour offset per zone in Lab. How much a pixel belongs to each zone depends on its lightness *before* the tone curve. (NX, fitted)
- **Saturation, then Color Blender:** both come after grading. With all eight Blender chroma values at -100 the picture is fully black and white, and a Grading tint does not survive. (NX)

**NX Studio as a reference.** With the same NP3 and the same NEF, NX Studio's render and the Zf's own JPEG differed by about 0.3 to 0.6 ΔE2000 on average in our comparisons, for values within ±100. That makes it useful for checking colour work without flashing a camera. Convert the camera JPEG from Adobe RGB first if the camera is set to it.

The model fitted to these measurements is in [`emu.py`](../emu.py) and [`emu.js`](../emu.js). It is an approximation, not an exact copy.

## Past the slider limits

### On the Zf

We shot 15 raw frames in two sets (one neutral, the rest at or past a limit), with exposure and white balance fixed within each set.

| Control | Values in the NP3 | Stored in the NEF | Rendered as |
|---|---|---|---|
| Grading mid chroma | 120, 126 | +100 | Same as +100 |
| Grading mid brightness | 126 | +100 | Same as +100 |
| Grading mid brightness | -127 | -100 | Same as -100 |
| Red hue | 110, 120, 126 | +100 | Same as +100 |
| Red hue | -126 | -100 | Same as -100 |

"Rendered as" compares the camera JPEG with NX Studio renders of the same NEF. For the grading tests, the camera JPEG differed from NX Studio's render at ±100 by about 0.4 to 0.5 ΔE2000. Renders at the over-limit values differed by 1.5 to 6.5.

**One odd frame.** In an earlier outdoor test, a red hue value of 126 was also stored as 100, but most reds rendered as if it were about 113. It did not happen in the controlled repeat, where 100, 110, 120 and 126 all gave the same hue to within 0.1°. The cause is unknown.

Other controls probably behave the same way but have not been tested past their limits on the camera.

### In NX Studio

| Control | Past the limit |
|---|---|
| Grading mid chroma and brightness | Keeps getting stronger, tested to ±120 |
| Red hue, red brightness, blue hue | Keeps getting stronger, tested to ±120 |
| Red chroma | Almost flat past +100; small increase past -100 |
| Saturation | Erratic. +101 is close to neutral, +110 strongly desaturates, -110 massively oversaturates |
| Sharpening, Clarity, Mid-range sharpening | Large positive values stop at the maximum. Large negative values jump to the maximum as well |

> **Warning:** the Saturation result looks like a read outside a lookup table. That is a guess from the output, but we have not put over-limit Saturation on a camera and suggest you don't either.

## Where the NEF keeps these settings

| MakerNote tag | Contents | Confidence |
|---|---|---|
| `0x0023` | Profile name (from byte 8) and base name, `FLEXIBLE COLOR` | Camera |
| `0x005C` | The active Flexible Color values, after the limit is applied | Camera |

Layout of `0x005C` (88 bytes):

| Bytes | Contents | Confidence |
|---|---|---|
| 22-23 | Saturation, same form as `0x1E00` | Inferred |
| 24-51 | Color Blender, same order as `0x1F00` | Camera for byte 24 (red hue), rest inferred |
| 52-71 | Color Grading, same order as `0x2000` | Camera for bytes 58 and 59 (mid chroma, mid brightness), rest inferred |

This makes the limit easy to check: load an over-limit NP3, take a raw photo, and read the byte.

## For firmware work

The values are already ±100 in the NEF metadata, so the limit is applied somewhere between loading the NP3 and writing the raw file. We can't tell whether that happens at import, when the profile is selected, or at capture.

A possible starting point is code that compares these settings with 100, or the stored bytes with `0x1C` and `0xE4`. That is a suggestion, not something we have seen in the firmware.

## Still open

- What the 21 no-effect records do.
- Whether `0x1400` is Quick Sharp, checked by saving a profile from the camera with Quick Sharp on Auto.
- Whether the camera uses the curve's points or its 257-value table.
- Over-limit behaviour on the camera for the remaining Blender and Grading controls.
- `0x0B00` on the camera.
- Other base Picture Controls, and other camera bodies.

## Minimal reader

```python
import struct

def records(b):
    """Return {type: data} for an NP3 file."""
    assert b[:4] == b"NCP\0"
    p, out = 4, {}
    while (t := struct.unpack(">I", b[p:p + 4])[0]):
        n = struct.unpack(">I", b[p + 4:p + 8])[0]
        out[t] = b[p + 8:p + 8 + n]
        p += 8 + n
    return out

def describe(path):
    r = records(open(path, "rb").read())
    print("Name:", r[0x200].rstrip(b"\0").decode("ascii"))
    print("Saturation:", r[0x1E00][0] - 0x80)
    for i, c in enumerate("Red Orange Yellow Green Cyan Blue Purple Magenta".split()):
        h, ch, br = (v - 0x80 for v in r[0x1F00][3 * i:3 * i + 3])
        print(f"{c}: hue {h:+d}, chroma {ch:+d}, brightness {br:+d}")
    g = r[0x2000]
    for i, z in enumerate(("Shadows", "Midtones", "Highlights")):
        a, lo, ch, br = g[4 * i:4 * i + 4]
        print(f"{z}: hue {(a & 15) << 8 | lo}, chroma {ch - 0x80:+d}, brightness {br - 0x80:+d}")
    print("Blending:", g[16] - 0x80, " Balance:", g[18] - 0x80)
```

It prints raw values and does not treat `0x00` or `0xFF` as "not set".
