package com.royaraqamia.app.update

import com.royaraqamia.app.ShellUpdate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Which card a manifest answer asks for (#652).
 *
 * The cases beside `ShellUpdateTest`'s: that file covers what the manifest *says*
 * — parsing, the rollout bucket, the URL it may install from — and this one
 * covers the decision made from it, which is now the whole of the prompt's
 * judgement. The device is the four numbers below, so every rule is one line.
 */
class ShellUpdateDecisionTest {

    /** 1.0.21 installed, which is what the published manifest names. */
    private fun status(json: String, installed: Int = INSTALLED): ShellUpdate.Status =
        ShellUpdate.parse(json, installed, "device-42")

    private fun card(
        json: String,
        installed: Int = INSTALLED,
        floor: Int = 0,
        debug: Boolean = false,
    ): ShellUpdateCard? = ShellUpdateDecision.cardFor(status(json, installed), floor, debug)

    @Test
    fun `a newer release is offered`() {
        val card = card(MANIFEST.replace("20021", "20022").replace("1.0.21", "1.0.22"))

        assertTrue(card is ShellUpdateCard.Offer)
        assertEquals("1.0.22", card?.status?.versionName)
        // The word the card shows about the release is the manifest's, and the
        // decision must carry it rather than a second copy of the number.
        assertEquals("تحسين: تحسينات عامة", card?.status?.notes)
    }

    @Test
    fun `the installed release is not an update`() {
        assertNull(card(MANIFEST))
    }

    @Test
    fun `a release older than the installed one is silence`() {
        assertNull(card(MANIFEST, installed = 20030))
    }

    @Test
    fun `a floor above the installed build is required, with no newer release`() {
        val card = card(MANIFEST.replace("\"minSupportedVersionCode\": 20000", "\"minSupportedVersionCode\": 20030"))

        assertTrue(card is ShellUpdateCard.Required)
    }

    @Test
    fun `a 426 floor is merged into a manifest that lags it`() {
        // The manifest still names the old floor and the installed build: the
        // server's answer is the newer fact, and the card has to believe it.
        assertNull(card(MANIFEST))
        assertTrue(card(MANIFEST, floor = 20030) is ShellUpdateCard.Required)
    }

    @Test
    fun `the floor ignores the rollout`() {
        val excluded =
            MANIFEST.replace("20021", "20030")
                .replace("1.0.21", "1.0.30")
                .replace("\"minSupportedVersionCode\": 20000", "\"minSupportedVersionCode\": 20030")
                .replace("\"rollout\": 100", "\"rollout\": 0")

        // No device is in a 0% cohort, and a floor is not a cohort.
        assertTrue(card(excluded) is ShellUpdateCard.Required)
    }

    @Test
    fun `a release this device is not in the cohort of says nothing`() {
        val excluded =
            MANIFEST.replace("20021", "20030")
                .replace("1.0.21", "1.0.30")
                .replace("\"rollout\": 100", "\"rollout\": 0")

        assertNull(card(excluded))
    }

    @Test
    fun `an uninstallable manifest is silence even below the floor`() {
        // Nothing may be offered that this app would refuse to fetch: the safe
        // direction is a working app, never a blocked one with no way out.
        val uninstallable =
            MANIFEST.replace("\"apkUrl\": \"https://royaraqamia.com/shell.apk\"", "\"apkUrl\": \"file:///sdcard/shell.apk\"")
                .replace("\"minSupportedVersionCode\": 20000", "\"minSupportedVersionCode\": 20030")

        assertNull(card(uninstallable))
    }

    @Test
    fun `cleartext is offered in a debug build and refused in a release one`() {
        val dev =
            MANIFEST.replace("20021", "20022")
                .replace("1.0.21", "1.0.22")
                .replace("https://royaraqamia.com/shell.apk", "http://10.0.2.2:3000/shell.apk")

        assertTrue(card(dev, debug = true) is ShellUpdateCard.Offer)
        assertNull(card(dev, debug = false))
    }

    @Test
    fun `a published bundle is offered when its floor is met and its version is new`() {
        val card = bundleCard()

        assertTrue(card is ShellUpdateCard.BundleOffer)
        val offer = card as ShellUpdateCard.BundleOffer
        assertEquals("1.149.4-abc1234", offer.bundle.version)
        assertEquals("1.148.0-0000000", offer.fromVersion)
    }

    @Test
    fun `the background bundle offer is eligible even beside an APK offer`() {
        val withNewerApk =
            BUNDLE_MANIFEST.replace("\"versionCode\": 21100", "\"versionCode\": 21101")
                .replace("\"versionName\": \"1.11.0\"", "\"versionName\": \"1.11.1\"")
        val card =
            ShellUpdateDecision.bundleFor(
                status(withNewerApk, installed = 21100),
                0,
                false,
                "1.148.0-0000000",
            )
        assertTrue(card is ShellUpdateCard.BundleOffer)
    }

    @Test
    fun `a below-floor shell gets no silent bundle`() {
        val lower = BUNDLE_MANIFEST.replace("\"minSupportedVersionCode\": 20000", "\"minSupportedVersionCode\": 21101")
        assertNull(
            ShellUpdateDecision.bundleFor(
                status(lower, installed = 21100),
                0,
                false,
                "1.148.0-0000000",
            )
        )
    }

    @Test
    fun `a shell below the bundle floor declines it`() {
        // Keep the APK at the installed version so only the bundle is under test.
        val noApkUpdate =
            BUNDLE_MANIFEST.replace("\"versionCode\": 21100", "\"versionCode\": 21099")
        val card = bundleCard(installed = 21099, json = noApkUpdate)

        assertNull(card)
    }

    @Test
    fun `the running or staged bundle version is not offered again`() {
        assertNull(bundleCard(installedBundle = "1.149.4-abc1234"))
        assertTrue(bundleCard(installedBundle = "1.148.0-0000000") is ShellUpdateCard.BundleOffer)
    }

    @Test
    fun `a bundle rollout excludes a device outside the cohort`() {
        val excluded =
            BUNDLE_MANIFEST.replace(
                "\"minShellVersionCode\": 21100, \"rollout\": 100",
                "\"minShellVersionCode\": 21100, \"rollout\": 0",
            )
        assertNull(bundleCard(json = excluded))
    }

    @Test
    fun `a bundle with a cleartext URL is silence in a release build`() {
        val dev =
            BUNDLE_MANIFEST.replace(
                "https://royaraqamia.com/android/app-bundle-1.149.4-abc1234.zip",
                "http://10.0.2.2:3000/android/app-bundle-1.149.4-abc1234.zip",
            )
        assertNull(bundleCard(json = dev))
        assertTrue(bundleCard(json = dev, debug = true) is ShellUpdateCard.BundleOffer)
    }

    @Test
    fun `a bundle from another origin is never offered`() {
        val foreign =
            BUNDLE_MANIFEST.replace(
                "https://royaraqamia.com/android/app-bundle-1.149.4-abc1234.zip",
                "https://evil.example/app-bundle-1.149.4-abc1234.zip",
            )
        assertNull(bundleCard(json = foreign))
    }

    @Test
    fun `a malformed bundle manifest is not offered`() {
        val bad =
            BUNDLE_MANIFEST.replace(
                "abababababababababababababababababababababababababababababababab",
                "not-a-hash",
            )
        assertNull(bundleCard(json = bad))
    }

    private fun bundleCard(
        installed: Int = 21100,
        installedBundle: String? = "1.148.0-0000000",
        debug: Boolean = false,
        json: String = BUNDLE_MANIFEST,
    ): ShellUpdateCard? =
        ShellUpdateDecision.cardFor(
            status(json, installed = installed),
            0,
            debug,
            installedBundle,
        )

    @Test
    fun `nothing has answered yet is silence`() {
        assertNull(ShellUpdateDecision.cardFor(null, 20030, false))
    }

    private companion object {
        const val INSTALLED = 20021

        const val MANIFEST =
            "{\"versionCode\": 20021, \"versionName\": \"1.0.21\", " +
                "\"apkUrl\": \"https://royaraqamia.com/shell.apk\", " +
                "\"sha256\": \"f654ea26c65dde3c82aab6c788cd51ae5bd6a30da9cfbbe53aac74edb73d0623\", " +
                "\"sizeBytes\": 10696865, \"minSupportedVersionCode\": 20000, \"rollout\": 100, " +
                "\"notes\": \"تحسين: تحسينات عامة\"}"

        const val BUNDLE_MANIFEST =
            "{\"versionCode\": 21100, \"versionName\": \"1.11.0\", " +
                "\"apkUrl\": \"https://royaraqamia.com/android/royaraqamia-1.11.0.apk\", " +
                "\"sha256\": \"f654ea26c65dde3c82aab6c788cd51ae5bd6a30da9cfbbe53aac74edb73d0623\", " +
                "\"sizeBytes\": 10696865, \"minSupportedVersionCode\": 20000, \"rollout\": 100, " +
                "\"notes\": \"تحسين: تحسينات عامة\", " +
                "\"bundle\": {\"version\": \"1.149.4-abc1234\", " +
                "\"bundleUrl\": \"https://royaraqamia.com/android/app-bundle-1.149.4-abc1234.zip\", " +
                "\"sha256\": \"abababababababababababababababababababababababababababababababab\", " +
                "\"sizeBytes\": 2048, \"minShellVersionCode\": 21100, \"rollout\": 100, " +
                "\"notes\": \"تحديث\"}}"
    }
}
