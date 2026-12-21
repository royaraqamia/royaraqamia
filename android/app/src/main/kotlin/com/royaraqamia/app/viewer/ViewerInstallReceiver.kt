package com.royaraqamia.app.viewer

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import java.io.File

/**
 * Receives PackageInstaller session results for a split-set install, launches
 * the system's confirmation activity when Android asks for user action, and
 * removes the staged copy when the flow ends in success, cancel or failure.
 * No package name, file name or URI is logged or stored.
 */
class ViewerInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ViewerApkInstaller.ACTION_INSTALL_RESULT) return
        val appContext = context.applicationContext
        val status =
            intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val token = intent.getStringExtra(ViewerApkInstaller.EXTRA_TOKEN)

        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirm = confirmIntent(intent)
            if (confirm != null) {
                val launched =
                    try {
                        appContext.startActivity(
                            Intent(confirm).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        )
                        true
                    } catch (_: Exception) {
                        false
                    }
                if (launched) return
            }
            ViewerApk.cleanupSessionByToken(appContext.cacheDir, token)
            recordResult(appContext, PackageInstaller.STATUS_FAILURE)
            return
        }

        ViewerApk.cleanupSessionByToken(appContext.cacheDir, token)
        recordResult(appContext, status)
    }

    private fun confirmIntent(intent: Intent): Intent? =
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_INTENT)
            }
        } catch (_: Exception) {
            null
        }

    private fun recordResult(context: Context, status: Int) {
        runCatching {
            ViewerStore(File(context.noBackupFilesDir, "viewer")).recordInstallResult(status)
        }
    }
}
