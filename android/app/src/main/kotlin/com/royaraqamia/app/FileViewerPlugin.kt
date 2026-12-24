package com.royaraqamia.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import com.getcapacitor.Bridge
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.royaraqamia.app.viewer.FileViewerActivity
import com.royaraqamia.app.viewer.ViewerBridge
import com.royaraqamia.app.viewer.ViewerBridgePending
import com.royaraqamia.app.viewer.ViewerBridgeResult
import com.royaraqamia.app.viewer.ViewerRemote
import com.royaraqamia.app.viewer.ViewerRemoteError
import com.royaraqamia.app.viewer.ViewerRemoteResult
import com.royaraqamia.app.viewer.ViewerRemoteTarget

/**
 * The page's handle on the native device viewer (ADR-0297 Phase 6).
 *
 * The bridge is deliberately narrow: a web door resolves its file to a signed
 * http(s) URL, a generated data URL or a short text export, and asks this
 * plugin to open it. Bytes are materialized only as a transient app-private
 * cache session, handed to the unexported native viewer through a FileProvider
 * read grant, and removed when the viewer closes. Nothing is persisted, no app
 * cookie or session is attached to the download, and the plugin rejects any
 * origin other than our site or the bundled Capacitor localhost document.
 *
 * A URL opens the native loading screen immediately while its bytes download
 * in the background. Large local files from the composer (a `File`/Blob) are
 * streamed from the page in bounded chunks with `begin`/`append`/`finish`, so a
 * 25 MiB attachment never crosses the bridge as one giant data URL.
 */
@CapacitorPlugin(name = ViewerBridge.PLUGIN_NAME)
class FileViewerPlugin : Plugin() {
    @PluginMethod
    fun open(call: PluginCall) {
        withTrustedPage(call) { host, app, bridge ->
            val fileName = call.getString("fileName")
            val mimeType = call.getString("mimeType")
            val byteSize = (call.getDouble("byteSize") ?: 0.0).toLong().takeIf { it > 0L }
            val source = call.getObject("source")
            val sourceType = source?.getString("type")
            val sourceValue = source?.getString("value")

            if (sourceType == "url") {
                val parsed = ViewerRemote.parseDetailed(sourceValue.orEmpty())
                if (parsed !is ViewerRemote.ParseResult.Ok) {
                    val reason =
                        if (parsed is ViewerRemote.ParseResult.Invalid &&
                            parsed.reason == ViewerRemoteError.CREDENTIALS
                        ) {
                            "credentials"
                        } else {
                            "invalid_url"
                        }
                    call.reject(reason)
                    return@withTrustedPage
                }
                val pending =
                    ViewerBridge.beginPending(app.cacheDir, fileName, mimeType, byteSize)
                        ?: run {
                            call.reject("too_large")
                            return@withTrustedPage
                        }
                if (!launchPending(host, app, pending, call)) return@withTrustedPage
                call.resolve(JSObject().put("opened", true))
                // The viewer is already on screen; download into the same
                // session and flip the ready marker when the last byte lands.
                bridge.execute {
                    val result =
                        ViewerRemote.download(
                            target =
                                ViewerRemoteTarget(
                                    url = parsed.target.url,
                                    host = parsed.target.host,
                                    displayName = pending.displayName,
                                    mimeHint = pending.mimeType,
                                ),
                            directory = pending.sessionDir,
                            token = pending.token,
                            maxBytes = ViewerBridge.MAX_URL_BYTES,
                        )
                    when (result) {
                        is ViewerRemoteResult.Ok -> {
                            if (!ViewerBridge.completePending(pending.token, result.downloaded.file)) {
                                ViewerBridge.markPendingFailed(pending.token)
                            }
                        }
                        is ViewerRemoteResult.Failed -> {
                            ViewerBridge.markPendingFailed(pending.token)
                        }
                    }
                }
                return@withTrustedPage
            }

            // Small generated data URLs and text exports are already in hand.
            bridge.execute {
                val prepared =
                    ViewerBridge.prepare(
                        context = app,
                        fileName = fileName,
                        mimeType = mimeType,
                        sourceType = sourceType,
                        sourceValue = sourceValue,
                        byteSize = byteSize,
                    )
                when (prepared) {
                    is ViewerBridgeResult.Failed -> call.reject(prepared.reason)
                    is ViewerBridgeResult.Prepared -> {
                        host.runOnUiThread {
                            val uri =
                                try {
                                    FileProvider.getUriForFile(
                                        app,
                                        app.packageName + ".fileprovider",
                                        prepared.file,
                                    )
                                } catch (_: Exception) {
                                    ViewerBridge.cleanupSession(prepared.sessionDir)
                                    call.reject("unavailable")
                                    return@runOnUiThread
                                }
                            val intent =
                                Intent(app, FileViewerActivity::class.java)
                                    .setAction(Intent.ACTION_VIEW)
                                    .setDataAndType(uri, prepared.mimeType)
                                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            try {
                                host.startActivity(intent)
                                call.resolve(JSObject().put("opened", true))
                            } catch (_: Exception) {
                                ViewerBridge.cleanupSession(prepared.sessionDir)
                                call.reject("launch_failed")
                            }
                        }
                    }
                }
            }
        }
    }

    @PluginMethod
    fun begin(call: PluginCall) {
        withTrustedPage(call) { host, app, _ ->
            val fileName = call.getString("fileName")
            val mimeType = call.getString("mimeType")
            val byteSize = (call.getDouble("byteSize") ?: 0.0).toLong().takeIf { it > 0L }
            val pending =
                ViewerBridge.beginPending(app.cacheDir, fileName, mimeType, byteSize)
                    ?: run {
                        call.reject("too_large")
                        return@withTrustedPage
                    }
            if (launchPending(host, app, pending, call)) {
                call.resolve(JSObject().put("opened", true).put("token", pending.token))
            }
        }
    }

    @PluginMethod
    fun append(call: PluginCall) {
        val token = call.getString("token")
        val data = call.getString("data")
        withTrustedPage(call) { host, _, bridge ->
            bridge.execute {
                val ok = ViewerBridge.appendPending(token, data)
                host.runOnUiThread {
                    if (ok) call.resolve(JSObject().put("ok", true))
                    else {
                        ViewerBridge.markPendingFailed(token)
                        call.reject("write_failed")
                    }
                }
            }
        }
    }

    @PluginMethod
    fun finish(call: PluginCall) {
        val token = call.getString("token")
        val failed = call.getBoolean("failed") == true
        withTrustedPage(call) { host, _, bridge ->
            bridge.execute {
                if (failed) {
                    ViewerBridge.markPendingFailed(token)
                    host.runOnUiThread { call.resolve(JSObject().put("ok", false)) }
                } else if (ViewerBridge.markPendingReady(token)) {
                    host.runOnUiThread { call.resolve(JSObject().put("ok", true)) }
                } else {
                    host.runOnUiThread { call.reject("write_failed") }
                }
            }
        }
    }

    private fun withTrustedPage(
        call: PluginCall,
        action: (host: Activity, app: Context, bridge: Bridge) -> Unit,
    ) {
        val host = getActivity()
        val bridge = getBridge()
        if (host == null || bridge == null) {
            call.reject("forbidden")
            return
        }
        val app = host.applicationContext
        // Plugin methods run on Capacitor's plugin handler thread; WebView.getUrl
        // must be read on the main thread.
        host.runOnUiThread {
            val pageUrl = runCatching { bridge.webView?.url }.getOrNull()
            if (!ViewerBridge.isTrustedOrigin(pageUrl)) {
                call.reject("forbidden")
                return@runOnUiThread
            }
            action(host, app, bridge)
        }
    }

    private fun launchPending(
        host: Activity,
        app: Context,
        pending: ViewerBridgePending,
        call: PluginCall,
    ): Boolean {
        val uri =
            try {
                FileProvider.getUriForFile(
                    app,
                    app.packageName + ".fileprovider",
                    pending.file,
                )
            } catch (_: Exception) {
                ViewerBridge.cleanupSession(pending.sessionDir)
                call.reject("unavailable")
                return false
            }
        val intent =
            Intent(app, FileViewerActivity::class.java)
                .setAction(Intent.ACTION_VIEW)
                .setDataAndType(uri, pending.mimeType)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .putExtra(ViewerBridge.EXTRA_PENDING_TOKEN, pending.token)
        return try {
            host.startActivity(intent)
            true
        } catch (_: Exception) {
            ViewerBridge.cleanupSession(pending.sessionDir)
            call.reject("launch_failed")
            false
        }
    }
}
