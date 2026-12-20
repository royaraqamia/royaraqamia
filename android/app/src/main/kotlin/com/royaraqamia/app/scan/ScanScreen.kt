package com.royaraqamia.app.scan

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.SurfaceTexture
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.TextureView
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.royaraqamia.app.contracts.ApiResult
import com.royaraqamia.app.theme.LocalRoySpacing
import com.royaraqamia.app.theme.LocalRoyTypeScale
import com.royaraqamia.app.theme.Recipes
import com.royaraqamia.app.theme.RoyColors
import com.royaraqamia.app.theme.RoyShape
import com.royaraqamia.app.ui.vectors.LucideVectors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Where `/scan` has got to. The camera is open only in [Starting] and [Scanning]. */
internal enum class ScanStatus {
    Idle,
    Starting,
    Scanning,
    Result,
}

/**
 * The site's `/scan` as a screen (#932).
 *
 * The Scanner's work is the camera: a permission the visitor grants, a preview,
 * and a decode that happens on the device. No frame and no uploaded picture is
 * ever sent anywhere (ADR-0034); the only destination a result leads to is the
 * page's own — a link opens in the platform browser, and one of our
 * `/verify/<code>` links opens the certificate screen.
 *
 * A visitor with no camera, or one who refuses the permission, gets the page's
 * sentence and the upload picker rather than a black rectangle. The picker reads
 * the chosen picture through the same decoder, so the no-camera path is a real
 * way to scan rather than an apology.
 *
 * The port is drawn and switched off until the visual gate passes (ADR-0117),
 * so the shell still hands `/scan` to the document in the meantime. That is also
 * why this screen's words are still the page's inline ones: the pair lands with
 * the gate slice that can measure both drawings.
 */
@Composable
fun ScanScreen(
    siteUrl: String,
    repository: ScanHistoryRepository,
    signedIn: Boolean,
    modifier: Modifier = Modifier,
    onOpenRoute: (String) -> Unit = {},
    onOpenExternal: (String) -> Unit = {},
    onCopy: (String) -> Unit = {},
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val main = remember { Handler(Looper.getMainLooper()) }
    val controller = remember { mutableStateOf<ScanCameraController?>(null) }
    val accepted = remember { AtomicBoolean(false) }
    // Each camera session gets a token, so a frame callback that outlives its
    // session (a stop, a rescan) cannot paint a result from the session before.
    val generation = remember { AtomicInteger(0) }

    val hasCamera =
        remember(context) {
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
        }
    var granted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                PackageManager.PERMISSION_GRANTED
        )
    }
    var status by remember { mutableStateOf(ScanStatus.Idle) }
    var message by remember { mutableStateOf<String?>(null) }
    var hit by remember { mutableStateOf<ScanHit?>(null) }
    var busy by remember { mutableStateOf(false) }
    var torchAvailable by remember { mutableStateOf(false) }
    var torchOn by remember { mutableStateOf(false) }
    var facingBack by remember { mutableStateOf(true) }

    // The history section's own state (ADR-0205). The server owns the dedupe, the
    // count and the day, so a successful write is answered by reading the list
    // again rather than by adding a row here.
    var historyEntries by remember { mutableStateOf<List<ScanHistoryEntry>>(emptyList()) }
    var historyLoading by remember { mutableStateOf(false) }
    var historyFailed by remember { mutableStateOf(false) }
    var historyConfirming by remember { mutableStateOf(false) }
    var historyNotice by remember { mutableStateOf<String?>(null) }
    var historyToken by remember { mutableStateOf(0) }

    LaunchedEffect(signedIn, historyToken) {
        if (!signedIn) {
            historyEntries = emptyList()
            historyFailed = false
            historyLoading = false
            return@LaunchedEffect
        }

        historyLoading = true
        historyNotice = null
        when (val answer = repository.read()) {
            is ApiResult.Success -> {
                historyEntries = answer.value
                historyFailed = false
            }
            is ApiResult.Failure -> historyFailed = true
        }
        historyLoading = false
    }

    fun clearHistory() {
        scope.launch {
            when (repository.clear()) {
                is ApiResult.Success -> {
                    historyEntries = emptyList()
                    historyNotice = ScanHistoryCopy.CLEARED
                    historyFailed = false
                }
                is ApiResult.Failure -> historyFailed = true
            }
            historyConfirming = false
        }
    }

    fun releaseCamera() {
        generation.incrementAndGet()
        controller.value?.stop()
        controller.value = null
        torchAvailable = false
        torchOn = false
    }

    fun stopCamera() {
        releaseCamera()
        if (status != ScanStatus.Result) status = ScanStatus.Idle
    }

    fun accept(code: ScanHit, fromCamera: Boolean = false) {
        // A frame that was already decoding when the visitor stopped cannot
        // become the result of a session that is over.
        if (fromCamera && status != ScanStatus.Starting && status != ScanStatus.Scanning) return
        if (!accepted.compareAndSet(false, true)) return
        releaseCamera()
        message = null
        hit = code
        status = ScanStatus.Result

        // A signed-in member's scan also becomes a summary row (ADR-0205). The
        // summary is built here, on the device: the payload has no field to travel
        // in, and a history that failed to save must not turn a good scan into an
        // error the visitor has to read.
        if (signedIn) {
            val summary = ScanHistorySummary.of(ScanClassifier.classify(code.rawValue), code.format)
            scope.launch {
                if (repository.record(summary) is ApiResult.Success) historyToken++
            }
        }
    }

    val permission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { result ->
            granted = result
            if (result) {
                accepted.set(false)
                generation.incrementAndGet()
                hit = null
                message = null
                status = ScanStatus.Starting
            } else {
                status = ScanStatus.Idle
                message = ScanCopy.PERMISSION_DENIED_APP
            }
        }

    /** Starts the preview, asking for the permission first when it is not held. */
    fun startScanning() {
        message = null
        if (!hasCamera) {
            message = ScanCopy.NO_CAMERA
            status = ScanStatus.Idle
            return
        }
        if (!granted) {
            permission.launch(Manifest.permission.CAMERA)
            return
        }
        accepted.set(false)
        generation.incrementAndGet()
        hit = null
        status = ScanStatus.Starting
    }

    val picture =
        rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            scope.launch {
                busy = true
                message = null
                stopCamera()
                val answer = withContext(Dispatchers.IO) { decodePicture(context, uri) }
                busy = false
                when (answer) {
                    PictureAnswer.NotAnImage -> message = ScanCopy.NOT_AN_IMAGE
                    null -> message = ScanCopy.NO_CODE_IN_IMAGE
                    is PictureAnswer.Found -> accept(answer.hit)
                }
            }
        }

    DisposableEffect(Unit) {
        onDispose {
            generation.incrementAndGet()
            controller.value?.stop()
            controller.value = null
        }
    }

    // A backgrounded app is not a camera session. Stop the preview as soon as
    // the screen leaves the foreground; the visitor restarts it on return.
    val lifecycleOwner = LocalLifecycleOwner.current
    val currentStatus = rememberUpdatedState(status)
    DisposableEffect(lifecycleOwner) {
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP) {
                    val now = currentStatus.value
                    if (now == ScanStatus.Starting || now == ScanStatus.Scanning) {
                        stopCamera()
                    }
                }
            }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val historyState =
        when {
            !signedIn -> ScanHistoryUiState.SignedOut
            historyLoading && historyEntries.isEmpty() -> ScanHistoryUiState.Loading
            historyFailed -> ScanHistoryUiState.Failed
            historyEntries.isEmpty() -> ScanHistoryUiState.Empty(historyNotice)
            else -> ScanHistoryUiState.Ready(historyEntries, historyConfirming)
        }

    ScanView(
        state =
            ScanViewState(
                status = status,
                message = message,
                hit = hit,
                busy = busy,
                hasCamera = hasCamera,
                torchAvailable = torchAvailable,
                torchOn = torchOn,
                history = historyState,
            ),
        siteUrl = siteUrl,
        onStart = ::startScanning,
        onStop = ::stopCamera,
        onTorch = {
            val next = !torchOn
            val active = controller.value
            if (active == null) {
                torchOn = false
            } else {
                torchOn = next
                active.setTorch(next) { applied ->
                    if (!applied) {
                        torchOn = false
                        torchAvailable = false
                    }
                }
            }
        },
        onUpload = { picture.launch("image/*") },
        onRescan = ::startScanning,
        onCopy = onCopy,
        onOpenRoute = onOpenRoute,
        onOpenExternal = onOpenExternal,
        onHistoryRetry = { historyToken++ },
        onHistoryAskClear = { historyConfirming = true },
        onHistoryClear = ::clearHistory,
        onHistoryCancel = { historyConfirming = false },
        modifier = modifier,
        onFlip = {
            facingBack = !facingBack
            stopCamera()
            startScanning()
        },
        cameraPreview = {
            key(facingBack) {
                CameraPreview(
                    controller = controller,
                    generation = generation,
                    facingBack = facingBack,
                    onReady = {
                        main.post {
                            if (controller.value != null && status == ScanStatus.Starting) {
                                status = ScanStatus.Scanning
                            }
                        }
                    },
                    onFailure = {
                        main.post {
                            if (controller.value != null) {
                                stopCamera()
                                message = ScanCopy.CAMERA_FAILED
                            }
                        }
                    },
                    onTorchAvailable = { available -> main.post { torchAvailable = available } },
                    onFrame = { luma, width, height ->
                        val found = ScanDecoder.decodeLuminance(luma, width, height)
                        if (found != null) main.post { accept(found, fromCamera = true) }
                    },
                )
            }
        },
    )
}

/** What the scanner is drawing, with the camera's own state lifted out of it. */
internal data class ScanViewState(
    val status: ScanStatus,
    val message: String?,
    val hit: ScanHit?,
    val busy: Boolean,
    val hasCamera: Boolean,
    val torchAvailable: Boolean,
    val torchOn: Boolean,
    val history: ScanHistoryUiState = ScanHistoryUiState.SignedOut,
)

/**
 * The scanner's drawing, without the camera (#1344, ADR-0118).
 *
 * The screen holds the permission, the preview and the decode; this takes the
 * state those produce and draws it, so the visual test can compose `at-rest`,
 * `denied` and `result` from a fake camera without a device. The live preview is a
 * slot because neither client can record a MediaStream as evidence: the test
 * passes nothing, and the shipping screen passes the same [CameraPreview] it
 * always drew.
 */
@Composable
internal fun ScanView(
    state: ScanViewState,
    siteUrl: String,
    onStart: () -> Unit,
    onStop: () -> Unit,
    onTorch: () -> Unit,
    onUpload: () -> Unit,
    onRescan: () -> Unit,
    onOpenRoute: (String) -> Unit,
    onOpenExternal: (String) -> Unit,
    onCopy: (String) -> Unit,
    onHistoryRetry: () -> Unit = {},
    onHistoryAskClear: () -> Unit = {},
    onHistoryClear: () -> Unit = {},
    onHistoryCancel: () -> Unit = {},
    modifier: Modifier = Modifier,
    onFlip: () -> Unit = {},
    cameraPreview: @Composable () -> Unit = {},
) {
    val spacing = LocalRoySpacing.current
    val type = LocalRoyTypeScale.current
    val status = state.status
    val scanning = status == ScanStatus.Scanning

    // The one block both branches draw, so a result never hides the history it
    // just wrote (ADR-0205).
    val history: @Composable () -> Unit = {
        ScanHistorySection(
            state = state.history,
            onRetry = onHistoryRetry,
            onAskClear = onHistoryAskClear,
            onClear = onHistoryClear,
            onCancel = onHistoryCancel,
        )
    }

    Column(
        modifier =
            modifier
                .fillMaxSize()
                .background(RoyColors.background)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = spacing.containerPadding, vertical = ScanMetrics.pageTop),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(ScanMetrics.titleToCard),
    ) {
        Text(
            text = ScanCopy.TITLE,
            style =
                type.h1.copy(
                    fontSize = ScanMetrics.titleSize,
                    lineHeight = ScanMetrics.titleLineHeight,
                    fontWeight = ScanMetrics.titleWeight,
                ),
            color = RoyColors.foreground,
            textAlign = TextAlign.Center,
            modifier =
                Modifier.fillMaxWidth()
                    .height(ScanMetrics.titleHeight)
                    .testTag(ScanMetrics.TITLE)
                    .semantics { heading() },
        )

        val current = state.hit
        if (current != null) {
            ScanResultCard(
                hit = current,
                siteUrl = siteUrl,
                onOpenRoute = onOpenRoute,
                onOpenExternal = onOpenExternal,
                onCopy = onCopy,
                onRescan = onRescan,
            )
            history()
            return@Column
        }

        Card(
            modifier = Modifier.fillMaxWidth().testTag(ScanMetrics.CARD),
            shape = Recipes.Card.radius,
            colors = CardDefaults.cardColors(containerColor = Recipes.Card.container),
            border = Recipes.Card.border,
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(ScanMetrics.cardPadding),
                verticalArrangement = Arrangement.spacedBy(ScanMetrics.cardGap),
            ) {
                Box(
                    modifier =
                        Modifier.fillMaxWidth()
                            .aspectRatio(4f / 3f)
                            .clip(RoundedCornerShape(ScanMetrics.viewfinderRadius))
                            .background(Color.Black.copy(alpha = 0.9f))
                            .testTag(ScanMetrics.VIEWFINDER),
                    contentAlignment = Alignment.Center,
                ) {
                    if (status == ScanStatus.Starting || status == ScanStatus.Scanning) {
                        cameraPreview()
                    }

                    if (status == ScanStatus.Scanning) {
                        Box(
                            modifier =
                                Modifier.fillMaxWidth(0.86f)
                                    .aspectRatio(1f)
                                    .border(
                                        2.dp,
                                        Color.White.copy(alpha = 0.7f),
                                        RoundedCornerShape(16.dp),
                                    )
                        )
                    }

                    if (status != ScanStatus.Scanning) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement =
                                Arrangement.spacedBy(ScanMetrics.glyphToButton),
                        ) {
                            Icon(
                                imageVector = LucideVectors.ScanBarcode,
                                contentDescription = null,
                                tint = Color.White.copy(alpha = 0.8f),
                                modifier = Modifier.size(48.dp),
                            )
                            if (state.hasCamera) {
                                Button(
                                    onClick = onStart,
                                    enabled = !state.busy,
                                    modifier =
                                        Modifier.height(ScanMetrics.buttonHeight)
                                            .testTag(ScanMetrics.START),
                                    shape = RoyShape.pill,
                                    contentPadding = PaddingValues(horizontal = 24.dp),
                                    colors =
                                        ButtonDefaults.buttonColors(
                                            containerColor = RoyColors.primary,
                                            contentColor = RoyColors.primaryForeground,
                                        ),
                                ) {
                                    if (status == ScanStatus.Starting) {
                                        ScanSpinner(
                                            size = 18.dp,
                                            tint = RoyColors.primaryForeground,
                                        )
                                    } else {
                                        Icon(
                                            imageVector = LucideVectors.Camera,
                                            contentDescription = null,
                                            modifier = Modifier.size(Recipes.Glyph.sm),
                                        )
                                    }
                                    Text(
                                        text =
                                            if (status == ScanStatus.Starting) {
                                                ScanCopy.STARTING
                                            } else {
                                                ScanCopy.START
                                            },
                                        style =
                                            type.body.copy(fontWeight = FontWeight.Bold),
                                        modifier = Modifier.padding(start = 10.dp),
                                    )
                                }
                            } else {
                                Text(
                                    text = ScanCopy.NO_CAMERA,
                                    style = type.xs.copy(lineHeight = 16.sp),
                                    color = Color.White.copy(alpha = 0.8f),
                                    textAlign = TextAlign.Center,
                                    modifier = Modifier.padding(horizontal = 16.dp),
                                )
                            }
                        }
                    } else {
                        Row(
                            modifier =
                                Modifier.align(Alignment.BottomCenter)
                                    .fillMaxWidth()
                                    .background(
                                        Brush.verticalGradient(
                                            listOf(Color.Transparent, Color.Black.copy(alpha = 0.75f))
                                        )
                                    )
                                    .padding(12.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = ScanCopy.SCANNING_HINT,
                                style = type.xs.copy(lineHeight = 16.sp),
                                color = Color.White.copy(alpha = 0.8f),
                            )
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                TextButton(onClick = onFlip) {
                                    Icon(
                                        imageVector = LucideVectors.RefreshCw,
                                        contentDescription = ScanCopy.FLIP_CAMERA,
                                        modifier = Modifier.size(Recipes.Glyph.sm),
                                    )
                                }
                                if (state.torchAvailable) {
                                    TextButton(onClick = onTorch) {
                                        Icon(
                                            imageVector =
                                                if (state.torchOn) LucideVectors.FlashlightOff
                                                else LucideVectors.Flashlight,
                                            contentDescription = null,
                                            modifier = Modifier.size(Recipes.Glyph.sm),
                                        )
                                        Text(
                                            text =
                                                if (state.torchOn) {
                                                    ScanCopy.TORCH_OFF
                                                } else {
                                                    ScanCopy.TORCH_ON
                                                },
                                            modifier = Modifier.padding(start = 6.dp),
                                        )
                                    }
                                }
                                OutlinedButton(onClick = onStop) {
                                    Icon(
                                        imageVector = LucideVectors.Square,
                                        contentDescription = null,
                                        modifier = Modifier.size(Recipes.Glyph.sm),
                                    )
                                    Text(ScanCopy.STOP, modifier = Modifier.padding(start = 6.dp))
                                }
                            }
                        }
                    }
                }

                state.message?.let {
                    Notice(
                        it,
                        destructive = true,
                        icon = false,
                        modifier = Modifier.testTag(ScanMetrics.NOTICE),
                    )
                }

                Column(
                    modifier =
                        Modifier.fillMaxWidth()
                            .testTag(ScanMetrics.UPLOAD)
                            .border(
                                1.dp,
                                RoyColors.border.copy(alpha = 0.7f),
                                RoundedCornerShape(ScanMetrics.uploadRadius),
                            )
                            .padding(ScanMetrics.uploadPadding),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(ScanMetrics.uploadGap),
                ) {
                    Text(
                        text = ScanCopy.UPLOAD_HINT,
                        style = type.xs.copy(lineHeight = 16.sp),
                        color = RoyColors.mutedForeground,
                        textAlign = TextAlign.Center,
                        modifier =
                            Modifier.height(ScanMetrics.hintHeight)
                                .testTag(ScanMetrics.UPLOAD_HINT),
                    )
                    OutlinedButton(
                        onClick = onUpload,
                        enabled = !state.busy && status != ScanStatus.Starting,
                        modifier =
                            Modifier.height(ScanMetrics.smallButtonHeight)
                                .testTag(ScanMetrics.UPLOAD_BUTTON),
                        shape = RoyShape.pill,
                        contentPadding = PaddingValues(horizontal = 24.dp),
                    ) {
                        if (state.busy) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                                color = RoyColors.foreground,
                            )
                        } else {
                            Icon(
                                imageVector = LucideVectors.Upload,
                                contentDescription = null,
                                modifier = Modifier.size(Recipes.Glyph.sm),
                            )
                        }
                        Text(
                            text = if (state.busy) ScanCopy.READING else ScanCopy.UPLOAD,
                            style = type.body.copy(fontWeight = FontWeight.Bold),
                            modifier = Modifier.padding(start = 10.dp),
                        )
                    }
                }
            }
        }

        history()
    }
}

/**
 * The page's boxes at 393 CSS px, as one source the screen and its test share
 * (#1344, ADR-0118). The title is the page's SectionTitle (30/37.5, extrabold,
 * 46.5 tall with the gradient's own padding); the card's 1px border is painted
 * inside Compose's bounds, so 20px of the page's padding plus that border is 21
 * here, which keeps the 319px viewfinder and every box under it on the page's
 * rows.
 */
internal object ScanMetrics {
    const val TITLE = "scan-title"
    const val CARD = "scan-card"
    const val VIEWFINDER = "scan-viewfinder"
    const val START = "scan-start"
    const val NOTICE = "scan-notice"
    const val UPLOAD = "scan-upload"
    const val UPLOAD_HINT = "scan-upload-hint"
    const val UPLOAD_BUTTON = "scan-upload-button"
    const val RESULT_CARD = "scan-result-card"
    const val RESULT_BADGES = "scan-result-badges"
    const val RESULT_PAYLOAD = "scan-result-payload"
    const val RESULT_ACTIONS = "scan-result-actions"
    const val RESULT_COPY = "scan-result-copy"
    const val RESULT_RESCAN = "scan-result-rescan"

    val pageTop = 40.dp
    val titleToCard = 24.dp
    val titleSize = 30.sp
    val titleLineHeight = 37.5.sp
    val titleHeight = 46.5.dp
    val titleWeight = FontWeight.ExtraBold

    val cardPadding = 21.dp
    val cardRadius = 16.dp
    val cardGap = 16.dp
    val viewfinderRadius = 16.dp
    val glyphToButton = 16.dp
    val buttonHeight = 48.dp
    val smallButtonHeight = 48.dp
    val uploadPadding = 17.dp
    val uploadGap = 12.dp
    val uploadRadius = 12.dp
    val hintHeight = 16.dp
    val noticeRadius = 12.dp
    val noticePadding = 12.dp

    val resultBadgeHeight = 24.dp
    val resultPayloadRadius = 12.dp
    val resultPayloadMinHeight = 45.dp
    val resultPadding = 12.dp
    val resultGap = 16.dp

    /** The button and body sizes the page's `text-base` and `text-xs` resolve to. */
    val buttonTextSize = 16
    val buttonTextWeight = FontWeight.Bold.weight
    val hintTextSize = 12
    val noticeTextSize = 14
}

/** The result the page draws after a code is read: payload, destination, action. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ScanResultCard(
    hit: ScanHit,
    siteUrl: String,
    onOpenRoute: (String) -> Unit,
    onOpenExternal: (String) -> Unit,
    onCopy: (String) -> Unit,
    onRescan: () -> Unit,
) {
    val type = LocalRoyTypeScale.current
    val classification = remember(hit) { ScanClassifier.classify(hit.rawValue) }
    val certificateCode =
        remember(hit, siteUrl) {
            ScanClassifier.certificateCodeFromPayload(hit.rawValue, siteUrl)
        }
    val action = classification.actionHref
    val actionLabel = classification.actionLabel
    var copied by remember(hit) { mutableStateOf(false) }
    var copiedField by remember(hit) { mutableStateOf<String?>(null) }
    var armed by remember(hit) { mutableStateOf(false) }
    val rowCopy: (String) -> Unit = { value ->
        onCopy(value)
        copiedField = value
    }

    Card(
        modifier = Modifier.fillMaxWidth().testTag(ScanMetrics.RESULT_CARD),
        shape = Recipes.Card.radius,
        colors = CardDefaults.cardColors(containerColor = Recipes.Card.container),
        border = Recipes.Card.border,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(ScanMetrics.cardPadding),
            verticalArrangement = Arrangement.spacedBy(ScanMetrics.resultGap),
        ) {
            Row(
                modifier = Modifier.testTag(ScanMetrics.RESULT_BADGES),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier =
                        Modifier.height(ScanMetrics.resultBadgeHeight)
                            .clip(RoyShape.pill)
                            .background(RoyColors.primary.copy(alpha = 0.1f))
                            .border(1.dp, RoyColors.primary.copy(alpha = 0.3f), RoyShape.pill)
                            .padding(horizontal = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = scanKindGlyph(classification.kind),
                        contentDescription = null,
                        modifier = Modifier.size(Recipes.Glyph.sm),
                    )
                    Text(
                        text = ScanClassifier.kindLabel(classification.kind),
                        style = type.xs.copy(fontWeight = FontWeight.Bold),
                        color = RoyColors.primary,
                    )
                }
                Text(
                    text = ScanClassifier.formatLabel(hit.format),
                    style = type.xs,
                    color = RoyColors.mutedForeground,
                    modifier =
                        Modifier.height(ScanMetrics.resultBadgeHeight)
                            .border(1.dp, RoyColors.border.copy(alpha = 0.6f), RoyShape.pill)
                            .padding(horizontal = 10.dp)
                            .wrapContentHeight(Alignment.CenterVertically),
                )
            }

            Box(
                modifier =
                    Modifier.fillMaxWidth()
                        .testTag(ScanMetrics.RESULT_PAYLOAD)
                        .heightIn(min = ScanMetrics.resultPayloadMinHeight)
                        .clip(RoundedCornerShape(ScanMetrics.resultPayloadRadius))
                        .background(RoyColors.muted.copy(alpha = 0.4f))
                        .border(
                            1.dp,
                            RoyColors.border.copy(alpha = 0.6f),
                            RoundedCornerShape(ScanMetrics.resultPayloadRadius),
                        )
                        .padding(ScanMetrics.resultPadding),
            ) {
                Text(
                    text = ScanClassifier.truncateForDisplay(classification.value),
                    style =
                        type.xs.copy(
                            lineHeight = 19.5.sp,
                            fontFamily = FontFamily.Monospace,
                            textDirection = TextDirection.Content,
                        ),
                    color = RoyColors.foreground,
                )
            }

            classification.host?.let { host ->
                Text(
                    text = "${ScanCopy.DESTINATION} $host",
                    style = type.xs.copy(lineHeight = 16.sp),
                    color = RoyColors.mutedForeground,
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            if (classification.deceptive) {
                Notice(ScanCopy.DECEPTIVE, destructive = true)
            }

            classification.refusedScheme?.let { scheme ->
                Notice(
                    ScanCopy.REFUSED_SCHEME.replace("{scheme}", scheme),
                    destructive = false,
                )
            }

            classification.wifi?.let { wifi ->
                DetailRow(
                    ScanCopy.WIFI_NETWORK,
                    wifi.ssid,
                    copied = copiedField == wifi.ssid,
                    onCopy = rowCopy,
                )
                wifi.password?.let {
                    DetailRow(
                        ScanCopy.WIFI_PASSWORD,
                        it,
                        ltr = true,
                        copied = copiedField == it,
                        onCopy = rowCopy,
                    )
                }
                wifi.encryption?.let {
                    DetailRow(
                        ScanCopy.WIFI_ENCRYPTION,
                        it,
                        ltr = true,
                        copied = copiedField == it,
                        onCopy = rowCopy,
                    )
                }
                if (wifi.hidden) DetailRow(ScanCopy.WIFI_HIDDEN, ScanCopy.YES)
            }

            classification.otp?.let { otp ->
                otp.issuer?.let {
                    DetailRow(
                        ScanCopy.OTP_ISSUER,
                        it,
                        copied = copiedField == it,
                        onCopy = rowCopy,
                    )
                }
                otp.label?.let {
                    DetailRow(
                        ScanCopy.OTP_ACCOUNT,
                        it,
                        copied = copiedField == it,
                        onCopy = rowCopy,
                    )
                }
                DetailRow(
                    ScanCopy.OTP_TYPE,
                    otp.type,
                    ltr = true,
                    copied = copiedField == otp.type,
                    onCopy = rowCopy,
                )
                DetailRow(
                    ScanCopy.OTP_SECRET,
                    otp.secret,
                    ltr = true,
                    copied = copiedField == otp.secret,
                    onCopy = rowCopy,
                )
            }

            if (classification.kind == ScanResultKind.Contact) {
                ScanClassifier.contactName(classification.value)?.let { name ->
                    DetailRow(
                        ScanCopy.CONTACT_NAME,
                        name,
                        copied = copiedField == name,
                        onCopy = rowCopy,
                    )
                }
            }

            FlowRow(
                modifier =
                    Modifier.fillMaxWidth().testTag(ScanMetrics.RESULT_ACTIONS),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (action != null && actionLabel != null) {
                    Button(
                        onClick = {
                            if (classification.deceptive && !armed) {
                                armed = true
                            } else if (certificateCode != null) {
                                onOpenRoute("/verify/$certificateCode")
                            } else {
                                onOpenExternal(action)
                            }
                        },
                        modifier = Modifier.height(ScanMetrics.smallButtonHeight),
                        shape = RoyShape.pill,
                        contentPadding = PaddingValues(horizontal = 24.dp),
                    ) {
                        Text(
                            text =
                                if (classification.deceptive && armed) ScanCopy.OPEN_ANYWAY
                                else actionLabel,
                            style = type.body.copy(fontWeight = FontWeight.Bold),
                            modifier = Modifier.padding(end = if (action?.startsWith("http") == true) 6.dp else 0.dp),
                        )
                        if (action?.startsWith("http") == true) {
                            Icon(
                                imageVector = LucideVectors.ExternalLink,
                                contentDescription = null,
                                modifier = Modifier.size(Recipes.Glyph.sm),
                            )
                        }
                    }
                }
                OutlinedButton(
                    onClick = {
                        onCopy(classification.value)
                        copied = true
                    },
                    modifier =
                        Modifier.height(ScanMetrics.smallButtonHeight)
                            .testTag(ScanMetrics.RESULT_COPY),
                    shape = RoyShape.pill,
                    contentPadding = PaddingValues(horizontal = 26.dp),
                ) {
                    Icon(
                        imageVector = if (copied) LucideVectors.Check else LucideVectors.Copy,
                        contentDescription = null,
                        modifier = Modifier.size(Recipes.Glyph.sm),
                    )
                    Text(
                        text = ScanCopy.COPY,
                        style = type.body.copy(fontWeight = FontWeight.Bold),
                        modifier = Modifier.padding(start = 10.dp),
                    )
                }
                TextButton(
                    onClick = onRescan,
                    modifier =
                        Modifier.height(ScanMetrics.smallButtonHeight)
                            .testTag(ScanMetrics.RESULT_RESCAN),
                    contentPadding = PaddingValues(horizontal = 26.dp),
                ) {
                    Icon(
                        imageVector = LucideVectors.RefreshCw,
                        contentDescription = null,
                        modifier = Modifier.size(Recipes.Glyph.sm),
                    )
                    Text(
                        text = ScanCopy.RESCAN,
                        style = type.body.copy(fontWeight = FontWeight.Bold),
                        modifier = Modifier.padding(start = 10.dp),
                    )
                }
            }
        }
    }
}
@Composable
private fun DetailRow(
    label: String,
    value: String,
    ltr: Boolean = false,
    copied: Boolean = false,
    onCopy: ((String) -> Unit)? = null,
) {
    val type = LocalRoyTypeScale.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text = label, style = type.xs, color = RoyColors.mutedForeground)
        Text(
            text = value,
            style =
                type.xs.copy(
                    fontFamily = FontFamily.Monospace,
                    textDirection = if (ltr) TextDirection.Ltr else TextDirection.Content,
                ),
            color = RoyColors.foreground,
            modifier = Modifier.weight(1f),
        )
        if (onCopy != null) {
            TextButton(onClick = { onCopy(value) }) {
                Icon(
                    imageVector = if (copied) LucideVectors.Check else LucideVectors.Copy,
                    contentDescription = ScanCopy.COPY_ROW.replace("{label}", label),
                    modifier = Modifier.size(Recipes.Glyph.sm),
                )
            }
        }
    }
}

@Composable
private fun Notice(
    text: String,
    destructive: Boolean,
    modifier: Modifier = Modifier,
    icon: Boolean = true,
) {
    val type = LocalRoyTypeScale.current
    val tone = if (destructive) RoyColors.destructive else RoyColors.warning
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(ScanMetrics.noticeRadius))
                .background(tone.copy(alpha = 0.1f))
                .border(
                    1.dp,
                    tone.copy(alpha = 0.3f),
                    RoundedCornerShape(ScanMetrics.noticeRadius),
                )
                .padding(ScanMetrics.noticePadding)
                .semantics { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        if (icon) {
            Icon(
                imageVector =
                    if (destructive) LucideVectors.TriangleAlert else LucideVectors.ShieldAlert,
                contentDescription = null,
                tint = tone,
                modifier = Modifier.size(Recipes.Glyph.sm),
            )
        }
        Text(
            text = text,
            style = type.small.copy(lineHeight = 20.sp),
            color = tone,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * The live viewfinder. It draws the camera stream into a [TextureView], so the
 * Compose controls above it are ordinary siblings rather than a second surface.
 */
@Composable
private fun CameraPreview(
    controller: MutableState<ScanCameraController?>,
    generation: AtomicInteger,
    facingBack: Boolean,
    onReady: () -> Unit,
    onFailure: () -> Unit,
    onTorchAvailable: (Boolean) -> Unit,
    onFrame: (ByteArray, Int, Int) -> Unit,
) {
    val context = LocalContext.current
    val currentOnReady = rememberUpdatedState(onReady)
    val currentOnFailure = rememberUpdatedState(onFailure)
    val currentOnTorch = rememberUpdatedState(onTorchAvailable)
    val currentOnFrame = rememberUpdatedState(onFrame)
    val rotation = remember(context) { displayRotation(context) }

    AndroidView(
        modifier = Modifier.fillMaxSize(),
        factory = { ctx ->
            TextureView(ctx).apply {
                surfaceTextureListener =
                    object : TextureView.SurfaceTextureListener {
                        override fun onSurfaceTextureAvailable(
                            texture: SurfaceTexture,
                            width: Int,
                            height: Int,
                        ) {
                            val token = generation.get()
                            val opened =
                                ScanCameraController(
                                    onFrame = { data, frameWidth, frameHeight ->
                                        if (generation.get() == token) {
                                            currentOnFrame.value(data, frameWidth, frameHeight)
                                        }
                                    },
                                    onReady = {
                                        if (generation.get() == token) currentOnReady.value()
                                    },
                                    onTorchAvailable = {
                                        if (generation.get() == token) currentOnTorch.value(it)
                                    },
                                    onFailure = {
                                        if (generation.get() == token) currentOnFailure.value()
                                    },
                                )
                            controller.value = opened
                            opened.start(texture, rotation, facingBack)
                        }

                        override fun onSurfaceTextureSizeChanged(
                            texture: SurfaceTexture,
                            width: Int,
                            height: Int,
                        ) = Unit

                        override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
                            generation.incrementAndGet()
                            controller.value?.stop()
                            controller.value = null
                            return true
                        }

                        override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
                    }
            }
        },
    )
}

/** The system picker's answer, kept apart so "not a picture" and "no code" read differently. */
private sealed interface PictureAnswer {
    data class Found(val hit: ScanHit) : PictureAnswer

    data object NotAnImage : PictureAnswer
}

/** Decodes a chosen picture on the device. No byte of it is ever sent anywhere. */
private fun decodePicture(context: Context, uri: Uri): PictureAnswer? {
    val mime = runCatching { context.contentResolver.getType(uri) }.getOrNull()
    if (mime != null && !mime.startsWith("image/")) return PictureAnswer.NotAnImage

    return runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, bounds)
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null

        var sample = 1
        while (bounds.outWidth / sample > MAX_PICTURE_SIDE ||
            bounds.outHeight / sample > MAX_PICTURE_SIDE
        ) {
            sample *= 2
        }
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        val bitmap =
            context.contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, options)
            } ?: return@runCatching null

        try {
            val pixels = IntArray(bitmap.width * bitmap.height)
            bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
            ScanDecoder.decodePixels(pixels, bitmap.width, bitmap.height)?.let {
                PictureAnswer.Found(it)
            }
        } finally {
            bitmap.recycle()
        }
    }.getOrNull()
}

/** The widest side an uploaded picture is decoded at, as the page caps its frame. */
private const val MAX_PICTURE_SIDE = 2000

@Suppress("DEPRECATION")
private fun displayRotation(context: Context): Int =
    runCatching {
        (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay.rotation
    }
        .getOrDefault(Surface.ROTATION_0)

/** The glyph the page puts beside each kind's name in the result badge. */
private fun scanKindGlyph(kind: ScanResultKind) =
    when (kind) {
        ScanResultKind.Link -> LucideVectors.Link2
        ScanResultKind.Email -> LucideVectors.Mail
        ScanResultKind.Phone -> LucideVectors.Phone
        ScanResultKind.Sms -> LucideVectors.MessageSquare
        ScanResultKind.Wifi -> LucideVectors.Wifi
        ScanResultKind.Contact -> LucideVectors.Contact
        ScanResultKind.Location -> LucideVectors.MapPin
        ScanResultKind.Otp -> LucideVectors.KeyRound
        ScanResultKind.Text -> LucideVectors.Type
    }

/** The site's turning `Loader2` while the camera or a picture is being read. */
@Composable
private fun ScanSpinner(size: Dp, tint: Color) {
    val transition = rememberInfiniteTransition(label = "scan-spinner")
    val angle by
        transition.animateFloat(
            initialValue = 0f,
            targetValue = 360f,
            animationSpec = infiniteRepeatable(tween(900, easing = LinearEasing), RepeatMode.Restart),
            label = "scan-spinner-angle",
        )
    Icon(
        imageVector = LucideVectors.Loader2,
        contentDescription = null,
        tint = tint,
        modifier = Modifier.size(size).rotate(angle),
    )
}

