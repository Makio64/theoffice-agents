# The Office / Voxel

Explore the original pixel office in 3D. The website and local plugin use a WebGPU renderer with a WebGL 2 fallback. The original pixel edition remains available.

The building is the pixel office's own drawing given depth: the picture the plugin draws (`renderSvg`, `renderTimelapse`) is read as a scene, every part of it placed at its depth, one voxel a pixel of the art. So the voxel office wears the pixel art's sprites, colors and detail, and whatever the pixel office learns to draw, this one shows too. Round it stands a voxel city: its street, its neighbours, two skylines fading into the sky, and the cast taking it easy round the block.

## Run

Use Node.js 24 or newer from the repository root:

```sh
npm install
npm run voxel
```

The development website is at `http://127.0.0.1:4186/`; `?mode=demo` opens the sample office directly. Both use the original scrolling building composition. The website’s data is illustrative and clearly labelled.

For actual local activity:

```sh
npm run build:voxel
npm run voxel:live
```

The local dashboard opens a token-protected loopback URL and refreshes Live every ten seconds while visible. Activity stays on your computer. Use `npm run voxel:live -- --demo` for the sample office or `npm run voxel:live -- --view timelapse` to open a replay of local activity.

## The views

Two tabs, the pixel office's own (keys **1** and **2** in the workspace):

- **Live:** the live building. One room per project with its desks, each character in the pose of its state at a monitor showing what it is at, its interns, its tag on the floor's band; the kitchen, the meeting room, the street front; under the street the departments (what they did this week) and the commits line with its train. **Quiet** (`q`) keeps the names alone. By night and by day (the theme follows the hour until you pick one).
- **Timelapse:** yesterday, the last 7 days or the last 30 replayed, a twentieth of a second a slot: sessions take their desks and leave them, rooms go dark, the sign's clock rolls, the sky turns with the hour and the city's windows light up at night. The bar under the tabs has the ranges, play and pause, the speeds and the reel with its scrubber.

Point at a desk for what it is at; a click opens its card. Everything the drawing animates moves here too: typing arms, blinking screens, walkers on the sidewalk, the train.

## How it is built

- `drawing.js` reads the drawing: every paint a rect on the art's grid with its color and the sprites it belongs to (`rm-desk`, `c-f-typeA`, `rm-mon`…), every line of text, every moving part (an element with SMIL children, its animations, the window it is seen through) and every tooltip. No DOM: it runs in Node's tests.
- `relief.js` gives it depth. A named sprite stands at its place in front of what is under it (a chair behind the character behind the desk, the monitor on it); a room's wall is the back of a recess; anything unnamed sticks to what it is painted on; a wash tints what is seen there. A paint that lands deeper than what it covers cuts through it, so seen straight on the relief is the drawing, pixel for pixel (a test holds it to that), and the top of a slab between two floors is the floor of the room over it. Under the street the drawing is the block's cut face. What moves keeps pixels of its own; what fades is a sheet whose opacity follows its animation.
- `city.js` builds the block round it on the same grid, in the pixel site's city paint: the street, the neighbours wall to wall (cornices, shops and awnings, balconies, fire escapes, someone at a window, a roof to hang out on), the commits line's two entrances, trees, lamps, cars both ways, and the cast on the benches, at the coffee cart, legs dangling over the cut.
- `scene.js` manages the camera, text atlas and voxel instances. It draws through `voxel-core.js` on WebGPU and loads `voxel-gl.js` on WebGL 2. The camera starts a little to the side and above the building. Scrolling pans it down the floors.
- `sample.mjs` runs the same snapshot and drawing functions as the local plugin using sample facts. At build time, `vite.config.js` compresses each view and replay range separately so the browser can load them on demand.

## Explore

- **Explore 3D depth:** opt into orbit and zoom; regular page scrolling works by default.
- **Camera angle:** the diorama (default), flat as the pixel art, dollhouse, from above, street level.
- **Directory:** browse projects, search named sessions and select an agent; **Find in the office** brings the camera to its desk.
- **Night shift / Day shift**, **Preferences** (pause motion; crisp, retro or chunky pixels), **Camera** (save the canvas as a PNG).
- **The bigger picture / Activity:** page sections under the building with the totals, daily and hourly activity, departments, crew and the activity feed.

The local snapshot API serves `/api/snapshot?token=…` (the live building; `&quiet=1` for its names alone) and `&view=timelapse&range=yesterday|week|month`. Each answer carries the presentation model and the drawing (`drawing.night`, `drawing.day`, or `drawing.lapse`). The live building refreshes every ten seconds, a replay once. The renderer suspends when the building scrolls off screen or the document is hidden, and an unchanged frame is not drawn again.

## Package the alternative plugins

```sh
npm run build:voxel
npm run package:voxel
```

Outputs:

- `dist/theoffice-voxel-2.0.4.vsix` for VS Code and Cursor
- `dist/theoffice-voxel-plugin-2.0.4.zip` for agent hosts
- `dist/theoffice-voxel-plugin/` for loading the extracted agent plugin

VS Code:

```sh
code --install-extension dist/theoffice-voxel-2.0.4.vsix
```

Run **The Office / Voxel: Open Live Office** from the command palette. In Cursor, install the same file through **Extensions: Install from VSIX…**.

Claude Code:

```sh
claude --plugin-dir ./dist/theoffice-voxel-plugin
```

Then run `/theoffice-voxel:office-voxel`.

Codex:

```sh
codex plugin marketplace add ./dist/theoffice-voxel-plugin
codex plugin add theoffice-voxel@theoffice-voxel
```

These packages contain the compiled UI and local collector runtime. They do not require `node_modules` after installation. Answer waiting agents in their original coding tool.

## Build both websites

```sh
npm run build:site
```

This creates `dist/site/`, with the original website at `/` and the compiled voxel edition at `/3d/` (`/voxel/` redirects to it). The GitHub Pages workflow publishes that directory when its existing deployment is triggered.

## Verify

```sh
npm test
npm run build:site
```

The voxel checks cover local API access and what it serves, status normalization, read-only hosting, shared collection, the drawing's reader, the relief (its front view against the drawing, pixel for pixel), the moving parts, the city, the replay's clock and the sample.
