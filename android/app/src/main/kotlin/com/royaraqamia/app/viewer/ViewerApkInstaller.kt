package com.royaraqamia.app.viewer

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File

/**
 * The viewer's only path to Android's package installer (ADR-0297 Phase 4).
 * Nothing here installs silently: a single verified APK is handed to the
 * system installer via a temporary FileProvider content grant, and a split
 * set is written into a PackageInstaller session whose confirmation is shown
 * by the system. "Install unknown apps" is never bypassed.
 */
object ViewerApkInstaller {
    const val APK_MIME = "application/vnd.android.package-archive"
    const val ACTION_INSTALL_RESULT = "com.royaraqamia.app.viewer.action.APK_INSTALL_RESULT"
    const val EXTRA_TOKEN = "com.royaraqamia.app.viewer.extra.INSTALL_TOKEN"

    data class StagedSplit(val name: String, val file: File)

    fun canRequestPackageInstalls(context: Context): Boolean =
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            true
        } else {
            try {
                context.packageManager.canRequestPackageInstalls()
            } catch (_: Exception) {
                false
            }
        }

    fun openUnknownSourcesSettings(activity: Activity): Boolean {
        val packageUri = Uri.parse("package:" + activity.packageName)
        val intent =
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
                .setData(packageUri)
        return try {
            activity.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            try {
                activity.startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(packageUri)
                )
                true
            } catch (_: Exception) {
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    fun launchSingle(activity: Activity, stagedFile: File): ApkInstallOutcome {
        if (!canRequestPackageInstalls(activity)) return ApkInstallOutcome.NEEDS_PERMISSION
        if (!stagedFile.isFile) return ApkInstallOutcome.FAILED
        val uri =
            try {
                FileProvider.getUriForFile(
                    activity,
                    activity.packageName + ".fileprovider",
                    stagedFile,
                )
            } catch (_: Exception) {
                return ApkInstallOutcome.FAILED
            }
        val view =
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, APK_MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .apply { clipData = ClipData.newRawUri("", uri) }
        return try {
            activity.startActivity(view)
            ApkInstallOutcome.STARTED
        } catch (_: ActivityNotFoundException) {
            launchLegacy(activity, uri)
        } catch (_: SecurityException) {
            ApkInstallOutcome.FAILED
        } catch (_: Exception) {
            ApkInstallOutcome.FAILED
        }
    }

    @Suppress("DEPRECATION")
    private fun launchLegacy(activity: Activity, uri: Uri): ApkInstallOutcome =
        try {
            val legacy =
                Intent(Intent.ACTION_INSTALL_PACKAGE)
                    .setData(uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            activity.startActivity(legacy)
            ApkInstallOutcome.STARTED
        } catch (_: ActivityNotFoundException) {
            ApkInstallOutcome.FAILED
        } catch (_: SecurityException) {
            ApkInstallOutcome.FAILED
        } catch (_: Exception) {
            ApkInstallOutcome.FAILED
        }

    fun launchSplitSet(
        activity: Activity,
        splits: List<StagedSplit>,
        sessionToken: String,
    ): ApkInstallOutcome {
        if (!canRequestPackageInstalls(activity)) return ApkInstallOutcome.NEEDS_PERMISSION
        if (splits.isEmpty() || splits.any { !it.file.isFile }) return ApkInstallOutcome.FAILED
        var total = 0L
        for (split in splits) {
            val length = split.file.length()
            if (length <= 0L || total > Long.MAX_VALUE - length) {
                return ApkInstallOutcome.FAILED
            }
            total += length
        }
        if (total > ViewerApk.MAX_SET_BYTES) return ApkInstallOutcome.FAILED
        var sessionId = -1
        val installer = activity.packageManager.packageInstaller
        return try {
            val params =
                PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setSize(total)
            params.setInstallReason(PackageManager.INSTALL_REASON_USER)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_LOCAL_FILE)
            }
            sessionId = installer.createSession(params)
            installer.openSession(sessionId).use { session ->
                for ((index, split) in splits.withIndex()) {
                    val length = split.file.length()
                    val out = session.openWrite(safeEntryName(split.name, index), 0, length)
                    try {
                        split.file.inputStream().use { input ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                val count = input.read(buffer)
                                if (count < 0) break
                                if (count > 0) out.write(buffer, 0, count)
                            }
                        }
                        session.fsync(out)
                    } finally {
                        out.close()
                    }
                }
                val pendingIntent =
                    PendingIntent.getBroadcast(
                        activity,
                        sessionId,
                        Intent(activity, ViewerInstallReceiver::class.java)
                            .setAction(ACTION_INSTALL_RESULT)
                            .putExtra(EXTRA_TOKEN, sessionToken),
                        PendingIntent.FLAG_UPDATE_CURRENT or
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                                PendingIntent.FLAG_MUTABLE
                            } else {
                                0
                            },
                    )
                session.commit(pendingIntent.intentSender)
            }
            ApkInstallOutcome.STARTED
        } catch (_: SecurityException) {
            abandon(installer, sessionId)
            ApkInstallOutcome.NEEDS_PERMISSION
        } catch (_: Exception) {
            abandon(installer, sessionId)
            ApkInstallOutcome.FAILED
        }
    }

    private fun abandon(installer: PackageInstaller, sessionId: Int) {
        if (sessionId < 0) return
        runCatching { installer.abandonSession(sessionId) }
    }

    /** File names inside a session never carry provider-controlled text. */
    private fun safeEntryName(name: String, index: Int): String {
        val cleaned = name.trim()
        if (
            cleaned.length in 1..80 &&
                cleaned.endsWith(".apk") &&
                !cleaned.startsWith(".") &&
                cleaned.all { it.isLetterOrDigit() && it.code < 128 || it in "._-" }
        ) {
            return cleaned
        }
        return if (index == 0) "base.apk" else "split-$index.apk"
    }
}
