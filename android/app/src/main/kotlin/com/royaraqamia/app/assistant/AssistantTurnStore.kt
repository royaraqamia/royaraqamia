package com.royaraqamia.app.assistant

import android.content.SharedPreferences
import com.royaraqamia.app.chats.ChatComposeFile
import com.royaraqamia.app.chats.ChatLocationPoint
import com.royaraqamia.app.chats.ChatFailure
import com.royaraqamia.app.chats.ChatsRepository
import com.royaraqamia.app.contracts.ApiResult
import com.royaraqamia.app.contracts.generated.ChatMessagePageResponseMessagesItem
import com.royaraqamia.app.contracts.generated.ChatMessagePageResponseMessagesItemAttachmentsItem
import com.royaraqamia.app.contracts.generated.ChatMessagePageResponseMessagesItemLocation
import com.royaraqamia.app.contracts.generated.ChatMessagePageResponseMessagesItemSenderKind
import java.time.Instant
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** One turn, as the sheet and the chats row read it while it runs. */
data class AssistantTurn(
    /** What نور is doing now, or null when no turn is running. */
    val phase: AssistantPhase? = null,
    /** The present-tense line a tool phase draws, from the server's own table. */
    val toolLabel: String? = null,
    /** The answer as it arrives; empty until the first token. */
    val streaming: String = "",
    /** What was already written when the member stopped the answer. */
    val interrupted: String = "",
    /** What this turn read, in the member's words — provenance, not a live line. */
    val tools: List<String> = emptyList(),
    /** What the web search read, drawn as the source card (ADR-0206). */
    val sources: List<AssistantSource> = emptyList(),
    /** The refusal a failed turn carries, already a sentence. */
    val notice: String? = null,
    /** Bumped when the turn ends, so a sheet that is open can re-read the thread. */
    val settledAt: Long = 0L,
    /** The question painted the moment it was asked, until the thread's read has it. */
    val pending: ChatMessagePageResponseMessagesItem? = null,
    /** True when the question never reached the server and can be retried. */
    val pendingFailed: Boolean = false,
)

/** What a retry of a failed pending question needs, kept above the sheet. */
private data class PendingSend(
    val clientId: String,
    val body: String,
    val files: List<ChatComposeFile>,
    val location: ChatLocationPoint?,
)

/**
 * The assistant's turns, owned above the sheet (ADR-0173).
 *
 * A turn no longer belongs to the screen that sent it (ADR-0233). The POST
 * starts it and returns an id; this store keeps that id across a closed sheet or
 * a killed app, and tails the event buffer on a scope the graph owns. Closing
 * the UI is a closed reader, not a cancellation: only [stop] ends the turn.
 */
class AssistantTurnStore(
    private val repository: ChatsRepository,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
    private val prefs: SharedPreferences? = null,
) {
    private val _turns = MutableStateFlow<Map<String, AssistantTurn>>(emptyMap())
    val turns: StateFlow<Map<String, AssistantTurn>> = _turns.asStateFlow()
    /** The running reader per conversation, so stop reaches it and a follow-up replaces it. */
    private val jobs = mutableMapOf<String, Job>()
    private val pendingInputs = mutableMapOf<String, PendingSend>()

    /** Whether a turn is still running in this conversation. */
    fun isAsking(conversationId: String): Boolean = _turns.value[conversationId]?.phase != null

    /**
     * Starts a turn. One already running is stopped first: a follow-up is a new
     * question, not a duplicate press, and the big brands let it interrupt. The
     * question is painted before the upload or the POST, so the bubble is always
     * the member's own while the server catches up.
     */
    fun start(
        conversationId: String,
        body: String,
        files: List<ChatComposeFile>,
        location: ChatLocationPoint? = null,
    ) {
        val input = PendingSend(UUID.randomUUID().toString(), body, files, location)
        pendingInputs[conversationId] = input
        launch(conversationId, input)
    }

    /** Sends the same failed question again, keeping its client id idempotent. */
    fun retry(conversationId: String) {
        val input = pendingInputs[conversationId] ?: return
        launch(conversationId, input)
    }

    private fun launch(conversationId: String, input: PendingSend) {
        jobs.remove(conversationId)?.cancel()
        val pending = pendingMessage(conversationId, input)
        update(conversationId) { current ->
            current.copy(
                phase = AssistantPhase.Thinking,
                toolLabel = null,
                streaming = "",
                interrupted = "",
                tools = emptyList(),
                sources = emptyList(),
                notice = null,
                pending = pending,
                pendingFailed = false,
            )
        }
        // Read at send, exactly as the site's composer reads it (ADR-0181).
        val screen = PublishedScreen.current()
        val active = AtomicBoolean(true)

        val job =
            scope.launch {
                repository.previewThreadMessage(conversationId, pending, assistantFallback = true)
                var notice: String? = null
                var stored = false
                val result =
                    repository.streamAssistant(
                        conversationId,
                        input.body,
                        input.files,
                        screen,
                        onEvent = { event -> apply(conversationId, event) { notice = it } },
                        // A stopped turn still owns its uploaded bytes.
                        onStopped = { !active.get() },
                        onTurn = { turnId, message ->
                            remember(conversationId, turnId)
                            if (message != null) {
                                stored = true
                                update(conversationId) { it.copy(pending = message) }
                            }
                        },
                        location = input.location,
                        clientId = input.clientId,
                    )

                if (!active.get()) return@launch

                if (result is ApiResult.Failure) {
                    notice = notice ?: ChatFailure.sentenceOf(result.error) ?: AssistantPanelCopy.FAILED
                    if (!stored) {
                        update(conversationId) { it.copy(pendingFailed = true) }
                    }
                }

                settle(conversationId, notice)
                if (stored || result is ApiResult.Success) pendingInputs.remove(conversationId)
                forget(conversationId)
                jobs.remove(conversationId)
            }

        jobs[conversationId] = job
    }

    /** The local line painted before the thread knows the question. */
    private fun pendingMessage(
        conversationId: String,
        input: PendingSend,
    ): ChatMessagePageResponseMessagesItem =
        ChatMessagePageResponseMessagesItem(
            id = "pending-${input.clientId}",
            conversationId = conversationId,
            senderId = repository.selfId(),
            senderKind = ChatMessagePageResponseMessagesItemSenderKind.USER,
            body = input.body.ifBlank { null },
            replyToId = null,
            editedAt = null,
            deletedAt = null,
            createdAt = Instant.now().toString(),
            clientId = input.clientId,
            attachments =
                input.files.mapIndexed { index, file ->
                    ChatMessagePageResponseMessagesItemAttachmentsItem(
                        id = "local:${input.clientId}:$index",
                        fileName = file.fileName,
                        mimeType = file.mimeType,
                        byteSize = file.byteSize.toDouble(),
                    )
                },
            location =
                input.location?.let {
                    ChatMessagePageResponseMessagesItemLocation(
                        latitude = it.latitude,
                        longitude = it.longitude,
                        accuracy = it.accuracy?.toDouble(),
                        label = null,
                    )
                },
        )

    /**
     * Rejoin a turn a closed sheet or a killed app left behind. Replay starts at
     * the first event: the store clears the text it had painted, so frames that
     * arrived before the disconnect are drawn once, and no question is re-sent.
     */
    fun resume(conversationId: String) {
        val turnId = stored(conversationId) ?: return
        if (jobs.containsKey(conversationId)) return
        val active = AtomicBoolean(true)
        update(conversationId) {
            it.copy(
                phase = AssistantPhase.Thinking,
                toolLabel = null,
                streaming = "",
                interrupted = "",
                tools = emptyList(),
                sources = emptyList(),
                notice = null,
                pendingFailed = false,
            )
        }

        val job =
            scope.launch {
                var notice: String? = null
                val result =
                    repository.streamAssistantEvents(conversationId, turnId) { event ->
                        if (active.get()) apply(conversationId, event) { notice = it }
                    }
                if (!active.get()) return@launch
                if (result is ApiResult.Failure) {
                    notice = notice ?: ChatFailure.sentenceOf(result.error) ?: AssistantPanelCopy.FAILED
                }
                settle(conversationId, notice)
                forget(conversationId)
                jobs.remove(conversationId)
            }
        jobs[conversationId] = job
    }

    /** Stop the answer in flight; the question and any text already written stay. */
    fun stop(conversationId: String) {
        val current = _turns.value[conversationId] ?: return
        if (current.phase == null) return
        val turnId = stored(conversationId)
        jobs.remove(conversationId)?.cancel()
        if (turnId != null) {
            scope.launch { repository.stopAssistant(conversationId, turnId) }
        }
        update(conversationId) {
            it.copy(
                phase = null,
                toolLabel = null,
                streaming = "",
                interrupted = it.streaming,
                sources = emptyList(),
                notice = null,
                settledAt = it.settledAt + 1,
            )
        }
        forget(conversationId)
    }

    /** A sign-out is a different member: nothing of the previous one may stay. */
    fun clear() {
        jobs.values.forEach { it.cancel() }
        jobs.clear()
        pendingInputs.clear()
        _turns.value = emptyMap()
        prefs?.let { store ->
            store.all.keys.filter { it.startsWith(TURN_KEY) }.forEach { store.edit().remove(it).apply() }
        }
    }

    private fun apply(conversationId: String, event: AssistantEvent, setNotice: (String) -> Unit) {
        when (event) {
            is AssistantEvent.Delta ->
                if (event.text.isNotEmpty()) {
                    update(conversationId) {
                        it.copy(
                            phase = AssistantPhase.Writing,
                            toolLabel = null,
                            streaming = it.streaming + event.text,
                        )
                    }
                }
            is AssistantEvent.ToolStart ->
                update(conversationId) {
                    it.copy(phase = AssistantPhase.Tool, toolLabel = event.activity)
                }
            is AssistantEvent.Tool ->
                update(conversationId) {
                    it.copy(
                        phase = AssistantPhase.Thinking,
                        toolLabel = null,
                        tools = if (event.ok) it.tools + event.label else it.tools,
                    )
                }
            is AssistantEvent.Sources ->
                update(conversationId) { it.copy(sources = event.sources) }
            is AssistantEvent.Proposal ->
                update(conversationId) {
                    it.copy(phase = AssistantPhase.Proposal, toolLabel = null)
                }
            is AssistantEvent.Error -> setNotice(event.message)
            AssistantEvent.Done -> Unit
        }
    }

    private fun settle(conversationId: String, notice: String?) {
        update(conversationId) {
            it.copy(
                phase = null,
                toolLabel = null,
                streaming = "",
                sources = emptyList(),
                notice = notice,
                settledAt = it.settledAt + 1,
            )
        }
    }

    private fun remember(conversationId: String, turnId: String) {
        prefs?.edit()?.putString("$TURN_KEY$conversationId", turnId)?.apply()
    }

    private fun stored(conversationId: String): String? =
        prefs?.getString("$TURN_KEY$conversationId", null)

    private fun forget(conversationId: String) {
        prefs?.edit()?.remove("$TURN_KEY$conversationId")?.apply()
    }

    private fun update(conversationId: String, change: (AssistantTurn) -> AssistantTurn) {
        _turns.update { turns ->
            turns + (conversationId to change(turns[conversationId] ?: AssistantTurn()))
        }
    }

    private companion object {
        const val TURN_KEY = "assistant.turn."
    }
}
