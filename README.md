# Drone Show Portrait

Convert any photograph into a drone light show, rendered entirely in the browser.

**Live demo:** https://aditya280505.github.io/drone-show-portrait/

---

## Overview

Drone Show Portrait simulates a night-time drone display. Thousands of luminous drones launch from behind a city skyline, assemble into a rotating globe, and then reposition to form a portrait generated from a user-supplied photo. A name can be written beneath the portrait in single-stroke drone lettering, while synthesized fireworks and sound play in the background.

The project is built with plain HTML, CSS and JavaScript on a single `<canvas>`. It has no dependencies, no build step and no backend.

## Features

- Automatic background removal and face detection that work across skin tones, backgrounds and exposure levels, including black-and-white photographs
- Portrait rendered as a dense grid of drones for the face, with line-art drones for hair and clothing
- Choreographed 27-second loop: launch, globe, portrait hold, globe, return
- Subtle motion during the hold phase: breathing, hair sway and eye blinks
- Custom name rendered in a single-stroke drone font
- Procedural fireworks with synthesized audio (Web Audio API), no sound files
- Export of the complete scene as a PNG image
- Responsive layout; optimized for both desktop and mobile screens

## Privacy

All processing happens locally in the user's browser. Photographs are never uploaded, stored or transmitted. The application makes no network requests and uses no analytics or tracking.

## Usage

1. Open the live demo.
2. Select **Choose a photo**, or drag and drop an image onto the page.
3. Optionally enter a name.
4. The portrait is fully formed approximately 8 seconds into the loop.

For best results, use a front-facing photograph with a reasonably plain background.

### Controls

| Key | Action |
|-----|--------|
| `U` | Load a different photo |
| `N` | Set or change the name |
| `R` | Replay the show from the start |
| `S` | Save the current scene as a PNG |
| `M` | Toggle sound |

Clicking the sky skips directly to the portrait reveal. The control bar fades out after a few seconds of inactivity and reappears on mouse movement or touch.

### URL parameters

| Parameter | Description | Example |
|-----------|-------------|---------|
| `name` | Text written beneath the portrait (up to 24 characters) | `?name=PRIYA` |
| `photo` | URL of an image to load | `?photo=https://example.com/me.jpg` |

The `photo` parameter requires the image host to allow cross-origin access.

## Running locally

1. Download or clone this repository.
2. Open `index.html` in any modern browser. No server is required.

### Embedding a photo permanently

To bundle a specific photo so the page loads it automatically, run one of the following from the project folder:

```
python3 make-photo.py your-photo.jpg
```
```
node make-photo.js your-photo.jpg
```

Either command writes `photo.js`, which stores the image as a base64 data URL. Note that a public repository exposes any photo embedded this way.

## Project structure

```
.
├── index.html        Page structure and control bar
├── style.css         Layout and interface styling
├── drone-show.js     Image analysis, drone placement, animation, fireworks, audio
├── photo.js          Optional embedded photo (empty by default)
├── make-photo.py     Script to generate photo.js (Python)
└── make-photo.js     Script to generate photo.js (Node.js)
```

## How it works

1. **Image analysis.** The photo is downscaled, the background is estimated with k-means clustering and removed by flood fill, and the face is located using a YCbCr skin-tone test. Brightness is normalized so that dark and bright photos produce a clear face.
2. **Drone placement.** Drones are placed along the subject outline, on a hex grid across the skin, and along brightness edges for hair and clothing. Dark facial features are left as gaps so that eyes, brows and mouth remain visible.
3. **Animation.** Each drone follows an eased path between a launch position, a point on a rotating Fibonacci sphere, and its portrait position.
4. **Effects.** Fireworks are drawn with additive blending behind the drones, and their sound is synthesized live with the Web Audio API.

## Browser support

Current versions of Chrome, Edge, Firefox and Safari on desktop and mobile. Audio requires a user interaction before it can start, which is a browser restriction.

## License

Released under the MIT License.

## Author

[aditya280505](https://github.com/aditya280505)
