package com.royaraqamia.app.viewer

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.ContextWrapper
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.CueGroup
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.media3.ui.compose.PlayerSurface
import com.royaraqamia.app.R
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

/** Pure formatting helpers the media and PDF chrome share. */
object ViewerMediaFormat {
    fun formatClock(ms: Long): String {
        val totalSeconds = (ms.coerceAtLeast(0L) / 1000L)
        val hours = totalSeconds / 3600L
        val minutes = (totalSeconds % 3600L) / 60L
        val seconds = totalSeconds % 60L
        return if (hours > 0L) {
            "$hours:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}"
        } else {
            "$minutes:${seconds.toString().padStart(2, '0')}"
        }
    }

    fun speedLabel(speed: Float): String {
        val hundredths = (speed * 100f).roundToInt()
        return when {
            hundredths % 100 == 0 -> "${hundredths / 100}x"
            hundredths % 10 == 0 -> "${hundredths / 100}.${(hundredths % 100) / 10}x"
            else -> "${hundredths / 100}.${(hundredths % 100).toString().padStart(2, '0')}x"
        }
    }

    fun percent(value: Float): Int = (value.coerceIn(0f, 1f) * 100f).toInt()

    fun subtitleMime(name: String, providerMime: String?): String {
        val lower = name.lowercase()
        return when {
            lower.endsWith(".vtt") -> "text/vtt"
            lower.endsWith(".srt") -> "application/x-subrip"
            lower.endsWith(".ass") || lower.endsWith(".ssa") -> "text/x-ssa"
            providerMime != null && providerMime.startsWith("text/") -> providerMime
            else -> "text/plain"
        }
    }
}

private data class MediaUiState(
    val playing: Boolean = false,
    val playbackState: Int = Player.STATE_IDLE,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val bufferedMs: Long = 0L,
    val error: Boolean = false,
    val tracks: Tracks? = null,
    val videoWidth: Int = 0,
    val videoHeight: Int = 0,
    val cues: String = "",
)

private data class TrackChoice(
    val group: Tracks.Group,
    val index: Int,
    val label: String,
    val selected: Boolean,
)

@Composable
fun ViewerMediaPage(
    file: ViewerFile,
    inPip: Boolean,
    onRetry: () -> Unit,
    onVideoPlayingChanged: (Boolean) -> Unit,
    onVideoAspect: (Float) -> Unit,
    resumeFor: suspend (String) -> Long,
    saveResume: (String, Long, Long) -> Unit,
) {
    if (file.loadError != null) {
        FileLoadError(file = file, onRetry = onRetry)
        return
    }

    val context = LocalContext.current
    val appContext = context.applicationContext
    val view = LocalView.current
    val activity = remember(view) { view.context.findActivity() }
    val latestKind by rememberUpdatedState(file.kind)

    var controller by remember { mutableStateOf<MediaController?>(null) }
    var controllerFailure by remember { mutableStateOf(false) }
    var connectAttempt by remember { mutableIntStateOf(0) }

    DisposableEffect(connectAttempt) {
        var cancelled = false
        val token = SessionToken(appContext, ComponentName(appContext, ViewerMediaService::class.java))
        val future = MediaController.Builder(appContext, token).buildAsync()
        future.addListener(
            {
                if (cancelled) {
                    runCatching { future.get().release() }
                } else {
                    try {
                        controller = future.get()
                        controllerFailure = false
                    } catch (_: Exception) {
                        controllerFailure = true
                    }
                }
            },
            ContextCompat.getMainExecutor(appContext),
        )
        onDispose {
            cancelled = true
            runCatching { future.cancel(false) }
            val current = controller
            controller = null
            if (current != null) {
                if (latestKind == ViewerKind.VIDEO) runCatching { current.pause() }
                onVideoPlayingChanged(false)
                runCatching { current.release() }
            }
        }
    }

    var ui by remember { mutableStateOf(MediaUiState()) }
    var loadedUri by remember { mutableStateOf<String?>(null) }
    var subtitleConfigs by remember {
        mutableStateOf<List<MediaItem.SubtitleConfiguration>>(emptyList())
    }

    LaunchedEffect(file.uri) {
        ui = MediaUiState()
        subtitleConfigs = emptyList()
    }

    val subtitlePicker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri != null) {
                val resolver = context.contentResolver
                val name =
                    runCatching {
                        resolver
                            .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                            ?.use { cursor ->
                                if (cursor.moveToFirst()) cursor.getString(0) else null
                            }
                    }.getOrNull()
                        ?: uri.lastPathSegment
                        ?: "subtitle"
                val mime = ViewerMediaFormat.subtitleMime(name, runCatching { resolver.getType(uri) }.getOrNull())
                subtitleConfigs =
                    subtitleConfigs +
                        MediaItem.SubtitleConfiguration.Builder(uri)
                            .setMimeType(mime)
                            .setLanguage("und")
                            .setLabel(name)
                            .build()
            }
        }

    LaunchedEffect(controller, file.uri, subtitleConfigs) {
        val current = controller ?: return@LaunchedEffect
        val sameItem =
            loadedUri == file.uri && current.currentMediaItem?.mediaId == file.uri
        val start =
            if (sameItem) {
                runCatching { current.currentPosition }.getOrDefault(0L)
            } else {
                resumeFor(file.uri)
            }
        loadedUri = file.uri
        val item =
            MediaItem.Builder()
                .setUri(Uri.parse(file.uri))
                .setMediaId(file.uri)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(file.displayName)
                        .setArtist(context.getString(viewerKindLabelRes(file.kind)))
                        .build()
                )
                .setSubtitleConfigurations(subtitleConfigs)
                .build()
        current.setMediaItem(item, start.coerceAtLeast(0L))
        current.prepare()
        current.playWhenReady = true
    }

    DisposableEffect(controller) {
        val current = controller
        if (current == null) {
            onDispose {}
        } else {
            val listener =
                object : Player.Listener {
                    override fun onPlaybackStateChanged(state: Int) {
                        ui = ui.copy(playbackState = state)
                    }

                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        ui = ui.copy(playing = isPlaying)
                        onVideoPlayingChanged(latestKind == ViewerKind.VIDEO && isPlaying)
                    }

                    override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                        ui = ui.copy(error = true)
                    }

                    override fun onTracksChanged(tracks: Tracks) {
                        ui = ui.copy(tracks = tracks)
                    }

                    override fun onVideoSizeChanged(videoSize: VideoSize) {
                        ui = ui.copy(videoWidth = videoSize.width, videoHeight = videoSize.height)
                        if (videoSize.width > 0 && videoSize.height > 0) {
                            onVideoAspect(
                                videoSize.width * videoSize.pixelWidthHeightRatio / videoSize.height
                            )
                        }
                    }

                    override fun onCues(cueGroup: CueGroup) {
                        ui =
                            ui.copy(
                                cues =
                                    cueGroup.cues
                                        .mapNotNull { it.text?.toString() }
                                        .joinToString("\n")
                            )
                    }
                }
            current.addListener(listener)
            ui =
                ui.copy(
                    playing = current.isPlaying,
                    playbackState = current.playbackState,
                    tracks = current.currentTracks,
                    error = current.playerError != null,
                    videoWidth = current.videoSize.width,
                    videoHeight = current.videoSize.height,
                )
            val size = current.videoSize
            if (size.width > 0 && size.height > 0) {
                onVideoAspect(size.width * size.pixelWidthHeightRatio / size.height)
            }
            onDispose {
                runCatching { current.removeListener(listener) }
                onVideoPlayingChanged(false)
            }
        }
    }

    LaunchedEffect(controller, file.uri) {
        var lastSaved = 0L
        while (isActive) {
            val current = controller
            if (current != null) {
                val duration =
                    current.duration.takeIf { it != C.TIME_UNSET && it > 0L } ?: 0L
                val position = current.currentPosition.coerceAtLeast(0L)
                ui =
                    ui.copy(
                        positionMs = position,
                        durationMs = duration,
                        bufferedMs = current.bufferedPosition.coerceAtLeast(0L),
                        error = current.playerError != null || ui.error,
                    )
                if (abs(position - lastSaved) >= 2_000L) {
                    saveResume(file.uri, position, duration)
                    lastSaved = position
                }
            }
            delay(250)
        }
    }

    DisposableEffect(controller, file.uri) {
        val held = controller
        onDispose {
            if (held != null) {
                runCatching {
                    val position = held.currentPosition
                    val duration =
                        held.duration.takeIf { it != C.TIME_UNSET && it > 0L } ?: 0L
                    saveResume(file.uri, position, duration)
                    if (file.kind == ViewerKind.VIDEO) held.pause()
                }
            }
            if (file.kind == ViewerKind.VIDEO) onVideoPlayingChanged(false)
        }
    }

    var controlsVisible by remember(file.uri) { mutableStateOf(true) }
    var locked by remember(file.uri) { mutableStateOf(false) }
    var crop by remember(file.uri) { mutableStateOf(false) }
    var muted by remember { mutableStateOf(false) }
    var speed by remember { mutableFloatStateOf(1f) }
    var sleepUntil by remember { mutableLongStateOf(0L) }
    var sleepRemaining by remember { mutableLongStateOf(0L) }
    var tracksOpen by remember { mutableStateOf(false) }
    var trackChoiceKey by remember { mutableIntStateOf(0) }
    var scrub by remember(file.uri) { mutableStateOf<Float?>(null) }
    var gestureHint by remember(file.uri) { mutableStateOf<String?>(null) }
    val originalBrightness =
        remember(activity) { activity?.window?.attributes?.screenBrightness ?: -1f }

    DisposableEffect(Unit) {
        onDispose {
            if (file.kind == ViewerKind.VIDEO && activity != null) {
                val attributes = activity.window.attributes
                if (attributes.screenBrightness != originalBrightness) {
                    attributes.screenBrightness = originalBrightness
                    activity.window.attributes = attributes
                }
            }
        }
    }

    LaunchedEffect(sleepUntil, controller) {
        val current = controller
        while (sleepUntil > 0L) {
            val left = sleepUntil - System.currentTimeMillis()
            if (left <= 0L) {
                current?.pause()
                sleepUntil = 0L
                sleepRemaining = 0L
                break
            }
            sleepRemaining = left
            delay(1_000L)
        }
    }

    LaunchedEffect(file.kind) {
        if (file.kind != ViewerKind.VIDEO) onVideoPlayingChanged(false)
    }

    val showVideo = file.kind == ViewerKind.VIDEO
    val videoAspect =
        if (ui.videoWidth > 0 && ui.videoHeight > 0) {
            ui.videoWidth.toFloat() / ui.videoHeight.toFloat()
        } else {
            16f / 9f
        }
    val focusRequester = remember { FocusRequester() }
    LaunchedEffect(file.uri) {
        runCatching { focusRequester.requestFocus() }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .focusRequester(focusRequester)
            .focusable()
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                val current = controller ?: return@onPreviewKeyEvent false
                val duration = current.duration.takeIf { it != C.TIME_UNSET && it > 0L }
                fun seekBy(delta: Long) {
                    val target = (current.currentPosition + delta).coerceAtLeast(0L)
                    current.seekTo(if (duration != null) target.coerceAtMost(duration) else target)
                }
                when (event.key) {
                    Key.Spacebar -> {
                        if (current.isPlaying) current.pause() else current.play()
                        true
                    }
                    Key.DirectionLeft -> {
                        seekBy(-10_000L)
                        true
                    }
                    Key.DirectionRight -> {
                        seekBy(10_000L)
                        true
                    }
                    else -> false
                }
            }
            .background(if (showVideo) Color.Black else MaterialTheme.colorScheme.background),
    ) {
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .clipToBounds()
                .then(
                    if (showVideo && !inPip) {
                        Modifier
                            .pointerInput(file.uri, locked) {
                                if (locked || controller == null) return@pointerInput
                                val width = size.width.toFloat().coerceAtLeast(1f)
                                val height = size.height.toFloat().coerceAtLeast(1f)
                                var mode = 0
                                var totalX = 0f
                                var totalY = 0f
                                var basePosition = 0L
                                var baseVolume = 1f
                                var baseBrightness = 1f
                                var seeking = 0L
                                detectDragGestures(
                                    onDragStart = {
                                        val current = controller ?: return@detectDragGestures
                                        mode = 0
                                        totalX = 0f
                                        totalY = 0f
                                        basePosition = current.currentPosition
                                        baseVolume = current.volume
                                        baseBrightness =
                                            (activity?.window?.attributes?.screenBrightness ?: 1f)
                                                .takeIf { it >= 0f } ?: 1f
                                        seeking = basePosition
                                    },
                                    onDrag = { change, dragAmount ->
                                        change.consume()
                                        totalX += dragAmount.x
                                        totalY -= dragAmount.y
                                        if (mode == 0 && (abs(totalX) > 20f || abs(totalY) > 20f)) {
                                            mode = if (abs(totalX) > abs(totalY)) 1 else 2
                                        }
                                        val current = controller ?: return@detectDragGestures
                                        when (mode) {
                                            1 -> {
                                                val duration = current.duration
                                                if (duration > 0L) {
                                                    val next =
                                                        (basePosition + ((totalX / width) * duration).toLong())
                                                            .coerceIn(0L, duration)
                                                    seeking = next
                                                    gestureHint =
                                                        "${ViewerMediaFormat.formatClock(next)} / ${ViewerMediaFormat.formatClock(duration)}"
                                                }
                                            }
                                            2 -> {
                                                val vertical = change.position.x < width / 2f
                                                if (vertical) {
                                                    val next = (baseBrightness + totalY / height).coerceIn(0.01f, 1f)
                                                    activity?.let { act ->
                                                        val attrs = act.window.attributes
                                                        attrs.screenBrightness = next
                                                        act.window.attributes = attrs
                                                    }
                                                    gestureHint =
                                                        context.getString(
                                                            R.string.viewer_media_brightness,
                                                            ViewerMediaFormat.percent(next).toString(),
                                                        )
                                                } else {
                                                    val next = (baseVolume + totalY / height).coerceIn(0f, 1f)
                                                    current.setVolume(next)
                                                    muted = next <= 0.001f
                                                    gestureHint =
                                                        context.getString(
                                                            R.string.viewer_media_volume,
                                                            ViewerMediaFormat.percent(next).toString(),
                                                        )
                                                }
                                            }
                                        }
                                    },
                                    onDragEnd = {
                                        if (mode == 1) {
                                            controller?.seekTo(seeking)
                                        }
                                        mode = 0
                                        gestureHint = null
                                    },
                                    onDragCancel = {
                                        mode = 0
                                        gestureHint = null
                                    },
                                )
                            }
                            .pointerInput(file.uri, locked) {
                                if (locked) return@pointerInput
                                detectTapGestures(
                                    onTap = { controlsVisible = !controlsVisible },
                                    onDoubleTap = { offset ->
                                        val current = controller ?: return@detectTapGestures
                                        val delta = if (offset.x < size.width / 2f) -10_000L else 10_000L
                                        val duration =
                                            current.duration.takeIf { it != C.TIME_UNSET && it > 0L }
                                        val target = (current.currentPosition + delta).coerceAtLeast(0L)
                                        current.seekTo(if (duration != null) target.coerceAtMost(duration) else target)
                                    },
                                )
                            }
                    } else {
                        Modifier
                    }
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (showVideo) {
                val current = controller
                if (current != null) {
                    BoxWithConstraints(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center,
                    ) {
                        val containerAspect = maxWidth.value / maxHeight.value.coerceAtLeast(1f)
                        val fitWidth =
                            if (containerAspect > videoAspect) maxHeight * videoAspect else maxWidth
                        val fitHeight = fitWidth / videoAspect
                        PlayerSurface(
                            player = current,
                            modifier = if (crop) {
                                Modifier
                                    .fillMaxSize()
                                    .graphicsLayer {
                                        scaleX = 1.25f
                                        scaleY = 1.25f
                                    }
                            } else {
                                Modifier
                                    .width(fitWidth)
                                    .height(fitHeight)
                            },
                        )
                    }
                } else {
                    CircularProgressIndicator(color = Color.White)
                }
                if (ui.cues.isNotEmpty()) {
                    Text(
                        text = ui.cues,
                        color = Color.White,
                        fontSize = 18.sp,
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(horizontal = 24.dp, vertical = 32.dp)
                            .background(Color.Black.copy(alpha = 0.55f))
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                    )
                }
                if (!inPip && !locked && controller == null && !controllerFailure) {
                    Text(
                        text = vstr(R.string.viewer_media_connecting),
                        color = Color.White,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                if (gestureHint != null && !inPip) {
                    Surface(
                        color = Color.Black.copy(alpha = 0.75f),
                        contentColor = Color.White,
                        modifier = Modifier.align(Alignment.TopCenter).padding(top = 16.dp),
                    ) {
                        Text(
                            text = gestureHint.orEmpty(),
                            style = MaterialTheme.typography.labelLarge,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                        )
                    }
                }
                if (locked && !inPip) {
                    TextButton(
                        onClick = { locked = false; controlsVisible = true },
                        modifier = Modifier.align(Alignment.TopEnd).padding(8.dp),
                    ) {
                        Text(vstr(R.string.viewer_media_unlock), color = Color.White)
                    }
                }
            } else {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                    modifier = Modifier.padding(24.dp),
                ) {
                    Text(
                        text = file.displayName,
                        style = MaterialTheme.typography.headlineSmall,
                        textAlign = TextAlign.Center,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = vstr(viewerKindLabelRes(file.kind)),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(18.dp))
                    if (controller == null && !controllerFailure) {
                        CircularProgressIndicator()
                        Spacer(Modifier.height(10.dp))
                        Text(
                            text = vstr(R.string.viewer_media_connecting),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }

        if (!inPip && !locked && (showVideo || controller != null)) {
            val showPanel = !showVideo || controlsVisible
            if (showPanel) {
                if (controllerFailure && controller == null) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            text = vstr(R.string.viewer_media_failed_body),
                            style = MaterialTheme.typography.bodySmall,
                            textAlign = TextAlign.Center,
                        )
                        Spacer(Modifier.height(8.dp))
                        Button(onClick = { connectAttempt += 1 }) { Text(vstr(R.string.viewer_retry)) }
                    }
                } else if (ui.error) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            text = vstr(R.string.viewer_media_failed_body),
                            style = MaterialTheme.typography.bodySmall,
                            textAlign = TextAlign.Center,
                        )
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TextButton(
                                onClick = {
                                    val current = controller ?: return@TextButton
                                    ui = ui.copy(error = false)
                                    current.prepare()
                                    current.playWhenReady = true
                                }
                            ) {
                                Text(vstr(R.string.viewer_retry))
                            }
                        }
                    }
                } else {
                    val current = controller
                    if (current != null) {
                        MediaControlsPanel(
                            controller = current,
                            file = file,
                            state = ui,
                            scrub = scrub,
                            onScrub = { scrub = it },
                            onScrubFinished = {
                                scrub?.let { value ->
                                    current.seekTo(value.toLong())
                                }
                                scrub = null
                            },
                            muted = muted,
                            onMuteToggle = {
                                muted = !muted
                                current.setVolume(if (muted) 0f else 1f)
                            },
                            speed = speed,
                            onSpeed = { value ->
                                speed = value
                                current.setPlaybackSpeed(value)
                            },
                            sleepRemaining = sleepRemaining,
                            sleepUntil = sleepUntil,
                            onSleep = { minutes ->
                                sleepUntil =
                                    if (minutes <= 0) 0L else System.currentTimeMillis() + minutes * 60_000L
                                if (minutes <= 0) sleepRemaining = 0L
                            },
                            showVideo = showVideo,
                            crop = crop,
                            onCropToggle = { crop = !crop },
                            locked = locked,
                            onLock = {
                                locked = true
                                controlsVisible = false
                            },
                            onTracks = { tracksOpen = true },
                        )
                    }
                }
            }
        }
    }

    if (tracksOpen && controller != null) {
        TrackPickerDialog(
            controller = controller!!,
            tracks = ui.tracks,
            choiceKey = trackChoiceKey,
            onChoiceKey = { trackChoiceKey += 1 },
            onAddSubtitle = {
                                subtitlePicker.launch(
                                    arrayOf(
                                        "text/*",
                                        "application/x-subrip",
                                        "application/octet-stream",
                                    )
                                )
                            },
            onDismiss = { tracksOpen = false },
        )
    }
}

private fun Context.findActivity(): Activity? {
    var current: Context? = this
    while (current is ContextWrapper) {
        if (current is Activity) return current
        current = current.baseContext
    }
    return current as? Activity
}

@Composable
private fun MediaControlsPanel(
    controller: MediaController,
    file: ViewerFile,
    state: MediaUiState,
    scrub: Float?,
    onScrub: (Float?) -> Unit,
    onScrubFinished: () -> Unit,
    muted: Boolean,
    onMuteToggle: () -> Unit,
    speed: Float,
    onSpeed: (Float) -> Unit,
    sleepRemaining: Long,
    sleepUntil: Long,
    onSleep: (Int) -> Unit,
    showVideo: Boolean,
    crop: Boolean,
    onCropToggle: () -> Unit,
    locked: Boolean,
    onLock: () -> Unit,
    onTracks: () -> Unit,
) {
    var speedMenu by remember { mutableStateOf(false) }
    var sleepMenu by remember { mutableStateOf(false) }
    val dark = showVideo
    val content = if (dark) Color.White else MaterialTheme.colorScheme.onBackground
    Surface(
        color = if (dark) Color.Black.copy(alpha = 0.75f) else MaterialTheme.colorScheme.background,
        contentColor = content,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            val duration = state.durationMs
            val sliderMax = duration.coerceAtLeast(1L).toFloat()
            Slider(
                value = (scrub ?: state.positionMs.toFloat()).coerceIn(0f, sliderMax),
                onValueChange = { onScrub(it) },
                onValueChangeFinished = onScrubFinished,
                valueRange = 0f..sliderMax,
                modifier = Modifier.fillMaxWidth().height(32.dp),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = ViewerMediaFormat.formatClock(scrub?.toLong() ?: state.positionMs),
                    style = MaterialTheme.typography.labelSmall,
                    color = content,
                )
                Spacer(Modifier.weight(1f))
                Text(
                    text = ViewerMediaFormat.formatClock(state.durationMs),
                    style = MaterialTheme.typography.labelSmall,
                    color = content,
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = {
                    val target = (controller.currentPosition - 10_000L).coerceAtLeast(0L)
                    controller.seekTo(target)
                }) {
                    Text(vstr(R.string.viewer_media_back_10), color = content, fontSize = 11.sp)
                }
                TextButton(onClick = {
                    if (controller.isPlaying) controller.pause() else controller.play()
                }) {
                    Text(
                        text = vstr(if (state.playing) R.string.viewer_media_pause else R.string.viewer_media_play),
                        color = content,
                        fontWeight = FontWeight.Bold,
                    )
                }
                TextButton(onClick = {
                    val duration = controller.duration
                    val next = controller.currentPosition + 10_000L
                    controller.seekTo(
                        if (duration != C.TIME_UNSET && duration > 0L) next.coerceAtMost(duration) else next
                    )
                }) {
                    Text(vstr(R.string.viewer_media_forward_10), color = content, fontSize = 11.sp)
                }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = onMuteToggle) {
                    Text(
                        text = vstr(if (muted) R.string.viewer_media_unmute else R.string.viewer_media_mute),
                        color = content,
                        fontSize = 11.sp,
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box {
                    TextButton(onClick = { speedMenu = true }) {
                        Text(
                            text = "${vstr(R.string.viewer_media_speed)} ${ViewerMediaFormat.speedLabel(speed)}",
                            color = content,
                            fontSize = 11.sp,
                        )
                    }
                    DropdownMenu(expanded = speedMenu, onDismissRequest = { speedMenu = false }) {
                        for (option in listOf(0.75f, 1f, 1.25f, 1.5f, 2f)) {
                            DropdownMenuItem(
                                text = { Text(ViewerMediaFormat.speedLabel(option)) },
                                onClick = {
                                    speedMenu = false
                                    onSpeed(option)
                                },
                            )
                        }
                    }
                }
                Box {
                    TextButton(onClick = { sleepMenu = true }) {
                        val label =
                            if (sleepUntil > 0L) {
                                "${vstr(R.string.viewer_media_sleep)} ${ViewerMediaFormat.formatClock(sleepRemaining)}"
                            } else {
                                vstr(R.string.viewer_media_sleep)
                            }
                        Text(text = label, color = content, fontSize = 11.sp)
                    }
                    DropdownMenu(expanded = sleepMenu, onDismissRequest = { sleepMenu = false }) {
                        DropdownMenuItem(
                            text = { Text(vstr(R.string.viewer_media_sleep_off)) },
                            onClick = {
                                sleepMenu = false
                                onSleep(0)
                            },
                        )
                        for (minutes in listOf(5, 15, 30, 60)) {
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        vstr(
                                            R.string.viewer_media_sleep_minutes,
                                            minutes.toString(),
                                        )
                                    )
                                },
                                onClick = {
                                    sleepMenu = false
                                    onSleep(minutes)
                                },
                            )
                        }
                    }
                }
                TextButton(onClick = onTracks) {
                    Text(vstr(R.string.viewer_media_tracks), color = content, fontSize = 11.sp)
                }
                if (showVideo) {
                    TextButton(onClick = onCropToggle) {
                        Text(
                            text = vstr(if (crop) R.string.viewer_media_fit else R.string.viewer_media_crop),
                            color = content,
                            fontSize = 11.sp,
                        )
                    }
                    if (!locked) {
                        TextButton(onClick = onLock) {
                            Text(vstr(R.string.viewer_media_lock), color = content, fontSize = 11.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TrackPickerDialog(
    controller: MediaController,
    tracks: Tracks?,
    choiceKey: Int,
    onChoiceKey: (Int) -> Unit,
    onAddSubtitle: () -> Unit,
    onDismiss: () -> Unit,
) {
    val audio = trackChoices(tracks, C.TRACK_TYPE_AUDIO)
    val text = trackChoices(tracks, C.TRACK_TYPE_TEXT)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(vstr(R.string.viewer_media_tracks)) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (audio.isNotEmpty()) {
                    Text(vstr(R.string.viewer_media_audio_track), style = MaterialTheme.typography.titleSmall)
                    for (choice in audio) {
                        TextButton(
                            onClick = {
                                controller.trackSelectionParameters =
                                    controller.trackSelectionParameters
                                        .buildUpon()
                                        .setOverrideForType(
                                            TrackSelectionOverride(
                                                choice.group.mediaTrackGroup,
                                                choice.index,
                                            )
                                        )
                                        .build()
                                onChoiceKey(choiceKey + 1)
                            },
                            enabled = !choice.selected,
                        ) {
                            Text(choice.label + if (choice.selected) " ✓" else "")
                        }
                    }
                }
                if (text.isNotEmpty()) {
                    Text(vstr(R.string.viewer_media_subtitle_track), style = MaterialTheme.typography.titleSmall)
                    TextButton(
                        onClick = {
                            controller.trackSelectionParameters =
                                controller.trackSelectionParameters
                                    .buildUpon()
                                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                                    .build()
                            onChoiceKey(choiceKey + 1)
                        }
                    ) {
                        Text(vstr(R.string.viewer_media_subtitles_off))
                    }
                    for (choice in text) {
                        TextButton(
                            onClick = {
                                controller.trackSelectionParameters =
                                    controller.trackSelectionParameters
                                        .buildUpon()
                                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                                        .setOverrideForType(
                                            TrackSelectionOverride(
                                                choice.group.mediaTrackGroup,
                                                choice.index,
                                            )
                                        )
                                        .build()
                                onChoiceKey(choiceKey + 1)
                            },
                            enabled = !choice.selected,
                        ) {
                            Text(choice.label + if (choice.selected) " ✓" else "")
                        }
                    }
                }
                if (audio.isEmpty() && text.isEmpty()) {
                    Text(vstr(R.string.viewer_media_no_tracks))
                }
                HorizontalDivider()
                Button(onClick = {
                    onDismiss()
                    onAddSubtitle()
                }) {
                    Text(vstr(R.string.viewer_media_add_subtitle))
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text(vstr(R.string.viewer_close)) }
        },
    )
}

private fun trackChoices(tracks: Tracks?, type: Int): List<TrackChoice> {
    if (tracks == null) return emptyList()
    val out = mutableListOf<TrackChoice>()
    for (group in tracks.groups) {
        if (group.type != type) continue
        for (index in 0 until group.length) {
            val format = group.getTrackFormat(index)
            val label =
                format.label
                    ?: format.language
                    ?: format.id
                    ?: "${format.sampleMimeType ?: format.codecs ?: type}"
            out +=
                TrackChoice(
                    group = group,
                    index = index,
                    label = label,
                    selected = group.isTrackSelected(index),
                )
        }
    }
    return out
}
