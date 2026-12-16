package com.royaraqamia.app.chats

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.royaraqamia.app.theme.LocalRoySpacing
import com.royaraqamia.app.theme.LocalRoyTypeScale
import com.royaraqamia.app.theme.Recipes
import com.royaraqamia.app.theme.RoyColors
import com.royaraqamia.app.ui.vectors.LucideVectors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The composer's attachment control, the app's half of the site's paperclip
 * (#933).
 *
 * It draws the files the member picked as one scrolling row of fixed squares —
 * a picture its own frame, a recording the microphone, a document its extension
 * — each with the close button whose label comes from
 * [ChatComposeAttachmentsCopy], and the paperclip that opens the system picker.
 * The picking itself is the platform's: the control reads the file's name, type
 * and size, and keeps the picked `Uri` for the tile's own preview, while the
 * bytes are handed to the storage put when the member sends ([ChatComposeFile]).
 *
 * Quotas are not this row's job. The thread validates a pick with
 * [ChatAttachments.stage] before it becomes [files], so a refused file never
 * reaches the screen.
 */
@Composable
fun ChatComposerAttach(
    files: List<ChatComposeFile>,
    enabled: Boolean,
    onPicked: (List<ChatComposeFile>) -> Unit,
    onRemove: (Int) -> Unit,
    modifier: Modifier = Modifier,
    onLocation: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val spacing = LocalRoySpacing.current

    val picker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
            scope.launch {
                val picked =
                    withContext(Dispatchers.IO) {
                        uris.mapNotNull { uri -> readPickedFile(context, uri) }
                    }
                if (picked.isNotEmpty()) onPicked(picked)
            }
        }

    val state =
        if (files.isEmpty()) ChatComposerUiState.Empty else ChatComposerUiState.Staged

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(spacing.elementGapSm / 2),
    ) {
        if (state == ChatComposerUiState.Staged) {
            // One scrolling row of fixed squares, the site's shape (ADR-0127):
            // the tiles never wrap and never resize with a file's name, so the
            // strip above the field is the same height for one file and for
            // five, and the newest pick sits at the row's inline end.
            LazyRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(spacing.elementGapSm / 2),
            ) {
                itemsIndexed(files) { index, file ->
                    StagedTile(file = file, onRemove = { onRemove(index) })
                }
            }
        }

        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(
                onClick = { picker.launch(arrayOf("*/*")) },
                enabled = enabled,
                modifier = Modifier.size(Recipes.Glyph.md),
            ) {
                Icon(
                    imageVector = LucideVectors.Plus,
                    contentDescription = ChatComposeAttachmentsCopy.ATTACH,
                    tint =
                        if (enabled) RoyColors.mutedForeground
                        else RoyColors.mutedForeground.copy(alpha = 0.4f),
                    modifier = Modifier.size(Recipes.Glyph.sm),
                )
            }
            if (onLocation != null) {
                IconButton(
                    onClick = onLocation,
                    enabled = enabled,
                    modifier = Modifier.size(Recipes.Glyph.md),
                ) {
                    Icon(
                        imageVector = LucideVectors.MapPin,
                        contentDescription = ChatComposeAttachmentsCopy.LOCATION,
                        tint =
                            if (enabled) RoyColors.mutedForeground
                            else RoyColors.mutedForeground.copy(alpha = 0.4f),
                        modifier = Modifier.size(Recipes.Glyph.sm),
                    )
                }
            }
        }
    }
}

/**
 * One staged file: a fixed 72dp square, whatever its type (ADR-0127).
 *
 * A picture fills it with its own frame; a recording, a video and a document
 * carry a glyph, and the document also names its extension, which is the only
 * text that fits a square this size. The remove button is the inline-start
 * corner — top-right in Arabic, because [Alignment.TopStart] follows the
 * layout direction — so the same file cannot be opened and removed by one tap.
 */
@Composable
private fun StagedTile(file: ChatComposeFile, onRemove: () -> Unit) {
    val type = LocalRoyTypeScale.current
    val shape = RoundedCornerShape(12.dp)
    val mime = file.mimeType.trim().lowercase()
    val isImage = mime.startsWith("image/")
    val isAudio = mime.startsWith("audio/")
    val isVideo = mime.startsWith("video/")
    val extension = file.fileName.substringAfterLast('.', "").take(10).uppercase()

    Box(modifier = Modifier.size(72.dp)) {
        Box(
            modifier = Modifier.fillMaxSize().background(RoyColors.muted.copy(alpha = 0.4f), shape),
            contentAlignment = Alignment.Center,
        ) {
            if (isImage && file.previewUri != null) {
                AsyncImage(
                    model = file.previewUri,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize().clip(shape),
                )
            } else {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Icon(
                        imageVector =
                            when {
                                isAudio -> LucideVectors.Mic
                                isVideo -> LucideVectors.Play
                                else -> LucideVectors.Paperclip
                            },
                        contentDescription = null,
                        tint = RoyColors.mutedForeground,
                        modifier = Modifier.size(18.dp),
                    )
                    val label =
                        if (extension.isNotEmpty()) extension
                        else ChatAttachments.formatSize(file.byteSize)
                    if (label.isNotEmpty()) {
                        Text(
                            text = label,
                            style = type.xs,
                            color = RoyColors.mutedForeground,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
        IconButton(
            onClick = onRemove,
            modifier =
                Modifier.align(Alignment.TopStart)
                    .size(20.dp)
                    .background(RoyColors.background, CircleShape),
        ) {
            Icon(
                imageVector = LucideVectors.X,
                contentDescription =
                    ChatComposeAttachmentsCopy.REMOVE_FILE.replace("{name}", file.fileName),
                tint = RoyColors.mutedForeground,
                modifier = Modifier.size(11.dp),
            )
        }
    }
}

/**
 * One pick's metadata, read without touching its bytes.
 *
 * A provider that knows no size answers 0, which the per-file ceiling treats as
 * small: the upload itself still refuses anything the bucket will not take, and
 * guessing a size here would refuse a file the member can send.
 */
private fun readPickedFile(context: Context, uri: Uri): ChatComposeFile? =
    runCatching {
            val resolver = context.contentResolver
            var name: String? = null
            var size = -1L
            resolver
                .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (nameIndex >= 0) name = cursor.getString(nameIndex)
                        val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                        if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                            size = cursor.getLong(sizeIndex)
                        }
                    }
                }
            val fileName =
                name ?: uri.lastPathSegment?.substringAfterLast('/') ?: "file"
            val mimeType = resolver.getType(uri) ?: "application/octet-stream"
            ChatComposeFile(
                fileName = fileName,
                mimeType = mimeType,
                byteSize = if (size >= 0) size else 0L,
                previewUri = uri,
                open = {
                    resolver.openInputStream(uri)
                        ?: error("the picked file could not be opened")
                },
            )
        }
        .getOrNull()
