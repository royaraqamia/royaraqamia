package com.royaraqamia.app.debug

import com.getcapacitor.BridgeActivity
import com.royaraqamia.app.FileViewerPlugin

/**
 * Debug-only harness for the ADR-0297 Phase 6 bridge. Registers the real
 * `FileViewerPlugin` on a Capacitor bridge pointed at the bundled localhost
 * server and opens `bridge-harness.html`, whose script calls the plugin exactly
 * as an in-app door does.
 */
class BridgeHarnessActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        registerPlugin(FileViewerPlugin::class.java)
        super.onCreate(savedInstanceState)
    }

    override fun load() {
        super.load()
        bridge?.webView?.loadUrl("https://localhost/bridge-harness.html")
    }
}
