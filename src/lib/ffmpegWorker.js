// Dedicated module worker entry for the bundled FFmpeg WASM core.
// The package's own worker URL is relative to its location and does not exist
// in the Vite pre-bundled dev graph. Bundling from this local entry lets Vite
// emit a real module worker chunk (dev and production) offline.
import "@ffmpeg/ffmpeg/worker";
