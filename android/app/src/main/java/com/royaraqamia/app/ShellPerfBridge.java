package com.royaraqamia.app;

import android.util.Log;

import android.webkit.JavascriptInterface;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/**
 * The object the document reports the app's own launch marks to, and reads the
 * shell's own back from (#1639).
 *
 * The page's `[app-perf]` beacon reaches the Render logs, but the shell cannot
 * read those logs to attribute a slow launch: what it needs is the time the
 * owned rows reached a frame, timed from the process fork like the shell's other
 * launch lines. This interface carries the marks the page sends and answers the
 * document callbacks — started, committed, loaded — on the same clock, so the
 * launch is divided into process, document and rows without a device run (#1639).
 *
 * It is the same shape as `RoyShellSync` and `RoyShellUpdate`: a plain WebView
 * interface, because the Capacitor bridge is not what the launch path can
 * assume.
 */
final class ShellPerfBridge {

    /** The name the page calls this interface by. */
    static final String NAME = "RoyShellPerf";

    /** How long a launch may plausibly take before its marks are nonsense. */
    private static final long LAUNCH_CEILING_MS = 600_000;

    private final long forkWallClockMs;

    /**
     * The document callbacks, keyed by the name the shell gives them, on the
     * wall clock. `page started` clears them: a new document is a new launch,
     * and a leftover commit from the previous one would divide the wrong launch.
     */
    private final Map<String, Long> callbacks = new HashMap<>();

    /**
     * `performance.timeOrigin` minus the fork, in milliseconds: the shell's own
     * cost before any page code runs. Null until the page reports `boot`.
     */
    private Long bootElapsedMs;

    /**
     * The wall clock of the document these callbacks belong to: the page's
     * `performance.timeOrigin`, which it also passes back to {@link #phases}.
     * Zero until a document reports `boot`.
     */
    private long currentOriginMs;

    /** Where the navigation-origin log is read for the diagnostics report (#2508). */
    interface NavigationSource {
        String originsJson();
    }

    /** Which bundle the shell is running, read by the diagnostics screen (#2511). */
    interface BundleSource {
        String bundleJson();
    }

    private NavigationSource navigationSource;
    private BundleSource bundleSource;
    private Runnable bootListener;

    ShellPerfBridge(long forkWallClockMs) {
        this.forkWallClockMs = forkWallClockMs;
    }

    /** Supplies the shell's bounded navigation-origin log to the diagnostics page. */
    void setNavigationSource(NavigationSource source) {
        this.navigationSource = source;
    }

    /** Supplies the running bundle's version and origin (#2511). */
    void setBundleSource(BundleSource source) {
        this.bundleSource = source;
    }

    /** Called when the document reports its boot mark, confirming a staged bundle. */
    void setBootListener(Runnable listener) {
        this.bootListener = listener;
    }

    /**
     * The bundle currently hosting the document, as
     * `{"version":"…","source":"installed|apk","pending":"…"}`.
     *
     * The diagnostics document runs inside the bundle and cannot read the
     * shell's prefs, so this is how it names the running bundle (#2511).
     */
    @JavascriptInterface
    public String runningBundle() {
        BundleSource source = bundleSource;
        return source == null ? "{}" : source.bundleJson();
    }

    /**
     * The bundled document mounted and painted its first frame (#2511). A bundle
     * that never reaches this call is treated as a failed boot on the next
     * launch and the previous bundle takes over.
     */
    @JavascriptInterface
    public void documentReady() {
        Runnable listener = bootListener;
        if (listener != null) listener.run();
    }

    /**
     * The origin of each navigation the shell has committed, as a JSON array.
     *
     * The diagnostics document runs inside the bundle and cannot read the live
     * origin's storage, so the shell records both origins and hands them here.
     * The beacon never carries this list (ADR-0284); it stays on the device.
     */
    @JavascriptInterface
    public String navigationOrigins() {
        NavigationSource source = navigationSource;
        return source == null ? "[]" : source.originsJson();
    }

    /**
     * Records one of the three launch marks on the shell's timeline.
     *
     * The page sends `performance.timeOrigin + duration`, so the number is a wall
     * clock and can be compared with the fork and with the document callbacks
     * without assuming the WebView's time origin means the same thing as the
     * process clock. Values outside a launch's plausible range are dropped
     * rather than written as nonsense.
     */
    @JavascriptInterface
    public void mark(String name, double markWallClockMs) {
        if (!"boot".equals(name) && !"shell".equals(name) && !"content".equals(name)) return;
        if (!Double.isFinite(markWallClockMs) || markWallClockMs <= 0) return;
        long elapsed = Math.round(markWallClockMs) - forkWallClockMs;
        if (elapsed < 0 || elapsed > LAUNCH_CEILING_MS) return;
        if ("boot".equals(name)) {
            synchronized (callbacks) {
                bootElapsedMs = elapsed;
                currentOriginMs = Math.round(markWallClockMs);
                // A document that started after these callbacks belong to the
                // one it replaced: keeping them is how a span went negative in
                // the field (#1639).
                callbacks.entrySet().removeIf(
                        entry -> !"started".equals(entry.getKey()) && entry.getValue() < currentOriginMs);
            }
        }
        Log.d(MainActivity.LAUNCH_TAG, name + " mark at " + elapsed + "ms");
    }

    /**
     * Records one document callback — `started`, `committed` or `loaded` — on the
     * wall clock. The first write wins: a callback that fires twice for the same
     * document is one event, and the later one would report a slower launch than
     * the member saw.
     */
    void phase(String name) {
        phaseAt(name, System.currentTimeMillis());
    }

    /**
     * Records a callback at the instant it happened.
     *
     * `onPageStarted` for the launch document fires inside Capacitor's
     * `super.onCreate`, before this interface exists, so the activity keeps the
     * timestamp and replays it here once the bridge is installed (#1639).
     */
    void phaseAt(String name, long wallClockMs) {
        synchronized (callbacks) {
            if ("started".equals(name)) {
                callbacks.clear();
                bootElapsedMs = null;
                currentOriginMs = 0;
            }
            if (!callbacks.containsKey(name)) callbacks.put(name, wallClockMs);
        }
    }

    /**
     * The phases the document whose `timeOrigin` is `originMs` has so far, as
     * elapsed milliseconds from the fork, as JSON:
     * `{"boot":…,"committed":…,"loaded":…}`.
     *
     * `started` is the WebView beginning the load: the split between the app's
     * own start and the document request.
     *
     * The document has to name itself because the WebView can already be on its
     * next document when a page reports: answering for whatever is current gave
     * a launch another document's `boot`, which is a span from the wrong
     * document (#1639). A field the document has not reached is left out, so the
     * page sends what it knows and nothing invented.
     */
    @JavascriptInterface
    public String phases(double originMs) {
        JSONObject out = new JSONObject();
        synchronized (callbacks) {
            if (!Double.isFinite(originMs) || Math.round(originMs) != currentOriginMs) return "null";
            try {
                if (bootElapsedMs != null) out.put("boot", bootElapsedMs);
                Long started = callbacks.get("started");
                if (started != null) out.put("started", started - forkWallClockMs);
                Long committed = callbacks.get("committed");
                if (committed != null) out.put("committed", committed - forkWallClockMs);
                Long loaded = callbacks.get("loaded");
                if (loaded != null) out.put("loaded", loaded - forkWallClockMs);
            } catch (JSONException e) {
                return "null";
            }
        }
        return out.toString();
    }
}
