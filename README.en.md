# mc-dotart

[日本語](README.md) · [Research summary in Japanese](docs/research.md)

Turn an image into a Minecraft Java Edition 1.21.1 data pack. Viewed straight down from one position, the tops of unlit candles form a picture. Images stay in the browser.

## Build a picture

1. Run `python3 -m http.server 8000 --bind 127.0.0.1` in the project directory and open <http://127.0.0.1:8000/>. The default sample uses a cached result.
2. Drop an image onto the thumbnail. Set the block budget, candles per block (1–4), vertical field of view and eye coordinates. Start with 200,000 blocks, four candles and 44°.
3. Download the ZIP and place it intact in the world's `datapacks/` directory. **Use an empty world. The commands overwrite existing blocks.**
4. With commands enabled, run `/reload`, then use the displayed `/tp` command in creative flight. Match the field of view and ensure the build area is loaded. Check the suggested render distance in chunks.
5. Run `/function dotart:build` and stay there until the completion message. Each part places up to 4,096 blocks.

## How it works

The image fits inside 256 × 256 pixels. At each candidate position the worker projects individual square tops in perspective. It greedily selects candidates by foreground coverage gain using 15 × 15 samples per pixel. Samples near the center axes, the diagonals and the 1:2 lines get extra weight until their strip reaches a target coverage, which thins the lattice lines. Nearer tops hide farther ones. Visible shares determine each block's contribution to the image.

Ten passes adjust the 17-color assignment to reduce both RGB error and locally smoothed error, followed by two passes of recoloring and pair swaps that lower the ΔE00 color difference. Bundles that are fully hidden, or replaceable by the same color behind them, are removed. The preview composites the covered fraction over the chosen background color, so gaps show as background. Side faces, textures and in-game sampling can change the result. A central cross may remain visible.

Material definitions live in `js/materials/`. For another square-top material, supply shapes, half-width, default variant, RGB palette and block-state mapping through `defineMaterial`. Wire it into the page and worker and keep the sample cache specific to its original settings.
