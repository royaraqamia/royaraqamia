package com.royaraqamia.app.chats

import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItem
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemKind
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemMyStatus
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemSpecialistScope
import com.royaraqamia.app.contracts.generated.ChatThreadsResponseThreadsItemTurnPhase

/**
 * The rows the Chats tab draws, as arithmetic the site runs the same way (#2013).
 *
 * `frontend/ui/chats/chats-rows.ts` is the other half: the same three answers —
 * which row is pinned, which rows are open and in what order, and what each
 * row's identity is — from the same server body. `shared/fixtures/parity/
 * chats-rows.json` pins the two against each other, so a specialist that the
 * page draws under a person and the app draws above them is a red test rather
 * than a screen behind the page on the day the port is switched on.
 */

/** The list's three answers: the pinned general assistant, the open rows, the count. */
data class ChatsSections(
    /** The general assistant: the one agent thread with no catalogue key. */
    val assistant: ChatThreadsResponseThreadsItem?,
    /** Every other row the list draws, in the server's order. */
    val open: List<ChatThreadsResponseThreadsItem>,
    /** What the count line says: each thread once, groups excluded. */
    val count: Int,
)

/** The general assistant: an agent thread with no catalogue key. */
fun isGeneralAssistant(thread: ChatThreadsResponseThreadsItem): Boolean =
    thread.kind == ChatThreadsResponseThreadsItemKind.AGENT && thread.specialistKey == null

/**
 * The pinned row, the open rows and the count, from the server's order.
 *
 * A specialist is a different assistant, so it is ordered with everybody else by
 * recency rather than pinned; only the general assistant sits first (#2011).
 */
fun chatsSections(threads: List<ChatThreadsResponseThreadsItem>): ChatsSections {
    val assistant = threads.firstOrNull(::isGeneralAssistant)
    val open =
        threads.filter { thread ->
            !isGeneralAssistant(thread) &&
                thread.kind != ChatThreadsResponseThreadsItemKind.GROUP &&
                (thread.myStatus == ChatThreadsResponseThreadsItemMyStatus.ACTIVE ||
                    thread.myStatus == ChatThreadsResponseThreadsItemMyStatus.DECLINED)
        }
    val count = threads.filter { it.kind != ChatThreadsResponseThreadsItemKind.GROUP }.map { it.id }.toSet().size
    return ChatsSections(assistant = assistant, open = open, count = count)
}

/**
 * One row's identity, from the row the server sent and the assistant name this
 * client knows.
 *
 * A specialist's label keeps its stored, numbered title — two dentist threads
 * are two rows — while the mark's glyph and its act/advise badge come from the
 * catalogue through the row (#2013). A key whose entry is gone projects null and
 * draws the assistant's own mark, never an empty tile.
 */
data class ChatRowIdentity(
    /** The row's title line. A specialist keeps its numbered title. */
    val label: String,
    /** The catalogue's 1-12 face, or null for the assistant's own orb. */
    val markVariant: Int?,
    /** The name the mark takes its glyph from; decorative, never drawn as text. */
    val markName: String,
    /** The act/advise badge a specialist declares; absent on every other row. */
    val scope: ChatThreadsResponseThreadsItemSpecialistScope?,
    /** The server's phase, drawn only when this device has no fresher live turn. */
    val serverPhase: ChatThreadsResponseThreadsItemTurnPhase?,
)

fun chatRowIdentity(
    thread: ChatThreadsResponseThreadsItem,
    assistantName: String,
): ChatRowIdentity {
    val label =
        when {
            isGeneralAssistant(thread) -> assistantName.ifBlank { thread.title }
            thread.kind == ChatThreadsResponseThreadsItemKind.DIRECT ->
                thread.counterpart?.name ?: thread.counterpart?.username ?: thread.title
            else -> thread.title
        }

    if (thread.kind != ChatThreadsResponseThreadsItemKind.AGENT) {
        return ChatRowIdentity(
            label = label,
            markVariant = null,
            markName = label,
            scope = null,
            serverPhase = null,
        )
    }

    val specialist = thread.specialistKey != null
    val variant = thread.specialistMarkVariant?.toInt()
    return ChatRowIdentity(
        label = label,
        markVariant = variant?.takeIf { specialist && it in 1..12 },
        markName = if (specialist) thread.specialistName ?: label else label,
        scope = if (specialist) thread.specialistScope else null,
        serverPhase = thread.turnPhase,
    )
}
