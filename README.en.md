# mc-dotart

[![demo](https://img.shields.io/badge/demo-try_it-1a7f37?style=flat-square)](https://clipass983.github.io/mc-dotart/) ![Minecraft Java](https://img.shields.io/badge/Minecraft_Java-1.17--1.21.3-6e7781?style=flat-square) ![output](https://img.shields.io/badge/output-datapack_%7C_.schem_%7C_.litematic-6e7781?style=flat-square)

[日本語](README.md) · [Research summary in Japanese](docs/research.md)

A browser tool that turns an image into a Minecraft Java Edition data pack (ZIP), .schem or .litematic file. Viewed from the selected position and pitch, unlit candles form a picture. Images are processed in the browser and never uploaded. The tool's interface is in Japanese.

**[Open the demo](https://clipass983.github.io/mc-dotart/)** — no installation needed.

## How to use

1. Open the demo and choose an image, or drop one onto the thumbnail. The built-in sample works as is.
2. Set the candle placement budget (1,000–400,000, default 200,000), vertical field of view (30–110°, default 44°) and pitch (0–360°, default 85°). Match the field of view and pitch to your in-game settings. Calculation modes are standard, speed, placement efficiency and quality-first (takes minutes); the detail settings let you cap the total candle count and choose which colors to use.
3. Select the Java Edition release, placement (center X and Z, eye Y, lower placement limit) and output format, then download. **Use an empty world. Existing blocks at the placement site are overwritten.**
4. For a data pack, place the downloaded file in the world's `datapacks/` directory, enable commands and run `/reload`. In creative flight, use the displayed `/tp` command, load the build area using the suggested render distance, then run `/function dotart:build` and stay there until the completion message. Each part places up to 4,096 candle blocks.

## Output formats

| Format | Requires | Coordinates |
| --- | --- | --- |
| Data pack (ZIP) | Vanilla, commands enabled | Absolute. Includes the teleport command and glass floor |
| .schem (Sponge v2) | WorldEdit | Relative. Includes the glass floor in glass floor mode |
| .litematic | Litematica | Relative. Includes the glass floor in glass floor mode |

For .schem and .litematic, the origin is the block at center X, eye Y and center Z in flight, or three blocks above the center floor block in glass floor mode. Absolute coordinates are not included. Import into an empty world and verify the origin and height before placement.

After placement, stand at the center of the origin block (X+0.5, Z+0.5) with your eye height at the origin Y. On the F3 screen, XYZ should be near the origin, Facing should be south, and the second angle number (vertical angle) should match the viewing angle you set. For example, an 85 degree setting means facing south and looking 85 degrees down. Match the field of view setting too.

These two formats are saved compressed. Old browsers may not be able to create them. In that case, and when the placement area is too large, choose ZIP.

## Settings

- With the placement limit set to auto, smaller viewing angles (more level views) and wider fields of view raise the limit (up to 4x). Uncheck auto to use the entered value as-is.
- Smaller angles need more placements for the same coverage. Around 85 degrees looks best. Match the field of view and angle to how you will look at it in game; a mismatch breaks the picture.

## Calculation modes

Measured at 85 degrees, placement limit 200,000, sample image. Times vary a lot with computer performance.

| Mode | Use | Coverage | Placements | Time guide |
| --- | --- | --- | --- | --- |
| Standard | Everyday use | 99.95% | 198k | Baseline |
| Speed | Quick trials | 98.30% | 189k | About 60% of standard |
| Placement efficiency | Fewer placements | 99.94% | 200k | About 1.3x standard |
| Quality first | Final builds | 99.94% | 1.79M | Minutes |

## Colors

Candles come in 17 colors. Neighboring bundles mix to make in-between colors. Coloring assumes side faces render at 0.9x and 0.8x brightness.

![17 candle colors](assets/palette.png)

The range of colors mixing can reach. Horizontal is hue, vertical is lightness; light grey areas cannot be made. Bright vivid colors and bright blue-green are missing.

![Reachable colors](assets/gamut.png)

## Performance

Sample image, 44 degree field of view, auto placement limit. Coverage is the share of the foreground covered by candles. Numbers vary by image.

| Angle | Coverage | Placements |
| --- | --- | --- |
| 30° | 98.91% | 724k |
| 45° | 99.32% | 311k |
| 60° | 99.58% | 233k |
| 75° | 99.97% | 211k |
| 85° | 99.95% | 198k |

## Limits

- At a 110 degree field of view, coverage drops to about 93%.
- Photos with foreground across the whole frame lower coverage and slow calculation.
- Colors are limited to mixes of the 17 candle colors. Bright vivid colors cannot be reproduced.
- Many placements make building and rendering heavy.
- Unverified: quality-first load in game, upward and backward viewing, loading in each mod.

## Supported releases and limits

- Select a Java Edition release from 1.17 through 1.21.3 (default 1.21.1). The standard Overworld is assumed.
- Blocks can be placed at Y=0–255 in 1.17.x and −64–319 from 1.18 onward. In flight, eye Y defaults to 350 and the lower placement limit to −64 (0 in 1.17.x).
- Allow at least 80 blocks from eye level to the lower limit. Eye Y can be up to 511 blocks above the build ceiling.
- The longer side scales to 256 pixels and the shorter side to at least one pixel. Pixels with alpha below 128 after resizing are background. Pixels with alpha 128–254 are blended over a fixed sky color (RGB 135, 206, 235) for color fitting. All foreground pixels have equal weight. Only the built-in sample also excludes pixels whose RGB sum is 60 or less and skips sky blending for translucent pixels.
- The preview background does not affect exports. Drag to rotate the 3D preview.
- In-game behavior and mod imports have not been tested.

## Viewing from a glass floor

Enable the glass floor option (「ガラス床に立って見る」). Floor block Y and the lower placement limit are saved separately from flight settings and default to 200 and 0. Set the lower limit to the lowest level you can clear. The tool does not clear terrain. Allow at least 80 blocks from eye level to the lower limit.

Set X and Z to the center block. The ZIP builds a 3×3 (default) or 5×5 glass floor first, outside the candle budget. Build while flying, then stand upright at X + 0.5, Z + 0.5. Feet are at floor Y + 1 and eyes at about floor Y + 2.62. Face south and match the pitch and vertical field of view. Crouching, moving off center or looking through glass patterns can affect the image. The preview omits the glass.

The ZIP requires commands. No supports for candles are included. Manual placement and stability after block updates are untested.

## How it works

<details>
<summary>Calculation details</summary>

The image fits inside 256 × 256 pixels. Pitch defaults to 85° and can be set from 0° to 360°; symmetry transforms reduce it to a downward calculation and map placement coordinates back. At each candidate position the worker projects the tops of 1–4 candle bundles in perspective and uses foreground coverage gain at 15 × 15 samples per pixel to select positions and bundle sizes. The staged scan chooses a bundle size at each position and prunes bundles afterward. Where nearby colors vary a lot, near bundles are limited to a single candle so a large bundle does not straddle an outline. The 85° tilt and mixed bundle sizes almost eliminate the central cross that appears at 90°. Quality-first mode places from the back and keeps only bundles that cover something new; placements can grow to ten times the budget.

Colors are fitted with side faces included: each candle is rendered as a box, and visible face areas with shading measured in game (top 1.0, sides 0.9/0.8) determine the 17-color assignment, followed by RGB error reduction and a search for single-bundle and two-bundle color changes that lower ΔE00. The preview shows the side-included view, with gaps as background. Textures and in-game sampling can change the result.

The depth limit is the distance from eye level to the lower placement limit rounded down and capped at 400. The staged scan starts at a budget of 100,000 blocks for depth limits up to 300 and 150,000 for deeper limits. Smaller budgets use the older method. Runtime depends on the image and hardware.

Material definitions live in `js/materials/`. For another square-top material, supply shapes, half-width, default variant, RGB palette and block-state mapping through `defineMaterial`. Wire it into the page and worker and use the same shapes for projection and color fitting.

</details>

## Running locally

Run this in the project directory and open <http://127.0.0.1:8000/>.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

At the default settings the sample uses a cache if available and is computed locally otherwise. If the sample image is missing, choose your own image.

## License

MIT License ([LICENSE](LICENSE))
