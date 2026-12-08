package com.royaraqamia.app.news

import com.royaraqamia.app.api.ApiClient
import com.royaraqamia.app.contracts.ApiError
import com.royaraqamia.app.contracts.ApiResult
import com.royaraqamia.app.contracts.ContractCodec
import com.royaraqamia.app.contracts.generated.NewsBoardResponse
import com.royaraqamia.app.contracts.generated.NewsBoardResponseBoard
import com.royaraqamia.app.contracts.generated.NewsBoardResponseBoardDay
import com.royaraqamia.app.contracts.generated.NewsBoardResponseBoardDayDigest
import com.royaraqamia.app.contracts.generated.NewsBoardResponseBoardDayStoriesItem
import com.royaraqamia.app.contracts.generated.NewsBoardResponseBoardDayStoriesItemCategory
import com.royaraqamia.app.contracts.generated.NewsBoardResponseBoardDayStoriesItemRegion
import com.royaraqamia.app.contracts.generated.NewsBoardResponseBoardSharedDay
import com.royaraqamia.app.store.PublicSnapshotStore

/** What one digest read came to, and where the rows came from. */
sealed interface NewsDigestResult {
    /** The board the server answered just now. */
    data class Live(val board: NewsBoardResponseBoard) : NewsDigestResult

    /** The last board this device saw for the same filters, because this read failed. */
    data class Snapshot(val board: NewsBoardResponseBoard) : NewsDigestResult

    /** Neither: no answer, and nothing kept. [error] is why the read failed, when it did. */
    data class Unavailable(val error: ApiError?) : NewsDigestResult
}

/**
 * The `/news` digest and the last one this device saw (#926).
 *
 * The board is the page's own read (`GET /api/news/board`), with the same
 * `date` query the page puts in its URL. A visitor reads it with no bearer; a
 * signed-in reader sends the session's token first, because the route answers
 * the merged list when they have a personal digest and the shared digest
 * otherwise. Falling back to the public read on `NotSignedIn` keeps the screen
 * usable after a session ends without turning a public read into a sign-in wall.
 *
 * Offline is the shared public-surface rule (`docs/specs/offline-first.md`): the
 * public digest is kept in [PublicSnapshotStore] under a key that includes the
 * day, so a saved Tuesday cannot be painted under Wednesday's filter. Nothing
 * reader-scoped is stored — a merged answer keeps only its `sharedDay`, and a
 * reader-scoped board without one is not saved at all (ADR-0253).
 */
class NewsDigestRepository(
    private val client: ApiClient,
    private val snapshot: PublicSnapshotStore,
) {
    suspend fun board(date: String? = null): NewsDigestResult {
        val path = pathFor(date)
        var failure: ApiError? = null

        when (val result = reader(path)) {
            is ApiResult.Success -> {
                val board = result.value.board
                remember(board, date)
                return NewsDigestResult.Live(board)
            }
            is ApiResult.Failure -> failure = result.error
        }

        val kept = snapshot.read(snapshotKey(date)) ?: return NewsDigestResult.Unavailable(failure)
        return when (val decoded = ContractCodec.decode<NewsBoardResponse>(kept)) {
            is ApiResult.Success -> NewsDigestResult.Snapshot(decoded.value.board)
            // A snapshot the contract can no longer read is a file from an older
            // APK, and drawing half of it would be a lie.
            is ApiResult.Failure -> NewsDigestResult.Unavailable(failure)
        }
    }

    /** The session's read when there is one, the public read otherwise. */
    private suspend fun reader(path: String): ApiResult<NewsBoardResponse> =
        when (val own = client.get<NewsBoardResponse>(path)) {
            is ApiResult.Success -> own
            is ApiResult.Failure ->
                if (own.error is ApiError.NotSignedIn) {
                    client.getPublic<NewsBoardResponse>(path)
                } else {
                    own
                }
        }

    /**
     * Keeps the public digest the screen drew, with the reader's half removed
     * and the rows trimmed to the first screenful, as the web's snapshot does
     * (#555).
     *
     * A merged answer carries its public half in `sharedDay`; that is the only
     * recordable day. Without one, a reader-scoped board is not kept at all:
     * its rows are the reader's, and a snapshot is public by definition (it
     * survives a sign-out on the device).
     */
    private fun remember(board: NewsBoardResponseBoard, date: String?) {
        val day =
            board.sharedDay?.toDay()
                ?: if (board.readerScoped) {
                    return
                } else {
                    board.day ?: return
                }
        val stories = day.stories.take(SCREENFUL)
        if (stories.isEmpty()) return

        val stored =
            board.copy(
                day = day.copy(stories = stories),
                search = null,
                preferences = null,
                sharedDay = null,
                readerScoped = false,
                cards = null,
            )
        snapshot.save(
            snapshotKey(date),
            ContractCodec.encodeForStorage(NewsBoardResponse(board = stored)),
        )
    }

    /**
     * The public half as the day type the screen already draws.
     *
     * `sharedDay` is generated as its own class because it is a second object in
     * the schema, even though its shape is the shared digest's. Converting it
     * here keeps the snapshot one type and lets the generated contract stay the
     * description of the wire.
     */
    private fun NewsBoardResponseBoardSharedDay.toDay(): NewsBoardResponseBoardDay =
        NewsBoardResponseBoardDay(
            digest =
                NewsBoardResponseBoardDayDigest(
                    id = digest.id,
                    date = digest.date,
                    title = digest.title,
                    lede = digest.lede,
                    storyCount = digest.storyCount,
                    model = digest.model,
                    publishedAt = digest.publishedAt,
                ),
            stories =
                stories.map { item ->
                    NewsBoardResponseBoardDayStoriesItem(
                        id = item.id,
                        position = item.position,
                        category =
                            NewsBoardResponseBoardDayStoriesItemCategory.valueOf(item.category.name),
                        region =
                            NewsBoardResponseBoardDayStoriesItemRegion.valueOf(item.region.name),
                        headline = item.headline,
                        summary = item.summary,
                        whyItMatters = item.whyItMatters,
                        sourceId = item.sourceId,
                        sourceName = item.sourceName,
                        sourceUrl = item.sourceUrl,
                        sourcePublishedAt = item.sourcePublishedAt,
                    )
                },
        )

    /** The page's own query, spelled the way its URL is. */
    private fun pathFor(date: String?): String =
        if (date == null) BOARD_PATH else "$BOARD_PATH?date=$date"

    /**
     * One file per filter: the latest day, or a named day. The date is
     * `YYYY-MM-DD`, which is already a valid surface key.
     */
    private fun snapshotKey(date: String?): String =
        if (date == null) SNAPSHOT_SURFACE else "$SNAPSHOT_SURFACE-$date"

    companion object {
        const val BOARD_PATH = "/api/news/board"

        /** The key this surface keeps its last-seen rows under (#928). */
        const val SNAPSHOT_SURFACE = "news"

        /** How many rows a snapshot holds, matching the web's first screenful. */
        const val SCREENFUL = 16
    }
}
