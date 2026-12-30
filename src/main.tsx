import { createRoot } from "react-dom/client";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import { diagnosticText } from "./lib/diagnosticText";
import "@fontsource/syne/400.css";
import "@fontsource/syne/600.css";
import "@fontsource/syne/700.css";
import "@fontsource/syne/800.css";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
// Bundled caption fonts (local, offline — no remote font requests)
import "@fontsource/cairo/500.css";
import "@fontsource/cairo/700.css";
import "@fontsource/cairo/800.css";
import "@fontsource/cairo/900.css";
import "@fontsource/tajawal/500.css";
import "@fontsource/tajawal/700.css";
import "@fontsource/tajawal/800.css";
import "@fontsource/tajawal/900.css";
import "@fontsource/changa/500.css";
import "@fontsource/changa/700.css";
import "@fontsource/changa/800.css";
import "@fontsource/amiri/400.css";
import "@fontsource/amiri/700.css";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "@fontsource/noto-kufi-arabic/400.css";
import "@fontsource/noto-kufi-arabic/700.css";
import "@fontsource/archivo-black/400.css";
import "@fontsource/outfit/500.css";
import "@fontsource/outfit/700.css";
import "@fontsource/outfit/800.css";
import "./index.css";
import { applyLangToDOM } from "./lib/i18n";
import { preloadSfx } from "./lib/soundFx";
import { initializePerformanceOptimizations, logPerformanceMetrics, enableGarbageCollectionHints } from "./lib/performanceOptimizations";

// Filter benign WebAssembly / TensorFlow Lite engine informational logs
if (typeof console !== "undefined") {
  const origLog = console.log;
  const origInfo = console.info;
  const origWarn = console.warn;
  const origError = console.error;

  const isBenignTFLiteLog = (...args: unknown[]) => {
    const text = args.map(diagnosticText).join(" ");
    return (
      text.includes("Created TensorFlow Lite XNNPACK delegate") ||
      text.includes("TensorFlow Lite XNNPACK delegate") ||
      text.includes("XNNPACK delegate for CPU")
    );
  };

  console.log = (...args: unknown[]) => {
    if (isBenignTFLiteLog(...args)) return;
    origLog.apply(console, args);
  };

  console.info = (...args: unknown[]) => {
    if (isBenignTFLiteLog(...args)) return;
    origInfo.apply(console, args);
  };

  console.warn = (...args: unknown[]) => {
    if (isBenignTFLiteLog(...args)) return;
    origWarn.apply(console, args);
  };

  console.error = (...args: unknown[]) => {
    if (isBenignTFLiteLog(...args)) return;
    origError.apply(console, args);
  };
}

try { applyLangToDOM(); } catch (e) { console.warn("Language init warning:", e); }

try {
  window.addEventListener("pointerdown", () => {
    try { preloadSfx(); } catch {}
  }, { once: true });
} catch {}

try {
  initializePerformanceOptimizations();
  enableGarbageCollectionHints();
} catch (e) {
  console.warn("Perf init warning:", e);
}

if (import.meta.env.DEV) {
  try {
    window.addEventListener("load", () => {
      setTimeout(() => { try { logPerformanceMetrics(); } catch {} }, 0);
    });
  } catch {}
}

if (typeof window !== "undefined") {
  window.addEventListener("error", (event) => {
    const msg = String(event?.message || "");
    if (
      msg.includes("insertBefore") ||
      msg.includes("removeChild") ||
      msg.includes("not a child of this node") ||
      msg.includes("ServiceWorker") ||
      msg.includes("sw.js") ||
      msg.includes("Unexpected token '<'") ||
      msg.includes("Unexpected token <")
    ) {
      console.warn("[Vireon] Safely handled non-fatal error:", msg);
      event.preventDefault();
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = String(event?.reason?.message || event?.reason || "");
    if (
      reason.includes("insertBefore") ||
      reason.includes("removeChild") ||
      reason.includes("Failed to fetch") ||
      reason.includes("NetworkError") ||
      reason.includes("ServiceWorker") ||
      reason.includes("sw.js") ||
      reason.includes("Failed to register") ||
      reason.includes("bad HTTP response code") ||
      reason.includes("404") ||
      reason.includes("Unexpected token '<'") ||
      reason.includes("Unexpected token <")
    ) {
      console.warn("[Vireon] Handled non-fatal promise rejection:", reason);
      event.preventDefault();
      if (typeof event.stopImmediatePropagation === "function") {
        event.stopImmediatePropagation();
      }
    }
  });
}

// Register PWA service worker in web browser environment only.
// The Android shell bundles its assets inside the APK and must never be
// shadowed by a stale service worker cache.
if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  const isIframe = typeof window !== "undefined" && window.self !== window.top;
  const isNative = typeof window !== "undefined" && Boolean((window as any).VireonNative);

  if (isNative) {
    // Native build: assets come from the APK, so purge any registered worker.
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        for (const registration of registrations) {
          registration.unregister().catch(() => {});
        }
      })
      .catch(() => {});
    if (typeof caches !== "undefined") {
      caches.keys().then((keys) => keys.forEach((key) => caches.delete(key).catch(() => {}))).catch(() => {});
    }
  } else if (import.meta.env.DEV || isIframe) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        registration.unregister().catch(() => {});
      }
    }).catch(() => {});
  } else {
    const registerSW = () => {
      try {
        navigator.serviceWorker
          .register("/sw.js", { scope: "/" })
          .then((reg) => {
            console.log("[Vireon PWA] Service worker active:", reg.scope);
            
            reg.addEventListener("updatefound", () => {
              const newWorker = reg.installing;
              if (newWorker) {
                newWorker.addEventListener("statechange", () => {
                  if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
                    console.log("[Vireon PWA] New update available");
                    window.dispatchEvent(new Event("vireon_pwa_update_available"));
                  }
                });
              }
            });

            setInterval(() => {
              try { reg.update(); } catch {}
            }, 60 * 1000);
          })
          .catch((err) => {
            console.warn("[Vireon PWA] Service worker registration notice:", err);
          });
      } catch (err) {
        console.warn("[Vireon PWA] Service worker skipped:", err);
      }
    };

    if (document.readyState === "complete") {
      registerSW();
    } else {
      window.addEventListener("load", registerSW, { once: true });
    }
  }
}

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
} else {
  console.error("Root element '#root' not found in DOM");
}
