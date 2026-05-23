# Cubism 4 Core Files

This directory must contain the Live2D Cubism 4 Core JavaScript files:

- `live2dcubismcore.min.js` — Cubism 4 Core WebAssembly runtime
- `live2d.min.js` — Live2D Cubism Core framework

## How to Obtain

These files are proprietary and distributed by Live2D Inc.

1. Download the **Cubism 4 SDK for Web** from the official Live2D website:
   https://www.live2d.com/en/download/cubism-sdk/

2. Extract the archive and locate:
   ```
   Core/live2dcubismcore.min.js
   ```

3. For `live2d.min.js`, either:
   - Use the one from the Cubism 4 SDK for Web's `Core/` directory
   - Or obtain it from the pixi-live2d-display npm package which bundles compatible versions

4. Copy both files into this directory (`public/js/`)

## License

These files are governed by the Live2D Proprietary Software License Agreement.
Do not redistribute. Each user must download their own copy.
https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html
