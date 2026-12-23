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

    /**
     * Pushes a fresh session change to the page. The listener is
     * registered before the bridge is exposed, and [close] takes it off again
     * so a replaced WebView cannot leave a stale emitter attached to the shared
     * coordinator.
     */
    private val stateListener: (Session.Snapshot?) -> Unit = { snapshot ->
        emit.emit(
            "window.__royaAuthStateChanged && window.__royaAuthStateChanged(" +
                JSONObject.quote(auth.stateJson(snapshot)) +
                ")"
        )
    }

    init {
        auth.addStateListener(stateListener)
    }

    /** The signed-in state from memory; no disk or network. */
    @JavascriptInterface
    fun state(): String = auth.stateJson()

    /** The bounded, non-secret session trail for the diagnostics document. */
    @JavascriptInterface
    fun diagnostics(): String = auth.diagnosticsJson()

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
        auth.removeStateListener(stateListener)
        scope.cancel()
    }

    companion object {
        const val NAME = "RoyShellAuth"
    }
}
