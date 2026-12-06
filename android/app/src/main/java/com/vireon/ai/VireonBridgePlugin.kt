package com.vireon.ai

import com.getcapacitor.Plugin
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Installs the Vireon JS bridge into Capacitor's WebView.
 *
 * The web application already speaks the `window.VireonNative` contract from
 * `src/lib/native/index.ts`. Capacitor creates the WebView and serves the
 * bundle from `https://localhost`; this plugin attaches the same bridge object
 * during plugin loading, which happens before Capacitor navigates to the app
 * URL. The result is that the proven web code runs unchanged, while the native
 * container is now cross-platform.
 */
@CapacitorPlugin(name = "VireonBridge")
class VireonBridgePlugin : Plugin() {

    override fun load() {
        val capacitorBridge = bridge ?: return
        val host = (activity as? MainActivity) ?: return
        val webView = capacitorBridge.webView

        val jsBridge = VireonBridge(
            context = host.applicationContext,
            activity = host,
            webViewProvider = { capacitorBridge.webView },
            assetBase = "${capacitorBridge.scheme}://${capacitorBridge.host}"
        )

        jsBridge.onOpenMediaPicker = { type, multiple, requestId ->
            host.launchMediaPicker(type, multiple, requestId)
        }

        host.attachVireonBridge(jsBridge)
        webView.addJavascriptInterface(jsBridge, "VireonNative")
    }
}
