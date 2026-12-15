package com.royaraqamia.app.update

import android.content.Context
import android.provider.Settings
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.royaraqamia.app.BuildConfig
import com.royaraqamia.app.ShellBundleStore
import com.royaraqamia.app.ShellUpdate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/**
 * The bundle channel's background download (ADR-0282).
 *
 * The shell checks the manifest and stages a verified bundle silently; the user
 * is asked only after it is ready, never before the download starts. The old
 * `latest.json` decision remains for an APK, which still asks because the
 * platform installer needs a person. A bundle is app-private files, so every
 * network is enough and the worker can run with the app closed.
 */
class BundleUpdateWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val manifestUrl = ShellUpdate.manifestUrl(BuildConfig.SITE_URL) ?: return@withContext Result.success()
        val seed =
            try {
                Settings.Secure.getString(
                    applicationContext.contentResolver,
                    Settings.Secure.ANDROID_ID,
                ) ?: ""
            } catch (_: Exception) {
                ""
            }

        val status =
            try {
                ShellUpdate.check(manifestUrl, BuildConfig.VERSION_CODE, seed)
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (error: Exception) {
                Log.w(TAG, "manifest check failed for $manifestUrl: $error")
                return@withContext Result.retry()
            }

        val offer =
            ShellUpdateDecision.bundleFor(
                status = status,
                floor = 0,
                debug = BuildConfig.DEBUG,
                installedBundle =
                    ShellBundleStore.installedForOffer(applicationContext, BuildConfig.VERSION_CODE),
            ) ?: return@withContext Result.success()

        try {
            ShellBundleStore.stage(
                applicationContext,
                offer.bundle,
                BuildConfig.VERSION_CODE,
            ) { _, _ -> }
        } catch (stopped: CancellationException) {
            throw stopped
        } catch (error: Exception) {
            // A failed background download is quiet: the next scheduled run
            // retries, and the user is never interrupted before it succeeds.
            Log.w(TAG, "bundle download failed: $error")
            return@withContext Result.retry()
        }

        Log.i(TAG, "staged bundle for the next launch")
        BundleUpdateNotifier.publishReady(applicationContext)
        Result.success()
    }

    private companion object {
        const val TAG = "ShellBundleWorker"
    }
}

/**
 * The bundle worker's two schedules: a quick pass whenever the app opens, and a
 * periodic floor that covers a phone the app is not opened on. Both use
 * `CONNECTED` only — any network is allowed, because the payload is
 * app-private files and the user asked for background updates.
 */
object BundleUpdateScheduler {
    const val NOW_WORK = "royaraqamia-bundle-now"
    const val PERIODIC_WORK = "royaraqamia-bundle-periodic"
    const val WORK_TAG = "royaraqamia-bundle-update"
    const val PERIOD_MINUTES = 6L * 60
    const val BACKOFF_SECONDS = 30L

    private fun networkConstraints(): Constraints =
        Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    fun stageSoon(context: Context) {
        try {
            val request =
                OneTimeWorkRequest.Builder(BundleUpdateWorker::class.java)
                    .setConstraints(networkConstraints())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_SECONDS, TimeUnit.SECONDS)
                    .addTag(WORK_TAG)
                    .build()
            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(NOW_WORK, ExistingWorkPolicy.KEEP, request)
        } catch (error: RuntimeException) {
            Log.w(WORK_TAG, "could not arm the bundle check: $error")
        }
    }

    /** WorkManager's database init stays off the launch thread. */
    fun stageSoonOffThread(context: Context) {
        val application = context.applicationContext
        Thread({ stageSoon(application) }, "roy-bundle-now").start()
    }

    fun ensurePeriodic(context: Context) {
        try {
            val request =
                PeriodicWorkRequest.Builder(
                        BundleUpdateWorker::class.java,
                        PERIOD_MINUTES,
                        TimeUnit.MINUTES,
                    )
                    .setConstraints(networkConstraints())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_SECONDS, TimeUnit.SECONDS)
                    .addTag(WORK_TAG)
                    .build()
            WorkManager.getInstance(context.applicationContext)
                .enqueueUniquePeriodicWork(PERIODIC_WORK, ExistingPeriodicWorkPolicy.KEEP, request)
        } catch (error: RuntimeException) {
            Log.w(WORK_TAG, "could not arm the bundle floor: $error")
        }
    }
}
