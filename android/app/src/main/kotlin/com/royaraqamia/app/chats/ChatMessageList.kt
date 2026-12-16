package com.royaraqamia.app.chats

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.royaraqamia.app.assistant.AssistantAction
import com.royaraqamia.app.assistant.AssistantActionCard
import com.royaraqamia.app.assistant.AssistantPanelCopy
import com.royaraqamia.app.assistant.AssistantSource
import com.royaraqamia.app.community.CommunityMarkdown
import com.royaraqamia.app.contracts.generated.ChatMessagePageResponseMessagesItem
import com.royaraqamia.app.contracts.generated.ChatMessagePageResponseMessagesItemLocation
import com.royaraqamia.app.contracts.generated.ChatMessagePageResponseMessagesItemSenderKind
import com.royaraqamia.app.contracts.generated.ChatThreadResponseThread
import com.royaraqamia.app.contracts.generated.ChatThreadResponseThreadKind
import com.royaraqamia.app.theme.LocalRoySpacing
import com.royaraqamia.app.theme.LocalRoyTypeScale
import com.royaraqamia.app.theme.RoyColors
import com.royaraqamia.app.theme.RoyTypeScale
import com.royaraqamia.app.ui.vectors.LucideVectors
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.Instant
import java.util.Locale

/**
 * What the outbox is doing with one of the member's lines (#1033).
 *
 * `Sent` is every line the server already holds, and every line the app has not
 * queued. The words are `ChatThreadCopy`'s, the same file the site reads, so a
 * queued line cannot be worded twice.
 */
enum class MessagePending {
    Sent,
    Queued,
    Failed,
}

/**
 * One conversation, drawn the same way wherever it is read (#1562).
 *
 * The conversation's screen and the floating assistant sheet (ADR-0143) are two
 * doors into one thread, so they are one list: the rows, the days between them,
 * the older page above them and the line that is still on its way are all here.
 * A surface owns only its frame — the intro above an empty conversation, the
 * trailing content below the newest line, and the composer.
 *
 * The scroll contract is part of the list, because it is what the two screens
 * would otherwise disagree about. A new line, or an answer being written, walks
 * to the end **only while the reader is already there**; an older page keeps the
 * line they were reading where it was.
 */
@Composable
fun ChatMessageList(
    thread: ChatThreadResponseThread?,
    messages: List<ChatMessagePageResponseMessagesItem>,
    mine: (ChatMessagePageResponseMessagesItem) -> Boolean,
    onDownload: (String) -> Unit,
    pending: (ChatMessagePageResponseMessagesItem) -> MessagePending = {
        MessagePending.Sent
    },
    /** The pencil hands the message to the surface's own composer. */
    onEditStart: (ChatMessagePageResponseMessagesItem) -> Unit = {},
    onDelete: (ChatMessagePageResponseMessagesItem) -> Unit = {},
    /** The platform's clipboard, the shell's to reach, so a test draws the row without one. */
    onCopy: (String) -> Unit = {},
    onRetry: (ChatMessagePageResponseMessagesItem) -> Unit = {},
    hasOlder: Boolean = false,
    onLoadOlder: () -> Unit = {},
    /** What a line with no words says; the assistant's sheet names it. */
    emptyBody: String? = null,
    /** The assistant's proposals, drawn under the lines they belong to (#1182). */
    actions: List<AssistantAction> = emptyList(),
    /** The member's answer to a proposal: `(actionId, confirm|reject)`. */
    onActionAnswer: (String, String) -> Unit = { _, _ -> },
    /** One answer is on its way; the other card's buttons wait for it. */
    busyActions: Boolean = false,
    /** What the newest answer changes: a streamed token, a pending phase. */
    followKey: Any? = messages.size,
    listState: LazyListState = rememberLazyListState(),
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues = PaddingValues(vertical = 8.dp),
    intro: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    /** A cached thread painted offline: reading and copying stay, edits wait for the network. */
    readOnly: Boolean = false,
    onOpenLocation: (Double, Double) -> Unit = { _, _ -> },
) {
    val spacing = LocalRoySpacing.current
    val type = LocalRoyTypeScale.current
    // The server keeps a tombstone for Realtime and replay; the thread draws
    // nothing for it, so a deleted line vanishes for both parties (ADR-0113).
    val visible = remember(messages) { messages.filter { it.deletedAt == null } }

    /**
     * The line the reader was looking at when they asked for an older page, and
     * its offset: after the page arrives the list scrolls back to that key rather
     * than to an index, which is stable whatever the page carried.
     */
    var anchorKey by remember { mutableStateOf<Any?>(null) }
    var anchorOffset by remember { mutableIntStateOf(0) }

    val atBottom by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            val last = info.visibleItemsInfo.lastOrNull()
            // One line of slack: a new message is already in the list when the
            // effect runs, so the reader's "at the bottom" is one item behind.
            last == null || info.totalItemsCount == 0 || last.index >= info.totalItemsCount - 2
        }
    }

    LaunchedEffect(visible.firstOrNull()?.id) {
        val key = anchorKey ?: return@LaunchedEffect
        val index = visible.indexOfFirst { it.id == key }
        anchorKey = null
        if (index >= 0) listState.scrollToItem(index, anchorOffset)
    }

    LaunchedEffect(followKey) {
        if (anchorKey != null) return@LaunchedEffect
        if (!atBottom) return@LaunchedEffect
        val target = listState.layoutInfo.totalItemsCount - 1
        if (target >= 0) listState.scrollToItem(target)
    }

    LazyColumn(
        state = listState,
        modifier = modifier,
        contentPadding = contentPadding,
        verticalArrangement = Arrangement.spacedBy(spacing.elementGapSm),
    ) {
        if (hasOlder) {
            item(key = "older") {
                TextButton(
                    onClick = {
                        val info = listState.layoutInfo.visibleItemsInfo.firstOrNull()
                        anchorKey = info?.key
                        anchorOffset = info?.offset ?: 0
                        onLoadOlder()
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = ChatThreadCopy.LOAD_OLDER,
                        style = type.xs.copy(fontWeight = FontWeight.Medium),
                        color = RoyColors.primary,
                    )
                }
            }
        }

        if (visible.isEmpty() && intro != null) {
            item(key = "intro") { intro() }
        }

        itemsIndexed(visible, key = { _, message -> message.id }) { index, message ->
            Column {
                if (ChatText.isNewDay(visible.getOrNull(index - 1)?.createdAt, message.createdAt)) {
                    DaySeparator(at = message.createdAt)
                }
                MessageRow(
                    thread = thread,
                    message = message,
                    mine = mine(message),
                    onEditStart = { onEditStart(message) },
                    onDownload = onDownload,
                    onDelete = { onDelete(message) },
                    onCopy = onCopy,
                    pending = pending(message),
                    onRetry = { onRetry(message) },
                    emptyBody = emptyBody,
                    readOnly = readOnly,
                    onOpenLocation = onOpenLocation,
                )
                actions.firstOrNull { it.messageId == message.id }?.let { action ->
                    AssistantActionCard(
                        action = action,
                        sentence = message.body.orEmpty(),
                        onAnswer = { answer -> onActionAnswer(action.id, answer) },
                        busy = busyActions,
                    )
                }
            }
        }

        if (trailing != null) {
            item(key = "trailing") { trailing() }
        }
    }
}

/** One line: its bubble, its attachments, and what the line says about itself. */
@Composable
private fun MessageRow(
    thread: ChatThreadResponseThread?,
    message: ChatMessagePageResponseMessagesItem,
    mine: Boolean,
    onEditStart: () -> Unit,
    onDownload: (String) -> Unit,
    onDelete: () -> Unit,
    onCopy: (String) -> Unit = {},
    pending: MessagePending = MessagePending.Sent,
    onRetry: () -> Unit = {},
    emptyBody: String? = null,
    readOnly: Boolean = false,
    onOpenLocation: (Double, Double) -> Unit = { _, _ -> },
) {
    val type = LocalRoyTypeScale.current
    val spacing = LocalRoySpacing.current
    val deleted = message.deletedAt != null
    val settled = pending == MessagePending.Sent
    val editable = !readOnly && mine && !deleted && settled && withinEditWindow(message.createdAt)
    // A direct or assistant thread is one-to-one, so either side removes any
    // line for both (ADR-0113 amendment). A group keeps the sender-only rule.
    val canDeleteOthers =
        thread?.kind == ChatThreadResponseThreadKind.DIRECT ||
            thread?.kind == ChatThreadResponseThreadKind.AGENT
    val deletable = !readOnly && !deleted && settled && (mine || canDeleteOthers)
    val receipt = thread?.let { ChatText.receiptOf(it, message.createdAt, mine, deleted) }

    /**
     * Copy is the one row action that is not about authorship: any settled line
     * with words can be taken out of the thread, a member's own or نور's. The
     * site draws the same control beside the pencil and the bin.
     */
    val copyable = !deleted && settled && !message.body.isNullOrBlank()
    var copied by remember(message.id) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (!copied) return@LaunchedEffect
        delay(COPIED_MARK_MS)
        copied = false
    }

    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (mine) Alignment.End else Alignment.Start,
    ) {
        Column(
            modifier =
                Modifier.fillMaxWidth(0.85f)
                    .background(
                        if (mine) RoyColors.primary else RoyColors.muted,
                        RoundedCornerShape(
                            topStart = 16.dp,
                            topEnd = 16.dp,
                            bottomStart = if (mine) 16.dp else 6.dp,
                            bottomEnd = if (mine) 6.dp else 16.dp,
                        ),
                    )
                    .padding(horizontal = spacing.elementGapSm, vertical = 6.dp),
        ) {
            message.location?.let { location ->
                LocationCard(location = location, mine = mine, onOpen = onOpenLocation)
            }

            if (message.attachments.isNotEmpty() && !deleted) {
                message.attachments.forEach { attachment ->
                    Row(
                        modifier =
                            Modifier.fillMaxWidth()
                                .clickable { onDownload(attachment.id) }
                                .padding(top = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = attachment.fileName,
                            style = type.xs,
                            color = if (mine) RoyColors.primaryForeground else RoyColors.foreground,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }

            Text(
                // The same marks the site draws (ADR-0193): the body is
                // markdown, and `CommunityMarkdown.inline` is the app's
                // one inline renderer. Editing takes over the surface's
                // composer, so the bubble always holds the saved body.
                text = remember(message.body, emptyBody) {
                    if (message.body.isNullOrBlank() && emptyBody != null) {
                        AnnotatedString(emptyBody)
                    } else {
                        CommunityMarkdown.inline(message.body.orEmpty())
                    }
                },
                style = type.small,
                color = if (mine) RoyColors.primaryForeground else RoyColors.foreground,
                modifier =
                    if (message.location != null || message.attachments.isNotEmpty()) {
                        Modifier.padding(top = 4.dp)
                    } else {
                        Modifier
                    },
            )

            if (message.senderKind == ChatMessagePageResponseMessagesItemSenderKind.AGENT &&
                !message.sources.isNullOrEmpty()
            ) {
                WebSourcesCard(
                    sources = message.sources!!.map {
                        AssistantSource(it.url, it.title, it.domain, it.publishedDate)
                    },
                    type = type,
                    readNote = message.body?.let { !Regex("\\[\\d{1,2}\\]").containsMatchIn(it) }
                        ?: true,
                )
            }
        }

        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(top = 2.dp),
        ) {
            when (pending) {
                // A queued line looks sent: the clock was a status nobody asked
                // for, and a line the device owes the server still reads as the
                // member's own words. A refused line keeps its own sentence.
                MessagePending.Queued -> Unit

                MessagePending.Failed -> {
                    Icon(
                        imageVector = LucideVectors.CircleAlert,
                        contentDescription = null,
                        tint = RoyColors.destructive,
                        modifier = Modifier.size(12.dp),
                    )
                    Text(
                        text = ChatThreadCopy.SEND_FAILED,
                        style = type.xs,
                        color = RoyColors.destructive,
                    )
                    TextButton(onClick = onRetry, contentPadding = PaddingValues(0.dp)) {
                        Text(
                            text = ChatThreadCopy.RETRY,
                            style = type.xs,
                            fontWeight = FontWeight.Bold,
                            color = RoyColors.destructive,
                        )
                    }
                }

                MessagePending.Sent -> Unit
            }
            Text(
                text = ChatText.timeAgo(message.createdAt),
                style = type.xs,
                color = RoyColors.mutedForeground.copy(alpha = 0.6f),
            )
            if (message.editedAt != null && !deleted) {
                Text(
                    text = "· ${ChatThreadCopy.EDITED}",
                    style = type.xs,
                    color = RoyColors.mutedForeground.copy(alpha = 0.6f),
                )
            }
            if (receipt != null) {
                Text(
                    text = "· $receipt",
                    style = type.xs,
                    color = RoyColors.mutedForeground.copy(alpha = 0.6f),
                )
            }
            if (copyable) {
                IconButton(
                    onClick = {
                        onCopy(message.body.orEmpty())
                        copied = true
                    },
                    modifier = Modifier.size(20.dp),
                ) {
                    Icon(
                        imageVector = if (copied) LucideVectors.Check else LucideVectors.Copy,
                        // The label says what the tap does, or that it is done;
                        // it is the site's own sentence from one copy source.
                        contentDescription =
                            if (copied) ChatThreadCopy.COPIED else ChatThreadCopy.COPY_LABEL,
                        tint = if (copied) RoyColors.success else RoyColors.mutedForeground,
                        modifier = Modifier.size(12.dp),
                    )
                }
            }
            if (deletable) {
                if (editable) {
                    IconButton(
                        onClick = onEditStart,
                        modifier = Modifier.size(20.dp),
                    ) {
                        Icon(
                            imageVector = LucideVectors.Pencil,
                            contentDescription = ChatThreadCopy.EDIT_LABEL,
                            tint = RoyColors.mutedForeground,
                            modifier = Modifier.size(12.dp),
                        )
                    }
                }
                IconButton(onClick = onDelete, modifier = Modifier.size(20.dp)) {
                    Icon(
                        imageVector = LucideVectors.Trash,
                        contentDescription = ChatThreadCopy.DELETE_LABEL,
                        tint = RoyColors.mutedForeground,
                        modifier = Modifier.size(12.dp),
                    )
                }
            }
        }
    }
}

/** A shared point in the thread: coordinates or place name, opening the phone's map app. */
@Composable
private fun LocationCard(
    location: ChatMessagePageResponseMessagesItemLocation,
    mine: Boolean,
    onOpen: (Double, Double) -> Unit,
) {
    val type = LocalRoyTypeScale.current
    val label = location.label?.trim().orEmpty()
    val coordinates = String.format(Locale.ROOT, "%.5f, %.5f", location.latitude, location.longitude)
    Column(
        modifier =
            Modifier.fillMaxWidth()
                .padding(bottom = 4.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(if (mine) Color.Black.copy(alpha = 0.10f) else RoyColors.background.copy(alpha = 0.5f))
                .clickable { onOpen(location.latitude, location.longitude) }
                .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                imageVector = LucideVectors.MapPin,
                contentDescription = null,
                tint = if (mine) RoyColors.primaryForeground else RoyColors.foreground,
                modifier = Modifier.size(14.dp),
            )
            Text(
                text = label.ifEmpty { coordinates },
                style = type.small.copy(fontWeight = FontWeight.Medium),
                color = if (mine) RoyColors.primaryForeground else RoyColors.foreground,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            text = ChatThreadCopy.LOCATION_OPEN_MAPS + " ↗",
            style = type.xs,
            color =
                if (mine) RoyColors.primaryForeground.copy(alpha = 0.8f)
                else RoyColors.mutedForeground,
        )
    }
}

@Composable
private fun DaySeparator(at: String) {
    Text(
        text = ChatText.dayOf(at),
        style = LocalRoyTypeScale.current.xs.copy(fontWeight = FontWeight.Medium),
        color = RoyColors.mutedForeground.copy(alpha = 0.8f),
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
    )
}

/** The site's edit window, mirrored by the RLS policy. */
private val EDIT_WINDOW: Duration = Duration.ofMinutes(15)

/** How long the copy tick stays up, the site's two seconds. */
private const val COPIED_MARK_MS = 2_000L

/** Whether the line is still inside the window a member may edit it in. */
private fun withinEditWindow(createdAtIso: String): Boolean {
    val createdAt = runCatching { Instant.parse(createdAtIso) }.getOrNull() ?: return false
    return Duration.between(createdAt, Instant.now()) < EDIT_WINDOW
}

/**
 * What a web answer was read from (ADR-0206), under the reply in both clients.
 * The numbers match the markers the server put in the answer; the row itself is
 * the link, so a citation is one press away.
 */
@Composable
internal fun WebSourcesCard(
    sources: List<AssistantSource>,
    type: RoyTypeScale,
    readNote: Boolean = false,
) {
    if (sources.isEmpty()) return
    Column(
        modifier =
            Modifier.fillMaxWidth()
                .background(RoyColors.mutedForeground.copy(alpha = 0.06f), RoundedCornerShape(10.dp))
                .padding(8.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(
            text = AssistantPanelCopy.SOURCES_TITLE,
            style = type.xs.copy(fontWeight = FontWeight.Bold),
            color = RoyColors.foreground,
        )
        if (readNote) {
            Text(
                text = AssistantPanelCopy.SOURCES_READ,
                style = type.xs,
                color = RoyColors.mutedForeground,
            )
        }
        sources.forEachIndexed { index, source ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Text(
                    text = "[${index + 1}]",
                    style = type.xs,
                    color = RoyColors.mutedForeground,
                )
                Column(Modifier.weight(1f)) {
                    Text(
                        text = source.title.ifBlank { source.domain },
                        style = type.xs,
                        color = RoyColors.foreground,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = source.domain,
                        style = type.xs,
                        color = RoyColors.mutedForeground,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Icon(
                    imageVector = LucideVectors.ExternalLink,
                    contentDescription = null,
                    tint = RoyColors.mutedForeground,
                    modifier = Modifier.size(12.dp),
                )
            }
        }
    }
}

