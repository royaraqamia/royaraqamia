package com.royaraqamia.app.viewer

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager

/** The opt-in universal Open-with alias declared disabled in the manifest. */
object ViewerAlias {
    const val COMPONENT = "com.royaraqamia.app.viewer.AnyFileViewerActivity"

    fun isEnabled(context: Context): Boolean =
        try {
            context.packageManager.getComponentEnabledSetting(
                ComponentName(context.packageName, COMPONENT)
            ) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        } catch (_: Exception) {
            false
        }

    fun setEnabled(context: Context, enabled: Boolean): Boolean =
        try {
            context.packageManager.setComponentEnabledSetting(
                ComponentName(context.packageName, COMPONENT),
                if (enabled) {
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                } else {
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED
                },
                PackageManager.DONT_KILL_APP,
            )
            true
        } catch (_: Exception) {
            false
        }
}
