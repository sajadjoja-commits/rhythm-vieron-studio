# Roadmap
## Current startup and local AI request
- [ ] Reproduce and fix startup/editor black screens
- [ ] Improve smart-template analysis with real local model inference
- [ ] Expose motion graphics separately from templates
- [ ] Validate local AI tools and template/editor flows
- [x] Bundle MediaPipe + model locally
- [x] Audio/video sync via timestamped software encoder
- [x] Downscaled processing for speed
- [x] Progress bar no longer stalls
- [x] Fix pipeline errors, bundle ffmpeg wasm
- UI layout: skipped (user handles UI)

## Motion graphics completion
- [x] Shared animated rendering in preview and exported video
- [x] Script/video director and editable local motion library
- [x] Smart template integration
- [x] Tests and real-video preview/export verification

## Application completion
- [x] Verify Lovable Cloud connection while retaining device-only project saving
- [x] Replace cloud image generation with on-device WebGPU inference and explicit download consent
- [x] Resolve legacy cloud asset references
- [x] Run focused tests and real-video motion preview/export verification
- [x] Fix real-time fallback export audio/video duration drift
- [x] Patch Capacitor Android and the CLI cross-spawn advisory
- [x] Update vulnerable routing, validation, and local inference dependencies and verify compatibility — production dependency scan is clean; all 254 tests pass.
- [x] Retry real local image generation with the available software WebGPU adapter — model loaded, inference exposed missing shader-f16 support; added caller/worker preflight checks and verified zero downloads or cloud calls on unsupported devices.
- [ ] Verify a complete generated image on a compatible hardware WebGPU device — the verification adapter lacks shader-f16, required by SD-Turbo's half-precision weights.

## Audio library
- [ ] Add original bundled music loops and editing sound effects with source/license metadata
- [ ] Add search, categories, preview controls, and timeline insertion to the existing music/effects tabs
- [ ] Verify audio decoding, timeline insertion, and mobile layout

## Performance and export hardening
- [ ] Isolate and harden fallback export lifecycle, cancellation, and audio startup
- [ ] Remove unnecessary audio-library requests and bounded metadata loading
- [ ] Check dependency security and run regression tests and real export verification

## Final verification and requested Cloud saving
- [ ] Verify music/effects insertion and real video export after the fallback refactor
- [ ] Run complete regression tests and current security checks
- [x] Confirm Cloud saving scope: project metadata/edits in Lovable Cloud, original media remains on device
- [ ] Implement and verify owner-scoped metadata saving, offline retries, and original-file restoration

## Requested editor library update
- [x] Replace illustrative filter, VFX and transition references with photographic campaign imagery
- [x] Keep add-media after the final clip and the playhead fixed as the track moves underneath
- [x] Expand text styles and animation presets and ship the font files shown in the library
- [x] Verify card images, timeline movement and text/font selection in the running editor — mobile 360×800 and desktop 1280×1800: photographic cards load, tracks move beneath the fixed cursor, add-media remains after the final clip, Arabic Studio inserts a caption, Studio Rise applies, and Cairo loads successfully.
