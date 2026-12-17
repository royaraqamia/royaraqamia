package com.royaraqamia.app.account

import com.royaraqamia.app.contracts.ApiResult
import com.royaraqamia.app.contracts.ContractCodec
import com.royaraqamia.app.session.SensitiveReadCache

/**
 * The account screen's device copy (#2399 on the web, ADR-0285 here).
 *
 * The profile and usage reads are cached in the session's Keystore-backed
 * sensitive tier, keyed by the account identity, so an offline open paints the
 * same card it painted online. The cache is a paint, not an authority: the
 * server still decides every write and the next online read replaces the row.
 *
 * A null cache (tests, previews) is simply a miss, never an error.
 */
internal const val ACCOUNT_CACHE_VERSION = 1

internal inline fun <reified T> SensitiveReadCache?.readAccountJson(
    identity: String,
    key: String,
): T? {
    val cache = this ?: return null
    if (!SensitiveReadCache.isValidIdentity(identity)) return null
    val entry = cache.read(identity, key, ACCOUNT_CACHE_VERSION, SensitiveReadCache.MAX_AGE_MS) ?: return null
    return when (val decoded = ContractCodec.decode<T>(entry.dataJson)) {
        is ApiResult.Success -> decoded.value
        is ApiResult.Failure -> null
    }
}

internal inline fun <reified T> SensitiveReadCache?.writeAccountJson(
    identity: String,
    key: String,
    value: T,
) {
    val cache = this ?: return
    if (!SensitiveReadCache.isValidIdentity(identity)) return
    cache.write(
        identity = identity,
        key = key,
        version = ACCOUNT_CACHE_VERSION,
        dataJson = ContractCodec.encodeForStorage(value),
        updatedAt = System.currentTimeMillis(),
    )
}
