package com.royaraqamia.app

import android.content.Intent
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.royaraqamia.app.viewer.FileViewerActivity
import com.royaraqamia.app.viewer.ViewerBridge
import com.royaraqamia.app.viewer.ViewerBridgeResult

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
 */
@CapacitorPlugin(name = ViewerBridge.PLUGIN_NAME)
class FileViewerPlugin : Plugin() {
    @PluginMethod
    fun open(call: PluginCall) {
        val host = getActivity()
        val bridge = getBridge()
        if (host == null || bridge == null) {
            call.reject("forbidden")
            return
        }
        val fileName = call.getString("fileName")
        val mimeType = call.getString("mimeType")
        val byteSize = (call.getDouble("byteSize") ?: 0.0).toLong().takeIf { it > 0L }
        val source = call.getObject("source")
        val sourceType = source?.getString("type")
        val sourceValue = source?.getString("value")
        val app = host.applicationContext
        // Plugin methods run on Capacitor's plugin handler thread; WebView.getUrl
        // must be read on the main thread.
        host.runOnUiThread {
            val pageUrl = runCatching { bridge.webView?.url }.getOrNull()
            if (!ViewerBridge.isTrustedOrigin(pageUrl)) {
                call.reject("forbidden")
                return@runOnUiThread
            }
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
                                return@execute
                            }
                        val intent =
                            Intent(app, FileViewerActivity::class.java)
                                .setAction(Intent.ACTION_VIEW)
                                .setDataAndType(uri, prepared.mimeType)
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        host.runOnUiThread {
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
}
