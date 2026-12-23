package com.royaraqamia.app;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.ContentObserver;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginLoadException;
import com.getcapacitor.PluginManager;
import com.getcapacitor.ServerPath;
import com.getcapacitor.WebViewListener;
import com.royaraqamia.app.shell.BundledRoutes;
import com.royaraqamia.app.shell.CustomTab;
import com.royaraqamia.app.shell.DeviceMigration;
import com.royaraqamia.app.shell.DocumentExit;
import com.royaraqamia.app.shell.ExternalLinks;
import com.royaraqamia.app.shell.NavigationLog;
import com.royaraqamia.app.shell.RemoteFallback;
import com.royaraqamia.app.shell.ShellFileBridge;
import com.royaraqamia.app.shell.ShellMigrationBridge;
import com.royaraqamia.app.shell.ShellLocalStoreBridge;
import com.royaraqamia.app.shell.ShellReadCacheBridge;
import com.royaraqamia.app.session.DocumentForeground;
import com.royaraqamia.app.session.NativeAuthProvider;
import com.royaraqamia.app.session.SessionKeyStore;
import com.royaraqamia.app.session.ShellAuthBridge;
import com.royaraqamia.app.sync.SyncScheduler;
import com.royaraqamia.app.update.BundleUpdateNotifier;
import com.royaraqamia.app.update.BundleUpdateScheduler;
import com.royaraqamia.app.update.ShellUpdateChannel;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The shell loads the live site from {@code server.url}, so Capacitor does not
 * follow the URL an intent arrived with — it has no reason to, the configured
 * origin is the app. Deep links therefore have to be turned back into a
 * navigation here.
 *
 * Two shapes arrive: verified App Links, which are already the https URL we
 * want, and the {@code royar://auth/callback} return trip from a sign-in that
 * left for the system browser (Google refuses its consent screen inside an
 * embedded WebView). The second is rewritten onto our origin so the OAuth code
 * is exchanged in the WebView's own cookie jar, which is where the PKCE
 * verifier lives.
 */
public class MainActivity extends BridgeActivity {

    private static final String WEB_HOST = "royaraqamia.com";
    private static final String WWW_WEB_HOST = "www." + WEB_HOST;
    private static final String WEB_ORIGIN = "https://" + WEB_HOST;
    private static final String BUNDLED_ORIGIN = "https://localhost";
    private static final String REDIRECT_SCHEME = "royar";
    private static final String VIEW_HIERARCHY_STATE = "android:viewHierarchyState";

    /**
     * The launch line the shell's numbers are read from (#499).
     *
     * These go straight to `Log.d` rather than Capacitor's logger: the logger is
     * silenced by the production config, which is exactly the build whose launch
     * #1639 has to be measurable on. The lines carry no URL, user or session.
     */
    static final String LAUNCH_TAG = "RoyLaunch";

    /**
     * How long the splash may wait for the document's own first-paint signal
     * before it lifts anyway. The bundled document reports `documentReady` after
     * its first painted frame; this ceiling is the safety net for a page that
     * never reaches it (a static fallback, an older remote page, or a broken
     * document). It is deliberately a ceiling, not a launch duration.
     */
    private static final long SPLASH_FALLBACK_MS = 10_000L;

    /**
     * How long after the first committed frame the splash waits for the app's
     * `documentReady` before revealing the committed page. A document that does
     * not report (the diagnostics instrument, a static page whose commit landed
     * through the bundled path) still lifts the splash instead of hanging.
     */
    private static final long COMMIT_FALLBACK_MS = 2_000L;

    /**
     * What the launcher's splash keep-condition reads: `true` once the document
     * has painted its first real frame or one of the bounded fallbacks fired.
     */
    private volatile boolean contentReadyForSplash;

    private final Handler launchHandler = new Handler(Looper.getMainLooper());

    private final Runnable splashFallback =
            () -> markContentReady("splash timeout");

    private final Runnable commitFallback =
            () -> markContentReady("commit fallback");

    /**
     * When the WebView began loading the launch document (#1639).
     *
     * `onPageStarted` fires inside Capacitor's `super.onCreate`, before the perf
     * interface is installed, so the callback is kept here and replayed to the
     * bridge once it exists.
     */
    private Long pageStartedAtMs;

    /**
     * The JavaScript interfaces the page may read, kept so the navigation guard
     * can re-attach them to our own document and take them off any other
     * ({@link #guardShellBridges}).
     */
    private ShellUpdateBridge updateBridge;
    private ShellKeyboardBridge keyboardBridge;
    private ShellPerfBridge perfBridge;
    private ShellSyncBridge syncBridge;
    private ShellAuthBridge authBridge;
    private ShellMigrationBridge migrationBridge;
    private ShellReadCacheBridge readCacheBridge;
    private ShellLocalStoreBridge localStoreBridge;
    private ShellFileBridge fileBridge;

    /**
     * Whether the document in front is the bundled origin. The read-cache bridge
     * checks it on its IO thread, so navigation updates it on the main thread.
     */
    private volatile boolean bundledOriginActive;

    /** Whether this document activity is resumed, for the session-owned decision. */
    private volatile boolean pageResumed;

    /** The manifest the APK was built with, read lazily for the deep-link split (#2508). */
    @Nullable
    private BundledRoutes bundledRoutes;

    /**
     * The last bundled document committed (#2508). Back from a remote crossing
     * returns here rather than always to the door; the fallback is the root.
     */
    @Nullable
    private String lastBundledUrl;

    /** Whether the bridge's initial load is still inside `onCreate` (#2508). */
    private boolean creating = true;

    /** Whether this activity is restoring saved state and must not replay an old intent. */
    private boolean restoring;

    /** Clears the returned-to bundle entry so Back cannot step into the site again. */
    private boolean clearHistoryOnReturn;

    /**
     * The account switch reads Android's chosen and enabled input methods. A
     * settings screen or the picker can change either without resuming this
     * activity, so the shell watches the two secure settings it reads and lets
     * the page re-read them while it is still on screen (ADR-0219).
     */
    private final ContentObserver keyboardStateObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
        @Override
        public void onChange(boolean selfChange) {
            announceKeyboardState();
        }
    };

    @Override
    public void onCreate(@Nullable Bundle savedInstanceState) {
        logLaunch("onCreate");
        launchHandler.postDelayed(splashFallback, SPLASH_FALLBACK_MS);
        // The one-time origin migration (#2514, ADR-0283): a device upgrading
        // from the site origin may still have Local Store rows at
        // `royaraqamia.com`, and neither origin can read the other's storage.
        // Decide the first document before Capacitor starts its default load;
        // if the old page or the cleanup page goes first, stop that default
        // bundle load so no product database opens before the restore lands.
        DeviceMigration.beginLaunch(this);
        final String migrationTarget =
                DeviceMigration.launchUrl(this, DeviceMigration.hasOldOriginData(this));
        // The provider return (`royar://auth/callback`) is completed by the
        // shell before the document is allowed to load that route (#2509); hold
        // the default bundle load until it names the destination, so the site's
        // callback page is never opened before the native PKCE exchange.
        final boolean deferAuthCallback = isNativeAuthCallback(getIntent() != null ? getIntent().getData() : null);
        // A fresh launch opens the bundled document (unless the old-origin
        // migration page goes first); navigation callbacks update this before
        // any later origin change.
        bundledOriginActive = migrationTarget == null && !deferAuthCallback;
        syncDocumentForeground();
        final boolean[] stopInitialLoad = { migrationTarget != null || deferAuthCallback };
        if (migrationTarget != null || deferAuthCallback) {
            bridgeBuilder.addWebViewListener(
                    new WebViewListener() {
                        @Override
                        public void onPageStarted(WebView view) {
                            if (!stopInitialLoad[0]) return;
                            // Only the bundle root is the load this flag exists
                            // to abandon. The migration page is a remote URL,
                            // and a start callback can arrive after `onCreate`
                            // has already asked for it; stopping by count alone
                            // would stop that page and leave the app blank.
                            if (!isBundleRoot(view.getUrl())) return;
                            stopInitialLoad[0] = false;
                            view.stopLoading();
                        }
                    });
        }
        // The WebView's last-document restore is a third way onto the remote
        // origin (#2508): a task restored after process death must land on the
        // bundle the APK owns, not replay the site page it last showed. The
        // WebView also stops saving its state below; dropping the hierarchy
        // here covers a state saved before that setting took effect, and the
        // old intent is not replayed so a remote launch link cannot reopen the
        // site on restore either.
        restoring = savedInstanceState != null;
        if (savedInstanceState != null) {
            savedInstanceState.remove(VIEW_HIERARCHY_STATE);
        }
        // The bundle channel boots from the verified installed bundle when one is
        // active, and falls back to the APK's own assets on a failed boot — never
        // to the live origin (#2511, ADR-0282). Resolved before the bridge is
        // built so Capacitor's local server hosts that directory from the first
        // request.
        ShellBundleStore.Installed bootedBundle =
                ShellBundleStore.boot(this, BuildConfig.VERSION_CODE);
        if (bootedBundle.dir != null) {
            bridgeBuilder.setServerPath(
                    new ServerPath(ServerPath.PathType.BASE_PATH, bootedBundle.dir.getAbsolutePath()));
        }
        // Loaded once before the bridge asks for it: the WebView client also
        // reads it off the main thread while serving a document request (#2508).
        bundledRoutes = BundledRoutes.load(this);
        // The recitation's bridge (ADR-0086) is this module's own plugin, not an
        // npm package, so it is registered before the bridge is built.
        registerPlugin(QuranPlayerPlugin.class);
        // Chat audio's bridge (issue #2231) is this module's own plugin too: it
        // is the page's handle on the background media service.
        registerPlugin(ChatAudioPlayerPlugin.class);
        // The voice note's background microphone is the same shape: the page
        // owns the UI, the shell owns the capture while the WebView is paused.
        registerPlugin(ChatRecorderPlugin.class);
        // The in-app file doors ask the native device viewer to open the same
        // file through this bridge (ADR-0297 Phase 6).
        registerPlugin(FileViewerPlugin.class);
        // The launch document's start has to be seen before `super.onCreate`:
        // that call builds the bridge and begins the load, so a listener added
        // afterwards never hears about it (#1639).
        bridgeBuilder.addWebViewListener(
                new WebViewListener() {
                    @Override
                    public void onPageStarted(WebView view) {
                        if (pageStartedAtMs == null) pageStartedAtMs = System.currentTimeMillis();
                    }
                });
        // The splash is installed by the launcher, `ShellActivity`, which extends
        // this activity and owns its keep-condition: it stays on screen until the
        // document reports its first painted frame (`markContentReady`), not an
        // intermediate shell frame. No second splash is installed here.
        super.onCreate(savedInstanceState);
        installWebViewSettings(getBridge());
        installBundledNavigationClient(getBridge());
        installLaunchCallbacks();
        openFromIntent(getIntent());
        creating = false;
        restoring = false;
        // The page reads the shell's version, and the `426` route below needs the
        // bridge that Capacitor has just created.
        announceShellVersion();
        installUpdateBridge(getBridge());
        installKeyboardBridge(getBridge());
        // The page reports its own launch marks here (#1639), so the shell can
        // attribute the gap between the document's commit and owned rows to the
        // document or to the app on the same fork-relative timeline.
        installPerfBridge(getBridge());
        // The launch document started loading before the bridge existed: replay
        // the one callback that already fired (#1639).
        if (perfBridge != null && pageStartedAtMs != null) {
            perfBridge.phaseAt("started", pageStartedAtMs);
        }
        // The background drain (ADR-0059): the page signals through the bridge
        // when a flush leaves work behind, and the periodic floor covers what the
        // signal cannot — a shell that was killed before it could ask.
        installSyncBridge(getBridge());
        // The bundled document's session (#2509): a native password grant and
        // Keystore-backed refresh token, exposed as memory-only state to the
        // page. Its provider flow returns through `royar://auth`.
        installAuthBridge(getBridge());
        // The origin migration's hand-off (#2514): the old page records the
        // uploaded ids, the bundle reads them, and the cleanup page removes
        // them only after the server confirmed the pull.
        installMigrationBridge(getBridge());
        // The bundled sensitive read cache (#2584, ADR-0285): sealed under the
        // session Keystore key and reachable only from https://localhost.
        installReadCacheBridge(getBridge());
        // The unified encrypted Local Store (#2620, Phase 1): the same Keystore
        // holder seals Notes' rows and Outbox, also only on https://localhost.
        installLocalStoreBridge(getBridge());
        // Saves requested downloads through Android's Downloads collection instead
        // of navigating the WebView to a signed URL.
        installFileBridge(getBridge());
        // `addJavascriptInterface` is a property of the WebView, not of a page, so
        // the interfaces above are only ours while our document is loaded.
        guardShellBridges(getBridge());
        installNavigationTracking(getBridge());
        if (migrationTarget != null) {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                // The default bundle load may not have reached `onPageStarted`
                // yet. Stop it here as well, before the remote migration page
                // starts, so the first document after the update is never the
                // bundle opening a store before the restore lands.
                if (stopInitialLoad[0]) {
                    stopInitialLoad[0] = false;
                    webView.stopLoading();
                }
                webView.loadUrl(migrationTarget);
            }
        } else if (deferAuthCallback) {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null && stopInitialLoad[0]) {
                stopInitialLoad[0] = false;
                webView.stopLoading();
            }
        }
        // Off the launch thread: WorkManager's own initialisation is main-thread
        // work the app's start cannot pay for (#1639).
        SyncScheduler.ensurePeriodicOffThread(this);
        BundleUpdateScheduler.INSTANCE.stageSoonOffThread(this);
        BundleUpdateNotifier.INSTANCE.cancel(this);
        installBackExit();
    }

    /**
     * The WebView settings the shell owns (#499, #2508, #2512).
     *
     * `cacheMode` is deliberately **not** set. It stays at the platform's
     * `LOAD_DEFAULT`, which is the only mode in which the WebView's HTTP cache
     * revalidates like any other browser cache: a document response carries no
     * private-cache freshness of its own (`public, s-maxage=…` is a shared cache's
     * directive, and the documents ship no `ETag`/`Last-Modified`), so nothing pins a
     * build there, and a `LOAD_CACHE_*` mode would hand the WebView's own copy out
     * before the worker — or the network — is consulted, which is the second cache
     * #499 exists to keep out of the document's path. The authenticated APIs are
     * `no-store` at the transport (`backend/transport/cache-policy.ts`), which is the
     * seam the issue's third acceptance keeps.
     * `scripts/__tests__/webview-settings.test.mjs` fails if either changes.
     *
     * The launch skeleton and its offscreen pre-raster flag are gone (#2512): the
     * bundled document paints its own first frame, so there is no placeholder layer
     * to sequence behind. The WebView's last-document restore stays cleared (#2508).
     */
    private void installWebViewSettings(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;
        // No last-document restore (#2508): the framework saves a WebView's
        // history and current URL in the activity's view state, so an activity
        // restored after process death came back on the last remote page. The
        // shell owns the boot destination; a reopened app starts on the bundle.
        webView.setSaveEnabled(false);
        // The page paints over the window's own background before its first
        // frame; matching the splash's surface keeps any gap between the splash
        // lifting and the first committed frame the app's colour rather than the
        // platform's default.
        webView.setBackgroundColor(ContextCompat.getColor(this, R.color.roy_launch_background));
    }

    /**
     * Whether the launcher's splash may lift: `true` once the document painted
     * its first real frame (or one of the bounded fallbacks fired).
     */
    protected boolean isContentReadyForSplash() {
        return contentReadyForSplash;
    }

    /** Marks the launch's visual destination ready, dismissing the splash. */
    protected void markContentReady(String source) {
        if (contentReadyForSplash) return;
        contentReadyForSplash = true;
        launchHandler.removeCallbacks(splashFallback);
        launchHandler.removeCallbacks(commitFallback);
        logLaunch("content ready (" + source + ")");
    }

    /**
     * Whether a URI is the provider flow's `royar://auth/callback` return (#2509).
     * The shell completes the native PKCE exchange before loading the route, so
     * this activity must not open the callback URL as a web document itself.
     */
    public static boolean isNativeAuthCallback(@Nullable Uri uri) {
        if (uri == null) return false;
        return REDIRECT_SCHEME.equalsIgnoreCase(uri.getScheme())
                && "auth".equalsIgnoreCase(uri.getHost())
                && "/callback".equals(uri.getPath());
    }

    /**
     * Opens an in-app route in the document, mapping it through the same
     * bundled-versus-remote split as an incoming link. Used by the shell after a
     * native provider exchange (#2509).
     */
    protected void openRoute(@Nullable String route) {
        if (route == null || route.isEmpty()) return;
        String path = route.startsWith("/") ? route : "/" + route;
        Uri uri = Uri.parse(WEB_ORIGIN + path);
        String target = webUrlFor(uri);
        if (target == null) return;
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;
        webView.loadUrl(target);
    }

    /**
     * Maps every clean local route address back to the bundled document that
     * draws it (#2508).
     *
     * `route.ts` rewrites a document's address to the site's clean route
     * (`/news`, `/quran/2`) after it mounts, and a plain anchor or a
     * `window.location.assign` from a bundled screen addresses the same origin
     * with a clean path. Capacitor's html5 fallback answers such a path with
     * the door's `index.html` and its relative assets resolve beside the route
     * instead of the document. The ordinary navigations are rewritten before
     * they load, and a reload or Back request (which skips URL overrides) is
     * answered with the mapped asset through the local server.
     */
    private void installBundledNavigationClient(@Nullable Bridge bridge) {
        if (bridge == null) return;
        WebView webView = bridge.getWebView();
        if (webView == null) return;

        bridge.setWebViewClient(
            new BridgeWebViewClient(bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(
                    WebView view, WebResourceRequest request
                ) {
                    Uri mapped = mappedMainFrameRequest(request);
                    if (mapped != null) {
                        return bridge.getLocalServer()
                            .shouldInterceptRequest(new MappedRequest(request, mapped));
                    }
                    return super.shouldInterceptRequest(view, request);
                }

                @Override
                public void onReceivedError(
                        WebView view, WebResourceRequest request, WebResourceError error) {
                    // A remote route that could not load gets the local
                    // needs-connection state, never Capacitor's blank
                    // errorPath (#2512, ADR-0284). Local failures keep it.
                    String fallback =
                            request.isForMainFrame() && request.getUrl() != null
                                    ? RemoteFallback.pageUrlFor(request.getUrl().toString())
                                    : null;
                    if (fallback != null) {
                        view.loadUrl(fallback);
                        return;
                    }
                    super.onReceivedError(view, request, error);
                }

                @Override
                public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                    super.doUpdateVisitedHistory(view, url, isReload);
                    // Same-document pushState changes do not fire page commits;
                    // this callback is what keeps the last bundled route current
                    // so Back from a remote crossing lands where the member was (ADR-0287).
                    if (url == null || !isOwnDocument(url)) return;
                    bundledOriginActive = isBundledUrl(url);
                    syncDocumentForeground();
                    if (isBundledDocument(url) && !url.contains("/unavailable.html")) {
                        lastBundledUrl = url;
                    }
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri target = request.getUrl();
                    // The www alias resolves to the same pages, but our cookies,
                    // session and bridges belong to the apex origin. Rewrite it
                    // before it can become a second-origin document.
                    String canonical = canonicalWwwUrl(target);
                    if (canonical != null) {
                        view.loadUrl(canonical);
                        return true;
                    }
                    if (isBundledOrigin(target)) {
                        String mapped = mappedBundledNavigation(target);
                        if (mapped != null) {
                            // Let the WebView request the clean route; the
                            // local server's interceptor maps it to the
                            // document. Re-entering `loadUrl` from inside a
                            // JS-initiated same-origin navigation (the login
                            // redirect, logout, migration cleanup) raced the
                            // WebView and left a blank screen until reopen.
                            return false;
                        }
                        // A clean local path with no bundled document is a
                        // remote route the bundle does not own: cross to the
                        // live origin rather than landing on the door.
                        if (isExtensionlessRoute(target)) {
                            String live = liveUrlFor(target);
                            if (live != null) {
                                view.loadUrl(live);
                                return true;
                            }
                        }
                    }
                    // Off-site links leave the WebView for a Custom Tab over the
                    // app: same system browser logins, never our cookie jar or
                    // bridges, and Back returns to the page the member was on.
                    if (ExternalLinks.opensInCustomTab(target != null ? target.toString() : null)) {
                        CustomTab.INSTANCE.open(MainActivity.this, target.toString());
                        return true;
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }
            }
        );
    }

    /** The apex URL for an https `www` link, or null when the link is not one. */
    @Nullable
    private static String canonicalWwwUrl(@Nullable Uri uri) {
        if (uri == null) return null;
        if (!"https".equalsIgnoreCase(uri.getScheme())) return null;
        if (!WWW_WEB_HOST.equalsIgnoreCase(uri.getHost())) return null;
        String path = uri.getEncodedPath();
        if (path == null || path.isEmpty()) path = "/";
        StringBuilder url = new StringBuilder(WEB_ORIGIN).append(path);
        String query = uri.getEncodedQuery();
        if (query != null && !query.isEmpty()) url.append('?').append(query);
        String fragment = uri.getEncodedFragment();
        if (fragment != null && !fragment.isEmpty()) url.append('#').append(fragment);
        return url.toString();
    }

    /** The mapped asset URL for a main-frame reload/Back to a clean local route. */
    @Nullable
    private Uri mappedMainFrameRequest(WebResourceRequest request) {
        if (!request.isForMainFrame()) return null;
        Uri url = request.getUrl();
        if (!isBundledOrigin(url)) return null;

        String path = url.getEncodedPath();
        if (path == null || path.isEmpty()) path = "/";
        String mapped = mappedBundledNavigation(url);
        if (mapped == null) return null;
        Uri mappedUri = Uri.parse(mapped);
        if (path.equals(mappedUri.getEncodedPath())) return null;
        return mappedUri;
    }

    /** The bundle URL a clean local route opens, or null when the build does not own it. */
    @Nullable
    private String mappedBundledNavigation(@Nullable Uri uri) {
        if (uri == null) return null;
        String path = uri.getEncodedPath();
        if (path == null || path.isEmpty()) path = "/";
        String query = uri.getEncodedQuery();
        String search = query == null || query.isEmpty() ? "" : "?" + query;

        String mapped = bundledRoutes().documentUrlFor(path, search, BUNDLED_ORIGIN);
        if (mapped == null) {
            mapped = bundledRoutes().bundleUrlFor(path, search, BUNDLED_ORIGIN);
        }
        if (mapped == null) return null;

        String fragment = uri.getEncodedFragment();
        return fragment == null || fragment.isEmpty() ? mapped : mapped + "#" + fragment;
    }

    /** Whether `uri` is the bundled origin this APK serves documents from. */
    private static boolean isBundledOrigin(@Nullable Uri uri) {
        return uri != null
            && "https".equalsIgnoreCase(uri.getScheme())
            && "localhost".equalsIgnoreCase(uri.getHost());
    }

    /** Whether a local URL names a clean route rather than an asset or HTML file. */
    private static boolean isExtensionlessRoute(@Nullable Uri uri) {
        if (uri == null) return false;
        String path = uri.getEncodedPath();
        if (path == null || path.isEmpty()) return false;
        if (path.startsWith("/_capacitor")) return false;
        return !isFileLike(path);
    }

    private static boolean isFileLike(String path) {
        String last = path.substring(path.lastIndexOf('/') + 1);
        return last.contains(".");
    }

    /** The live-origin URL for a local route the bundle does not own. */
    @Nullable
    private static String liveUrlFor(@Nullable Uri uri) {
        if (uri == null) return null;
        String path = uri.getEncodedPath();
        if (path == null || path.isEmpty()) path = "/";
        StringBuilder url = new StringBuilder(WEB_ORIGIN).append(path);
        String query = uri.getEncodedQuery();
        if (query != null && !query.isEmpty()) url.append('?').append(query);
        String fragment = uri.getEncodedFragment();
        if (fragment != null && !fragment.isEmpty()) url.append('#').append(fragment);
        return url.toString();
    }

    /** A request wrapper whose URL is the bundled asset path serving the same document. */
    private static final class MappedRequest implements WebResourceRequest {
        private final WebResourceRequest delegate;
        private final Uri url;

        MappedRequest(WebResourceRequest delegate, Uri url) {
            this.delegate = delegate;
            this.url = url;
        }

        @Override
        public Uri getUrl() {
            return url;
        }

        @Override
        public boolean isForMainFrame() {
            return delegate.isForMainFrame();
        }

        @Override
        public boolean isRedirect() {
            return delegate.isRedirect();
        }

        @Override
        public boolean hasGesture() {
            return delegate.hasGesture();
        }

        @Override
        public String getMethod() {
            return delegate.getMethod();
        }

        @Override
        public Map<String, String> getRequestHeaders() {
            return delegate.getRequestHeaders();
        }
    }

    /**
     * Records the launch's own page callbacks (#1639, #2508) for the shell's
     * numbers and the perf bridge. Phase 10 removed the launch skeleton (#2512):
     * the bundled document is local, and the platform splash lifts straight onto
     * the shell's frame while this document loads.
     */
    private void installLaunchCallbacks() {
        Bridge bridge = getBridge();
        if (bridge == null) return;
        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageStarted(WebView view) {
                    logLaunch("page started");
                    pageStartedAtMs = System.currentTimeMillis();
                    // The launch's own half (#1639): the WebView began the load,
                    // before any page code — the split between the app's start
                    // and the document request — and any committed/loaded left
                    // from the previous page is gone.
                    if (perfBridge != null) perfBridge.phase("started");
                }

                @Override
                public void onPageLoaded(WebView view) {
                    logLaunch("page loaded");
                    if (perfBridge != null) perfBridge.phase("loaded");
                }

                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    // A blank or internal document commits before the site's own
                    // frame does; it is not the launch the sampler measures.
                    if (url == null || url.startsWith("about:")) return;
                    // #499's number: the document's first committed frame, end to
                    // end from the process fork.
                    logLaunch("page committed");
                    // The field's, too (#1639): the page reads this back and
                    // sends it with the launch record, so the seconds between
                    // the shell and the rows can be divided without a device.
                    if (perfBridge != null) perfBridge.phase("committed");
                    // A remote or static page has no bundled `documentReady`
                    // signal; its committed frame is the first content the user
                    // can see. A bundled app document waits for its own painted
                    // frame, with a short fallback so a page without the signal
                    // cannot hold the splash forever.
                    if (!isBundledUrl(url) || isStaticBundledPage(url)) {
                        markContentReady("page commit");
                    } else {
                        launchHandler.removeCallbacks(commitFallback);
                        launchHandler.postDelayed(commitFallback, COMMIT_FALLBACK_MS);
                    }
                    // Deferred, because this callback runs inside the bridge's own
                    // iteration over its listener list — removing the listener here
                    // throws `ConcurrentModificationException`, which is what the API
                    // 35 emulator did on the first commit.
                    view.post(() -> bridge.removeWebViewListener(this));
                }
            }
        );
    }

    /**
     * Writes one launch milestone to logcat, timed from the process fork rather
     * than from any one callback, so the numbers are the launch the user waited
     * through and not a stretch of it.
     *
     * `Process.getStartUptimeMillis()` and `SystemClock.uptimeMillis()` share a
     * base, and an Arabic-locale device is not a factor here: a `long` concatenated
     * onto a string is ASCII digits whatever the device locale is.
     */
    private static void logLaunch(String moment) {
        long elapsed = SystemClock.uptimeMillis() - Process.getStartUptimeMillis();
        Log.d(LAUNCH_TAG, moment + " at " + elapsed + "ms");
    }

    /**
     * The wall clock the document's marks are compared with (#1639).
     *
     * The page reports `performance.timeOrigin + duration`; subtracting this
     * instant puts that mark on the same fork-relative timeline as the document
     * callbacks above.
     */
    private static long forkWallClockMs() {
        return System.currentTimeMillis()
                - (SystemClock.uptimeMillis() - Process.getStartUptimeMillis());
    }


    /**
     * Lets the system back button close the app once there is nothing left to go
     * back to.
     *
     * Capacitor's App plugin owns the back press (`AppPlugin`, EVENT_BACK_BUTTON):
     * with no page listener it calls `canGoBack()`/`goBack()`, and when the
     * history is exhausted it returns without doing anything — the press is
     * swallowed, so the activity never finishes and Back can never leave the
     * app. This callback is installed after the plugin's (which is registered
     * while the bridge is built, inside `super.onCreate`), and
     * `OnBackPressedDispatcher` offers a press to the most recently added
     * enabled callback first, so this one answers it instead.
     *
     * Walking the WebView's history is kept as it was; only the dead end
     * changes, from "nothing happens" to the task ending — what Android's own
     * root back press does, and the one exit that carries
     * `DocumentExit.LEAVES_THE_APP` so the shell can tell it from a document it
     * destroyed itself (#1246). The history in question is the WebView's: on a
     * System WebView that carries the site's client-side navigations — the
     * behaviour reported on the device that raised this, where Back walked the
     * site page by page and then stopped on the home page — that is the whole
     * of the user's history. On an older WebView it is not: 124 was measured
     * dropping same-document entries, where `canGoBack()` answers false after
     * following a link while the document's own `history.length` is 2 — so
     * there Back ends the task from the page it cannot walk. Nothing in this
     * class can tell the two apart: the page is the only place that knows, and
     * the site's own back control is the in-app way up on those builds.
     *
     * The page's `backButton` event is not fired by this path. That is
     * deliberate: no page code listens for it, and a press that depended on the
     * Capacitor bridge would do nothing at all on a launch where the bridge
     * failed to inject into the remote document (ADR-0043).
     */
    private void installBackExit() {
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    Bridge bridge = getBridge();
                    WebView webView = bridge != null ? bridge.getWebView() : null;
                    if (webView != null && isBundledDocument(webView.getUrl())) {
                        // The member shell is one document with pushState history
                        // (ADR-0287). Ask its router whether there is an in-app entry
                        // to return to; `canGoBack()` is not reliable for Chrome's
                        // same-document history on every WebView. Return "2" for a
                        // non-router document (the diagnostics page) so the old
                        // WebView history path still handles it.
                        webView.evaluateJavascript(
                                "(function(){if(typeof window.__royShellRouter==='undefined')return '2';"
                                        + "var s=window.history.state;"
                                        + "return (s&&typeof s.__royIndex==='number'&&s.__royIndex>0)?'1':'0';})()",
                                value -> {
                                    if (value != null && value.contains("2")) {
                                        if (webView.canGoBack()) {
                                            webView.goBack();
                                            return;
                                        }
                                    } else if (value != null && value.contains("1")) {
                                        webView.evaluateJavascript("window.history.back();", null);
                                        return;
                                    }
                                    String bundledRoot = bundledRootFor(bridge, webView);
                                    if (bundledRoot != null && !isBundledDocument(webView.getUrl())) {
                                        clearHistoryOnReturn = true;
                                        webView.loadUrl(bundledRoot);
                                        return;
                                    }
                                    setResult(DocumentExit.LEAVES_THE_APP);
                                    finish();
                                });
                        return;
                    }
                    if (webView != null && webView.canGoBack()) {
                        webView.goBack();
                        return;
                    }
                    // A bundled shell that has crossed to the live site has no
                    // entry to go back to (issue #500: the remote document
                    // reports `history.length === 1`), so this used to leave the
                    // app from a remote page. Return to the bundled route (#2508)
                    // and clear the replaced entry, so a second Back cannot step
                    // into the site again.
                    String bundledRoot = bundledRootFor(bridge, webView);
                    if (bundledRoot != null) {
                        clearHistoryOnReturn = true;
                        webView.loadUrl(bundledRoot);
                        return;
                    }
                    // The one path that genuinely leaves the app, and the only one
                    // the shell closes on (#1246): every other way this document
                    // goes away — a rebase for a deep link, `CLEAR_TOP` for the
                    // update card, a restored task — delivers `RESULT_CANCELED`,
                    // and the frame has to stay in front for it.
                    setResult(DocumentExit.LEAVES_THE_APP);
                    finish();
                }
            }
        );
    }

    /**
     * The bundled document to return to, when the WebView is showing something
     * else of ours and this build serves one (issue #500, #2508).
     *
     * The last bundled document committed is returned to, so a crossing from
     * `/habitflow` to `/community` comes back to `/habitflow`; a cold start on
     * a remote deep link has none yet and falls back to the bundled root.
     *
     * This build serves a bundled document (server.url unset, #2503), and only
     * the site's own origin is captured here — anything else (an OAuth page, a
     * link that left the site) keeps the old behaviour of letting the press leave
     * the app.
     */
    @Nullable
    private String bundledRootFor(@Nullable Bridge bridge, @Nullable WebView webView) {
        if (bridge == null || webView == null) return null;

        String current = webView.getUrl();
        String appUrl = bridge.getAppUrl();
        if (current == null || appUrl == null) return null;
        if (sameOrigin(current, appUrl)) return null;
        if (!sameOrigin(current, WEB_ORIGIN)) return null;

        String last = lastBundledUrl;
        if (last != null && sameOrigin(last, appUrl)) return last;
        return appUrl.endsWith("/") ? appUrl : appUrl + "/";
    }

    /**
     * Records each committed main-frame navigation's origin for the on-device
     * diagnostics report (#2508), and remembers the last bundled route for Back.
     *
     * Only our two origins are recorded: anything else is not a navigation this
     * shell owns. The origin list never enters the beacon (ADR-0284); the
     * diagnostics document reads it through `RoyShellPerf.navigationOrigins()`.
     */
    private void installNavigationTracking(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    if (url == null || !isOwnDocument(url)) return;
                    bundledOriginActive = isBundledUrl(url);
                    syncDocumentForeground();
                    NavigationLog.record(MainActivity.this, url);
                    if (isBundledDocument(url) && !url.contains("/unavailable.html")) {
                        lastBundledUrl = url;
                    }
                    if (clearHistoryOnReturn && isBundledDocument(url)) {
                        view.clearHistory();
                        clearHistoryOnReturn = false;
                    }
                }
            }
        );
    }

    /** Whether `url` is on the bundled origin this build serves. */
    private boolean isBundledDocument(@Nullable String url) {
        if (url == null) return false;
        Bridge bridge = getBridge();
        String appUrl = bridge != null ? bridge.getAppUrl() : null;
        return appUrl != null && sameOrigin(url, appUrl);
    }

    /** Whether `url` is the bundled door itself in any of its spellings. */
    private static boolean isBundleRoot(@Nullable String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
        if (!"localhost".equalsIgnoreCase(uri.getHost())) return false;
        String path = uri.getPath();
        return path == null
                || path.isEmpty()
                || "/".equals(path)
                || "/index.html".equals(path);
    }

    /** The navigation-origin log the diagnostics bridge reads. */
    private String navigationOriginsJson() {
        return NavigationLog.read(this);
    }

    /** A local HTML page without the app's `RoyShellPerf` hook. */
    private static boolean isStaticBundledPage(@Nullable String url) {
        return url != null
                && (url.contains("/unavailable.html") || url.contains("/needs-connection.html"));
    }

    /**
     * Exposes `RoyShellPerf.mark()` to the page (#1639).
     *
     * The page writes the same `shell` and `content` measures the field beacon
     * reports. On the installed shell those marks are the only way to tell how
     * long the app took after the document committed; logging them here puts
     * that half of the launch beside the document callbacks on one timeline.
     * No data crosses the boundary beyond a name and a timestamp.
     */
    private void installPerfBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;
        perfBridge = new ShellPerfBridge(forkWallClockMs());
        perfBridge.setNavigationSource(this::navigationOriginsJson);
        perfBridge.setBundleSource(
                () -> ShellBundleStore.diagnosticsJson(this, BuildConfig.VERSION_CODE));
        perfBridge.setBootListener(() -> {
            // The document mounted and painted its first frame (#2511, #2512):
            // this is the destination the splash was waiting for, and the same
            // signal confirms a newly activated bundle.
            ShellBundleStore.confirmBoot(this);
            markContentReady("document");
        });
        webView.addJavascriptInterface(perfBridge, ShellPerfBridge.NAME);
    }

    /**
     * Exposes `RoyShellSync.schedule()` to the page.
     *
     * The shell is the only tier that comes back for a queued write once the app is
     * closed, and it has to be *told* the queue is non-empty: the page knows (it
     * just tried to flush), the native side does not. The interface carries no data
     * and cannot touch the queue, so a document in this WebView can do nothing with
     * it beyond asking the shell to drain — and navigation out of our own origin is
     * already what Capacitor's `allowNavigation` refuses.
     */
    private void installSyncBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        syncBridge = ShellSyncBridge.forApp(
            () -> SyncScheduler.flushSoon(getApplicationContext())
        );
        webView.addJavascriptInterface(syncBridge, ShellSyncBridge.NAME);
    }

    /**
     * Exposes `RoyShellAuth` to the bundled document (#2509).
     *
     * The bridge answers asynchronously through `window.__royaAuthCallback` so a
     * network grant never blocks the WebView bridge thread. Custom Tab opening
     * is posted to the main thread, and callback scripts are evaluated on the
     * WebView's own thread.
     */
    private void installAuthBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        authBridge = new ShellAuthBridge(
            NativeAuthProvider.get(this),
            url -> {
                runOnUiThread(() -> CustomTab.INSTANCE.open(this, url));
            },
            script -> {
                WebView target = getBridge() != null ? getBridge().getWebView() : null;
                if (target != null) target.post(() -> target.evaluateJavascript(script, null));
            }
        );
        webView.addJavascriptInterface(authBridge, ShellAuthBridge.NAME);
    }

    /**
     * Exposes `RoyShellMigration` to our two own origins (#2514).
     *
     * The bridge carries migration ids and counts, never a record: the old page
     * uploads and deletes, the bundle pulls and restores, and the shell keeps
     * the hand-off between the origins that cannot read each other's storage.
     */
    private void installMigrationBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        migrationBridge = new ShellMigrationBridge(this);
        webView.addJavascriptInterface(migrationBridge, ShellMigrationBridge.NAME);
    }

    /**
     * Exposes `RoyShellReadCache` to the bundled document (#2584, ADR-0285).
     *
     * Same asynchronous callback shape as the auth bridge. The bridge itself
     * refuses any call while the bundled origin is not the loaded document, and
     * `applyShellBridges` removes it from every other origin as well.
     */
    private void installReadCacheBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        readCacheBridge = new ShellReadCacheBridge(
            this,
            NativeAuthProvider.sensitiveCache(this),
            script -> {
                WebView target = getBridge() != null ? getBridge().getWebView() : null;
                if (target != null) target.post(() -> target.evaluateJavascript(script, null));
            },
            () -> bundledOriginActive
        );
        webView.addJavascriptInterface(readCacheBridge, ShellReadCacheBridge.NAME);
    }

    /**
     * Exposes `RoyShellLocalStore` to the bundled document (#2620, Phase 1).
     *
     * Same asynchronous callback shape as the read-cache bridge. It is attached
     * only while the bundled origin is loaded and the bridge refuses any call
     * from elsewhere.
     */
    private void installLocalStoreBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        localStoreBridge = new ShellLocalStoreBridge(
            SessionKeyStore.localStore(this),
            script -> {
                WebView target = getBridge() != null ? getBridge().getWebView() : null;
                if (target != null) target.post(() -> target.evaluateJavascript(script, null));
            },
            () -> bundledOriginActive
        );
        webView.addJavascriptInterface(localStoreBridge, ShellLocalStoreBridge.NAME);
    }

    /**
     * Exposes `RoyShellFile` to our own document: a bounded streaming save of a
     * short-lived signed URL (or generated bytes) into Downloads, answered
     * asynchronously through `window.__royaFileCallback`.
     */
    private void installFileBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        fileBridge = new ShellFileBridge(
            this,
            script -> {
                WebView target = getBridge() != null ? getBridge().getWebView() : null;
                if (target != null) target.post(() -> target.evaluateJavascript(script, null));
            }
        );
        webView.addJavascriptInterface(fileBridge, ShellFileBridge.NAME);
    }

    /**
     * Exposes `RoyShellUpdate.required()` and `.offer()` to the page (#503).
     *
     * An owned API below the supported floor answers `426`; the page's transport
     * cannot reach native code, so it passes the floor here. The account checker
     * calls `offer()` with no floor when it finds a release. Like the sync bridge,
     * this is a plain WebView interface rather than a Capacitor plugin, because the
     * plugin bridge is exactly what this path cannot assume.
     *
     * The card itself is the shell's (#652, ADR-0114), so this does not draw
     * anything: it publishes the floor and brings the shell forward, which finishes
     * this document on the way. A build below the floor has no usable route here —
     * every owned one answers `426` — so leaving the user on a document that
     * refuses everything is the one answer that makes no sense.
     */
    private void installUpdateBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        updateBridge = new ShellUpdateBridge(this::requireUpdate, this::offerUpdate);
        webView.addJavascriptInterface(updateBridge, ShellUpdateBridge.NAME);
    }

    /**
     * Exposes `RoyShellKeyboard` to the account page (ADR-0219).
     *
     * The IME ships in this APK, but Android alone can enable it or make it the
     * default, so the page reads the system's answer through this plain WebView
     * interface and asks the system to show its own settings or picker. It writes
     * no secure setting, and no typed text crosses the boundary (ADR-0220).
     */
    private void installKeyboardBridge(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        keyboardBridge = new ShellKeyboardBridge(this);
        webView.addJavascriptInterface(keyboardBridge, ShellKeyboardBridge.NAME);
    }

    /**
     * Keeps the shell's JavaScript interfaces on our own document, and only
     * there.
     *
     * Capacitor's `allowNavigation` already refuses a navigation that leaves the
     * site, so this is the second line rather than the first. It is the line the
     * bridge itself can enforce: a page that is not the document gets none of
     * the four, so an off-origin page that ever did load cannot read the IME's
     * state or ask the shell to store a rewrite credential (ADR-0219, ADR-0220).
     *
     * `about:` is left alone: the WebView's first document is blank, and taking
     * the interfaces off there would race the real page's injection.
     */
    private void guardShellBridges(@Nullable Bridge bridge) {
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageStarted(WebView view) {
                    applyShellBridges(view);
                }
            }
        );
    }

    /** Attaches the interfaces for our document, removes them for any other. */
    private void applyShellBridges(WebView webView) {
        String url = webView.getUrl();
        if (url == null || url.startsWith("about:")) return;

        boolean bundled = isOwnDocument(url) && isBundledUrl(url);
        bundledOriginActive = bundled;
        syncDocumentForeground();

        if (!isOwnDocument(url)) {
            webView.removeJavascriptInterface(ShellUpdateBridge.NAME);
            webView.removeJavascriptInterface(ShellKeyboardBridge.NAME);
            webView.removeJavascriptInterface(ShellPerfBridge.NAME);
            webView.removeJavascriptInterface(ShellSyncBridge.NAME);
            webView.removeJavascriptInterface(ShellAuthBridge.NAME);
            webView.removeJavascriptInterface(ShellMigrationBridge.NAME);
            webView.removeJavascriptInterface(ShellReadCacheBridge.NAME);
            webView.removeJavascriptInterface(ShellLocalStoreBridge.NAME);
            webView.removeJavascriptInterface(ShellFileBridge.NAME);
            return;
        }

        if (updateBridge != null) {
            webView.addJavascriptInterface(updateBridge, ShellUpdateBridge.NAME);
        }
        if (keyboardBridge != null) {
            webView.addJavascriptInterface(keyboardBridge, ShellKeyboardBridge.NAME);
        }
        if (perfBridge != null) {
            webView.addJavascriptInterface(perfBridge, ShellPerfBridge.NAME);
        }
        if (syncBridge != null) {
            webView.addJavascriptInterface(syncBridge, ShellSyncBridge.NAME);
        }
        if (authBridge != null) {
            webView.addJavascriptInterface(authBridge, ShellAuthBridge.NAME);
        }
        if (migrationBridge != null) {
            webView.addJavascriptInterface(migrationBridge, ShellMigrationBridge.NAME);
        }
        if (bundled && readCacheBridge != null) {
            webView.addJavascriptInterface(readCacheBridge, ShellReadCacheBridge.NAME);
        } else {
            // The Keystore cache is for the bundled origin only; the remote site
            // keeps the web path and never receives this interface.
            webView.removeJavascriptInterface(ShellReadCacheBridge.NAME);
        }
        if (bundled && localStoreBridge != null) {
            webView.addJavascriptInterface(localStoreBridge, ShellLocalStoreBridge.NAME);
        } else {
            webView.removeJavascriptInterface(ShellLocalStoreBridge.NAME);
        }
        if (fileBridge != null) {
            webView.addJavascriptInterface(fileBridge, ShellFileBridge.NAME);
        }
    }

    private static boolean isBundledUrl(@Nullable String url) {
        return url != null && isBundledOrigin(Uri.parse(url));
    }

    /** The site's origin, or the bundled document when this build serves one. */
    private boolean isOwnDocument(@Nullable String url) {
        if (url == null) return false;
        if (sameOrigin(url, WEB_ORIGIN)) return true;
        Bridge bridge = getBridge();
        String appUrl = bridge != null ? bridge.getAppUrl() : null;
        return appUrl != null && sameOrigin(url, appUrl);
    }

    /**
     * Scheme, host and port, compared as components.
     *
     * A prefix test would accept `https://royaraqamia.com.example` as ours, which
     * is exactly the page the guard exists to refuse.
     */
    private static boolean sameOrigin(String url, String origin) {
        Uri candidate = Uri.parse(url);
        Uri base = Uri.parse(origin);
        String scheme = base.getScheme();
        if (scheme == null || !scheme.equalsIgnoreCase(candidate.getScheme())) return false;
        String host = base.getHost();
        if (host == null || !host.equalsIgnoreCase(candidate.getHost())) return false;
        return effectivePort(candidate, scheme) == effectivePort(base, scheme);
    }

    private static int effectivePort(Uri uri, String scheme) {
        int port = uri.getPort();
        if (port != -1) return port;
        return "https".equalsIgnoreCase(scheme) ? 443 : 80;
    }

    /** Publishes the floor the page was told for the update card overlay to draw. */
    private void requireUpdate(int minimumVersionCode) {
        if (minimumVersionCode <= 0) return;
        ShellUpdateChannel.require(minimumVersionCode);
    }

    /**
     * The account checker asked for the update offer (#503).
     *
     * No floor is published: the checker only found a release, and the shell still
     * reads its own manifest before deciding what card — if any — it can draw.
     * The shell observes the channel in the same window, so no hand-off is needed.
     */
    private void offerUpdate() {
        ShellUpdateChannel.requestOffer();
    }

    /**
     * Withholds the push plugin from a build that cannot serve it.
     *
     * Capacitor resolves its plugin list, and the page's `window.Capacitor.Plugins`, from
     * the bridge this method builds — so a build with no Firebase app has to say so here
     * rather than let the page reach a plugin whose `register()` throws where Capacitor
     * turns it into a fatal crash (ADR-0050, `ShellPlugins`). Newer Capacitor generated
     * this list from `capacitor.plugins.json`; it is rebuilt here only to drop that one
     * entry.
     */
    @Override
    protected void load() {
        if (!BuildConfig.FIREBASE_CONFIGURED) {
            try {
                List<Class<? extends Plugin>> kept = new ArrayList<>();
                for (Class<? extends Plugin> plugin : new PluginManager(getAssets()).loadPluginClasses()) {
                    if (!ShellPlugins.isWithheld(plugin.getName())) {
                        kept.add(plugin);
                    }
                }
                // `setPlugins` replaces the list the bridge builder already has,
                // so a plugin registered in `onCreate` has to be carried over.
                kept.add(QuranPlayerPlugin.class);
                kept.add(ChatAudioPlayerPlugin.class);
                bridgeBuilder.setPlugins(kept);
                Logger.info("No Firebase config in this build: the push plugin is withheld");
            } catch (PluginLoadException ex) {
                // Capacitor logs the same failure and carries on; the plugin list it
                // already read stays in place.
                Logger.error("Could not read capacitor.plugins.json", ex);
            }
        }

        super.load();
    }

    /**
     * The live origin owns the refresh-token chain while it is in front
     * (#1194). The bundled document does not: it has no page-side cookie
     * client and asks the native coordinator to renew.
     */
    private void syncDocumentForeground() {
        DocumentForeground.setLivePageInFront(pageResumed && !bundledOriginActive);
    }

    @Override
    public void onDestroy() {
        launchHandler.removeCallbacks(splashFallback);
        launchHandler.removeCallbacks(commitFallback);
        // A page that is gone is not in front, whatever order `onPause` arrived
        // in (#1194): the shell must be free to rotate the session again.
        pageResumed = false;
        syncDocumentForeground();
        if (authBridge != null) {
            authBridge.close();
            authBridge = null;
        }
        if (readCacheBridge != null) {
            readCacheBridge.close();
            readCacheBridge = null;
        }
        if (localStoreBridge != null) {
            localStoreBridge.close();
            localStoreBridge = null;
        }
        if (fileBridge != null) {
            fileBridge.close();
            fileBridge = null;
        }
        bundledOriginActive = false;
        super.onDestroy();
    }

    /**
     * The session's other half (#1194): a live-origin page in front owns the
     * refresh chain, while a bundled document leaves renewal to the native
     * coordinator.
     */
    @Override
    public void onResume() {
        pageResumed = true;
        syncDocumentForeground();
        super.onResume();
        ContentResolver resolver = getContentResolver();
        resolver.registerContentObserver(
            Settings.Secure.getUriFor(Settings.Secure.DEFAULT_INPUT_METHOD), false, keyboardStateObserver
        );
        resolver.registerContentObserver(
            Settings.Secure.getUriFor(Settings.Secure.ENABLED_INPUT_METHODS), false, keyboardStateObserver
        );
        announceKeyboardState();
    }

    /**
     * The IME picker is a dialog over this activity: dismissing it can give the
     * window focus back without a resume. That is exactly when the account
     * switch has to re-read Android's answer.
     */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) announceKeyboardState();
    }

    /**
     * The IME picker and Android's keyboard settings are separate windows. The
     * account row cannot rely on a WebView focus event when they hand control
     * back, so the shell announces each resume, focus return and settings change
     * and the row re-reads the system's answer (ADR-0219).
     */
    private void announceKeyboardState() {
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null || !isOwnDocument(webView.getUrl())) return;
        webView.evaluateJavascript(
            "window.dispatchEvent(new Event('roy:keyboard-state'))", null
        );
    }

    @Override
    public void onPause() {
        pageResumed = false;
        syncDocumentForeground();
        getContentResolver().unregisterContentObserver(keyboardStateObserver);
        super.onPause();
    }

    /**
     * Names the shell in the WebView's user agent.
     *
     * The page cannot ask the shell which version it is — on the WebViews this app
     * meets, the Capacitor bridge is not there to ask through (ADR-0043) — so the
     * shell states it where every document can read it. This is what lets the site
     * hold its own prompt back while the shell is asking about its update, and what
     * the account footer reads to show the installed version (ADR-0046).
     *
     * `1.0.3+20003`: the version a user reads, then the counter the update check
     * compares. Both, because the site has to keep working with shells already
     * installed that can only say `20003`.
     */
    private void announceShellVersion() {
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) return;

        String userAgent = webView.getSettings().getUserAgentString();
        if (userAgent == null || userAgent.contains(ShellUpdate.USER_AGENT_TOKEN)) return;

        webView.getSettings()
                .setUserAgentString(userAgent + " " + ShellUpdate.USER_AGENT_TOKEN + "/"
                        + BuildConfig.VERSION_NAME + "+" + BuildConfig.VERSION_CODE);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // `setIntent` keeps getIntent() in step, which is what Capacitor's own
        // App plugin reads when it fires `appUrlOpen`.
        setIntent(intent);
        openFromIntent(intent);
    }

    private void openFromIntent(@Nullable Intent intent) {
        if (creating && restoring) return;
        if (intent != null && isNativeAuthCallback(intent.getData())) return;
        String target = webUrlFor(intent != null ? intent.getData() : null);
        if (target == null) return;

        Bridge bridge = getBridge();
        if (bridge == null) return;

        String current = bridge.getWebView() != null ? bridge.getWebView().getUrl() : null;
        // On a cold start Capacitor is already loading the bundle's root; only
        // override that when the link points somewhere else. `creating` also
        // covers the `onNewIntent` Capacitor fires while building the bridge.
        if (target.equals(current)) return;
        if (creating && isBundleRoot(target)) return;

        bridge.getWebView().loadUrl(target);
    }

    /**
     * The https URL a link should open inside the WebView, or null when the
     * link is not ours. Anything unrecognised is left to Android.
     */
    private String webUrlFor(@Nullable Uri uri) {
        if (uri == null) return null;

        String scheme = uri.getScheme();
        if (scheme == null) return null;

        if (REDIRECT_SCHEME.equals(scheme)) {
            // A custom-scheme URI puts the first segment in the authority, and
            // getPath() excludes it: `royar://auth/callback` has authority "auth"
            // and path "/callback", so the two have to be recombined to reach
            // /auth/callback. Dropping the authority silently truncated the
            // callback path (caught by the on-device deep-link check).
            String authority = uri.getAuthority() != null ? uri.getAuthority() : "";
            String path = uri.getPath() != null ? uri.getPath() : "";
            Uri.Builder rewritten = Uri.parse(WEB_ORIGIN + "/" + authority + path).buildUpon();
            for (String name : uri.getQueryParameterNames()) {
                for (String value : uri.getQueryParameters(name)) {
                    rewritten.appendQueryParameter(name, value);
                }
            }
            return rewritten.build().toString();
        }

        String host = uri.getHost();
        boolean ownHost = WEB_HOST.equalsIgnoreCase(host) || WWW_WEB_HOST.equalsIgnoreCase(host);
        if ("https".equals(scheme) && ownHost) {
            // The deep-link split (#2508): an owned route opens its bundled
            // document on the local origin; a remote route — or one whose
            // document this APK does not carry — stays on the live site, on the
            // canonical apex origin even when the link arrived on `www`.
            String path = uri.getEncodedPath();
            if (path == null || path.isEmpty()) path = "/";
            String query = uri.getEncodedQuery();
            String search = query == null || query.isEmpty() ? "" : "?" + query;
            String fragment = uri.getEncodedFragment();
            String hash = fragment == null || fragment.isEmpty() ? "" : "#" + fragment;
            String bundled = bundledRoutes().bundleUrlFor(path, search, BUNDLED_ORIGIN);
            if (bundled != null) return bundled + hash;
            return WEB_ORIGIN + path + search + hash;
        }

        return null;
    }

    /** The manifest this APK was built with; missing reads as remote-only. */
    private BundledRoutes bundledRoutes() {
        if (bundledRoutes == null) {
            bundledRoutes = BundledRoutes.load(this);
        }
        return bundledRoutes;
    }
}
