package com.royaraqamia.app.account

import com.royaraqamia.app.api.ApiClient
import com.royaraqamia.app.contracts.ApiError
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
import com.royaraqamia.app.session.SensitiveReadCache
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
    private val readCache: SensitiveReadCache? = null,
    private val identityKey: () -> String = { "" },
) : AvatarLoader {
    /**
     * The member the card draws: the same read the page's session provider
     * makes. Offline, the last answer this account saw is painted so the card
     * is the same card it painted online; a server refusal is still a refusal.
     */
    suspend fun profile(): ApiResult<MeResponse> {
        val identity = identityKey()
        return when (val result = client.get<MeResponse>(PATH_ME)) {
            is ApiResult.Success -> {
                readCache?.writeAccountJson(identity, CACHE_KEY, result.value)
                result
            }
            is ApiResult.Failure ->
                if (result.error is ApiError.Network) {
                    readCache?.readAccountJson<MeResponse>(identity, CACHE_KEY)?.let {
                        ApiResult.Success(it)
                    } ?: result
                } else {
                    result
                }
        }
    }

    private fun patchCached(identity: String, update: (MeResponse) -> MeResponse) {
        val cache = readCache ?: return
        val cached = cache.readAccountJson<MeResponse>(identity, CACHE_KEY) ?: return
        cache.writeAccountJson(identity, CACHE_KEY, update(cached))
    }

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
                    val decoded = ContractCodec.decode<DateCalendarPatchResponse>(answer.value)
                    if (decoded is ApiResult.Success) {
                        val saved =
                            when (calendar) {
                                MeResponseDateCalendar.HIJRI -> MeResponseDateCalendar.HIJRI
                                MeResponseDateCalendar.GREGORIAN -> MeResponseDateCalendar.GREGORIAN
                            }
                        patchCached(identityKey()) { it.copy(dateCalendar = saved) }
                    }
                    decoded
                }
                is ApiResult.Failure -> answer
            }
        }

    suspend fun updateName(name: String): ApiResult<UpdateNameResponse> {
        val result = client.patch<UpdateNameResponse>(PATH_NAME, ContractCodec.encode(UpdateName(name)))
        if (result is ApiResult.Success) {
            val saved = result.value.name?.trim()?.takeIf { it.isNotEmpty() } ?: name
            patchCached(identityKey()) { it.copy(name = saved) }
        }
        return result
    }

    /** The public bio, written to the same row the page's `PATCH /api/me/bio` writes. */
    suspend fun updateBio(bio: String): ApiResult<UpdateBioResponse> {
        val result = client.patch<UpdateBioResponse>(PATH_BIO, ContractCodec.encode(UpdateBio(bio)))
        if (result is ApiResult.Success) {
            val saved = result.value.bio?.trim()?.takeIf { it.isNotEmpty() }
            patchCached(identityKey()) { it.copy(bio = saved) }
        }
        return result
    }

    suspend fun uploadAvatar(file: AvatarUpload): ApiResult<AvatarUploadResponse> {
        val result =
            client.postFile<AvatarUploadResponse>(
                path = PATH_AVATAR,
                file = MultipartFile(AVATAR_FIELD, file.fileName, file.mimeType, file.bytes),
            )
        if (result is ApiResult.Success) {
            result.value.avatarUrl?.let { url ->
                patchCached(identityKey()) { it.copy(avatarUrl = url) }
            }
        }
        return result
    }

    /** Removes the picture the profile row points at, the page's `DELETE /api/me/avatar`. */
    suspend fun removeAvatar(): ApiResult<AvatarUploadResponse> {
        val result = client.delete<AvatarUploadResponse>(PATH_AVATAR)
        if (result is ApiResult.Success) {
            patchCached(identityKey()) { it.copy(avatarUrl = null) }
        }
        return result
    }

    /** The avatar's bytes, or `null` when the picture cannot be read. */
    override suspend fun load(url: String): ByteArray? =
        url.trim().takeIf { it.isNotEmpty() }?.let { avatars.load(it) }

    companion object {
        const val PATH_ME = "/api/me"

        private const val CACHE_KEY = "account:profile"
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
