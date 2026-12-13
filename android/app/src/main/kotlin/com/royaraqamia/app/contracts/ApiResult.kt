package com.royaraqamia.app.contracts

/**
 * What a call to the server resolves to (ADR-0089).
 *
 * A failure is a value, not an exception: a screen renders it, and a response
 * that does not match the contract is one of those failures rather than a crash.
 */
sealed interface ApiResult<out T> {
    data class Success<T>(val value: T) : ApiResult<T>

    data class Failure(val error: ApiError) : ApiResult<Nothing>
}

/**
 * Why a call failed, in terms a screen can show.
 *
 * [InvalidContract] means the body arrived but this client's contract cannot
 * read it — the server and the app disagree, which is exactly the drift the
 * generated types exist to catch. The alternative, an exception thrown on a
 * background thread, reaches the user as a blank screen or a crash.
 *
 * The other three are the transport's answers (#501): the app had no token to
 * send, the server answered with a status, or the request never reached one.
 * They are separate cases rather than one message because the screen's next move
 * differs — sign in, show the server's own words, or offer a retry.
 */
sealed interface ApiError {
    data class InvalidContract(val field: String?, val detail: String) : ApiError

    /** No token to send: signed out, or a refresh the server refused. */
    data object NotSignedIn : ApiError

    /**
     * The server answered, but not with success.
     *
     * [detail] is the sentence the body carried — its `error` (or `message`)
     * field when the body is the refusal envelope, the raw body when it is not —
     * so a screen can draw it without parsing. [code] is the machine-readable
     * refusal a member can act on (ADR-0279): a surface maps it to its own copy
     * source's sentence, and `null` means the body named none.
     */
    data class Server(val status: Int, val detail: String, val code: String? = null) : ApiError

    /** The request never reached an answer: no radio, a timeout, a closed socket. */
    data class Network(val detail: String) : ApiError
}

/**
 * The sentence a failure body carries, when it is prose at all (#2487).
 *
 * The transport unwraps the refusal envelope itself, so a `Server.detail` that
 * is not JSON is already the server's own sentence. A body that is still JSON
 * (the envelope without an `error`, or a shape this client does not read) and a
 * proxy's markup are not sentences: a caller that finds neither falls back to
 * its own copy rather than drawing transport text at a member.
 */
internal fun String.refusalSentenceOrNull(): String? {
    val text = trim()
    if (text.isEmpty() || text.startsWith("{") || text.startsWith("<")) return null
    if ('\n' in text) return null
    return text
}
