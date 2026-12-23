package com.royaraqamia.app.shell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.unit.LayoutDirection
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.lifecycleScope
import com.royaraqamia.app.AppGraph
import com.royaraqamia.app.BuildConfig
import com.royaraqamia.app.MainActivity
import com.royaraqamia.app.net.Connectivity
import com.royaraqamia.app.session.NativeAuthProvider
import com.royaraqamia.app.session.ProviderCompletion
import com.royaraqamia.app.sync.SyncScheduler
import com.royaraqamia.app.theme.RoyFonts
import com.royaraqamia.app.theme.RoyaraqamiaTheme
import com.royaraqamia.app.update.BundleUpdateNotifier
import com.royaraqamia.app.update.BundleUpdateScheduler
import com.royaraqamia.app.update.ShellUpdateChannel
import com.royaraqamia.app.update.ShellUpdateController
import com.royaraqamia.app.update.ShellUpdateUiState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The app's one activity: the launcher, the splash and the bundled document (#647,
 * ADR-0105, ADR-0281, #2620).
 *
 * The shell used to launch, draw a plain frame and hand the route over to a second
 * Capacitor activity. That second activity was where the WebView actually booted,
 * so the splash dismissed onto an empty frame before the homepage ever began to
 * load. This activity now *is* the document activity ([MainActivity] carries the
 * WebView), and the splash stays on screen until the document reports its first
 * painted frame over [com.royaraqamia.app.ShellPerfBridge.documentReady].
 *
 * What the shell still owns is the update gate (#872, #652): its Compose card is an
 * overlay over the document when a manifest answer or a server floor asks for one,
 * and a dialog-less state lets the WebView keep the window. The route model and the
 * deep-link intent filters remain on this launcher so the app still has one entry
 * point for links, notifications and the recents task.
 */
class ShellActivity : MainActivity() {
    /** The app's composition root (#770): the session, the client and the store. */
    private lateinit var graph: AppGraph

    /** One resolver for the whole app, so the update card and shell share a cache. */
    private val fonts: FontFamily.Resolver by lazy { createFontFamilyResolver(this) }

    /**
     * The update channel (#652): the check, the download, the install, and the
     * card the shell draws when one of them has something to say. It is the
     * shell's rather than the page's — the document cannot reach native code
     * reliably ([com.royaraqamia.app.update.ShellUpdateController]) — and a build
     * below the site's floor never gets past it to the document at all.
     */
    private lateinit var update: ShellUpdateController

    /** The radio-returns trigger for the Outbox (#650); closed with the activity. */
    private var networkWatch: java.io.Closeable? = null

    /** The Compose host that draws the update card while it is on screen. */
    private var updateOverlay: ComposeView? = null

    /**
     * The controller and the channel notify the activity directly because the
     * activity has no Compose composition until a card appears. Observing their
     * Compose state with `snapshotFlow` would never wake to create the first
     * overlay, which left the launch offer and the account row inert.
     */
    private val onUpdateState: (ShellUpdateUiState) -> Unit = { state ->
        runOnUiThread {
            if (isDestroyed) return@runOnUiThread
            if (state.drawsCard()) showUpdateCard() else hideUpdateCard()
        }
    }

    private val onUpdateChannel =
        ShellUpdateChannel.Listener { event ->
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                when (event) {
                    is ShellUpdateChannel.Event.Floor ->
                        update.requireUpdate(event.minimumVersionCode)
                    ShellUpdateChannel.Event.OfferRequested -> update.maybeCheck(true)
                }
            }
        }

    /** The background worker's "bundle is staged" signal, while this frame lives. */
    private val bundleStagedReceiver =
        object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action != BundleUpdateNotifier.ACTION_STAGED) return
                if (update.state !is ShellUpdateUiState.Idle) return
                update.onBundleStaged()
            }
        }

    /**
     * A `royar://auth/callback` that launched the activity cold (#2509): the PKCE
     * exchange has to finish before the document is handed the route, and the
     * initial bundle load is held back until [completeNativeAuth] names it.
     */
    private var pendingAuthCallback: String? = null

    /**
     * Whether [onCreate] has finished. Capacitor's bridge calls `onNewIntent` from
     * inside `super.onCreate`, before this subclass has created its update/session
     * state; an `onNewIntent` before this point is the launch intent already being
     * handled in [onCreate].
     */
    private var created = false

    override fun onCreate(savedInstanceState: Bundle?) {
        // The launch theme declares the platform splash items; this is what reads
        // them below API 31, and it has to run before `super.onCreate`, which is
        // where the starting window is replaced. The splash stays on screen until
        // the document has painted its first real frame, rather than dismissing on
        // an empty shell frame before the WebView has even started loading.
        val splash = installSplashScreen()
        splash.setKeepOnScreenCondition { !isContentReadyForSplash() }
        super.onCreate(savedInstanceState)

        // The Arabic faces are ~350 KB of TTF, and decoding them is what the first
        // text costs: measured on the RMX3195, an empty frame reaches its first
        // `withFrameNanos` at ~290 ms and the same frame with these faces at ~440.
        // The update card is the only surface the shell composes, so this warms
        // the faces off the main thread while the document loads.
        lifecycleScope.launch(Dispatchers.Default) {
            fonts.preload(RoyFonts.ui)
            fonts.preload(RoyFonts.digits)
        }

        pendingAuthCallback =
            intent?.data?.toString()?.takeIf { MainActivity.isNativeAuthCallback(intent?.data) }
        graph = AppGraph.create(this, BuildConfig.SITE_URL, BuildConfig.SUPABASE_AUTH_URL, BuildConfig.SUPABASE_ANON_KEY)
        update =
            ShellUpdateController(this, BuildConfig.SITE_URL, lifecycleScope) {
                reopenWithPendingBundle()
            }
        update.addStateListener(onUpdateState)
        ShellUpdateChannel.addListener(onUpdateChannel)
        BundleUpdateNotifier.cancel(this)
        ContextCompat.registerReceiver(
            this,
            bundleStagedReceiver,
            IntentFilter(BundleUpdateNotifier.ACTION_STAGED),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        BundleUpdateScheduler.stageSoonOffThread(this)

        // A queued write is delivered because the radio came back, not because
        // the user opened the screen that made it (#650). The worker restores the
        // session and drains on its own; this is the reconnect while the app is
        // open.
        networkWatch =
            Connectivity.watch(this) {
                lifecycleScope.launch { graph.drainOutbox() }
            }

        // The floor that covers what a push cannot (#651): enqueued from the
        // launcher rather than from the document's activity, because the app is
        // the launcher now and a device that never opens a web surface still
        // owes its queued writes.
        SyncScheduler.ensurePeriodicOffThread(this)

        val callback = pendingAuthCallback
        if (callback != null) {
            pendingAuthCallback = null
            lifecycleScope.launch { completeNativeAuth(callback) }
        }

        // The launch half of "a queued write survives the process" (#650): the
        // queue is on disk, so a process that was killed with writes pending
        // drains as soon as the session answers. Both run off the launch thread.
        lifecycleScope.launch {
            withContext(Dispatchers.IO) {
                NativeAuthProvider.get(this@ShellActivity).restore(caller = "shell-launch")
                graph.drainOutbox()
            }
        }

        // The launch check (#652): the card is drawn by this activity's overlay
        // and the manifest is read off the main thread, so a slow answer never
        // holds the document or the first frame.
        update.maybeCheck(true)
        created = true
    }

    /**
     * Shows the update card while the controller has something to say and takes
     * its host view away again once the card is answered.
     *
     * The document stays underneath: a card is a dialog over the app's one window,
     * not a second activity that hides and reopens the WebView.
     */
    private fun showUpdateCard() {
        if (updateOverlay != null) return
        val root = findViewById<ViewGroup>(android.R.id.content) ?: return
        val host =
            ComposeView(this).apply {
                setContent {
                    RoyaraqamiaTheme {
                        // The app is RTL before it is anything else (ADR-0089).
                        CompositionLocalProvider(
                            LocalLayoutDirection provides LayoutDirection.Rtl,
                            LocalFontFamilyResolver provides fonts,
                        ) {
                            ShellUpdatePrompt(
                                state = update.state,
                                onInstall = update::install,
                                onRetry = update::retry,
                                onLater = update::decline,
                                onCancelDownload = update::cancelDownload,
                                onReopen = update::reopenNow,
                            )
                        }
                    }
                }
            }
        root.addView(host, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        updateOverlay = host
    }

    private fun hideUpdateCard() {
        val host = updateOverlay ?: return
        (host.parent as? ViewGroup)?.removeView(host)
        host.disposeComposition()
        updateOverlay = null
    }

    private fun ShellUpdateUiState.drawsCard(): Boolean =
        this is ShellUpdateUiState.Asking ||
            this is ShellUpdateUiState.Downloading ||
            this is ShellUpdateUiState.Failed ||
            this is ShellUpdateUiState.BundleReady

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!created) return
        val callback =
            intent.data?.toString()?.takeIf { MainActivity.isNativeAuthCallback(intent.data) }
        if (callback != null) {
            lifecycleScope.launch { completeNativeAuth(callback) }
            return
        }
        // A link can arrive while the document is in front; the session it holds
        // is what the route it names needs (#1194).
        lifecycleScope.launch { refreshSession("shell-link") }
    }

    /**
     * Coming back to the app re-adopts the document's session and checks for an
     * update (#652): a shell that was in the background for a day should look
     * again, and an install parked on the "install unknown apps" setting
     * continues here.
     */
    override fun onResume() {
        super.onResume()
        // The document is the site, so the site is where a member signs in (#1194):
        // the jar it left behind is the session the native outbox drains with.
        lifecycleScope.launch { refreshSession("shell-resume") }
        update.maybeCheck(false)
        update.resume()
    }

    /**
     * Finishes the Custom Tab provider return (#2509): exchanges the code with
     * the sealed PKCE verifier, then opens the redirect the flow recorded. A
     * failed exchange lands on the site's auth-error card.
     */
    private suspend fun completeNativeAuth(callbackUri: String) {
        val completion =
            withContext(Dispatchers.IO) {
                NativeAuthProvider.get(this@ShellActivity).completeProvider(callbackUri)
            }
        val target =
            when (completion) {
                is ProviderCompletion.SignedIn -> completion.redirectTo ?: Routes.HOME
                // No native flow was waiting (an older document or the live
                // site's own callback): keep the previous hand-over so the
                // site's cookie exchange still runs in the WebView.
                ProviderCompletion.NoPending ->
                    DeepLink.targetOf(callbackUri) ?: "/auth/error"
                else -> "/auth/error"
            }
        openRoute(target)
    }

    /** Adopts the document's session (#1194) so the native outbox has an identity. */
    private suspend fun refreshSession(caller: String = "shell-resume") {
        withContext(Dispatchers.IO) {
            NativeAuthProvider.get(this@ShellActivity).restore(caller = caller)
        }
    }

    /**
     * Releases the network watcher and the update channel: a callback that
     * outlives the activity would keep the composition root, and with it a
     * database connection, alive.
     */
    override fun onDestroy() {
        ShellUpdateChannel.removeListener(onUpdateChannel)
        if (::update.isInitialized) {
            update.removeStateListener(onUpdateState)
            update.shutdown()
        }
        hideUpdateCard()
        networkWatch?.close()
        networkWatch = null
        runCatching { unregisterReceiver(bundleStagedReceiver) }
        super.onDestroy()
    }

    /** Relaunches the task on the staged bundle, returning to the current route. */
    private fun reopenWithPendingBundle() {
        val target = DeepLink.webUrl(currentRoute())
        val intent =
            Intent(Intent.ACTION_VIEW, Uri.parse(target), this, ShellActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        startActivity(intent)
        finish()
    }

    /** The route the WebView is showing, so a bundle reopen lands on the same screen. */
    private fun currentRoute(): String {
        val url = bridge?.webView?.url ?: return Routes.HOME
        val uri = Uri.parse(url)
        val host = uri.host?.lowercase()
        if (!"https".equals(uri.scheme, ignoreCase = true)) return Routes.HOME
        if (host != "localhost" && host != "royaraqamia.com") return Routes.HOME
        val path = uri.encodedPath.orEmpty()
        val route =
            when {
                path.isEmpty() || path == "/" -> Routes.HOME
                path == "/index.html" -> uri.getQueryParameter("__route") ?: Routes.HOME
                else -> path
            }
        val query = if (path == "/index.html") null else uri.encodedQuery
        val search = query?.let { "?$it" }.orEmpty()
        val hash = uri.encodedFragment?.let { "#$it" }.orEmpty()
        return route + search + hash
    }
}
