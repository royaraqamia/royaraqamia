package com.royaraqamia.app.viewer

/** The OS actions the viewer accepts, after validation. */
enum class ViewerAction {
    VIEW,
    SEND,
    SEND_MULTIPLE,
}

enum class ViewerEntryError {
    NO_FILE,
    BAD_URI,
    TOO_MANY,
}

sealed interface ViewerEntry {
    data class Files(
        val action: ViewerAction,
        val uris: List<String>,
        val mimeHint: String,
        val writeGranted: Boolean,
    ) : ViewerEntry

    data object OpenPicker : ViewerEntry

    data object OpenFolder : ViewerEntry

    data object OpenLink : ViewerEntry

    data object Settings : ViewerEntry

    data class Invalid(val error: ViewerEntryError) : ViewerEntry
}

/**
 * Turns an Intent's raw fields into one validated request (ADR-0297). Pure on
 * purpose: the exported activity must reject `file://`, blank, too many or
 * foreign-scheme inputs before touching a resolver, and the JVM tests hold it.
 */
object ViewerIntents {
    const val ACTION_OPEN_PICKER = "com.royaraqamia.app.viewer.action.OPEN_PICKER"
    const val ACTION_OPEN_FOLDER = "com.royaraqamia.app.viewer.action.OPEN_FOLDER"
    const val ACTION_OPEN_LINK = "com.royaraqamia.app.viewer.action.OPEN_LINK"
    const val ACTION_SETTINGS = "com.royaraqamia.app.viewer.action.SETTINGS"

    fun read(
        action: String?,
        data: String?,
        mimeType: String?,
        streams: List<String>,
        clipUris: List<String>,
        writeGranted: Boolean,
    ): ViewerEntry {
        when (action) {
            ACTION_OPEN_PICKER -> return ViewerEntry.OpenPicker
            ACTION_OPEN_FOLDER -> return ViewerEntry.OpenFolder
            ACTION_OPEN_LINK -> return ViewerEntry.OpenLink
            ACTION_SETTINGS -> return ViewerEntry.Settings
        }

        val selectedAction =
            when (action) {
                "android.intent.action.VIEW" -> ViewerAction.VIEW
                "android.intent.action.SEND" -> ViewerAction.SEND
                "android.intent.action.SEND_MULTIPLE" -> ViewerAction.SEND_MULTIPLE
                else -> return ViewerEntry.Invalid(ViewerEntryError.NO_FILE)
            }

        val raw =
            when (selectedAction) {
                ViewerAction.VIEW -> listOfNotNull(data)
                ViewerAction.SEND,
                ViewerAction.SEND_MULTIPLE -> streams.ifEmpty { clipUris }
            }
                .map { it.trim() }
                .filter { it.isNotEmpty() }

        if (raw.isEmpty()) return ViewerEntry.Invalid(ViewerEntryError.NO_FILE)
        if (raw.any { !isContentUri(it) }) return ViewerEntry.Invalid(ViewerEntryError.BAD_URI)

        val unique = LinkedHashSet(raw).toList()
        if (unique.size > ViewerFormat.MAX_FILES) {
            return ViewerEntry.Invalid(ViewerEntryError.TOO_MANY)
        }

        return ViewerEntry.Files(
            action = selectedAction,
            uris = unique,
            mimeHint = mimeType?.substringBefore(';')?.trim()?.lowercase().orEmpty(),
            writeGranted = writeGranted,
        )
    }

    fun isContentUri(value: String): Boolean {
        val prefix = "content://"
        if (!value.startsWith(prefix, ignoreCase = true)) return false
        if (value.any { it.isISOControl() || it.isWhitespace() }) return false
        val rest = value.substring(prefix.length)
        val authorityEnd = rest.indexOfFirst { it == '/' || it == '?' || it == '#' }
            .let { if (it < 0) rest.length else it }
        return authorityEnd > 0
    }
}
