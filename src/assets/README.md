# Reference photograph (optional)

Save the photograph here as `reference.jpg` (or `.jpeg`, `.png`, `.webp`) and run `npm run build`.
It is inlined into the site, so every visitor opens straight into the film. Face and eye
markers are then detected automatically in the browser on first load.

Without a file here, the site asks for the photograph on first visit. Face and eyes are
detected automatically with MediaPipe (with an offline local fallback), the markers can be
fine-tuned by tapping, and the choice is remembered in that browser only — the photo is
never uploaded.

The fallback starting estimate lives in `DEFAULT_FOCUS` in `src/engine/PhotoAnalyzer.ts`.
