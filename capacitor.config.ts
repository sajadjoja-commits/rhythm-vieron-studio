import type { CapacitorConfig } from '@capacitor/cli';

/**
 * VIERON packaging configuration.
 *
 * The application is a web-first product: `dist/` is the single source of
 * truth for the UI. Capacitor only supplies the native container, so the same
 * bundle runs in the browser, on Android and (with the generated project) on
 * iOS without a second UI implementation.
 *
 * `androidScheme: 'https'` serves the bundle from `https://localhost`, which
 * keeps Web Workers, WASM, IndexedDB, service workers and the bundled ffmpeg
 * runtime on a secure origin. A `file://` origin would break all of them.
 */
const config: CapacitorConfig = {
  appId: 'com.vireon.ai',
  appName: 'VIERON',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
  android: {
    // Media (video/audio) is served from the app's own local origin only.
    allowMixedContent: false,
    webContentsDebuggingEnabled: true,
  },
  ios: {
    contentInset: 'always',
    limitsNavigationsToAppBoundDomains: false,
  },
};

export default config;
