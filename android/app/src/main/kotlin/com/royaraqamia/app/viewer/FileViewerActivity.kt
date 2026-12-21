package com.royaraqamia.app.viewer

import android.app.PictureInPictureParams
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ComponentCallbacks2
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.lifecycle.lifecycleScope
import com.royaraqamia.app.R
import com.royaraqamia.app.fileviewer.DocumentSchemeColors
import com.royaraqamia.app.fileviewer.DocumentViewerContract
import com.royaraqamia.app.theme.RoyaraqamiaViewerTheme
import com.royaraqamia.app.theme.royColorScheme
import com.royaraqamia.app.theme.royLightColorScheme
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private sealed interface ViewerUiState {
    data object Loading : ViewerUiState

    data class Content(
        val files: List<ViewerFile>,
        val initialIndex: Int = 0,
        val apkPreparation: ApkPreparation? = null,
    ) : ViewerUiState

    data class Message(
        @param:StringRes val title: Int,
        @param:StringRes val detail: Int,
        val retry: Boolean = false,
    ) : ViewerUiState

    data object Settings : ViewerUiState
}

private data class ApkRestageResult(
    val outcome: ApkInstallOutcome?,
    val files: Map<String, File>,
)

/**
 * The device viewer's single exported entry point (ADR-0297, Phase 1). It owns
 * only validated content URIs, shows images, text and `.env` files, and hands
 * every other class to an explicit fallback. It never signs in and never uses
 * the app's Capacitor WebView.
 */
class FileViewerActivity : ComponentActivity() {
    private lateinit var store: ViewerStore

    private var settings by mutableStateOf(ViewerSettings())
    private var uiState by mutableStateOf<ViewerUiState>(ViewerUiState.Loading)
    private var notice by mutableStateOf<String?>(null)
    private var aliasEnabled by mutableStateOf(false)
    private var recentsCount by mutableStateOf(0)
    private var inPip by mutableStateOf(false)
    private var videoPlaying by mutableStateOf(false)
    private var videoAspect by mutableStateOf(16f / 9f)

    private var lastFiles: List<String> = emptyList()
    private var lastMimeHint: String = ""
    private var loadGeneration = 0
    private var pickerOpenedFromSettings = false
    private var apkSessionDir: File? = null
    private var apkStaged: Map<String, File> = emptyMap()
    private var installHandedOff = false

    private val openDocuments =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isNullOrEmpty()) {
                if (pickerOpenedFromSettings) {
                    uiState = ViewerUiState.Settings
                    refreshMeta()
                } else {
                    finish()
                }
            } else {
                loadFiles(uris.map { it.toString() }, "")
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        store = ViewerStore(File(noBackupFilesDir, "viewer"))
        settings = store.loadSettings()
        refreshMeta()

        setContent {
            val configuration = LocalConfiguration.current
            val systemLocale = configuration.locales[0]
            val language = ViewerLocale.resolve(settings.language, systemLocale)
            val localizedContext =
                remember(language) { ViewerLocale.localizedContext(this, language) }
            val darkTheme =
                when (settings.theme) {
                    ViewerThemeMode.SYSTEM -> isSystemInDarkTheme()
                    ViewerThemeMode.LIGHT -> false
                    ViewerThemeMode.DARK -> true
                }

            val view = LocalView.current
            SideEffect {
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = !darkTheme
                    isAppearanceLightNavigationBars = !darkTheme
                }
            }

            RoyaraqamiaViewerTheme(darkTheme = darkTheme) {
                CompositionLocalProvider(
                    LocalContext provides localizedContext,
                    LocalLayoutDirection provides ViewerLocale.direction(language),
                ) {
                    Surface(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(MaterialTheme.colorScheme.background),
                        color = MaterialTheme.colorScheme.background,
                    ) {
                        when (val state = uiState) {
                            ViewerUiState.Loading -> ViewerLoadingScreen()
                            is ViewerUiState.Message ->
                                ViewerMessageScreen(
                                    title = localizedContext.getString(state.title),
                                    detail = localizedContext.getString(state.detail),
                                    onBack = { finish() },
                                    onRetry = if (state.retry) ({ retryLast() }) else null,
                                )
                            ViewerUiState.Settings ->
                                ViewerSettingsScreen(
                                    settings = settings,
                                    onSettingsChange = ::updateSettings,
                                    aliasEnabled = aliasEnabled,
                                    onAliasChange = ::updateAlias,
                                    recentsCount = recentsCount,
                                    onClearRecents = ::clearRecents,
                                    onOpenFile = {
                                        pickerOpenedFromSettings = true
                                        openDocuments.launch(arrayOf("*/*"))
                                    },
                                    onBack = { finish() },
                                    notice = notice,
                                    onDismissNotice = { notice = null },
                                )
                            is ViewerUiState.Content ->
                                ViewerContentScreen(
                                    files = state.files,
                                    initialIndex = state.initialIndex,
                                    language = language,
                                    notice = notice,
                                    onDismissNotice = { notice = null },
                                    onClose = { finish() },
                                    onShare = ::share,
                                    onOpenOther = ::openOther,
                                    onRetry = ::retryLast,
                                    onOpenSettings = ::openSettings,
                                    onSensitiveChanged = ::setSensitive,
                                    onNotice = { notice = it },
                                    saveEnv = ::saveEnv,
                                    writeTextToNewUri = ::writeTextToNewUri,
                                    copyToNewUri = ::copyToNewUri,
                                    onReplaced = ::replaceFile,
                                    inPip = inPip,
                                    onVideoPlayingChanged = ::handleVideoPlaying,
                                    onVideoAspect = ::handleVideoAspect,
                                    resumeFor = ::resumeFor,
                                    saveResume = ::saveResume,
                                    onOpenDocument = ::openDocument,
                                    apkPreparation = state.apkPreparation,
                                    onInstallApk = ::installApk,
                                    onOpenInstallSettings = ::openInstallSettings,
                                )
                        }
                    }
                }
            }
        }

        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        if (::store.isInitialized) {
            settings = store.loadSettings()
            refreshMeta()
            val returnedFromInstall = installHandedOff
            installHandedOff = false
            if (returnedFromInstall) {
                // A single-APK install has no result callback; clean up when the
                // installer returns, and let ensureStaged restage on another try.
                apkSessionDir?.let(ViewerApk::cleanupSession)
            }
            store.takeInstallResult()?.let { status ->
                notice = localizedString(installStatusMessage(status))
            }
        }
    }

    override fun onDestroy() {
        cleanupApkStaging()
        super.onDestroy()
    }

    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW && !installHandedOff) {
            apkSessionDir?.let(ViewerApk::cleanupSession)
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (videoPlaying && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            enterPip()
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration,
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        inPip = isInPictureInPictureMode
    }

    private fun handleVideoPlaying(playing: Boolean) {
        videoPlaying = playing
        updatePipParams()
    }

    private fun handleVideoAspect(aspect: Float) {
        if (aspect.isFinite() && aspect > 0f) {
            videoAspect = aspect.coerceIn(0.42f, 2.39f)
            updatePipParams()
        }
    }

    private fun pipParams(): PictureInPictureParams {
        val ratio = Rational((videoAspect * 1000f).toInt().coerceAtLeast(1), 1000)
        val builder = PictureInPictureParams.Builder().setAspectRatio(ratio)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(videoPlaying && !inPip)
        }
        return builder.build()
    }

    private fun updatePipParams() {
        runCatching { setPictureInPictureParams(pipParams()) }
    }

    private fun enterPip() {
        if (!videoPlaying || inPip) return
        runCatching { enterPictureInPictureMode(pipParams()) }
    }

    private suspend fun resumeFor(uri: String): Long =
        withContext(Dispatchers.IO) { store.resumeFor(uri) }

    private fun saveResume(uri: String, positionMs: Long, durationMs: Long) {
        lifecycleScope.launch(Dispatchers.IO) {
            store.saveResume(uri, positionMs, durationMs)
        }
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) {
            setSensitive(false)
            uiState =
                ViewerUiState.Message(
                    R.string.viewer_unable_title,
                    R.string.viewer_invalid_request,
                )
            return
        }

        val streams = mutableListOf<String>()
        if (intent.action == Intent.ACTION_SEND) {
            singleStream(intent)?.let { streams += it.toString() }
        } else if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
            multipleStreams(intent).forEach { streams += it.toString() }
        }
        val clipUris = buildList {
            val clip = intent.clipData
            if (clip != null) {
                for (index in 0 until clip.itemCount) {
                    clip.getItemAt(index).uri?.let { add(it.toString()) }
                }
            }
        }
        val writeGranted = (intent.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0
        val entry =
            ViewerIntents.read(
                action = intent.action,
                data = intent.dataString,
                mimeType = intent.type,
                streams = streams,
                clipUris = clipUris,
                writeGranted = writeGranted,
            )

        when (entry) {
            ViewerEntry.OpenPicker -> {
                pickerOpenedFromSettings = false
                setSensitive(false)
                uiState = ViewerUiState.Settings
                refreshMeta()
                openDocuments.launch(arrayOf("*/*"))
            }
            ViewerEntry.Settings -> {
                setSensitive(false)
                uiState = ViewerUiState.Settings
                refreshMeta()
            }
            is ViewerEntry.Files -> loadFiles(entry.uris, entry.mimeHint)
            is ViewerEntry.Invalid -> {
                setSensitive(false)
                val detail =
                    if (entry.error == ViewerEntryError.TOO_MANY) {
                        R.string.viewer_too_many_files
                    } else {
                        R.string.viewer_invalid_request
                    }
                uiState = ViewerUiState.Message(R.string.viewer_unable_title, detail)
            }
        }
    }

    private fun loadFiles(uris: List<String>, mimeHint: String) {
        lastFiles = uris
        lastMimeHint = mimeHint
        cleanupApkStaging()
        val generation = ++loadGeneration
        uiState = ViewerUiState.Loading
        lifecycleScope.launch {
            val (loaded, prepared) =
                withContext(Dispatchers.IO) {
                    val files = uris.map { ViewerFiles.load(applicationContext, it, mimeHint) }
                    files.filter { it.loadError == null }.forEach { store.recordRecent(it) }
                    val apkFiles =
                        files.filter { it.kind == ViewerKind.APK && it.loadError == null }
                    val apks =
                        if (apkFiles.isEmpty()) {
                            null
                        } else {
                            ViewerApk.prepare(applicationContext, apkFiles, cacheDir)
                        }
                    files to apks
                }
            if (generation != loadGeneration) {
                prepared?.sessionDir?.let(ViewerApk::cleanupSession)
                return@launch
            }
            if (prepared != null) {
                apkSessionDir = prepared.sessionDir
                apkStaged = prepared.stagedFiles
            } else {
                apkSessionDir = null
                apkStaged = emptyMap()
            }
            setSensitive(loaded.any { it.kind == ViewerKind.ENV })
            recentsCount = withContext(Dispatchers.IO) { store.recents().size }
            uiState =
                ViewerUiState.Content(
                    files = loaded,
                    initialIndex = 0,
                    apkPreparation = prepared?.preparation,
                )
        }
    }

    private fun cleanupApkStaging(clearPaths: Boolean = true) {
        ViewerApk.cleanupSession(apkSessionDir)
        apkSessionDir = null
        if (clearPaths) apkStaged = emptyMap()
    }

    private fun openInstallSettings() {
        if (!ViewerApkInstaller.openUnknownSourcesSettings(this)) {
            notice = localizedString(R.string.viewer_apk_settings_failed)
        }
    }

    private suspend fun installApk(file: ViewerFile): ApkInstallOutcome {
        val state = uiState as? ViewerUiState.Content ?: return ApkInstallOutcome.FAILED
        val preparation = state.apkPreparation ?: return ApkInstallOutcome.FAILED
        val splitSet = preparation.splitSetFor(file.uri)
        val artifacts =
            if (splitSet != null) {
                splitSet.artifacts
            } else {
                val ready =
                    preparation.entryFor(file.uri) as? ApkEntry.Ready
                        ?: return ApkInstallOutcome.FAILED
                listOf(ready.artifact)
            }
        val session = apkSessionDir ?: return ApkInstallOutcome.FAILED
        if (!ViewerApkInstaller.canRequestPackageInstalls(this)) {
            return ApkInstallOutcome.NEEDS_PERMISSION
        }
        val restage =
            withContext(Dispatchers.IO) {
                val files = LinkedHashMap<String, File>()
                var failure: ApkInstallOutcome? = null
                for (artifact in artifacts) {
                    val target = apkStaged[artifact.uri]
                    if (target == null) {
                        failure = ApkInstallOutcome.FAILED
                        break
                    }
                    when (
                        ViewerApk.ensureStaged(
                            applicationContext,
                            artifact.uri,
                            target,
                            artifact.sha256,
                        )
                    ) {
                        ApkRestage.OK -> files[artifact.uri] = target
                        ApkRestage.CHANGED -> {
                            failure = ApkInstallOutcome.CHANGED
                            break
                        }
                        ApkRestage.FAILED -> {
                            failure = ApkInstallOutcome.FAILED
                            break
                        }
                    }
                }
                ApkRestageResult(failure, files)
            }
        restage.outcome?.let { return it }
        val outcome =
            if (splitSet != null) {
                val splits =
                    splitSet.artifacts.mapIndexed { index, artifact ->
                        ViewerApkInstaller.StagedSplit(
                            name =
                                if (artifact.splitName == null) {
                                    "base.apk"
                                } else {
                                    "split-$index.apk"
                                },
                            file = restage.files.getValue(artifact.uri),
                        )
                    }
                ViewerApkInstaller.launchSplitSet(this, splits, session.name)
            } else {
                ViewerApkInstaller.launchSingle(this, restage.files.getValue(file.uri))
            }
        if (outcome == ApkInstallOutcome.STARTED) installHandedOff = true
        return outcome
    }

    @StringRes
    private fun installStatusMessage(status: Int): Int =
        when (status) {
            PackageInstaller.STATUS_SUCCESS -> R.string.viewer_apk_install_success
            PackageInstaller.STATUS_FAILURE_ABORTED -> R.string.viewer_apk_install_cancelled
            else -> R.string.viewer_apk_install_failed
        }

    private fun retryLast() {
        if (lastFiles.isEmpty()) {
            uiState = ViewerUiState.Settings
            refreshMeta()
        } else {
            loadFiles(lastFiles, lastMimeHint)
        }
    }

    private fun refreshMeta() {
        aliasEnabled = ViewerAlias.isEnabled(this)
        recentsCount = store.recents().size
    }

    private fun updateSettings(updated: ViewerSettings) {
        settings = updated
        store.saveSettings(updated)
    }

    private fun updateAlias(enabled: Boolean) {
        val changed = ViewerAlias.setEnabled(this, enabled)
        aliasEnabled = ViewerAlias.isEnabled(this)
        notice =
            localizedString(
                if (changed) R.string.viewer_appear_all_note else R.string.viewer_setting_failed
            )
    }

    private fun clearRecents() {
        store.clearRecents()
        recentsCount = 0
        notice = localizedString(R.string.viewer_recents_cleared)
    }

    private fun openSettings() {
        startActivity(
            Intent(this, FileViewerActivity::class.java)
                .setAction(ViewerIntents.ACTION_SETTINGS)
        )
    }

    private fun openDocument(file: ViewerFile) {
        if (file.kind != ViewerKind.DOCUMENT && file.kind != ViewerKind.OFFICE) return
        val dark = currentDarkTheme()
        val scheme = if (dark) royColorScheme() else royLightColorScheme()
        val colors =
            DocumentSchemeColors(
                primary = scheme.primary.toArgb(),
                onPrimary = scheme.onPrimary.toArgb(),
                primaryContainer = scheme.primaryContainer.toArgb(),
                onPrimaryContainer = scheme.onPrimaryContainer.toArgb(),
                background = scheme.background.toArgb(),
                onBackground = scheme.onBackground.toArgb(),
                surface = scheme.surface.toArgb(),
                onSurface = scheme.onSurface.toArgb(),
                surfaceVariant = scheme.surfaceVariant.toArgb(),
                onSurfaceVariant = scheme.onSurfaceVariant.toArgb(),
                error = scheme.error.toArgb(),
                onError = scheme.onError.toArgb(),
                outline = scheme.outline.toArgb(),
            )
        val english =
            ViewerLocale.resolve(settings.language, resources.configuration.locales[0]) ==
                ResolvedViewerLanguage.ENGLISH
        val intent =
            DocumentViewerContract.intent(
                this,
                file.uri,
                file.displayName,
                file.mimeType,
                file.kind.name,
                dark,
                english,
                colors,
            ).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            notice = localizedString(R.string.viewer_document_failed)
        } catch (_: SecurityException) {
            notice = localizedString(R.string.viewer_document_failed)
        }
    }

    private fun currentDarkTheme(): Boolean =
        when (settings.theme) {
            ViewerThemeMode.SYSTEM ->
                (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                    Configuration.UI_MODE_NIGHT_YES
            ViewerThemeMode.LIGHT -> false
            ViewerThemeMode.DARK -> true
        }

    private fun setSensitive(sensitive: Boolean) {
        if (sensitive) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    private fun share(file: ViewerFile) {
        val uri = Uri.parse(file.uri)
        val mime = file.mimeType.ifBlank { "*/*" }
        val send =
            Intent(Intent.ACTION_SEND)
                .setType(mime)
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newUri(contentResolver, file.displayName, uri)
        try {
            startActivity(
                Intent.createChooser(send, localizedString(R.string.viewer_share_chooser))
            )
        } catch (_: ActivityNotFoundException) {
            notice = localizedString(R.string.viewer_no_app)
        } catch (_: SecurityException) {
            notice = localizedString(R.string.viewer_no_app)
        }
    }

    private fun openOther(file: ViewerFile) {
        val uri = Uri.parse(file.uri)
        val mime = file.mimeType.ifBlank { "*/*" }
        val view =
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val chooser = Intent.createChooser(view, localizedString(R.string.viewer_open_other))
        chooser.putExtra(
            Intent.EXTRA_EXCLUDE_COMPONENTS,
            arrayOf(
                ComponentName(this, FileViewerActivity::class.java),
                ComponentName(this, ViewerAlias.COMPONENT),
            ),
        )
        try {
            startActivity(chooser)
        } catch (_: ActivityNotFoundException) {
            notice = localizedString(R.string.viewer_no_app)
        }
    }

    private suspend fun saveEnv(file: ViewerFile, text: String): EnvSaveOutcome {
        val outcome =
            withContext(Dispatchers.IO) {
                ViewerFiles.saveEnv(applicationContext, file.uri, text)
            }
        if (outcome == EnvSaveOutcome.Saved) updateFileText(file.uri, text)
        return outcome
    }

    private suspend fun writeTextToNewUri(target: String, text: String): Boolean =
        withContext(Dispatchers.IO) {
            ViewerFiles.writeTextToUri(applicationContext, target, text)
        }

    private suspend fun copyToNewUri(file: ViewerFile, target: String): Boolean =
        withContext(Dispatchers.IO) {
            ViewerFiles.copyToUri(applicationContext, file.uri, target)
        }

    private fun updateFileText(uri: String, text: String) {
        val state = uiState as? ViewerUiState.Content ?: return
        val bytes = text.toByteArray(Charsets.UTF_8).size.toLong()
        uiState =
            state.copy(
                files =
                    state.files.map { file ->
                        if (file.uri == uri) {
                            file.copy(
                                text = text,
                                truncated = false,
                                sizeBytes = bytes,
                                mimeType = file.mimeType.ifBlank { "text/plain" },
                            )
                        } else {
                            file
                        }
                    }
            )
    }

    private fun replaceFile(oldUri: String, newUri: String, newName: String, text: String) {
        val state = uiState as? ViewerUiState.Content ?: return
        val bytes = text.toByteArray(Charsets.UTF_8).size.toLong()
        val replaced =
            state.files.map { file ->
                if (file.uri == oldUri) {
                    file.copy(
                        uri = newUri,
                        displayName = newName,
                        mimeType = "text/plain",
                        text = text,
                        truncated = false,
                        sizeBytes = bytes,
                        loadError = null,
                    )
                } else {
                    file
                }
            }
        uiState = state.copy(files = replaced)
        recentsCount = store.recents().size
    }

    @Suppress("DEPRECATION")
    private fun singleStream(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }

    @Suppress("DEPRECATION")
    private fun multipleStreams(intent: Intent): List<Uri> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        } else {
            intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
        }

    private fun resolvedViewerLanguage(): ResolvedViewerLanguage =
        ViewerLocale.resolve(settings.language, resources.configuration.locales[0])

    private fun localizedString(@StringRes id: Int): String =
        ViewerLocale.localizedContext(this, resolvedViewerLanguage()).getString(id)
}
