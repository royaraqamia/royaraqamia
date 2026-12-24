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
import android.provider.Settings
import android.util.Rational
import android.view.DragEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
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
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.lifecycle.lifecycleScope
import com.royaraqamia.app.R
import com.royaraqamia.app.fileviewer.DocumentChoices
import com.royaraqamia.app.fileviewer.DocumentSchemeColors
import com.royaraqamia.app.fileviewer.DocumentViewerContract
import com.royaraqamia.app.theme.RoyaraqamiaViewerTheme
import com.royaraqamia.app.theme.royColorScheme
import com.royaraqamia.app.theme.royLightColorScheme
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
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

    data class Folder(
        val treeUri: String,
        val listing: ViewerFolderListing,
        val title: String,
    ) : ViewerUiState

    data object Settings : ViewerUiState
}

private data class ApkRestageResult(
    val outcome: ApkInstallOutcome?,
    val files: Map<String, File>,
)

private sealed interface RemoteOpenOutcome {
    data class Opened(val session: File, val file: ViewerFile) : RemoteOpenOutcome

    data object Saved : RemoteOpenOutcome

    data class Failed(val error: ViewerRemoteError) : RemoteOpenOutcome

    data class ShelfFailed(val error: ViewerShelfError) : RemoteOpenOutcome
}

/**
 * The device viewer's single exported entry point (ADR-0297, Phase 1). It owns
 * only validated content URIs, shows images, text and `.env` files, and hands
 * every other class to an explicit fallback. It never signs in and never uses
 * the app's Capacitor WebView.
 */
class FileViewerActivity : ComponentActivity() {
    private companion object {
        const val PENDING_BRIDGE_TIMEOUT_MS = 120_000L
    }

    private lateinit var store: ViewerStore
    private lateinit var shelf: ViewerOfflineShelf

    private var settings by mutableStateOf(ViewerSettings())
    private var uiState by mutableStateOf<ViewerUiState>(ViewerUiState.Loading)
    private var notice by mutableStateOf<String?>(null)
    private var aliasEnabled by mutableStateOf(false)
    private var recentsCount by mutableStateOf(0)
    private var inPip by mutableStateOf(false)
    private var videoPlaying by mutableStateOf(false)
    private var videoAspect by mutableStateOf(16f / 9f)
    private var downloads by mutableStateOf(
        ViewerDownloadShelfState(emptyList(), 0L, ViewerOfflineShelf.QUOTA_BYTES)
    )
    private var folderGrant by mutableStateOf<String?>(null)
    private var rememberedHtmlCount by mutableStateOf(0)
    private var cacheBytes by mutableStateOf(0L)
    private var remoteLinkOpen by mutableStateOf(false)

    private var lastFiles: List<String> = emptyList()
    private var lastMimeHint: String = ""
    private var loadGeneration = 0
    private var pickerOpenedFromSettings = false
    private var folderOpenedFromSettings = false
    private var folderTreeUri: Uri? = null
    private var folderStack: List<Pair<String, String>> = emptyList()
    private var folderGeneration = 0
    private var folderRetry: Pair<String, String>? = null
    private var returnToFolder: ViewerUiState.Folder? = null
    private var remoteGeneration = 0
    private var remoteSessionDir: File? = null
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
                returnToFolder = null
                loadFiles(uris.map { it.toString() }, "")
            }
        }

    private val openFolderTree =
        registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
            handleFolderPicked(uri)
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        store = ViewerStore(File(noBackupFilesDir, "viewer"))
        shelf = ViewerOfflineShelf(File(filesDir, "viewer-downloads"))
        settings = store.loadSettings()
        refreshMeta()
        attachDropTarget()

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
                    // `localizedContext` is a configuration ContextImpl rather than
                    // the Activity, so rememberLauncherForActivityResult's context
                    // walk cannot find the ComponentActivity owner on its own.
                    LocalActivityResultRegistryOwner provides this,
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
                                    onBack = ::messageBack,
                                    onRetry = if (state.retry) ({ retryLast() }) else null,
                                )
                            is ViewerUiState.Folder ->
                                ViewerFolderScreen(
                                    title = state.title,
                                    listing = state.listing,
                                    language = language,
                                    notice = notice,
                                    onDismissNotice = { notice = null },
                                    onOpenEntry = ::openFolderEntry,
                                    onBack = ::folderBack,
                                )
                            ViewerUiState.Settings ->
                                ViewerSettingsScreen(
                                    settings = settings,
                                    onSettingsChange = ::updateSettings,
                                    language = language,
                                    aliasEnabled = aliasEnabled,
                                    onAliasChange = ::updateAlias,
                                    recentsCount = recentsCount,
                                    onClearRecents = ::clearRecents,
                                    onOpenFile = {
                                        pickerOpenedFromSettings = true
                                        returnToFolder = null
                                        openDocuments.launch(arrayOf("*/*"))
                                    },
                                    onOpenFolder = {
                                        folderOpenedFromSettings = true
                                        openFolderPicker()
                                    },
                                    onOpenLink = { remoteLinkOpen = true },
                                    onOpenDefaultSettings = ::openDefaultSettings,
                                    downloads = downloads,
                                    onOpenDownload = ::openDownload,
                                    onDeleteDownload = ::deleteDownload,
                                    onClearDownloads = ::clearDownloads,
                                    rememberedHtmlCount = rememberedHtmlCount,
                                    onClearRememberedHtml = ::clearRememberedHtml,
                                    cacheBytes = cacheBytes,
                                    onClearCache = ::clearCache,
                                    folderGranted = folderGrant != null,
                                    onClearFolderAccess = ::clearFolderAccess,
                                    linkDialogOpen = remoteLinkOpen,
                                    onLinkDialogOpenChange = { remoteLinkOpen = it },
                                    onRemoteSubmit = ::submitRemoteLink,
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
                                    onClose = ::closeContent,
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
                                    onPrint = ::printFile,
                                    saveOffline = ::saveOffline,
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
        cleanupRemoteSession()
        ViewerBridge.cleanupAll(cacheDir)
        super.onDestroy()
    }

    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW && !installHandedOff) {
            // Remote bytes stay until the viewer closes, loads another file or
            // clears the cache: the preview screen and the isolated document
            // host still read them while the activity is backgrounded.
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

        val pendingToken = intent.getStringExtra(ViewerBridge.EXTRA_PENDING_TOKEN)
        if (pendingToken != null) {
            val pending = ViewerBridge.pendingInfo(pendingToken)
            if (pending == null) {
                setSensitive(false)
                uiState =
                    ViewerUiState.Message(
                        R.string.viewer_unable_title,
                        R.string.viewer_invalid_request,
                    )
            } else {
                loadPendingBridge(pendingToken, pending)
            }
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
                returnToFolder = null
                remoteLinkOpen = false
                setSensitive(false)
                uiState = ViewerUiState.Settings
                refreshMeta()
                openDocuments.launch(arrayOf("*/*"))
            }
            ViewerEntry.OpenFolder -> {
                folderOpenedFromSettings = false
                remoteLinkOpen = false
                setSensitive(false)
                openFolderPicker()
            }
            ViewerEntry.OpenLink -> {
                returnToFolder = null
                setSensitive(false)
                uiState = ViewerUiState.Settings
                refreshMeta()
                remoteLinkOpen = true
            }
            ViewerEntry.Settings -> {
                returnToFolder = null
                remoteLinkOpen = false
                setSensitive(false)
                uiState = ViewerUiState.Settings
                refreshMeta()
            }
            is ViewerEntry.Files -> {
                returnToFolder = null
                remoteLinkOpen = false
                folderRetry = null
                loadFiles(entry.uris, entry.mimeHint)
            }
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

    private fun loadPendingBridge(token: String, pending: ViewerBridgePending) {
        cleanupApkStaging()
        cleanupRemoteSession()
        remoteGeneration += 1
        val generation = ++loadGeneration
        setSensitive(false)
        uiState = ViewerUiState.Loading
        lifecycleScope.launch {
            val ready =
                withContext(Dispatchers.IO) {
                    val deadline = System.currentTimeMillis() + PENDING_BRIDGE_TIMEOUT_MS
                    while (System.currentTimeMillis() < deadline) {
                        if (ViewerBridge.pendingFailed(token)) return@withContext false
                        if (ViewerBridge.pendingReady(token)) return@withContext true
                        delay(50)
                    }
                    false
                }
            if (generation != loadGeneration) return@launch
            if (!ready) {
                uiState =
                    ViewerUiState.Message(
                        R.string.viewer_unable_title,
                        R.string.viewer_remote_failed,
                    )
                return@launch
            }
            val uri =
                runCatching {
                    FileProvider.getUriForFile(
                        applicationContext,
                        "$packageName.fileprovider",
                        pending.file,
                    ).toString()
                }.getOrNull()
            if (uri == null) {
                uiState =
                    ViewerUiState.Message(
                        R.string.viewer_unable_title,
                        R.string.viewer_remote_failed,
                    )
                return@launch
            }
            loadFiles(listOf(uri), pending.mimeType)
        }
    }

    private fun loadFiles(uris: List<String>, mimeHint: String) {
        lastFiles = uris
        lastMimeHint = mimeHint
        cleanupApkStaging()
        cleanupRemoteSession()
        remoteGeneration += 1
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
        val pendingFolder = folderRetry
        if (pendingFolder != null) {
            folderRetry = null
            loadFolder(pendingFolder.first, pendingFolder.second)
            return
        }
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
        downloads = shelf.state()
        folderGrant = store.folderGrant()
        rememberedHtmlCount = DocumentChoices.count(this)
        cacheBytes = ViewerCache.bytes(cacheDir)
    }

    private fun openFolderPicker() {
        try {
            openFolderTree.launch(null)
        } catch (_: Exception) {
            notice = localizedString(R.string.viewer_folder_failed)
            uiState = ViewerUiState.Settings
            refreshMeta()
        }
    }

    private fun handleFolderPicked(uri: Uri?) {
        if (uri == null) {
            if (folderOpenedFromSettings) {
                uiState = ViewerUiState.Settings
                refreshMeta()
            } else {
                finish()
            }
            return
        }
        ViewerFolders.takePersistableGrant(this, uri)
        val previous = store.saveFolderGrant(uri.toString())
        if (previous != null && previous != uri.toString()) {
            ViewerFolders.releaseGrant(this, previous)
        }
        folderTreeUri = uri
        val rootId = ViewerFolders.rootDocumentId(uri)
        if (rootId == null) {
            uiState =
                ViewerUiState.Message(R.string.viewer_folder_title, R.string.viewer_folder_error)
            return
        }
        val rootTitle = localizedString(R.string.viewer_folder_root)
        folderStack = listOf(rootId to rootTitle)
        loadFolder(rootId, rootTitle)
    }

    private fun loadFolder(parentDocumentId: String, title: String) {
        val tree = folderTreeUri ?: return
        val generation = ++folderGeneration
        folderRetry = null
        uiState = ViewerUiState.Loading
        lifecycleScope.launch {
            val result =
                withContext(Dispatchers.IO) {
                    ViewerFolders.list(applicationContext, tree, parentDocumentId)
                }
            if (generation != folderGeneration) return@launch
            when (result) {
                is ViewerFolderResult.Ok ->
                    uiState = ViewerUiState.Folder(tree.toString(), result.listing, title)
                is ViewerFolderResult.Failed -> {
                    val detail =
                        if (result.error == ViewerFolderError.PERMISSION) {
                            R.string.viewer_folder_permission
                        } else {
                            R.string.viewer_folder_error
                        }
                    folderRetry = parentDocumentId to title
                    uiState =
                        ViewerUiState.Message(R.string.viewer_folder_title, detail, retry = true)
                }
            }
        }
    }

    private fun openFolderEntry(entry: ViewerFolderEntry) {
        val tree = folderTreeUri ?: return
        if (entry.isDirectory) {
            folderStack = folderStack + (entry.documentId to entry.name)
            loadFolder(entry.documentId, entry.name)
            return
        }
        returnToFolder = uiState as? ViewerUiState.Folder
        val documentUri = ViewerFolders.documentUri(tree, entry.documentId).toString()
        loadFiles(listOf(documentUri), entry.mimeType)
    }

    private fun folderBack() {
        if (folderStack.size > 1) {
            folderStack = folderStack.dropLast(1)
            val parent = folderStack.last()
            loadFolder(parent.first, parent.second)
            return
        }
        folderTreeUri = null
        folderStack = emptyList()
        if (folderOpenedFromSettings) {
            uiState = ViewerUiState.Settings
            refreshMeta()
        } else {
            finish()
        }
    }

    private fun messageBack() {
        val pendingFolder = folderRetry
        if (pendingFolder != null) {
            folderRetry = null
            if (folderStack.isEmpty()) {
                uiState = ViewerUiState.Settings
                refreshMeta()
            } else {
                val current = folderStack.last()
                loadFolder(current.first, current.second)
            }
        } else {
            finish()
        }
    }

    private fun closeContent() {
        val folder = returnToFolder
        if (folder != null) {
            returnToFolder = null
            val tree = runCatching { Uri.parse(folder.treeUri) }.getOrNull()
            if (tree != null) {
                folderTreeUri = tree
                loadFolder(folder.listing.documentId, folder.title)
                return
            }
        }
        finish()
    }

    private fun submitRemoteLink(url: String, saveOffline: Boolean) {
        remoteLinkOpen = false
        when (val parsed = ViewerRemote.parseDetailed(url)) {
            is ViewerRemote.ParseResult.Invalid -> {
                uiState = ViewerUiState.Settings
                refreshMeta()
                notice = localizedString(viewerRemoteErrorLabel(parsed.reason))
            }
            is ViewerRemote.ParseResult.Ok -> startRemoteDownload(parsed.target, saveOffline)
        }
    }

    private fun startRemoteDownload(target: ViewerRemoteTarget, saveOffline: Boolean) {
        cleanupRemoteSession()
        remoteGeneration += 1
        val generation = remoteGeneration
        uiState = ViewerUiState.Loading
        lifecycleScope.launch {
            val outcome =
                withContext(Dispatchers.IO) {
                    ViewerRemoteCache.cleanupExpired(cacheDir)
                    val session = ViewerRemoteCache.createSession(cacheDir)
                    val result = ViewerRemote.download(target, session, session.name)
                    when (result) {
                        is ViewerRemoteResult.Failed -> {
                            ViewerRemoteCache.cleanupSession(session)
                            RemoteOpenOutcome.Failed(result.error)
                        }
                        is ViewerRemoteResult.Ok -> {
                            val downloaded = result.downloaded
                            if (saveOffline) {
                                val saved =
                                    shelf.saveFile(
                                        downloaded.file,
                                        downloaded.displayName,
                                        downloaded.mimeType,
                                        downloaded.host,
                                        downloaded.kind,
                                    )
                                ViewerRemoteCache.cleanupSession(session)
                                when (saved) {
                                    is ViewerShelfSave.Saved -> RemoteOpenOutcome.Saved
                                    is ViewerShelfSave.Failed ->
                                        RemoteOpenOutcome.ShelfFailed(saved.error)
                                }
                            } else {
                                val uri =
                                    try {
                                        FileProvider.getUriForFile(
                                            applicationContext,
                                            "$packageName.fileprovider",
                                            downloaded.file,
                                        )
                                    } catch (_: Exception) {
                                        ViewerRemoteCache.cleanupSession(session)
                                        return@withContext RemoteOpenOutcome.Failed(
                                            ViewerRemoteError.IO
                                        )
                                    }
                                val loaded =
                                    ViewerFiles.load(
                                        applicationContext,
                                        uri.toString(),
                                        downloaded.mimeType,
                                    )
                                if (loaded.loadError != null) {
                                    ViewerRemoteCache.cleanupSession(session)
                                    RemoteOpenOutcome.Failed(ViewerRemoteError.IO)
                                } else {
                                    val file =
                                        loaded.copy(
                                            displayName = downloaded.displayName,
                                            mimeType =
                                                downloaded.mimeType.ifBlank { loaded.mimeType },
                                            sizeBytes = downloaded.sizeBytes,
                                            sourceHost = downloaded.host,
                                        )
                                    if (file.kind != ViewerKind.APK) store.recordRecent(file)
                                    RemoteOpenOutcome.Opened(session, file)
                                }
                            }
                        }
                    }
                }
            if (generation != remoteGeneration) {
                (outcome as? RemoteOpenOutcome.Opened)?.session?.let(
                    ViewerRemoteCache::cleanupSession
                )
                return@launch
            }
            when (outcome) {
                is RemoteOpenOutcome.Opened -> {
                    remoteSessionDir = outcome.session
                    recentsCount = withContext(Dispatchers.IO) { store.recents().size }
                    showStandaloneFiles(listOf(outcome.file))
                }
                is RemoteOpenOutcome.Saved -> {
                    uiState = ViewerUiState.Settings
                    refreshMeta()
                    notice = localizedString(R.string.viewer_offline_saved)
                }
                is RemoteOpenOutcome.Failed -> {
                    uiState = ViewerUiState.Settings
                    refreshMeta()
                    notice = localizedString(viewerRemoteErrorLabel(outcome.error))
                }
                is RemoteOpenOutcome.ShelfFailed -> {
                    uiState = ViewerUiState.Settings
                    refreshMeta()
                    notice = localizedString(viewerShelfErrorLabel(outcome.error))
                }
            }
        }
    }

    private fun openDownload(entry: ViewerDownload) {
        cleanupRemoteSession()
        lifecycleScope.launch {
            val file =
                withContext(Dispatchers.IO) {
                    runCatching { shelf.open(applicationContext, entry) }.getOrNull()
                }
            if (file == null) {
                refreshMeta()
                notice = localizedString(R.string.viewer_download_missing)
                return@launch
            }
            if (file.loadError == null && file.kind != ViewerKind.APK) {
                withContext(Dispatchers.IO) { store.recordRecent(file) }
                recentsCount = store.recents().size
            }
            showStandaloneFiles(listOf(file))
        }
    }

    private suspend fun showStandaloneFiles(files: List<ViewerFile>) {
        cleanupApkStaging()
        val apkFiles = files.filter { it.kind == ViewerKind.APK && it.loadError == null }
        val prepared =
            if (apkFiles.isEmpty()) {
                null
            } else {
                withContext(Dispatchers.IO) {
                    ViewerApk.prepare(applicationContext, apkFiles, cacheDir)
                }
            }
        if (prepared != null) {
            apkSessionDir = prepared.sessionDir
            apkStaged = prepared.stagedFiles
        }
        returnToFolder = null
        setSensitive(files.any { it.kind == ViewerKind.ENV })
        uiState = ViewerUiState.Content(files, 0, prepared?.preparation)
    }

    private suspend fun saveOffline(file: ViewerFile): ViewerShelfError? {
        val host = file.sourceHost.orEmpty()
        val result =
            withContext(Dispatchers.IO) {
                try {
                    val input =
                        contentResolver.openInputStream(Uri.parse(file.uri))
                            ?: return@withContext ViewerShelfSave.Failed(ViewerShelfError.IO)
                    input.use {
                        shelf.saveStream(it, file.displayName, file.mimeType, host, file.kind)
                    }
                } catch (_: Exception) {
                    ViewerShelfSave.Failed(ViewerShelfError.IO)
                }
            }
        downloads = shelf.state()
        return (result as? ViewerShelfSave.Failed)?.error
    }

    private fun deleteDownload(entry: ViewerDownload) {
        val deleted = shelf.delete(entry.id)
        refreshMeta()
        notice =
            localizedString(
                if (deleted) R.string.viewer_download_deleted else R.string.viewer_download_missing
            )
    }

    private fun clearDownloads() {
        shelf.clear()
        refreshMeta()
        notice = localizedString(R.string.viewer_downloads_cleared)
    }

    private fun clearRememberedHtml() {
        DocumentChoices.clearAll(this)
        refreshMeta()
        notice = localizedString(R.string.viewer_html_choices_cleared)
    }

    private fun clearCache() {
        cleanupApkStaging()
        cleanupRemoteSession()
        ViewerCache.clear(cacheDir)
        refreshMeta()
        notice = localizedString(R.string.viewer_cache_cleared)
    }

    private fun clearFolderAccess() {
        val previous = store.clearFolderGrant()
        if (previous != null) ViewerFolders.releaseGrant(this, previous)
        folderGrant = null
        refreshMeta()
        notice = localizedString(R.string.viewer_folder_access_cleared)
    }

    private fun openDefaultSettings() {
        val packageUri = Uri.parse("package:$packageName")
        val candidates =
            buildList {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    add(Intent(Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, packageUri))
                }
                add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri))
            }
        for (intent in candidates) {
            try {
                startActivity(intent)
                return
            } catch (_: ActivityNotFoundException) {
                // Try the next settings screen.
            } catch (_: SecurityException) {
                // Try the next settings screen.
            } catch (_: Exception) {
                // Try the next settings screen.
            }
        }
        notice = localizedString(R.string.viewer_default_settings_failed)
    }

    private fun printFile(file: ViewerFile) {
        val started =
            when (file.kind) {
                ViewerKind.IMAGE -> ViewerPrint.printImage(this, file)
                ViewerKind.PDF -> ViewerPrint.printPdf(this, file)
                else -> false
            }
        if (!started) notice = localizedString(R.string.viewer_print_failed)
    }

    private fun cleanupRemoteSession() {
        ViewerRemoteCache.cleanupSession(remoteSessionDir)
        remoteSessionDir = null
    }

    private fun attachDropTarget() {
        window.decorView.setOnDragListener { _, event ->
            when (event.action) {
                DragEvent.ACTION_DRAG_STARTED -> {
                    val clip = event.clipData
                    clip != null &&
                        (0 until clip.itemCount).any { index ->
                            clip.getItemAt(index).uri?.scheme?.equals("content", true) == true
                        }
                }
                DragEvent.ACTION_DROP -> {
                    val clip = event.clipData ?: return@setOnDragListener false
                    val uris =
                        buildList {
                            for (index in 0 until clip.itemCount) {
                                clip.getItemAt(index).uri?.toString()?.let { add(it) }
                            }
                        }
                            .filter { ViewerIntents.isContentUri(it) }
                            .distinct()
                    if (uris.isEmpty()) return@setOnDragListener false
                    if (uris.size > ViewerFormat.MAX_FILES) {
                        notice = localizedString(R.string.viewer_too_many_files)
                    } else {
                        returnToFolder = null
                        loadFiles(uris, "")
                    }
                    true
                }
                DragEvent.ACTION_DRAG_ENTERED,
                DragEvent.ACTION_DRAG_LOCATION,
                DragEvent.ACTION_DRAG_EXITED,
                DragEvent.ACTION_DRAG_ENDED -> true
                else -> false
            }
        }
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
        if (file.kind != ViewerKind.DOCUMENT &&
            file.kind != ViewerKind.OFFICE &&
            file.kind != ViewerKind.PDF
        ) {
            return
        }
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
                        sourceHost = null,
                        sourceOffline = false,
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
