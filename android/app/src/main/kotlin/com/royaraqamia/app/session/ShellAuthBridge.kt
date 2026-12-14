package com.royaraqamia.app.session

import android.webkit.JavascriptInterface
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * `window.RoyShellAuth`: the bundled WebView's handle on the native session
 * (#2509).
 *
 * A plain `addJavascriptInterface` object like the shell's sync and perf
 * bridges, because the Capacitor bridge is not what a launch can assume. Calls
 * are asynchronous: `call(id, method, payload)` answers on the page's thread
 * through `window.__royaAuthCallback(id, resultJson)` once the network or
 * Keystore work settles, so the WebView bridge thread never blocks.
 */
class ShellAuthBridge(
    private val auth: NativeAuth,
    private val openUrl: UrlOpener,
    private val emit: ScriptEmitter,
) {
    fun interface UrlOpener {
        fun open(url: String)
    }

    fun interface ScriptEmitter {
        fun emit(script: String)
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** The signed-in state from memory; no disk or network. */
    @JavascriptInterface
    fun state(): String = auth.stateJson()

    /** Runs one auth operation and hands its JSON answer back to the page. */
    @JavascriptInterface
    fun call(id: String, method: String, payload: String) {
        scope.launch {
            val outcome = auth.handle(method, payload) { url -> openUrl.open(url) }
            val result = auth.outcomeJson(outcome)
            emit.emit(
                "window.__royaAuthCallback && window.__royaAuthCallback(" +
                    JSONObject.quote(id) +
                    ", " +
                    JSONObject.quote(result) +
                    ")"
            )
        }
    }

    /** Stops any in-flight callback after the WebView goes away. */
    fun close() {
        scope.cancel()
    }

    companion object {
        const val NAME = "RoyShellAuth"
    }
}
