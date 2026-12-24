package com.royaraqamia.app.viewer

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import coil3.compose.AsyncImage
import com.royaraqamia.app.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun vstr(@StringRes id: Int, vararg args: Any): String {
    val context = LocalContext.current
    return if (args.isEmpty()) context.getString(id) else context.getString(id, *args)
}

@Composable
private fun vplural(@PluralsRes id: Int, quantity: Int, vararg args: Any): String {
    val context = LocalContext.current
    return context.resources.getQuantityString(id, quantity, *args)
}

@Composable
internal fun NoticeBanner(text: String, onDismiss: () -> Unit) {
    LaunchedEffect(text) {
        delay(3_200)
        onDismiss()
    }
    Surface(
        color = MaterialTheme.colorScheme.primaryContainer,
        contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodySmall,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
        )
    }
}

@Composable
internal fun ViewerTopBar(
    title: String,
    onBack: () -> Unit,
    subtitle: String? = null,
    showMenu: Boolean = false,
    menuExpanded: Boolean = false,
    onMenuExpandedChange: (Boolean) -> Unit = {},
    onInfo: () -> Unit = {},
    onSettings: () -> Unit = {},
    actions: List<ViewerActionItem> = emptyList(),
) {
    Surface(color = MaterialTheme.colorScheme.background, tonalElevation = 1.dp) {
        Row(
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = vstr(R.string.viewer_back),
                )
            }
            Column(modifier = Modifier.weight(1f).padding(horizontal = 4.dp)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (subtitle != null) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (showMenu) {
                Box {
                    IconButton(onClick = { onMenuExpandedChange(true) }) {
                        Icon(
                            imageVector = Icons.Filled.MoreVert,
                            contentDescription = vstr(R.string.viewer_more),
                        )
                    }
                    DropdownMenu(
                        expanded = menuExpanded,
                        onDismissRequest = { onMenuExpandedChange(false) },
                    ) {
                        actions.forEach { item ->
                            DropdownMenuItem(
                                text = { Text(item.label) },
                                enabled = item.enabled,
                                onClick = {
                                    onMenuExpandedChange(false)
                                    item.onClick()
                                },
                            )
                        }
                        if (actions.isNotEmpty()) HorizontalDivider()
                        DropdownMenuItem(
                            text = { Text(vstr(R.string.viewer_info)) },
                            onClick = {
                                onMenuExpandedChange(false)
                                onInfo()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(vstr(R.string.viewer_settings)) },
                            onClick = {
                                onMenuExpandedChange(false)
                                onSettings()
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun ViewerLoadingScreen() {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            CircularProgressIndicator()
            Text(vstr(R.string.viewer_loading), style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
fun ViewerMessageScreen(
    title: String,
    detail: String,
    onBack: () -> Unit,
    onRetry: (() -> Unit)? = null,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        ViewerTopBar(title = "", onBack = onBack)
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.headlineSmall,
                color = MaterialTheme.colorScheme.onBackground,
            )
            Spacer(Modifier.height(8.dp))
            Text(
                text = detail,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (onRetry != null) {
                Spacer(Modifier.height(20.dp))
                Button(onClick = onRetry) { Text(vstr(R.string.viewer_retry)) }
            }
        }
    }
}

@Composable
fun ViewerSettingsScreen(
    settings: ViewerSettings,
    onSettingsChange: (ViewerSettings) -> Unit,
    language: ResolvedViewerLanguage,
    aliasEnabled: Boolean,
    onAliasChange: (Boolean) -> Unit,
    recentsCount: Int,
    onClearRecents: () -> Unit,
    onOpenFile: () -> Unit,
    onOpenFolder: () -> Unit,
    onOpenLink: () -> Unit,
    onOpenDefaultSettings: () -> Unit,
    downloads: ViewerDownloadShelfState,
    onOpenDownload: (ViewerDownload) -> Unit,
    onDeleteDownload: (ViewerDownload) -> Unit,
    onClearDownloads: () -> Unit,
    rememberedHtmlCount: Int,
    onClearRememberedHtml: () -> Unit,
    cacheBytes: Long,
    onClearCache: () -> Unit,
    folderGranted: Boolean,
    onClearFolderAccess: () -> Unit,
    linkDialogOpen: Boolean,
    onLinkDialogOpenChange: (Boolean) -> Unit,
    onRemoteSubmit: (String, Boolean) -> Unit,
    onBack: () -> Unit,
    notice: String?,
    onDismissNotice: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        ViewerTopBar(title = vstr(R.string.viewer_settings), onBack = onBack)
        Box(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 720.dp)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Button(onClick = onOpenFile, modifier = Modifier.fillMaxWidth()) {
                    Text(vstr(R.string.viewer_open_file))
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedButton(onClick = onOpenFolder, modifier = Modifier.weight(1f)) {
                        Text(vstr(R.string.viewer_open_folder))
                    }
                    OutlinedButton(onClick = onOpenLink, modifier = Modifier.weight(1f)) {
                        Text(vstr(R.string.viewer_open_link))
                    }
                }
                Text(
                    text = vstr(R.string.viewer_open_file_hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(
                    onClick = onOpenDefaultSettings,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(vstr(R.string.viewer_open_default))
                }
                Text(
                    text = vstr(R.string.viewer_open_default_summary),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                HorizontalDivider()
                Text(vstr(R.string.viewer_language), style = MaterialTheme.typography.titleSmall)
                ViewerChoice(
                    label = vstr(R.string.viewer_language_system),
                    selected = settings.language == ViewerLanguage.SYSTEM,
                    onClick = { onSettingsChange(settings.copy(language = ViewerLanguage.SYSTEM)) },
                )
                ViewerChoice(
                    label = vstr(R.string.viewer_language_arabic),
                    selected = settings.language == ViewerLanguage.ARABIC,
                    onClick = { onSettingsChange(settings.copy(language = ViewerLanguage.ARABIC)) },
                )
                ViewerChoice(
                    label = vstr(R.string.viewer_language_english),
                    selected = settings.language == ViewerLanguage.ENGLISH,
                    onClick = { onSettingsChange(settings.copy(language = ViewerLanguage.ENGLISH)) },
                )

                HorizontalDivider()
                Text(vstr(R.string.viewer_theme), style = MaterialTheme.typography.titleSmall)
                ViewerChoice(
                    label = vstr(R.string.viewer_theme_system),
                    selected = settings.theme == ViewerThemeMode.SYSTEM,
                    onClick = { onSettingsChange(settings.copy(theme = ViewerThemeMode.SYSTEM)) },
                )
                ViewerChoice(
                    label = vstr(R.string.viewer_theme_light),
                    selected = settings.theme == ViewerThemeMode.LIGHT,
                    onClick = { onSettingsChange(settings.copy(theme = ViewerThemeMode.LIGHT)) },
                )
                ViewerChoice(
                    label = vstr(R.string.viewer_theme_dark),
                    selected = settings.theme == ViewerThemeMode.DARK,
                    onClick = { onSettingsChange(settings.copy(theme = ViewerThemeMode.DARK)) },
                )

                HorizontalDivider()
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            text = vstr(R.string.viewer_appear_all),
                            style = MaterialTheme.typography.titleSmall,
                        )
                        Text(
                            text = vstr(R.string.viewer_appear_all_summary),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Spacer(Modifier.width(12.dp))
                    Switch(checked = aliasEnabled, onCheckedChange = onAliasChange)
                }
                Text(
                    text = vstr(R.string.viewer_appear_all_note),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                HorizontalDivider()
                Text(vstr(R.string.viewer_folder_title), style = MaterialTheme.typography.titleSmall)
                Text(
                    text = vstr(
                        if (folderGranted) {
                            R.string.viewer_folder_access_saved
                        } else {
                            R.string.viewer_folder_access_none
                        }
                    ),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(
                    onClick = onClearFolderAccess,
                    enabled = folderGranted,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(vstr(R.string.viewer_clear_folder_access))
                }

                HorizontalDivider()
                Text(
                    text = vstr(R.string.viewer_html_choices),
                    style = MaterialTheme.typography.titleSmall,
                )
                Text(
                    text = vstr(R.string.viewer_html_choices_count, rememberedHtmlCount.toString()),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(
                    onClick = onClearRememberedHtml,
                    enabled = rememberedHtmlCount > 0,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(vstr(R.string.viewer_clear_html_choices))
                }

                HorizontalDivider()
                Text(vstr(R.string.viewer_downloads), style = MaterialTheme.typography.titleSmall)
                Text(
                    text = vstr(
                        R.string.viewer_downloads_summary,
                        downloads.entries.size.toString(),
                        formattedSize(downloads.totalBytes, language).orEmpty(),
                        formattedSize(downloads.quotaBytes, language).orEmpty(),
                    ),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (downloads.entries.isEmpty()) {
                    Text(
                        text = vstr(R.string.viewer_downloads_empty),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    downloads.entries.forEach { entry ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(
                                    text = entry.displayName,
                                    style = MaterialTheme.typography.bodyMedium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = listOfNotNull(
                                        entry.host.takeIf { it.isNotBlank() },
                                        formattedSize(entry.sizeBytes, language),
                                    ).joinToString(" · "),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            TextButton(onClick = { onOpenDownload(entry) }) {
                                Text(vstr(R.string.viewer_download_open))
                            }
                            TextButton(onClick = { onDeleteDownload(entry) }) {
                                Text(vstr(R.string.viewer_download_delete))
                            }
                        }
                    }
                }
                OutlinedButton(
                    onClick = onClearDownloads,
                    enabled = downloads.entries.isNotEmpty(),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(vstr(R.string.viewer_clear_downloads))
                }

                HorizontalDivider()
                Text(vstr(R.string.viewer_cache), style = MaterialTheme.typography.titleSmall)
                Text(
                    text = vstr(
                        R.string.viewer_cache_summary,
                        formattedSize(cacheBytes, language).orEmpty(),
                    ),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(
                    onClick = onClearCache,
                    enabled = cacheBytes > 0L,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(vstr(R.string.viewer_clear_cache))
                }

                HorizontalDivider()
                Text(
                    text = vplural(R.plurals.viewer_recents_count, recentsCount, recentsCount.toString()),
                    style = MaterialTheme.typography.titleSmall,
                )
                Text(
                    text = vstr(R.string.viewer_recents_note),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(
                    onClick = onClearRecents,
                    enabled = recentsCount > 0,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(vstr(R.string.viewer_clear_recents))
                }
                Spacer(Modifier.height(16.dp))
            }
        }
        if (notice != null) NoticeBanner(notice, onDismissNotice)
        if (linkDialogOpen) {
            ViewerRemoteDialog(
                onDismiss = { onLinkDialogOpenChange(false) },
                onSubmit = { url, saveOffline ->
                    onLinkDialogOpenChange(false)
                    onRemoteSubmit(url, saveOffline)
                },
            )
        }
    }
}

@Composable
private fun ViewerChoice(label: String, selected: Boolean, onClick: () -> Unit) {
    FilterChip(
        selected = selected,
        onClick = onClick,
        label = { Text(label) },
        modifier = Modifier.fillMaxWidth(),
    )
}

private sealed interface PendingCreate {
    data class EnvSaveAs(val file: ViewerFile, val text: String) : PendingCreate

    data class Copy(val file: ViewerFile) : PendingCreate
}

internal data class ViewerActionItem(
    val label: String,
    val enabled: Boolean = true,
    val onClick: () -> Unit,
)

@Composable
fun ViewerContentScreen(
    files: List<ViewerFile>,
    initialIndex: Int,
    language: ResolvedViewerLanguage,
    notice: String?,
    onDismissNotice: () -> Unit,
    onClose: () -> Unit,
    onShare: (ViewerFile) -> Unit,
    onOpenOther: (ViewerFile) -> Unit,
    onRetry: () -> Unit,
    onOpenSettings: () -> Unit,
    onSensitiveChanged: (Boolean) -> Unit,
    onNotice: (String) -> Unit,
    saveEnv: suspend (ViewerFile, String) -> EnvSaveOutcome,
    writeTextToNewUri: suspend (String, String) -> Boolean,
    copyToNewUri: suspend (ViewerFile, String) -> Boolean,
    onReplaced: (oldUri: String, newUri: String, newName: String, text: String) -> Unit,
    inPip: Boolean = false,
    onVideoPlayingChanged: (Boolean) -> Unit = {},
    onVideoAspect: (Float) -> Unit = {},
    resumeFor: suspend (String) -> Long = { 0L },
    saveResume: (String, Long, Long) -> Unit = { _, _, _ -> },
    onOpenDocument: (ViewerFile) -> Unit = {},
    apkPreparation: ApkPreparation? = null,
    onInstallApk: suspend (ViewerFile) -> ApkInstallOutcome = { ApkInstallOutcome.FAILED },
    onOpenInstallSettings: () -> Unit = {},
    onPrint: (ViewerFile) -> Unit = {},
    saveOffline: suspend (ViewerFile) -> ViewerShelfError? = { null },
) {
    if (files.isEmpty()) return
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val safeInitial = initialIndex.coerceIn(0, files.lastIndex)
    val pagerState = rememberPagerState(initialPage = safeInitial, pageCount = { files.size })
    val imageGallery = files.all { it.kind == ViewerKind.IMAGE }
    val chromeHideable = files.all { it.kind == ViewerKind.IMAGE || it.kind == ViewerKind.PDF }
    var plainIndex by remember { mutableIntStateOf(safeInitial) }

    var envEditing by remember { mutableStateOf(false) }
    var envDraft by remember { mutableStateOf("") }
    var envRevealed by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var infoOpen by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    var chromeVisible by remember { mutableStateOf(true) }
    var zoomed by remember { mutableStateOf(false) }
    var pendingCreate by remember { mutableStateOf<PendingCreate?>(null) }
    var offlineConfirm by remember { mutableStateOf(false) }
    var offlineSaving by remember { mutableStateOf(false) }

    val currentIndex =
        (if (imageGallery) pagerState.currentPage else plainIndex).coerceIn(0, files.lastIndex)
    val current = files[currentIndex]

    fun cancelEnvEdit() {
        envEditing = false
        envDraft = ""
        envRevealed = false
    }

    val createDocument =
        rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val pending = pendingCreate
            pendingCreate = null
            if (result.resultCode == Activity.RESULT_CANCELED) return@rememberLauncherForActivityResult
            val target = result.data?.data?.toString()
            if (result.resultCode != Activity.RESULT_OK || pending == null || target == null) {
                onNotice(context.getString(R.string.viewer_save_failed))
                return@rememberLauncherForActivityResult
            }
            scope.launch {
                when (pending) {
                    is PendingCreate.EnvSaveAs -> {
                        val renamed =
                            withContext(Dispatchers.IO) {
                                preserveEnvDocumentName(
                                    context,
                                    target,
                                    pending.file.displayName,
                                )
                            }
                        if (writeTextToNewUri(renamed, pending.text)) {
                            cancelEnvEdit()
                            onReplaced(
                                pending.file.uri,
                                renamed,
                                pending.file.displayName,
                                pending.text,
                            )
                            onNotice(context.getString(R.string.viewer_env_saved_as))
                        } else {
                            onNotice(context.getString(R.string.viewer_save_failed))
                        }
                    }
                    is PendingCreate.Copy -> {
                        if (copyToNewUri(pending.file, target)) {
                            onNotice(context.getString(R.string.viewer_saved_copy))
                        } else {
                            onNotice(context.getString(R.string.viewer_save_failed))
                        }
                    }
                }
            }
        }

    fun launchCreate(intent: Intent, pending: PendingCreate) {
        pendingCreate = pending
        try {
            createDocument.launch(intent)
        } catch (_: Exception) {
            pendingCreate = null
            onNotice(context.getString(R.string.viewer_save_failed))
        }
    }

    fun requestSaveCopy(file: ViewerFile) {
        val mime = file.mimeType.ifBlank { "application/octet-stream" }
        val intent =
            Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime)
                .putExtra(Intent.EXTRA_TITLE, file.displayName)
        launchCreate(intent, PendingCreate.Copy(file))
    }

    fun requestSaveEnvAs(file: ViewerFile, text: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            scope.launch {
                val saved =
                    withContext(Dispatchers.IO) {
                        ViewerFiles.saveEnvToDownloads(context, file.displayName, text)
                    }
                if (saved != null) {
                    cancelEnvEdit()
                    onReplaced(file.uri, saved, file.displayName, text)
                    onNotice(context.getString(R.string.viewer_env_saved_as))
                } else {
                    onNotice(context.getString(R.string.viewer_save_failed))
                }
            }
            return
        }
        val intent =
            Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                // Octet-stream avoids the provider appending .txt to .env names;
                // preserveEnvDocumentName verifies and renames when needed.
                .setType("application/octet-stream")
                .putExtra(Intent.EXTRA_TITLE, file.displayName)
        launchCreate(intent, PendingCreate.EnvSaveAs(file, text))
    }

    fun copyText(text: String) {
        scope.launch {
            clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, text)))
            onNotice(context.getString(R.string.viewer_copied))
        }
    }

    fun startEdit(file: ViewerFile) {
        if (!ViewerFiles.editableEnvBytes(file)) {
            onNotice(context.getString(R.string.viewer_env_too_large))
            return
        }
        envDraft = file.text.orEmpty()
        envEditing = true
    }

    fun saveEnvDraft(file: ViewerFile) {
        if (saving) return
        // A remote download lives only in the transient cache; editing it must
        // land in Downloads with its exact name rather than rewriting that copy.
        if (file.sourceHost != null) {
            requestSaveEnvAs(file, envDraft)
            return
        }
        saving = true
        scope.launch {
            try {
                when (val outcome = saveEnv(file, envDraft)) {
                    EnvSaveOutcome.Saved -> {
                        cancelEnvEdit()
                        onNotice(context.getString(R.string.viewer_env_saved))
                    }
                    EnvSaveOutcome.NeedsSaveAs -> {
                        onNotice(context.getString(R.string.viewer_env_no_write))
                        requestSaveEnvAs(file, envDraft)
                    }
                    is EnvSaveOutcome.Failed -> {
                        onNotice(
                            context.getString(
                                if (outcome.restored) {
                                    R.string.viewer_env_save_failed
                                } else {
                                    R.string.viewer_env_save_failed_restore
                                }
                            )
                        )
                    }
                }
            } finally {
                saving = false
            }
        }
    }

    LaunchedEffect(currentIndex, current.uri) {
        envEditing = false
        envDraft = ""
        envRevealed = false
        saving = false
        chromeVisible = true
        zoomed = false
        offlineConfirm = false
        offlineSaving = false
    }

    LaunchedEffect(current.uri, current.kind) {
        onSensitiveChanged(current.kind == ViewerKind.ENV)
    }

    DisposableEffect(Unit) {
        onDispose { onSensitiveChanged(false) }
    }

    BackHandler(enabled = envEditing) {
        cancelEnvEdit()
    }

    val wideLayout = LocalConfiguration.current.screenWidthDp >= 600
    val chromeShown = !inPip && (!chromeHideable || chromeVisible || envEditing)
    val view = LocalView.current
    val activity = remember(view) { view.context.findActivity() }
    val hideSystemBars = chromeHideable && !chromeShown && !inPip
    DisposableEffect(hideSystemBars, activity) {
        val window = activity?.window
        if (window != null) {
            val controller = WindowCompat.getInsetsController(window, view)
            val bars = WindowInsetsCompat.Type.statusBars() or
                WindowInsetsCompat.Type.navigationBars()
            if (hideSystemBars) {
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(bars)
                // Realme/ColorOS 3-button navigation keeps the bar on the
                // compat controller alone; the legacy immersive flags hide it.
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility =
                    window.decorView.systemUiVisibility or
                        android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                        android.view.View.SYSTEM_UI_FLAG_FULLSCREEN or
                        android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                        android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                        android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                        android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            } else {
                controller.show(bars)
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility =
                    window.decorView.systemUiVisibility and
                        (android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                            android.view.View.SYSTEM_UI_FLAG_FULLSCREEN or
                            android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                            android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                            android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                            android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
                            .inv()
            }
            onDispose {
                controller.show(bars)
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility =
                    window.decorView.systemUiVisibility and
                        (android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                            android.view.View.SYSTEM_UI_FLAG_FULLSCREEN or
                            android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                            android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                            android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                            android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
                            .inv()
            }
        } else {
            onDispose {}
        }
    }
    val statusText =
        if (files.size > 1) "\u2066${currentIndex + 1} / ${files.size}\u2069" else null
    val actionItems: List<ViewerActionItem> =
        if (envEditing) {
            listOf(
                ViewerActionItem(
                    label = context.getString(R.string.viewer_cancel),
                    enabled = !saving,
                    onClick = { cancelEnvEdit() },
                ),
                ViewerActionItem(
                    label = context.getString(
                        if (saving) R.string.viewer_saving else R.string.viewer_save
                    ),
                    enabled = !saving,
                    onClick = { saveEnvDraft(current) },
                ),
            )
        } else {
            buildList {
                if (files.size > 1) {
                    add(
                        ViewerActionItem(
                            label = context.getString(R.string.viewer_previous),
                            enabled = currentIndex > 0,
                            onClick = {
                                val safe = (currentIndex - 1).coerceIn(0, files.lastIndex)
                                if (imageGallery) {
                                    scope.launch { pagerState.animateScrollToPage(safe) }
                                } else {
                                    plainIndex = safe
                                }
                            },
                        )
                    )
                    add(
                        ViewerActionItem(
                            label = context.getString(R.string.viewer_next),
                            enabled = currentIndex < files.lastIndex,
                            onClick = {
                                val safe = (currentIndex + 1).coerceIn(0, files.lastIndex)
                                if (imageGallery) {
                                    scope.launch { pagerState.animateScrollToPage(safe) }
                                } else {
                                    plainIndex = safe
                                }
                            },
                        )
                    )
                }
                if (current.loadError == null) {
                    if (current.kind == ViewerKind.IMAGE || current.kind == ViewerKind.PDF) {
                        add(
                            ViewerActionItem(
                                label = context.getString(R.string.viewer_print),
                                onClick = { onPrint(current) },
                            )
                        )
                    }
                    if (current.kind == ViewerKind.TEXT && current.text != null) {
                        add(
                            ViewerActionItem(
                                label = context.getString(R.string.viewer_copy),
                                onClick = { copyText(current.text) },
                            )
                        )
                    }
                    if (current.kind == ViewerKind.ENV) {
                        add(
                            ViewerActionItem(
                                label = context.getString(
                                    if (envRevealed) {
                                        R.string.viewer_env_hide
                                    } else {
                                        R.string.viewer_env_reveal
                                    }
                                ),
                                onClick = { envRevealed = !envRevealed },
                            )
                        )
                        add(
                            ViewerActionItem(
                                label = context.getString(R.string.viewer_edit),
                                onClick = { startEdit(current) },
                            )
                        )
                    }
                    if (current.sourceHost != null && !current.sourceOffline) {
                        add(
                            ViewerActionItem(
                                label = context.getString(R.string.viewer_offline_save),
                                onClick = { offlineConfirm = true },
                            )
                        )
                    }
                    add(
                        ViewerActionItem(
                            label = context.getString(R.string.viewer_share),
                            onClick = { onShare(current) },
                        )
                    )
                    add(
                        ViewerActionItem(
                            label = context.getString(R.string.viewer_save_copy),
                            onClick = { requestSaveCopy(current) },
                        )
                    )
                    add(
                        ViewerActionItem(
                            label = context.getString(R.string.viewer_open_other),
                            onClick = { onOpenOther(current) },
                        )
                    )
                }
            }
        }

    val content: @Composable () -> Unit = {
        if (imageGallery) {
            HorizontalPager(
                state = pagerState,
                userScrollEnabled = !zoomed && !envEditing,
                modifier = Modifier.fillMaxSize(),
            ) { page ->
                val file = files[page]
                ImagePage(
                    file = file,
                    onRetry = onRetry,
                    onZoomChanged = { if (page == pagerState.currentPage) zoomed = it },
                    onTap = {
                        if (page == pagerState.currentPage) {
                            chromeVisible = !chromeVisible
                        }
                    },
                )
            }
        } else {
            when (current.kind) {
                ViewerKind.IMAGE -> ImagePage(
                    file = current,
                    onRetry = onRetry,
                    onZoomChanged = { zoomed = it },
                    onTap = { chromeVisible = !chromeVisible },
                )
                ViewerKind.TEXT -> TextPage(file = current, onRetry = onRetry)
                ViewerKind.ENV -> EnvPage(
                    file = current,
                    revealed = envRevealed,
                    editing = envEditing,
                    draft = envDraft,
                    saving = saving,
                    onRetry = onRetry,
                    onDraftChange = { value ->
                        if (
                            value.length <= ViewerFiles.EDIT_MAX_BYTES &&
                                value.toByteArray(Charsets.UTF_8).size <=
                                    ViewerFiles.EDIT_MAX_BYTES
                        ) {
                            envDraft = value
                        } else {
                            onNotice(context.getString(R.string.viewer_env_too_large))
                        }
                    },
                )
                ViewerKind.AUDIO, ViewerKind.VIDEO -> ViewerMediaPage(
                    file = current,
                    inPip = inPip,
                    onRetry = onRetry,
                    onVideoPlayingChanged = onVideoPlayingChanged,
                    onVideoAspect = onVideoAspect,
                    resumeFor = resumeFor,
                    saveResume = saveResume,
                )
                ViewerKind.PDF ->
                    ViewerPdfPage(
                        file = current,
                        onRetry = onRetry,
                        chromeVisible = chromeShown,
                        onToggleChrome = { chromeVisible = !chromeVisible },
                        onFallback = { onOpenDocument(current) },
                    )
                ViewerKind.DOCUMENT, ViewerKind.OFFICE ->
                    DocumentPage(file = current, onOpen = { onOpenDocument(current) })
                ViewerKind.APK ->
                    ViewerApkPage(
                        file = current,
                        preparation = apkPreparation,
                        language = language,
                        onRetry = onRetry,
                        onInstall = onInstallApk,
                        onOpenInstallSettings = onOpenInstallSettings,
                        onNotice = onNotice,
                    )
                else -> UnsupportedPage(file = current, onRetry = onRetry)
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .imePadding(),
    ) {
        if (chromeShown) {
            ViewerTopBar(
                title = current.displayName,
                subtitle = statusText,
                onBack = {
                    if (envEditing) {
                        cancelEnvEdit()
                    } else {
                        onClose()
                    }
                },
                showMenu = !envEditing,
                menuExpanded = menuOpen,
                onMenuExpandedChange = { menuOpen = it },
                onInfo = { infoOpen = true },
                onSettings = onOpenSettings,
                actions = if (wideLayout) emptyList() else actionItems,
            )
        }

        if (wideLayout) {
            Row(modifier = Modifier.weight(1f).fillMaxWidth()) {
                Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                    content()
                }
                if (chromeShown) {
                    Surface(
                        modifier = Modifier.width(300.dp).fillMaxHeight(),
                        color = MaterialTheme.colorScheme.background,
                        tonalElevation = 1.dp,
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .verticalScroll(rememberScrollState())
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            if (statusText != null) {
                                Text(
                                    text = statusText,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                )
                            }
                            actionItems.forEach { item ->
                                TextButton(
                                    onClick = item.onClick,
                                    enabled = item.enabled,
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(item.label)
                                }
                            }
                        }
                    }
                }
            }
        } else {
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                content()
            }
            if (chromeShown && envEditing) {
                // Only an explicit edit has a persistent bottom bar (Cancel/Save);
                // every other action lives in the top overflow menu.
                Surface(
                    color = MaterialTheme.colorScheme.background,
                    tonalElevation = 1.dp,
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        actionItems.forEach { item ->
                            TextButton(onClick = item.onClick, enabled = item.enabled) {
                                Text(item.label)
                            }
                        }
                    }
                }
            }
        }
        if (chromeShown && notice != null) NoticeBanner(notice, onDismissNotice)
    }

    if (infoOpen) {
        ViewerInfoDialog(file = current, language = language, onDismiss = { infoOpen = false })
    }
    if (offlineConfirm) {
        AlertDialog(
            onDismissRequest = { if (!offlineSaving) offlineConfirm = false },
            title = { Text(vstr(R.string.viewer_offline_save_title)) },
            text = {
                Text(
                    vstr(
                        R.string.viewer_offline_save_confirm,
                        formattedSize(current.sizeBytes, language).orEmpty(),
                        current.sourceHost.orEmpty(),
                    )
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        if (offlineSaving) return@TextButton
                        offlineSaving = true
                        scope.launch {
                            val error =
                                try {
                                    saveOffline(current)
                                } catch (_: Exception) {
                                    ViewerShelfError.IO
                                }
                            offlineSaving = false
                            offlineConfirm = false
                            onNotice(
                                context.getString(
                                    if (error == null) {
                                        R.string.viewer_offline_saved
                                    } else {
                                        viewerShelfErrorLabel(error)
                                    }
                                )
                            )
                        }
                    },
                    enabled = !offlineSaving,
                ) {
                    Text(
                        vstr(
                            if (offlineSaving) {
                                R.string.viewer_saving
                            } else {
                                R.string.viewer_offline_save
                            }
                        )
                    )
                }
            },
            dismissButton = {
                TextButton(
                    onClick = { offlineConfirm = false },
                    enabled = !offlineSaving,
                ) {
                    Text(vstr(R.string.viewer_cancel))
                }
            },
        )
    }
}

private fun preserveEnvDocumentName(
    context: Context,
    rawUri: String,
    desiredName: String,
): String {
    val uri = Uri.parse(rawUri)
    fun displayName(): String? =
        runCatching {
            context.contentResolver
                .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (!cursor.moveToFirst()) return@use null
                    val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (index >= 0 && !cursor.isNull(index)) cursor.getString(index) else null
                }
        }.getOrNull()

    if (displayName() == desiredName) return rawUri
    val renamed =
        runCatching {
            DocumentsContract.renameDocument(context.contentResolver, uri, desiredName)
        }.getOrNull() ?: return rawUri
    return renamed.toString()
}

@Composable
private fun ImagePage(
    file: ViewerFile,
    onRetry: () -> Unit,
    onZoomChanged: (Boolean) -> Unit,
    onTap: () -> Unit,
) {
    if (file.loadError != null) {
        FileLoadError(file = file, onRetry = onRetry)
        return
    }
    var scale by remember(file.uri) { mutableFloatStateOf(1f) }
    var offset by remember(file.uri) { mutableStateOf(Offset.Zero) }
    var loading by remember(file.uri) { mutableStateOf(true) }
    var failed by remember(file.uri) { mutableStateOf(false) }
    var retryKey by remember(file.uri) { mutableIntStateOf(0) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .clipToBounds()
            .background(Color.Black)
            // A single-finger drag on an unzoomed image belongs to the gallery
            // pager; only a pinch or an already-zoomed image consumes pointers.
            .pointerInput(file.uri) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    while (true) {
                        val event = awaitPointerEvent()
                        val pressed = event.changes.filter { it.pressed }
                        if (pressed.isNotEmpty() && (pressed.size >= 2 || scale > 1.001f)) {
                            val next = (scale * event.calculateZoom()).coerceIn(1f, 6f)
                            val pan = event.calculatePan()
                            if (next > 1.001f) {
                                val maxX = size.width * (next - 1f) / 2f
                                val maxY = size.height * (next - 1f) / 2f
                                offset =
                                    Offset(
                                        (offset.x + pan.x).coerceIn(-maxX, maxX),
                                        (offset.y + pan.y).coerceIn(-maxY, maxY),
                                    )
                            } else {
                                offset = Offset.Zero
                            }
                            if (next != scale) {
                                scale = next
                                onZoomChanged(next > 1.001f)
                            }
                            pressed.forEach { it.consume() }
                        }
                        if (event.changes.none { it.pressed }) break
                    }
                }
            }
            .pointerInput(file.uri) {
                detectTapGestures(
                    onTap = { onTap() },
                    onDoubleTap = {
                        if (scale > 1.001f) {
                            scale = 1f
                            offset = Offset.Zero
                            onZoomChanged(false)
                        } else {
                            scale = 2.5f
                            offset = Offset.Zero
                            onZoomChanged(true)
                        }
                    },
                )
            },
    ) {
        key(retryKey) {
            AsyncImage(
                model = file.uri,
                contentDescription = file.displayName,
                contentScale = ContentScale.Fit,
                onLoading = {
                    loading = true
                    failed = false
                },
                onSuccess = {
                    loading = false
                    failed = false
                },
                onError = {
                    loading = false
                    failed = true
                },
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        scaleX = scale
                        scaleY = scale
                        translationX = offset.x
                        translationY = offset.y
                    },
            )
        }
        if (loading) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = Color.White)
            }
        }
        if (failed) {
            Column(
                modifier = Modifier.fillMaxSize().padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(
                    text = vstr(R.string.viewer_unable_title),
                    color = Color.White,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Spacer(Modifier.height(8.dp))
                TextButton(
                    onClick = {
                        loading = true
                        failed = false
                        retryKey += 1
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = Color.White),
                ) {
                    Text(vstr(R.string.viewer_retry))
                }
            }
        }
    }
}

@Composable
private fun TextPage(file: ViewerFile, onRetry: () -> Unit) {
    if (file.loadError != null) {
        FileLoadError(file = file, onRetry = onRetry)
        return
    }
    val text = file.text.orEmpty()
    if (text.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text(
                text = vstr(R.string.viewer_file_empty),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        return
    }
    val allLines = remember(text) { text.split("\n") }
    val visible = remember(allLines) { allLines.take(ViewerFiles.MAX_LINES).joinToString("\n") }
    val linesTruncated = allLines.size > ViewerFiles.MAX_LINES

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .horizontalScroll(rememberScrollState())
            .padding(16.dp),
    ) {
        if (file.truncated) {
            Text(
                text = vstr(R.string.viewer_text_truncated),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.tertiary,
                modifier = Modifier.padding(bottom = 10.dp),
            )
        }
        SelectionContainer {
            Text(
                text = visible,
                style = TextStyle(
                    color = MaterialTheme.colorScheme.onBackground,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 13.sp,
                    lineHeight = 21.sp,
                    textDirection = TextDirection.Content,
                ),
            )
        }
        if (linesTruncated) {
            Text(
                text = vstr(R.string.viewer_text_lines_truncated),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.tertiary,
                modifier = Modifier.padding(top = 10.dp),
            )
        }
    }
}

@Composable
private fun EnvPage(
    file: ViewerFile,
    revealed: Boolean,
    editing: Boolean,
    draft: String,
    saving: Boolean,
    onRetry: () -> Unit,
    onDraftChange: (String) -> Unit,
) {
    if (file.loadError != null) {
        FileLoadError(file = file, onRetry = onRetry)
        return
    }
    if (editing) {
        Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
            Text(
                text = vstr(R.string.viewer_env_edit_hint),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(bottom = 10.dp),
            )
            Surface(
                color = MaterialTheme.colorScheme.surface,
                shape = MaterialTheme.shapes.medium,
                modifier = Modifier.fillMaxSize(),
            ) {
                BasicTextField(
                    value = draft,
                    onValueChange = { if (!saving) onDraftChange(it) },
                    enabled = !saving,
                    textStyle = TextStyle(
                        color = MaterialTheme.colorScheme.onBackground,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 14.sp,
                        lineHeight = 22.sp,
                        textDirection = TextDirection.Ltr,
                    ),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                    modifier = Modifier.fillMaxSize().padding(14.dp),
                )
            }
        }
        return
    }
    val raw = file.text.orEmpty()
    if (raw.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text(
                text = vstr(R.string.viewer_file_empty),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        return
    }
    val display = remember(raw, revealed) { if (revealed) raw else ViewerFiles.maskEnv(raw) }
    val allLines = remember(display) { display.split("\n") }
    val visible = remember(allLines) { allLines.take(ViewerFiles.MAX_LINES).joinToString("\n") }
    val linesTruncated = allLines.size > ViewerFiles.MAX_LINES

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
    ) {
        if (!revealed) {
            Surface(
                color = MaterialTheme.colorScheme.primaryContainer,
                contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                shape = MaterialTheme.shapes.medium,
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
            ) {
                Text(
                    text = vstr(R.string.viewer_env_masked_notice),
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(12.dp),
                )
            }
        }
        if (file.truncated) {
            Text(
                text = vstr(R.string.viewer_text_truncated),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.tertiary,
                modifier = Modifier.padding(bottom = 10.dp),
            )
        }
        Box(Modifier.horizontalScroll(rememberScrollState())) {
            SelectionContainer {
                Text(
                    text = visible,
                    style = TextStyle(
                        color = MaterialTheme.colorScheme.onBackground,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 13.sp,
                        lineHeight = 21.sp,
                        textDirection = TextDirection.Ltr,
                    ),
                )
            }
        }
        if (linesTruncated) {
            Text(
                text = vstr(R.string.viewer_text_lines_truncated),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.tertiary,
                modifier = Modifier.padding(top = 10.dp),
            )
        }
    }
}

@Composable
private fun DocumentPage(file: ViewerFile, onOpen: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = file.displayName,
            style = MaterialTheme.typography.titleMedium,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            text = vstr(viewerKindLabelRes(file.kind)),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(12.dp))
        Text(
            text = vstr(R.string.viewer_document_preview_hint),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(16.dp))
        Button(onClick = onOpen) { Text(vstr(R.string.viewer_document_open)) }
    }
}

@Composable
private fun UnsupportedPage(file: ViewerFile, onRetry: () -> Unit) {
    if (file.loadError != null) {
        FileLoadError(file = file, onRetry = onRetry)
        return
    }
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = vstr(viewerKindLabelRes(file.kind)),
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.primary,
        )
        Spacer(Modifier.height(10.dp))
        Text(
            text = vstr(R.string.viewer_unsupported_title),
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = vstr(R.string.viewer_unsupported_body),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
internal fun FileLoadError(file: ViewerFile, onRetry: (() -> Unit)?) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = vstr(R.string.viewer_unable_title),
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = vstr(R.string.viewer_unable_body),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (onRetry != null) {
            Spacer(Modifier.height(16.dp))
            Button(onClick = onRetry) { Text(vstr(R.string.viewer_retry)) }
        }
    }
}

@Composable
private fun ViewerInfoDialog(
    file: ViewerFile,
    language: ResolvedViewerLanguage,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(file.displayName) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                InfoRow(vstr(R.string.viewer_info_type), vstr(viewerKindLabelRes(file.kind)))
                formattedSize(file.sizeBytes, language)?.let {
                    InfoRow(vstr(R.string.viewer_info_size), it)
                }
                file.lastModified?.let {
                    InfoRow(
                        vstr(R.string.viewer_info_modified),
                        ViewerLocale.formatDate(it, language),
                    )
                }
                val source =
                    when {
                        file.sourceHost == null -> vstr(R.string.viewer_source_local)
                        file.sourceOffline ->
                            vstr(R.string.viewer_source_offline, file.sourceHost)
                        else -> vstr(R.string.viewer_source_remote, file.sourceHost)
                    }
                InfoRow(vstr(R.string.viewer_info_source), source)
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text(vstr(R.string.viewer_close)) }
        },
    )
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.width(86.dp),
        )
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
internal fun formattedSize(bytes: Long?, language: ResolvedViewerLanguage): String? {
    if (bytes == null) return null
    val context = LocalContext.current
    val (number, unit) = ViewerLocale.byteParts(bytes, language)
    val unitLabel = context.getString(ViewerLocale.sizeUnitLabel(unit))
    return context.getString(R.string.viewer_size_value, number, unitLabel)
}
