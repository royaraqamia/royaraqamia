package com.royaraqamia.app.account

import com.royaraqamia.app.api.ApiClient
import com.royaraqamia.app.contracts.ApiResult
import com.royaraqamia.app.contracts.ContractCodec
import com.royaraqamia.app.contracts.generated.AvatarUploadResponse
import com.royaraqamia.app.contracts.generated.DateCalendarPatch
import com.royaraqamia.app.contracts.generated.DateCalendarPatchDateCalendar
import com.royaraqamia.app.contracts.generated.DateCalendarPatchResponse
import com.royaraqamia.app.contracts.generated.MeResponse
import com.royaraqamia.app.contracts.generated.MeResponseDateCalendar
import com.royaraqamia.app.contracts.generated.UpdateBio
import com.royaraqamia.app.contracts.generated.UpdateBioResponse
import com.royaraqamia.app.contracts.generated.UpdateName
import com.royaraqamia.app.contracts.generated.UpdateNameResponse
import com.royaraqamia.app.net.MultipartFile
import com.royaraqamia.app.shared.DateCalendarState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** One image the member chose for their avatar, before a byte is sent (#945). */
data class AvatarUpload(
    val fileName: String,
    val mimeType: String,
    val bytes: ByteArray,
)

/**
 * The account profile's writes and its avatar read (#945), on the routes the
 * page's own `ProfileEditor` uses.
 *
 * This is the seam the profile card (#946) draws through: the name is a
 * `PATCH /api/me/name` with a generated body, the avatar is a
 * `POST /api/me/avatar` with the one `file` part the route reads, and the
 * picture is the same public URL the page renders. Nothing here is a route of
 * its own — a second endpoint would be a second contract, and the app would show
 * less than the page (ADR-0098).
 *
 * It is also an [AvatarLoader], so the card can hand the same object to
 * [AccountAvatar] rather than the composition root growing a second seam.
 */
class AccountProfileRepository(
    private val client: ApiClient,
    private val avatars: AvatarLoader,
) : AvatarLoader {
    /** The member the card draws: the same read the page's session provider makes. */
    suspend fun profile(): ApiResult<MeResponse> = client.get(PATH_ME)

    /**
     * Sets the calendar every surface reads.
     *
     * The page patches `/api/account/date-calendar` with one generated field; the
     * app sends the same body through [ApiClient.send] so a server that accepts
     * the write is not turned into a retry by a body the drainer could not read.
     * A 2xx publishes the choice to [DateCalendarState] immediately — the next
     * formatter call, on this screen or the next, reads it without a new profile
     * request.
     */
    suspend fun setDateCalendar(calendar: MeResponseDateCalendar): ApiResult<DateCalendarPatchResponse> =
        withContext(Dispatchers.IO) {
            val body =
                ContractCodec.encode(
                    DateCalendarPatch(
                        when (calendar) {
                            MeResponseDateCalendar.HIJRI -> DateCalendarPatchDateCalendar.HIJRI
                            MeResponseDateCalendar.GREGORIAN -> DateCalendarPatchDateCalendar.GREGORIAN
                        },
                    ),
                )
            when (val answer = client.send("PATCH", PATH_DATE_CALENDAR, body)) {
                is ApiResult.Success -> {
                    DateCalendarState.set(calendar)
                    ContractCodec.decode<DateCalendarPatchResponse>(answer.value)
                }
                is ApiResult.Failure -> answer
            }
        }

    suspend fun updateName(name: String): ApiResult<UpdateNameResponse> =
        client.patch<UpdateNameResponse>(PATH_NAME, ContractCodec.encode(UpdateName(name)))

    /** The public bio, written to the same row the page's `PATCH /api/me/bio` writes. */
    suspend fun updateBio(bio: String): ApiResult<UpdateBioResponse> =
        client.patch<UpdateBioResponse>(PATH_BIO, ContractCodec.encode(UpdateBio(bio)))

    suspend fun uploadAvatar(file: AvatarUpload): ApiResult<AvatarUploadResponse> =
        client.postFile<AvatarUploadResponse>(
            path = PATH_AVATAR,
            file = MultipartFile(AVATAR_FIELD, file.fileName, file.mimeType, file.bytes),
        )

    /** Removes the picture the profile row points at, the page's `DELETE /api/me/avatar`. */
    suspend fun removeAvatar(): ApiResult<AvatarUploadResponse> = client.delete(PATH_AVATAR)

    /** The avatar's bytes, or `null` when the picture cannot be read. */
    override suspend fun load(url: String): ByteArray? =
        url.trim().takeIf { it.isNotEmpty() }?.let { avatars.load(it) }

    companion object {
        const val PATH_ME = "/api/me"
        const val PATH_DATE_CALENDAR = "/api/account/date-calendar"
        const val PATH_NAME = "/api/me/name"
        const val PATH_BIO = "/api/me/bio"
        const val PATH_AVATAR = "/api/me/avatar"

        /** The field the page's `FormData` and the route's `formData.get` both name. */
        const val AVATAR_FIELD = "file"

        /**
         * The page's own ceiling (`AVATAR_MAX_BYTES` in `shared/contracts/users`):
         * the card refuses an oversized pick before spending a request on it.
         */
        const val AVATAR_MAX_BYTES = 5 * 1024 * 1024
    }
}
