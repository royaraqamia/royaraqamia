package com.royaraqamia.app

import android.util.Log
import com.royaraqamia.app.failure.FailureDelivery
import com.royaraqamia.app.failure.FailureReporter
import com.royaraqamia.app.update.BundleUpdateScheduler
import dev.patrickgold.florisboard.FlorisApplication

/**
 * The app's process entry point, and the only thing that has to happen before
 * an activity exists (#667).
 *
 * It is a `Application` subclass for one reason: a crash handler has to be
 * installed before the process can fail, including a process the launcher did
 * not start (a push wake, a WorkManager run). `ShellActivity` is too late for
 * either, and a content provider would be a hidden hook for a job the platform
 * already has a hook for.
 *
 * It extends the keyboard's `FlorisApplication` because one APK carries one
 * Application class and the IME process needs the engine's host (ADR-0221).
 * That superclass does one cheap thing here - it records itself - and waits for
 * `ensureEngineReady()`, which only the keyboard components call, so the
 * shell's cold start is unaware of the engine.
 *
 * **The launch budget owns the shape of this class.** Installing the handler is
 * a field assignment; everything else — reading the platform's exit history,
 * arming the delivery work — buys the first frame nothing, so it runs on a
 * thread of its own. The cold budget on the reference phone is 550 ms
 * (`docs/mobile/native-app.md`), and a binder read on the launch path is exactly
 * the kind of millisecond that table counts.
 */
class RoyApplication : FlorisApplication() {
    override fun onCreate() {
        super.onCreate()
        // Installed in every process, including the keyboard's: a crash in `:ime`
        // is still a crash a member should be able to report.
        FailureReporter.install(this)
        Thread(::armFailures, "roy-failures").start()
    }

    private fun armFailures() {
        // The outbox has one owner. `:ime` shares this Application and the same
        // app-private queue, so letting it arm the same timer would risk two
        // drains of one report (ADR-0221). The document host is its own
        // isolated process and needs no background workers or update gate.
        val process = processName()
        if (process.endsWith(":ime") || process.endsWith(":fileviewer")) return
        try {
            FailureReporter.recordExitHistory(this)
            FailureDelivery.ensurePeriodic(this)
            BundleUpdateScheduler.ensurePeriodic(this)
            // A report queued by the launch that just died is owed by this one.
            // The queue is read first, for the reason the outbox drain reads its
            // own: a process start with nothing to say should not enqueue work.
            if (FailureDelivery.queue(this).pending().isNotEmpty()) {
                FailureDelivery.deliverSoon(this)
            }
        } catch (_: Throwable) {
            Log.w(FailureReporter.TAG, "the failure queue did not arm")
        }
    }

    /**
     * This process's name. `Application.getProcessName()` is API 28; below it the
     * kernel's copy is the same answer, and this runs off the launch path.
     */
    private fun processName(): String =
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            getProcessName()
        } else {
            try {
                java.io.File("/proc/self/cmdline").readText().trim('\u0000')
            } catch (_: Throwable) {
                packageName
            }
        }
}
