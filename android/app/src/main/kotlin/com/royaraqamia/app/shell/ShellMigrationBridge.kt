package com.royaraqamia.app.shell

import android.content.Context
import android.webkit.JavascriptInterface

/**
 * `window.RoyShellMigration`: the origin migration's hand-off to the shell
 * (#2514, ADR-0283).
 *
 * Both own origins of the WebView use it: the old page records the uploaded
 * migration ids (`handoff`) and later the ids it deleted (`cleaned`), while the
 * bundle reads the waiting ids (`pending`), records its restore result
 * (`restoreResult`) and reports the final state for diagnostics (`status`). The
 * bridge carries ids and counts only, never a record.
 */
class ShellMigrationBridge(private val context: Context) {
    @JavascriptInterface
    fun pending(): String = DeviceMigration.pendingJson(context)

    @JavascriptInterface
    fun status(): String = DeviceMigration.statusJson(context)

    @JavascriptInterface
    fun handoff(json: String) {
        DeviceMigration.handoff(context, json)
    }

    @JavascriptInterface
    fun restoreResult(json: String) {
        DeviceMigration.restoreResult(context, json)
    }

    @JavascriptInterface
    fun cleaned(json: String) {
        DeviceMigration.cleaned(context, json)
    }

    @JavascriptInterface
    fun noData() {
        DeviceMigration.noData(context)
    }

    companion object {
        const val NAME = "RoyShellMigration"
    }
}
