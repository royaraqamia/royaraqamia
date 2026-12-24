package com.royaraqamia.app.viewer

import android.content.ClipData
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.KeyboardOptions
import com.royaraqamia.app.R
import io.legere.pdfiumandroid.PdfDocument
import io.legere.pdfiumandroid.PdfPasswordException
import io.legere.pdfiumandroid.PdfiumCore
import java.io.Closeable
import java.io.FileNotFoundException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class PdfPageSize(val widthPoints: Float, val heightPoints: Float)

data class PdfOutlineItem(
    val title: String,
    val pageIndex: Int,
    val depth: Int,
)

data class PdfSearchHit(
    val pageIndex: Int,
    val snippet: String,
)

/** Pure geometry for PDF rendering and tests. */
object ViewerPdfMath {
    fun rotatedDimensions(width: Int, height: Int, rotation: Int): Pair<Int, Int> =
        if (normalizeRotation(rotation) % 180 == 90) height to width else width to height

    fun normalizeRotation(rotation: Int): Int = ((rotation % 360) + 360) % 360

    fun rotatedAspect(size: PdfPageSize, rotation: Int): Float {
        val w = size.widthPoints.coerceAtLeast(1f)
        val h = size.heightPoints.coerceAtLeast(1f)
        return if (normalizeRotation(rotation) % 180 == 90) h / w else w / h
    }

    fun fitPageWidthPx(
        containerWidthPx: Int,
        containerHeightPx: Int,
        aspect: Float,
        zoom: Float,
    ): Int {
        if (aspect <= 0f) return containerWidthPx.coerceAtLeast(1)
        val byWidth = containerWidthPx * zoom
        val byHeight = containerHeightPx * aspect
        return byWidth.coerceAtMost(byHeight).toInt().coerceIn(1, MAX_RENDER_WIDTH)
    }

    const val MAX_RENDER_WIDTH = 1_800
    const val MAX_RENDER_HEIGHT = 2_600
}

sealed interface PdfOpenResult {
    data class Ready(val session: PdfDocumentSession) : PdfOpenResult

    data class PasswordRequired(val wrong: Boolean) : PdfOpenResult

    data object Failed : PdfOpenResult
}

/**
 * One PDFium document and its bounded rendering/search operations. PDFium
 * calls are serialized on [lock] and always run on an IO dispatcher.
 */
@Suppress("DEPRECATION")
class PdfDocumentSession private constructor(
    private val core: PdfiumCore,
    private val fileDescriptor: ParcelFileDescriptor,
    private val document: PdfDocument,
    val pageCount: Int,
    val pageSizes: List<PdfPageSize>,
    val title: String?,
    val outlines: List<PdfOutlineItem>,
) : Closeable {
    private val lock = Any()
    private var closed = false

    suspend fun renderPage(
        pageIndex: Int,
        targetWidthPx: Int,
        rotation: Int = 0,
        night: Boolean = false,
    ): Bitmap? =
        withContext(Dispatchers.IO) {
            synchronized(lock) {
                if (closed || pageIndex !in 0 until pageCount) return@synchronized null
                val size = pageSizes.getOrNull(pageIndex) ?: return@synchronized null
                val rotationNow = ViewerPdfMath.normalizeRotation(rotation)
                val safeWidth = targetWidthPx.coerceIn(64, ViewerPdfMath.MAX_RENDER_WIDTH)
                val aspect = ViewerPdfMath.rotatedAspect(size, rotationNow)
                val desiredHeight = (safeWidth / aspect).toInt().coerceAtLeast(1)
                val height =
                    desiredHeight.coerceAtMost(ViewerPdfMath.MAX_RENDER_HEIGHT)
                val width =
                    if (desiredHeight > ViewerPdfMath.MAX_RENDER_HEIGHT) {
                        (height * aspect).toInt().coerceAtLeast(1)
                    } else {
                        safeWidth
                    }
                val scale =
                    if (rotationNow % 180 == 90) {
                        width.toFloat() / size.heightPoints.coerceAtLeast(1f)
                    } else {
                        width.toFloat() / size.widthPoints.coerceAtLeast(1f)
                    }
                val rawWidth =
                    (size.widthPoints.coerceAtLeast(1f) * scale).toInt().coerceIn(1, ViewerPdfMath.MAX_RENDER_WIDTH)
                val rawHeight =
                    (size.heightPoints.coerceAtLeast(1f) * scale).toInt().coerceIn(1, ViewerPdfMath.MAX_RENDER_HEIGHT)
                val raw = Bitmap.createBitmap(rawWidth, rawHeight, Bitmap.Config.ARGB_8888)
                try {
                    core.renderPageBitmap(document, raw, pageIndex, 0, 0, rawWidth, rawHeight, true, false)
                    finishBitmap(raw, rotationNow, night)
                } catch (_: Exception) {
                    raw.recycle()
                    null
                }
            }
        }

    private fun finishBitmap(raw: Bitmap, rotation: Int, night: Boolean): Bitmap {
        val rotated =
            if (rotation == 0) {
                raw
            } else {
                val (outWidth, outHeight) = ViewerPdfMath.rotatedDimensions(raw.width, raw.height, rotation)
                val out = Bitmap.createBitmap(outWidth, outHeight, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(out)
                when (rotation) {
                    90 -> {
                        canvas.translate(outWidth.toFloat(), 0f)
                        canvas.rotate(90f)
                    }
                    180 -> {
                        canvas.translate(outWidth.toFloat(), outHeight.toFloat())
                        canvas.rotate(180f)
                    }
                    270 -> {
                        canvas.translate(0f, outHeight.toFloat())
                        canvas.rotate(270f)
                    }
                }
                canvas.drawBitmap(raw, 0f, 0f, null)
                if (raw !== out) raw.recycle()
                out
            }
        if (!night) return rotated
        val inverted = Bitmap.createBitmap(rotated.width, rotated.height, Bitmap.Config.ARGB_8888)
        val paint =
            Paint().apply {
                colorFilter =
                    ColorMatrixColorFilter(
                        ColorMatrix(
                            floatArrayOf(
                                -1f, 0f, 0f, 0f, 255f,
                                0f, -1f, 0f, 0f, 255f,
                                0f, 0f, -1f, 0f, 255f,
                                0f, 0f, 0f, 1f, 0f,
                            )
                        )
                    )
            }
        Canvas(inverted).drawBitmap(rotated, 0f, 0f, paint)
        rotated.recycle()
        return inverted
    }

    suspend fun pageText(pageIndex: Int): String =
        withContext(Dispatchers.IO) {
            synchronized(lock) {
                if (closed || pageIndex !in 0 until pageCount) return@synchronized ""
                try {
                    val count = core.textPageCountChars(document, pageIndex).coerceAtLeast(0)
                    val bounded = count.coerceAtMost(MAX_TEXT_CHARS)
                    if (bounded == 0) "" else core.textPageGetText(document, pageIndex, 0, bounded).orEmpty()
                } catch (_: Exception) {
                    ""
                }
            }
        }

    suspend fun search(query: String): List<PdfSearchHit> {
        val needle = query.trim()
        if (needle.isEmpty()) return emptyList()
        return withContext(Dispatchers.IO) {
            val hits = mutableListOf<PdfSearchHit>()
            for (page in 0 until pageCount) {
                if (!isActive || hits.size >= MAX_SEARCH_HITS) break
                val text = pageTextInternal(page)
                if (text.isEmpty()) continue
                val at = text.indexOf(needle, ignoreCase = true)
                if (at >= 0) {
                    val start = (at - 36).coerceAtLeast(0)
                    val end = (at + needle.length + 80).coerceAtMost(text.length)
                    hits += PdfSearchHit(page, text.substring(start, end).replace(Regex("\\s+"), " ").trim())
                }
            }
            hits
        }
    }

    private fun pageTextInternal(pageIndex: Int): String =
        synchronized(lock) {
            if (closed || pageIndex !in 0 until pageCount) return@synchronized ""
            try {
                val count = core.textPageCountChars(document, pageIndex).coerceAtLeast(0)
                val bounded = count.coerceAtMost(MAX_TEXT_CHARS)
                if (bounded == 0) "" else core.textPageGetText(document, pageIndex, 0, bounded).orEmpty()
            } catch (_: Exception) {
                ""
            }
        }

    override fun close() {
        val shouldClose =
            synchronized(lock) {
                if (closed) false else {
                    closed = true
                    true
                }
            }
        if (!shouldClose) return
        runCatching { document.close() }
        runCatching { fileDescriptor.close() }
    }

    companion object {
        const val MAX_TEXT_CHARS = 200_000
        const val MAX_SEARCH_HITS = 200

        suspend fun open(
            context: Context,
            rawUri: String,
            password: String?,
        ): PdfOpenResult =
            withContext(Dispatchers.IO) {
                val pfd =
                    try {
                        context.contentResolver.openFileDescriptor(Uri.parse(rawUri), "r")
                    } catch (_: SecurityException) {
                        null
                    } catch (_: FileNotFoundException) {
                        null
                    } catch (_: Exception) {
                        null
                    } ?: return@withContext PdfOpenResult.Failed

                var core: PdfiumCore? = null
                var document: PdfDocument? = null
                try {
                    val pdfium = PdfiumCore(context)
                    core = pdfium
                    val doc = pdfium.newDocument(pfd, password)
                    document = doc
                    val count = pdfium.getPageCount(doc)
                    if (count <= 0) {
                        runCatching { doc.close() }
                        runCatching { pfd.close() }
                        return@withContext PdfOpenResult.Failed
                    }
                    val sizes =
                        (0 until count).map { page ->
                            PdfPageSize(
                                widthPoints = pdfium.getPageWidthPoint(doc, page).coerceAtLeast(1).toFloat(),
                                heightPoints = pdfium.getPageHeightPoint(doc, page).coerceAtLeast(1).toFloat(),
                            )
                        }
                    val meta = runCatching { pdfium.getDocumentMeta(doc) }.getOrNull()
                    val outline =
                        runCatching {
                            flattenBookmarks(
                                pdfium.getTableOfContents(doc),
                                count,
                                0,
                                mutableListOf(),
                            )
                        }.getOrDefault(emptyList())
                    PdfOpenResult.Ready(
                        PdfDocumentSession(
                            core = pdfium,
                            fileDescriptor = pfd,
                            document = doc,
                            pageCount = count,
                            pageSizes = sizes,
                            title = meta?.title?.takeIf { it.isNotBlank() },
                            outlines = outline,
                        )
                    )
                } catch (_: PdfPasswordException) {
                    runCatching { pfd.close() }
                    PdfOpenResult.PasswordRequired(wrong = !password.isNullOrEmpty())
                } catch (_: Exception) {
                    runCatching { document?.close() }
                    runCatching { pfd.close() }
                    PdfOpenResult.Failed
                }
            }

        private fun flattenBookmarks(
            bookmarks: List<PdfDocument.Bookmark>?,
            pageCount: Int,
            depth: Int,
            out: MutableList<PdfOutlineItem>,
        ): List<PdfOutlineItem> {
            if (bookmarks == null || depth > MAX_OUTLINE_DEPTH || out.size >= MAX_OUTLINE_ITEMS) {
                return out
            }
            for (bookmark in bookmarks) {
                if (out.size >= MAX_OUTLINE_ITEMS) break
                val title = bookmark.title?.trim().orEmpty()
                if (title.isNotEmpty()) {
                    out += PdfOutlineItem(
                        title,
                        bookmark.pageIdx.toInt().coerceIn(0, (pageCount - 1).coerceAtLeast(0)),
                        depth,
                    )
                }
                flattenBookmarks(bookmark.children, pageCount, depth + 1, out)
            }
            return out
        }

        private const val MAX_OUTLINE_DEPTH = 8
        private const val MAX_OUTLINE_ITEMS = 500
    }
}

@Composable
fun ViewerPdfPage(
    file: ViewerFile,
    onRetry: () -> Unit,
    chromeVisible: Boolean = true,
    onToggleChrome: () -> Unit = {},
    onFallback: (() -> Unit)? = null,
) {
    if (file.loadError != null) {
        FileLoadError(file = file, onRetry = onRetry)
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboard.current
    var session by remember(file.uri) { mutableStateOf<PdfDocumentSession?>(null) }
    var loading by remember(file.uri) { mutableStateOf(true) }
    var failed by remember(file.uri) { mutableStateOf(false) }
    var pageFallback by remember(file.uri) { mutableStateOf(false) }
    var passwordRequired by remember(file.uri) { mutableStateOf(false) }
    var passwordWrong by remember(file.uri) { mutableStateOf(false) }
    var password by remember(file.uri) { mutableStateOf("") }
    var submittedPassword by remember(file.uri) { mutableStateOf<String?>(null) }
    var openAttempt by remember(file.uri) { mutableStateOf(0) }

    // A failed PDFium open or page hands the file to the isolated offline
    // PDF.js renderer automatically; the button below stays as a second path.
    LaunchedEffect(failed, pageFallback) {
        if ((failed || pageFallback) && onFallback != null) {
            delay(250)
            onFallback()
        }
    }

    LaunchedEffect(file.uri, submittedPassword, openAttempt) {
        loading = true
        failed = false
        val result = PdfDocumentSession.open(context, file.uri, submittedPassword)
        loading = false
        when (result) {
            is PdfOpenResult.Ready -> {
                session = result.session
                passwordRequired = false
                passwordWrong = false
            }
            is PdfOpenResult.PasswordRequired -> {
                passwordRequired = true
                passwordWrong = result.wrong
            }
            PdfOpenResult.Failed -> {
                failed = true
                passwordRequired = false
            }
        }
    }

    DisposableEffect(session) {
        val current = session
        onDispose {
            if (current != null) {
                kotlinx.coroutines.CoroutineScope(Dispatchers.IO).launch { current.close() }
            }
        }
    }

    when {
        loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator()
                Spacer(Modifier.height(10.dp))
                Text(vstr(R.string.viewer_loading), style = MaterialTheme.typography.bodySmall)
            }
        }
        passwordRequired -> PdfPasswordPrompt(
            password = password,
            onPasswordChange = {
                password = it
                passwordWrong = false
            },
            wrong = passwordWrong,
            onSubmit = {
                submittedPassword = password
                openAttempt += 1
            },
        )
        failed -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                Text(
                    text = vstr(R.string.viewer_unable_title),
                    style = MaterialTheme.typography.titleMedium,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = vstr(R.string.viewer_pdf_failed_body),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                )
                Spacer(Modifier.height(16.dp))
                Button(onClick = { openAttempt += 1 }) { Text(vstr(R.string.viewer_retry)) }
                if (onFallback != null) {
                    Spacer(Modifier.height(6.dp))
                    TextButton(onClick = onFallback) {
                        Text(vstr(R.string.viewer_pdf_fallback))
                    }
                }
            }
        }
        else -> {
            val ready = session
            if (ready != null) {
                PdfDocumentContent(
                    session = ready,
                    file = file,
                    clipboard = clipboard,
                    scope = scope,
                    chromeVisible = chromeVisible,
                    onToggleChrome = onToggleChrome,
                    onFallback = onFallback,
                    onPageFailed = { pageFallback = true },
                )
            } else {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            }
        }
    }
}

@Composable
private fun PdfPasswordPrompt(
    password: String,
    onPasswordChange: (String) -> Unit,
    wrong: Boolean,
    onSubmit: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = vstr(R.string.viewer_pdf_password_title),
            style = MaterialTheme.typography.titleMedium,
        )
        Spacer(Modifier.height(14.dp))
        OutlinedTextField(
            value = password,
            onValueChange = onPasswordChange,
            label = { Text(vstr(R.string.viewer_pdf_password_hint)) },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth(),
        )
        if (wrong) {
            Spacer(Modifier.height(6.dp))
            Text(
                text = vstr(R.string.viewer_pdf_password_wrong),
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        Spacer(Modifier.height(14.dp))
        Button(onClick = onSubmit) { Text(vstr(R.string.viewer_pdf_open)) }
    }
}

@Composable
private fun PdfDocumentContent(
    session: PdfDocumentSession,
    file: ViewerFile,
    clipboard: androidx.compose.ui.platform.Clipboard,
    scope: kotlinx.coroutines.CoroutineScope,
    chromeVisible: Boolean,
    onToggleChrome: () -> Unit,
    onFallback: (() -> Unit)? = null,
    onPageFailed: () -> Unit = {},
) {
    val configuration = LocalConfiguration.current
    val landscape = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
    var currentPage by remember(session) { mutableStateOf(0) }
    var continuous by remember(session) { mutableStateOf(true) }
    var fitPage by remember(session) { mutableStateOf(landscape) }
    var explicitFit by remember(session) { mutableStateOf(false) }
    var zoom by remember(session) { mutableStateOf(1f) }
    var rotation by remember(session) { mutableStateOf(0) }
    var night by remember(session) { mutableStateOf(false) }
    var outlineOpen by remember { mutableStateOf(false) }
    var thumbOpen by remember { mutableStateOf(false) }
    var searchOpen by remember { mutableStateOf(false) }
    var jumpOpen by remember { mutableStateOf(false) }
    var textOpen by remember { mutableStateOf(false) }
    var toolsOpen by remember { mutableStateOf(false) }
    var pageText by remember { mutableStateOf("") }
    var pageTextLoading by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var searchQuery by remember { mutableStateOf("") }
    var searchResults by remember { mutableStateOf<List<PdfSearchHit>?>(null) }
    var searching by remember { mutableStateOf(false) }
    var jumpPage by remember { mutableStateOf((currentPage + 1).toString()) }

    val listState = rememberLazyListState()
    val density = LocalDensity.current
    val focusRequester = remember(session) { FocusRequester() }

    fun jumpToPage(page: Int) {
        val safe = page.coerceIn(0, (session.pageCount - 1).coerceAtLeast(0))
        currentPage = safe
        scope.launch { listState.scrollToItem(safe) }
    }

    LaunchedEffect(session) {
        runCatching { focusRequester.requestFocus() }
    }

    LaunchedEffect(session, landscape) {
        if (!explicitFit) {
            fitPage = landscape
            zoom = 1f
        }
    }

    LaunchedEffect(continuous, session) {
        if (continuous) {
            snapshotFlow { listState.firstVisibleItemIndex }
                .distinctUntilChanged()
                .collect { currentPage = it.coerceIn(0, session.pageCount - 1) }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .focusRequester(focusRequester)
            .focusable()
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (event.key) {
                    Key.Equals -> {
                        zoom = (zoom + 0.25f).coerceAtMost(3f)
                        true
                    }
                    Key.Minus -> {
                        zoom = (zoom - 0.25f).coerceAtLeast(0.5f)
                        true
                    }
                    Key.PageDown, Key.DirectionRight -> {
                        jumpToPage(currentPage + 1)
                        true
                    }
                    Key.PageUp, Key.DirectionLeft -> {
                        jumpToPage(currentPage - 1)
                        true
                    }
                    else -> false
                }
            },
    ) {
        if (chromeVisible) {
            Surface(
                color = MaterialTheme.colorScheme.background,
                tonalElevation = 1.dp,
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val previousLabel = vstr(R.string.viewer_previous)
                    val nextLabel = vstr(R.string.viewer_next)
                    val zoomOutLabel = vstr(R.string.viewer_pdf_zoom_out)
                    val zoomInLabel = vstr(R.string.viewer_pdf_zoom_in)
                    IconButton(
                        onClick = { jumpToPage(currentPage - 1) },
                        enabled = currentPage > 0,
                    ) {
                        Text(
                            text = "\u2039",
                            modifier = Modifier.semantics { contentDescription = previousLabel },
                        )
                    }
                    Text(
                        text = vstr(
                            R.string.viewer_pdf_page,
                            (currentPage + 1).toString(),
                            session.pageCount.toString(),
                        ),
                        style = MaterialTheme.typography.labelMedium,
                        maxLines = 1,
                        softWrap = false,
                    )
                    IconButton(
                        onClick = { jumpToPage(currentPage + 1) },
                        enabled = currentPage < session.pageCount - 1,
                    ) {
                        Text(
                            text = "\u203a",
                            modifier = Modifier.semantics { contentDescription = nextLabel },
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    IconButton(onClick = { zoom = (zoom - 0.25f).coerceAtLeast(0.5f) }) {
                        Text(
                            text = "\u2212",
                            modifier = Modifier.semantics { contentDescription = zoomOutLabel },
                        )
                    }
                    IconButton(onClick = { zoom = (zoom + 0.25f).coerceAtMost(3f) }) {
                        Text(
                            text = "+",
                            modifier = Modifier.semantics { contentDescription = zoomInLabel },
                        )
                    }
                    TextButton(
                        onClick = { toolsOpen = true },
                        contentPadding = PaddingValues(horizontal = 6.dp),
                    ) {
                        Text(vstr(R.string.viewer_more), maxLines = 1, softWrap = false)
                    }
                }
            }
        }

        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .background(
                    if (night) Color(0xFF111111) else MaterialTheme.colorScheme.surfaceVariant
                )
                .pointerInput(session) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        while (true) {
                            val event = awaitPointerEvent()
                            val pressed = event.changes.filter { it.pressed }
                            if (pressed.size >= 2) {
                                val next = (zoom * event.calculateZoom()).coerceIn(0.5f, 3f)
                                if (next != zoom) zoom = next
                                pressed.forEach { it.consume() }
                            }
                            if (event.changes.none { it.pressed }) break
                        }
                    }
                }
                .pointerInput(chromeVisible) {
                    detectTapGestures(onTap = { onToggleChrome() })
                },
        ) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val containerWidthPx = with(density) { maxWidth.toPx() }.toInt().coerceAtLeast(1)
                val containerHeightPx = with(density) { maxHeight.toPx() }.toInt().coerceAtLeast(1)
                fun pageWidthPx(page: Int): Int {
                    val aspect = ViewerPdfMath.rotatedAspect(session.pageSizes[page], rotation)
                    val requested =
                        if (fitPage) {
                            ViewerPdfMath.fitPageWidthPx(
                                containerWidthPx,
                                containerHeightPx,
                                aspect,
                                zoom,
                            )
                        } else {
                            (containerWidthPx * zoom).toInt().coerceAtLeast(1)
                        }
                    val maxByHeight =
                        (ViewerPdfMath.MAX_RENDER_HEIGHT * aspect).toInt().coerceAtLeast(1)
                    return requested.coerceIn(
                        1,
                        minOf(ViewerPdfMath.MAX_RENDER_WIDTH, maxByHeight),
                    )
                }
                if (continuous) {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxSize(),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        items(session.pageCount) { page ->
                            val pageWidth = pageWidthPx(page)
                            val widthDp = with(density) { pageWidth.toDp() }
                            Box(
                                modifier = Modifier.fillMaxWidth(),
                                contentAlignment = Alignment.Center,
                            ) {
                                PdfPageImage(
                                    session = session,
                                    page = page,
                                    widthPx = pageWidth,
                                    rotation = rotation,
                                    night = night,
                                    modifier = Modifier.width(widthDp).padding(vertical = 4.dp),
                                    onFailed = onPageFailed,
                                    onFallback = onFallback,
                                )
                            }
                        }
                    }
                } else {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) {
                        val pageWidth = pageWidthPx(currentPage)
                        val widthDp = with(density) { pageWidth.toDp() }
                        PdfPageImage(
                            session = session,
                            page = currentPage,
                            widthPx = pageWidth,
                            rotation = rotation,
                            night = night,
                            modifier = Modifier.width(widthDp).padding(horizontal = 4.dp),
                            onFailed = onPageFailed,
                            onFallback = onFallback,
                        )
                    }
                }
            }
        }
    }

    if (toolsOpen) {
        AlertDialog(
            onDismissRequest = { toolsOpen = false },
            title = { Text(vstr(R.string.viewer_more)) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    TextButton(onClick = { toolsOpen = false; continuous = !continuous }) {
                        Text(
                            vstr(
                                if (continuous) R.string.viewer_pdf_continuous
                                else R.string.viewer_pdf_single
                            )
                        )
                    }
                    TextButton(
                        onClick = {
                            toolsOpen = false
                            explicitFit = true
                            fitPage = !fitPage
                            zoom = 1f
                        }
                    ) {
                        Text(
                            vstr(
                                // The menu names the action, not the current mode.
                                if (fitPage) R.string.viewer_pdf_fit_width
                                else R.string.viewer_pdf_fit_page
                            )
                        )
                    }
                    TextButton(onClick = { toolsOpen = false; rotation = (rotation + 90) % 360 }) {
                        Text(vstr(R.string.viewer_pdf_rotate))
                    }
                    TextButton(onClick = { toolsOpen = false; night = !night }) {
                        Text(vstr(if (night) R.string.viewer_pdf_day else R.string.viewer_pdf_night))
                    }
                    TextButton(onClick = { toolsOpen = false; outlineOpen = true }) {
                        Text(vstr(R.string.viewer_pdf_outline))
                    }
                    TextButton(onClick = { toolsOpen = false; thumbOpen = true }) {
                        Text(vstr(R.string.viewer_pdf_thumbnails))
                    }
                    TextButton(onClick = { toolsOpen = false; searchOpen = true }) {
                        Text(vstr(R.string.viewer_pdf_search))
                    }
                    TextButton(
                        onClick = {
                            toolsOpen = false
                            jumpPage = (currentPage + 1).toString()
                            jumpOpen = true
                        }
                    ) {
                        Text(vstr(R.string.viewer_pdf_jump))
                    }
                    TextButton(
                        onClick = {
                            toolsOpen = false
                            textOpen = true
                            pageTextLoading = true
                            copied = false
                            scope.launch {
                                pageText = session.pageText(currentPage)
                                pageTextLoading = false
                            }
                        }
                    ) {
                        Text(vstr(R.string.viewer_pdf_text))
                    }
                    if (onFallback != null) {
                        TextButton(onClick = { toolsOpen = false; onFallback() }) {
                            Text(vstr(R.string.viewer_pdf_fallback))
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { toolsOpen = false }) { Text(vstr(R.string.viewer_close)) }
            },
        )
    }

    if (outlineOpen) {
        AlertDialog(
            onDismissRequest = { outlineOpen = false },
            title = { Text(vstr(R.string.viewer_pdf_outline)) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    if (session.outlines.isEmpty()) {
                        Text(vstr(R.string.viewer_pdf_outline_empty))
                    } else {
                        for (item in session.outlines) {
                            TextButton(
                                onClick = {
                                    jumpToPage(item.pageIndex)
                                    outlineOpen = false
                                },
                                modifier = Modifier.padding(start = (item.depth * 12).dp),
                            ) {
                                Text(
                                    vstr(
                                        R.string.viewer_pdf_outline_item,
                                        item.title,
                                        (item.pageIndex + 1).toString(),
                                    )
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { outlineOpen = false }) { Text(vstr(R.string.viewer_close)) }
            },
        )
    }

    if (jumpOpen) {
        AlertDialog(
            onDismissRequest = { jumpOpen = false },
            title = { Text(vstr(R.string.viewer_pdf_jump)) },
            text = {
                OutlinedTextField(
                    value = jumpPage,
                    onValueChange = { value -> jumpPage = value.filter { it.isDigit() }.take(6) },
                    label = { Text(vstr(R.string.viewer_pdf_page_number)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth(),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val parsed = jumpPage.toIntOrNull()
                        if (parsed != null) jumpToPage(parsed - 1)
                        jumpOpen = false
                    }
                ) { Text(vstr(R.string.viewer_pdf_go)) }
            },
            dismissButton = {
                TextButton(onClick = { jumpOpen = false }) { Text(vstr(R.string.viewer_cancel)) }
            },
        )
    }

    if (searchOpen) {
        AlertDialog(
            onDismissRequest = { searchOpen = false },
            title = { Text(vstr(R.string.viewer_pdf_search)) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    OutlinedTextField(
                        value = searchQuery,
                        onValueChange = { searchQuery = it },
                        label = { Text(vstr(R.string.viewer_pdf_search_hint)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Button(
                            onClick = {
                                scope.launch {
                                    searching = true
                                    searchResults = session.search(searchQuery)
                                    searching = false
                                }
                            },
                            enabled = searchQuery.isNotBlank() && !searching,
                        ) { Text(vstr(R.string.viewer_pdf_search)) }
                        if (searching) {
                            Spacer(Modifier.width(10.dp))
                            CircularProgressIndicator(Modifier.height(22.dp).width(22.dp))
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    val results = searchResults
                    if (results != null && results.isEmpty()) {
                        Text(vstr(R.string.viewer_pdf_search_empty))
                    } else if (results != null) {
                        Text(
                            text = vstr(R.string.viewer_pdf_search_results, results.size.toString()),
                            style = MaterialTheme.typography.labelMedium,
                        )
                        for (hit in results) {
                            TextButton(
                                onClick = {
                                    jumpToPage(hit.pageIndex)
                                    searchOpen = false
                                },
                            ) {
                                Text(
                                    vstr(
                                        R.string.viewer_pdf_search_result_item,
                                        (hit.pageIndex + 1).toString(),
                                        hit.snippet,
                                    )
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { searchOpen = false }) { Text(vstr(R.string.viewer_close)) }
            },
        )
    }

    if (textOpen) {
        AlertDialog(
            onDismissRequest = { textOpen = false },
            title = { Text(vstr(R.string.viewer_pdf_text)) },
            text = {
                Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                    if (pageTextLoading) {
                        CircularProgressIndicator()
                    } else if (pageText.isBlank()) {
                        Text(vstr(R.string.viewer_pdf_no_text))
                    } else {
                        SelectionContainer {
                            Text(
                                text = pageText,
                                style = TextStyle(
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 13.sp,
                                    lineHeight = 20.sp,
                                ),
                            )
                        }
                    }
                }
            },
            confirmButton = {
                Row {
                    TextButton(
                        onClick = {
                            scope.launch {
                                clipboard.setClipEntry(
                                    ClipEntry(ClipData.newPlainText(null, pageText))
                                )
                                copied = true
                            }
                        },
                        enabled = pageText.isNotBlank(),
                    ) {
                        Text(if (copied) vstr(R.string.viewer_copied) else vstr(R.string.viewer_pdf_copy_page))
                    }
                    TextButton(onClick = { textOpen = false }) { Text(vstr(R.string.viewer_close)) }
                }
            },
        )
    }

    if (thumbOpen) {
        AlertDialog(
            onDismissRequest = { thumbOpen = false },
            title = { Text(vstr(R.string.viewer_pdf_thumbnails)) },
            text = {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(3),
                    modifier = Modifier.heightIn(max = 380.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(session.pageCount) { page ->
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.clickable {
                                jumpToPage(page)
                                thumbOpen = false
                            },
                        ) {
                            PdfPageImage(
                                session = session,
                                page = page,
                                widthPx = 180,
                                rotation = 0,
                                night = false,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Text(
                                text = (page + 1).toString(),
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { thumbOpen = false }) { Text(vstr(R.string.viewer_close)) }
            },
        )
    }
}

@Composable
private fun PdfPageImage(
    session: PdfDocumentSession,
    page: Int,
    widthPx: Int,
    rotation: Int,
    night: Boolean,
    modifier: Modifier = Modifier,
    onFailed: () -> Unit = {},
    onFallback: (() -> Unit)? = null,
) {
    var bitmap by remember(session, page, rotation, night) { mutableStateOf<Bitmap?>(null) }
    var failed by remember(session, page, rotation, night) { mutableStateOf(false) }
    var retryKey by remember(session, page, rotation, night) { mutableStateOf(0) }
    LaunchedEffect(session, page, widthPx, rotation, night, retryKey) {
        // Keep the previous page visible while pinch gestures settle, then
        // render the final width once instead of flashing the loading state.
        if (bitmap != null) delay(90)
        val rendered = session.renderPage(page, widthPx, rotation, night)
        if (rendered == null) {
            failed = true
            onFailed()
        } else {
            failed = false
            bitmap = rendered
        }
    }
    DisposableEffect(bitmap) {
        val held = bitmap
        onDispose {
            if (held != null && !held.isRecycled) held.recycle()
        }
    }
    val current = bitmap
    if (current != null && !failed) {
        Image(
            bitmap = current.asImageBitmap(),
            contentDescription = vstr(R.string.viewer_pdf_page, (page + 1).toString(), session.pageCount.toString()),
            modifier = modifier,
        )
    } else if (failed) {
        Box(
            modifier = modifier.height(240.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    text = vstr(R.string.viewer_pdf_page_failed),
                    style = MaterialTheme.typography.bodySmall,
                )
                Row {
                    TextButton(
                        onClick = {
                            failed = false
                            retryKey += 1
                        }
                    ) { Text(vstr(R.string.viewer_retry)) }
                    if (onFallback != null) {
                        TextButton(onClick = onFallback) {
                            Text(vstr(R.string.viewer_pdf_fallback))
                        }
                    }
                }
            }
        }
    } else {
        Box(
            modifier = modifier.height(240.dp),
            contentAlignment = Alignment.Center,
        ) {
            CircularProgressIndicator()
        }
    }
}
