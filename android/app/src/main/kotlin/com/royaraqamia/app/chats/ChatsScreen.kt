package com.royaraqamia.app.chats

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.royaraqamia.app.assistant.AssistantName
import com.royaraqamia.app.assistant.AssistantPanelCopy
import com.royaraqamia.app.assistant.AssistantPhase
import com.royaraqamia.app.assistant.AssistantTurn
import com.royaraqamia.app.assistant.AssistantTurnStore
import com.royaraqamia.app.contracts.ApiError
import com.royaraqamia.app.contracts.ApiResult
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItem
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemKind
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemMyStatus
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemSpecialistScope
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemStatus
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemTurnPhase
import androidx.compose.foundation.shape.RoundedCornerShape
import com.royaraqamia.app.shared.NeedsConnection
import com.royaraqamia.app.shared.NeedsConnectionState
import com.royaraqamia.app.shared.ReadFailureNotice
import com.royaraqamia.app.shared.ReadFailureState
import com.royaraqamia.app.theme.LocalRoySpacing
import com.royaraqamia.app.theme.LocalRoyTypeScale
import com.royaraqamia.app.theme.Recipes
import com.royaraqamia.app.theme.RoyColors
import com.royaraqamia.app.ui.vectors.LucideVectors
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The notification centre's Chats tab, as a screen (#819).
 *
 * It is the app's half of `frontend/ui/chats/chats-panel.tsx`: the same count
 * line, the same assistant row, the same requests waiting on this member with
 * their two answers, the same rows with their last line, time and unread badge,
 * and the same empty state. Every sentence comes from [ChatsListCopy], generated
 * from the file the site's module is generated from.
 *
 * The assistant's row is offered like any other: every plan has an allowance, a
 * small free one and the paid day beside it (#1456), so there is no lock to draw.
 * The thread itself says when a spent day returns.
 *
 * The floating action opens the site's new-conversation screen: the member picker
 * and the group form are their own surface (`/chats/new`, [ChatNewScreen]), ported
 * in #934 and drawn off until its gate passes.
 */
@Composable
fun ChatsScreen(
    repository: ChatsRepository,
    modifier: Modifier = Modifier,
    /** The member's presence stream; absent in a test or a tree without Realtime. */
    presence: ChatPresenceSource? = null,
    /** The assistant's turns, owned above the sheet so a closed panel keeps them. */
    assistantTurns: AssistantTurnStore? = null,
    onOpenThread: (String) -> Unit = {},
    onOpenAssistant: (String) -> Unit = {},
    onNewChat: () -> Unit = {},
) {
    val scope = rememberCoroutineScope()

    var state by remember { mutableStateOf<ChatsUiState?>(null) }
    var attempts by remember { mutableStateOf(0) }
    var failure by remember { mutableStateOf<String?>(null) }
    var assistantBusy by remember { mutableStateOf(false) }
    var answering by remember { mutableStateOf<Answering?>(null) }
    var busy by remember { mutableStateOf(false) }
    /** The live state each row is drawing, keyed by conversation id. */
    var presenceByThread by remember { mutableStateOf<Map<String, ChatPresenceEvent>>(emptyMap()) }
    var presenceStamps by remember { mutableStateOf<Map<String, Long>>(emptyMap()) }

    // The assistant's live turns, keyed by conversation. The sheet may be closed;
    // the row still draws what نور is doing (ADR-0173).
    val runningTurns =
        if (assistantTurns != null) {
            assistantTurns.turns.collectAsState().value
        } else {
            emptyMap()
        }

    // A turn whose id survived a closed sheet or a killed app rejoins here. The
    // store keeps the reader above the screen; this only reopens it when the
    // member comes back to the thread (ADR-0233).
    LaunchedEffect(assistantTurns, state) {
        val threads = (state as? ChatsUiState.Live)?.threads.orEmpty()
        threads.forEach { assistantTurns?.resume(it.id) }
    }

    // One subscription per row that can be heard: presence is the conversation's
    // (ADR-0167), and the sender is checked against the row's own counterpart.
    val selfId = repository.selfId()
    val directThreadIds =
        remember(state) {
            (state as? ChatsUiState.Live)
                ?.threads
                ?.filter {
                    it.kind == ChatThreadsResponseThreadsItemKind.DIRECT &&
                        it.status == ChatThreadsResponseThreadsItemStatus.ACTIVE &&
                        it.myStatus == ChatThreadsResponseThreadsItemMyStatus.ACTIVE &&
                        it.counterpart != null
                }?.map { it.id }
                ?.toSet()
                .orEmpty()
        }
    LaunchedEffect(presence, selfId, directThreadIds) {
        val source = presence ?: return@LaunchedEffect
        if (selfId == null || directThreadIds.isEmpty()) return@LaunchedEffect
        val subscription = source.listen(directThreadIds, selfId) { event ->
            if (event.state == ChatPresence.STOP) {
                presenceByThread = presenceByThread - event.conversationId
                presenceStamps = presenceStamps - event.conversationId
            } else {
                presenceByThread = presenceByThread + (event.conversationId to event)
                presenceStamps = presenceStamps + (event.conversationId to System.currentTimeMillis())
            }
        }
        try {
            awaitCancellation()
        } finally {
            subscription.close()
        }
    }

    // The reader forgets a row on its own window, so a dropped stop cannot pin it.
    LaunchedEffect(presenceByThread, presenceStamps) {
        if (presenceByThread.isEmpty()) return@LaunchedEffect
        delay(1_000)
        val now = System.currentTimeMillis()
        presenceByThread =
            presenceByThread.filter { (id, event) ->
                val stamp = presenceStamps[id] ?: 0L
                val window =
                    if (event.state == ChatPresenceState.Recording.wire) {
                        ChatPresence.RECORDING_TIMEOUT_MS
                    } else {
                        ChatPresence.TYPING_TIMEOUT_MS
                    }
                now - stamp <= window
            }
    }

    LaunchedEffect(repository, attempts) {
        // The device's last answer first (#1127): a cold launch with the radio
        // off paints the rows the previous read wrote, then asks again.
        val cached = repository.cachedThreads()
        state = if (cached.isNotEmpty()) ChatsUiState.of(cached) else null
        failure = null

        state =
            when (val result = repository.threads()) {
                is ApiResult.Success -> ChatsUiState.of(result.value)
                is ApiResult.Failure ->
                    ChatsUiState.Unavailable(offline = result.error is ApiError.Network)
            }
    }

    /** A request's answer: the dialog asks, this sends, and the list reads again. */
    fun answer(thread: ChatThreadsResponseThreadsItem, accept: Boolean) {
        if (busy) return
        scope.launch {
            busy = true
            failure =
                when (val result = repository.respond(thread.id, accept)) {
                    is ApiResult.Success -> {
                        attempts += 1
                        null
                    }
                    is ApiResult.Failure ->
                        ChatFailure.sentenceOf(result.error) ?: ChatThreadCopy.REQUEST_FAILED
                }
            busy = false
            answering = null
        }
    }

    fun openAssistant() {
        if (assistantBusy) return
        scope.launch {
            assistantBusy = true
            when (val result = repository.startAssistant()) {
                is ApiResult.Success -> {
                    val id = result.value.conversationId
                    if (id != null) onOpenAssistant(id) else failure = ChatsListCopy.ASSISTANT_FAILED
                }
                is ApiResult.Failure ->
                    failure = ChatFailure.sentenceOf(result.error) ?: ChatsListCopy.ASSISTANT_FAILED
            }
            assistantBusy = false
        }
    }

    Box(modifier = modifier.fillMaxSize()) {
        when (val shown = state) {
            null -> ChatsSkeleton()
            ChatsUiState.Empty -> EmptyChats()
            is ChatsUiState.Unavailable ->
                Unavailable(offline = shown.offline, onRetry = { attempts += 1 })
            is ChatsUiState.Live ->
                ChatsList(
                    threads = shown.threads,
                    presence = presenceByThread,
                    runningTurns = runningTurns,
                    assistantBusy = assistantBusy,
                    failure = failure,
                    onAnswer = { thread, accept -> answering = Answering(thread, accept) },
                    onOpenAssistant = ::openAssistant,
                    onOpenThread = onOpenThread,
                    onNewChat = onNewChat,
                )
        }
    }

    val pending = answering
    if (pending != null) {
        val accept = pending.accept
        AlertDialog(
            onDismissRequest = { if (!busy) answering = null },
            title = {
                Text(
                    text =
                        if (accept) ChatsListCopy.CONFIRM_ACCEPT_TITLE
                        else ChatsListCopy.CONFIRM_DECLINE_TITLE,
                    style = LocalRoyTypeScale.current.h3.copy(fontWeight = FontWeight.Bold),
                )
            },
            text = {
                Text(
                    text = answerSentence(pending.thread, accept),
                    style = LocalRoyTypeScale.current.small,
                )
            },
            confirmButton = {
                TextButton(onClick = { answer(pending.thread, accept) }, enabled = !busy) {
                    Text(
                        text = if (accept) ChatsListCopy.ACCEPT else ChatsListCopy.DECLINE,
                        style = LocalRoyTypeScale.current.small.copy(fontWeight = FontWeight.Bold),
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { answering = null }, enabled = !busy) {
                    Text(text = ChatsListCopy.CANCEL, style = LocalRoyTypeScale.current.small)
                }
            },
            containerColor = RoyColors.card,
        )
    }

}

/** What the dialog is asking about. */
private data class Answering(val thread: ChatThreadsResponseThreadsItem, val accept: Boolean)

/** The sentence a confirm dialog shows for the request. */
private fun answerSentence(thread: ChatThreadsResponseThreadsItem, accept: Boolean): String {
    return if (accept) {
        ChatsListCopy.ACCEPT_DIRECT_MESSAGE.replace("{title}", thread.title)
    } else {
        ChatsListCopy.DECLINE_DIRECT_MESSAGE
    }
}

/** The rows, the requests above them, and the one action that starts a chat. */
@Composable
private fun ChatsList(
    threads: List<ChatThreadsResponseThreadsItem>,
    presence: Map<String, ChatPresenceEvent>,
    runningTurns: Map<String, AssistantTurn>,
    assistantBusy: Boolean,
    failure: String?,
    onAnswer: (ChatThreadsResponseThreadsItem, Boolean) -> Unit,
    onOpenAssistant: () -> Unit,
    onOpenThread: (String) -> Unit,
    onNewChat: () -> Unit,
) {
    val spacing = LocalRoySpacing.current
    val type = LocalRoyTypeScale.current

    val pending =
        threads.filter {
            it.kind != ChatThreadsResponseThreadsItemKind.GROUP &&
                (it.myStatus == ChatThreadsResponseThreadsItemMyStatus.REQUESTED ||
                    it.myStatus == ChatThreadsResponseThreadsItemMyStatus.INVITED)
        }
    /**
     * The general assistant is the list's first row, always (chats-panel.tsx and
     * `list_chat_threads` carry the same rule): it is what the product is sold
     * on, and `last_message_at` order buried it under every newer conversation.
     * A specialist is a different assistant, so it is ordered with everybody
     * else by recency rather than pinned (#2011). The rule is in [chatsSections]
     * so the site and the app are held to one answer (#2013).
     */
    val sections = chatsSections(threads)
    val assistant = sections.assistant
    val open = sections.open
    val hasAssistant = assistant != null

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding =
                PaddingValues(
                    start = spacing.containerPadding,
                    end = spacing.containerPadding,
                    top = spacing.elementGapSm,
                    // Room for the floating action, which is the list's only
                    // primary control and never a row inside it.
                    bottom = spacing.section,
                ),
            verticalArrangement = Arrangement.spacedBy(spacing.elementGapSm),
        ) {
            if (failure != null) {
                item {
                    Text(
                        text = failure,
                        style = type.xs.copy(fontWeight = FontWeight.Medium),
                        color = RoyColors.destructive,
                        modifier =
                            Modifier.fillMaxWidth()
                                .background(
                                    RoyColors.destructive.copy(alpha = 0.1f),
                                    RoundedCornerShape(12.dp),
                                )
                                .padding(horizontal = spacing.elementGapSm, vertical = spacing.elementGapSm),
                    )
                }
            }

            if (!hasAssistant) {
                item {
                    AssistantRow(
                        busy = assistantBusy,
                        onOpen = onOpenAssistant,
                    )
                }
            }

            if (assistant != null) {
                item {
                    Column(
                        modifier =
                            Modifier.fillMaxWidth()
                                .border(
                                    1.dp,
                                    RoyColors.primary.copy(alpha = 0.25f),
                                    Recipes.Card.radius,
                                )
                                .background(
                                    RoyColors.primary.copy(alpha = 0.05f),
                                    Recipes.Card.radius,
                                ),
                    ) {
                        ThreadRow(
                            thread = assistant,
                            presence = null,
                            assistantTurn = runningTurns[assistant.id],
                            onOpen = onOpenThread,
                        )
                    }
                }
            }

            if (pending.isNotEmpty()) {
                item {
                    SectionLabel(text = ChatsListCopy.REQUESTS_LABEL)
                }
                items(pending, key = { it.id }) { thread ->
                    RequestRow(thread = thread, onAnswer = onAnswer)
                }
            }

            if (open.isNotEmpty()) {
                item {
                    Column(
                        modifier =
                            Modifier.fillMaxWidth()
                                .border(1.dp, RoyColors.border.copy(alpha = 0.7f), Recipes.Card.radius)
                                .background(Recipes.Card.container, Recipes.Card.radius)
                    ) {
                        open.forEachIndexed { index, thread ->
                            if (index > 0) {
                                HorizontalDivider(color = RoyColors.border.copy(alpha = 0.4f))
                            }
                            ThreadRow(
                                thread = thread,
                                presence = presence[thread.id],
                                onOpen = onOpenThread,
                            )
                        }
                    }
                }
            } else if (pending.isEmpty() && assistant == null) {
                item { EmptyChats() }
            }
        }

        ExtendedFloatingActionButton(
            onClick = onNewChat,
            modifier =
                Modifier.align(Alignment.BottomEnd).padding(spacing.containerPadding),
            containerColor = RoyColors.primary,
            contentColor = RoyColors.primaryForeground,
            icon = {
                Icon(
                    imageVector = LucideVectors.Plus,
                    contentDescription = null,
                    modifier = Modifier.size(Recipes.Glyph.md),
                )
            },
            text = {
                Text(
                    text = ChatNewCopy.NEW_CHAT,
                    style = type.small.copy(fontWeight = FontWeight.Bold),
                )
            },
        )
    }
}

/** The assistant's row: offered like any other, and the way into its thread. */
@Composable
private fun AssistantRow(
    busy: Boolean,
    onOpen: () -> Unit,
) {
    val type = LocalRoyTypeScale.current
    val spacing = LocalRoySpacing.current

    Row(
        modifier =
            Modifier.fillMaxWidth()
                .border(1.dp, RoyColors.border.copy(alpha = 0.7f), Recipes.Card.radius)
                .background(Recipes.Card.container, Recipes.Card.radius)
                .clickable(enabled = !busy, onClick = onOpen)
                .padding(spacing.cardPadding),
        horizontalArrangement = Arrangement.spacedBy(spacing.elementGapSm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(36.dp),
            contentAlignment = Alignment.Center,
        ) {
            AssistantMark(size = 36.dp)
        }

        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = AssistantName.inText(ChatsListCopy.ASSISTANT_TITLE),
                style = type.small.copy(fontWeight = FontWeight.Bold),
                color = RoyColors.foreground,
            )
            Text(
                text = ChatsListCopy.ASSISTANT_BODY,
                style = type.xs,
                color = RoyColors.mutedForeground,
                modifier = Modifier.padding(top = spacing.elementGapSm / 2),
            )
        }
    }
}

/** A request waiting on this member, with the two answers it can be given. */
@Composable
private fun RequestRow(
    thread: ChatThreadsResponseThreadsItem,
    onAnswer: (ChatThreadsResponseThreadsItem, Boolean) -> Unit,
) {
    val type = LocalRoyTypeScale.current
    val spacing = LocalRoySpacing.current

    Column(
        modifier =
            Modifier.fillMaxWidth()
                .border(1.dp, RoyColors.primary.copy(alpha = 0.2f), Recipes.Card.radius)
                .background(RoyColors.primary.copy(alpha = 0.05f), Recipes.Card.radius)
                .padding(spacing.cardPadding),
        verticalArrangement = Arrangement.spacedBy(spacing.elementGapSm),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(spacing.elementGapSm)) {
            GroupMark(dimmed = false)
            Column {
                Text(
                    text = thread.title,
                    style = type.small.copy(fontWeight = FontWeight.Bold),
                    color = RoyColors.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = ChatsListCopy.REQUEST_DIRECT,
                    style = type.xs,
                    color = RoyColors.mutedForeground,
                )
            }
        }

        Row(
            horizontalArrangement = Arrangement.spacedBy(spacing.elementGapSm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // The site's Hero pill, compact: `h-11 px-6 text-sm` over the CTA recipe.
            Box(
                modifier =
                    Modifier.height(44.dp)
                        .shadow(
                            elevation = Recipes.Cta.bloomY,
                            shape = Recipes.Cta.radius,
                            ambientColor = Recipes.Cta.bloom,
                            spotColor = Recipes.Cta.bloom,
                        )
                        .clip(Recipes.Cta.radius)
                        .background(Brush.horizontalGradient(Recipes.Cta.stops))
                        .border(Recipes.Cta.border, Recipes.Cta.radius)
                        .clickable { onAnswer(thread, true) }
                        .padding(horizontal = 24.dp),
                contentAlignment = Alignment.Center,
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = LucideVectors.Check,
                        contentDescription = null,
                        tint = Recipes.Cta.content,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(
                        text = ChatsListCopy.ACCEPT,
                        style = type.small.copy(fontWeight = FontWeight.Bold),
                        color = Recipes.Cta.content,
                        maxLines = 1,
                    )
                }
            }

            Box(
                modifier =
                    Modifier.height(44.dp)
                        .clip(Recipes.Cta.radius)
                        .border(1.dp, RoyColors.border.copy(alpha = 0.7f), Recipes.Cta.radius)
                        .clickable { onAnswer(thread, false) }
                        .padding(horizontal = 24.dp),
                contentAlignment = Alignment.Center,
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = LucideVectors.X,
                        contentDescription = null,
                        tint = RoyColors.mutedForeground,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(
                        text = ChatsListCopy.DECLINE,
                        style = type.small.copy(fontWeight = FontWeight.Bold),
                        color = RoyColors.mutedForeground,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

/** One open conversation: its identity, its last line, its time and its badge. */
@Composable
private fun ThreadRow(
    thread: ChatThreadsResponseThreadsItem,
    presence: ChatPresenceEvent?,
    assistantTurn: AssistantTurn? = null,
    onOpen: (String) -> Unit,
) {
    val type = LocalRoyTypeScale.current
    val spacing = LocalRoySpacing.current
    /** Only the row's own counterpart may put words in its mouth (ADR-0165). */
    val live =
        presence
            ?.takeIf { it.userId == thread.counterpart?.id }
            ?.presence
    /**
     * One row's identity: the pinned general assistant's name, a specialist's
     * numbered title with the catalogue's mark and act/advise badge, or a
     * person's face (#2013). The mark glyph is the catalogue name, never a word
     * this file retypes.
     */
    val identity = chatRowIdentity(thread, AssistantName.DEFAULT)
    /**
     * نور's row draws her turn's phase, or "waiting for you" from the server's
     * own open-proposal count; a member's draws the presence stream (ADR-0173).
     * This device's live turn is the freshest; the server's projected phase
     * covers a cold start or another device (#2011).
     */
    val liveText =
        if (thread.kind == ChatThreadsResponseThreadsItemKind.AGENT) {
            when (assistantTurn?.phase) {
                AssistantPhase.Thinking -> AssistantPanelCopy.THINKING
                AssistantPhase.Writing -> AssistantPanelCopy.WRITING
                AssistantPhase.Tool -> assistantTurn?.toolLabel
                AssistantPhase.Proposal -> AssistantPanelCopy.NEEDS_YOU
                null ->
                    when (identity.serverPhase) {
                        ChatThreadsResponseThreadsItemTurnPhase.RUNNING -> ChatsListCopy.RUNNING_REPLY
                        ChatThreadsResponseThreadsItemTurnPhase.WAITING -> ChatsListCopy.WAITING_REPLY
                        null ->
                            if ((thread.openActions ?: 0) > 0) AssistantPanelCopy.NEEDS_YOU else null
                    }
            }
        } else {
            when (live) {
                ChatPresenceState.Typing -> ChatsListCopy.TYPING_NOW
                ChatPresenceState.Recording -> ChatsListCopy.RECORDING_NOW
                null -> null
            }
        }

    /**
     * The member's own unsent draft; a live typing line still wins. A draft can
     * stage files without words, and the row then names the kinds the way a
     * sent line does (#2419).
     */
    val draftBody = thread.myDraft?.body?.takeIf { it.isNotBlank() }
    val draftMimeTypes = thread.myDraft?.attachmentMimeTypes.orEmpty()

    Row(
        modifier =
            Modifier.fillMaxWidth()
                .clickable { onOpen(thread.id) }
                .padding(horizontal = spacing.cardPadding, vertical = spacing.elementGapSm + 2.dp),
        horizontalArrangement = Arrangement.spacedBy(spacing.elementGapSm),
        verticalAlignment = Alignment.Top,
    ) {
        val variant = identity.markVariant
        when {
            variant != null -> SpecialistMark(variant = variant, name = identity.markName)
            thread.kind == ChatThreadsResponseThreadsItemKind.AGENT -> AssistantMark(size = 36.dp)
            else -> GroupMark(dimmed = thread.kind != ChatThreadsResponseThreadsItemKind.GROUP)
        }

        Column(modifier = Modifier.weight(1f)) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(spacing.elementGapSm / 2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = identity.label,
                    style = type.small.copy(fontWeight = FontWeight.Bold),
                    color = RoyColors.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                identity.scope?.let { scope ->
                    Text(
                        text =
                            if (scope == ChatThreadsResponseThreadsItemSpecialistScope.ACTS) {
                                ChatsListCopy.ACTS_BADGE
                            } else {
                                ChatsListCopy.ADVISES_BADGE
                            },
                        style = type.xs.copy(fontWeight = FontWeight.Bold),
                        color =
                            if (scope == ChatThreadsResponseThreadsItemSpecialistScope.ACTS) {
                                RoyColors.primary
                            } else {
                                RoyColors.mutedForeground
                            },
                        maxLines = 1,
                        modifier =
                            Modifier.background(
                                if (scope == ChatThreadsResponseThreadsItemSpecialistScope.ACTS) {
                                    RoyColors.primary.copy(alpha = 0.1f)
                                } else {
                                    RoyColors.muted.copy(alpha = 0.5f)
                                },
                                CircleShape,
                            )
                            .padding(horizontal = spacing.elementGapSm, vertical = 1.dp),
                    )
                }
            }
            if (thread.status == ChatThreadsResponseThreadsItemStatus.DECLINED) {
                Text(
                    text = previewOf(thread).text,
                    style = type.xs,
                    color = RoyColors.mutedForeground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = spacing.elementGapSm / 2),
                )
            } else if (liveText != null) {
                ChatPresenceLine(
                    label = liveText,
                    style = type.xs,
                    color = RoyColors.primary,
                    modifier = Modifier.padding(top = spacing.elementGapSm / 2),
                )
            } else if (draftBody != null || draftMimeTypes.isNotEmpty()) {
                DraftLine(
                    text = draftBody,
                    preview =
                        if (draftBody == null) attachmentsPreview(draftMimeTypes) else null,
                    modifier = Modifier.padding(top = spacing.elementGapSm / 2),
                )
            } else {
                PreviewLine(
                    preview = previewOf(thread),
                    modifier = Modifier.padding(top = spacing.elementGapSm / 2),
                )
            }
        }

        Column(horizontalAlignment = Alignment.End) {
            if (thread.lastMessageAt != null) {
                Text(
                    text = ChatText.timeAgo(thread.lastMessageAt),
                    style = type.xs,
                    color = RoyColors.mutedForeground.copy(alpha = 0.6f),
                    maxLines = 1,
                )
            }
            val unread = thread.unreadCount.toInt()
            if (unread > 0) {
                Box(
                    modifier =
                        Modifier.padding(top = spacing.elementGapSm / 2)
                            .size(width = 20.dp, height = 20.dp)
                            .background(RoyColors.primary, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text =
                            if (unread > UNREAD_MAX) ChatsListCopy.UNREAD_OVERFLOW
                            else unread.toString(),
                        style = type.xs.copy(fontWeight = FontWeight.Bold),
                        color = RoyColors.primaryForeground,
                    )
                }
            }
        }
    }
}

/** The glyph and the words a row draws under its title. */
private enum class ChatPreviewKind { Image, Video, Voice, Audio, File, Mixed, Location, Drawing }

private data class ChatPreview(val kind: ChatPreviewKind?, val text: String)

/**
 * A message carries at most five files (`CHAT_ATTACHMENTS_PER_MESSAGE_MAX`), so
 * the drawable counts are 1, 2 and 3-5. The shared `arabicCount` also answers
 * 11-99 and the round hundreds, which no row can reach; three forms keep this
 * screen out of the shipped-weight budget.
 */
private data class CountForms(val one: String, val two: String, val few: String)

private fun counted(count: Int, forms: CountForms): String =
    when (count) {
        1 -> forms.one
        2 -> forms.two
        else -> forms.few.replace("{count}", count.toString())
    }

private val IMAGE_FORMS =
    CountForms(
        one = ChatsListCopy.IMAGE_ONE,
        two = ChatsListCopy.IMAGE_TWO,
        few = ChatsListCopy.IMAGE_FEW,
    )

private val VIDEO_FORMS =
    CountForms(
        one = ChatsListCopy.VIDEO_ONE,
        two = ChatsListCopy.VIDEO_TWO,
        few = ChatsListCopy.VIDEO_FEW,
    )

private val VOICE_FORMS =
    CountForms(
        one = ChatsListCopy.VOICE_ONE,
        two = ChatsListCopy.VOICE_TWO,
        few = ChatsListCopy.VOICE_FEW,
    )

private val AUDIO_FORMS =
    CountForms(
        one = ChatsListCopy.AUDIO_ONE,
        two = ChatsListCopy.AUDIO_TWO,
        few = ChatsListCopy.AUDIO_FEW,
    )

private val FILE_FORMS =
    CountForms(
        one = ChatsListCopy.FILE_ONE,
        two = ChatsListCopy.FILE_TWO,
        few = ChatsListCopy.FILE_FEW,
    )

/** A message that mixed kinds: one word for the set, never a guessed kind. */
private val MIXED_FORMS =
    CountForms(
        one = ChatsListCopy.MIXED_ONE,
        two = ChatsListCopy.MIXED_TWO,
        few = ChatsListCopy.MIXED_FEW,
    )

/** The recorder's own containers, the same three the web preview treats as voice. */
private val VOICE_NOTE_MIMES = setOf("audio/wav", "audio/x-wav", "audio/wave")

/** The line under a row's title: the tombstone, the point, the files or the words. */
private fun previewOf(thread: ChatThreadsResponseThreadsItem): ChatPreview {
    if (thread.status == ChatThreadsResponseThreadsItemStatus.DECLINED) {
        return ChatPreview(null, ChatsListCopy.DECLINED_LABEL)
    }
    val line = thread.lastMessage ?: return ChatPreview(null, ChatsListCopy.NO_MESSAGES)
    val body = line.body?.trim()
    if (!body.isNullOrEmpty()) return ChatPreview(null, body)
    if (line.hasLocation == true) {
        return ChatPreview(ChatPreviewKind.Location, ChatsListCopy.LOCATION)
    }
    val mimeTypes = line.attachmentMimeTypes.orEmpty()
    if (mimeTypes.isNotEmpty()) return attachmentsPreview(mimeTypes)
    // A row cached before the MIME list existed still has the old flag.
    if (line.hasAttachments) return ChatPreview(ChatPreviewKind.File, counted(1, FILE_FORMS))
    if (line.hasVisual == true) {
        return ChatPreview(ChatPreviewKind.Drawing, ChatsListCopy.DRAWING)
    }
    return ChatPreview(null, ChatsListCopy.NO_MESSAGES)
}

private fun attachmentsPreview(mimeTypes: List<String>): ChatPreview {
    val kinds = mimeTypes.map(::attachmentKind)
    val first = kinds.first()
    val same = kinds.all { it == first }
    val kind = if (same) first else ChatPreviewKind.Mixed
    return ChatPreview(kind, counted(mimeTypes.size, formsFor(kind)))
}

/** The same rule the bubble uses, so the list cannot name a file differently. */
private fun attachmentKind(mimeType: String): ChatPreviewKind {
    val mime = mimeType.trim().lowercase().substringBefore(';').trim()
    return when {
        mime.startsWith("image/") && mime != "image/svg+xml" -> ChatPreviewKind.Image
        mime.startsWith("video/") -> ChatPreviewKind.Video
        mime in VOICE_NOTE_MIMES -> ChatPreviewKind.Voice
        mime.startsWith("audio/") -> ChatPreviewKind.Audio
        else -> ChatPreviewKind.File
    }
}

private fun formsFor(kind: ChatPreviewKind): CountForms =
    when (kind) {
        ChatPreviewKind.Image -> IMAGE_FORMS
        ChatPreviewKind.Video -> VIDEO_FORMS
        ChatPreviewKind.Voice -> VOICE_FORMS
        ChatPreviewKind.Audio -> AUDIO_FORMS
        ChatPreviewKind.File -> FILE_FORMS
        else -> MIXED_FORMS
    }

@Composable
private fun PreviewLine(preview: ChatPreview, modifier: Modifier = Modifier) {
    val type = LocalRoyTypeScale.current
    val spacing = LocalRoySpacing.current
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(spacing.elementGapSm / 2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        preview.kind?.let { kind ->
            Icon(
                imageVector = previewIcon(kind),
                contentDescription = null,
                tint = RoyColors.mutedForeground,
                modifier = Modifier.size(14.dp),
            )
        }
        Text(
            text = preview.text,
            style = type.xs,
            color = RoyColors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
    }
}

private fun previewIcon(kind: ChatPreviewKind): ImageVector =
    when (kind) {
        ChatPreviewKind.Image -> LucideVectors.Camera
        ChatPreviewKind.Video -> LucideVectors.Play
        ChatPreviewKind.Voice -> LucideVectors.Mic
        ChatPreviewKind.Audio -> LucideVectors.Mic
        ChatPreviewKind.File -> LucideVectors.Paperclip
        ChatPreviewKind.Mixed -> LucideVectors.Paperclip
        ChatPreviewKind.Location -> LucideVectors.MapPin
        ChatPreviewKind.Drawing -> LucideVectors.Camera
    }

/** The member's own unsent draft, behind the list's «مسودَّة:» label. */
@Composable
private fun DraftLine(text: String?, preview: ChatPreview? = null, modifier: Modifier = Modifier) {
    val type = LocalRoyTypeScale.current
    val spacing = LocalRoySpacing.current
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(spacing.elementGapSm / 2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = ChatsListCopy.DRAFT_LABEL,
            style = type.xs.copy(fontWeight = FontWeight.Bold),
            color = RoyColors.primary,
            maxLines = 1,
        )
        if (text != null) {
            Text(
                text = text,
                style = type.xs,
                color = RoyColors.mutedForeground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        } else if (preview != null) {
            preview.kind?.let { kind ->
                Icon(
                    imageVector = previewIcon(kind),
                    contentDescription = null,
                    tint = RoyColors.mutedForeground,
                    modifier = Modifier.size(14.dp),
                )
            }
            Text(
                text = preview.text,
                style = type.xs,
                color = RoyColors.mutedForeground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/** A group is a room rather than one member's face, so it draws the site's glyph. */
@Composable
private fun GroupMark(dimmed: Boolean) {
    Box(
        modifier =
            Modifier.size(36.dp)
                .border(1.dp, RoyColors.border.copy(alpha = 0.4f), CircleShape)
                .background(
                    if (dimmed) RoyColors.muted.copy(alpha = 0.6f) else RoyColors.muted.copy(alpha = 0.3f),
                    CircleShape,
                ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = LucideVectors.Users,
            contentDescription = null,
            tint = RoyColors.mutedForeground.copy(alpha = 0.8f),
            modifier = Modifier.size(Recipes.Glyph.sm),
        )
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text = text,
        style = LocalRoyTypeScale.current.xs.copy(fontWeight = FontWeight.Bold),
        color = RoyColors.mutedForeground,
    )
}

/** Nothing yet: the site's glyph, its title and its sentence. */
@Composable
private fun EmptyChats() {
    val type = LocalRoyTypeScale.current
    val spacing = LocalRoySpacing.current

    Column(
        modifier =
            Modifier.fillMaxWidth()
                .padding(vertical = spacing.section),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(spacing.elementGapSm),
    ) {
        Box(
            modifier =
                Modifier.size(56.dp)
                    .background(RoyColors.muted.copy(alpha = 0.5f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = LucideVectors.MessagesSquare,
                contentDescription = null,
                tint = RoyColors.mutedForeground,
                modifier = Modifier.size(Recipes.Glyph.md),
            )
        }
        Text(
            text = ChatsListCopy.EMPTY_TITLE,
            style = type.small.copy(fontWeight = FontWeight.Bold),
            color = RoyColors.foreground,
            textAlign = TextAlign.Center,
        )
        Text(
            text = ChatsListCopy.EMPTY_BODY,
            style = type.xs,
            color = RoyColors.mutedForeground,
            textAlign = TextAlign.Center,
        )
    }
}

/** Nothing to show: an unreachable server, or one that refused the read. */
@Composable
private fun Unavailable(offline: Boolean, onRetry: () -> Unit) {
    Column(
        modifier =
            Modifier.fillMaxSize()
                .padding(LocalRoySpacing.current.containerPadding),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        if (offline) {
            NeedsConnection(
                message = ChatsListCopy.LIST_ERROR,
                state = NeedsConnectionState.Block,
                onRetry = onRetry,
            )
        } else {
            ReadFailureNotice(
                message = ChatsListCopy.LIST_ERROR,
                state = ReadFailureState.Failed,
                onRetry = onRetry,
            )
        }
    }
}

/**
 * The loading face: the site's card shape, empty, while the read is out.
 *
 * It is not a state in [ChatsUiState] because there is no sentence to say while
 * nothing is known, and a spinner is not one either.
 */
@Composable
private fun ChatsSkeleton() {
    val spacing = LocalRoySpacing.current

    Column(
        modifier =
            Modifier.fillMaxSize()
                .padding(
                    horizontal = spacing.containerPadding,
                    vertical = spacing.elementGapSm,
                ),
        verticalArrangement = Arrangement.spacedBy(spacing.elementGapSm),
    ) {
        repeat(3) {
            Box(
                modifier =
                    Modifier.fillMaxWidth()
                        .height(64.dp)
                        .background(Recipes.Skeleton.fill, Recipes.Skeleton.radius),
            )
        }
    }
}

/** The site's own ceiling for a badge; past it the row says `99+`. */
private const val UNREAD_MAX = 99
