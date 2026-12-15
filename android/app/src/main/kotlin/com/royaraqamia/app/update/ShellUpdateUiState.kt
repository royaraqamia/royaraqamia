package com.royaraqamia.app.update

import com.royaraqamia.app.ShellUpdate

/**
 * The card the shell is drawing about an update (#652, ADR-0114).
 *
 * Two things can be said: a newer APK is published, which the user may decline,
 * or this build is below the floor the site states, which has one answer. Which
 * of the two — and whether anything is said at all — is [ShellUpdateDecision]'s
 * single question, kept pure so the JVM tests beside the manifest's own
 * (`ShellUpdateTest`) can ask it without a device.
 */
sealed interface ShellUpdateCard {
    /** The manifest answer this card is about, with the server's floor merged in. */
    val status: ShellUpdate.Status

    /** A newer APK than the installed one, offered rather than required. */
    data class Offer(override val status: ShellUpdate.Status) : ShellUpdateCard

    /**
     * The installed build is below the floor. The site refuses its routes, so the
     * card cannot be declined and the frame does not hand a destination over
     * while it stands ([com.royaraqamia.app.shell.ShellActivity.handOver]).
     */
    data class Required(override val status: ShellUpdate.Status) : ShellUpdateCard

    /**
     * A newer compiled app bundle is published beside the APK (ADR-0282, #2511).
     * It is staged silently in the background; the ready card asks only what to
     * do once it is done, and there is no platform installer.
     */
    data class BundleOffer(
        override val status: ShellUpdate.Status,
        val bundle: ShellUpdate.Bundle,
        val fromVersion: String? = null,
    ) : ShellUpdateCard
}

/**
 * Why a download did not end in an install.
 *
 * The words live in `res/values/strings.xml` rather than beside this type: the
 * card is the app's alone (`shell/ShellUpdatePrompt.kt`), so there is no second client to
 * drift from and nothing for `shared/copy` to keep in step.
 */
enum class ShellUpdateFailure {
    /** The bytes never arrived, or the connection died mid-file. */
    Download,

    /** The file arrived and is not the file the manifest named. */
    Verify,

    /** The file verified and this device has nothing that will install it. */
    NoInstaller,
}

/** Everything the update card can be, as one value the frame draws. */
sealed interface ShellUpdateUiState {
    /** Nothing to say: nothing has answered yet, or there is nothing to install. */
    data object Idle : ShellUpdateUiState

    /** A card is up, waiting on the user. */
    data class Asking(val card: ShellUpdateCard) : ShellUpdateUiState

    /**
     * The background bundle download finished and verified. The card asks only
     * whether to reopen now or keep it for the next launch; no version is shown.
     */
    data object BundleReady : ShellUpdateUiState

    /** The APK is arriving; [total] is the size the manifest published. */
    data class Downloading(
        val card: ShellUpdateCard,
        val received: Long,
        val total: Long,
    ) : ShellUpdateUiState

    /**
     * The verified APK is with the platform installer (ADR-0279).
     *
     * The card is answered but the install is not, so the frame keeps the
     * destination to itself: handing it over here is what raised the app over the
     * installer and left the install behind it. The state ends one of two ways —
     * the new APK replaces the process, or [ShellUpdateController.resume] draws the
     * card again when the app returns without an install.
     */
    data class Installing(val card: ShellUpdateCard) : ShellUpdateUiState

    /** The download did not end in an install, and the card says why. */
    data class Failed(val card: ShellUpdateCard, val reason: ShellUpdateFailure) :
        ShellUpdateUiState
}

/**
 * Whether this update answer owns the frame (#652, ADR-0114).
 *
 * A card the shell drew is a screen of its own: the document opening over it is
 * what made an offer flash and vanish on a cold launch. Idle is the only state
 * in which the shell has nothing to say, and the only one in which a destination
 * may be handed over. Below a floor that hold is also the point — the site would
 * answer `426` to every route — but an unanswered offer needs it just as much.
 */
val ShellUpdateUiState.holdsFrame: Boolean
    get() = this !is ShellUpdateUiState.Idle

/**
 * Whether back or an outside tap is an answer to this card.
 *
 * A floor has nothing to decline and a download has one honest exit — «إلغاء» —
 * so neither may be dismissed that way; an offer and a failed download may be put
 * off. Keeping this beside [holdsFrame] stops the dialog's back properties and
 * the activity's back callback from disagreeing about which cards can be answered.
 */
val ShellUpdateUiState.dismissable: Boolean
    get() =
        when (this) {
            is ShellUpdateUiState.Asking ->
                card is ShellUpdateCard.Offer || card is ShellUpdateCard.BundleOffer
            ShellUpdateUiState.BundleReady -> true
            is ShellUpdateUiState.Failed -> true
            is ShellUpdateUiState.Installing,
            is ShellUpdateUiState.Downloading,
            ShellUpdateUiState.Idle -> false
        }

/**
 * Which card — if any — a manifest answer asks for (#652).
 *
 * Pure, and the whole of the decision: everything else in the update path is
 * either a read or a view. The rules are the ones ADR-0043 established and this
 * issue kept:
 *
 * - **Silence is the default.** No answer yet, an equal or older release, or a
 *   release this device is not in the rollout cohort of all mean "say nothing".
 * - **A floor is absolute.** A build below it gets the blocking card even when
 *   no newer APK is offered to this device, because the site refuses its routes
 *   anyway — that is the whole point of a floor, and it is why the rollout does
 *   not moderate it.
 * - **`floor` is the server's word, not the manifest's.** A `426` can arrive
 *   before `latest.json` names the new floor ([ShellUpdateChannel]); merging it
 *   here is what stops a lagging manifest from answering "nothing to do".
 * - **Nothing is offered that could not be installed.** An `apkUrl` the app will
 *   not fetch is not made safe by a card, so an uninstallable manifest reads as
 *   silence: the safe direction is a working app, never an install we refuse.
 */
object ShellUpdateDecision {
    @JvmStatic
    fun cardFor(status: ShellUpdate.Status?, floor: Int, debug: Boolean): ShellUpdateCard? =
        cardFor(status, floor, debug, null)

    /**
     * `installedBundle` is the bundle version the device already runs (or has
     * staged for the next launch); the same version is not offered again. An APK
     * floor or offer still wins over a bundle, because the bundle may need a
     * shell this device does not have yet.
     */
    @JvmStatic
    fun cardFor(
        status: ShellUpdate.Status?,
        floor: Int,
        debug: Boolean,
        installedBundle: String?,
    ): ShellUpdateCard? {
        if (status == null) return null
        val merged = status.withMinimumSupportedCode(if (floor > 0) floor else 0)
        val apkInstallable = ShellUpdate.isAllowedUpdateUrl(merged.apkUrl, debug)
        if (merged.unsupported()) {
            return if (apkInstallable) ShellUpdateCard.Required(merged) else null
        }
        if (apkInstallable && merged.updatePending()) return ShellUpdateCard.Offer(merged)

        return bundleOfferFor(merged, debug, installedBundle)
    }

    /**
     * The bundle eligible for a silent background download, independent of an
     * optional APK offer. A below-floor shell still declines it: the blocking
     * APK card owns that device, and a bundle cannot outrun its shell floor.
     */
    @JvmStatic
    fun bundleFor(
        status: ShellUpdate.Status?,
        floor: Int,
        debug: Boolean,
        installedBundle: String?,
    ): ShellUpdateCard.BundleOffer? {
        if (status == null) return null
        val merged = status.withMinimumSupportedCode(if (floor > 0) floor else 0)
        if (merged.unsupported()) return null
        return bundleOfferFor(merged, debug, installedBundle)
    }

    private fun bundleOfferFor(
        merged: ShellUpdate.Status,
        debug: Boolean,
        installedBundle: String?,
    ): ShellUpdateCard.BundleOffer? {
        val bundle = merged.bundle ?: return null
        if (bundle.version.isBlank()) return null
        if (!ShellUpdate.isAllowedBundleUrl(bundle.bundleUrl, debug)) return null
        if (!ShellUpdate.isUsableSha256(bundle.sha256)) return null
        if (bundle.sizeBytes <= 0 || bundle.minShellVersionCode <= 0) return null
        if (merged.installedCode < bundle.minShellVersionCode) return null
        if (!bundle.rolloutEligible) return null
        if (installedBundle != null && installedBundle == bundle.version) return null
        return ShellUpdateCard.BundleOffer(merged, bundle, installedBundle)
    }
}
