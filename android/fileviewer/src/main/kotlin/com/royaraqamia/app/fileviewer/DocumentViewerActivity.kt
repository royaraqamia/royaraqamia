package com.royaraqamia.app.fileviewer

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import java.io.File
import java.security.MessageDigest
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The isolated document host (ADR-0297 Phase 3). It runs in its own
 * `:fileviewer` process, creates one hardened WebView with its own data
 * directory suffix on API 28+, never installs a JavaScript interface and
 * never touches Capacitor, the site session or app cookies. All bytes come
 * from an unexported Activity's validated `content://` request through
 * [DocumentStreamer], scoped to a per-session token.
 */
class DocumentViewerActivity : ComponentActivity() {
    private lateinit var request: DocumentRequest
    private lateinit var streamer: DocumentStreamer
    private lateinit var localizedContext: Context
    private var webStatus = DocumentWebStatus.Ready

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val parsed = DocumentViewerContract.readRequest(intent)
        if (parsed == null) {
            finish()
            return
        }
        request = parsed
        localizedContext = localizedDocumentContext(this, request.english)
        // Must run before any WebView static call (including
        // getCurrentWebViewPackage): otherwise Chromium initializes the default
        // data directory and the :fileviewer process collides with the shell.
        prepareProcessWebView()
        webStatus = inspectWebView()
        streamer = DocumentStreamer(applicationContext, request, false)

        setContent {
            val dark = request.darkTheme
            val colors = request.colors
            val view = LocalView.current
            SideEffect {
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = !dark
                    isAppearanceLightNavigationBars = !dark
                }
            }
            DocumentTheme(dark = dark, colors = colors) {
                CompositionLocalProvider(
                    LocalContext provides localizedContext,
                    LocalLayoutDirection provides
                        if (request.english) LayoutDirection.Ltr else LayoutDirection.Rtl,
                ) {
                    DocumentViewerScreen(
                        activity = this,
                        request = request,
                        streamer = streamer,
                        webStatus = webStatus,
                        onOpenOther = ::openInAnotherApp,
                        onRetryProcess = { recreate() },
                    )
                }
            }
        }
    }

    override fun onDestroy() {
        runCatching { CookieManager.getInstance().setAcceptCookie(false) }
        super.onDestroy()
    }

    private fun inspectWebView(): DocumentWebStatus {
        val info = runCatching { WebView.getCurrentWebViewPackage() }.getOrNull()
            ?: return DocumentWebStatus.Unavailable
        return if (DocumentSecurity.webViewSupported(info.versionName)) {
            DocumentWebStatus.Ready
        } else {
            DocumentWebStatus.Outdated
        }
    }

    private fun prepareProcessWebView() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            runCatching { WebView.setDataDirectorySuffix("fileviewer") }
        }
        runCatching { WebView.setWebContentsDebuggingEnabled(false) }
        runCatching { CookieManager.getInstance().setAcceptCookie(false) }
    }

    private fun openInAnotherApp() {
        val uri = Uri.parse(request.uri)
        val mime = request.mimeType.ifBlank { "*/*" }
        val view =
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            startActivity(
                Intent.createChooser(view, localizedContext.getString(R.string.document_open_other))
            )
        } catch (_: ActivityNotFoundException) {
            // Nothing else handles the document; the viewer stays open.
        } catch (_: SecurityException) {
            // A grant cannot be forwarded; the viewer stays open.
        }
    }
}

enum class DocumentWebStatus {
    Ready,
    Outdated,
    Unavailable,
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun DocumentViewerScreen(
    activity: ComponentActivity,
    request: DocumentRequest,
    streamer: DocumentStreamer,
    webStatus: DocumentWebStatus,
    onOpenOther: () -> Unit,
    onRetryProcess: () -> Unit,
) {
    val context = LocalContext.current
    val colors = request.colors
    val canWebToggle = request.mode == DocumentMode.HTML || request.mode == DocumentMode.SVG
    var webMode by remember {
        mutableStateOf(
            canWebToggle && DocumentChoices.rememberedWebMode(context, request.uri)
        )
    }
    var webDialog by remember { mutableStateOf(false) }
    var rememberChoice by remember { mutableStateOf(false) }
    var pendingExternal by remember { mutableStateOf<String?>(null) }
    var menuOpen by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(webStatus == DocumentWebStatus.Ready) }
    var loadError by remember { mutableStateOf(false) }
    var reloadKey by remember { mutableIntStateOf(0) }
    var webView by remember { mutableStateOf<WebView?>(null) }

    val webViewReady = webStatus == DocumentWebStatus.Ready
    if (webViewReady) {
        DisposableEffect(request.token) {
            val created = createHardenedWebView(activity)
            // Install the intercepting client before anything can call loadUrl;
            // splitting this into a later effect let the first request race the
            // client and surface as an error page.
            val client =
                object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView?,
                        request: WebResourceRequest?,
                    ): WebResourceResponse? {
                        val url = request?.url?.toString() ?: return null
                        return streamer.intercept(
                            url = url,
                            method = request.method.orEmpty(),
                            requestHeaders = request.requestHeaders.orEmpty(),
                        )
                    }

                    override fun shouldOverrideUrlLoading(
                        view: WebView?,
                        request: WebResourceRequest?,
                    ): Boolean {
                        val url = request?.url?.toString() ?: return true
                        if (url == "about:blank") return false
                        if (DocumentSecurity.isViewerUrl(url, token = streamer.token)) {
                            return false
                        }
                        if (DocumentSecurity.isExternalWebLink(url)) {
                            pendingExternal = url
                            return true
                        }
                        return true
                    }

                    override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                        loading = true
                    }

                    override fun onPageFinished(view: WebView?, url: String?) {
                        loading = false
                    }

                    override fun onReceivedError(
                        view: WebView?,
                        request: WebResourceRequest?,
                        error: WebResourceError?,
                    ) {
                        if (request?.isForMainFrame == true) {
                            loading = false
                            loadError = true
                        }
                    }

                    override fun onReceivedHttpError(
                        view: WebView?,
                        request: WebResourceRequest?,
                        errorResponse: WebResourceResponse?,
                    ) {
                        if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 400) {
                            loading = false
                            loadError = true
                        }
                    }

                    override fun onRenderProcessGone(
                        view: WebView?,
                        detail: RenderProcessGoneDetail?,
                    ): Boolean {
                        loading = false
                        loadError = true
                        return true
                    }
                }
            val chrome =
                object : WebChromeClient() {
                    override fun onProgressChanged(view: WebView?, newProgress: Int) {
                        if (newProgress >= 100) loading = false
                    }
                }
            created.webViewClient = client
            created.webChromeClient = chrome
            webView = created
            onDispose {
                webView = null
                runCatching { created.webViewClient = WebViewClient() }
                runCatching { created.webChromeClient = WebChromeClient() }
                runCatching { created.stopLoading() }
                runCatching { created.loadUrl("about:blank") }
                runCatching { created.destroy() }
            }
        }
    }

    if (webViewReady && webView != null) {
        val created = webView!!
        LaunchedEffect(created, webMode, reloadKey) {
            streamer.webMode = webMode && (request.mode == DocumentMode.HTML || request.mode == DocumentMode.SVG)
            applyHardenedSettings(created, safeMode = !javaScriptAllowed(request.mode, webMode))
            loading = true
            loadError = false
            created.loadUrl(DocumentViewerContract.bootstrapUrl(request, webMode))
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(colors.background))
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        DocumentTopBar(
            title = request.displayName,
            menuOpen = menuOpen,
            onMenuOpenChange = { menuOpen = it },
            onBack = { activity.finish() },
            onOpenOther = onOpenOther,
            onToggleWeb = {
                if (canWebToggle) {
                    if (webMode) {
                        webMode = false
                        DocumentChoices.rememberWebChoice(context, request.uri, false)
                    } else {
                        rememberChoice = false
                        webDialog = true
                    }
                }
            },
            canWebToggle = canWebToggle,
            onPrint = if (webViewReady && webView != null) {
                {
                    val created = webView
                    if (created != null) {
                        runCatching {
                            val manager =
                                context.getSystemService(Context.PRINT_SERVICE) as? PrintManager
                            if (manager != null) {
                                manager.print(
                                    request.displayName,
                                    created.createPrintDocumentAdapter(request.displayName),
                                    PrintAttributes.Builder().build(),
                                )
                            }
                        }
                    }
                }
            } else {
                null
            },
        )

        when {
            request.mode == DocumentMode.OFFICE -> {
                DocumentStrip(
                    badge = activity.getString(R.string.document_badge_preview),
                    action = activity.getString(R.string.document_open_other),
                    onAction = onOpenOther,
                    accent = colors.primaryContainer,
                    onAccent = colors.onPrimaryContainer,
                )
            }
            request.mode == DocumentMode.HTML || request.mode == DocumentMode.SVG -> {
                DocumentStrip(
                    badge =
                        localizedString(
                            context,
                            if (webMode) R.string.document_badge_web else R.string.document_badge_safe,
                        ),
                    action =
                        if (canWebToggle) {
                            localizedString(
                                context,
                                if (webMode) R.string.document_return_safe else R.string.document_open_as_web,
                            )
                        } else {
                            null
                        },
                    onAction = {
                        if (canWebToggle) {
                            if (webMode) {
                                webMode = false
                                DocumentChoices.rememberWebChoice(context, request.uri, false)
                            } else {
                                rememberChoice = false
                                webDialog = true
                            }
                        }
                    },
                    accent = colors.primaryContainer,
                    onAccent = colors.onPrimaryContainer,
                )
            }
        }

        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when {
                webStatus == DocumentWebStatus.Outdated -> DocumentProblem(
                    title = localizedString(context, R.string.document_outdated_title),
                    body = localizedString(context, R.string.document_outdated_body),
                    retry = onRetryProcess,
                    openOther = onOpenOther,
                )
                webStatus == DocumentWebStatus.Unavailable -> DocumentProblem(
                    title = localizedString(context, R.string.document_unavailable_title),
                    body = localizedString(context, R.string.document_unavailable_body),
                    retry = null,
                    openOther = onOpenOther,
                )
                loadError -> DocumentProblem(
                    title = localizedString(context, R.string.document_error_title),
                    body = localizedString(context, R.string.document_error_body),
                    retry = {
                        reloadKey += 1
                        loadError = false
                        loading = true
                    },
                    openOther = onOpenOther,
                )
                else -> {
                    val created = webView
                    if (created != null) {
                        AndroidView(
                            factory = {
                                (created.parent as? ViewGroup)?.removeView(created)
                                created
                            },
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    if (loading) {
                        Box(
                            modifier = Modifier.fillMaxSize().background(Color(colors.background)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                CircularProgressIndicator(color = Color(colors.primary))
                                Spacer(Modifier.height(10.dp))
                                Text(
                                    text = localizedString(context, R.string.document_loading),
                                    color = Color(colors.onBackground),
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (webDialog) {
        AlertDialog(
            onDismissRequest = { webDialog = false },
            title = { Text(localizedString(context, R.string.document_web_dialog_title)) },
            text = {
                Column {
                    Text(localizedString(context, R.string.document_web_dialog_body))
                    Spacer(Modifier.height(10.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Checkbox(
                            checked = rememberChoice,
                            onCheckedChange = { rememberChoice = it },
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(localizedString(context, R.string.document_web_remember))
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        webDialog = false
                        if (rememberChoice) {
                            DocumentChoices.rememberWebChoice(context, request.uri, true)
                        }
                        webMode = true
                    }
                ) { Text(localizedString(context, R.string.document_web_confirm)) }
            },
            dismissButton = {
                TextButton(onClick = { webDialog = false }) {
                    Text(localizedString(context, R.string.document_cancel))
                }
            },
        )
    }

    val external = pendingExternal
    if (external != null) {
        val host = DocumentSecurity.hostOf(external)
            ?: localizedString(context, R.string.document_external_fallback)
        AlertDialog(
            onDismissRequest = { pendingExternal = null },
            title = { Text(localizedString(context, R.string.document_external_dialog_title)) },
            text = {
                Text(localizedString(context, R.string.document_external_dialog_body, host))
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingExternal = null
                        runCatching {
                            activity.startActivity(
                                Intent(Intent.ACTION_VIEW, Uri.parse(external))
                                    .addCategory(Intent.CATEGORY_BROWSABLE)
                            )
                        }
                    }
                ) { Text(localizedString(context, R.string.document_external_open)) }
            },
            dismissButton = {
                TextButton(onClick = { pendingExternal = null }) {
                    Text(localizedString(context, R.string.document_cancel))
                }
            },
        )
    }
}

@Composable
private fun DocumentTopBar(
    title: String,
    menuOpen: Boolean,
    onMenuOpenChange: (Boolean) -> Unit,
    onBack: () -> Unit,
    onOpenOther: () -> Unit,
    onToggleWeb: () -> Unit,
    canWebToggle: Boolean,
    onPrint: (() -> Unit)?,
) {
    val context = LocalContext.current
    Surface(color = MaterialTheme.colorScheme.background, tonalElevation = 1.dp) {
        Row(
            modifier = Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = localizedString(context, R.string.document_back),
                )
            }
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(horizontal = 4.dp),
            )
            Box {
                IconButton(onClick = { onMenuOpenChange(true) }) {
                    Icon(
                        imageVector = Icons.Filled.MoreVert,
                        contentDescription = localizedString(context, R.string.document_more),
                    )
                }
                DropdownMenu(
                    expanded = menuOpen,
                    onDismissRequest = { onMenuOpenChange(false) },
                ) {
                    if (onPrint != null) {
                        DropdownMenuItem(
                            text = { Text(localizedString(context, R.string.document_print)) },
                            onClick = {
                                onMenuOpenChange(false)
                                onPrint()
                            },
                        )
                    }
                    DropdownMenuItem(
                        text = { Text(localizedString(context, R.string.document_open_other)) },
                        onClick = {
                            onMenuOpenChange(false)
                            onOpenOther()
                        },
                    )
                    if (canWebToggle) {
                        DropdownMenuItem(
                            text = { Text(localizedString(context, R.string.document_open_as_web)) },
                            onClick = {
                                onMenuOpenChange(false)
                                onToggleWeb()
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DocumentStrip(
    badge: String,
    action: String?,
    onAction: () -> Unit,
    accent: Int,
    onAccent: Int,
) {
    Surface(color = Color(accent), contentColor = Color(onAccent), modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(text = badge, style = MaterialTheme.typography.labelLarge)
            if (action != null) {
                TextButton(onClick = onAction) {
                    Text(action, color = Color(onAccent))
                }
            }
        }
    }
}

@Composable
private fun DocumentProblem(
    title: String,
    body: String,
    retry: (() -> Unit)?,
    openOther: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(text = title, style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        Text(
            text = body,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(18.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (retry != null) {
                Button(onClick = retry) { Text(localizedString(LocalContext.current, R.string.document_retry)) }
            }
            TextButton(onClick = openOther) {
                Text(localizedString(LocalContext.current, R.string.document_open_other))
            }
        }
    }
}

@Composable
private fun DocumentTheme(
    dark: Boolean,
    colors: DocumentSchemeColors,
    content: @Composable () -> Unit,
) {
    val scheme =
        if (dark) {
            darkColorScheme(
                primary = Color(colors.primary),
                onPrimary = Color(colors.onPrimary),
                primaryContainer = Color(colors.primaryContainer),
                onPrimaryContainer = Color(colors.onPrimaryContainer),
                background = Color(colors.background),
                onBackground = Color(colors.onBackground),
                surface = Color(colors.surface),
                onSurface = Color(colors.onSurface),
                surfaceVariant = Color(colors.surfaceVariant),
                onSurfaceVariant = Color(colors.onSurfaceVariant),
                error = Color(colors.error),
                onError = Color(colors.onError),
                outline = Color(colors.outline),
            )
        } else {
            lightColorScheme(
                primary = Color(colors.primary),
                onPrimary = Color(colors.onPrimary),
                primaryContainer = Color(colors.primaryContainer),
                onPrimaryContainer = Color(colors.onPrimaryContainer),
                background = Color(colors.background),
                onBackground = Color(colors.onBackground),
                surface = Color(colors.surface),
                onSurface = Color(colors.onSurface),
                surfaceVariant = Color(colors.surfaceVariant),
                onSurfaceVariant = Color(colors.onSurfaceVariant),
                error = Color(colors.error),
                onError = Color(colors.onError),
                outline = Color(colors.outline),
            )
        }
    MaterialTheme(colorScheme = scheme, content = content)
}

private fun createHardenedWebView(context: Context): WebView {
    val webView = WebView(context)
    webView.layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
    )
    webView.setBackgroundColor(AndroidColor.TRANSPARENT)
    applyHardenedSettings(webView, safeMode = true)
    webView.isFocusable = true
    webView.isFocusableInTouchMode = true
    return webView
}

@Suppress("DEPRECATION")
private fun applyHardenedSettings(webView: WebView, safeMode: Boolean) {
    val settings = webView.settings
    settings.javaScriptEnabled = !safeMode
    settings.domStorageEnabled = false
    settings.databaseEnabled = false
    settings.allowFileAccess = false
    settings.allowContentAccess = false
    settings.allowFileAccessFromFileURLs = false
    settings.allowUniversalAccessFromFileURLs = false
    settings.javaScriptCanOpenWindowsAutomatically = false
    settings.setSupportMultipleWindows(false)
    settings.setGeolocationEnabled(false)
    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
    settings.cacheMode = WebSettings.LOAD_NO_CACHE
    settings.mediaPlaybackRequiresUserGesture = true
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        settings.safeBrowsingEnabled = true
    }
    runCatching {
        CookieManager.getInstance().setAcceptCookie(false)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)
    }
}

private fun javaScriptAllowed(mode: DocumentMode, webMode: Boolean): Boolean =
    when (mode) {
        DocumentMode.HTML, DocumentMode.SVG -> webMode
        DocumentMode.MARKDOWN, DocumentMode.OFFICE, DocumentMode.PDF -> true
    }

private fun localizedDocumentContext(context: Context, english: Boolean): Context {
    val locale =
        if (english) Locale.forLanguageTag("en-US")
        else Locale.forLanguageTag("ar-SY-u-nu-latn")
    val configuration = Configuration(context.resources.configuration)
    configuration.setLocale(locale)
    return context.createConfigurationContext(configuration)
}

@Composable
private fun localizedString(context: Context, id: Int, vararg args: Any): String =
    if (args.isEmpty()) context.getString(id) else context.getString(id, *args)

/** Viewer-private remembered HTML Web-page choices, keyed by SHA-256 URI. */
object DocumentChoices {
    fun rememberedWebMode(context: Context, rawUri: String): Boolean =
        choiceFile(context, rawUri).isFile

    fun rememberWebChoice(context: Context, rawUri: String, remember: Boolean) {
        runCatching {
            val file = choiceFile(context, rawUri)
            if (remember) {
                file.parentFile?.mkdirs()
                file.writeText("web")
            } else if (file.exists()) {
                file.delete()
            }
        }
    }

    fun count(context: Context): Int =
        runCatching { choiceDirectory(context).listFiles()?.count { it.isFile } ?: 0 }
            .getOrDefault(0)

    fun clearAll(context: Context) {
        runCatching {
            val directory = choiceDirectory(context)
            val files = directory.listFiles()
            if (files != null) {
                for (file in files) file.delete()
            }
        }
    }

    private fun choiceDirectory(context: Context): File =
        File(context.noBackupFilesDir, "document-viewer")

    private fun choiceFile(context: Context, rawUri: String): File {
        val digest =
            MessageDigest.getInstance("SHA-256").digest(rawUri.toByteArray(Charsets.UTF_8))
        val name = digest.joinToString("") { "%02x".format(it) }
        return File(choiceDirectory(context), name)
    }
}
