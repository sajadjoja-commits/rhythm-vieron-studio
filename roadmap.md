# Roadmap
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
- [ ] Run full SD-Turbo image generation on a WebGPU device — blocked because the verification browser exposes no WebGPU adapter; the 2.4 GB model was not downloaded.
