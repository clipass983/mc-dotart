# mc-dotart

[日本語](README.md) · [Research summary in Japanese](docs/research.md)

Turn an image into a Minecraft Java Edition data pack (ZIP), .schem or .litematic file. Viewed from one position at the selected pitch (default 85°), unlit candles form a picture. Images stay in the browser.

## Target releases and limits

Select a Java Edition release from 1.17 through 1.21.3 (default 1.21.1). The standard Overworld allows blocks at Y=0–255 in 1.17.x and −64–319 from 1.18 onward. In flight, eye Y defaults to 350 and the lower placement limit to −64 (0 in 1.17.x). Allow at least 80 blocks from eye level to the lower limit. Eye Y can be up to 511 blocks above the build ceiling. Candidates must fit between the lower limit and the ceiling. In-game and mod imports have not been tested.

The longer side scales to 256 pixels and the shorter side to at least one pixel. Pixels with alpha below 128 after resizing are background. Uploaded pixels with alpha 128–254 are blended over a fixed sky color (RGB 135, 206, 235). All foreground pixels have equal weight. Only the built-in sample also excludes pixels whose RGB sum is 60 or less and skips sky blending for translucent pixels. The preview background does not affect exports. Drag to rotate the 3D preview.

## Build a picture

1. Run `python3 -m http.server 8000 --bind 127.0.0.1` in the project directory and open <http://127.0.0.1:8000/>. At the default settings the sample uses a cache if available and is computed locally otherwise. If the sample image is missing, choose your own image.
2. Choose an image or drop it onto the thumbnail. Set the candle block budget (1,000–400,000, default 200,000), vertical field of view (30–70°, default 44°), pitch, center X and Z (both default to 0), eye Y and lower placement limit. Bundles of 1–4 candles are mixed automatically.
3. Select a release and format. For a data pack, download the ZIP and place it intact in the world's `datapacks/` directory. **Use an empty world. The commands overwrite existing blocks.**
4. With commands enabled, run `/reload`, then use the displayed `/tp` command in creative flight. Match the field of view and ensure the build area is loaded. Check the suggested render distance in chunks.
5. Run `/function dotart:build` and stay there until the completion message. Each part places up to 4,096 candle blocks.

### Viewing from a glass floor

Enable the glass floor option (「ガラス床に立って見る」). Floor block Y and the lower placement limit are saved separately from flight settings and default to 200 and 0. Set the lower limit to the lowest level you can clear. The tool does not clear terrain. Allow at least 80 blocks from eye level to the lower limit.

Set X and Z to the center block. The ZIP builds a 3×3 (default) or 5×5 glass floor first, outside the candle budget. Build while flying, then stand upright at X + 0.5, Z + 0.5. Feet are at floor Y + 1 and eyes at about floor Y + 2.62. Face south and match the pitch and vertical field of view. Crouching, moving off center or looking through glass patterns can affect the image. The preview omits the glass.

The ZIP requires commands. No supports for candles are included. Manual placement and stability after block updates are untested.

### Relative placement

At step 3, choose .schem (Sponge v2) for WorldEdit or .litematic for Litematica. The origin is the block at center X, eye Y and center Z in flight, or three blocks above the center floor block in glass mode. Both formats omit absolute coordinates and glass. Place the floor separately. Import into an empty world and verify the origin and height before placement. Existing blocks can be overwritten.

Both formats require browser support for `CompressionStream`. Choose ZIP if compression is unavailable or the bounding box exceeds 32 million cells including air.

## How it works

The image fits inside 256 × 256 pixels. The pitch defaults to 85° (60–90° selectable). At each candidate position the worker projects the tops of 1–4 candle bundles in perspective and uses foreground coverage gain at 15 × 15 samples per pixel to select positions and bundle sizes. The staged scan chooses a bundle size at each position and prunes bundles afterward. Where nearby colors vary a lot, near bundles are limited to a single candle so a large bundle does not straddle an outline. The 85° tilt and mixed bundle sizes almost eliminate the central cross that appears at 90°.

Colors are fitted with side faces included: each candle is rendered as a box, and visible face areas with assumed shading (top 1.0, north/south 0.8, east/west 0.6) determine the 17-color assignment, followed by RGB error reduction and a search for single-bundle and two-bundle color changes that lower ΔE00. The preview shows the side-included view, with gaps as background. Textures and in-game sampling can change the result. The shading assumption is unverified in game.

The depth limit is the distance from eye level to the lower placement limit rounded down and capped at 400. The staged scan starts at a budget of 100,000 blocks for depth limits up to 300 and 150,000 for deeper limits. Smaller budgets use the older method. Runtime depends on the image and hardware.

Material definitions live in `js/materials/`. For another square-top material, supply shapes, half-width, default variant, RGB palette and block-state mapping through `defineMaterial`. Wire it into the page and worker and use the same shapes for projection and color fitting.
