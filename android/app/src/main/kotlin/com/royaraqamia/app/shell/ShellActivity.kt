package com.royaraqamia.app.shell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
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
import com.royaraqamia.app.update.dismissable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The app's launcher (#647, ADR-0105, ADR-0281, #2620).
 *
 * A cold launch is the platform splash, then this activity's first Compose frame,
 * then the bundled document. The native ports are retired, so the frame is a plain
 * background rather than a second drawing of any screen; the document is the only
 * UI ([WebSurface]).
 *
 * The activity is the app's navigation root, so it owns three things the WebView
 * owned by accident: the route a launch intent named ([DeepLink]), the stack the
 * back gesture walks ([ShellBackStack]), and the update card ([ShellUpdatePrompt]).
 * The only screen the frame still owns is the update gate (#872, #652): a build
 * below the site's floor never reaches the document, and a newer APK is offered
 * over it.
 */
class ShellActivity : ComponentActivity() {
    /** Where the user is, and where back goes from there. */
    private lateinit var stack: ShellBackStack

    /** The app's composition root (#770): the session, the client and the store. */
    private lateinit var graph: AppGraph

    /** One resolver for the whole app, so the preload and the composition share a cache. */
    private val fonts: FontFamily.Resolver by lazy { createFontFamilyResolver(this) }

    /**
     * A `royar://auth/callback` that launched the activity cold (#2509): the
     * PKCE exchange has to finish before the document is handed over, so it is
     * kept until the first frame can run it.
     */
    private var pendingAuthCallback: String? = null

    /**
     * Whether the frame was brought forward for an update card (#872).
     *
     * The document is on top by default, so a card that appears after launch has
     * to bring this activity forward to be seen at all; once the user has answered
     * it, [ShellUpdateUiState.Idle] is what sends them back to the document. The
     * flag is what keeps that second hand-over from happening at launch, where the
     * document was never vacated.
     */
    private var cardShown by mutableStateOf(false)

    /**
     * The update channel (#652): the check, the download, the install, and the
     * card the frame draws when one of them has something to say. It is the
     * shell's rather than the page's — the document cannot reach native code
     * reliably ([com.royaraqamia.app.update.ShellUpdateController]) — and a build
     * below the site's floor never gets past it to the document at all.
     */
    private lateinit var update: ShellUpdateController

    /** The radio-returns trigger for the Outbox (#650); closed with the activity. */
    private var networkWatch: java.io.Closeable? = null

    /** The background worker's "bundle is staged" signal, while this frame lives. */
    private val bundleStagedReceiver =
        object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action != BundleUpdateNotifier.ACTION_STAGED) return
                if (update.state !is ShellUpdateUiState.Idle) return
                update.onBundleStaged()
                if (update.state is ShellUpdateUiState.BundleReady) {
                    cardShown = true
                    bringFrameForward()
                }
            }
        }

    /**
     * The document, launched for result (#872).
     *
     * Since every destination is the document, the frame underneath has nothing to
     * show, so the document finishing is the one back that leaves the app
     * (ADR-0082). A plain `startActivity` cannot hear that; this can.
     *
     * The result now says *who* closed the document (#1246), and only the
     * document's own root back closes the app. The document is destroyed without
     * being asked in three other cases — a deep link rebasing this `singleTask`
     * activity's task, [bringFrameForward] drawing the update card over it, and a
     * process death whose task is restored — and the system reports each of them as
     * `RESULT_CANCELED`. Treating that as the root back closed the app from a screen
     * the user never left, so the frame now stays in front for every result but
     * [DocumentExit.LEAVES_THE_APP].
     */
    private val document: ActivityResultLauncher<Intent> =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            if (DocumentExit.leavesTheApp(result.resultCode)) finish()
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        // The launch theme declares the platform splash items; this is what reads
        // them below API 31, and it has to run before `super.onCreate`, which is
        // where the starting window is replaced. The splash lifts on the app's own
        // first drawn frame — the frame below — so there is no colour change and no
        // second splash between here and [handOver].
        installSplashScreen()
        super.onCreate(savedInstanceState)

        // The Arabic faces are ~350 KB of TTF, and decoding them is what the first
        // text costs: measured on the RMX3195, an empty frame reaches its first
        // `withFrameNanos` at ~290 ms and the same frame with these faces at ~440.
        // Warming them off the main thread moves that ~90 ms under the window work
        // instead of onto the frame. If the frame wins the race, Compose draws the
        // first text in the system face and re-lays it out when the font arrives.
        lifecycleScope.launch(Dispatchers.Default) {
            fonts.preload(RoyFonts.ui)
            fonts.preload(RoyFonts.digits)
        }

        val launchData = intent?.data
        pendingAuthCallback =
            launchData?.toString()?.takeIf { isNativeAuthCallback(launchData) }
        val launch =
            if (pendingAuthCallback != null) Routes.HOME
            else DeepLink.targetOf(launchData?.toString()) ?: Routes.HOME
        stack = ShellBackStack(launch)
        graph = AppGraph.create(this, BuildConfig.SITE_URL, BuildConfig.SUPABASE_AUTH_URL, BuildConfig.SUPABASE_ANON_KEY)
        update =
            ShellUpdateController(this, BuildConfig.SITE_URL, lifecycleScope) {
                reopenWithPendingBundle()
            }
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

        setContent {
            RoyaraqamiaTheme {
                // The app is RTL before it is anything else (ADR-0089): the site is
                // Arabic, and a screen laid out left-to-right is the wrong screen.
                CompositionLocalProvider(
                    LocalLayoutDirection provides LayoutDirection.Rtl,
                    LocalFontFamilyResolver provides fonts,
                ) {
                    // The document is the only surface: the frame is a plain
                    // background until the WebView opens over it, so a cold start
                    // never paints a second copy of the homepage.
                    Surface(
                        modifier = Modifier.fillMaxSize(),
                        color = MaterialTheme.colorScheme.background,
                    ) {}
                }

                LaunchedEffect(Unit) {
                    // One drawn frame first: the splash lifts onto the app's own
                    // surface, and only then does the destination open. With the
                    // ports retired that surface is the plain one above, still the
                    // app's own colour rather than the platform's.
                    withFrameNanos { }
                    val callback = pendingAuthCallback
                    pendingAuthCallback = null
                    if (callback != null) {
                        completeNativeAuth(callback)
                        return@LaunchedEffect
                    }
                    // The document opens on this frame before the session and the
                    // config read. Both still run - the shell is the navigation root
                    // and the update gate reads them - but neither holds the WebView
                    // back.
                    handOver()
                    withContext(Dispatchers.IO) {
                        NativeAuthProvider.get(this@ShellActivity).restore(caller = "shell-launch")
                    }
                    // The launch half of "a queued write survives the process"
                    // (#650): the queue is on disk, so a process that was killed
                    // with writes pending drains as soon as the session answers.
                    graph.drainOutbox()
                }

                // A screen that reached a `426` publishes the floor here (#503),
                // and the card is the shell's: this is where the number becomes
                // one. Reading the channel in the composition is what makes a
                // floor that arrived while the document was on top recompose.
                LaunchedEffect(ShellUpdateChannel.floor) {
                    update.requireUpdate(ShellUpdateChannel.floor)
                }

                // The account checker asked for the offer (#503). No floor travels
                // with the request: the shell re-reads its own manifest, so a page
                // can neither force the update nor name the APK it would install.
                LaunchedEffect(ShellUpdateChannel.offerRequests) {
                    if (ShellUpdateChannel.offerRequests > 0L) update.maybeCheck(true)
                }

                // An update the user has to answer is the one screen the frame still
                // owns (#872, #652): the document is on top, so the frame is brought
                // forward to be seen at all, and answering the card hands the
                // destination back. A card that arrived while the document was open
                // would otherwise never be seen, and an app that cannot announce an
                // APK is an app that never updates.
                //
                // The destination goes back on `Idle` and nowhere else: an install
                // with the platform installer is `Installing`, which is answered but
                // not installed, and opening the document there is what raised the
                // app over the installer (ADR-0279).
                LaunchedEffect(update.state) {
                    when (update.state) {
                        is ShellUpdateUiState.Asking,
                        ShellUpdateUiState.BundleReady -> {
                            cardShown = true
                            bringFrameForward()
                        }
                        is ShellUpdateUiState.Idle ->
                            if (cardShown) {
                                cardShown = false
                                handOver()
                            }
                        else -> Unit
                    }
                }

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

        // The launch check (#652): the card is drawn by the frame above, and the
        // manifest is read off the main thread, so a slow answer never holds the
        // first frame.
        update.maybeCheck(true)

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    goBack()
                }
            },
        )
    }

    /**
     * The one back the app has: the gesture, and the secondary frame's floating
     * control (#967), walk the same stack.
     */
    private fun goBack() {
        // A card the frame was brought forward for is a screen of its own (#652):
        // back is "later" only where the card can be put off. A floor has nothing
        // to decline and a download has «إلغاء» as its one honest exit, so neither
        // may be dismissed by a back the dialog itself does not consume.
        if (update.state.dismissable) {
            update.decline()
            return
        }
        if (stack.back()) {
                handOver()
        } else {
            // Home is the root (ADR-0082): this is the one back that closes the
            // app, and no other destination may reach it.
            finish()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // `setIntent` keeps `getIntent()` in step, the way the WebView shell does:
        // a configuration change recreates the activity from this intent.
        setIntent(intent)
        if (isNativeAuthCallback(intent.data)) {
            val callback = intent.data?.toString() ?: return
            lifecycleScope.launch { completeNativeAuth(callback) }
            return
        }
        val target = DeepLink.targetOf(intent.data?.toString()) ?: return
        // A link can arrive while the document is in front; the session it holds
        // is what the route it names needs (#1194).
        lifecycleScope.launch { refreshSession("shell-link") }
        stack.reset(target)
        handOver()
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

    /** Whether a URI is the provider flow's `royar://auth/callback` return (#2509). */
    private fun isNativeAuthCallback(uri: Uri?): Boolean {
        if (uri == null) return false
        return uri.scheme.equals("royar", ignoreCase = true) &&
            uri.host.equals("auth", ignoreCase = true) &&
            uri.path == "/callback"
    }

    /**
     * Finishes the Custom Tab provider return (#2509): exchanges the code with
     * the sealed PKCE verifier, then hands the document over at the redirect the
     * flow recorded. A failed exchange lands on the site's auth-error card.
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
        stack.reset(target)
        handOver()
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
        networkWatch?.close()
        networkWatch = null
        runCatching { unregisterReceiver(bundleStagedReceiver) }
        update.shutdown()
        super.onDestroy()
    }

    /** Relaunches the task on the staged bundle, returning to the current route. */
    private fun reopenWithPendingBundle() {
        val target = DeepLink.webUrl(stack.current)
        val intent =
            Intent(Intent.ACTION_VIEW, Uri.parse(target), this, ShellActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        startActivity(intent)
        finish()
    }

    /**
     * Opens the current destination in the document (#647, #872).
     *
     * Every route goes there, signed in or not: the site is the app's UI, and it
     * is also what signs in, so a guest sees the page's own login instead of a
     * second drawing of it. The shell stays underneath, which is what makes an
     * update card able to come forward over the document (#652) and back from a web
     * surface land on the frame rather than closing the app (ADR-0105). A build
     * below the site's floor never gets there (#652, ADR-0114): every owned route
     * would answer `426`, so the blocking card is the honest screen rather than a
     * document that refuses everything it is asked.
     */
    private fun handOver() {
        if (isFinishing || isDestroyed) return
        if (update.blocksHandover) return
        document.launch(WebSurface.intentFor(this, stack.current))
    }

    /**
     * Brings the frame back to the front, over the document (#872). Used for the
     * update card and nothing else: a destination is handed *to* the document, and
     * the only thing the frame has to say about it is that a newer APK exists.
     */
    private fun bringFrameForward() {
        startActivity(
            Intent(this, ShellActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        )
    }
}
