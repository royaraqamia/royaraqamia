/*
 * Copyright (C) 2021-2025 The FlorisBoard Contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package dev.patrickgold.florisboard

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.util.Log
import androidx.core.os.UserManagerCompat
import dev.patrickgold.florisboard.app.FlorisPreferenceModel
import dev.patrickgold.florisboard.app.FlorisPreferenceStore
import dev.patrickgold.florisboard.ime.clipboard.ClipboardManager
import dev.patrickgold.florisboard.ime.core.SubtypeJsonConfig
import dev.patrickgold.florisboard.ime.core.SubtypeManager
import dev.patrickgold.florisboard.ime.core.SubtypeSeed
import dev.patrickgold.florisboard.ime.dictionary.DictionaryManager
import dev.patrickgold.florisboard.ime.editor.EditorInstance
import dev.patrickgold.florisboard.ime.keyboard.KeyboardManager
import dev.patrickgold.florisboard.ime.media.emoji.FlorisEmojiCompat
import dev.patrickgold.florisboard.ime.nlp.NlpManager
import dev.patrickgold.florisboard.ime.text.gestures.GlideTypingManager
import dev.patrickgold.florisboard.ime.theme.ThemeManager
import dev.patrickgold.florisboard.lib.cache.CacheManager
import dev.patrickgold.florisboard.lib.devtools.Flog
import dev.patrickgold.florisboard.lib.devtools.LogTopic
import dev.patrickgold.florisboard.lib.devtools.flogError
import dev.patrickgold.florisboard.lib.ext.ExtensionManager
import dev.patrickgold.jetpref.datastore.runtime.initAndroid
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import org.florisboard.lib.kotlin.io.deleteContentsRecursively
import org.florisboard.lib.kotlin.tryOrNull
import java.lang.ref.WeakReference

/**
 * Global weak reference for the [FlorisApplication] class. This is needed as in certain scenarios an application
 * reference is needed, but the Android framework hasn't finished setting up
 */
private var FlorisApplicationReference = WeakReference<FlorisApplication?>(null)

/**
 * The engine's process host (ADR-0221).
 *
 * The shell's `RoyApplication` extends this class, so one Application serves
 * both processes and the engine's `Context.florisApplication()` resolves in
 * either. Nothing heavy runs in [onCreate]: the app process never needs the
 * keyboard, and the IME and its settings screen call [ensureEngineReady] before
 * they read a preference. That is what keeps the engine off the shell's
 * 550 ms cold-start budget.
 */
@Suppress("unused")
open class FlorisApplication : Application() {
    companion object {
        init {
            try {
                System.loadLibrary("fl_native")
            } catch (_: Throwable) {
                // The Rust library is vendored but not compiled in this fork, so
                // the failure is `UnsatisfiedLinkError`, not an `Exception`.
                // Catching only `Exception` here failed the class initialiser and
                // took every consumer of this Application with it.
            }
        }
    }

    private val mainHandler by lazy { Handler(mainLooper) }
    private val scope = CoroutineScope(Dispatchers.Default)
    private val engineReadyLock = Any()

    /** Written by the component that starts the engine and by the unlock receiver. */
    @Volatile
    private var engineReady = false
    private var unlockReceiverRegistered = false
    val preferenceStoreLoaded = MutableStateFlow(false)

    val cacheManager = lazy { CacheManager(this) }
    val clipboardManager = lazy { ClipboardManager(this) }
    val editorInstance = lazy { EditorInstance(this) }
    val extensionManager = lazy { ExtensionManager(this) }
    val glideTypingManager = lazy { GlideTypingManager(this) }
    val keyboardManager = lazy { KeyboardManager(this) }
    val nlpManager = lazy { NlpManager(this) }
    val subtypeManager = lazy { SubtypeManager(this) }
    val themeManager = lazy { ThemeManager(this) }
    private val prefs by FlorisPreferenceStore

    override fun onCreate() {
        super.onCreate()
        // The reference is the only thing every process needs: `appContext()` and
        // the manager accessors resolve through it. The engine itself is started
        // by the component that needs it, not by a launch that does not.
        FlorisApplicationReference = WeakReference(this)
    }

    /**
     * Runs the engine's one-time setup, exactly once.
     *
     * Idempotent and safe from any thread: the IME service and the settings
     * activity can both reach it, and the locked-user branch re-enters after
     * `ACTION_USER_UNLOCKED`. Returns only when the engine is usable; a failure
     * is logged rather than thrown, so a broken preference store cannot take the
     * keyboard process down before it has drawn a key.
     */
    fun ensureEngineReady() {
        if (engineReady) return
        synchronized(engineReadyLock) {
            if (engineReady) return
            engineReady = try {
                Flog.install(
                    context = this,
                    isFloggingEnabled = BuildConfig.DEBUG,
                    flogTopics = LogTopic.ALL,
                    flogLevels = Flog.LEVEL_ALL,
                    flogOutputs = Flog.OUTPUT_CONSOLE,
                )
                // The shell owns crash reporting (ADR-0066, #667): installing the
                // engine's own CrashUtility here would replace that handler.
                FlorisEmojiCompat.init(this)

                if (!UserManagerCompat.isUserUnlocked(this)) {
                    cacheDir?.deleteContentsRecursively()
                    extensionManager.value.init()
                    if (!unlockReceiverRegistered) {
                        registerReceiver(BootComplete(), IntentFilter(Intent.ACTION_USER_UNLOCKED))
                        unlockReceiverRegistered = true
                    }
                    false
                } else {
                    init()
                    true
                }
            } catch (e: Exception) {
                flogError { "the keyboard engine did not start: $e" }
                false
            }
        }
    }

    private fun init() {
        cacheDir?.deleteContentsRecursively()
        scope.launch {
            val result = FlorisPreferenceStore.initAndroid(
                context = this@FlorisApplication,
                datastoreName = FlorisPreferenceModel.NAME,
            )
            Log.i("PREFS", result.toString())
            seedSubtypesIfNeeded()
            preferenceStoreLoaded.value = true
        }
        extensionManager.value.init()
        clipboardManager.value.initializeForContext(this)
        DictionaryManager.init(this)
    }

    /**
     * Give a fresh install the two languages it promises, before the settings
     * screen or the IME can observe an empty subtype list. A member who already
     * chose their own list keeps it; a member who deliberately cleared it is not
     * re-seeded on the next cold start.
     */
    private suspend fun seedSubtypesIfNeeded() {
        if (prefs.localization.subtypesSeeded.get()) return
        val raw = prefs.localization.subtypes.get()
        if (raw.isBlank() || raw == "[]") {
            prefs.localization.subtypes.set(SubtypeJsonConfig.encodeToString(SubtypeSeed.defaults()))
        }
        prefs.localization.subtypesSeeded.set(true)
    }

    private inner class BootComplete : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent == null) return
            if (intent.action == Intent.ACTION_USER_UNLOCKED) {
                try {
                    unregisterReceiver(this)
                    unlockReceiverRegistered = false
                } catch (e: Exception) {
                    flogError { e.toString() }
                }
                engineReady = false
                mainHandler.post { ensureEngineReady() }
            }
        }
    }
}

private tailrec fun Context.florisApplication(): FlorisApplication {
    return when (this) {
        is FlorisApplication -> this
        is ContextWrapper -> when {
            this.baseContext != null -> this.baseContext.florisApplication()
            else -> FlorisApplicationReference.get()!!
        }
        else -> tryOrNull { this.applicationContext as FlorisApplication } ?: FlorisApplicationReference.get()!!
    }
}

fun Context.appContext() = lazyOf(this.florisApplication())

fun Context.cacheManager() = this.florisApplication().cacheManager

fun Context.clipboardManager() = this.florisApplication().clipboardManager

fun Context.editorInstance() = this.florisApplication().editorInstance

fun Context.extensionManager() = this.florisApplication().extensionManager

fun Context.glideTypingManager() = this.florisApplication().glideTypingManager

fun Context.keyboardManager() = this.florisApplication().keyboardManager

fun Context.nlpManager() = this.florisApplication().nlpManager

fun Context.subtypeManager() = this.florisApplication().subtypeManager

fun Context.themeManager() = this.florisApplication().themeManager
